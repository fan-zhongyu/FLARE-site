// What the explorer looks like: text in, markup out.
//
// Every function here returns a string and touches nothing else, so the same
// code draws the atlas, the report viewer and the test snapshots. Anything a
// reader can click carries data-action and data-id; explorer.js turns those
// into changes of state.

import {
  counts, reliability, traitName, factorNumber, loadingsOfFactor, loadingsOfTrait,
  similarTraits, topLociOfFactor, enrichmentOfFactor, maxQ, factorLabel, topTraitNames,
  automaticLabel, reviewedName,
} from "./report.js";
import { panelOptions, graphOptions } from "./state.js";

// ---- small helpers ------------------------------------------------------------

export function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

export function fmt(x, digits = 3) {
  if (x === null || x === undefined || (typeof x === "number" && Number.isNaN(x))) return "–";
  if (typeof x !== "number") return String(x);
  if (x === 0) return "0";
  const a = Math.abs(x);
  if (Number.isInteger(x) && a < 1e15) return x.toLocaleString("en-US");
  if (a >= 1000 && a < 1e9) return Math.round(x).toLocaleString("en-US");
  if (a >= 1e9 || a < 1e-3) return x.toExponential(digits - 1);
  return String(Number(x.toPrecision(digits)));
}

// A P-value that was stored as 0 is smaller than the smallest number the file can hold.
const fmtP = (p) => (p === 0 ? "below 1e-300" : fmt(p));
const percent = (x) => (x === null || x === undefined ? "–" : `${fmt(100 * x, 3)}%`);
const yesNo = (x) => (x === true ? "yes" : x === false ? "no" : "–");

function shorten(text, length) {
  const s = String(text ?? "");
  return s.length > length ? `${s.slice(0, length - 1)}…` : s;
}

// The words for rows and columns. A GWAS panel has variants and traits; an
// eQTL panel has eQTLs and cell types. The page is the same.
//
// The gene of a row differs in kind between the two. A row of a GWAS panel is
// a variant, and the report names the protein-coding gene nearest to it. A row
// of an eQTL panel is the eQTL of one gene, and the report names that gene;
// calling it the nearest gene would be wrong, since the lead variant of an
// eQTL often lies closer to another gene.
export const NOUNS = {
  gwas: { col: "trait", cols: "traits", Col: "Trait", Cols: "Traits",
          row: "variant", rows: "loci", Rows: "Loci", RowTab: "Locus",
          gene: "Nearest gene", genes: "the genes nearest to the top loci",
          find: "rsID or gene name", hint: "Type an rsID or a gene name." },
  eqtl: { col: "cell type", cols: "cell types", Col: "Cell type", Cols: "Cell types",
          row: "eQTL", rows: "eQTLs", Rows: "eQTLs", RowTab: "eQTL",
          gene: "Gene", genes: "the genes of the top eQTLs",
          find: "gene name or eQTL identifier",
          hint: "Type the name of a gene, or the identifier of an eQTL." },
};

function attrs(action) {
  if (!action) return "";
  return ` data-action="${esc(action.type)}" data-id="${esc(action.id)}"`;
}

// A table. `columns` is a list of { label, value(row), numeric?, action?(row) }.
function table(columns, rows, { empty = "Nothing to show.", className = "" } = {}) {
  if (!rows.length) return `<p class="fx-empty">${esc(empty)}</p>`;
  const head = columns.map((c) => `<th${c.numeric ? ' class="fx-num"' : ""}>${esc(c.label)}</th>`).join("");
  const body = rows.map((row) => {
    const cells = columns.map((c) => {
      const text = esc(c.value(row));
      const action = c.action ? c.action(row) : null;
      const inner = action ? `<button type="button" class="fx-link"${attrs(action)}>${text}</button>` : text;
      return `<td${c.numeric ? ' class="fx-num"' : ""}>${inner}</td>`;
    }).join("");
    return `<tr${row.__class ? ` class="${esc(row.__class)}"` : ""}>${cells}</tr>`;
  }).join("");
  return `<div class="fx-table-wrap"><table class="fx-table ${esc(className)}"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

function keyValues(pairs) {
  const rows = pairs.filter(([, v]) => v !== undefined)
    .map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join("");
  return `<table class="fx-kv"><tbody>${rows}</tbody></table>`;
}

// ---- charts -------------------------------------------------------------------

// Horizontal bars around a zero line. `items`: { label, value, title?, action? }.
export function barChart(items, { labelWidth = 240, barWidth = 300, valueWidth = 64, rowHeight = 20,
                                  empty = "Nothing to show." } = {}) {
  if (!items.length) return `<p class="fx-empty">${esc(empty)}</p>`;
  const max = Math.max(...items.map((d) => Math.abs(d.value)), 1e-300);
  const width = labelWidth + barWidth + valueWidth;
  const height = items.length * rowHeight + 8;
  const zero = labelWidth + barWidth / 2;
  const letters = Math.max(8, Math.floor((labelWidth - 12) / 7));   // about 7 px a letter at this size
  const rows = items.map((d, i) => {
    const y = 4 + i * rowHeight;
    const length = (Math.abs(d.value) / max) * (barWidth / 2);
    const x = d.value >= 0 ? zero : zero - length;
    const label = `<text x="${labelWidth - 8}" y="${y + rowHeight / 2}" class="fx-bar-label" text-anchor="end" dominant-baseline="central">${esc(shorten(d.label, letters))}</text>`;
    const bar = `<rect x="${x.toFixed(1)}" y="${y + 3}" width="${Math.max(length, 0.5).toFixed(1)}" height="${rowHeight - 6}" class="${d.value >= 0 ? "fx-pos" : "fx-neg"}"></rect>`;
    const value = `<text x="${labelWidth + barWidth + 6}" y="${y + rowHeight / 2}" class="fx-bar-value" dominant-baseline="central">${esc(fmt(d.value))}</text>`;
    const title = `<title>${esc(d.title || `${d.label}: ${fmt(d.value)}`)}</title>`;
    const open = d.action ? `<g class="fx-click" role="link" tabindex="0"${attrs(d.action)}>` : "<g>";
    return `${open}${title}${label}${bar}${value}</g>`;
  }).join("");
  return `<div class="fx-scroll"><svg class="fx-chart" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img">` +
    `<line x1="${zero}" y1="0" x2="${zero}" y2="${height}" class="fx-axis"></line>${rows}</svg></div>`;
}

// How strongly a cell of the heat map is coloured, between 0 and 1. The two
// colours and the ground they stand on belong to the style sheet (rect.fx-pos,
// rect.fx-neg, .fx-heat-ground); here only the strength is worked out. It does
// not start at zero, so that a small loading can still be told from none.
function strength(value, max) {
  const t = Math.min(1, Math.abs(value) / max);
  return (0.14 + 0.86 * t).toFixed(3);
}

// Loadings of traits (rows) on factors (columns). Only non-zero cells are
// drawn; the loading table is mostly zeros. A trait without a loading on any
// factor gets no row: with a hundred traits the map would be mostly empty
// rows. Those traits are listed under the map instead.
export function heatmap(model, nouns) {
  const factors = model.factorIds;
  if (!model.traitIds.length || !factors.length) return `<p class="fx-empty">No loadings.</p>`;
  const rows = [];
  const without = [];
  model.traitIds.forEach((trait, i) => {
    (model.shown[i].some((v) => v !== 0) ? rows : without).push({ trait, values: model.shown[i] });
  });
  const listed = without.length
    ? `<p class="fx-note">${without.length === 1 ? `One ${esc(nouns.col)} has` : `${without.length} ${esc(nouns.cols)} have`} no loading on any factor and ${without.length === 1 ? "is" : "are"} not drawn: ` +
      without.map((r) => `<button type="button" class="fx-link"${attrs({ type: "trait", id: r.trait })}>${esc(traitName(model, r.trait))}</button>`).join(", ") + `.</p>`
    : "";
  if (!rows.length) return `<p class="fx-empty">No ${esc(nouns.col)} has a loading on any factor.</p>${listed}`;

  const cellH = rows.length <= 40 ? 18 : 13;
  const cellW = Math.max(6, Math.min(28, Math.floor(560 / factors.length)));
  const labelW = 210;
  const top = 26;
  const width = labelW + factors.length * cellW + 2;
  const height = top + rows.length * cellH + 2;
  let max = 0;
  for (const row of rows) for (const v of row.values) max = Math.max(max, Math.abs(v));

  const parts = [];
  parts.push(`<rect x="${labelW}" y="${top}" width="${factors.length * cellW}" height="${rows.length * cellH}" class="fx-heat-ground"></rect>`);
  const every = cellW >= 16 ? 1 : cellW >= 9 ? 2 : 5;
  factors.forEach((factor, j) => {
    if (j % every !== 0) return;
    parts.push(`<g class="fx-click" role="link" tabindex="0"${attrs({ type: "open-factor", id: factor })}>` +
      `<title>Factor ${esc(factorNumber(factor))}</title>` +
      `<text x="${labelW + j * cellW + cellW / 2}" y="${top - 8}" text-anchor="middle" class="fx-heat-label">${esc(factorNumber(factor))}</text></g>`);
  });
  rows.forEach((row, i) => {
    const name = traitName(model, row.trait);
    const y = top + i * cellH;
    parts.push(`<g class="fx-click" role="link" tabindex="0"${attrs({ type: "trait", id: row.trait })}>` +
      `<title>${esc(name)}</title>` +
      `<text x="${labelW - 6}" y="${y + cellH / 2}" text-anchor="end" dominant-baseline="central" class="fx-heat-label">${esc(shorten(name, 32))}</text></g>`);
    row.values.forEach((v, j) => {
      if (v === 0) return;
      parts.push(`<rect x="${labelW + j * cellW}" y="${y}" width="${cellW}" height="${cellH}" class="${v >= 0 ? "fx-pos" : "fx-neg"}" fill-opacity="${strength(v, max)}">` +
        `<title>${esc(name)}, factor ${esc(factorNumber(factors[j]))}: ${esc(fmt(v))}</title></rect>`);
    });
  });
  const legend = `<p class="fx-legend"><span class="fx-swatch fx-neg"></span> negative loading ` +
    `<span class="fx-swatch fx-pos"></span> positive loading; the strongest colour is ${esc(fmt(max))}. ` +
    `An empty cell means no loading. ${scaleNote(model)} Click a ${esc(nouns.col)} or a factor number to open it.</p>`;
  return `<div class="fx-scroll"><svg class="fx-chart fx-heat" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="Loadings of ${esc(nouns.cols)} on factors">${parts.join("")}</svg></div>${legend}${listed}`;
}

// One sentence on the scale of the loadings, wherever loadings are drawn.
function scaleNote(model) {
  return model.loadingScale === "fit"
    ? "Loadings are on the scale of the fit (each trait divided by its fit unit), where traits can be compared."
    : "Loadings are in the units of each trait, as written in the report; the report does not record fit units.";
}

// ---- pieces of the page ---------------------------------------------------------

function factorTitle(model, factorId) {
  const f = model.factorById.get(factorId) || {};
  const label = factorLabel(model, f);
  return `Factor ${factorNumber(factorId)}${label ? ` · ${label}` : ""}`;
}

function screenText(f) {
  if (f.pass_screen === true) return "passed";
  if (f.pass_screen === false) return "not passed";
  return "–";
}

function select(key, action, options, selected) {
  const items = options.map((o) =>
    `<option value="${esc(o.id)}"${o.id === selected ? " selected" : ""}${o.disabled ? " disabled" : ""}>${esc(o.label)}</option>`).join("");
  return `<select class="fx-select" data-key="${esc(key)}" data-action="${esc(action)}">${items}</select>`;
}

function selectors(ctx, nouns) {
  const { mode, index, state, model, title } = ctx;
  const parts = [];
  if (mode === "atlas" && index) {
    const fit = ctx.fit || {};
    parts.push(`<label class="fx-field"><span>Panel</span>${select("panel", "panel",
      panelOptions(index).map((p) => ({ id: p.id, label: p.available ? p.name : `${p.name} — not yet available`, disabled: !p.available })),
      fit.panel)}</label>`);
    parts.push(`<label class="fx-field"><span>Graph</span>${select("graph", "graph",
      graphOptions(index, fit.panel).map((g) => ({ id: g.id, label: g.available ? g.name : `${g.name} — not yet available`, disabled: !g.available })),
      fit.graph)}</label>`);
  } else {
    parts.push(`<div class="fx-field"><span>Report</span><strong>${esc(title || model.manifest.run || "report")}</strong></div>`);
  }
  parts.push(`<label class="fx-field"><span>Factor</span>${select("factor", "factor",
    model.factors.map((f) => ({
      id: f.factor,
      label: `${factorNumber(f.factor)} · ${shorten(factorLabel(model, f), 40)}${f.pass_screen === false ? " (noise screen not passed)" : ""}`,
    })), state.factor)}</label>`);
  return `<div class="fx-selectors">${parts.join("")}</div>`;
}

function cards(model, nouns) {
  const c = counts(model);
  const card = (label, value, note) =>
    `<div class="fx-card"><div class="fx-card-value">${esc(fmt(value))}</div><div class="fx-card-label">${esc(label)}</div>${note ? `<div class="fx-card-note">${esc(note)}</div>` : ""}</div>`;
  return `<div class="fx-cards">${card(nouns.Cols, c.traits)}${card("Factors", c.factors,
    c.passing === c.factors ? "all pass the noise screen" : `${c.passing} pass the noise screen`)}${card(nouns.Rows, c.variants)}</div>`;
}

function reliabilityLine(model) {
  const r = reliability(model);
  const converged = r.converged === true ? "Converged" : r.converged === false ? "Did not converge" : "Convergence not recorded";
  const bits = [converged];
  if (r.coverage !== null) bits.push(`graph covers ${percent(r.coverage)} of rows`);
  if (r.flare) bits.push(`FLARE ${r.flare}`);
  return `<button type="button" class="fx-reliability${r.converged === false ? " fx-bad" : ""}" data-key="reliability" data-action="tab" data-id="run" title="Open the run record">${esc(bits.join(" · "))}</button>`;
}

function sideTables(ctx, nouns) {
  const { model, state } = ctx;
  const loadings = loadingsOfFactor(model, state.factor).slice(0, 8);
  const loci = topLociOfFactor(model, state.factor, 8);
  const n = factorNumber(state.factor);
  return `<h3 class="fx-side-title">Top ${esc(nouns.cols)} of factor ${esc(n)}</h3>` +
    table([
      { label: nouns.Col, value: (r) => shorten(r.name, 34), action: (r) => ({ type: "trait", id: r.trait }) },
      { label: "Loading", value: (r) => fmt(r.value), numeric: true },
    ], loadings, { empty: `No ${nouns.col} loads on this factor.`, className: "fx-compact" }) +
    `<h3 class="fx-side-title">Top ${esc(nouns.rows)} of factor ${esc(n)}</h3>` +
    table([
      { label: nouns.RowTab, value: (r) => r.variant, action: (r) => ({ type: "variant", id: r.variant }) },
      { label: nouns.gene, value: (r) => r.nearest_gene ?? "–" },
      { label: "Score", value: (r) => fmt(r.score), numeric: true },
    ], loci, { empty: "No scores listed for this factor.", className: "fx-compact" });
}

function tabBar(state, nouns) {
  const tabs = [["overview", "Overview"], ["factor", "Factor"], ["locus", nouns.RowTab],
                ["trait", nouns.Col], ["run", "Run record"]];
  return `<div class="fx-tabs" role="tablist">${tabs.map(([id, label]) =>
    `<button type="button" role="tab" class="fx-tab${state.tab === id ? " fx-tab-on" : ""}" aria-selected="${state.tab === id}" data-key="tab-${id}" data-action="tab" data-id="${id}">${esc(label)}</button>`).join("")}</div>`;
}

// ---- the five tabs ------------------------------------------------------------

function overviewTab(ctx, nouns) {
  const { model } = ctx;
  const rows = model.factors.map((f) => ({ ...f, __class: f.pass_screen === false ? "fx-dim" : "" }));
  const named = model.factors.filter((f) => reviewedName(model, f.factor)).length;
  return `<h2>Loadings of ${esc(nouns.cols)} on factors</h2>${heatmap(model, nouns)}` +
    `<h2>Factors</h2>` +
    table([
      { label: "Factor", value: (f) => factorNumber(f.factor), action: (f) => ({ type: "open-factor", id: f.factor }) },
      // The label column holds a reviewed name, the name of a gene set, or
      // nothing: a factor that is only referred to by its top traits has
      // them in the next column already.
      { label: "Label", value: (f) => reviewedName(model, f.factor) || (f.label && f.label !== f.top_traits ? f.label : "–") },
      { label: `Top ${nouns.cols}`, value: (f) => topTraitNames(model, f).join(", ") || "–" },
      { label: `${nouns.Cols} with a loading`, value: (f) => fmt(f.n_traits), numeric: true },
      { label: `${nouns.Rows} with a score`, value: (f) => fmt(f.n_variants), numeric: true },
      { label: "Noise screen", value: (f) => screenText(f) },
      { label: "Enriched gene sets", value: (f) => fmt(f.gene_sets_enriched), numeric: true },
    ], rows) +
    `<p class="fx-note">${named ? `${named === 1 ? "One factor carries" : `${named} factors carry`} a name given on review, with a written explanation on the tab of the factor; ` +
      `the label the pipeline gave is listed there as well. Without such a name, a` : "A"} factor is named after a gene set only when that set is enriched among its top ${esc(nouns.rows)}; ` +
    `otherwise it is referred to by its three strongest ${esc(nouns.cols)}. Factors that did not pass the noise screen are listed but should not be interpreted.</p>`;
}

function factorTab(ctx, nouns) {
  const { model, state } = ctx;
  const f = model.factorById.get(state.factor);
  if (!f) return `<p class="fx-empty">This report has no such factor.</p>`;
  const threshold = maxQ(model);
  const label = model.labels[state.factor];
  const loadings = loadingsOfFactor(model, state.factor).map((d) => ({
    label: d.name, value: d.value, action: { type: "trait", id: d.trait },
    title: model.loadingScale === "fit"
      ? `${d.name}: ${fmt(d.value)} on the scale of the fit; ${fmt(d.raw)} in the units of the ${nouns.col} (loadings.tsv)`
      : `${d.name}: ${fmt(d.value)}`,
  }));
  const loci = topLociOfFactor(model, state.factor);
  const lociColumns = [
    { label: "Rank", value: (r) => fmt(r.rank), numeric: true },
    { label: nouns.RowTab, value: (r) => r.variant, action: (r) => ({ type: "variant", id: r.variant }) },
    { label: "Chr", value: (r) => r.chr ?? "–" },
    ...BUILDS.filter(([key]) => loci.some((r) => has(r[key])))
      .map(([key, build]) => ({ label: `Position (${build})`, value: (r) => fmt(r[key]), numeric: true })),
    { label: nouns.gene, value: (r) => r.nearest_gene ?? "–" },
    { label: "Score", value: (r) => fmt(r.score), numeric: true },
  ];
  // A report bundle holds the gene sets of every factor; a fit of the atlas
  // reads those of one factor when it is opened (ctx.sets, kept by explorer.js).
  const held = Array.isArray(model.enrichment)
    ? { status: "ready", rows: enrichmentOfFactor(model, state.factor) }
    : (ctx.sets && ctx.sets.factor === state.factor ? ctx.sets : { status: "loading" });
  const sets = (held.rows || [])
    .map((r) => ({ ...r, __class: r.q !== null && r.q < threshold ? "fx-hit" : "" }));
  const enriched = sets.filter((r) => r.__class);
  const shown = enriched.length ? enriched : sets.slice(0, 5);
  const rest = sets.filter((r) => !shown.includes(r));
  const setColumns = [
    { label: "Gene set", value: (r) => r.gene_set },
    { label: "Collection", value: (r) => r.collection ?? "–" },
    { label: "Factor genes in set", value: (r) => `${fmt(r.overlap)} of ${fmt(r.factor_genes)}`, numeric: true },
    { label: "Set size", value: (r) => fmt(r.set_genes), numeric: true },
    { label: "P", value: (r) => fmtP(r.p), numeric: true },
    { label: "q", value: (r) => fmtP(r.q), numeric: true },
  ];

  const parts = [`<h2>${esc(factorTitle(model, state.factor))}</h2>`];
  if (f.pass_screen === false) {
    parts.push(`<p class="fx-warning">This factor did not pass the noise screen: it cannot be told apart from what noise alone produces, and should not be interpreted.</p>`);
  }
  // A reviewed name takes the place of the label of the pipeline, which stays
  // on the page: explanations refer to it ("its automatic name").
  const name = reviewedName(model, state.factor);
  if (label && label.text) {
    parts.push(`<div class="fx-explanation"><p>${esc(label.text)}</p><p class="fx-note">Written in advance` +
      `${label.date ? ` on ${esc(label.date)}` : ""}` +
      `${label.basis ? `, from ${esc(label.basis)}` : ""}${label.reviewed ? `; reviewed ${esc(label.reviewed)}` : "; not yet reviewed"}.</p></div>`);
  }
  if (name && f.pass_screen && ctx.mode === "atlas" && ctx.fit && !ctx.example && ctx.fit.graph === "baselineLD") {
    parts.push(`<a class="fx-trace-link" href="../index.html?panel=${esc(ctx.fit.panel)}&amp;trace=${esc(state.factor)}">Trace ${esc(state.factor)} on the chromosome map →</a>`);
  }
  const stats = keyValues([
    ["Label", factorLabel(model, f) || "–"],
    ["Basis of the label", name ? `name given on review (${label.reviewed})` : (f.label_basis ?? "–")],
    ...(name ? [["Automatic label", `${automaticLabel(model, f) || "–"} (${f.label_basis ?? "basis not recorded"})`]] : []),
    ["Noise screen", `${screenText(f)} (statistic ${fmt(f.screen_statistic)}, threshold ${fmt(f.screen_threshold)})`],
    [`${nouns.Cols} with a loading`, fmt(f.n_traits)],
    [`${nouns.Rows} with a score`, fmt(f.n_variants)],
  ]);
  parts.push(name && label.text && f.pass_screen
    ? `<details class="fx-more fx-fit-stats"><summary>Factor statistics and original label</summary>${stats}</details>`
    : stats);
  parts.push(`<h3>Loadings</h3>${barChart(loadings, { empty: `No ${nouns.col} loads on this factor.` })}` +
    `<p class="fx-note">${esc(scaleNote(model))}</p>`);
  parts.push(`<h3>Top ${esc(nouns.rows)}</h3>${table(lociColumns, loci.slice(0, 20), { empty: "No scores listed for this factor." })}`);
  if (loci.length > 20) {
    parts.push(`<details class="fx-more"><summary>Show the other ${loci.length - 20}</summary>${table(lociColumns, loci.slice(20))}</details>`);
  }
  parts.push(`<h3>Gene-set enrichment</h3>`);
  const tested = typeof f.gene_sets_tested === "number" ? f.gene_sets_tested : null;
  if (held.status === "loading") {
    parts.push(`<p class="fx-note">Reading the gene sets of this factor…</p>`);
  } else if (held.status === "error") {
    parts.push(`<p class="fx-warning">The gene sets of this factor could not be read (${esc(held.message)}).</p>`);
  } else if (!sets.length) {
    parts.push(tested
      ? `<p class="fx-empty">${esc(fmt(tested))} gene sets were tested; none shares a gene with the factor.</p>`
      : `<p class="fx-empty">No gene sets were tested for this factor.</p>`);
  } else {
    parts.push(enriched.length
      ? `<p class="fx-note">${enriched.length} gene set${enriched.length === 1 ? " is" : "s are"} enriched among ${esc(nouns.genes)} (q below ${esc(fmt(threshold))}).</p>`
      : `<p class="fx-note">No gene set is enriched at q below ${esc(fmt(threshold))}; the strongest ones are listed for reference only.</p>`);
    parts.push(table(setColumns, shown));
    if (rest.length) {
      parts.push(`<details class="fx-more"><summary>Show the other ${rest.length} gene sets that share a gene with the factor</summary>${table(setColumns, rest)}</details>`);
    }
    if (tested !== null && tested > sets.length) {
      parts.push(`<p class="fx-note">${esc(fmt(tested))} gene sets were tested; the ${esc(fmt(tested - sets.length))} without any gene in common with the factor are not listed.</p>`);
    }
  }
  return parts.join("");
}

// The genome builds a report can give positions in, in the order of preference.
const BUILDS = [["pos_grch37", "GRCh37"], ["pos_grch38", "GRCh38"]];
const has = (x) => x !== null && x !== undefined;

// The first build that any of the records has a position in.
function buildOf(records) {
  return BUILDS.find(([key]) => records.some((r) => r && has(r[key]))) || BUILDS[0];
}

function position(record, key = "pos_grch37") {
  if (!record || !record.chr || !has(record[key])) return "–";
  return `chr${record.chr}:${fmt(record[key])}`;
}

function locusTab(ctx, nouns) {
  const { state, locus = {} } = ctx;
  const parts = [`<h2>Look up ${nouns.row === "eQTL" ? "an eQTL" : "a variant"}</h2>`,
    `<form class="fx-search" data-action="search"><input type="search" name="q" data-key="search" value="${esc(state.q || "")}" placeholder="${esc(nouns.find)}" aria-label="${esc(nouns.find)}"><button type="submit">Search</button></form>`];
  if (locus.status === "loading") parts.push(`<p class="fx-note">Reading…</p>`);
  if (locus.status === "error") parts.push(`<p class="fx-warning">${esc(locus.message || "The lookup failed.")}</p>`);
  if (locus.status === "ready" && locus.matches && !state.variant) {
    const [key, build] = buildOf(locus.matches);
    parts.push(locus.matches.length
      ? table([
          { label: nouns.RowTab, value: (r) => r.variant, action: (r) => ({ type: "variant", id: r.variant }) },
          { label: nouns.gene, value: (r) => r.nearest_gene ?? "–" },
          { label: `Position (${build})`, value: (r) => position(r, key) },
        ], locus.matches)
      : `<p class="fx-empty">Nothing in this panel matches “${esc(state.q)}”. The panel holds only the ${esc(nouns.rows)} that entered the fit, not the whole genome.</p>`);
  }
  if (locus.status === "ready" && state.variant) {
    const d = locus.details;
    if (!d) {
      parts.push(`<p class="fx-empty">“${esc(state.variant)}” is not in this panel.</p>`);
    } else {
      const r = d.record;
      const places = BUILDS.filter(([key]) => r.chr && has(r[key])).map(([key, build]) => [`Position (${build})`, position(r, key)]);
      const [nKey, nBuild] = buildOf(d.neighbours.map((n) => n.record));
      parts.push(`<h3>${esc(r.variant)}</h3>`, keyValues([
        ...(places.length ? places : [["Position", "–"]]),
        ["Alleles (effect / other)", r.effect_allele && r.other_allele ? `${r.effect_allele} / ${r.other_allele}` : "–"],
        [nouns.gene, r.nearest_gene ?? "–"],
        [`Smallest P across ${nouns.cols}`, fmtP(r.min_p)],
        ["Neighbours in the graph", fmt(r.graph_edges)],
      ]));
      parts.push(`<h3>Scores on the factors</h3>`, barChart(
        d.scores.filter((s) => s.value !== 0).map((s) => ({
          label: `Factor ${factorNumber(s.factor)}`, value: s.value, action: { type: "open-factor", id: s.factor },
        })), { labelWidth: 90, empty: "This row has no score on any factor." }));
      parts.push(`<h3>Neighbours in the graph</h3>`, table([
        { label: nouns.RowTab, value: (n) => n.variant, action: (n) => ({ type: "variant", id: n.variant }) },
        { label: nouns.gene, value: (n) => (n.record ? n.record.nearest_gene ?? "–" : "–") },
        { label: `Position (${nBuild})`, value: (n) => position(n.record, nKey) },
        { label: "Edge weight", value: (n) => fmt(n.weight), numeric: true },
      ], d.neighbours, { empty: "This row has no neighbours in the graph, so the graph did not act on it." }));
    }
  }
  if (!locus.status || locus.status === "idle") {
    parts.push(`<p class="fx-note">${esc(nouns.hint)} Only the ${esc(nouns.rows)} that entered the fit can be found.</p>`);
  }
  return parts.join("");
}

function traitTab(ctx, nouns) {
  const { model, state } = ctx;
  const id = state.trait || (loadingsOfFactor(model, state.factor)[0] || {}).trait || model.traitIds[0];
  const t = model.traitById.get(id) || { trait: id };
  const options = model.traitIds.map((x) => ({ id: x, label: shorten(traitName(model, x), 60) }));
  const loadings = loadingsOfTrait(model, id).filter((d) => d.value !== 0).map((d) => ({
    label: `Factor ${factorNumber(d.factor)}`, value: d.value, action: { type: "open-factor", id: d.factor },
  }));
  const info = [["Identifier", t.trait]];
  // a trait that the atlas names otherwise than the report does (tools/export-site.mjs)
  if (t.report_name) info.push(["Name in the report", t.report_name]);
  if (t.type) info.push(["Type", t.type]);
  if (t.n !== null && t.n !== undefined) info.push(["Sample size", fmt(t.n)]);
  if (t.n_cases !== null && t.n_cases !== undefined) info.push(["Cases / controls", `${fmt(t.n_cases)} / ${fmt(t.n_controls)}`]);
  if (t.neff !== null && t.neff !== undefined) info.push(["Effective sample size", fmt(t.neff)]);
  if (t.h2 !== null && t.h2 !== undefined) info.push(["Heritability (z)", `${fmt(t.h2)} (${fmt(t.h2_z)})`]);
  if (t.flags) info.push(["Flags at selection", t.flags]);
  // FLARE 4.0.0: the variance of effects on this trait alone, and what it did to the standard errors
  if (typeof t.se_factor === "number") {
    info.push(["Extra variance", t.se_factor > 1
      ? `${fmt(t.extra_variance)}; standard errors multiplied by ${fmt(t.se_factor, 4)} in the fit`
      : "none; standard errors used as they are"]);
  }
  return `<h2>${esc(nouns.Col)}</h2>` +
    `<label class="fx-field fx-inline"><span>${esc(nouns.Col)}</span>${select("trait", "trait", options, id)}</label>` +
    `<h3>${esc(traitName(model, id))}</h3>${keyValues(info)}` +
    `<h3>Loadings on the factors</h3>${barChart(loadings, { labelWidth: 90, empty: `This ${nouns.col} does not load on any factor.` })}` +
    `<h3>${esc(nouns.Cols)} with the most similar loadings</h3>` +
    table([
      { label: nouns.Col, value: (r) => r.name, action: (r) => ({ type: "trait", id: r.trait }) },
      { label: "Similarity (cosine)", value: (r) => fmt(r.cosine), numeric: true },
    ], similarTraits(model, id, 10), { empty: `No other ${nouns.col} loads on the same factors in the same direction.` });
}

// How the fit treated effects of a variant on one trait alone (FLARE 4.0.0).
// A report of an earlier version has no such record and gets no line.
function extraVarianceRecord(record, traits, nouns) {
  if (!record) return undefined;
  if (record.source === "estimated") {
    return record.traits_widened > 0
      ? `estimated before the fit; standard errors widened for ${fmt(record.traits_widened)} of ${fmt(traits)} ${nouns.cols}, by a factor of up to ${fmt(record.se_factor_max, 4)}`
      : `estimated before the fit; none found for any of the ${fmt(traits)} ${nouns.cols}`;
  }
  if (record.source === "not identified") {
    return `cannot be told from the shared factors on this panel (too few ${nouns.cols} for the number of factors); standard errors used as they are`;
  }
  if (record.source === "supplied") return "given to the fit by the run";
  return "not used";
}

// The settings a run changed. The pipeline writes them as a record keyed by the
// setting, each with its value and the default, and as an empty list when the
// run changed nothing.
function changedSettings(changed) {
  if (!changed) return "none";
  const plain = (v) => (v === null || v === undefined ? "none" : typeof v === "object" ? JSON.stringify(v) : String(v));
  const items = Array.isArray(changed)
    ? changed.map(plain)
    : Object.entries(changed).map(([setting, c]) => (c && typeof c === "object" && "value" in c
      ? `${setting}: ${plain(c.value)} (default ${plain(c.default)})`
      : `${setting}: ${plain(c)}`));
  return items.length ? items.join("; ") : "none";
}

// Where a graph came from: the reference package whose features it was built
// from, or the file it was read from.
function graphSource(source) {
  if (!source) return undefined;
  const named = `${source.name ?? ""} ${source.version ?? ""}`.trim();
  if (named) return named;
  return source.file ? `file ${source.file}` : undefined;
}

function runTab(ctx, nouns = NOUNS[ctx.kind] || NOUNS.gwas) {
  const { model } = ctx;
  const m = model.manifest;
  const s = model.status || {};
  const g = model.graphCheck || {};
  const fit = m.fit || {};
  const software = m.software || {};
  const parts = [`<h2>Run record</h2>`];
  parts.push(keyValues([
    ["Run", m.run ?? "–"],
    ["Outcome", s.verdict ?? "–"],
    ["Finished", s.finished ?? undefined],
    ["Number of factors (K)", fit.K !== undefined ? `${fmt(fit.K)}${fit.K_source ? ` (${fit.K_source})` : ""}` : "–"],
    ["Penalties (alpha, lambda, gamma)", fit.penalties_base ? `${fmt(fit.penalties_base.alpha)}, ${fmt(fit.penalties_base.lambda)}, ${fmt(fit.penalties_base.gamma)}` : "–"],
    [`Extra variance of a ${nouns.col}`, extraVarianceRecord(fit.extra_variance, model.traitIds.length, nouns)],
    ["Settings changed from the defaults", changedSettings(m.changed_from_default)],
  ]));

  parts.push(`<h3>Convergence</h3>`, table([
    { label: "Stage", value: (r) => r.stage },
    { label: "Converged", value: (r) => yesNo(r.converged) },
    { label: "Ended because", value: (r) => r.reason ?? "–" },
    { label: "Sweeps", value: (r) => fmt(r.sweeps), numeric: true },
    { label: "Optimality residual", value: (r) => fmt(r.u_residual), numeric: true },
  ], model.convergence, { empty: "The report has no convergence record." }));

  parts.push(`<h3>Graph</h3>`, keyValues([
    // A graph the run took from a file: the atlas lists the fit under the graph
    // it was built as, and the note says how it was built (see tools/export-site.mjs).
    ["Graph", g.atlas_graph ? `${g.atlas_graph}, built before the run and handed to it as a file` : (g.type ?? "–")],
    ["How the graph was built", g.note || undefined],
    ["Source", graphSource(g.source)],
    ["Neighbours per row (k)", g.k !== undefined ? fmt(g.k) : undefined],
    ["Rows named in the graph", g.in_graph !== undefined ? `${fmt(g.in_graph)} of ${fmt(g.variants)} (${percent(g.coverage)})` : "–"],
    ["Rows without edges", g.without_edges !== undefined ? `${fmt(g.without_edges)} (handled by rule “${g.without_edges_rule ?? "–"}”)` : "–"],
    ["Edges", fmt(g.edges)],
    ["Neighbours per row (min, median, max)", g.neighbours ? `${fmt(g.neighbours.min)}, ${fmt(g.neighbours.median)}, ${fmt(g.neighbours.max)}` : undefined],
  ]));
  if ((g.notes || []).length) parts.push(`<ul class="fx-notes">${g.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>`);

  parts.push(`<h3>Software</h3>`, keyValues([
    ["FLARE", software.FLARE ?? "–"],
    ["Pipeline", software.pipeline ?? "–"],
    ["R", software.R ?? "–"],
    ["Container image", software.container_image ?? "none recorded"],
  ]));

  if ((s.messages || []).length) {
    parts.push(`<h3>Messages of the run</h3>`, table([
      { label: "Stage", value: (r) => r.stage ?? "–" },
      { label: "Level", value: (r) => r.level ?? "–" },
      { label: "Message", value: (r) => r.text ?? "" },
    ], s.messages.map((x) => ({ ...x, __class: x.level === "warning" ? "fx-hit" : "" }))));
  }

  parts.push(`<h3>Run specification</h3>`,
    model.runSpecText ? `<pre class="fx-pre">${esc(model.runSpecText)}</pre>` : `<p class="fx-empty">Not in the report.</p>`);

  parts.push(`<h3>Tables</h3>`);
  if (model.downloads.length) {
    parts.push(`<ul class="fx-downloads">${model.downloads.map((d) =>
      `<li><a href="${esc(d.href)}" download>${esc(d.name)}</a></li>`).join("")}</ul>`);
  } else {
    parts.push(`<p class="fx-note">Every table shown here is a file in the <code>tables/</code> folder of the report.</p>`);
  }
  return parts.join("");
}

// ---- the whole explorer ---------------------------------------------------------

// ctx: { mode: "atlas" | "viewer", index?, fit?, kind?, title?, example?, state, model, locus? }
export function renderExplorer(ctx) {
  const { model, state } = ctx;
  const nouns = NOUNS[ctx.kind] || NOUNS.gwas;
  const r = reliability(model);
  const usable = r.converged !== false && r.complete !== false;
  const banner = ctx.example
    ? `<p class="fx-banner">Simulated example data. Nothing on this page is a real result.</p>` : "";

  if (!usable) {
    // No factors are shown for a run that did not converge or did not finish.
    return `${banner}<div class="fx-explorer fx-single"><section class="fx-main">` +
      `<p class="fx-warning">${r.converged === false ? "The fit did not converge" : "The run did not finish"}, so no factors are shown. The record of the run is below.</p>` +
      `${runTab(ctx)}</section></div>`;
  }

  const tab = { overview: overviewTab, factor: factorTab, locus: locusTab, trait: traitTab }[state.tab];
  const body = tab ? tab(ctx, nouns) : runTab(ctx);
  // The left column is a div, not an aside: Quarto's themes treat every aside as a
  // margin note, grey it and pin it to the page's outer column.
  return `${banner}<div class="fx-explorer">` +
    `<div class="fx-side">${selectors(ctx, nouns)}${cards(model, nouns)}${reliabilityLine(model)}<div class="fx-side-tables">${sideTables(ctx, nouns)}</div></div>` +
    `<section class="fx-main">${tabBar(state, nouns)}<div class="fx-panel" role="tabpanel">${body}</div></section>` +
    `</div>`;
}
