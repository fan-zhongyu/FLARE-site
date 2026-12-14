// The home page: the backdrop behind the title, the film and its controls,
// the numbers and the small pictures on the cards. All of it draws
// home/film-data.json; the page loads nothing else and sends nothing.

import { FORMATS, drawAmbient, drawFilm, drawLoadings, drawPlaced, drawTrack, filmSeconds, sceneAt, scenes } from "./film.js";

const get = (object, dotted) => dotted.split(".").reduce((o, k) => (o == null ? o : o[k]), object);
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

// The film and the small pictures are drawn on canvases, and a canvas draws
// with whatever typeface is there at that moment. So the page asks for the
// site's typeface (Inter, see styles.css) before it draws them, and waits no
// longer than `patience` milliseconds: after that it draws with the reader's
// own typeface, and draws everything again when the site's arrives. Says
// whether the typeface is there.
const TYPEFACE = "Inter";
const redraws = new Set();
const typefaceLoaded = () => Boolean(document.fonts) &&
  [...document.fonts].some((face) => face.family.replace(/["']/g, "") === TYPEFACE && face.status === "loaded");
async function typeface(patience) {
  const fonts = document.fonts;
  if (!fonts || typeof fonts.load !== "function") return false;
  const asked = Promise.all([fonts.load(`400 16px "${TYPEFACE}"`), fonts.load(`700 16px "${TYPEFACE}"`)]).catch(() => []);
  await Promise.race([asked, new Promise((resolve) => setTimeout(resolve, patience))]);
  if (typefaceLoaded()) return true;
  asked.then(() => { if (typefaceLoaded()) redraws.forEach((draw) => draw()); });
  return false;
}

// A canvas kept as sharp as the screen allows, redrawn when its box changes size.
function sized(canvas, draw, { widest = 2400 } = {}) {
  redraws.add(draw);
  const fitToBox = () => {
    const box = canvas.getBoundingClientRect();
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.min(widest, Math.round(box.width * ratio)));
    const h = Math.max(1, Math.round(w * (box.height / Math.max(box.width, 1))));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    draw();
  };
  if (typeof ResizeObserver === "function") new ResizeObserver(fitToBox).observe(canvas); else window.addEventListener("resize", fitToBox);
  fitToBox();
}

function seen(element, onChange, threshold = 0.15) {
  if (typeof IntersectionObserver !== "function") { onChange(true); return; }
  new IntersectionObserver((entries) => entries.forEach((e) => onChange(e.isIntersecting)), { threshold }).observe(element);
}

function backdrop(canvas, data, still) {
  const ctx = canvas.getContext("2d");
  let visible = true;
  let started = null;
  const draw = (now = 0) => drawAmbient(ctx, canvas.width, canvas.height, still ? 4 : now / 1000, data);
  sized(canvas, () => draw(performance.now()), { widest: 1920 });
  if (still) return;
  seen(canvas, (v) => { visible = v; }, 0);
  const frame = (now) => {
    if (started === null) started = now;
    if (visible) draw(now - started);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

function player(root, data, { still, at }) {
  const canvas = root.querySelector("canvas");
  const ctx = canvas.getContext("2d");
  const play = root.querySelector(".fxl-play");
  const bar = root.querySelector(".fxl-progress");
  const fill = bar.firstElementChild;
  const time = root.querySelector(".fxl-clock");
  const chips = root.querySelector(".fxl-chips");
  const list = scenes(data);
  const total = filmSeconds(data);
  // Without motion the film rests on the first factor, once it is fully drawn.
  let t = at ?? (still ? list.find((s) => s.kind === "factor").start + 6.5 : 0);
  let playing = !still && at == null;
  let visible = false;
  let last = null;
  let shown = null;

  for (const s of list) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "fxl-chip";
    b.textContent = s.label;
    b.dataset.scene = s.id;
    b.addEventListener("click", () => { t = s.start + (playing ? 0 : Math.min(6.5, s.seconds - 0.6)); paint(); });
    chips.append(b);
  }

  // The style sheet makes the canvas square on a narrow screen; the film then
  // draws its square format, in which the type stays large enough to read.
  function paint() {
    const format = canvas.width / canvas.height < 1.3 ? FORMATS.square : FORMATS.wide;
    ctx.setTransform(canvas.width / format.width, 0, 0, canvas.height / format.height, 0, 0);
    const scene = drawFilm(ctx, t, data, format.id);
    const now = sceneAt(t, data).time;
    fill.style.width = `${(now / total) * 100}%`;
    time.textContent = `${clock(now)} / ${clock(total)}`;
    if (scene.id !== shown) {
      shown = scene.id;
      for (const b of chips.children) b.classList.toggle("fxl-chip-on", b.dataset.scene === shown);
    }
  }
  function setPlaying(on) {
    playing = on;
    last = null;
    play.setAttribute("aria-label", on ? "Pause the film" : "Play the film");
    play.classList.toggle("fxl-paused", !on);
  }
  play.addEventListener("click", () => setPlaying(!playing));
  canvas.addEventListener("click", () => setPlaying(!playing));
  bar.addEventListener("click", (event) => {
    const box = bar.getBoundingClientRect();
    t = Math.min(0.999, Math.max(0, (event.clientX - box.left) / box.width)) * total;
    paint();
  });

  sized(canvas, paint, { widest: FORMATS.wide.width });
  setPlaying(playing);
  seen(root, (v) => { visible = v; last = null; }, 0.2);
  const frame = (now) => {
    if (playing && visible) {
      if (last !== null) t += Math.min(0.1, (now - last) / 1000);
      last = now;
      paint();
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  return { paint, seek: (seconds) => { t = seconds; paint(); }, total };
}

function numbers(root, data, still) {
  for (const el of root.querySelectorAll("[data-count]")) {
    const target = Number(get(data, el.dataset.count));
    if (!Number.isFinite(target)) continue;
    const show = (v) => { el.textContent = Math.round(v).toLocaleString("en-US"); };
    if (still) { show(target); continue; }
    let done = false;
    seen(el, (visible) => {
      if (!visible || done) return;
      done = true;
      const from = performance.now();
      const step = (now) => {
        const p = Math.min(1, (now - from) / 1100);
        show(target * (1 - (1 - p) ** 3));
        if (p < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    }, 0.6);
  }
}

function pictures(root, data) {
  const draw = { loadings: drawLoadings, placed: drawPlaced };
  for (const canvas of root.querySelectorAll("canvas[data-mini]")) {
    const ctx = canvas.getContext("2d");
    sized(canvas, () => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const pad = canvas.width * 0.05;
      draw[canvas.dataset.mini](ctx, data.gwas, pad, pad, canvas.width - 2 * pad, canvas.height - 2 * pad);
    }, { widest: 1200 });
  }
}

// The gallery: one card per factor of a panel that has a name given on
// review. A card holds the factor's scores along the genome as a small
// picture, its number and name and its three leading traits, and opens the
// factor in the atlas. The first cards are shown; a button shows them all.
function gallery(root, panel, still) {
  const list = root.querySelector("[data-gallery]");
  if (!list || !panel || !panel.factors.length) { root.classList.add("fxl-nogallery"); return; }
  const element = (tag, className, text) => {
    const e = document.createElement(tag);
    if (className) e.className = className;
    if (text != null) e.textContent = text;
    return e;
  };
  for (const factor of panel.factors) {
    const card = element("a", "fxl-factor");
    card.href = `atlas/index.html?fit=${encodeURIComponent(panel.id)}&factor=${factor.number}&tab=factor`;
    const picture = element("canvas");
    picture.setAttribute("aria-hidden", "true");
    const largest = Math.max(...factor.top.map((t) => Math.abs(t.value)));
    const traits = element("ul", "fxl-factor-traits");
    for (const t of factor.top) {
      const item = element("li", t.value < 0 ? "fxl-neg" : "fxl-pos");
      const bar = element("i");
      bar.style.width = `${Math.max(6, Math.round((Math.abs(t.value) / largest) * 100))}%`;
      item.append(bar, element("span", "", t.name));
      traits.append(item);
    }
    card.append(picture, element("span", "fxl-factor-no", `Factor ${factor.number}`), element("strong", "", factor.name), traits);
    list.append(card);

    // The picture draws itself from left to right when the card first comes into view.
    const ctx = picture.getContext("2d");
    let progress = still ? 1 : 0;
    const draw = () => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, picture.width, picture.height);
      const pad = picture.height * 0.1;
      drawTrack(ctx, factor, 0, pad, picture.width, picture.height - 2 * pad, progress);
    };
    sized(picture, draw, { widest: 900 });
    if (!still) {
      seen(card, (visible) => {
        if (!visible || progress > 0) return;
        const from = performance.now();
        const step = (now) => {
          progress = Math.min(1, (now - from) / 900);
          draw();
          if (progress < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }, 0.25);
    }
  }
  const more = root.querySelector("[data-gallery-more]");
  if (more) {
    const label = (all) => { more.textContent = all ? "Show fewer" : `Show all ${panel.factors.length} factors`; more.setAttribute("aria-expanded", String(all)); };
    label(false);
    more.addEventListener("click", () => label(list.classList.toggle("fxl-all")));
  }
}

function reveals(root) {
  for (const el of root.querySelectorAll(".fxl-reveal")) seen(el, (visible) => { if (visible) el.classList.add("fxl-in"); }, 0.12);
}

// With ?solo=1 the film alone fills the window, ?film=<seconds> holds it at
// one moment and ?format=square asks for the square format: this is how
// single frames and the video files are taken.
function solo(data, at, format) {
  const canvas = document.createElement("canvas");
  canvas.className = "fxl-solo";
  canvas.width = format.width;
  canvas.height = format.height;
  document.body.append(canvas);
  const ctx = canvas.getContext("2d");
  const draw = (seconds) => { ctx.setTransform(1, 0, 0, 1, 0, 0); drawFilm(ctx, seconds, data, format.id); };
  draw(at ?? 0);
  window.fxlFilm = { draw, seconds: filmSeconds(data), canvas, format: format.id, typeface: typefaceLoaded() ? TYPEFACE : "" };
  document.body.dataset.film = "ready";
}

export async function initHome() {
  const root = document.querySelector(".fxl");
  if (!root) return;
  document.body.classList.add("fxl-page", "fxl-js");
  const query = new URLSearchParams(window.location.search);
  const at = query.has("film") && Number.isFinite(Number(query.get("film"))) ? Number(query.get("film")) : null;
  const still = (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) || query.has("still");
  if (still) document.body.classList.add("fxl-still");
  reveals(root);
  // A single frame or a video must not be taken with another typeface, so the
  // film alone waits longer than the page does.
  const face = typeface(query.has("solo") ? 15000 : 2000);
  let data;
  try {
    const response = await fetch(new URL("../home/film-data.json", import.meta.url));
    if (!response.ok) throw new Error(`film-data.json: ${response.status}`);
    data = await response.json();
  } catch (error) {
    root.classList.add("fxl-nodata");          // the page stays readable without its pictures
    return;
  }
  if (query.has("solo")) { await face; solo(data, at, FORMATS[query.get("format")] || FORMATS.wide); return; }
  backdrop(root.querySelector(".fxl-ambient"), data, still);     // no words in it: it need not wait
  await face;
  player(root.querySelector(".fxl-player"), data, { still, at });
  numbers(root, data, still);
  pictures(root, data);
  gallery(root, data.gallery, still);
  // An address that names a part of the page (#film, #factors) was followed
  // before that part was there to scroll to; go there now.
  const part = window.location.hash.length > 1 ? document.getElementById(decodeURIComponent(window.location.hash.slice(1))) : null;
  if (part && root.contains(part)) part.scrollIntoView();
}

if (typeof document !== "undefined") initHome();
