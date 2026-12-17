// A subset of the BioBank Japan fit. Use the original loadings, since the
// animation rounds small nonzero values to keep them visible in the film.
import { shownLoadings } from "./report.js";

export const traits = [
  ["BBJ_T2D", "Type 2 diabetes"], ["BBJ_HbA1c", "HbA1c"],
  ["BBJ_LDLC", "LDL cholesterol"], ["BBJ_TC", "Total cholesterol"],
  ["BBJ_C10AA", "Statin use"], ["BBJ_TG", "Triglycerides"],
  ["BBJ_HDLC", "HDL cholesterol"], ["BBJ_BMI", "Body mass index"],
];

// Descriptions refer to all 120 traits, including those outside the figure.
export const notes = {
  F6: "Type 2 diabetes and HbA1c load in the same direction. The largest absolute variant score is at rs2237896.",
  F8: "LDL cholesterol, total cholesterol and statin use account for 99% of the sum of squared loadings on F8. The leading variant is rs7412 in <i>APOE</i>.",
  F9: "Triglycerides and HDL cholesterol load in opposite directions. The leading variant is rs651821 near <i>APOA5</i>.",
  F10: "Body mass index and body weight account for 97% of the sum of squared loadings on F10. The leading variant is rs1421085 near <i>FTO</i>.",
  F19: "HDL cholesterol accounts for 84% of the sum of squared loadings on F19. The leading variant is rs247617 near <i>CETP</i>.",
};
const factors = Object.keys(notes);
const fit = "bbj120-baselineLD";
const atlas = `atlas/index.html?fit=${fit}`;
const signed = (v, n) => (v < 0 ? "−" : v > 0 ? "+" : "") + Math.abs(v).toFixed(n);

async function read(path) {
  const response = await fetch(new URL(`../data/${path}`, import.meta.url));
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return response.json();
}

export function matrixValues(loadings, metadata) {
  const traitById = new Map(metadata.map((t) => [t.trait, t]));
  const shown = shownLoadings({ loadings, traitById });
  if (shown.scale !== "fit") throw new Error("Missing fit units");
  return traits.map(([id]) => factors.map((factor) => {
    const value = shown.values[loadings.rows.indexOf(id)]?.[loadings.columns.indexOf(factor)];
    if (!Number.isFinite(value)) throw new Error(`No loading for ${id} on ${factor}`);
    return value;
  }));
}

export async function drawMatrix(figure) {
  const index = await read("index.json");
  const { dir } = index.fits.find((f) => f.current && f.id === fit);
  const [loadings, metadata, labels] = await Promise.all(
    ["loadings", "traits", "labels"].map((name) => read(`${dir}/${name}.json`)));
  const values = matrixValues(loadings, metadata);
  const link = figure.querySelector("[data-factor-link]");
  const readout = figure.querySelector("[data-readout]");
  const hint = readout.textContent;
  const table = document.createElement("table");
  table.setAttribute("aria-label", "BioBank Japan trait loadings on the fit scale. Select a column for details.");
  const header = table.createTHead().insertRow();
  header.innerHTML = '<th scope="col">Trait</th>';
  const buttons = new Map();
  function select(factor) {
    for (const [id, button] of buttons) button.setAttribute("aria-pressed", String(id === factor));
    link.href = `${atlas}&factor=${factor.slice(1)}&tab=factor`;
    link.textContent = `${factor} · ${labels[factor].name}`;
    figure.querySelector("[data-description]").innerHTML = notes[factor];
  }
  for (const factor of factors) {
    const th = document.createElement("th");
    th.scope = "col";
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = factor;
    button.dataset.factor = factor;
    button.setAttribute("aria-label", `${factor}, ${labels[factor].name}`);
    button.addEventListener("click", () => select(factor));
    buttons.set(factor, button);
    th.append(button);
    header.append(th);
  }

  const body = table.createTBody();
  for (const [i, [id, name]] of traits.entries()) {
    const row = body.insertRow();
    const th = document.createElement("th");
    th.scope = "row";
    const trait = document.createElement("a");
    trait.href = `${atlas}&tab=trait&trait=${id}`;
    trait.textContent = name;
    th.append(trait);
    row.append(th);
    factors.forEach((factor, j) => {
      const v = values[i][j];
      const cell = row.insertCell();
      const button = document.createElement("button");
      button.type = "button";
      button.tabIndex = i === 0 && j === 0 ? 0 : -1;
      const detail = `${name} · ${factor} · ${signed(v, 4)}`;
      button.setAttribute("aria-label", detail);
      button.dataset.value = v;
      // Interpolate each half of the scale from the same neutral background.
      const amount = Math.min(1, Math.abs(v) / 0.9);
      const colour = v < 0 ? "var(--fx-neg)" : "var(--fx-pos)";
      button.style.backgroundColor = `color-mix(in srgb, ${colour} ${amount * 100}%, var(--matrix-zero))`;
      if (Math.abs(v) >= 0.30) button.textContent = signed(v, 2);
      if (amount >= 0.66) button.className = "fxl-intense";
      const describe = () => {
        readout.textContent = window.matchMedia("(max-width: 640px)").matches
          ? `${factor} · ${signed(v, 4)}` : detail;
      };
      const reset = () => { readout.textContent = hint; };
      button.addEventListener("mouseenter", describe);
      button.addEventListener("mouseleave", reset);
      button.addEventListener("focus", describe);
      button.addEventListener("blur", reset);
      button.addEventListener("click", () => { select(factor); describe(); });
      button.addEventListener("keydown", (event) => {
        const move = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[event.key];
        if (!move) return;
        event.preventDefault();
        const next = body.rows[i + move[0]]?.cells[j + move[1] + 1]?.querySelector("button");
        if (next) { button.tabIndex = -1; next.tabIndex = 0; next.focus(); }
      });
      cell.append(button);
    });
  }
  select("F8");
  figure.querySelector("[data-matrix]").replaceChildren(table);
  figure.querySelector(".fxl-key").hidden = false;
}
