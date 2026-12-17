// One FLARE result, as the pages use it.
//
// The same object is built from two places: a report bundle as the pipeline
// writes it (tab-separated tables; the report viewer), and the files that the
// export tool derives from a bundle for the site's data folder (the atlas).
// Everything the pages draw goes through this object, so the atlas and the
// viewer cannot show different things for the same report.
//
// Small tables are read at once. The three large ones (variants, scores,
// graph neighbours) are read the first time a page asks for them.

import { parseTsv, toObjects, toMatrix, toNumber } from "./tsv.js";
import { readText, readJson } from "./sources.js";
import { gunzip, isGzip } from "./zip.js";

const decoder = new TextDecoder("utf-8");

// Calls `make` once and keeps the promise; a failed read is tried again.
function once(make) {
  let promise = null;
  return () => {
    if (promise === null) {
      promise = make().catch((error) => { promise = null; throw error; });
    }
    return promise;
  };
}

// A table of the bundle, compressed or not.
async function readTable(source, name) {
  let bytes = await source.bytes(`tables/${name}.tsv`);
  if (bytes === null) bytes = await source.bytes(`tables/${name}.tsv.gz`);
  if (bytes === null) return null;
  if (isGzip(bytes)) bytes = await gunzip(bytes);
  return parseTsv(decoder.decode(bytes));
}

function need(value, what) {
  if (value === null || value === undefined) {
    throw new Error(`The report has no ${what}, so it cannot be shown.`);
  }
  return value;
}

// Variants are kept column-wise: a panel has tens of thousands of them.
function variantColumns(table) {
  const columns = {};
  table.columns.forEach((name, j) => {
    const numeric = ["pos_grch37", "pos_grch38", "min_p", "graph_edges"].includes(name);
    columns[name] = table.rows.map((cells) => (numeric ? toNumber(cells[j]) : cells[j] === "NA" ? null : cells[j]));
  });
  return columns;
}

function indexVariants(columns) {
  const ids = need(columns.variant, "variant identifiers");
  const index = new Map();
  ids.forEach((id, i) => index.set(id, i));
  return { ids, index, columns };
}

export function variantRecord(variants, i) {
  const record = {};
  for (const [name, values] of Object.entries(variants.columns)) record[name] = values[i];
  return record;
}

// Looks a variant up by its identifier or by the nearest gene. Exact matches
// come first, then identifiers and genes that start with the query.
export function searchVariants(variants, query, limit = 25) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return [];
  const genes = variants.columns.nearest_gene || [];
  const exact = [];
  const prefix = [];
  for (let i = 0; i < variants.ids.length; i++) {
    const id = variants.ids[i].toLowerCase();
    const gene = (genes[i] || "").toLowerCase();
    if (id === q || gene === q) exact.push(i);
    else if (id.startsWith(q) || gene.startsWith(q)) prefix.push(i);
  }
  return exact.concat(prefix).slice(0, limit);
}

// loadings.tsv holds each loading in the units of its trait, so a trait
// measured in large units has small loadings whatever its biology. The fit
// itself works with every trait divided by its fit unit (traits.tsv, column
// fit_unit: the trait's median standard error over a constant shared by all
// traits), and that is the scale on which the pipeline ranks the top traits
// of a factor. The pages draw and rank loadings on that scale too, so that
// two traits can be compared. A report that does not record the unit of
// every trait is shown as written.
export function shownLoadings(model) {
  const units = model.loadings.rows.map((id) => {
    const trait = model.traitById.get(id);
    return trait && typeof trait.fit_unit === "number" && trait.fit_unit > 0 ? trait.fit_unit : null;
  });
  if (!units.length || units.some((u) => u === null)) return { scale: "trait", values: model.loadings.values };
  return {
    scale: "fit",
    values: model.loadings.values.map((row, i) => row.map((v) => v / units[i])),
  };
}

function finish(model) {
  model.factorIds = model.loadings.columns;
  model.traitIds = model.loadings.rows;
  model.traitById = new Map(model.traits.map((t) => [t.trait, t]));
  model.factorById = new Map(model.factors.map((f) => [f.factor, f]));
  const shown = shownLoadings(model);
  model.loadingScale = shown.scale;      // "fit" or "trait"
  model.shown = shown.values;            // traits by factors, on that scale
  return model;
}

// ---- from a report bundle ---------------------------------------------------

export async function loadBundle(source) {
  const manifest = need(await readJson(source, "manifest.json"), "manifest.json");
  const status = await readJson(source, "status.json");
  const runSpecText = await readText(source, "run_spec.yaml");
  const graphCheck = await readJson(source, "tables/graph_check.json");

  const table = async (name, what) => need(await readTable(source, name), what);
  const model = {
    origin: "bundle",
    manifest, status, runSpecText, graphCheck,
    labels: {},
    downloads: [],
    traits: toObjects(await table("traits", "table of traits"), "traits"),
    factors: toObjects(await table("factors", "table of factors"), "factors"),
    loadings: toMatrix(await table("loadings", "table of loadings")),
    topLoci: toObjects((await readTable(source, "top_loci")) || { columns: [], rows: [] }, "top_loci"),
    enrichment: toObjects((await readTable(source, "enrichment")) || { columns: [], rows: [] }, "enrichment"),
    convergence: toObjects((await readTable(source, "convergence")) || { columns: [], rows: [] }, "convergence"),
  };

  model.variants = once(async () =>
    indexVariants(variantColumns(await table("variants", "table of variants"))));

  const scores = once(async () => {
    const matrix = toMatrix(await table("scores", "table of scores"));
    const position = model.loadings.columns.map((f) => matrix.columns.indexOf(f));
    const byVariant = new Map();
    matrix.rows.forEach((id, i) => {
      byVariant.set(id, position.map((j) => (j < 0 ? 0 : matrix.values[i][j])));
    });
    return byVariant;
  });
  model.scoresFor = async (id) => (await scores()).get(id) || null;

  const neighbours = once(async () => {
    const t = await readTable(source, "neighbours");
    const byVariant = new Map();
    if (t === null) return byVariant;
    const from = t.columns.indexOf("variant");
    const to = t.columns.indexOf("neighbour");
    const weight = t.columns.indexOf("weight");
    for (const cells of t.rows) {
      if (!byVariant.has(cells[from])) byVariant.set(cells[from], []);
      byVariant.get(cells[from]).push({ variant: cells[to], weight: toNumber(cells[weight]) });
    }
    return byVariant;
  });
  model.neighboursOf = async (id) => (await neighbours()).get(id) || [];

  // The export tool walks all scores and neighbours; pages do not.
  model.allScores = scores;
  model.allNeighbours = neighbours;
  model.projection = manifest.projection || null;
  model.scoreRows = once(async () => {
    const [variants, all] = await Promise.all([model.variants(), scores()]);
    const zeros = model.loadings.columns.map(() => 0);
    return variants.ids.map((id) => all.get(id) || zeros);
  });
  return finish(model);
}

// ---- from the site's data folder -----------------------------------------

// Scores are kept in blocks of consecutive variants, in the order of
// variants.json, so that looking one variant up reads one small file. The
// size of a block is written next to the blocks (scores/index.json), because
// a fit that is already in the atlas is never rewritten.
export const SCORE_BLOCK = 250;
export const SCORE_INDEX = "scores/index.json";

export function scoreFile(part) {
  return `scores/part_${part}.json`;       // part counts blocks from 1
}

export const PROJECTION_FILE = "projection.json";

export function neighbourFile(chr) {
  return `neighbours/chr${chr}.json`;
}

// The gene sets of one factor. The table of all factors is by far the largest
// thing a fit holds apart from the scores (a real panel: some 50,000 rows),
// and only the page of one factor shows any of it, so the site keeps one file
// per factor and reads it when that factor is opened.
export function enrichmentFile(number) {
  return `enrichment/factor_${number}.json`;   // number counts the factors from 1
}

export async function loadSiteData(source, { downloadBase = null } = {}) {
  const manifest = need(await readJson(source, "manifest.json"), "manifest.json");
  const model = {
    origin: "site",
    manifest,
    status: await readJson(source, "status.json"),
    runSpecText: await readText(source, "run_spec.yaml"),
    graphCheck: await readJson(source, "graph_check.json"),
    labels: (await readJson(source, "labels.json")) || {},
    traits: need(await readJson(source, "traits.json"), "table of traits"),
    factors: need(await readJson(source, "factors.json"), "table of factors"),
    loadings: need(await readJson(source, "loadings.json"), "table of loadings"),
    topLoci: (await readJson(source, "top_loci.json")) || [],
    enrichment: null,             // read per factor: enrichmentOf() below
    convergence: (await readJson(source, "convergence.json")) || [],
  };
  // Every table named in the manifest is offered for download as it was written.
  model.downloads = downloadBase === null ? [] :
    Object.keys(manifest.tables || {}).map((path) => {
      const name = path.split("/").pop();
      return { name, href: `${downloadBase}download/${name}` };
    });

  model.variants = once(async () =>
    indexVariants(need(await readJson(source, "variants.json"), "table of variants")));

  // A lookup reads the one block of scores that holds the variant, and keeps it.
  const scoreIndex = once(async () => need(await readJson(source, SCORE_INDEX), "index of the scores"));
  const scoreParts = new Map();
  const scorePart = (part) => {
    if (!scoreParts.has(part)) {
      scoreParts.set(part, readJson(source, scoreFile(part)).catch((error) => {
        scoreParts.delete(part);
        throw error;
      }));
    }
    return scoreParts.get(part);
  };
  model.scoresFor = async (id) => {
    const variants = await model.variants();
    const i = variants.index.get(id);
    if (i === undefined) return null;
    const { block } = await scoreIndex();
    const file = need(await scorePart(Math.floor(i / block) + 1), `scores of ${id}`);
    const row = file.score[i - file.start];
    return model.factorIds.map((_, j) => (row && typeof row[j] === "number" ? row[j] : 0));
  };

  // What a projection needs on top of the tables: the penalty and the unit
  // rule of the fit (projection.json; absent for a fit that does not offer
  // projection) and every score, in the order of the variants.
  model.projection = await readJson(source, PROJECTION_FILE);
  model.scoreRows = once(async () => {
    const [variants, { parts }] = await Promise.all([model.variants(), scoreIndex()]);
    const files = await Promise.all(Array.from({ length: parts }, (_, p) => scorePart(p + 1)));
    const rows = new Array(variants.ids.length);
    files.forEach((file, p) => {
      need(file, `scores, part ${p + 1}`).score.forEach((row, j) => { rows[file.start + j] = row; });
    });
    return rows;
  });

  // The gene sets of a factor: one file, read when the factor is opened and
  // kept. The rows are in the order the pages list them (q, then P).
  const enrichmentFiles = new Map();
  model.enrichmentOf = async (factorId) => {
    const number = model.factorIds.indexOf(factorId) + 1;
    if (number < 1) return [];
    if (!enrichmentFiles.has(number)) {
      enrichmentFiles.set(number, readJson(source, enrichmentFile(number)).catch((error) => {
        enrichmentFiles.delete(number);
        throw error;
      }));
    }
    const rows = (await enrichmentFiles.get(number)) || [];
    return sortSets(rows.map((row) => ({ factor: factorId, ...row })));
  };

  // Neighbours are split by chromosome; a lookup reads one file.
  const neighbourFiles = new Map();
  model.neighboursOf = async (id) => {
    const variants = await model.variants();
    const i = variants.index.get(id);
    if (i === undefined) return [];
    const chr = variants.columns.chr ? variants.columns.chr[i] : null;
    if (chr === null || chr === undefined) return [];
    if (!neighbourFiles.has(chr)) {
      neighbourFiles.set(chr, readJson(source, neighbourFile(chr)).catch((error) => {
        neighbourFiles.delete(chr);
        throw error;
      }));
    }
    const file = (await neighbourFiles.get(chr)) || {};
    return (file[id] || []).map(([variant, weight]) => ({ variant, weight }));
  };
  return finish(model);
}

// ---- questions the pages ask ------------------------------------------------

export function traitName(model, id) {
  const trait = model.traitById.get(id);
  return trait && trait.name ? trait.name : id;
}

// Factors are written F1, F2, ... in the tables and as plain numbers in
// addresses (?factor=7).
// The names of the top traits of a factor, in the order the report gives them.
export function topTraitNames(model, factor) {
  return String((factor && factor.top_traits) || "").split(",").map((id) => id.trim()).filter(Boolean)
    .map((id) => traitName(model, id));
}

// The label the pipeline gave a factor. A factor without an enriched gene set
// is labelled with the identifiers of its top traits; the pages show the
// names of those traits.
export function automaticLabel(model, factor) {
  if (!factor || !factor.label) return "";
  return factor.label === factor.top_traits ? topTraitNames(model, factor).join(", ") : factor.label;
}

// The name a reviewer gave a factor together with its explanation
// (labels.json), or "". A name that was not reviewed is never shown.
export function reviewedName(model, factorId) {
  const label = (model.labels || {})[factorId];
  return label && label.reviewed && typeof label.name === "string" ? label.name.trim() : "";
}

// The label of a factor as the pages show it: the reviewed name where there
// is one, the label of the pipeline otherwise.
export function factorLabel(model, factor) {
  if (!factor) return "";
  return reviewedName(model, factor.factor) || automaticLabel(model, factor);
}

export function factorNumber(id) {
  const m = /^F(\d+)$/.exec(id || "");
  return m ? m[1] : id;
}

export function factorFromNumber(model, value) {
  if (value === null || value === undefined || value === "") return null;
  const text = String(value);
  if (model.factorIds.includes(text)) return text;
  if (model.factorIds.includes(`F${text}`)) return `F${text}`;
  return null;
}

export function counts(model) {
  const g = model.graphCheck || {};
  return {
    traits: model.traitIds.length,
    factors: model.factorIds.length,
    passing: model.factors.filter((f) => f.pass_screen === true).length,
    variants: typeof g.variants === "number" ? g.variants : null,
  };
}

export function reliability(model) {
  const status = model.status || {};
  const converged = typeof status.converged === "boolean" ? status.converged :
    model.convergence.length ? model.convergence.every((c) => c.converged === true) : null;
  const g = model.graphCheck || {};
  return {
    converged,
    complete: status.verdict ? status.verdict === "complete" : null,
    coverage: typeof g.coverage === "number" ? g.coverage : null,
    // a graph supplied as a file is listed in the atlas under the graph it was built as
    graphType: g.atlas_graph || g.type || null,
    flare: (model.manifest.software || {}).FLARE || null,
    pipeline: (model.manifest.software || {}).pipeline || null,
  };
}

// Loadings of one factor over traits, largest first, on the scale the pages
// show (see shownLoadings); `raw` is the number in loadings.tsv. Zero loadings
// are left out. Ties keep the order of the traits, as in the pipeline.
export function loadingsOfFactor(model, factorId) {
  const j = model.factorIds.indexOf(factorId);
  if (j < 0) return [];
  return model.traitIds
    .map((trait, i) => ({ trait, name: traitName(model, trait),
                          value: model.shown[i][j], raw: model.loadings.values[i][j] }))
    .filter((x) => x.value !== 0)
    .sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
}

// Loadings of one trait over factors, in the order of the factors.
export function loadingsOfTrait(model, traitId) {
  const i = model.traitIds.indexOf(traitId);
  if (i < 0) return [];
  return model.factorIds.map((factor, j) => ({
    factor, value: model.shown[i][j], raw: model.loadings.values[i][j],
  }));
}

// Traits whose loadings point the same way as those of the given trait
// (cosine between the two rows of the loading table; the scale of a trait
// does not enter). A trait without any loading has no direction and is not
// compared, and traits that share no factor with this one, or load the
// opposite way, are not called similar.
export function similarTraits(model, traitId, limit = 10) {
  const i = model.traitIds.indexOf(traitId);
  if (i < 0) return [];
  const rows = model.loadings.values;
  const norm = (row) => Math.sqrt(row.reduce((s, x) => s + x * x, 0));
  const own = norm(rows[i]);
  if (own === 0) return [];
  const out = [];
  for (let k = 0; k < rows.length; k++) {
    if (k === i) continue;
    const other = norm(rows[k]);
    if (other === 0) continue;
    let dot = 0;
    for (let j = 0; j < rows[i].length; j++) dot += rows[i][j] * rows[k][j];
    out.push({ trait: model.traitIds[k], name: traitName(model, model.traitIds[k]), cosine: dot / (own * other) });
  }
  return out.filter((x) => x.cosine > 0).sort((a, b) => b.cosine - a.cosine).slice(0, limit);
}

export function topLociOfFactor(model, factorId, limit = Infinity) {
  return model.topLoci
    .filter((row) => row.factor === factorId)
    .sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0))
    .slice(0, limit);
}

const sortSets = (rows) => rows.sort((a, b) => (a.q ?? 1) - (b.q ?? 1) || (a.p ?? 1) - (b.p ?? 1));

// The gene sets of a factor, strongest first, from a report that holds the
// whole table (a report bundle). A fit of the atlas holds none of it until a
// factor is opened; there the answer comes from factorEnrichment() below.
export function enrichmentOfFactor(model, factorId) {
  return sortSets((model.enrichment || []).filter((row) => row.factor === factorId));
}

// The same for either kind of report, read from its file when need be.
export async function factorEnrichment(model, factorId) {
  return typeof model.enrichmentOf === "function"
    ? model.enrichmentOf(factorId)
    : enrichmentOfFactor(model, factorId);
}

// The largest q-value still counted as enriched; the run chooses it.
export function maxQ(model) {
  const m = /^\s*max_q:\s*([0-9.eE+-]+)\s*$/m.exec(model.runSpecText || "");
  const q = m ? Number(m[1]) : NaN;
  return Number.isFinite(q) ? q : 0.05;
}

// Everything the locus tab shows for one variant.
export async function variantDetails(model, id) {
  const variants = await model.variants();
  const i = variants.index.get(id);
  if (i === undefined) return null;
  const [scores, neighbours] = await Promise.all([model.scoresFor(id), model.neighboursOf(id)]);
  return {
    record: variantRecord(variants, i),
    scores: model.factorIds.map((factor, j) => ({ factor, value: scores ? scores[j] : 0 })),
    // Strongest edge first; equal weights keep the order of the identifiers.
    neighbours: neighbours.map((n) => {
      const k = variants.index.get(n.variant);
      return { ...n, record: k === undefined ? null : variantRecord(variants, k) };
    }).sort((a, b) => (b.weight ?? 0) - (a.weight ?? 0) || (a.variant < b.variant ? -1 : a.variant > b.variant ? 1 : 0)),
  };
}
