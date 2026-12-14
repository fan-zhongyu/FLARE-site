// Puts the projection on its page: choose a fit, choose a file, confirm the
// columns, answer what the file cannot, compute, show.
//
// The file the reader chooses is read here, in the browser, and is sent
// nowhere; the only things fetched are the site's own data (the list of fits,
// the tables of the chosen fit, the example trait). The decisions are in
// sumstats.js (reading), project-checks.js (what is concluded and asked) and
// project.js (the computation); the markup is in project-views.js.
//
// The computation runs on the page's own thread in short slices, so that the
// page stays responsive and can show how far it is.

import { loadSiteData } from "./report.js";
import { urlSource } from "./sources.js";
import { mapColumns, readTop, scanFile, makeReference, genomeBlocks } from "./sumstats.js";
import { assess, MIN_OVERLAP } from "./project-checks.js";
import { project } from "./project.js";
import { renderProjector, resultTsv, resultReport } from "./project-views.js";

export const BLOCKS = 200;          // jackknife blocks along the genome
export const PERMUTATIONS = 1000;
const SEED = 1;

const pause = () => new Promise((resolve) => setTimeout(resolve, 0));
const megabytes = (bytes) => `${(bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0)} MB`;

// The fits of the atlas that carry what a projection needs, in the order in
// which the atlas lists their panels, real panels before the simulated
// example; the page opens with the first.
export function projectableFits(index) {
  const panels = new Map((index.panels || []).map((p) => [p.id, p]));
  const place = new Map((index.panels || []).map((p, i) => [p.id, i]));
  const byPanel = (a, b) => (place.has(a.panel) ? place.get(a.panel) : Infinity) - (place.has(b.panel) ? place.get(b.panel) : Infinity);
  const graphs = new Map((index.graphs || []).map((g) => [g.id, g]));
  const fits = (index.fits || []).filter((f) => f.current && f.projection === true).map((f) => ({
    ...f,
    panelName: (panels.get(f.panel) || {}).name || f.panel,
    graphName: (graphs.get(f.graph) || {}).name || f.graph,
    example: (panels.get(f.panel) || {}).example === true,
  }));
  fits.sort(byPanel);                      // the sort keeps the order of the list within a panel
  return [...fits.filter((f) => !f.example), ...fits.filter((f) => f.example)];
}

// What project() is given for a fit: the scores at the variants that can be
// matched to a file, and the parameters the fit carries for a projection.
// `panel` is the page's state for the fit, `rows` the scores of all its
// variants.
export function projectionInput(panel, rows) {
  const { model, basis, reference } = panel;
  return {
    variants: reference.variant,
    scores: reference.row.map((i) => rows[i]),
    factors: model.factorIds, keep: basis.keep,
    tau: basis.tau, scale: basis.scale, b_ref: basis.b_ref,
    extra_variance: basis.extra_variance,
    loadings: model.loadings,
  };
}

// How the jackknife of a projection onto a fit cuts its blocks: one label
// per variant given to project(), following the genome, as the pipeline's
// command cuts them. A report that does not place every such variant leaves
// only the order of its table, and the blocks are then runs in that order.
export function jackknifeBlocks(panel) {
  const labels = genomeBlocks(panel.reference, BLOCKS);
  return labels ? { blocks: labels, along: "genome" } : { blocks: BLOCKS, along: "order of the fit" };
}

export async function mountProjector(root, { dataBase, atlasUrl, exampleTrait = null }) {
  const base = dataBase.endsWith("/") ? dataBase : `${dataBase}/`;
  const ctx = {
    status: "loading", message: "", atlasUrl, exampleTrait, seed: SEED,
    fits: [], fit: null, panel: { status: "idle" },
    file: null, top: null, given: {}, map: null,
    scan: null, answers: {}, checks: null, run: null, traitName: "", date: "",
  };
  let blob = null;
  let ticket = 0;             // a slow read or computation that was overtaken is dropped
  let stopped = false;

  function draw() {
    const active = document.activeElement;
    const key = active && root.contains(active) ? active.getAttribute("data-key") : null;
    root.innerHTML = renderProjector(ctx);
    if (key) {
      const again = root.querySelector(`[data-key="${key}"]`);
      if (again) again.focus();
    }
  }

  // Shown while a long step runs, without redrawing the page.
  function progress(kind, text, share) {
    const line = root.querySelector(`[data-progress="${kind}"]`);
    const bar = root.querySelector("[data-progress-bar]");
    if (line) line.textContent = text;
    if (bar) bar.style.width = `${Math.round(100 * share)}%`;
  }

  function clearFrom(stage) {
    ticket++;
    stopped = true;
    if (stage <= 2) { blob = null; ctx.file = null; ctx.top = null; ctx.given = {}; ctx.map = null; ctx.traitName = ""; }
    if (stage <= 3) { ctx.scan = null; ctx.answers = {}; ctx.checks = null; }
    ctx.run = null;
  }

  async function chooseFit(id) {
    const fit = ctx.fits.find((f) => f.id === id);
    if (!fit) return;
    clearFrom(2);
    const mine = ticket;
    ctx.fit = fit;
    ctx.panel = { status: "loading" };
    draw();
    try {
      const model = await loadSiteData(urlSource(`${base}${fit.dir}/`));
      if (!model.projection) throw new Error("it carries no projection parameters.");
      const variants = await model.variants();
      if (mine !== ticket) return;
      ctx.panel = {
        status: "ready", model, basis: model.projection,
        reference: makeReference(variants.columns, model.projection.frequency || null),
        ancestry: model.projection.ancestry || fit.ancestry || null,
        cohort: model.projection.cohort || null,
      };
    } catch (error) {
      if (mine !== ticket) return;
      ctx.panel = { status: "error", message: error.message };
    }
    draw();
  }

  async function chooseFile(file, name, size) {
    clearFrom(2);
    const mine = ticket;
    blob = file;
    ctx.file = { name, size };
    ctx.traitName = name.replace(/\.(gz|bgz)$/i, "").replace(/\.(tsv|txt|csv|tab|sumstats|assoc|linear|logistic)$/i, "");
    try {
      const top = await readTop(file);
      if (mine !== ticket) return;
      ctx.top = { status: "ready", ...top };
      ctx.map = mapColumns(top.header, ctx.given);
    } catch (error) {
      if (mine !== ticket) return;
      ctx.top = { status: "error", message: error.message };
    }
    draw();
  }

  async function useExample() {
    try {
      const response = await fetch(exampleTrait);
      if (!response.ok) throw new Error(`status ${response.status}`);
      const data = await response.blob();
      await chooseFile(data, exampleTrait.split("/").pop(), data.size);
    } catch (error) {
      clearFrom(2);
      ctx.top = { status: "error", message: `The example trait could not be fetched (${error.message}).` };
      draw();
    }
  }

  async function readFile() {
    clearFrom(3);
    const mine = ticket;
    ctx.scan = { status: "reading", text: "", share: 0 };
    draw();
    try {
      const data = await scanFile(blob, ctx.map.columns, ctx.panel.reference, {
        progress: async (bytes, rows) => {
          if (mine !== ticket) throw new Error("overtaken");
          const share = ctx.file.size ? Math.min(1, bytes / ctx.file.size) : 0;
          progress("read", `Reading the file… ${rows.toLocaleString("en-US")} rows, ${megabytes(bytes)} of ${megabytes(ctx.file.size)}`, share);
          await pause();
        },
      });
      if (mine !== ticket) return;
      ctx.scan = { status: "ready", data };
      ctx.checks = assess(data, ctx.panel.reference, ctx.answers, ctx.panel);
    } catch (error) {
      if (mine !== ticket) return;
      ctx.scan = { status: "error", message: error.message };
    }
    draw();
  }

  function answer(code, id) {
    if (!ctx.scan || ctx.scan.status !== "ready") return;
    ticket++;
    stopped = true;
    ctx.run = null;
    ctx.answers = { ...ctx.answers, [code]: id };
    ctx.checks = assess(ctx.scan.data, ctx.panel.reference, ctx.answers, ctx.panel);
    draw();
  }

  async function run() {
    if (!ctx.checks || !ctx.checks.ready) return;
    const mine = ++ticket;
    stopped = false;
    ctx.run = { status: "running", text: "Reading the scores of the fit…", share: 0 };
    draw();
    try {
      const rows = await ctx.panel.model.scoreRows();
      let last = Date.now();
      const jackknife = jackknifeBlocks(ctx.panel);
      const result = await project(projectionInput(ctx.panel, rows), ctx.checks.table, { blocks: jackknife.blocks, permutations: PERMUTATIONS, seed: SEED, minOverlap: MIN_OVERLAP }, {
        tick: async (stage, done, total) => {
          if (stopped || mine !== ticket) return false;
          if (Date.now() - last < 50 && done < total) return true;
          const first = stage === "jackknife";
          progress("run", first ? `Jackknife: block ${done} of ${total}` : `Permutations: ${done} of ${total}`,
            first ? 0.1 * done / total : 0.1 + 0.9 * done / total);
          await pause();
          last = Date.now();
          return true;
        },
      });
      if (mine !== ticket) return;
      ctx.date = new Date().toISOString().slice(0, 10);
      ctx.run = { status: "done", result, blocksAlong: jackknife.along };
    } catch (error) {
      if (mine !== ticket) return;
      ctx.run = error.code === "cancelled" ? null : { status: "error", message: error.message };
    }
    draw();
  }

  function download(kind) {
    if (!ctx.run || ctx.run.status !== "done") return;
    const text = kind === "tsv" ? resultTsv(ctx) : resultReport(ctx);
    const type = kind === "tsv" ? "text/tab-separated-values" : "text/html";
    const stem = (ctx.traitName || "trait").replace(/[^A-Za-z0-9._-]+/g, "_");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
    link.download = `${stem}__projected_on_${ctx.fit.id}.${kind === "tsv" ? "tsv" : "html"}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  }

  root.addEventListener("click", (event) => {
    const target = event.target.closest ? event.target.closest("button[data-action]") : null;
    if (!target || !root.contains(target)) return;
    const type = target.getAttribute("data-action");
    const id = target.getAttribute("data-id");
    if (type === "example") useExample();
    else if (type === "read") readFile();
    else if (type === "answer") answer(...id.split(":"));
    else if (type === "project") run();
    else if (type === "stop") { stopped = true; }
    else if (type === "columns") { clearFrom(3); draw(); }
    else if (type === "restart") { clearFrom(2); draw(); }
    else if (type === "download") download(id);
  });
  root.addEventListener("change", (event) => {
    const target = event.target;
    if (target.getAttribute("data-pick") === "trait") {
      if (target.files && target.files.length) chooseFile(target.files[0], target.files[0].name, target.files[0].size);
      return;
    }
    const type = target.getAttribute("data-action");
    if (type === "fit") chooseFit(target.value);
    else if (type === "column" && ctx.top && ctx.top.status === "ready") {
      ctx.given = { ...ctx.given, [target.getAttribute("data-id")]: target.value === "" ? null : target.value };
      ctx.map = mapColumns(ctx.top.header, ctx.given);
      draw();
    } else if (type === "name") ctx.traitName = target.value.trim() || "trait";
  });

  draw();
  try {
    const response = await fetch(`${base}index.json`);
    if (!response.ok) throw new Error(`status ${response.status}`);
    ctx.fits = projectableFits(await response.json());
    ctx.status = "ready";
  } catch (error) {
    ctx.status = "error";
    ctx.message = `The list of fits could not be read (${error.message}).`;
    draw();
    return;
  }
  const wanted = new URLSearchParams(window.location.search).get("fit");
  const first = ctx.fits.find((f) => f.id === wanted) || ctx.fits[0];
  if (first) await chooseFit(first.id); else draw();
}
