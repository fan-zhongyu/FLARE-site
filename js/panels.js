// Both the cover and the index refer to the same current, non-simulated fits.
const studies = [
  ["bbj120", "BioBank Japan", "BBJ"],
  ["panukbb137", "Pan-UK Biobank", "Pan-UKBB"],
  ["tenk10k", "TenK10K", "TenK10K"],
];

async function read(path) {
  const response = await fetch(new URL(`../data/${path}`, import.meta.url));
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return response.json();
}

export function currentPanels(index) {
  return studies.map(([panel, title, short]) => {
    const fit = index.fits.find((f) => f.current && f.panel === panel && f.graph === "baselineLD");
    if (!fit) throw new Error(`No current baselineLD fit for ${panel}`);
    return { ...fit, title, short, kind: index.panels.find((p) => p.id === panel).kind };
  });
}

export async function panels() {
  return currentPanels(await read("index.json"));
}

export async function panelData(fit, files) {
  const entries = await Promise.all(files.map(async (name) => [name, await read(`${fit.dir}/${name}.json`)]));
  return Object.fromEntries(entries);
}

// Chromosomes 1 to 22 use the same colours on the map and in the index.
export const chromosomeColours = [
  "#2570b9", "#1561a3", "#205693", "#007980", "#128483", "#239981", "#73a35d",
  "#a2a841", "#e1a01a", "#f79719", "#fa7428", "#e54b25", "#d33125", "#c42849",
  "#b24570", "#864483", "#7157a4", "#5f58a7", "#4d5ca3", "#3567aa", "#2676af", "#0b87ac",
];
