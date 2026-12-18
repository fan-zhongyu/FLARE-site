import { panels, panelData, chromosomeColours } from "./panels.js";

const tau = Math.PI * 2;
const ink = "#10263e";

// Each row appears once per factor in whose top 100 it occurs. The sectors
// blend equal allocation and row count, keeping even small chromosomes legible.
export function plateLayout({ factors, top_loci: loci }) {
  const kept = new Map(factors.filter((f) => f.pass_screen).map((f, i) => [f.factor, i]));
  const groups = Array.from({ length: 22 }, () => []);
  for (const row of loci) {
    if (!kept.has(row.factor) || row.rank > 100) continue;
    const position = row.pos_grch37 ?? row.pos_grch38;
    if (!groups[row.chr - 1] || !Number.isFinite(position)) throw new Error("Missing autosomal position");
    groups[row.chr - 1].push({ position, rank: row.rank, index: kept.get(row.factor) });
  }
  const total = groups.reduce((n, group) => n + group.length, 0);
  if (!kept.size || total !== kept.size * 100) throw new Error("Unexpected top-locus counts");
  const gap = .015;
  const angles = [...kept.values()].map((i) => (i + .5) * tau / kept.size - Math.PI / 2);
  let next = -Math.PI / 2;
  const sectors = groups.map((group, i) => {
    const length = (tau - 22 * gap) * (group.length / total * .52 + .48 / 22);
    const start = next + gap / 2;
    next += length + gap;
    group.sort((a, b) => a.position - b.position);
    const rows = group.map(({ index, rank }, j) => ({
      angle: start + length * (j + .5) / group.length, rank, target: angles[index],
    }));
    return { start, end: start + length, color: chromosomeColours[i], rows };
  });
  return { angles, sectors };
}

// All positions are in a 600 x 600 print area; the canvas is oversampled for
// the thin lines and labels. Only the endpoints carry data, not the curvature.
function engrave(canvas, { angles, sectors }) {
  const ctx = canvas.getContext("2d");
  const point = (a, r) => [r * Math.cos(a), r * Math.sin(a)];
  ctx.setTransform(canvas.width / 600, 0, 0, canvas.height / 600, canvas.width / 2, canvas.height / 2);
  ctx.clearRect(-300, -300, 600, 600);
  function stroke(width, color, opacity = 1) {
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.globalAlpha = opacity;
    ctx.stroke();
  }
  function dot(a, radius, size, color, opacity = 1) {
    ctx.fillStyle = color;
    ctx.globalAlpha = opacity;
    ctx.beginPath();
    ctx.arc(...point(a, radius), size, 0, tau);
    ctx.fill();
  }
  ctx.save();
  ctx.globalCompositeOperation = "multiply";
  for (const { color, rows } of sectors) {
    for (const { angle, target } of rows) {
      ctx.beginPath();
      ctx.moveTo(...point(angle, 219));
      ctx.bezierCurveTo(...point(angle + .22, 132), ...point(target - .66, 10), ...point(target, 150));
      stroke(.71, color, .19);
    }
  }
  ctx.restore();
  sectors.forEach(({ start, end, color, rows }, i) => {
    for (const { angle, rank } of rows) {
      dot(angle, 222 + 21 * (1 - Math.sqrt(rank / 100)), rank < 15 ? 1.35 : .8, color, rank < 15 ? 1 : .7);
      ctx.beginPath();
      ctx.moveTo(...point(angle, 251));
      ctx.lineTo(...point(angle, 253 + 5 * (1 - rank / 100)));
      stroke(.4, color, .8);
    }
    for (const [r, w, c] of [[219, 1.8, color], [246, 6, color], [260, .6, ink]]) {
      ctx.beginPath();
      ctx.arc(0, 0, r, start, end);
      stroke(w, c);
    }
    for (let j = 0; j <= 10; j++) {
      const a = start + (end - start) * j / 10;
      ctx.beginPath();
      ctx.moveTo(...point(a, 260));
      ctx.lineTo(...point(a, j % 5 ? 262.5 : 265));
      stroke(.6, ink, .8);
    }
    const mid = (start + end) / 2;
    ctx.save();
    ctx.rotate(mid + Math.PI / 2);
    ctx.translate(0, -276);
    if (mid > 0 && mid < Math.PI) ctx.rotate(Math.PI);
    ctx.fillStyle = ink;
    ctx.globalAlpha = 1;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = '13px Arial, Helvetica, "Liberation Sans", sans-serif';
    ctx.fillText(String(i + 1), 0, 0);
    ctx.restore();
  });
  for (const a of angles) dot(a, 150, 2.2, ink);
}

// Both views use the same rows. The linear view reserves one equal-width
// interval for each autosome and preserves relative genomic positions in it.
export function mapLayout({ factors, top_loci: loci, labels }) {
  const columns = factors.filter((f) => f.pass_screen).map(({ factor }) => ({
    factor, name: labels[factor].name, rows: [],
  }));
  const byId = new Map(columns.map((column) => [column.factor, column]));
  const chromosomes = chromosomeColours.map((colour, i) => ({ chr: i + 1, colour, end: 0, rows: [] }));
  for (const row of loci) {
    const column = byId.get(row.factor);
    if (!column || row.rank > 100) continue;
    const group = chromosomes[Number(row.chr) - 1];
    const position = row.pos_grch37 ?? row.pos_grch38;
    if (!group || !Number.isFinite(position) || position < 1) throw new Error("Missing autosomal position");
    group.end = Math.max(group.end, position);
    const point = { row, position, colour: group.colour };
    column.rows.push(point);
    group.rows.push(point);
  }
  columns.forEach((column, i) => {
    column.rows.sort((a, b) => a.row.rank - b.row.rank);
    if (column.rows.length !== 100 || column.rows.some(({ row }, j) => row.rank !== j + 1)) {
      throw new Error(`Incomplete ranks for ${column.factor}`);
    }
    for (const point of column.rows) {
      const chr = Number(point.row.chr);
      point.from = (i + .5) / columns.length;
      point.to = (chr - 1 + .05 + .9 * point.position / chromosomes[chr - 1].end) / 22;
    }
  });
  return { columns, chromosomes, rows: columns.flatMap((column) => column.rows) };
}

function drawLines(canvas, rows, highlight) {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (!w || !h) return;
  // Oversample fine traces, then keep the full map in its own canvas. Only
  // the subset changes as the reader moves along either axis.
  const ratio = 2;
  canvas.width = w * ratio;
  canvas.height = h * ratio;
  const ctx = canvas.getContext("2d");
  ctx.scale(ratio, ratio);
  const bottom = h - Math.min(77, h * .27);
  const narrow = w < 640;
  ctx.globalCompositeOperation = "multiply";
  for (const { from, to, colour, row: { rank } } of rows) {
    const x = from * w, target = to * w;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.bezierCurveTo(x, bottom * .55, target, bottom * .49, target, bottom);
    ctx.strokeStyle = colour;
    ctx.lineWidth = rank === 1 ? 1.2 : .72;
    ctx.globalAlpha = highlight ? (rank === 1 ? 1 : rank <= 10 ? .68 : .27)
      : (rank === 1 ? .85 : rank <= 10 ? .21 : .052) * (narrow ? .65 : 1);
    ctx.stroke();

    const y = bottom + 4 + (h - bottom - 10) * Math.sqrt((rank - 1) / 99);
    ctx.beginPath();
    ctx.arc(target, y, (rank <= 6 ? 2.15 : 1.18) * (narrow ? .75 : 1), 0, tau);
    ctx.fillStyle = colour;
    ctx.globalAlpha = highlight || rank === 1 ? 1 : .68;
    ctx.fill();
  }
}

export async function initPlate(root) {
  const studies = await panels();
  const figure = root.querySelector(".fxl-plate");
  const find = (selector) => figure.querySelector(selector);
  const guide = find("dialog");
  const key = find(".fxl-key-open");
  const switches = [...figure.querySelectorAll("[data-study]")];
  const modes = [...figure.querySelectorAll("button[data-mode]")];
  const map = find(".fxl-map");
  const layer = find("[data-highlight]");
  const pick = find("[data-selection]");
  const picker = find(".fxl-picker");
  const marker = find("[data-lead]");
  const clear = find(".fxl-clear");
  const link = find("[data-panel-open]");
  const cache = new Map();
  const local = location.protocol === "file:";
  const query = new URLSearchParams(local && location.hash.startsWith("#?") ? location.hash.slice(2) : location.search);
  let ready = false;
  let fit, data, layout, locked, preview;
  const isCircle = () => map.dataset.mode === "radial";
  root.querySelector("[data-retained]").textContent = studies.reduce((sum, s) => sum + s.factors_passing_screen, 0);
  key.addEventListener("click", () => guide.showModal());

  // Save committed choices only. Hovering never changes a bookmark.
  function saveView() {
    const url = new URL(location.href);
    for (const key of ["panel", "trace", "view"]) query.delete(key);
    if (fit !== studies[0] || locked || isCircle()) query.set("panel", fit.panel);
    if (locked) query.set("trace", locked.button.dataset.choice);
    if (isCircle()) query.set("view", "radial");
    if (local) url.hash = "?" + query.toString();
    else {
      url.hash = "";
      url.search = query.toString();
    }
    if (location.href !== url.href) history.replaceState(history.state, "", url);
  }

  function select(group, commit) {
    if (commit) {
      locked = group;
      preview = null;
      if (ready) saveView();
    } else {
      preview = group;
    }
    const current = preview || locked;
    for (const button of map.querySelectorAll("[data-choice]")) {
      button.setAttribute("aria-pressed", String(button === locked?.button));
      button.classList.toggle("fxl-active", button === current?.button);
    }
    layer.hidden = !current;
    if (current) drawLines(layer, current.rows, true);
    marker.hidden = !current?.factor;
    picker.value = locked?.button.dataset.choice || "";
    clear.hidden = !locked;
    pick.hidden = !current;
    find("[data-overview]").hidden = Boolean(current);
    link.href = `atlas/index.html?fit=${fit.id}`;
    link.firstChild.textContent = "Open study ";
    if (!current) return;
    const title = document.createElement("strong");
    const note = document.createElement("span");
    if (current.factor) {
      const { row: lead, to } = current.rows[0];
      marker.style.left = (100 * to) + "%";
      marker.classList.toggle("fxl-right", to > .5);
      marker.textContent = lead.variant.split("|")[0];
      marker.title = "View the highest-ranked row in the atlas";
      marker.href = `${link.getAttribute("href")}&factor=${current.factor.slice(1)}&tab=locus&variant=${encodeURIComponent(lead.variant)}`;
      title.textContent = `${current.factor} · ${current.name}`;
      note.textContent = fit.kind === "eqtl" ? `Top pair  ${lead.variant}`
        : `Top variant  ${lead.variant} · Chr. ${lead.chr}${lead.nearest_gene ? " · Gene label " + lead.nearest_gene : ""}`;
      link.href += `&factor=${current.factor.slice(1)}&tab=factor`;
      link.firstChild.textContent = "Open factor ";
    } else {
      const count = new Set(current.rows.map((p) => p.row.factor)).size;
      title.textContent = `Chromosome ${current.chr}`;
      link.href = `catalog/index.html?panel=${fit.panel}&query=chr${current.chr}`;
      link.firstChild.textContent = "See factors ";
      note.textContent = `${current.rows.length} top-ranked rows across ${count} of ${layout.columns.length} factors`;
    }
    pick.replaceChildren(title, note);
  }

  function axis(container, groups) {
    const buttons = groups.map((group, i) => {
      const button = document.createElement("button");
      group.button = button;
      button.type = "button";
      button.dataset.choice = group.factor || `chr${group.chr}`;
      button.setAttribute("aria-label", group.factor ? `${group.factor} · ${group.name}` : `Chromosome ${group.chr}`);
      button.tabIndex = i ? -1 : 0;
      button.style.setProperty("--trace", group.colour || group.rows[0].colour);
      const label = document.createElement("span");
      label.textContent = group.factor || group.chr;
      button.append(label);
      button.addEventListener("pointerenter", (e) => {
        if (e.pointerType === "mouse" && !locked) select(group, false);
      });
      button.addEventListener("click", () => {
        buttons.forEach((b) => { b.tabIndex = b === button ? 0 : -1; });
        select(locked === group ? null : group, true);
      });
      button.addEventListener("focus", () => {
        if (button.matches(":focus-visible")) select(group, false);
      });
      button.addEventListener("blur", () => { if (preview) select(null, false); });
      button.addEventListener("keydown", (e) => {
        let to;
        if (e.key === "Home") to = 0;
        else if (e.key === "End") to = groups.length - 1;
        else if (e.key === "ArrowLeft") to = Math.max(0, i - 1);
        else if (e.key === "ArrowRight") to = Math.min(groups.length - 1, i + 1);
        else return;
        e.preventDefault();
        buttons.forEach((b, j) => { b.tabIndex = j === to ? 0 : -1; });
        buttons[to].focus();
      });
      return button;
    });
    container.replaceChildren(...buttons);
    container.onpointerleave = () => { if (preview) select(null, false); };
  }

  function draw() {
    if (!layout || isCircle()) return;
    drawLines(find("[data-lines]"), layout.rows, false);
    const group = preview || locked;
    if (group) drawLines(layer, group.rows, true);
    const stride = Math.ceil(layout.columns.length * 22 / Math.max(1, layer.parentElement.clientWidth));
    layout.columns.forEach(({ button }, i) => button.classList.toggle("fxl-skip", i % stride !== 0));
  }
  function switchMode(mode) {
    map.dataset.mode = mode;
    const radial = isCircle();
    find(".fxl-traces").hidden = radial;
    find(".fxl-print").hidden = !radial;
    picker.hidden = radial;
    for (const b of modes) b.setAttribute("aria-pressed", String(b.dataset.mode === mode));
    select(null, true);
    const unit = fit.kind === "eqtl" ? "variant–gene pairs" : "variants";
    find("[data-hint]").textContent = (radial ? "" : "Select a factor or chromosome to trace its connections. ") +
      `Each factor links to its top 100 ${unit} by absolute score.`;
    if (radial) engrave(find(".fxl-print canvas"), plateLayout(data));
    else draw();
  }

  async function show(study) {
    figure.setAttribute("aria-busy", "true");
    try {
      for (const b of [...switches, ...modes]) b.disabled = true;
      if (!cache.has(study)) {
        const tables = await panelData(study, ["factors", "labels", "top_loci"]);
        cache.set(study, { tables, graph: mapLayout(tables) });
      }
      fit = study;
      ({ tables: data, graph: layout } = cache.get(study));
      const eqtl = fit.kind === "eqtl";
      const kind = eqtl ? "cell types" : "traits";
      const row = eqtl ? "cis-eQTLs" : "variants";
      for (const button of switches) {
        button.setAttribute("aria-pressed", String(fit.panel === button.dataset.study));
        button.querySelector("span").textContent = studies.find((s) => s.panel === button.dataset.study).factors_passing_screen;
      }
      for (const c of figure.querySelectorAll("canvas[role=img]")) {
        c.setAttribute("aria-label", `Leading ${row} for ${layout.columns.length} retained factors in ${fit.title}, grouped by chromosome`);
      }
      find("[data-panel-kind]").textContent = eqtl ? "Single-cell eQTL" : "GWAS";
      find("[data-panel-name]").textContent = fit.title;
      find("[data-panel-stats]").textContent =
        `${fit.traits} ${kind} · ${fit.variants.toLocaleString("en-US")} ${row} · ${layout.columns.length} factors`;
      find("[data-panel-index]").href = `catalog/index.html?panel=${fit.panel}`;
      find("[data-panel-rows]").textContent = eqtl
        ? "Each TenK10K row represents a variant–gene pair. Positions use GRCh38."
        : "Each GWAS row represents a variant. Positions use GRCh37.";
      axis(find("[data-factors]"), layout.columns);
      axis(find("[data-chrs]"), layout.chromosomes);
      picker.replaceChildren(new Option("Trace a factor or chromosome", ""));
      for (const [label, groups] of [["Factors", layout.columns], ["Chromosomes", layout.chromosomes]]) {
        const group = document.createElement("optgroup");
        group.label = label;
        for (const { button } of groups) group.append(new Option(button.getAttribute("aria-label"), button.dataset.choice));
        picker.append(group);
      }
      switchMode(map.dataset.mode);
      key.hidden = false;
      find("[role=status]").textContent = "";
    } catch (error) {
      if (!layout) throw error;
      find("[role=status]").textContent = "Could not load that study. All study links are available below.";
      console.warn(error);
    } finally {
      figure.removeAttribute("aria-busy");
      for (const b of [...switches, ...modes]) b.disabled = false;
    }
  }

  const study = studies.find((s) => s.panel === query.get("panel")) || studies[0];
  const choose = (id) => [...layout.columns, ...layout.chromosomes].find((g) => g.button.dataset.choice === id);
  if (query.get("view") === "radial") map.dataset.mode = "radial";
  await show(study);
  if (!isCircle() && query.has("trace")) select(choose(query.get("trace")), true);
  ready = true;
  picker.addEventListener("change", () => select(choose(picker.value), true));
  for (const b of switches) b.addEventListener("click", () => show(studies.find((s) => s.panel === b.dataset.study)));
  for (const b of modes) b.addEventListener("click", () => switchMode(b.dataset.mode));
  clear.addEventListener("click", () => select(null, true));
  figure.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !guide.open) select(null, true);
  });
  if (typeof ResizeObserver !== "undefined") new ResizeObserver(draw).observe(find(".fxl-ribbons"));
  else window.addEventListener("resize", draw);
}
