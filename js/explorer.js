// Puts the explorer on a page and keeps it in step with what the reader does.
//
// All decisions live in state.js (what is shown) and views.js (how it looks);
// this file only listens for clicks, reads data when a view needs it, and
// writes the markup into the page. Two entries: the atlas (fits from the
// site's data folder, state in the address) and the report viewer (a report
// the reader opens from their own disk; nothing is sent anywhere).

import { loadBundle, loadSiteData, searchVariants, variantRecord, variantDetails } from "./report.js";
import { urlSource, zipSource, fileSource } from "./sources.js";
import { parseQuery, toQuery, resolveState, reduce, findFit, defaultFit, fitForPanel, fitId } from "./state.js";
import { renderExplorer, esc } from "./views.js";

function createExplorer(root, { mode, onChange = () => {} }) {
  let ctx = null;              // what views.js draws
  let ticket = 0;              // guards against a slow read finishing after a newer one
  let setsTicket = 0;          // the same for the gene sets of a factor

  function draw() {
    const active = document.activeElement;
    const key = active && root.contains(active) ? active.getAttribute("data-key") : null;
    root.innerHTML = renderExplorer(ctx);
    if (key) {
      const again = root.querySelector(`[data-key="${key}"]`);
      if (again) again.focus();
    }
  }

  async function refreshLocus() {
    const { state, model } = ctx;
    if (state.tab !== "locus" || (!state.q && !state.variant)) {
      ctx.locus = { status: "idle" };
      return;
    }
    const mine = ++ticket;
    ctx.locus = { status: "loading" };
    draw();
    try {
      let next;
      if (state.variant) {
        next = { status: "ready", details: await variantDetails(model, state.variant) };
      } else {
        const variants = await model.variants();
        const matches = searchVariants(variants, state.q).map((i) => variantRecord(variants, i));
        if (matches.length === 1) {
          // One match: open it at once.
          ctx.state = { ...ctx.state, variant: matches[0].variant };
          next = { status: "ready", details: await variantDetails(model, matches[0].variant) };
        } else {
          next = { status: "ready", matches };
        }
      }
      if (mine === ticket) ctx.locus = next;
    } catch (error) {
      if (mine === ticket) ctx.locus = { status: "error", message: error.message };
    }
  }

  // The gene sets of the factor on show. A fit of the atlas keeps them in one
  // file per factor, read when the factor tab shows that factor; a report
  // bundle holds them all and needs nothing here. Called after the page was
  // drawn: the factor is on show at once, with a line that its gene sets are
  // being read, and is drawn again when they are there.
  async function refreshSets() {
    const shown = ctx;
    const { state, model } = shown;
    if (state.tab !== "factor" || typeof model.enrichmentOf !== "function") return;
    const factor = state.factor;
    if (shown.sets && shown.sets.factor === factor && shown.sets.status === "ready") return;
    const mine = ++setsTicket;
    shown.sets = { status: "loading", factor };
    try {
      const rows = await model.enrichmentOf(factor);
      if (mine === setsTicket) shown.sets = { status: "ready", factor, rows };
    } catch (error) {
      if (mine === setsTicket) shown.sets = { status: "error", factor, message: error.message };
    }
    if (ctx === shown && mine === setsTicket) draw();
  }

  async function apply(action) {
    if (!ctx) return;
    const before = ctx.state;
    ctx.state = reduce(ctx.state, action);
    if (ctx.state === before) return;
    const locusChanged = ctx.state.tab === "locus" &&
      (before.tab !== "locus" || before.variant !== ctx.state.variant || before.q !== ctx.state.q);
    if (locusChanged) await refreshLocus();
    draw();
    onChange(ctx.state);
    await refreshSets();
  }

  function actionOf(element) {
    const target = element.closest ? element.closest("[data-action]") : null;
    if (!target || !root.contains(target)) return null;
    return { target, type: target.getAttribute("data-action"), id: target.getAttribute("data-id") };
  }

  root.addEventListener("click", (event) => {
    const found = actionOf(event.target);
    if (!found || found.target.tagName === "SELECT" || found.target.tagName === "FORM") return;
    event.preventDefault();
    apply({ type: found.type, id: found.id });
  });
  root.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    const found = actionOf(event.target);
    if (!found || ["BUTTON", "SELECT", "FORM", "INPUT"].includes(event.target.tagName)) return;
    event.preventDefault();
    apply({ type: found.type, id: found.id });
  });
  root.addEventListener("change", (event) => {
    if (event.target.tagName !== "SELECT") return;
    const type = event.target.getAttribute("data-action");
    if (type === "panel" || type === "graph") onChange(null, { type, id: event.target.value });
    else apply({ type, id: event.target.value });
  });
  root.addEventListener("submit", (event) => {
    const form = event.target.closest("form[data-action='search']");
    if (!form) return;
    event.preventDefault();
    apply({ type: "search", q: new FormData(form).get("q").trim() });
  });

  return {
    // Shows a report. `raw` is what the address asked for.
    async show(model, raw, extra = {}) {
      ctx = { mode, model, state: resolveState(raw, model), locus: { status: "idle" }, sets: null, ...extra };
      await refreshLocus();
      draw();
      refreshSets();          // not waited for: the page is usable while the gene sets are read
      return ctx.state;
    },
    message(text, kind = "note") {
      ctx = null;
      root.innerHTML = `<p class="fx-${kind}">${esc(text)}</p>`;
    },
    state: () => (ctx ? ctx.state : null),
  };
}

// ---- the atlas ------------------------------------------------------------------

export async function mountAtlas(root, { dataBase }) {
  const base = dataBase.endsWith("/") ? dataBase : `${dataBase}/`;
  let index = null;
  let fit = null;

  const explorer = createExplorer(root, {
    mode: "atlas",
    onChange: (state, choice) => {
      if (choice) {
        // Another panel or graph: another fit.
        const next = choice.type === "panel"
          ? fitForPanel(index, choice.id, fit ? fit.graph : null)
          : findFit(index, fitId(fit.panel, choice.id));
        if (next) open(next, { ...parseQuery(""), tab: explorer.state() ? explorer.state().tab : null }, true);
        return;
      }
      history.pushState(null, "", toQuery(state) || window.location.pathname);
    },
  });

  async function open(nextFit, raw, push) {
    fit = nextFit;
    explorer.message("Reading the fit…");
    try {
      const folder = `${base}${fit.dir}/`;
      const model = await loadSiteData(urlSource(folder), { downloadBase: folder });
      const panel = (index.panels || []).find((p) => p.id === fit.panel) || {};
      const state = await explorer.show(model, { ...raw, fit: fit.id },
        { index, fit, kind: panel.kind || "gwas", example: panel.example === true });
      const query = toQuery(state) || window.location.pathname;
      if (push) history.pushState(null, "", query); else history.replaceState(null, "", query);
    } catch (error) {
      explorer.message(`This fit could not be read: ${error.message}`, "warning");
    }
  }

  async function fromAddress(push) {
    const raw = parseQuery(window.location.search);
    const wanted = raw.fit ? findFit(index, raw.fit) : defaultFit(index);
    if (!wanted) {
      explorer.message(raw.fit
        ? `The atlas has no fit called “${raw.fit}”.`
        : "The atlas has no fits yet.", "warning");
      return;
    }
    await open(wanted, raw, push);
  }

  explorer.message("Reading the list of fits…");
  try {
    const response = await fetch(`${base}index.json`);
    if (!response.ok) throw new Error(`status ${response.status}`);
    index = await response.json();
  } catch (error) {
    explorer.message(`The list of fits could not be read (${error.message}).`, "warning");
    return;
  }
  window.addEventListener("popstate", () => fromAddress(false));
  await fromAddress(false);
}

// ---- the report viewer ----------------------------------------------------------

// Everything inside a folder that was dropped on the page.
async function filesBelow(entry, prefix = "") {
  if (entry.isFile) {
    const file = await new Promise((resolve, reject) => entry.file(resolve, reject));
    return [{ path: prefix + entry.name, file }];
  }
  const reader = entry.createReader();
  const out = [];
  for (;;) {
    const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
    if (!batch.length) break;
    for (const child of batch) out.push(...await filesBelow(child, `${prefix}${entry.name}/`));
  }
  return out;
}

async function sourceFromFiles(files) {
  if (files.length === 1 && /\.zip$/i.test(files[0].path)) {
    return zipSource(await files[0].file.arrayBuffer());
  }
  return fileSource(files);
}

export function mountViewer(root, { exampleUrl = null } = {}) {
  root.innerHTML =
    `<div class="fx-open">` +
    `<div class="fx-drop" tabindex="0"><p><strong>Drop a report here</strong>: the <code>.zip</code> of a report bundle, or its folder.</p>` +
    `<p class="fx-open-buttons"><label class="fx-button">Choose a .zip<input type="file" accept=".zip,application/zip" hidden data-pick="zip"></label> ` +
    `<label class="fx-button">Choose a folder<input type="file" webkitdirectory multiple hidden data-pick="folder"></label>` +
    `${exampleUrl ? ` <button type="button" class="fx-button" data-pick="example">Open the example report</button>` : ""}</p>` +
    `<p class="fx-note">The report is read in your browser. Nothing is uploaded.</p></div></div>` +
    `<div class="fx-report"></div>`;
  const drop = root.querySelector(".fx-drop");
  let showingExample = false;
  const explorer = createExplorer(root.querySelector(".fx-report"), {
    mode: "viewer",
    onChange: (state) => {
      // Only the example has an address worth keeping; a report from the
      // reader's disk cannot be reopened from a link.
      if (state && showingExample) history.replaceState(null, "", toQuery(state, { example: true }));
    },
  });

  async function show(makeSource, title, example) {
    explorer.message("Reading the report…");
    try {
      const model = await loadBundle(await makeSource());
      showingExample = example;
      const raw = example ? parseQuery(window.location.search) : parseQuery("");
      const state = await explorer.show(model, raw, { title: title || model.manifest.run, example });
      if (example) history.replaceState(null, "", toQuery(state, { example: true }));
      else history.replaceState(null, "", window.location.pathname);
    } catch (error) {
      explorer.message(`This report could not be opened: ${error.message}`, "warning");
    }
  }

  const openExample = () => show(async () => {
    const response = await fetch(exampleUrl);
    if (!response.ok) throw new Error(`the example could not be fetched (status ${response.status})`);
    return zipSource(await response.arrayBuffer());
  }, "Example report (simulated)", true);

  root.addEventListener("change", (event) => {
    const pick = event.target.getAttribute && event.target.getAttribute("data-pick");
    if (!pick || !event.target.files || !event.target.files.length) return;
    const files = [...event.target.files].map((file) => ({ path: file.webkitRelativePath || file.name, file }));
    show(() => sourceFromFiles(files), null, false);
    event.target.value = "";
  });
  root.addEventListener("click", (event) => {
    if (event.target.getAttribute && event.target.getAttribute("data-pick") === "example") openExample();
  });
  drop.addEventListener("dragover", (event) => { event.preventDefault(); drop.classList.add("fx-drop-on"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("fx-drop-on"));
  drop.addEventListener("drop", (event) => {
    event.preventDefault();
    drop.classList.remove("fx-drop-on");
    const items = [...(event.dataTransfer.items || [])].filter((item) => item.kind === "file");
    const entries = items.map((item) => (item.webkitGetAsEntry ? item.webkitGetAsEntry() : null));
    const plain = [...(event.dataTransfer.files || [])].map((file) => ({ path: file.name, file }));
    show(async () => {
      if (entries.length && entries.every((e) => e)) {
        const files = (await Promise.all(entries.map((e) => filesBelow(e)))).flat();
        return sourceFromFiles(files);
      }
      return sourceFromFiles(plain);
    }, null, false);
  });

  if (exampleUrl && parseQuery(window.location.search).example) openExample();
}
