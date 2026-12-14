// What a page is showing, and how that is written into the address.
//
// The address carries the fit, the factor, the tab and, on the trait and
// locus tabs, the trait or variant, so that every view can be bookmarked and
// sent to someone else:  /atlas/?fit=bbj120-baselineLD&factor=7&tab=factor

import { factorFromNumber, factorNumber } from "./report.js";

export const TABS = ["overview", "factor", "locus", "trait", "run"];

export function parseQuery(search) {
  const p = new URLSearchParams(search || "");
  const tab = p.get("tab");
  return {
    fit: p.get("fit"),
    factor: p.get("factor"),
    tab: TABS.includes(tab) ? tab : null,
    trait: p.get("trait"),
    variant: p.get("variant"),
    q: p.get("q"),
    example: p.get("example") === "1",
  };
}

export function toQuery(state, { example = false } = {}) {
  const p = new URLSearchParams();
  if (example) p.set("example", "1");
  if (state.fit) p.set("fit", state.fit);
  if (state.factor) p.set("factor", factorNumber(state.factor));
  if (state.tab && state.tab !== "overview") p.set("tab", state.tab);
  if (state.tab === "trait" && state.trait) p.set("trait", state.trait);
  if (state.tab === "locus" && state.variant) p.set("variant", state.variant);
  if (state.tab === "locus" && !state.variant && state.q) p.set("q", state.q);
  const text = p.toString();
  return text ? `?${text}` : "";
}

// Fills in what the address left open and drops what does not exist in this
// report (a factor number beyond K, a trait of another panel).
export function resolveState(raw, model) {
  const firstPassing = model.factors.find((f) => f.pass_screen === true);
  const factor = factorFromNumber(model, raw.factor) ||
    (firstPassing && model.factorIds.includes(firstPassing.factor) ? firstPassing.factor : null) ||
    model.factorIds[0] || null;
  return {
    fit: raw.fit || null,
    factor,
    tab: TABS.includes(raw.tab) ? raw.tab : "overview",
    trait: model.traitIds.includes(raw.trait) ? raw.trait : null,
    variant: raw.variant || null,
    q: raw.q || null,
  };
}

export function reduce(state, action) {
  switch (action.type) {
    case "tab":
      return TABS.includes(action.id) ? { ...state, tab: action.id } : state;
    case "factor":                       // chosen in the left column: stay on the tab
      return { ...state, factor: action.id };
    case "open-factor":                  // clicked in a table or chart: go to it
      return { ...state, factor: action.id, tab: "factor" };
    case "trait":
      return { ...state, trait: action.id, tab: "trait" };
    case "variant":
      return { ...state, variant: action.id, tab: "locus" };
    case "search":
      return { ...state, q: action.q || null, variant: null, tab: "locus" };
    default:
      return state;
  }
}

// ---- the list of fits in the atlas -----------------------------------------

export function fitId(panel, graph) {
  return `${panel}-${graph}`;
}

// The fit shown for a panel and graph is the one marked current.
export function findFit(index, id) {
  return (index.fits || []).find((f) => f.id === id && f.current !== false) || null;
}

export function panelOptions(index) {
  return (index.panels || []).map((panel) => ({
    ...panel,
    available: (index.fits || []).some((f) => f.panel === panel.id && f.current !== false),
  }));
}

export function graphOptions(index, panelId) {
  return (index.graphs || []).map((graph) => ({
    ...graph,
    available: findFit(index, fitId(panelId, graph.id)) !== null,
  }));
}

// Without a fit in the address: the first panel in the list that has a fit,
// real panels before the simulated example.
export function defaultFit(index) {
  const panels = panelOptions(index).filter((p) => p.available);
  const panel = panels.find((p) => !p.example) || panels[0];
  if (!panel) return null;
  const graph = graphOptions(index, panel.id).find((g) => g.available);
  return graph ? findFit(index, fitId(panel.id, graph.id)) : null;
}

// Changing the panel keeps the graph when that combination exists.
export function fitForPanel(index, panelId, preferredGraph) {
  const graphs = graphOptions(index, panelId).filter((g) => g.available);
  const graph = graphs.find((g) => g.id === preferredGraph) || graphs[0];
  return graph ? findFit(index, fitId(panelId, graph.id)) : null;
}
