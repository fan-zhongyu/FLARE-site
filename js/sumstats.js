// Reading one summary statistics file for a projection: which column is what,
// which genome build its positions are in, whether its effect allele is the
// one it is said to be, and the filters a file goes through.
//
// These are the rules of the pipeline's intake stage (R/intake.R of
// FLARE-pipeline), written again for the browser, with the variants of the
// chosen fit in the place of the pipeline's HapMap3 table. Nothing is
// guessed: a column is recognised by a name that leaves no doubt, by the
// documented layout of a named program, or by a common convention that the
// allele frequencies then have to confirm; whatever is left becomes a
// question for the reader.
//
// The file is read as a stream and only the rows at a variant of the fit are
// kept, so a file of several gigabytes does not have to fit in memory.

// Names (lower case) under which a role is recognised without doubt.
export const COLUMN_NAMES = {
  snp: ["snp", "rsid", "rs", "rs_id", "rsids", "snpid", "markername", "variant_id", "variant"],
  chr: ["chr", "chrom", "chromosome", "#chrom", "#chr"],
  pos: ["pos", "bp", "position", "base_pair_location", "bp_hg19", "pos_b37"],
  effect_allele: ["effect_allele", "ea", "effectallele", "tested_allele", "effect_al"],
  other_allele: ["other_allele", "oa", "nea", "otherallele", "non_effect_allele", "noneffect_allele"],
  beta: ["beta", "effect", "b", "log_or", "logor", "effect_size"],
  se: ["se", "stderr", "standard_error", "se_beta", "sebeta"],
  p: ["p", "pval", "p_value", "pvalue", "p.value", "p-value"],
  eaf: ["eaf", "effect_allele_frequency", "freq_effect", "eaf_effect"],
  info: ["info", "rsq", "r2", "imputationinfo", "imputation_info"],
  n: ["n", "neff", "n_total", "samplesize", "sample_size", "nobs"],
};

// The effect allele by convention; right for most programs, not for all.
export const CONVENTION_NAMES = {
  effect_allele: ["a1", "allele1", "alt"],
  other_allele: ["a2", "allele2", "allele0", "ref"],
  eaf: ["frq", "freq", "af", "maf", "a1freq", "freq1", "af_alt", "alt_freq"],
};

// Layouts of programs whose columns are documented.
export const KNOWN_FORMATS = {
  "BOLT-LMM": {
    signature: ["allele1", "allele0", "a1freq"],
    columns: { snp: "snp", chr: "chr", pos: "bp", effect_allele: "allele1", other_allele: "allele0",
               eaf: "a1freq", info: "info", beta: "beta", se: "se" },
    p: ["p_bolt_lmm", "p_bolt_lmm_inf"],          // the first of these the file has
  },
  SAIGE: {
    signature: ["allele1", "allele2", "af_allele2"],
    columns: { snp: "snpid", chr: "chr", pos: "pos", effect_allele: "allele2", other_allele: "allele1",
               eaf: "af_allele2", info: "imputationinfo", beta: "beta", se: "se", n: "n" },
    p: ["p.value"],
  },
};

export const REQUIRED_ROLES = ["effect_allele", "other_allele", "beta", "se"];
export const ROLES = Object.keys(COLUMN_NAMES);

export const BUILD_MIN_SHARE = 0.9;      // paired by rsID: positions equal in at least this share
export const BUILD_MIN_RATIO = 10;       // paired by position: one build at least this many times the other
export const MIN_COMPARED = 100;         // fewer variants than this decide nothing
export const ANCESTRY_MIN_CORRELATION = 0.9;
export const MIN_INFO = 0.9;

// ---- columns ---------------------------------------------------------------------

// Which column plays which role.
//   columns     role -> column of the file
//   basis       role -> "given" (by the reader), "format", "name" or "convention"
//   format      the program whose layout was recognised, or null
//   unresolved  role -> candidate columns (none or several) of the roles that
//               could not be settled
// `given` maps a role to a column the reader chose, or to null for "none of
// the columns".
export function mapColumns(header, given = {}) {
  const lower = header.map((name) => name.toLowerCase());
  const columns = {};
  const basis = {};
  const unresolved = {};
  let format = null;
  const set = (role, name, how) => { columns[role] = name; basis[role] = how; };
  const none = Object.keys(given).filter((role) => given[role] === null);
  for (const role of Object.keys(given)) {
    if (given[role] === null) continue;
    if (header.includes(given[role])) set(role, given[role], "given"); else unresolved[role] = [];
  }
  for (const [name, known] of Object.entries(KNOWN_FORMATS)) {
    if (!known.signature.every((s) => lower.includes(s))) continue;
    format = name;
    for (const [role, column] of Object.entries(known.columns)) {
      if (role in columns || none.includes(role)) continue;
      const at = lower.indexOf(column);
      if (at >= 0) set(role, header[at], "format");
    }
    if (!("p" in columns) && !none.includes("p")) {
      const at = known.p.map((p) => lower.indexOf(p)).find((i) => i >= 0);
      if (at !== undefined) set("p", header[at], "format");
    }
    break;
  }
  const taken = () => Object.values(columns);
  const candidates = (names) => header.filter((name, i) => names.includes(lower[i]) && !taken().includes(name));
  for (const role of ROLES) {
    if (role in columns || none.includes(role)) continue;
    const found = candidates(COLUMN_NAMES[role]);
    if (found.length === 1) set(role, found[0], "name"); else if (found.length > 1) unresolved[role] = found;
  }
  for (const role of Object.keys(CONVENTION_NAMES)) {
    if (role in columns || role in unresolved || none.includes(role)) continue;
    const found = candidates(CONVENTION_NAMES[role]);
    if (found.length === 1) set(role, found[0], "convention"); else if (found.length > 1) unresolved[role] = found;
  }
  // An odds ratio in place of a log odds ratio is not converted silently.
  if (!("beta" in columns) && !("beta" in unresolved)) {
    unresolved.beta = header.filter((name, i) => ["or", "odds_ratio", "oddsratio"].includes(lower[i]));
  }
  for (const role of REQUIRED_ROLES) if (!(role in columns) && !(role in unresolved)) unresolved[role] = [];
  if (!("snp" in columns) && (!("chr" in columns) || !("pos" in columns))) unresolved.snp = unresolved.snp || [];
  return { columns, basis, format, unresolved };
}

// Roles that must be settled before the file can be used and are not.
export function blockingRoles(map) {
  const named = "snp" in map.columns || ("chr" in map.columns && "pos" in map.columns);
  return Object.keys(map.unresolved)
    .filter((role) => REQUIRED_ROLES.includes(role) || role === "snp" || role === "p")
    .filter((role) => !(role === "snp" && named));
}

// ---- reading -----------------------------------------------------------------------

const NA = new Set(["NA", "NaN", "nan", ".", ""]);

// A cell as a number; NaN where the file has no number.
export function toNumber(cell) {
  if (cell === undefined || cell === null) return NaN;
  const text = cell.trim();
  if (NA.has(text)) return NaN;
  if (text === "Inf" || text === "inf") return Infinity;
  if (text === "-Inf" || text === "-inf") return -Infinity;
  return Number(text);
}

function chromosome(cell) {
  if (cell === undefined || cell === null) return NaN;
  const x = toNumber(cell.replace(/^chr/i, ""));
  return Number.isInteger(x) ? x : NaN;
}

// Tab, comma or blanks, whichever the header line uses.
export function delimiterOf(line) {
  if (line.includes("\t")) return "\t";
  if (line.includes(",")) return ",";
  return " ";
}

export function splitLine(line, delimiter) {
  const cells = delimiter === " " ? line.trim().split(/\s+/) : line.split(delimiter);
  if (delimiter === ",") {
    return cells.map((c) => (c.length > 1 && c.startsWith('"') && c.endsWith('"') ? c.slice(1, -1) : c));
  }
  return cells;
}

// The lines of a file, plain or gzip. `blob` is a File the reader chose, or
// any Blob. `progress(bytes)` is told how far into the file the reading is.
async function* linesOf(blob, progress = null) {
  const head = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
  let read = 0;
  let stream = blob.stream();
  if (progress) {
    stream = stream.pipeThrough(new TransformStream({
      transform(chunk, controller) { read += chunk.byteLength; progress(read); controller.enqueue(chunk); },
    }));
  }
  if (head.length === 2 && head[0] === 0x1f && head[1] === 0x8b) {
    if (typeof DecompressionStream === "undefined") {
      throw new Error("This browser cannot unpack compressed files. Please use a current version of " +
                      "Chrome, Edge, Firefox or Safari, or unpack the file first.");
    }
    stream = stream.pipeThrough(new DecompressionStream("gzip"));
  }
  const reader = stream.pipeThrough(new TextDecoderStream("utf-8")).getReader();
  let rest = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      const text = rest + value;
      let from = 0;
      for (;;) {
        const at = text.indexOf("\n", from);
        if (at < 0) break;
        yield text.charCodeAt(at - 1) === 13 ? text.slice(from, at - 1) : text.slice(from, at);
        from = at + 1;
      }
      rest = text.slice(from);
    }
    if (rest !== "") yield rest.endsWith("\r") ? rest.slice(0, -1) : rest;
  } finally {
    reader.cancel().catch(() => {});
  }
}

// The top of a file: the lines in front of the header that start with ##
// (text of the file, shown as such and never acted on), the header and the
// first rows.
export async function readTop(blob, rows = 5) {
  const comments = [];
  let header = null;
  let delimiter = null;
  const first = [];
  for await (const line of linesOf(blob)) {
    if (header === null) {
      if (line.startsWith("##")) { if (comments.length < 20) comments.push(line); continue; }
      if (line.trim() === "") continue;
      delimiter = delimiterOf(line);
      header = splitLine(line, delimiter);
      continue;
    }
    if (line === "") continue;
    first.push(splitLine(line, delimiter));
    if (first.length >= rows) break;
  }
  if (header === null || header.length < 2) {
    throw new Error("The file could not be read as a table: no header line with several columns was found.");
  }
  return { comments, header, delimiter, rows: first };
}

// ---- the variants of the fit as the reference ----------------------------------------

const COMPLEMENT = { A: "T", C: "G", G: "C", T: "A" };
export const complement = (allele) => allele.replace(/[ACGT]/g, (base) => COMPLEMENT[base]);
export const isPalindromic = (a1, a2) => ["AT", "TA", "CG", "GC"].includes(a1 + a2);

export const BUILDS = [["GRCh37", "pos_grch37"], ["GRCh38", "pos_grch38"]];

// The variants of a fit that a file can be matched on. Left out, as in the
// pipeline's reference table: variants whose two alleles are complementary
// (A/T, C/G), because their strand cannot be told, positions that occur twice
// and names that occur twice; and variants whose alleles the report does not
// give. `columns` is the variant table of the fit, column-wise; `frequency`
// the frequency of the effect allele of every variant in the panel's
// ancestry, in the order of the table, or null.
export function makeReference(columns, frequency = null) {
  const ids = columns.variant;
  const size = ids.length;
  const chr = (columns.chr || []).map((c) => chromosome(c === null || c === undefined ? undefined : String(c)));
  const builds = BUILDS.filter(([, column]) => (columns[column] || []).some((p) => typeof p === "number")).map(([name]) => name);
  const position = {};
  for (const [name, column] of BUILDS) if (builds.includes(name)) position[name] = columns[column];
  const key = (i, build) => {
    const pos = position[build][i];
    return Number.isNaN(chr[i]) || typeof pos !== "number" ? null : `${chr[i]} ${pos}`;
  };
  const seen = new Map();
  const count = (k) => { if (k !== null) seen.set(k, (seen.get(k) || 0) + 1); };
  for (let i = 0; i < size; i++) {
    count(`name ${ids[i]}`);
    for (const build of builds) count(`${build} ${key(i, build)}`);
  }
  const once = (k) => seen.get(k) === 1;
  const row = [];
  let unoriented = 0;
  for (let i = 0; i < size; i++) {
    const a1 = columns.effect_allele ? columns.effect_allele[i] : null;
    const a2 = columns.other_allele ? columns.other_allele[i] : null;
    if (!a1 || !a2) continue;
    if (isPalindromic(a1.toUpperCase(), a2.toUpperCase())) { unoriented++; continue; }
    if (!once(`name ${ids[i]}`)) continue;
    if (builds.some((build) => key(i, build) !== null && !once(`${build} ${key(i, build)}`))) continue;
    row.push(i);
  }
  const reference = {
    size,                                              // variants of the fit
    unoriented,                                        // of them A/T or C/G
    builds,
    row,                                               // rows of the fit's table that can be matched
    variant: row.map((i) => ids[i]),
    chr: row.map((i) => chr[i]),
    a1: row.map((i) => columns.effect_allele[i].toUpperCase()),
    a2: row.map((i) => columns.other_allele[i].toUpperCase()),
    freq: frequency ? row.map((i) => (typeof frequency[i] === "number" ? frequency[i] : NaN)) : null,
    position: {},
    byName: new Map(),
    byPosition: {},
  };
  reference.variant.forEach((id, j) => reference.byName.set(id, j));
  for (const build of builds) {
    reference.position[build] = row.map((i) => position[build][i]);
    reference.byPosition[build] = new Map();
    row.forEach((i, j) => { const k = key(i, build); if (k !== null) reference.byPosition[build].set(k, j); });
  }
  return reference;
}

// A block label for every variant of the reference: `count` runs of equal
// length along the genome, for the jackknife of a projection. This is
// position_blocks() of the pipeline, so that the page and the command leave
// out the same variants together: the variants are put in the order of
// chromosome and position (GRCh37 where the report has it, else GRCh38) and
// that order is cut into runs. Null when the report does not place every one
// of the variants.
export function genomeBlocks(reference, count) {
  const n = reference.variant.length;
  const placed = (build) => (reference.position[build] || []).some((p) => Number.isFinite(p));
  const pos = reference.position[placed("GRCh37") ? "GRCh37" : "GRCh38"];
  if (!n || !pos) return null;
  for (let j = 0; j < n; j++) {
    if (!Number.isFinite(reference.chr[j]) || !Number.isFinite(pos[j])) return null;
  }
  const order = Array.from({ length: n }, (_, j) => j)
    .sort((x, y) => reference.chr[x] - reference.chr[y] || pos[x] - pos[y]);
  const runs = Math.min(count, n);
  const labels = new Array(n);
  order.forEach((j, i) => { labels[j] = Math.ceil(((i + 1) * runs) / n); });
  return labels;
}

// ---- one pass over the file ------------------------------------------------------------

// Reads the whole file once. Kept are the rows whose name is a variant of the
// reference or whose position is one of its positions in either build; of all
// other rows only the counts the checks need.
//   hooks.progress(bytesRead, rowsRead)   now and then; may return a promise
export async function scanFile(blob, columns, reference, hooks = {}) {
  const scan = {
    columns, rows: 0, malformed: 0, rsNames: 0, positioned: 0,
    finite: 0, frequent: 0, imputed: 0,         // rows left after each filter, in the pipeline's order
    kept: [],
  };
  let header = null;
  let delimiter = null;
  let at = null;
  let bytes = 0;
  let last = Date.now();
  const has = (role) => role in columns;
  for await (const line of linesOf(blob, (b) => { bytes = b; })) {
    if (header === null) {
      if (line.startsWith("##") || line.trim() === "") continue;
      delimiter = delimiterOf(line);
      header = splitLine(line, delimiter);
      at = {};
      for (const [role, name] of Object.entries(columns)) {
        at[role] = header.indexOf(name);
        if (at[role] < 0) throw new Error(`The file has no column called "${name}".`);
      }
      continue;
    }
    if (line === "") continue;
    const cells = splitLine(line, delimiter);
    if (cells.length !== header.length) { scan.malformed++; continue; }
    scan.rows++;

    const snp = has("snp") ? cells[at.snp] : null;
    if (snp !== null && /^rs[0-9]+$/.test(snp)) scan.rsNames++;
    const chr = has("chr") ? chromosome(cells[at.chr]) : NaN;
    const pos = has("pos") ? toNumber(cells[at.pos]) : NaN;
    if (!Number.isNaN(chr) && !Number.isNaN(pos)) scan.positioned++;

    const beta = toNumber(cells[at.beta]);
    const se = toNumber(cells[at.se]);
    let level = 0;                                 // how many of the three filters the row passes, in order
    let ok = Number.isFinite(beta) && Number.isFinite(se) && se > 0;
    if (ok && has("p")) { const p = toNumber(cells[at.p]); ok = p >= 0 && p <= 1; }
    if (ok && has("n")) { const n = toNumber(cells[at.n]); ok = Number.isFinite(n) && n > 0; }
    const eaf = has("eaf") ? toNumber(cells[at.eaf]) : NaN;
    if (ok) {
      scan.finite++;
      level = 1;
      if (!has("eaf") || (eaf > 0.01 && eaf < 0.99)) {
        scan.frequent++;
        level = 2;
        if (!has("info") || toNumber(cells[at.info]) > MIN_INFO) { scan.imputed++; level = 3; }
      }
    }

    let wanted = snp !== null && reference.byName.has(snp);
    if (!wanted && !Number.isNaN(chr) && !Number.isNaN(pos)) {
      const key = `${chr} ${pos}`;
      wanted = reference.builds.some((build) => reference.byPosition[build].has(key));
    }
    if (wanted) {
      scan.kept.push({
        snp, chr, pos, beta, se, eaf, level,
        ea: String(cells[at.effect_allele]).toUpperCase(), oa: String(cells[at.other_allele]).toUpperCase(),
      });
    }
    if (hooks.progress && (scan.rows & 0x3fff) === 0 && Date.now() - last > 60) {
      await hooks.progress(bytes, scan.rows);
      last = Date.now();
    }
  }
  if (header === null) throw new Error("The file has no header line.");
  if (hooks.progress) await hooks.progress(bytes, scan.rows);
  return scan;
}

// ---- build ------------------------------------------------------------------------------

// Share of the file's variants whose position is the reference's, in each
// build of the reference. With rsIDs the variants are paired by name and the
// share is among those found; without, a position either is a position of the
// reference in that build or is not, and the share is among all rows.
export function buildEvidence(scan, reference) {
  const byName = "snp" in scan.columns && scan.rows > 0 && scan.rsNames / scan.rows > 0.5;
  const evidence = { paired_by: byName ? "rsID" : "position", compared: 0 };
  if (byName) {
    const found = scan.kept.filter((row) => reference.byName.has(row.snp) && !Number.isNaN(row.pos));
    evidence.compared = found.length;
    for (const build of reference.builds) {
      let equal = 0;
      let unknown = false;
      for (const row of found) {
        const j = reference.byName.get(row.snp);
        const samePosition = row.pos === reference.position[build][j];
        if (Number.isNaN(row.chr)) { if (samePosition) unknown = true; continue; }
        if (samePosition && row.chr === reference.chr[j]) equal++;
      }
      evidence[build] = !found.length || unknown ? null : equal / found.length;
    }
  } else {
    evidence.compared = scan.positioned;
    for (const build of reference.builds) {
      let hits = 0;
      for (const row of scan.kept) {
        if (!Number.isNaN(row.chr) && !Number.isNaN(row.pos) && reference.byPosition[build].has(`${row.chr} ${row.pos}`)) hits++;
      }
      evidence[build] = scan.rows ? hits / scan.rows : null;
    }
  }
  return evidence;
}

// The build the evidence points to, or null when it points to none. A
// reference that knows one build only cannot weigh it against the other; the
// positions then have to agree for at least the share that names require.
export function detectBuild(evidence, reference) {
  const builds = reference.builds;
  if (!builds.length || evidence.compared < MIN_COMPARED) return null;
  if (builds.some((build) => evidence[build] === null || evidence[build] === undefined)) return null;
  if (builds.length === 1) {
    return evidence.paired_by === "rsID" && evidence[builds[0]] >= BUILD_MIN_SHARE ? builds[0] : null;
  }
  const best = evidence[builds[0]] >= evidence[builds[1]] ? builds[0] : builds[1];
  const other = evidence[builds.find((build) => build !== best)];
  const clear = evidence.paired_by === "rsID"
    ? evidence[best] >= BUILD_MIN_SHARE && other < BUILD_MIN_SHARE
    : evidence[best] > 0 && evidence[best] >= BUILD_MIN_RATIO * other;
  return clear ? best : null;
}

// ---- pairing, direction, frequencies --------------------------------------------------------

// For every kept row: its variant of the reference, and how the alleles sit.
// Rows are paired by position in `build` where the file has positions and the
// build is known; a file without positions, or whose build is not known, is
// paired by name.
//    1  the effect allele is the reference's (possibly on the other strand)
//   -1  the effect allele is the reference's other allele
//    0  the alleles are not those of the reference
// `swap` exchanges the two allele columns of the file.
export function pairWithReference(scan, reference, build, swap = false) {
  const positions = "chr" in scan.columns && "pos" in scan.columns;
  const byPosition = positions && (Boolean(build) || !("snp" in scan.columns));
  const lookup = byPosition ? reference.byPosition[build || reference.builds[0]] : reference.byName;
  const at = new Int32Array(scan.kept.length).fill(-1);
  const direction = new Int8Array(scan.kept.length);
  scan.kept.forEach((row, i) => {
    const j = byPosition
      ? (Number.isNaN(row.chr) || Number.isNaN(row.pos) ? undefined : lookup && lookup.get(`${row.chr} ${row.pos}`))
      : lookup.get(row.snp);
    if (j === undefined) return;
    at[i] = j;
    const ea = swap ? row.oa : row.ea;
    const oa = swap ? row.ea : row.oa;
    const a1 = reference.a1[j];
    const a2 = reference.a2[j];
    if ((ea === a1 && oa === a2) || (ea === complement(a1) && oa === complement(a2))) direction[i] = 1;
    else if ((ea === a2 && oa === a1) || (ea === complement(a2) && oa === complement(a1))) direction[i] = -1;
  });
  return { at, direction, paired_by: byPosition ? "position" : "name" };
}

// Correlation between the frequency of the reference's effect allele in the
// file and in the reference, over the paired variants; null without
// frequencies on either side or with too few variants.
export function frequencyAgreement(scan, reference, pairing) {
  if (!("eaf" in scan.columns) || !reference.freq) return { correlation: null, compared: 0 };
  const x = [];
  const y = [];
  scan.kept.forEach((row, i) => {
    if (pairing.direction[i] === 0 || Number.isNaN(row.eaf)) return;
    const ref = reference.freq[pairing.at[i]];
    x.push(pairing.direction[i] === 1 ? row.eaf : 1 - row.eaf);
    y.push(ref);
  });
  if (x.length < MIN_COMPARED) return { correlation: null, compared: x.length };
  const mean = (v) => v.reduce((s, a) => s + a, 0) / v.length;
  const mx = mean(x);
  const my = mean(y);
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < x.length; i++) {
    sxy += (x[i] - mx) * (y[i] - my);
    sxx += (x[i] - mx) ** 2;
    syy += (y[i] - my) ** 2;
  }
  const r = sxy / Math.sqrt(sxx * syy);
  return { correlation: Number.isFinite(r) ? r : null, compared: x.length };
}

// ---- the harmonized trait ---------------------------------------------------------------------

// The file against the reference: filters, pairing, the effect counted for
// the reference's effect allele. Returns the trait at the variants of the
// reference, in the order of the reference, and the count of variants left
// after every step. A variant the file reports more than once is left out
// altogether: there is no telling which of its rows is the estimate.
export function harmonize(scan, reference, build, swap = false) {
  const pairing = pairWithReference(scan, reference, build, swap);
  const counts = {
    finite_effect_and_se: scan.finite,
    frequency_between_1_and_99_percent: scan.frequent,
    info_above_minimum: scan.imputed,
    in_reference: 0, alleles_match: 0, not_duplicated: 0,
  };
  const times = new Map();
  const good = [];
  scan.kept.forEach((row, i) => {
    if (row.level < 3 || pairing.at[i] < 0) return;
    counts.in_reference++;
    if (pairing.direction[i] === 0) return;
    counts.alleles_match++;
    times.set(pairing.at[i], (times.get(pairing.at[i]) || 0) + 1);
    good.push(i);
  });
  const rows = good.filter((i) => times.get(pairing.at[i]) === 1).sort((a, b) => pairing.at[a] - pairing.at[b]);
  counts.not_duplicated = rows.length;
  return {
    counts, pairing,
    table: {
      variant: rows.map((i) => reference.variant[pairing.at[i]]),
      b: rows.map((i) => scan.kept[i].beta * pairing.direction[i]),
      se: rows.map((i) => scan.kept[i].se),
    },
  };
}
