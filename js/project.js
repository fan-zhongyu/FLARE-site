// The projection of one trait onto the factors of a fit.
//
// This is flare_project() of the FLARE R package, step for step, so that the
// page gives the numbers the package gives. The scores U of the fit stay as
// they are and one column of loadings w is solved for the new trait:
//
//     z_i = b_i / s_i,     a_i = u_i * unit / s_i,
//     minimize  1/2 sum_i (z_i - a_i' w)^2 + tau * sum_k |w_k|
//
// with tau taken from the fit (it is the penalty a column of loadings had in
// the fit) and the unit of the trait set by the rule of the fit. The problem
// has one unknown per factor and is solved through its Gram matrix by cyclic
// coordinate descent. The loadings on the scale of b are w * unit.
//
// The function this follows is that of FLARE 4.0.0, the version that made the
// fits of the atlas; tests/project.test.mjs compares the two on cases
// computed in R.
//
// Extra variance. Since FLARE 4.0.0 a fit adds to the noise of every trait a
// variance d for effects of a variant on that trait alone, and works with
// the standard errors of the trait multiplied by sqrt(1 + d). The fit
// estimates d from the whole panel, which a projected trait was not part
// of. A projected trait gets its d from what its Z-scores leave after an
// unpenalized regression on the scores (extraVariance below). Its standard
// errors are multiplied by sqrt(1 + d) before anything else. flare_project()
// does the same with its default settings; the rule written out on its own
// in R is tools/projection-extra-variance.R, and the evidence for it is in
// validation/extra-variance.

import { rRandom } from "./rng.js";

export const FOLLOWS = "flare_project() of FLARE 4.0.0";
export const EXTRA_VARIANCE_RULE = "residual of the trait on the scores of the fit";

export class ProjectionError extends Error {
  constructor(code, message, data = {}) {
    super(message);
    this.code = code;
    Object.assign(this, data);
  }
}

// Minimizer of 1/2 w'Gw - c'w + tau |w|_1. G is K x K, row after row.
// A sweep that moves no fitted value by more than tol * sqrt(zz) ends it.
export function solve(G, c, tau, zz, { start = null, tol = 1e-10, maxSweeps = 100000 } = {}) {
  const K = c.length;
  const w = new Float64Array(K);
  if (start) w.set(start);
  const active = [];
  for (let k = 0; k < K; k++) {
    if (G[k * K + k] > 0) active.push(k); else w[k] = 0;
  }
  const limit = tol * Math.sqrt(Math.max(zz, Number.MIN_VALUE));
  let sweeps = 0;
  let converged = active.length === 0;
  while (!converged && sweeps < maxSweeps) {
    sweeps++;
    let moved = 0;
    for (const k of active) {
      const d = G[k * K + k];
      let dot = 0;
      for (let l = 0; l < K; l++) dot += G[k * K + l] * w[l];
      const rho = c[k] - dot + d * w[k];
      const next = Math.sign(rho) * Math.max(Math.abs(rho) - tau, 0) / d;
      const step = Math.abs(next - w[k]) * Math.sqrt(d);
      if (step > moved) moved = step;
      w[k] = next;
    }
    converged = moved <= limit;
  }
  return { w, sweeps, converged };
}

// Share of sum(z^2) that the fitted values account for.
export function explainedShare(G, c, w, zz) {
  if (!(zz > 0)) return null;
  const K = c.length;
  let cw = 0;
  let wGw = 0;
  for (let k = 0; k < K; k++) {
    cw += c[k] * w[k];
    let row = 0;
    for (let l = 0; l < K; l++) row += G[k * K + l] * w[l];
    wGw += w[k] * row;
  }
  return 1 - (zz - 2 * cw + wGw) / zz;
}

function median(values) {
  const sorted = Float64Array.from(values).sort();
  const half = sorted.length >> 1;
  return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2;
}

// The unit of a trait by the rule of the fit: with scale "reference" its
// median standard error over b_ref, leaving out standard errors more than
// `ratio` times the smallest; with scale "native", one.
export function traitUnit(se, { scale, bRef, ratio = 100 }) {
  if (scale === "native") return 1;
  let floor = Infinity;
  for (const s of se) if (s < floor) floor = s;
  const kept = [];
  for (const s of se) if (s <= floor * ratio) kept.push(s);
  return median(kept) / bRef;
}

// Gram matrix and right-hand side of the rows `rows` of S (n x K), every row
// i scaled by weight[at(i)]; `order` maps the position in the trait to the
// row of S (the identity, or a permutation).
function accumulate(S, K, weight, z, order, from, to, G, c) {
  const a = new Float64Array(K);
  for (let i = from; i < to; i++) {
    const row = (order ? order[i] : i) * K;
    const wi = weight[i];
    const zi = z[i];
    for (let k = 0; k < K; k++) a[k] = S[row + k] * wi;
    for (let k = 0; k < K; k++) {
      const ak = a[k];
      if (ak === 0) continue;
      c[k] += ak * zi;
      const base = k * K;
      for (let l = 0; l <= k; l++) G[base + l] += ak * a[l];
    }
  }
}

// The same over the rows of S listed in `rows`, every row with its own
// weight and z.
function accumulateRows(S, K, weight, z, rows, G, c) {
  const a = new Float64Array(K);
  for (const i of rows) {
    const wi = weight[i];
    const zi = z[i];
    for (let k = 0; k < K; k++) a[k] = S[i * K + k] * wi;
    for (let k = 0; k < K; k++) {
      const ak = a[k];
      if (ak === 0) continue;
      c[k] += ak * zi;
      const base = k * K;
      for (let l = 0; l <= k; l++) G[base + l] += ak * a[l];
    }
  }
}

function mirror(G, K) {
  for (let k = 0; k < K; k++) for (let l = 0; l < k; l++) G[l * K + k] = G[k * K + l];
}

// What is left of sum(z^2) after an unpenalized regression: zz - c'G^-1 c,
// through the Cholesky factor of G. A column without weight, or one that
// repeats columns before it, is left out; `rank` counts the columns used.
export function residualSum(G, c, zz) {
  const K = c.length;
  const rows = [];
  const used = [];
  const y = [];
  for (let k = 0; k < K; k++) {
    const diagonal = G[k * K + k];
    if (!(diagonal > 0)) continue;
    const row = new Float64Array(used.length + 1);
    let squares = 0;
    for (let j = 0; j < used.length; j++) {
      let s = G[k * K + used[j]];
      for (let m = 0; m < j; m++) s -= row[m] * rows[j][m];
      row[j] = s / rows[j][j];
      squares += row[j] * row[j];
    }
    const pivot = diagonal - squares;
    if (!(pivot > 1e-10 * diagonal)) continue;
    row[used.length] = Math.sqrt(pivot);
    let s = c[k];
    for (let j = 0; j < used.length; j++) s -= row[j] * y[j];
    y.push(s / row[used.length]);
    rows.push(row);
    used.push(k);
  }
  let explained = 0;
  for (const v of y) explained += v * v;
  return { rss: Math.max(zz - explained, 0), rank: used.length };
}

// The extra variance of a trait and the multiplier of its standard errors.
//   scores   n x K, row after row: the scores of the factors that passed the
//            screen at the variants where the trait has an estimate
//   source   how the fit treated extra variance (fit$extra_variance$source of
//            FLARE 4.0.0); absent or "none" for a fit made without it
// With n variants and r columns in use, d = max(0, RSS / (n - r) - 1).
export function extraVariance(scores, K, b, se, source) {
  if (!source || source === "none") return { d: 0, seFactor: 1, source: "fit without extra variance" };
  const n = b.length;
  const z = new Float64Array(n);
  const weight = new Float64Array(n);
  let zz = 0;
  for (let i = 0; i < n; i++) {
    z[i] = b[i] / se[i];
    weight[i] = 1 / se[i];
    zz += z[i] * z[i];
  }
  const G = new Float64Array(K * K);
  const c = new Float64Array(K);
  accumulate(scores, K, weight, z, null, 0, n, G, c);
  mirror(G, K);
  const { rss, rank } = residualSum(G, c, zz);
  if (n - rank < 1) return { d: 0, seFactor: 1, source: "too few variants" };
  const d = Math.max(0, rss / (n - rank) - 1);
  return { d, seFactor: Math.sqrt(1 + d), source: "residual" };
}

// The trait at the variants of the fit, and everything the solver needs.
//
//   basis   { variants: [id], scores: [[one number per factor]], factors: [name],
//             keep: [name], tau, scale, b_ref, extra_variance?: how the fit treated
//             extra variance, loadings?: { rows: [trait], values: [[...]] } }
//   trait   { variant: [id], b: [number], se: [number] }; an estimate that is
//           not a finite number, or a standard error that is not positive,
//           counts as absent
//   seFactor   a multiplier of the standard errors to use in place of the
//              estimated one
export function prepare(basis, trait, { factors = null, unit = null, unitSeRatio = 100, minOverlap = 0.8,
                                        seFactor = null } = {}) {
  const panel = basis.variants;
  if (new Set(panel).size !== panel.length) {
    throw new ProjectionError("basis", "The scores must carry unique variant names.");
  }
  if (trait.b.length !== trait.se.length || trait.b.length !== trait.variant.length) {
    throw new ProjectionError("input", "The trait needs one estimate and one standard error per variant.");
  }
  const usable = new Map();
  for (let i = 0; i < trait.variant.length; i++) {
    const id = trait.variant[i];
    const b = trait.b[i];
    const s = trait.se[i];
    if (id === null || id === undefined || !Number.isFinite(b) || !Number.isFinite(s) || !(s > 0)) continue;
    if (usable.has(id)) {
      throw new ProjectionError("input", "A variant occurs more than once among the estimates of the new trait.");
    }
    usable.set(id, i);
  }
  const matched = [];
  const source = [];
  for (let i = 0; i < panel.length; i++) {
    const at = usable.get(panel[i]);
    if (at !== undefined) { matched.push(i); source.push(at); }
  }
  const n = matched.length;
  const overlap = { panel: panel.length, matched: n, share: panel.length ? n / panel.length : 0 };
  if (!(minOverlap >= 0 && minOverlap <= 1)) {
    throw new ProjectionError("input", "minOverlap must be one number between 0 and 1.");
  }
  if (n === 0 || overlap.share < minOverlap) {
    throw new ProjectionError("overlap_low",
      `The new trait has an estimate at ${n} of the ${panel.length} variants of the fit ` +
      `(${(100 * overlap.share).toFixed(1)}%), fewer than ${100 * minOverlap}%.`, { overlap });
  }

  const names = factors === null ? basis.keep : factors;
  const index = names.map((name) => basis.factors.indexOf(name));
  if (!index.length || index.some((j) => j < 0) || new Set(index).size !== index.length) {
    throw new ProjectionError("input", "The factors to project on must be distinct factors of the fit.");
  }
  const K = index.length;

  const b = new Float64Array(n);
  const se = new Float64Array(n);
  for (let i = 0; i < n; i++) { b[i] = trait.b[source[i]]; se[i] = trait.se[source[i]]; }

  // The extra variance of the trait, always over the factors that passed the
  // screen, whichever factors the trait is projected on.
  let extra;
  if (seFactor !== null) {
    if (!(Number.isFinite(seFactor) && seFactor >= 1)) {
      throw new ProjectionError("input", "The multiplier of the standard errors must be a number of at least 1.");
    }
    extra = { d: seFactor * seFactor - 1, seFactor, source: "given" };
  } else {
    const kept = basis.keep.map((name) => basis.factors.indexOf(name));
    if (kept.some((j) => j < 0)) throw new ProjectionError("basis", "The fit names a kept factor it does not have.");
    const scores = new Float64Array(n * kept.length);
    for (let i = 0; i < n; i++) {
      const row = basis.scores[matched[i]];
      for (let k = 0; k < kept.length; k++) scores[i * kept.length + k] = row[kept[k]];
    }
    extra = extraVariance(scores, kept.length, b, se, basis.extra_variance);
  }
  if (extra.seFactor !== 1) for (let i = 0; i < n; i++) se[i] *= extra.seFactor;

  const u = unit === null ? traitUnit(se, { scale: basis.scale, bRef: basis.b_ref, ratio: unitSeRatio }) : unit;
  if (!(Number.isFinite(u) && u > 0)) throw new ProjectionError("input", "The unit of the trait must be one positive number.");
  if (!(Number.isFinite(basis.tau) && basis.tau >= 0)) {
    throw new ProjectionError("basis", "The fit carries no usable penalty (tau).");
  }

  const z = new Float64Array(n);
  const weight = new Float64Array(n);
  const S = new Float64Array(n * K);
  let zz = 0;
  for (let i = 0; i < n; i++) {
    z[i] = b[i] / se[i];
    weight[i] = u / se[i];
    zz += z[i] * z[i];
    const row = basis.scores[matched[i]];
    for (let k = 0; k < K; k++) S[i * K + k] = row[index[k]];
  }
  const G = new Float64Array(K * K);
  const c = new Float64Array(K);
  accumulate(S, K, weight, z, null, 0, n, G, c);
  mirror(G, K);
  return { n, K, names, index, matched, S, z, weight, zz, G, c, unit: u, tau: basis.tau, overlap, extraVariance: extra };
}

// The whole projection. `hooks.tick(stage, done, total)` is called now and
// then during the two long parts ("jackknife", "permutations"); it may return
// a promise, which is awaited so that a page can redraw, and the value false,
// which stops the computation.
export async function project(basis, trait, options = {}, hooks = {}) {
  const { blocks = 200, permutations = 1000, similar = 10, seed = 1, tol = 1e-10, maxSweeps = 100000 } = options;
  const p = prepare(basis, trait, options);
  const { n, K, S, z, weight, zz, G, c, unit, tau } = p;
  const tick = async (stage, done, total) => {
    if (hooks.tick && (await hooks.tick(stage, done, total)) === false) {
      throw new ProjectionError("cancelled", "The projection was stopped.");
    }
  };

  const full = solve(G, c, tau, zz, { tol, maxSweeps });
  const w = full.w;
  const explained = explainedShare(G, c, w, zz);

  // Jackknife: the variants the trait has are cut into blocks and every block
  // is left out in turn. `blocks` is one number, the number of blocks, which
  // are then runs of consecutive variants in the order of the fit; or one
  // label per variant of the fit, and variants with the same label are left
  // out together (the page gives labels that follow the genome).
  let stability = null;
  let members = [];            // per block, the rows it holds
  if (Array.isArray(blocks) && blocks.length > 1) {
    if (blocks.length !== basis.variants.length) {
      throw new ProjectionError("input", "blocks must be one number, or one label per variant of the fit.");
    }
    const byLabel = new Map();
    p.matched.forEach((at, i) => {
      const label = blocks[at];
      if (label === null || label === undefined || Number.isNaN(label)) {
        throw new ProjectionError("input", "A variant of the fit has no block label.");
      }
      if (!byLabel.has(label)) byLabel.set(label, []);
      byLabel.get(label).push(i);
    });
    members = [...byLabel.keys()].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0)).map((label) => byLabel.get(label));
  } else {
    const wanted = Array.isArray(blocks) ? blocks[0] : blocks;
    const runs = Number.isFinite(wanted) && wanted >= 1 ? Math.min(Math.trunc(wanted), n) : 0;
    members = Array.from({ length: runs }, () => []);
    if (runs) for (let i = 0; i < n; i++) members[Math.ceil(((i + 1) * runs) / n) - 1].push(i);
  }
  const nBlocks = members.length;
  if (nBlocks >= 2) {
    const leaveOut = [];
    const Gg = new Float64Array(K * K);
    const cg = new Float64Array(K);
    for (let g = 0; g < nBlocks; g++) {
      Gg.fill(0);
      cg.fill(0);
      accumulateRows(S, K, weight, z, members[g], Gg, cg);
      mirror(Gg, K);
      let zg = 0;
      for (const i of members[g]) zg += z[i] * z[i];
      for (let j = 0; j < K * K; j++) Gg[j] = G[j] - Gg[j];
      for (let k = 0; k < K; k++) cg[k] = c[k] - cg[k];
      leaveOut.push(solve(Gg, cg, tau, zz - zg, { start: w, tol, maxSweeps }).w);
      await tick("jackknife", g + 1, nBlocks);
    }
    const se = new Float64Array(K);
    const agreement = new Float64Array(K);
    for (let k = 0; k < K; k++) {
      let mean = 0;
      for (const row of leaveOut) mean += row[k];
      mean /= nBlocks;
      let ss = 0;
      let same = 0;
      for (const row of leaveOut) {
        ss += (row[k] - mean) ** 2;
        if (Math.sign(row[k]) === Math.sign(w[k])) same++;
      }
      se[k] = Math.sqrt(((nBlocks - 1) / nBlocks) * ss);
      agreement[k] = same / nBlocks;
    }
    stability = { se: Array.from(se, (x) => x * unit), seUnit: Array.from(se), signAgreement: Array.from(agreement) };
  }

  // Permutation of the scores against the trait.
  let permutation = null;
  let onFactors = null;
  const count = Math.trunc(permutations);
  if (count > 0) {
    const random = rRandom(seed);
    const under = new Array(count);
    const Gp = new Float64Array(K * K);
    const cp = new Float64Array(K);
    for (let r = 0; r < count; r++) {
      const order = random.permutation(n);
      Gp.fill(0);
      cp.fill(0);
      accumulate(S, K, weight, z, order, 0, n, Gp, cp);
      mirror(Gp, K);
      under[r] = explainedShare(Gp, cp, solve(Gp, cp, tau, zz, { tol, maxSweeps }).w, zz);
      await tick("permutations", r + 1, count);
    }
    permutation = { explained: under, p: (1 + under.filter((x) => x >= explained).length) / (1 + count) };
    onFactors = under.every((x) => x < explained);
  }

  // Fitted traits whose loadings point the same way.
  let alike = null;
  if (basis.loadings && similar > 0) {
    let own = 0;
    for (let k = 0; k < K; k++) own += w[k] * w[k];
    own = Math.sqrt(own);
    const all = [];
    basis.loadings.values.forEach((row, t) => {
      let dot = 0;
      let size = 0;
      for (let k = 0; k < K; k++) {
        const v = row[p.index[k]];
        dot += v * w[k];
        size += v * v;
      }
      size = Math.sqrt(size) * own;
      if (size > 0) all.push({ trait: basis.loadings.rows[t], cosine: dot / size });
    });
    all.sort((x, y) => y.cosine - x.cosine);       // equal cosines keep the order of the traits
    alike = all.slice(0, similar);
  }

  return {
    factors: p.names,
    // "+ 0": a loading the solver set to zero from below is zero, not minus zero
    loadings: Array.from(w, (x) => x * unit + 0),  // on the scale of b
    loadingsUnit: Array.from(w, (x) => x + 0),     // in the fitting unit of the trait
    stability, explained, onFactors, permutation,
    extraVariance: p.extraVariance,                // d, the multiplier of the standard errors, where it came from
    similar: alike, overlap: p.overlap, unit, tau,
    sweeps: full.sweeps, converged: full.converged, blocks: nBlocks,
  };
}
