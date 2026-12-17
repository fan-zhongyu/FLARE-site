// The film of the home page: one drawing function of time.
//
//   drawFilm(ctx, t, data, format)   draws second t; the format is "wide"
//                                    (1920 x 1080, the default) or "square"
//                                    (1080 x 1080)
//   scenes(data)                     the scenes with their start and end
//   drawAmbient(ctx, w, h, t, data)  the slow backdrop behind the page title
//
// Everything drawn comes from home/film-data.json, which tools/make-home-data.mjs
// collects from the fits of the atlas. The film has no state: the same t gives
// the same picture, so the page can play it, stop it at a scene, or write it
// out frame by frame.
//
// The two formats tell the same story at the same seconds. Each scene lays its
// parts out twice: side by side in the wide frame, one above the other in the
// square one.

export const FORMATS = Object.freeze({
  wide: Object.freeze({ id: "wide", width: 1920, height: 1080 }),
  square: Object.freeze({ id: "square", width: 1080, height: 1080 }),
});
export const FILM = FORMATS.wide;

// The opening lasts this long. The scene after it takes over its table at
// this second, so both read the number from here.
const TITLE_SECONDS = 4;

// The site's own typeface first (Inter, see styles.css). A canvas draws with
// whatever is there at that moment, so the page waits for the typeface before
// it draws (js/landing.js).
const SANS = '"Inter", system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", "Noto Sans", Arial, sans-serif';

const INK = "#f5f7fb";
const SOFT = "#93a0b4";
const GROUND = "#05070c";
const HOT = "#ff7a1a";
const MINT = "#35d6b5";
const WARM = [[46, 16, 8], [160, 50, 14], [255, 122, 26], [255, 186, 66], [255, 224, 140]];
const COOL = [[8, 22, 44], [18, 70, 138], [73, 168, 255], [128, 202, 255], [176, 224, 255]];

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (x) => { const c = clamp(x); return c * c * (3 - 2 * c); };
const out = (x) => 1 - (1 - clamp(x)) ** 3;
const span = (u, from, to) => clamp((u - from) / (to - from));
const lerp = (a, b, x) => a + (b - a) * x;
const count = (n) => Math.round(n).toLocaleString("en-US");
const signed = (v) => `${v < 0 ? "−" : "+"}${Math.abs(v).toFixed(2)}`;

function ramp(stops, x) {
  const p = clamp(x) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(p));
  const f = p - i;
  const c = stops[i].map((a, k) => Math.round(a + (stops[i + 1][k] - a) * f));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

// A number between 0 and 1 that depends only on the cell, for the twinkle.
const grain = (i, j) => { const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453; return s - Math.floor(s); };
// How bright a cell of the table behind the title is at a given second.
const twinkle = (seconds, i, j) => 0.42 + 0.3 * Math.sin(seconds * 1.7 + grain(i, j) * 6.283);

// Colours of a table of loadings, worked out once per table. The scale tops
// out at the 95th percentile of the non-zero sizes, so that one very large
// loading does not leave the rest dark.
const prepared = new WeakMap();
function colours(panel) {
  if (prepared.has(panel)) return prepared.get(panel);
  const sizes = panel.loadings.flat().filter((v) => v !== 0).map(Math.abs).sort((a, b) => a - b);
  const top = sizes.length ? sizes[Math.min(sizes.length - 1, Math.floor(sizes.length * 0.95))] : 1;
  const table = panel.loadings.map((row) => row.map((v) => (v === 0 ? null : ramp(v > 0 ? WARM : COOL, 0.32 + 0.68 * Math.sqrt(Math.min(1, Math.abs(v) / top))))));
  prepared.set(panel, table);
  return table;
}

// With `figures`, a number is written figure by figure, each digit in a cell
// as wide as a zero: numbers that stand under one another then line up digit
// by digit, which the typeface alone does not do on a canvas.
function write(ctx, string, x, y, { size = 28, weight = 400, colour = INK, font = SANS, align = "left", alpha = 1, track = 0, figures = false } = {}) {
  if (alpha <= 0) return;
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.font = `${weight} ${size}px ${font}`;
  ctx.textAlign = align;
  ctx.textBaseline = "alphabetic";
  if ("letterSpacing" in ctx) ctx.letterSpacing = `${track}px`;
  ctx.fillStyle = colour;
  if (figures) {
    const letters = [...string];
    const cell = ctx.measureText("0").width;
    const widths = letters.map((c) => (c >= "0" && c <= "9" ? cell : ctx.measureText(c).width));
    const whole = widths.reduce((a, b) => a + b, 0);
    let left = align === "right" ? x - whole : align === "center" ? x - whole / 2 : x;
    ctx.textAlign = "center";
    letters.forEach((c, i) => { ctx.fillText(c, left + widths[i] / 2, y); left += widths[i]; });
  } else {
    ctx.fillText(string, x, y);
  }
  ctx.restore();
}

function widthOf(ctx, string, size, weight, font = SANS) {
  ctx.save();
  ctx.font = `${weight} ${size}px ${font}`;
  const w = ctx.measureText(string).width;
  ctx.restore();
  return w;
}

function fit(ctx, string, width, size, weight, font = SANS) {
  if (widthOf(ctx, string, size, weight, font) <= width) return string;
  let s = string;
  while (s.length > 1 && widthOf(ctx, `${s}…`, size, weight, font) > width) s = s.slice(0, -1);
  return `${s.trimEnd()}…`;
}

function wrap(ctx, string, width, size, weight) {
  const lines = [];
  let line = "";
  for (const word of string.split(" ")) {
    const next = line ? `${line} ${word}` : word;
    if (line && widthOf(ctx, next, size, weight) > width) { lines.push(line); line = word; } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

// Writes a sentence on as many lines as it needs. With more than one line the
// lines are made about equally long, so that no last word stands alone.
function paragraph(ctx, string, x, y, width, lead, style) {
  const weight = style.weight || 400;
  let lines = wrap(ctx, string, width, style.size, weight);
  for (let w = width * 0.5; lines.length > 1 && w < width; w += width * 0.025) {
    const narrower = wrap(ctx, string, w, style.size, weight);
    if (narrower.length === lines.length) { lines = narrower; break; }
  }
  lines.forEach((line, k) => write(ctx, line, x, y + k * lead, style));
}

// The dark ground with its two glows. The first glow is orange for the GWAS
// panel and green for the eQTL panel; mint says how far it has turned green.
function ground(ctx, v, mint = 0) {
  const { width: W, height: H } = v;
  const sq = v.id === "square";
  ctx.fillStyle = GROUND;
  ctx.fillRect(0, 0, W, H);
  const glow = [255, 110, 30].map((c, k) => Math.round(lerp(c, [53, 214, 181][k], mint)));
  let g = ctx.createRadialGradient(sq ? 170 : 260, 120, 0, sq ? 170 : 260, 120, sq ? 820 : 1000);
  g.addColorStop(0, `rgba(${glow[0]},${glow[1]},${glow[2]},${lerp(0.17, 0.15, mint).toFixed(3)})`);
  g.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  g = ctx.createRadialGradient(W - 160, H - 40, 0, W - 160, H - 40, sq ? 640 : 760);
  g.addColorStop(0, "rgba(60,130,255,0.08)");
  g.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
}

function flareFill(ctx, x0, x1) {
  const g = ctx.createLinearGradient(x0, 0, x1, 0);
  g.addColorStop(0, "#ffd88a");
  g.addColorStop(0.5, "#ff8a1f");
  g.addColorStop(1, "#ff4d2e");
  return g;
}

// The table of loadings of a panel inside a box, traits across and factors
// down. shade(i, j, filled) says how bright the cell of trait i and factor j
// is drawn; a cell at zero is white, so that a faint grid can be shown.
function table(ctx, panel, box, gap, shade) {
  const tints = colours(panel);
  const cw = box.w / panel.traits;
  const ch = box.h / panel.factors;
  const w = Math.max(0.6, cw - 2 * gap);
  const h = Math.max(0.6, ch - 2 * gap);
  for (let j = 0; j < panel.factors; j += 1) {
    for (let i = 0; i < panel.traits; i += 1) {
      const c = tints[i][j];
      const a = shade(i, j, c !== null);
      if (!(a > 0.004)) continue;
      ctx.globalAlpha = Math.min(1, a);
      ctx.fillStyle = c || "#ffffff";
      ctx.fillRect(box.x + i * cw + gap, box.y + j * ch + gap, w, h);
    }
  }
  ctx.globalAlpha = 1;
}

// Where the table stands behind the title: across the whole frame between two
// dark bands. It comes slowly closer; closer runs from 0 to 1.
function backBox(v, closer) {
  const s = 1 + 0.03 * closer;
  const w = v.width * s;
  const h = (v.height - 112) * s;
  return { x: (v.width - w) / 2, y: (v.height - h) / 2, w, h };
}

// Darkens the left of the frame, so that the title can be read over the table.
function veil(ctx, v, alpha) {
  if (alpha <= 0) return;
  const sq = v.id === "square";
  const reach = sq ? v.width : 1500;
  const shade = ctx.createLinearGradient(0, 0, reach, 0);
  shade.addColorStop(0, "rgba(5,7,12,0.94)");
  shade.addColorStop(0.55, "rgba(5,7,12,0.72)");
  shade.addColorStop(1, sq ? "rgba(5,7,12,0.3)" : "rgba(5,7,12,0)");
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, reach, v.height);
  ctx.restore();
}

// ---- scenes ---------------------------------------------------------------------
// A scene is drawn as (ctx, u, scene, data, v): u is the second within the
// scene, v the format. sq is true in the square frame.

function title(ctx, u, scene, data, v) {
  const panel = data.gwas;
  const sq = v.id === "square";
  // The table comes in from the left, column after column, and comes closer.
  table(ctx, panel, backBox(v, u / scene.seconds), 1, (i, j, filled) =>
    (filled ? smooth(span(u * 1.1 - (i / panel.traits) * 1.5, 0, 0.7)) * twinkle(u, i, j) : 0));
  veil(ctx, v, 1);

  // The words leave before the scene ends; the table stays for the next scene.
  const leave = 1 - smooth(span(u, scene.seconds - 0.55, scene.seconds - 0.1));
  const x = sq ? 64 : 124;
  const a = out(span(u, 0.25, 1.2));
  write(ctx, "FLARE", x, 560 + (1 - a) * 40,
    { size: sq ? 200 : 236, weight: 800, colour: flareFill(ctx, x, x + (sq ? 620 : 736)), alpha: a * leave, track: sq ? -5 : -6 });
  const b = out(span(u, 0.9, 1.8));
  write(ctx, "Shared factors behind many traits", x + (sq ? 6 : 10), (sq ? 652 : 664) + (1 - b) * 24, { size: sq ? 44 : 58, weight: 600, alpha: b * leave, track: -1 });
  const c = out(span(u, 1.3, 2.2));
  write(ctx, "from GWAS summary statistics", x + (sq ? 8 : 12), (sq ? 706 : 734) + (1 - c) * 18, { size: sq ? 30 : 36, colour: SOFT, alpha: c * leave });
}

function factors(ctx, u, scene, data, v) {
  const panel = data.gwas;
  const sq = v.id === "square";
  const m = sq ? 64 : 120;
  const frame = sq ? { x: 64, y: 340, w: 952, h: 462 } : { x: 120, y: 330, w: 1230, h: 625 };

  // The table of the title draws back into its frame, still dim. Then the
  // factors light up one after another.
  const from = backBox(v, 1);
  const settle = smooth(span(u, 0.05, 1.15));
  const box = { x: lerp(from.x, frame.x, settle), y: lerp(from.y, frame.y, settle), w: lerp(from.w, frame.w, settle), h: lerp(from.h, frame.h, settle) };
  const chosen = new Map(panel.featured.map((f) => [panel.factor_ids.indexOf(f.factor), f]));
  const focus = smooth(span(u, 5.5, 6.3));
  const lit = (j) => smooth(span(u, 1.3 + j * 0.075, 1.8 + j * 0.075));
  table(ctx, panel, box, lerp(1, 0.8, settle), (i, j, filled) => {
    const dim = chosen.has(j) ? 1 : 1 - 0.72 * focus;
    if (!filled) return 0.05 * settle * dim;
    return lerp(lerp(twinkle(TITLE_SECONDS + u, i, j), 0.3, settle), 1, lit(j)) * dim;
  });
  const ch = box.h / panel.factors;
  for (let j = 0; j < panel.factors; j += 1) {          // the row that is lighting up
    const r = lit(j);
    if (r <= 0 || r >= 1) continue;
    ctx.globalAlpha = (1 - r) * 0.5;
    ctx.fillStyle = "#fff3d6";
    ctx.fillRect(box.x, box.y + j * ch, box.w, ch);
  }
  ctx.globalAlpha = 1;
  veil(ctx, v, 1 - smooth(span(u, 0, 0.7)));

  const grow = out(span(u, 0.9, 2.4));
  write(ctx, `${count(panel.traits * grow)} traits. ${count(panel.factors * grow)} factors.`, m, sq ? 206 : 196,
    { size: sq ? 68 : 88, weight: 700, track: -2, alpha: out(span(u, 0.7, 1.3)) });
  const sub = smooth(span(u, 2.0, 2.8));
  const zero = `${Math.round(panel.share_zero * 100)}% of the loadings are exactly zero.`;
  if (sq) {
    write(ctx, "Each row is a factor, each column a trait.", m + 2, 258, { size: 26, colour: SOFT, alpha: sub });
    write(ctx, zero, m + 2, 294, { size: 26, colour: SOFT, alpha: sub });
  } else {
    write(ctx, `Each row is a factor, each column a trait. ${zero}`, m + 2, 258, { size: 32, colour: SOFT, alpha: sub });
  }
  write(ctx, `${count(panel.traits)} traits, in the order of the factor each loads on most`, frame.x + frame.w / 2, frame.y + frame.h + (sq ? 34 : 44),
    { size: sq ? 18 : 22, colour: SOFT, align: "center", alpha: smooth(span(u, 4.9, 5.5)) });

  // The three factors the film looks at next. In the wide frame their names
  // stand beside their rows; in the square one, under the table.
  const rows = [...chosen.entries()].sort((a, b) => a[0] - b[0]);
  const rowH = frame.h / panel.factors;
  let last = -Infinity;
  rows.forEach(([j, f], k) => {
    const row = frame.y + (j + 0.5) * rowH;
    const right = frame.x + frame.w;
    ctx.globalAlpha = focus;
    ctx.strokeStyle = HOT;
    ctx.lineWidth = 2;
    ctx.strokeRect(frame.x - 3, frame.y + j * rowH - 2, frame.w + 6, rowH + 4);
    if (sq) {
      ctx.globalAlpha = 1;
      const y = Math.max(row, last + 22);
      last = y;
      write(ctx, String(f.number), right + 12, y + 7, { size: 19, weight: 700, colour: HOT, alpha: focus });
      const column = frame.w / rows.length;
      const x = frame.x + k * column;
      write(ctx, `FACTOR ${f.number}`, x, 902, { size: 17, weight: 700, colour: HOT, track: 3, alpha: focus });
      wrap(ctx, f.title, column - 24, 24, 600).slice(0, 2).forEach((line, n) => write(ctx, line, x, 936 + n * 30, { size: 24, weight: 600, alpha: focus }));
    } else {
      // A long name takes a second line, and the next name moves down by as much.
      const lines = wrap(ctx, f.title, v.width - 60 - (right + 88), 27, 600).slice(0, 2);
      const y = Math.max(row, last + 76);
      last = y + (lines.length - 1) * 34;
      ctx.beginPath();
      ctx.moveTo(right + 3, row);
      ctx.lineTo(right + 34, row);
      ctx.lineTo(right + 56, y);
      ctx.lineTo(right + 74, y);
      ctx.stroke();
      ctx.globalAlpha = 1;
      write(ctx, `FACTOR ${f.number}`, right + 88, y - 4, { size: 19, weight: 700, colour: HOT, track: 3, alpha: focus });
      lines.forEach((line, n) => write(ctx, line, right + 88, y + 28 + n * 34, { size: 27, weight: 600, alpha: focus }));
    }
  });
  ctx.globalAlpha = 1;
}

function factor(ctx, u, scene, data, v) {
  const panel = data.gwas;
  const f = panel.featured[scene.featured];
  const sq = v.id === "square";
  const m = sq ? 64 : 120;
  const small = sq ? 20 : 24;
  const big = sq ? 64 : 78;
  const lead = sq ? 72 : 86;
  write(ctx, `FACTOR ${f.number}`, m + 2, sq ? 168 : 176, { size: small, weight: 700, colour: HOT, track: 4, alpha: smooth(span(u, 0.1, 0.6)) });
  const lines = wrap(ctx, f.title, sq ? 952 : 740, big, 700);
  const first = sq ? 246 : 262;
  lines.forEach((line, k) => {
    const a = out(span(u, 0.25 + k * 0.12, 1.0 + k * 0.12));
    write(ctx, line, m, first + k * lead + (1 - a) * 22, { size: big, weight: 700, alpha: a, track: -1.5 });
  });
  let y = first + (lines.length - 1) * lead + (sq ? 50 : 58);
  const meta = smooth(span(u, 0.9, 1.5));
  write(ctx, `${f.n_traits} traits · ${count(f.n_variants)} variants`, m + 2, y, { size: small, colour: SOFT, alpha: meta });
  if (f.enriched > 0) {
    y += sq ? 34 : 42;
    write(ctx, fit(ctx, `Top gene set: ${f.label}`, sq ? 940 : 760, small, 400), m + 2, y, { size: small, colour: SOFT, alpha: meta });
  }

  // Trait loadings, largest first: beside the plot in the wide frame, under it
  // in the square one.
  const top = Math.max(...f.traits.map((t) => Math.abs(t.value)));
  const heading = smooth(span(u, 1.2, 1.7));
  const by = sq ? 800 : y + 100;
  const step = sq ? 34 : 58;
  const axis = sq ? 770 : 700;
  const reach = sq ? 150 : 104;
  write(ctx, "TRAIT LOADINGS", m + 2, by, { size: sq ? 18 : 21, weight: 700, colour: SOFT, track: 3, alpha: heading });
  ctx.globalAlpha = heading * 0.35;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(axis - 1, by + (sq ? 16 : 24), 2, f.traits.length * step + 2);
  ctx.globalAlpha = 1;
  f.traits.forEach((t, k) => {
    const g = out(span(u, 1.4 + k * 0.13, 2.2 + k * 0.13));
    if (g <= 0) return;
    const ry = by + (sq ? 42 : 62) + k * step;
    write(ctx, fit(ctx, t.name, sq ? 530 : 452, sq ? 21 : 25, 500), m + 2, ry, { size: sq ? 21 : 25, weight: 500, alpha: g });
    const w = Math.max(2, (Math.abs(t.value) / top) * reach * g);
    ctx.globalAlpha = clamp(g * 4);
    ctx.fillStyle = ramp(t.value > 0 ? WARM : COOL, 0.62);
    ctx.beginPath();
    ctx.roundRect(t.value > 0 ? axis + 1 : axis - 1 - w, ry - (sq ? 16 : 21), w, sq ? 19 : 24, 3);
    ctx.fill();
    ctx.globalAlpha = 1;
    write(ctx, signed(t.value), sq ? 1016 : 896, ry, { size: sq ? 19 : 22, colour: SOFT, align: "right", alpha: g, figures: true });
  });

  // Variant scores along the genome, each in proportion to the largest one.
  // The zero line stands where the scores leave room: a factor whose large
  // scores are all positive has it low in the plot.
  const px0 = sq ? 64 : 970;
  const px1 = sq ? 1016 : 1830;
  const py0 = sq ? y + 84 : 250;
  const py1 = sq ? 742 : 860;
  let above = 0;
  let below = 0;
  for (const s of f.scores) { if (s > above) above = s; else if (-s > below) below = -s; }
  above = Math.max(above / 1000, 0.18);
  below = Math.max(below / 1000, 0.18);
  const edge = sq ? 22 : 32;
  const amp = (py1 - py0 - 2 * edge) / (above + below);
  const mid = py0 + edge + above * amp;
  const tall = (score) => score * amp;
  const frame = smooth(span(u, 0.8, 1.4));
  write(ctx, "VARIANT SCORES ACROSS THE GENOME", px0 + (sq ? 2 : 0), py0 - (sq ? 22 : 34), { size: sq ? 18 : 21, weight: 700, colour: SOFT, track: 3, alpha: frame });
  const unit = panel.genome.unit;
  const X = (gx) => px0 + (gx / unit) * (px1 - px0);
  panel.genome.chromosomes.forEach((c, k) => {
    const from = X(c.start);
    const to = k + 1 < panel.genome.chromosomes.length ? X(panel.genome.chromosomes[k + 1].start) : px1;
    if (k % 2 === 0) { ctx.globalAlpha = 0.05 * frame; ctx.fillStyle = "#ffffff"; ctx.fillRect(from, py0, to - from, py1 - py0); }
    ctx.globalAlpha = 1;
    if (k < 12 || k % 2 === 1) write(ctx, c.chr, (from + to) / 2, py1 + (sq ? 26 : 32), { size: sq ? 15 : 19, colour: SOFT, align: "center", alpha: frame });
  });
  ctx.globalAlpha = 0.3 * frame;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(px0, mid - 0.5, px1 - px0, 1);
  ctx.globalAlpha = 1;

  const sweep = px0 + (px1 - px0) * smooth(span(u, 1.5, 4.6)) + 1;
  const reading = smooth(span(u, 1.45, 1.7));
  for (const sign of reading > 0 ? [1, -1] : []) {
    ctx.beginPath();
    for (let i = 0; i < f.scores.length; i += 1) {
      const s = f.scores[i];
      if (s * sign <= 0) continue;
      const x = X(panel.genome.x[i]);
      if (x > sweep) continue;
      ctx.moveTo(x, mid);
      ctx.lineTo(x, mid - tall(s / 1000));
    }
    ctx.strokeStyle = ramp(sign > 0 ? WARM : COOL, 0.6);
    ctx.globalAlpha = 0.8;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  if (sweep < px1 && reading > 0) {                    // the reading line, with a short glow behind it
    const back = Math.max(px0, sweep - 170);
    const trail = ctx.createLinearGradient(back, 0, sweep, 0);
    trail.addColorStop(0, "rgba(255,243,214,0)");
    trail.addColorStop(1, "rgba(255,243,214,0.13)");
    ctx.globalAlpha = reading;
    ctx.fillStyle = trail;
    ctx.fillRect(back, py0, sweep - back, py1 - py0);
    ctx.globalAlpha = 0.7 * reading;
    ctx.fillStyle = "#fff3d6";
    ctx.fillRect(sweep, py0, 2, py1 - py0);
    ctx.globalAlpha = 1;
  }
  // The leading loci, named beside their tips: to the left in the right half
  // of the plot, to the right in the left half.
  const type = sq ? 22 : 27;
  const down = sq ? 28 : 34;
  const boxes = [];
  const free = (cx, ly, w) => cx - w / 2 >= px0 && cx + w / 2 <= px1
    && !boxes.some((b) => Math.abs(b.x - cx) < (b.w + w) / 2 + 10 && Math.abs(b.y - ly) < down - 2);
  const placed = f.loci.map((locus) => {
    const x = X(locus.x);
    const tip = mid - tall(locus.score);
    const w = widthOf(ctx, locus.gene, type, 700);
    const sides = x > (px0 + px1) / 2 ? [-1, 1] : [1, -1];
    let spot = null;
    for (let shift = 0; shift <= 5 && !spot; shift += 1) {
      for (const side of sides) {
        const cx = x + side * (16 + w / 2);
        const ly = tip + 9 + Math.sign(locus.score) * shift * down;      // each step is towards the zero line
        if (free(cx, ly, w)) { spot = { cx, ly }; break; }
      }
    }
    spot = spot || { cx: x + sides[0] * (16 + w / 2), ly: tip + 9 };
    boxes.push({ x: spot.cx, y: spot.ly, w });
    return { locus, x, tip, ...spot };
  });
  for (const { locus, x, tip, cx, ly } of placed) {
    const a = out(span(sweep, x, x + 90)) * smooth(span(u, 1.5, 1.8));
    if (a <= 0) continue;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.shadowColor = locus.score > 0 ? "#ffb347" : "#7cc4ff";
    ctx.shadowBlur = 18;
    ctx.fillStyle = ramp(locus.score > 0 ? WARM : COOL, 0.9);
    ctx.beginPath();
    ctx.arc(x, tip, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    write(ctx, locus.gene, cx, ly, { size: type, weight: 700, align: "center", alpha: a });
  }
  const note = smooth(span(u, 4.4, 5.0));
  const lines2 = [`Each line is one of the ${count(panel.variants)} variants of the panel.`, "Named: the nearest gene of the leading loci."];
  if (sq) write(ctx, lines2.join(" "), m + 2, 1050, { size: 16, colour: SOFT, alpha: note });
  else lines2.forEach((line, k) => write(ctx, line, px0, py1 + 76 + k * 28, { size: 20, colour: SOFT, alpha: note }));
}

function graph(ctx, u, scene, data, v) {
  const panel = data.gwas;
  const sq = v.id === "square";
  const m = sq ? 64 : 120;
  const a = out(span(u, 0.2, 1.0));
  write(ctx, "Guided by a graph", m, (sq ? 220 : 214) + (1 - a) * 24, { size: sq ? 72 : 92, weight: 700, alpha: a, track: -2 });
  paragraph(ctx, `${count(panel.graph.edges)} edges connect variants with similar functional annotation.`, m + 2, sq ? 274 : 282, v.width - 2 * m, sq ? 36 : 44,
    { size: sq ? 26 : 34, colour: SOFT, alpha: smooth(span(u, 0.8, 1.5)) });

  const x0 = sq ? 70 : 140;
  const x1 = v.width - x0;
  const base = sq ? 880 : 900;
  const unit = panel.genome.unit;
  const X = (gx) => x0 + (gx / unit) * (x1 - x0);
  const shown = panel.arcs.length * smooth(span(u, 1.0, 5.2));
  ctx.lineWidth = 1.2;
  for (let k = 0; k < shown; k += 1) {
    const [i, j, w] = panel.arcs[k];
    const xa = X(panel.genome.x[i]); const xb = X(panel.genome.x[j]);
    const r = Math.abs(xb - xa) / 2;
    const fresh = 1 - clamp((shown - k) / 60);          // the arcs just drawn are brighter
    const close = clamp((w - 0.5) / 0.5);               // the weight of the edge
    ctx.globalAlpha = clamp(0.08 + 0.24 * close + 0.55 * fresh);
    ctx.strokeStyle = fresh > 0.05 ? "#ffe2a8" : ramp(WARM, 0.45 + 0.4 * close);
    ctx.beginPath();
    ctx.ellipse((xa + xb) / 2, base, Math.max(r, 1), sq ? Math.min(r * 1.04, 500) : Math.min(r * 0.78, 520), 0, Math.PI, 0);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  panel.genome.chromosomes.forEach((c, k) => {
    const from = X(c.start);
    const to = k + 1 < panel.genome.chromosomes.length ? X(panel.genome.chromosomes[k + 1].start) : x1;
    ctx.fillStyle = k % 2 === 0 ? "rgba(255,255,255,0.55)" : "rgba(255,255,255,0.25)";
    ctx.fillRect(from + 1, base + 6, to - from - 2, 5);
    if (k < 12 || k % 2 === 1) write(ctx, c.chr, (from + to) / 2, base + (sq ? 36 : 42), { size: sq ? 16 : 20, colour: SOFT, align: "center" });
  });
  paragraph(ctx, `Drawn: every twelfth variant with its two closest neighbours. ${panel.graph.features} annotations, ${panel.graph.k} nearest neighbours per variant.`,
    x0, base + (sq ? 80 : 92), x1 - x0, 26, { size: sq ? 18 : 21, colour: SOFT, alpha: smooth(span(u, 3.0, 3.8)) });
}

function eqtl(ctx, u, scene, data, v) {
  const panel = data.eqtl;
  const tints = colours(panel);
  const sq = v.id === "square";
  const m = sq ? 64 : 120;
  write(ctx, "SINGLE-CELL eQTL", m + 2, sq ? 168 : 176, { size: sq ? 20 : 24, weight: 700, colour: MINT, track: 4, alpha: smooth(span(u, 0.1, 0.6)) });
  ["The same method", "reads another table"].forEach((line, k) => {
    const a = out(span(u, 0.25 + k * 0.12, 1.0 + k * 0.12));
    write(ctx, line, m, (sq ? 244 : 270) + k * (sq ? 68 : 86) + (1 - a) * 22, { size: sq ? 60 : 76, weight: 700, alpha: a, track: -1.5 });
  });
  const meta = smooth(span(u, 1.0, 1.7));
  const cellTypes = `${count(panel.traits)} blood cell types`;
  const genes = `${count(panel.variants)} genes, each with its leading eQTL`;
  if (sq) {
    write(ctx, cellTypes, m + 2, 376, { size: 30, weight: 600, alpha: meta });
    write(ctx, `${count(panel.factors)} factors`, m + 2 + widthOf(ctx, cellTypes, 30, 600) + 24, 376, { size: 30, weight: 600, colour: MINT, alpha: meta });
    write(ctx, panel.name, m + 2, 416, { size: 19, colour: SOFT, alpha: meta });
    write(ctx, genes, m + 2, 444, { size: 19, colour: SOFT, alpha: meta });
  } else {
    write(ctx, cellTypes, m + 2, 470, { size: 40, weight: 600, alpha: meta });
    write(ctx, `${count(panel.factors)} factors`, m + 2, 526, { size: 40, weight: 600, colour: MINT, alpha: meta });
    write(ctx, panel.name, m + 2, 590, { size: 24, colour: SOFT, alpha: meta });
    write(ctx, genes, m + 2, 628, { size: 24, colour: SOFT, alpha: meta });
  }

  // Here the cell types are the rows, so that their names can be read.
  const box = sq ? { x: 64, y: 486, w: 720, h: 504 } : { x: 1000, y: 250, w: 700, h: 660 };
  const cw = box.w / panel.factors;
  const ch = box.h / panel.traits;
  const gap = sq ? 1.2 : 1.5;
  for (let i = 0; i < panel.traits; i += 1) {
    for (let j = 0; j < panel.factors; j += 1) {
      const c = tints[i][j];
      const cell = smooth(span(u, 1.2 + j * 0.07 + i * 0.01, 1.8 + j * 0.07 + i * 0.01));
      ctx.globalAlpha = c ? cell : 0.05 * cell;
      ctx.fillStyle = c || "#ffffff";
      ctx.fillRect(box.x + j * cw + gap, box.y + i * ch + gap, cw - 2 * gap, ch - 2 * gap);
    }
    ctx.globalAlpha = 1;
    write(ctx, panel.trait_names[i], box.x + box.w + (sq ? 12 : 14), box.y + (i + 0.5) * ch + (sq ? 5 : 7),
      { size: sq ? 15 : 19, colour: INK, alpha: 0.9 * out(span(u, 1.0 + i * 0.05, 1.6 + i * 0.05)) });
  }
  write(ctx, `${count(panel.factors)} factors`, box.x + box.w / 2, box.y + box.h + (sq ? 32 : 40),
    { size: sq ? 18 : 22, colour: SOFT, align: "center", alpha: smooth(span(u, 3.4, 4.0)) });
}

function place(ctx, u, scene, data, v) {
  const panel = data.gwas;
  const sq = v.id === "square";
  const m = sq ? 64 : 120;
  const a = out(span(u, 0.2, 1.0));
  write(ctx, "Place your own trait", m, (sq ? 220 : 214) + (1 - a) * 24, { size: sq ? 72 : 92, weight: 700, alpha: a, track: -2 });
  paragraph(ctx, "on the factors of an atlas fit. In your browser: your file is not sent anywhere.", m + 2, sq ? 274 : 282, v.width - 2 * m, sq ? 36 : 44,
    { size: sq ? 26 : 34, colour: SOFT, alpha: smooth(span(u, 0.8, 1.5)) });

  const x0 = sq ? 70 : 150;
  const x1 = v.width - x0;
  const top = sq ? 420 : 390;
  const bottom = sq ? 850 : 880;
  const n = panel.factors;
  const bw = (x1 - x0) / n;
  const inset = sq ? 3 : 6;
  const values = panel.placed.loadings;
  const up = Math.max(0, ...values);
  const down = Math.max(0, ...values.map((x) => -x));
  const scale = (bottom - top) / (up + down || 1);
  const mid = top + up * scale;
  const largest = Math.max(up, down) || 1;
  ctx.globalAlpha = 0.3;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(x0, mid - 0.5, x1 - x0, 1);
  ctx.globalAlpha = 1;
  let leader = 0;
  values.forEach((x, j) => { if (Math.abs(x) > Math.abs(values[leader])) leader = j; });
  values.forEach((value, j) => {
    const g = out(span(u, 1.3 + j * 0.035, 2.3 + j * 0.035));
    const x = x0 + j * bw;
    ctx.globalAlpha = 0.16;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(x + bw / 2 - 1, mid - 4, 2, 8);
    ctx.globalAlpha = 1;
    if (value !== 0) {
      const h = Math.max(2, Math.abs(value) * scale * g);
      ctx.fillStyle = ramp(value > 0 ? WARM : COOL, 0.45 + 0.4 * Math.abs(value) / largest);
      ctx.beginPath();
      ctx.roundRect(x + inset, value > 0 ? mid - h : mid, bw - 2 * inset, h, 3);
      ctx.fill();
    }
    // Every fourth factor is numbered, and the leading one. In the square
    // frame the bars are narrow: a number next to the leading one is left out.
    const numbered = j === leader || (j % 4 === 0 && (!sq || Math.abs(j - leader) > 1));
    if (numbered) write(ctx, panel.factor_ids[j], x + bw / 2, bottom + (sq ? 38 : 46), { size: sq ? 14 : 18, colour: j === leader ? INK : SOFT, align: "center" });
  });
  const b = smooth(span(u, 3.0, 3.7));
  const value = values[leader];
  const beside = leader < n / 2;
  const lx = x0 + (leader + (beside ? 1 : 0)) * bw + (beside ? 1 : -1) * (sq ? 14 : 22);
  const ly = mid - (value * scale) / 2;
  const room = Math.min(beside ? x1 - lx : lx - x0, sq ? 520 : 760);
  write(ctx, `${panel.factor_ids[leader]}  ${signed(value)}`, lx, ly,
    { size: sq ? 24 : 30, weight: 700, colour: value > 0 ? "#ffc247" : "#8fd3ff", align: beside ? "left" : "right", alpha: b });
  write(ctx, fit(ctx, panel.factor_labels[leader], room, sq ? 20 : 25, 400), lx, ly + (sq ? 32 : 40), { size: sq ? 20 : 25, colour: SOFT, align: beside ? "left" : "right", alpha: b });
  paragraph(ctx, `Shown: the loadings of ${panel.placed.name.toLowerCase()}, one of the panel's own traits, on the ${count(n)} factors of ${panel.name}.`,
    x0, sq ? 958 : 1000, x1 - x0, 26, { size: sq ? 18 : 21, colour: SOFT, alpha: smooth(span(u, 2.4, 3.0)) });
}

function end(ctx, u, scene, data, v) {
  const { width: W, height: H } = v;
  const sq = v.id === "square";
  // The table of the opening returns behind the last words, dim, and draws back.
  const back = smooth(span(u, 0, 1.6));
  table(ctx, data.gwas, backBox(v, 1 - u / scene.seconds), 1, (i, j, filled) => (filled ? 0.5 * back * twinkle(u + 11, i, j) : 0));
  const shade = ctx.createRadialGradient(W / 2, H / 2 - 20, 0, W / 2, H / 2 - 20, sq ? 640 : 900);
  shade.addColorStop(0, "rgba(5,7,12,0.94)");
  shade.addColorStop(0.5, "rgba(5,7,12,0.82)");
  shade.addColorStop(1, "rgba(5,7,12,0.3)");
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, W, H);

  const a = out(span(u, 0.2, 1.1));
  const half = sq ? 285 : 330;
  write(ctx, "FLARE", W / 2, 470 + (1 - a) * 30,
    { size: sq ? 180 : 210, weight: 800, colour: flareFill(ctx, W / 2 - half, W / 2 + half), align: "center", alpha: a, track: -5 });
  const items = ["Browse the atlas", "Project a trait", "Run your own panel"];
  const type = sq ? 24 : 34;
  const tall = sq ? 54 : 68;
  const between = sq ? 18 : 28;
  const y = sq ? 566 : 584;
  const widths = items.map((s) => widthOf(ctx, s, type, 600) + (sq ? 52 : 72));
  const total = widths.reduce((p, q) => p + q, 0) + between * (items.length - 1);
  let x = W / 2 - total / 2;
  items.forEach((s, k) => {
    const g = out(span(u, 1.0 + k * 0.18, 1.8 + k * 0.18));
    ctx.globalAlpha = g;
    ctx.strokeStyle = "rgba(255,255,255,0.35)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(x, y, widths[k], tall, tall / 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
    write(ctx, s, x + widths[k] / 2, y + tall / 2 + type * 0.35, { size: type, weight: 600, align: "center", alpha: g });
    x += widths[k] + between;
  });
  // The address of the site, for whoever sees the film somewhere else.
  const address = data.site && data.site.address;
  if (address) {
    write(ctx, address, W / 2, sq ? 670 : 722,
      { size: sq ? 27 : 34, weight: 600, align: "center", alpha: out(span(u, 1.3, 2.0)) });
  }
  write(ctx, `${data.gwas.name} · ${data.eqtl.name} · FLARE ${data.gwas.flare_version}`, W / 2, address ? (sq ? 716 : 784) : (sq ? 706 : 770),
    { size: sq ? 18 : 24, colour: SOFT, align: "center", alpha: smooth(span(u, 1.8, 2.6)) });
}

const DRAW = { title, factors, factor, graph, eqtl, place, end };

// ---- the film ---------------------------------------------------------------------

// A scene marked as joined takes over the picture of the scene before it; the
// film does not go dark between the two.
export function scenes(data) {
  const list = [
    { id: "title", kind: "title", label: "FLARE", seconds: TITLE_SECONDS },
    { id: "factors", kind: "factors", label: "Factors", seconds: 8, joined: true },
    ...data.gwas.featured.map((f, i) => ({ id: `factor-${f.factor}`, kind: "factor", label: f.title, seconds: 7.5, featured: i })),
    { id: "graph", kind: "graph", label: "The graph", seconds: 7 },
    { id: "eqtl", kind: "eqtl", label: "Cell types", seconds: 7.5 },
    { id: "place", kind: "place", label: "Your trait", seconds: 6.5 },
    { id: "end", kind: "end", label: "Start", seconds: 5.5 },
  ];
  let t = 0;
  return list.map((s) => { const start = t; t += s.seconds; return { ...s, start, end: t }; });
}

export const filmSeconds = (data) => scenes(data).at(-1).end;

export function sceneAt(t, data) {
  const list = scenes(data);
  const total = list.at(-1).end;
  const time = ((t % total) + total) % total;
  const scene = list.find((s) => time < s.end) || list.at(-1);
  return { scene, u: time - scene.start, time, total };
}

// The scenes between the table of factors and the last one follow each other
// like pages: one leaves to the left, the next comes in from the right.
const turns = (scene) => ["factor", "graph", "eqtl", "place"].includes(scene.kind);
const mintOf = (scene) => (scene.kind === "eqtl" ? 1 : 0);

// Draws second t. The canvas is taken to be as large as the format in its own
// units; the caller scales the context when the canvas has another size.
export function drawFilm(ctx, t, data, format = "wide") {
  const v = FORMATS[format] || FORMATS.wide;
  const list = scenes(data);
  const { scene, u } = sceneAt(t, data);
  const k = list.findIndex((s) => s.id === scene.id);
  const before = list[(k + list.length - 1) % list.length];
  const after = list[(k + 1) % list.length];
  const left = scene.seconds - u;

  // The glow of the ground changes colour over the cut, not at it.
  let mint = mintOf(scene);
  if (u < 0.45) mint = lerp((mintOf(before) + mint) / 2, mint, u / 0.45);
  else if (left < 0.45) mint = lerp((mintOf(after) + mint) / 2, mint, left / 0.45);
  ground(ctx, v, mint);

  const arriving = scene.joined ? 1 : smooth(u / 0.4);
  const leaving = after.joined ? 1 : smooth(left / 0.4);
  const visible = Math.min(arriving, leaving);
  let shift = 0;
  if (turns(scene) && !scene.joined) shift += (1 - out(u / 0.9)) * 80;
  if ((turns(scene) || scene.kind === "factors") && !after.joined) shift -= (1 - leaving) * 80;
  ctx.save();
  if (shift !== 0) ctx.translate(shift, 0);
  DRAW[scene.kind](ctx, u, scene, data, v);
  ctx.restore();
  if (visible < 1) {                                   // the scene comes out of the ground and goes back into it
    ctx.save();
    ctx.globalAlpha = 1 - visible;
    ground(ctx, v, mint);
    ctx.restore();
  }
  if (scene.kind !== "title" && scene.kind !== "end") {
    // The name of the method stays where it is from scene to scene.
    const sq = v.id === "square";
    const brand = scene.kind === "factors" ? smooth(span(u, 0.6, 1.3)) : after.kind === "end" ? leaving : 1;
    write(ctx, "FLARE", sq ? 56 : 72, sq ? 78 : 84, { size: sq ? 28 : 34, weight: 800, track: -0.5, alpha: 0.95 * brand });
    write(ctx, scene.kind === "eqtl" ? data.eqtl.name : data.gwas.name, v.width - (sq ? 56 : 72), sq ? 78 : 84,
      { size: sq ? 18 : 24, colour: SOFT, align: "right", alpha: Math.min(visible, brand) });
  }
  return scene;
}

// The backdrop behind the page title: the table of loadings, large and dim,
// with each cell brightening and fading on its own slow clock.
export function drawAmbient(ctx, w, h, t, data) {
  const panel = data.gwas;
  const table = colours(panel);
  ctx.clearRect(0, 0, w, h);
  const columns = w < 700 ? 60 : panel.traits;
  const cw = w / columns;
  const ch = h / panel.factors;
  for (let i = 0; i < columns; i += 1) {
    for (let j = 0; j < panel.factors; j += 1) {
      const c = table[i][j];
      if (!c) continue;
      const g = grain(i, j);
      ctx.globalAlpha = 0.2 + 0.6 * (0.5 + 0.5 * Math.sin(t * (0.35 + g * 0.5) + g * 6.283));
      ctx.fillStyle = c;
      ctx.fillRect(i * cw + 1, j * ch + 1, cw - 2, ch - 2);
    }
  }
  ctx.globalAlpha = 1;
}

// ---- small pictures for the cards of the home page ---------------------------------

// The table of loadings, traits across and factors down, filling the given box.
export function drawLoadings(ctx, panel, x0, y0, w, h) {
  const table = colours(panel);
  const cw = w / panel.traits;
  const ch = h / panel.factors;
  for (let i = 0; i < panel.traits; i += 1) {
    for (let j = 0; j < panel.factors; j += 1) {
      const c = table[i][j];
      ctx.globalAlpha = c ? 1 : 0.05;
      ctx.fillStyle = c || "#ffffff";
      ctx.fillRect(x0 + i * cw + 0.4, y0 + j * ch + 0.4, Math.max(cw - 0.8, 0.6), Math.max(ch - 0.8, 0.6));
    }
  }
  ctx.globalAlpha = 1;
}

// The small picture of a factor in the gallery: its scores along the genome
// as thin columns, up for the largest positive score of a stretch and down
// for the largest negative one, the stronger the brighter. The zero line
// stands where the two sides leave room. `progress` (0 to 1) draws the
// picture up to that share of the genome, for the moment a card comes into
// view.
export function drawTrack(ctx, factor, x0, y0, w, h, progress = 1) {
  const n = factor.up.length;
  const above = Math.max(1, ...factor.up);
  const below = Math.max(1, ...factor.down);
  const zero = y0 + h * clamp(above / (above + below), 0.2, 0.8);
  const unit = Math.min((zero - y0) / above, (y0 + h - zero) / below);
  const step = w / n;
  const bar = Math.max(1, step * 0.6);
  ctx.globalAlpha = 0.16;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(x0, zero - 0.5, w, 1);
  const upto = Math.round(n * clamp(progress));
  for (let i = 0; i < upto; i += 1) {
    const x = x0 + i * step + (step - bar) / 2;
    const up = factor.up[i];
    const down = factor.down[i];
    if (up) {
      ctx.globalAlpha = 0.4 + 0.6 * (up / above);
      ctx.fillStyle = ramp(WARM, 0.45 + 0.4 * (up / above));
      ctx.fillRect(x, zero - up * unit, bar, up * unit);
    }
    if (down) {
      ctx.globalAlpha = 0.4 + 0.6 * (down / below);
      ctx.fillStyle = ramp(COOL, 0.45 + 0.4 * (down / below));
      ctx.fillRect(x, zero, bar, down * unit);
    }
  }
  ctx.globalAlpha = 1;
}

// One trait on the factors: a bar per factor around a zero line.
export function drawPlaced(ctx, panel, x0, y0, w, h) {
  const values = panel.placed.loadings;
  const top = Math.max(...values.map(Math.abs));
  const bw = w / values.length;
  // One scale for both signs; the zero line sits where the values leave room.
  const up = Math.max(0, ...values);
  const down = Math.max(0, ...values.map((v) => -v));
  const scale = (h * 0.9) / (up + down || 1);
  const mid = y0 + h * 0.05 + up * scale;
  ctx.globalAlpha = 0.3;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(x0, mid - 0.5, w, 1);
  values.forEach((v, j) => {
    ctx.globalAlpha = 0.18;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(x0 + (j + 0.5) * bw - 0.5, mid - 3, 1, 6);
    if (v === 0) return;
    const size = Math.abs(v) * scale;
    ctx.globalAlpha = 1;
    ctx.fillStyle = ramp(v > 0 ? WARM : COOL, 0.45 + 0.4 * Math.abs(v) / top);
    ctx.fillRect(x0 + j * bw + bw * 0.18, v > 0 ? mid - size : mid, bw * 0.64, size);
  });
  ctx.globalAlpha = 1;
}
