import { panels, panelData, chromosomeColours } from "./panels.js";
import { factorNumber, loadingsOfFactor, reviewedName, shownLoadings } from "./report.js";
import { esc } from "./views.js";

export const tables = ["labels", "factors", "traits", "loadings", "top_loci"];
const normalize = (value) => String(value ?? "").trim().toLowerCase().replace(/[\s_]+/g, " ");
const pageSize = 12;

// Share the atlas's scale conversion, ordering of ties and reviewed labels.
export function recordsFor(fit, { labels, factors, traits, loadings, top_loci }) {
  const model = {
    labels, loadings, factorIds: loadings.columns, traitIds: loadings.rows,
    traitById: new Map(traits.map((t) => [t.trait, t])),
  };
  const shown = shownLoadings(model);
  if (shown.scale !== "fit") throw new Error("Fit units are missing");
  model.shown = shown.values;
  const rows = new Map(factors.map(({ factor }) => [factor, []]));
  for (const row of top_loci) {
    if (row.rank <= 100) rows.get(row.factor).push(row);
  }
  return factors.filter((f) => f.pass_screen).map(({ factor, gene_sets_enriched: sets }) => {
    const name = reviewedName(model, factor);
    if (!name) throw new Error(`Missing reviewed name for ${fit.id} ${factor}`);
    const text = labels[factor].text;
    const top = loadingsOfFactor(model, factor).slice(0, 3);
    const loci = rows.get(factor).sort((a, b) => a.rank - b.rank);
    const terms = [fit.title, fit.short, name, ...top.flatMap((t) => [t.trait, t.name])].map(normalize);
    const sentences = text.split(/(?<=[.!?])\s+(?=[A-Z0-9])/);
    const intro = sentences.slice(0, sentences[0].length + (sentences[1]?.length || 0) <= 235 ? 2 : 1).join(" ");
    return { fit, factor, name, text, top, sets, loci, terms, sentences, intro };
  });
}

// Match identifiers exactly (F1 must not retrieve F10, nor rs7412 a longer
// rsID). Prefer names and leading traits, then locus hits, then prose.
export function findFactors(records, query) {
  const q = normalize(query);
  if (!q || /^f\d+$/.test(q)) {
    return records.filter((r) => !q || r.factor.toLowerCase() === q).map((record) => ({ record }));
  }
  const chr = /^(?:chr|chromosome) *(\d+)$/.exec(q);
  if (chr) {
    return records.map((record) => ({ record, locus: record.loci.find((row) => +row.chr === +chr[1]) }))
      .filter((hit) => hit.locus).sort((a, b) => a.locus.rank - b.locus.rank);
  }
  const identifier = /^(rs|ensg)\d+$/.test(q);
  const hits = [];
  for (const record of records) {
    const title = !identifier && record.terms.some((s) => s.includes(q));
    const locus = record.loci.find((row) => normalize(row.variant) === q || normalize(row.nearest_gene) === q);
    // A location-specific caveat can be several sentences into a review.
    const index = record.sentences.findIndex((line) => normalize(line).includes(q));
    let sentence = record.sentences[index];
    if (index === 0) sentence = record.intro;
    if (index > 0 && /^(The latter|This|These|It)\b/.test(sentence)) sentence = record.sentences[index - 1] + " " + sentence;
    if (title || locus || (sentence && !identifier)) {
      hits.push({ record, locus, sentence, priority: title ? 0 : locus ? 1 : 2 });
    }
  }
  return hits.sort((a, b) => a.priority - b.priority || (a.locus?.rank ?? 101) - (b.locus?.rank ?? 101));
}

function chromosomeStrip(loci) {
  const counts = chromosomeColours.map(() => 0);
  for (const row of loci) counts[row.chr - 1]++;
  const maximum = Math.max(1, ...counts);
  const bars = counts.map((count, i) => {
    const title = `Chromosome ${i + 1} · ${count} of ${loci.length} top rows`;
    return `<i title="${title}" style="--ink:${chromosomeColours[i]}; --height:${count * 100 / maximum}%"></i>`;
  }).join("");
  return `<div class="fxc-chromosomes" role="img" aria-label="Top rows on chromosomes 1 to 22, in order: ${counts.join(", ")}">
    <span>1</span>${bars}<span>22</span></div>`;
}

function result({ record, locus, sentence }) {
  const { fit, factor, name, intro, top, sets } = record;
  const href = `../atlas/index.html?fit=${fit.id}&factor=${factorNumber(factor)}&tab=factor`;
  const bars = top.map(({ name, value }) => {
    const width = 50 * Math.abs(value / top[0].value);
    const magnitude = Math.abs(value);
    const number = (value < 0 ? "−" : "+") + (magnitude < .001 ? magnitude.toPrecision(2) : magnitude.toFixed(3));
    return `<li><span title="${esc(name)}">${esc(name)}</span><b>${number}</b>
      <i aria-hidden="true"><em class="${value < 0 ? "fxc-neg" : "fxc-pos"}" style="width:${width}%"></em></i></li>`;
  }).join("");
  const gene = locus && fit.kind === "gwas" && locus.nearest_gene ? ` · Gene label ${locus.nearest_gene}` : "";
  const match = locus ? `<div class="fxc-match">Chr. ${esc(locus.chr)} · ${esc(locus.variant)}${esc(gene)} · Rank ${locus.rank}</div>` : "";
  return `<a class="fxc-result" href="${esc(href)}">
    <div class="fxc-entry">
      <div class="fxc-ref">${esc(fit.title)} <span>${esc(factor)}</span> ${sets || "No"} enriched gene set${sets === 1 ? "" : "s"}</div>
      <h3>${esc(name)}</h3>
      ${match}<p>${esc(sentence || intro)}</p>
    </div>
    <div class="fxc-profile">
      ${chromosomeStrip(record.loci)}
      <ul class="fxc-loadings" aria-label="Leading loadings on the fit scale">${bars}</ul>
    </div>
  </a>`;
}

async function mount(root) {
  const studies = await panels();
  const records = (await Promise.all(studies.map(async (fit) => recordsFor(fit, await panelData(fit, tables))))).flat();
  const form = root.querySelector("form");
  const input = form.elements.query;
  const reset = root.querySelector("[data-reset]");
  const facets = root.querySelector("[data-facets]");
  const count = root.querySelector("#result-count");
  const results = root.querySelector("[data-results]");
  const pager = root.querySelector(".fxc-pages");
  const url = new URL(window.location.href);
  // Quarto reserves "q" for its own document search. Local previews use
  // a fragment because file URLs may reject a change to the query string.
  const local = url.protocol === "file:";
  const params = new URLSearchParams(local && url.hash.startsWith("#?") ? url.hash.slice(2) : url.search);
  let page = Number.parseInt(params.get("page"), 10) || 1;
  const groups = [
    { key: "panel", label: "Study", options: studies.map((s) => [s.panel, s.title]), value: (r) => r.fit.panel },
    { key: "sets", label: "Gene set enrichment", options: [["yes", "At least one set"], ["no", "None"]], value: (r) => r.sets ? "yes" : "no" },
  ];
  input.value = params.get("query") || "";
  facets.innerHTML = groups.map(({ key, label, options }) => `<fieldset><legend>${label}</legend>
    ${options.map(([value, title]) => `<label><input type="checkbox" name="${key}" value="${value}"
      ${params.getAll(key).includes(value) ? "checked" : ""}>${esc(title)}<span></span></label>`).join("")}
    ${key === "sets" ? "<p>At <i>q</i> &lt; 0.05</p>" : ""}</fieldset>`).join("");
  const boxes = [...facets.querySelectorAll("input")];

  function render() {
    const q = input.value.trim();
    const hits = findFactors(records, q);
    params.delete("query");
    if (q) params.set("query", q);
    for (const { key } of groups) params.delete(key);
    for (const box of boxes) if (box.checked) params.append(box.name, box.value);
    const matches = ({ record }, skip) => groups.every(({ key, value }) =>
      skip === key || !params.has(key) || params.getAll(key).includes(value(record)));
    for (const { key, value } of groups) {
      const eligible = hits.filter((h) => matches(h, key));
      for (const box of boxes.filter((b) => b.name === key)) {
        box.nextElementSibling.textContent = eligible.filter((h) => value(h.record) === box.value).length;
      }
    }
    const found = hits.filter((h) => matches(h));
    const n = found.length;
    page = Math.max(1, Math.min(page, Math.ceil(n / pageSize)));
    const start = (page - 1) * pageSize;
    count.textContent = n > pageSize ? `${start + 1}–${Math.min(start + pageSize, n)} of ${n} factors` : `${n} factor${n === 1 ? "" : "s"}`;
    results.innerHTML = n ? found.slice(start, start + pageSize).map(result).join("")
      : "<p class='fxc-empty'>No matching factors. Try a different name or clear the filters.</p>";
    pager.hidden = n <= pageSize;
    pager.querySelector("span").textContent = `Page ${page} of ${Math.ceil(n / pageSize)}`;
    pager.querySelector("[data-move='-1']").disabled = page === 1;
    pager.querySelector("[data-move='1']").disabled = start + pageSize >= n;
    reset.disabled = !q && !boxes.some((b) => b.checked) && page === 1;
    params.delete("page");
    if (page > 1) params.set("page", page);
    if (local) url.hash = "?" + params.toString();
    else url.search = params.toString();
    if (url.href !== location.href) history.replaceState(history.state, "", url);
  }

  const search = () => { page = 1; render(); };
  input.addEventListener("input", search);
  facets.addEventListener("change", search);
  form.addEventListener("submit", (event) => { event.preventDefault(); search(); count.focus(); });
  reset.addEventListener("click", () => {
    input.value = "";
    for (const box of boxes) box.checked = false;
    search();
    input.focus();
  });
  for (const button of root.querySelectorAll(".fxc-examples button")) {
    button.addEventListener("click", () => { input.value = button.textContent; search(); input.focus(); });
  }
  for (const button of pager.querySelectorAll("button")) {
    button.addEventListener("click", () => {
      page += Number(button.dataset.move);
      render();
      count.focus({ preventScroll: true });
      count.scrollIntoView({ block: "start" });
    });
  }
  input.disabled = form.querySelector("button").disabled = false;
  render();
}

if (typeof document !== "undefined") {
  const root = document.getElementById("factor-index");
  if (root) mount(root).catch((error) => {
    root.querySelector("#result-count").textContent = "Search unavailable. Browse the atlas by study.";
    console.warn(error);
  });
}
