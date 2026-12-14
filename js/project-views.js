// What the projection page looks like: state in, markup out. As in views.js,
// nothing here touches the page; projector.js listens and redraws.

import { esc, fmt } from "./views.js";
import { factorLabel, factorNumber, traitName } from "./report.js";
import { ROLES, REQUIRED_ROLES, blockingRoles } from "./sumstats.js";
import { MIN_OVERLAP } from "./project-checks.js";
import { FOLLOWS, EXTRA_VARIANCE_RULE } from "./project.js";

const count = (n) => (typeof n === "number" ? n.toLocaleString("en-US") : "–");
const percent = (x, digits = 3) => (x === null || x === undefined ? "–" : `${Number((100 * x).toPrecision(digits))}%`);
// A permutation P is at least 1 / (1 + number of permutations); it is written out, not as a power of ten.
const probability = (p) => (p >= 1e-4 ? String(Number(p.toPrecision(3))) : fmt(p));
const sizeWords = (bytes) => (bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1e3))} KB` : `${fmt(bytes / 1e6)} MB`);

const ROLE_WORDS = {
  snp: "Variant name (rsID)", chr: "Chromosome", pos: "Position", effect_allele: "Effect allele",
  other_allele: "Other allele", beta: "Effect (beta or log odds ratio)", se: "Standard error", p: "P-value",
  eaf: "Effect-allele frequency", info: "Imputation quality", n: "Sample size",
};
const BASIS_WORDS = {
  given: "chosen by you", name: "recognised by its name", convention: "by convention; the frequencies are checked",
};

function step(n, title, body, { done = false, summary = "", idle = false } = {}) {
  const state = idle ? " fx-step-idle" : done ? " fx-step-done" : "";
  return `<section class="fx-step${state}" data-step="${n}"><h2><span class="fx-step-n">${n}</span> ${esc(title)}` +
    `${done && summary ? ` <span class="fx-step-summary">${esc(summary)}</span>` : ""}</h2>${idle ? "" : body}</section>`;
}

// ---- 1: the fit ---------------------------------------------------------------------

function fitStep(ctx) {
  const { fits, fit, panel } = ctx;
  if (!fits.length) {
    return step(1, "Choose a fit", `<p class="fx-warning">No fit of the atlas carries what a projection needs yet.</p>`);
  }
  const options = fits.map((f) =>
    `<option value="${esc(f.id)}"${fit && f.id === fit.id ? " selected" : ""}>${esc(f.panelName)} · ${esc(f.graphName)}</option>`).join("");
  let body = `<label class="fx-field fx-inline"><span>Fit</span><select class="fx-select" data-action="fit" data-key="fit">${options}</select></label>`;
  if (panel.status === "loading") body += `<p class="fx-note">Reading the fit…</p>`;
  if (panel.status === "error") body += `<p class="fx-warning">This fit could not be read: ${esc(panel.message)}</p>`;
  if (panel.status === "ready") {
    const r = panel.reference;
    const facts = [
      `${count(fit.traits)} traits`, `${count(panel.basis.keep.length)} factors that passed the noise screen`,
      panel.ancestry ? `ancestry ${panel.ancestry}` : null, panel.cohort ? `cohort ${panel.cohort}` : null,
      `FLARE ${fit.flare_version}`,
    ].filter(Boolean).join(" · ");
    body += `<p>${esc(facts)}. <a href="${esc(ctx.atlasUrl)}?fit=${esc(fit.id)}">See this fit in the atlas</a>.</p>`;
    body += `<p class="fx-note">The projection uses ${count(r.variant.length)} of the ${count(r.size)} variants of this fit` +
      (r.unoriented ? `: ${count(r.unoriented)} have the alleles A/T or C/G, whose strand cannot be told from a file, and are left out` : "") +
      `${r.size - r.unoriented - r.variant.length > 0 ? `; ${count(r.size - r.unoriented - r.variant.length)} more have no alleles in the report or share a name or position` : ""}.` +
      ` Your trait must be of ${esc(panel.ancestry || "the same")} ancestry.</p>`;
    if (fit.example) body += `<p class="fx-banner">This fit is a simulated example. It shows how the page works; its factors mean nothing.</p>`;
  }
  return step(1, "Choose a fit", body);
}

// ---- 2: the file ---------------------------------------------------------------------

function fileStep(ctx) {
  if (ctx.panel.status !== "ready") return step(2, "Choose your summary-statistics file", "", { idle: true });
  const example = ctx.exampleTrait && ctx.fit.example
    ? ` <button type="button" class="fx-button fx-quiet" data-action="example">Use the example trait</button>` : "";
  let body = `<p class="fx-open-buttons fx-left"><label class="fx-button">Choose a file<input type="file" hidden data-pick="trait"></label>${example}</p>` +
    `<p class="fx-note">Plain text or <code>.gz</code>, one row per variant, with a header line. The file is read in your browser; ` +
    `nothing is uploaded.</p>`;
  if (ctx.file) {
    body += `<p><strong>${esc(ctx.file.name)}</strong>${ctx.file.size ? ` · ${esc(sizeWords(ctx.file.size))}` : ""}</p>`;
  }
  if (ctx.top && ctx.top.status === "error") body += `<p class="fx-warning">${esc(ctx.top.message)}</p>`;
  return step(2, "Choose your summary-statistics file", body);
}

// ---- 3: the columns --------------------------------------------------------------------

function columnsStep(ctx) {
  if (!ctx.top || ctx.top.status !== "ready") return step(3, "Confirm the columns", "", { idle: true });
  const { top, map } = ctx;
  const locked = ctx.scan !== null;
  const blocking = blockingRoles(map);
  const rows = ROLES.map((role) => {
    const chosen = map.columns[role] ?? "";
    const options = [`<option value=""${chosen === "" ? " selected" : ""}>(none)</option>`]
      .concat(top.header.map((name) => `<option value="${esc(name)}"${name === chosen ? " selected" : ""}>${esc(name)}</option>`)).join("");
    const how = role in map.columns
      ? (map.basis[role] === "format" ? `layout of ${map.format}` : BASIS_WORDS[map.basis[role]])
      : blocking.includes(role)
        ? (map.unresolved[role] && map.unresolved[role].length
          ? `needed; could be ${map.unresolved[role].join(" or ")}`
          : (role === "snp" ? "needed: a variant name, or chromosome and position" : "needed; no column was recognised"))
        : role in map.unresolved && map.unresolved[role].length ? `could be ${map.unresolved[role].join(" or ")}` : "not in the file";
    const need = REQUIRED_ROLES.includes(role) ? " *" : "";
    return `<tr${blocking.includes(role) ? ' class="fx-hit"' : ""}><th>${esc(ROLE_WORDS[role])}${need}</th>` +
      `<td><select class="fx-select" data-action="column" data-id="${esc(role)}" data-key="column-${esc(role)}"${locked ? " disabled" : ""}>${options}</select></td>` +
      `<td class="fx-note">${esc(how)}</td></tr>`;
  }).join("");
  const head = top.header.map((name) => `<th>${esc(name)}</th>`).join("");
  const first = top.rows.map((cells) => `<tr>${cells.map((cell) => `<td>${esc(cell)}</td>`).join("")}</tr>`).join("");
  let body = `<p>The page recognised the columns as below. Check them against the first rows of your file and correct what is wrong. ` +
    `Needed (*): the two alleles, the effect and its standard error, and either a variant name or chromosome and position.</p>` +
    `<table class="fx-kv fx-columns"><tbody>${rows}</tbody></table>` +
    `<div class="fx-table-wrap"><table class="fx-table fx-compact"><thead><tr>${head}</tr></thead><tbody>${first}</tbody></table></div>`;
  if (top.comments.length) {
    body += `<details class="fx-more"><summary>${top.comments.length} comment lines in front of the header</summary>` +
      `<pre class="fx-pre">${esc(top.comments.join("\n"))}</pre></details>`;
  }
  if (map.unresolved.beta && map.unresolved.beta.some((name) => /^(or|odds_?ratio)$/i.test(name))) {
    body += `<p class="fx-warning">The file gives an odds ratio (${esc(map.unresolved.beta.join(", "))}) and no log odds ratio. ` +
      `The page does not convert it: add a column with the natural logarithm of the odds ratio, with its standard error.</p>`;
  }
  if (!locked) {
    body += blocking.length
      ? `<p class="fx-warning">Still to settle: ${esc(blocking.map((role) => ROLE_WORDS[role]).join(", "))}.</p>`
      : `<p><button type="button" class="fx-button" data-action="read">These are right: read the file</button></p>`;
  }
  const summary = ["beta", "se", "effect_allele", "other_allele"].map((role) => map.columns[role]).filter(Boolean).join(", ");
  return step(3, "Confirm the columns", body, { done: locked, summary });
}

// ---- 4: the checks -----------------------------------------------------------------------

const STATUS_WORDS = { ok: "ok", ask: "question", stop: "stopped", wait: "waiting" };

function checksStep(ctx) {
  const { scan, checks } = ctx;
  if (scan === null) return step(4, "Checks", "", { idle: true });
  if (scan.status === "reading") {
    return step(4, "Checks", `<p data-progress="read">Reading the file… ${esc(scan.text || "")}</p>` +
      `<div class="fx-meter"><div class="fx-meter-fill" data-progress-bar style="width:${Math.round(100 * (scan.share || 0))}%"></div></div>`);
  }
  if (scan.status === "error") {
    return step(4, "Checks", `<p class="fx-warning">The file could not be read: ${esc(scan.message)}</p>` +
      `<p><button type="button" class="fx-button fx-quiet" data-action="columns">Back to the columns</button></p>`);
  }
  const lines = checks.lines.map((l) =>
    `<tr class="fx-check-${l.status}"><th>${esc(l.label)}</th><td><span class="fx-flag fx-flag-${l.status}">${STATUS_WORDS[l.status]}</span></td>` +
    `<td>${esc(l.text)}</td></tr>`).join("");
  let body = `<table class="fx-kv fx-checks"><tbody>${lines}</tbody></table>`;
  for (const q of checks.questions) {
    const options = q.options.map((o) =>
      `<button type="button" class="fx-button${q.answer === o.id ? " fx-chosen" : " fx-quiet"}" data-action="answer" ` +
      `data-id="${esc(q.code)}:${esc(o.id)}"${q.answer === o.id ? ' aria-pressed="true"' : ""}>${esc(o.label)}</button>`).join(" ");
    body += `<div class="fx-question${q.answer === null ? " fx-open-question" : ""}" data-question="${esc(q.code)}">` +
      `<p>${esc(q.text)}</p><p class="fx-open-buttons fx-left">${options}</p></div>`;
  }
  for (const s of checks.stops) body += `<p class="fx-warning" data-stop="${esc(s.code)}">${esc(s.text)}</p>`;
  const running = ctx.run && ctx.run.status === "running";
  const done = ctx.run && ctx.run.status === "done";
  if (!running && !done) {
    body += `<p class="fx-open-buttons fx-left">` +
      (checks.ready ? `<button type="button" class="fx-button" data-action="project">Project the trait</button> ` : "") +
      `<button type="button" class="fx-button fx-quiet" data-action="columns">Back to the columns</button></p>`;
  }
  const summary = checks.overlap ? `${count(checks.overlap.matched)} of ${count(checks.overlap.panel)} variants` : "";
  return step(4, "Checks", body, { done: done || running, summary });
}

// ---- 5: the result -------------------------------------------------------------------------

// Bars around a zero line with a whisker of two standard errors either side.
// `items`: { label, value, se, href? }.
// `muted` draws everything in grey: loadings that are shown but are not to be read.
export function intervalChart(items, { labelWidth = 250, barWidth = 320, valueWidth = 70, rowHeight = 22, muted = false } = {}) {
  if (!items.length) return "";
  const max = Math.max(...items.map((d) => Math.abs(d.value) + 2 * (d.se || 0)), 1e-300);
  const width = labelWidth + barWidth + valueWidth;
  const height = items.length * rowHeight + 8;
  const zero = labelWidth + barWidth / 2;
  const x = (v) => zero + (v / max) * (barWidth / 2);
  const letters = Math.max(8, Math.floor((labelWidth - 12) / 7));
  const rows = items.map((d, i) => {
    const y = 4 + i * rowHeight;
    const mid = y + rowHeight / 2;
    const from = Math.min(zero, x(d.value));
    const length = Math.max(Math.abs(x(d.value) - zero), 0.5);
    const label = d.label.length > letters ? `${d.label.slice(0, letters - 1)}…` : d.label;
    const whisker = d.se > 0
      ? `<line x1="${x(d.value - 2 * d.se).toFixed(1)}" y1="${mid}" x2="${x(d.value + 2 * d.se).toFixed(1)}" y2="${mid}" class="fx-whisker"></line>`
      : "";
    const inner = `<title>${esc(`${d.label}: ${fmt(d.value)}${d.se > 0 ? `, jackknife standard error ${fmt(d.se)}` : ""}`)}</title>` +
      `<text x="${labelWidth - 8}" y="${mid}" class="fx-bar-label" text-anchor="end" dominant-baseline="central">${esc(label)}</text>` +
      `<rect x="${from.toFixed(1)}" y="${y + 4}" width="${length.toFixed(1)}" height="${rowHeight - 8}" class="${d.value >= 0 ? "fx-pos" : "fx-neg"}"></rect>` +
      whisker +
      `<text x="${labelWidth + barWidth + 6}" y="${mid}" class="fx-bar-value" dominant-baseline="central">${esc(fmt(d.value))}</text>`;
    return d.href ? `<a class="fx-click" href="${esc(d.href)}">${inner}</a>` : `<g>${inner}</g>`;
  }).join("");
  return `<svg class="fx-chart${muted ? " fx-muted" : ""}" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img">` +
    `<line x1="${zero}" y1="0" x2="${zero}" y2="${height}" class="fx-axis"></line>${rows}</svg>`;
}

// A trait that the permutations do not place on the factors still gets
// loadings: a penalised solution gives some to noise as well. They are shown,
// in grey and with these words, and not hidden (decided by the user,
// 2026-12-07).
export const UNPLACED = "These loadings cannot be told apart from noise.";
export const unplaced = (result) => result.onFactors === false;

// The rows of the result: one per factor projected on.
export function resultRows(ctx) {
  const { result } = ctx.run;
  const model = ctx.panel.model;
  return result.factors.map((factor, k) => ({
    factor,
    label: factorLabel(model, model.factorById.get(factor)),
    loading: result.loadingsUnit[k],                        // the scale the atlas draws loadings on
    se: result.stability ? result.stability.seUnit[k] : null,
    sign: result.stability ? result.stability.signAgreement[k] : null,
    loadingTrait: result.loadings[k],                       // in the units of the file
    seTrait: result.stability ? result.stability.se[k] : null,
  }));
}

function verdict(result) {
  const share = percent(result.explained);
  if (result.onFactors === null) {
    return `<p class="fx-verdict">The loadings account for ${share} of the squared Z-scores of the trait at the ` +
      `${count(result.overlap.matched)} variants used. No permutations were run, so the page does not say whether the trait falls on the factors.</p>`;
  }
  const runs = result.permutation.explained.length;
  const reached = result.permutation.explained.filter((x) => x >= result.explained).length;
  const p = probability(result.permutation.p);
  return result.onFactors
    ? `<p class="fx-verdict fx-verdict-yes"><strong>The trait falls on the factors of this fit.</strong> Its loadings account for ${share} ` +
      `of the squared Z-scores of the trait at the ${count(result.overlap.matched)} variants used, more than in every one of ` +
      `${count(runs)} permutations of the variants (permutation P = ${p}).</p>`
    : `<p class="fx-verdict fx-verdict-no"><strong>The trait does not fall on any factor of this fit.</strong> Its loadings account for ${share} ` +
      `of the squared Z-scores of the trait at the ${count(result.overlap.matched)} variants used; ${count(reached)} of ${count(runs)} ` +
      `permutations of the variants reach as much (permutation P = ${p}). This says that the variants of this panel carry too little ` +
      `signal of the trait to place it, not that the trait is unrelated to the factors.</p>`;
}

// What was done about effects of the trait's own (FLARE 4.0.0: the extra
// variance of a trait), in one paragraph under the verdict.
export function extraVarianceWords(result) {
  const e = result.extraVariance;
  if (!e) return "";
  if (e.source === "fit without extra variance") {
    return "This fit was made without an extra variance for its traits; the standard errors of your trait were used as they are.";
  }
  if (e.source === "too few variants") {
    return "Too few variants carry an estimate to measure an extra variance of the trait; its standard errors were used as they are.";
  }
  if (e.source === "given") return `The standard errors of the trait were multiplied by ${fmt(e.seFactor, 4)}, as given.`;
  return e.d > 0
    ? `Beyond the factors and the sampling noise, the Z-scores of the trait have an extra variance of ${fmt(e.d, 3)} ` +
      `(the sampling variance is 1). The fit widens the standard errors of its own traits for such a variance, and the page ` +
      `did the same for yours: they were multiplied by ${fmt(e.seFactor, 4)} before the projection.`
    : "After the factors, the Z-scores of the trait have no more variance than sampling noise gives; its standard errors were used as they are.";
}

function extraVarianceLine(result) {
  const words = extraVarianceWords(result);
  return words ? `<p class="fx-note" data-note="extra-variance"><strong>Extra variance of the trait.</strong> ${esc(words)}</p>` : "";
}

function similarRows(ctx) {
  const { result } = ctx.run;
  const model = ctx.panel.model;
  return (result.similar || []).filter((s) => s.cosine > 0)
    .map((s) => ({ trait: s.trait, name: traitName(model, s.trait), cosine: s.cosine }));
}

function resultTables(ctx, { links }) {
  const { fit, atlasUrl } = ctx;
  const { result } = ctx.run;
  const rows = resultRows(ctx);
  const nonzero = rows.filter((r) => r.loading !== 0);
  const grey = unplaced(result);
  const href = (factor) => `${atlasUrl}?fit=${encodeURIComponent(fit.id)}&factor=${factorNumber(factor)}&tab=factor`;
  const name = (r) => `Factor ${factorNumber(r.factor)}${r.label ? `: ${r.label}` : ""}`;
  let html = "";
  if (grey && nonzero.length) {
    html += `<p class="fx-warning" data-note="unplaced"><strong>${esc(UNPLACED)}</strong> The permutations did not place the trait on the ` +
      `factors of this fit, and a penalised solution gives some loadings to pure noise as well` +
      (noiseWords(ctx) ? ` (${noiseWords(ctx)})` : "") + `. The loadings are shown in grey ` +
      `for the record; do not interpret them.</p>`;
  }
  html += nonzero.length
    ? `<div class="fx-scroll">${intervalChart(nonzero.map((r) => ({ label: name(r), value: r.loading, se: r.se, href: links ? href(r.factor) : null })), { muted: grey })}</div>` +
      (grey
        ? `<p class="fx-legend">Drawn in grey: not told apart from noise. Bars to the right are positive, to the left negative`
        : `<p class="fx-legend"><span class="fx-swatch fx-pos"></span> positive <span class="fx-swatch fx-neg"></span> negative`) +
      `${result.stability ? " · whiskers: two jackknife standard errors either side" : ""}. Factors with a loading of zero are not drawn.</p>`
    : `<p class="fx-empty">The trait has a loading of zero on every factor.</p>`;
  const cells = rows.map((r) => {
    const factor = links ? `<a href="${esc(href(r.factor))}">Factor ${esc(factorNumber(r.factor))}</a>` : `Factor ${esc(factorNumber(r.factor))}`;
    return `<tr${grey || r.loading === 0 ? ' class="fx-dim"' : ""}><td class="fx-nowrap">${factor}</td><td>${esc(r.label || "–")}</td>` +
      `<td class="fx-num">${esc(fmt(r.loading))}</td><td class="fx-num">${esc(r.se === null ? "–" : fmt(r.se))}</td>` +
      `<td class="fx-num">${esc(r.sign === null ? "–" : percent(r.sign))}</td><td class="fx-num">${esc(fmt(r.loadingTrait))}</td></tr>`;
  }).join("");
  html += `<div class="fx-table-wrap"><table class="fx-table"><thead><tr><th>Factor</th><th>Label</th><th class="fx-num">Loading</th>` +
    `<th class="fx-num">Jackknife SE</th><th class="fx-num">Sign kept</th>` +
    `<th class="fx-num">Loading, file units</th></tr></thead><tbody>${cells}</tbody></table></div>` +
    `<p class="fx-note">Loading and its standard error are on the scale of the atlas. Sign kept: the share of the jackknife solutions ` +
    `whose loading has the sign of the full solution (negative, zero or positive). The last column is the loading in the units of the effects in your file.</p>`;
  const alike = similarRows(ctx);
  html += `<h3>Panel traits that load the same way</h3>`;
  html += alike.length
    ? `<div class="fx-table-wrap"><table class="fx-table fx-narrow"><thead><tr><th>Trait</th><th class="fx-num">Cosine</th></tr></thead><tbody>` +
      alike.map((s) => {
        const trait = links
          ? `<a href="${esc(`${atlasUrl}?fit=${encodeURIComponent(fit.id)}&tab=trait&trait=${encodeURIComponent(s.trait)}`)}">${esc(s.name)}</a>`
          : esc(s.name);
        return `<tr><td>${trait}</td><td class="fx-num">${esc(fmt(s.cosine))}</td></tr>`;
      }).join("") + `</tbody></table></div>` +
      `<p class="fx-note">Cosine between the loadings of your trait and those of the panel trait over the factors projected on: 1 is the same ` +
      `direction, 0 no factor in common. At most ten traits, none that points the other way.</p>`
    : `<p class="fx-empty">${nonzero.length ? "No panel trait loads the same way." : "A trait without a loading has no direction to compare."}</p>`;
  return html;
}

// The traits of the simulated example projected back onto their own fit
// (tests/fixtures/projection/vectors.json, panel_traits_projected; a test
// holds this sentence to those numbers).
export const PROJECTED_BACK = "For the twelve traits of the simulated example, projected onto their own fit, the loadings come out " +
  "5% to 10% larger than the fitted ones and are zero on the same factors.";

// What the projection does on the fit that is projected on, where that was
// measured when the fit was put on the site (projection.json, `measured`):
// the traits of the panel projected back, and traits of pure noise.
const times = (x) => fmt(x, 3);
export function projectedBack(ctx) {
  const m = ctx.panel && ctx.panel.basis ? ctx.panel.basis.measured : null;
  if (m) {
    const same = m.size_ratio.low === m.size_ratio.high;
    return `For the ${count(m.traits)} traits of this panel, projected onto their own fit, the loadings come out at ${times(m.size_ratio.median)} ` +
      `times the size of the fitted ones at the median` + (same ? "" : ` (${times(m.size_ratio.low)} to ${times(m.size_ratio.high)} for eight traits in ten)`) +
      `; on average such a trait has a loading on ${fmt(m.extra_per_trait, 2)} factors where the fit gives it none and no loading on ` +
      `${fmt(m.missing_per_trait, 2)} factors where the fit gives it one.`;
  }
  return ctx.fit && ctx.fit.example ? PROJECTED_BACK : "";
}
// On how many factors a trait of pure sampling noise gets a loading on this
// fit, where that was measured; "" otherwise.
export function noiseWords(ctx) {
  const m = ctx.panel && ctx.panel.basis ? ctx.panel.basis.measured : null;
  return m ? `on this fit a trait of pure sampling noise gets a loading on ${fmt(m.noise_loadings, 2)} of the ${count(m.factors)} factors on average` : "";
}


function notes(ctx) {
  const { result } = ctx.run;
  const r = ctx.panel.reference;
  const list = [];
  const cohort = ctx.answers.same_cohort;
  if (cohort === "yes" || cohort === "unsure") {
    list.push(`<p class="fx-warning" data-note="cohort"><strong>Sample overlap.</strong> ` +
      (cohort === "yes" ? "You said that the trait shares samples with the panel's cohort." : "You did not know whether the trait shares samples with the panel's cohort.") +
      ` With shared samples the loadings are pulled away from zero by an amount the projection does not estimate; read them as an upper bound on the size.</p>`);
  }
  if (!result.converged) {
    list.push(`<p class="fx-warning">The solver did not settle within its limit of sweeps; the loadings are not final.</p>`);
  }
  list.push(`<ul class="fx-notes">` +
    `<li>Loadings are on the scale the atlas draws them on (the fitting unit of a trait). A projected loading is not exactly the loading the ` +
    `trait would have had as a member of the panel: the fit balances the sizes of scores and loadings after every round and the projection ` +
    `leaves the scores as they are. ${projectedBack(ctx) ? `${projectedBack(ctx)} ` : ""}` +
    `Compare sizes among projected traits; against panel traits compare directions, which the cosine above measures.` +
    (noiseWords(ctx) ? ` A loading that is not zero is not by itself a finding: ${noiseWords(ctx)}.` : "") + `</li>` +
    (result.extraVariance && result.extraVariance.source === "residual"
      ? `<li>The extra variance of the trait is what its Z-scores leave after a regression without penalty on the scores of the fit: ` +
        `the mean squared residual minus 1, never below zero. A trait with effects of its own that the factors do not carry would otherwise ` +
        `get loadings from them. The estimate is made once; the jackknife and the permutations keep it. The rule is this site's: the package ` +
        `estimates the extra variance of a trait only inside a fit.</li>` : "") +
    (result.stability
      ? `<li>The jackknife leaves out each of ${count(result.blocks)} blocks of variants in turn. ` +
        (ctx.run.blocksAlong === "genome"
          ? `A block is a run of neighbours along the genome, cut as the pipeline's command cuts it. `
          : `A block is a run of variants in the order of the fit, because the report does not place every variant on the genome. `) +
        `Its standard error says how stable a loading is. For a penalised estimate it is not a test, and the page gives no P-value per loading.</li>` : "") +
    (result.permutation
      ? `<li>The permutations shuffle the variants against the trait and solve again (${count(result.permutation.explained.length)} times, seed ${esc(ctx.seed)}). ` +
        `They treat the variants as exchangeable, which leftover linkage disequilibrium between them violates.</li>` : "") +
    `<li>${count(result.overlap.matched)} of the ${count(result.overlap.panel)} usable variants of the fit carry an estimate of your trait ` +
    `(${percent(result.overlap.share)}); the others are left out and not imputed.` +
    (r.unoriented ? ` ${count(r.unoriented)} variants of the fit with the alleles A/T or C/G are never used.` : "") + `</li>` +
    `<li>Computed in your browser as ${esc(FOLLOWS)} computes it ` +
    `(penalty ${esc(fmt(result.tau))}, unit of the trait ${esc(fmt(result.unit, 4))}, ` +
    `${count(result.sweeps)} sweeps).</li></ul>`);
  return list.join("");
}

function resultStep(ctx) {
  const run = ctx.run;
  if (!run) return step(5, "The result", "", { idle: true });
  if (run.status === "running") {
    return step(5, "The result", `<p data-progress="run">${esc(run.text || "Solving…")}</p>` +
      `<div class="fx-meter"><div class="fx-meter-fill" data-progress-bar style="width:${Math.round(100 * (run.share || 0))}%"></div></div>` +
      `<p><button type="button" class="fx-button fx-quiet" data-action="stop">Stop</button></p>`);
  }
  if (run.status === "error") {
    return step(5, "The result", `<p class="fx-warning">${esc(run.message)}</p>` +
      `<p><button type="button" class="fx-button fx-quiet" data-action="project">Try again</button></p>`);
  }
  const name = `<label class="fx-field fx-inline"><span>Name of the trait, for the downloads</span>` +
    `<input class="fx-select" type="text" data-action="name" data-key="name" value="${esc(ctx.traitName)}"></label>`;
  const body = verdict(run.result) + extraVarianceLine(run.result) + resultTables(ctx, { links: true }) + notes(ctx) +
    `<h3>Keep the result</h3>${name}` +
    `<p class="fx-open-buttons fx-left"><button type="button" class="fx-button" data-action="download" data-id="tsv">Download the loadings (TSV)</button> ` +
    `<button type="button" class="fx-button" data-action="download" data-id="html">Download a one-page report (HTML)</button> ` +
    `<button type="button" class="fx-button fx-quiet" data-action="restart">Project another trait</button></p>` +
    `<p class="fx-note">Nothing is stored: reloading the page clears the result, and it has no address to bookmark.</p>`;
  return step(5, "The result", body);
}

export function renderProjector(ctx) {
  if (ctx.status === "loading") return `<p class="fx-note">Reading the list of fits…</p>`;
  if (ctx.status === "error") return `<p class="fx-warning">${esc(ctx.message)}</p>`;
  return `<div class="fx-projector">${fitStep(ctx)}${fileStep(ctx)}${columnsStep(ctx)}${checksStep(ctx)}${resultStep(ctx)}</div>`;
}

// ---- what can be downloaded -------------------------------------------------------------------

const tsvCell = (x) => (x === null || x === undefined ? "NA" : String(x).replace(/[\t\r\n]+/g, " "));

// The loadings as a table: one row per factor. The last two columns are the
// same on every row: the extra variance of the trait and the multiplier of
// its standard errors that the projection was made with.
export function resultTsv(ctx) {
  // on_factors and permutation_p are the same in every row: whether the
  // permutations place the trait on the factors. Where on_factors is FALSE the
  // loadings of the table cannot be told apart from noise.
  const header = ["trait", "fit", "factor", "label", "loading", "jackknife_se", "sign_agreement", "loading_file_units", "jackknife_se_file_units",
                  "extra_variance", "se_multiplier", "on_factors", "permutation_p"];
  const { result } = ctx.run;
  const e = result.extraVariance || { d: null, seFactor: null };
  const placed = result.onFactors === null ? null : (result.onFactors ? "TRUE" : "FALSE");
  const p = result.permutation ? result.permutation.p : null;
  const lines = resultRows(ctx).map((r) =>
    [ctx.traitName, ctx.fit.id, r.factor, r.label, r.loading, r.se, r.sign, r.loadingTrait, r.seTrait, e.d, e.seFactor, placed, p].map(tsvCell).join("\t"));
  return `${header.join("\t")}\n${lines.join("\n")}\n`;
}

const REPORT_STYLE =
  "body{font:15px/1.5 system-ui,sans-serif;color:#1f2933;max-width:980px;margin:2rem auto;padding:0 1rem}" +
  "h1{font-size:1.5rem}h2{font-size:1.15rem;margin-top:1.6rem}h3{font-size:1rem;margin-top:1.4rem}" +
  "table{border-collapse:collapse;font-size:.88rem}th,td{padding:.3rem .55rem;border-bottom:1px solid #d9dee3;text-align:left;vertical-align:top}" +
  ".fx-num{text-align:right;font-variant-numeric:tabular-nums}.fx-dim td{color:#8a949c}.fx-note,.fx-notes,.fx-legend{font-size:.85rem;color:#5b6770}" +
  ".fx-warning{border:1px solid #e6a23c;background:#fff4e5;border-radius:4px;padding:.6rem .8rem}" +
  ".fx-chart{font-size:12px;display:block}.fx-chart .fx-axis{stroke:#9aa5ae}.fx-chart .fx-whisker{stroke:#1f2933;stroke-width:1.5}" +
  ".fx-chart rect.fx-pos{fill:#b2182b}.fx-chart rect.fx-neg{fill:#2166ac}.fx-chart .fx-bar-value{fill:#5b6770}" +
  ".fx-chart.fx-muted rect.fx-pos,.fx-chart.fx-muted rect.fx-neg{fill:#b5bcc2}.fx-chart.fx-muted .fx-whisker{stroke:#8a949c}.fx-chart.fx-muted text{fill:#8a949c}" +
  ".fx-swatch{display:inline-block;width:.8em;height:.8em;border-radius:2px}.fx-swatch.fx-pos{background:#b2182b}.fx-swatch.fx-neg{background:#2166ac}" +
  ".fx-kv th{font-weight:400;color:#5b6770;white-space:nowrap}.fx-empty{font-style:italic;color:#5b6770}";

function extraFact(result) {
  const e = result.extraVariance;
  if (!e) return "not recorded";
  if (e.source === "residual") return `${fmt(e.d, 4)}; standard errors multiplied by ${fmt(e.seFactor, 6)} (${EXTRA_VARIANCE_RULE})`;
  if (e.source === "given") return `standard errors multiplied by ${fmt(e.seFactor, 6)}, as given`;
  return `none (${e.source})`;
}

// One page that stands on its own: what was projected onto what, how the file
// was read, and the result.
export function resultReport(ctx) {
  const { fit, panel, checks, file } = ctx;
  const { result } = ctx.run;
  const facts = [
    ["Trait", ctx.traitName], ["File", file.name], ["Made", ctx.date],
    ["Fit", `${fit.panelName} · ${fit.graphName} (${fit.id}, FLARE ${fit.flare_version}, ${fit.date})`],
    ["Ancestry of the panel", panel.ancestry || "not recorded"],
    ["Computed as", `${FOLLOWS}, in the browser`],
    ["Extra variance of the trait", extraFact(result)],
    ["Penalty (tau)", fmt(result.tau)], ["Unit of the trait", fmt(result.unit, 6)],
    ["Variants used", `${count(result.overlap.matched)} of ${count(result.overlap.panel)} (${percent(result.overlap.share)})`],
    ["Jackknife blocks", result.stability
      ? `${count(result.blocks)}, ${ctx.run.blocksAlong === "genome" ? "runs of neighbours along the genome" : "runs in the order of the fit"}` : "none"],
    ["Permutations", result.permutation ? `${count(result.permutation.explained.length)}, seed ${ctx.seed}` : "none"],
  ].map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join("");
  const lines = checks.lines.map((l) => `<tr><th>${esc(l.label)}</th><td>${esc(l.text)}</td></tr>`).join("");
  const answers = checks.questions.filter((q) => q.answer !== null).map((q) => {
    const chosen = q.options.find((o) => o.id === q.answer);
    return `<tr><th>${esc(q.code)}</th><td>${esc(q.text)}<br><strong>Answer: ${esc(chosen ? chosen.label : q.answer)}</strong></td></tr>`;
  }).join("");
  const columns = Object.entries(ctx.map.columns).map(([role, name]) => `${ROLE_WORDS[role]} = ${name}`).join("; ");
  return `<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"><title>${esc(ctx.traitName)}: projection onto ${esc(fit.id)}</title>` +
    `<style>${REPORT_STYLE}</style></head><body>` +
    `<h1>Projection of ${esc(ctx.traitName)} onto the factors of ${esc(fit.panelName)}</h1>` +
    `<table class="fx-kv"><tbody>${facts}</tbody></table>` +
    `<h2>Result</h2>${verdict(result)}${extraVarianceLine(result)}${resultTables(ctx, { links: false })}` +
    `<h2>How to read it</h2>${notes(ctx)}` +
    `<h2>How the file was read</h2><p class="fx-note">Columns: ${esc(columns)}.</p><table class="fx-kv"><tbody>${lines}</tbody></table>` +
    (answers ? `<h3>Questions the file could not answer</h3><table class="fx-kv"><tbody>${answers}</tbody></table>` : "") +
    `<p class="fx-note">At least ${100 * MIN_OVERLAP}% of the usable variants of the fit must carry an estimate; variants without one are not imputed.</p>` +
    `</body></html>\n`;
}
