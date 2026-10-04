// Resolve FX in DOM: PAH!/pap/WHIFF! bursts, rating stamps and the coin-loss chip.
// All motion is CSS keyframes or element.animate(), which clock.js pauses and steps in capture mode.
import { IMG } from "./assets.js";
import { h } from "./ui-controls.js";

export const RATING_COLORS = { Perfect: "#2ed38f", Great: "#f6c744", Good: "#38bdf8", Weak: "#9aa3c7", Frozen: "#bfefff" };

/** Comic starburst polygon (alternating radii) as a CSS clip-path. */
function starPath(points = 14, inner = 0.62, jitter = 0.08, seed = 3) {
  const pts = [];
  let s = seed;
  const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280 - 0.5) * 2;
  for (let i = 0; i < points * 2; i++) {
    const a = (i / (points * 2)) * Math.PI * 2 - Math.PI / 2;
    const r = (i % 2 === 0 ? 1 : inner) * (1 + rnd() * jitter) * 50;
    pts.push(`${(50 + Math.cos(a) * r).toFixed(1)}% ${(50 + Math.sin(a) * r).toFixed(1)}%`);
  }
  return `polygon(${pts.join(",")})`;
}
const STAR_OUT = starPath(14, 0.66, 0.1, 7);
const STAR_IN = starPath(14, 0.7, 0.08, 11);

/** Positioned FX element centred at (x, y) in frame px; the inner node carries the animation. */
function place(layer, x, y, w, inner, cls = "") {
  const el = h("div", { class: `ui-fx-item ${cls}`, vars: { "--w": `${w}px` } }, inner);
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
  layer.append(el);
  return el;
}

export function pahBurst(layer, x, y, w) {
  return place(layer, x, y, w, h("img", { class: "ui-burst-in", src: IMG.impactPah, alt: "" }), "ui-pah");
}

/** Glancing blow: a smaller CSS starburst in the same colours with "pap!". */
export function papBurst(layer, x, y, w) {
  const inner = h(
    "div",
    { class: "ui-burst-in ui-pap" },
    h("span", { class: "ui-pap-out", style: `clip-path:${STAR_OUT}` }),
    h("span", { class: "ui-pap-in", style: `clip-path:${STAR_IN}` }),
    h("span", { class: "ui-pap-txt" }, "pap!"),
  );
  return place(layer, x, y, w, inner, "ui-pap-wrap");
}

export function whiffBurst(layer, x, y, w) {
  return place(layer, x, y, w, h("img", { class: "ui-whiff-in", src: IMG.dodgeWhiff, alt: "" }), "ui-whiff");
}

/** Rating stamp: the app's rating image, or a CSS stamp in the same style for "Frozen". */
export function ratingStamp(layer, x, y, w, rating) {
  const inner = IMG.rating[rating]
    ? h("img", { class: "anim-stamp", src: IMG.rating[rating], alt: "" })
    : h("div", { class: "anim-stamp ui-css-stamp", vars: { "--c": RATING_COLORS[rating] || "#bfefff" } }, rating.toUpperCase());
  return place(layer, x, y, w, inner, "ui-stamp");
}

/**
 * Coral coin-loss chip ("−24", or "Practice · would be −24") that flies from `from` to its spot.
 * `placeAt(w, h)` returns the spot's centre once the chip's real size is known (the Practice chip is much wider).
 */
export function coinChip(layer, from, placeAt, { amount, practice, reduced, scale = 1 }) {
  // `scale` (--k) sizes the chip with the stamp beside it; the coin's --s follows it.
  const chip = practice
    ? h("div", { class: "ui-coinchip practice", vars: { "--k": scale } }, h("i", { class: "coin", vars: { "--s": "calc(1.9rem * var(--k, 1))" } }), h("span", { class: "ui-coinchip-txt" }, h("small", null, "Practice"), `would be −${amount}`))
    : h("div", { class: "ui-coinchip", vars: { "--k": scale } }, h("i", { class: "coin", vars: { "--s": "calc(2.2rem * var(--k, 1))" } }), h("span", { class: "ui-coinchip-txt" }, `−${amount}`));
  const el = place(layer, 0, 0, 0, chip, "ui-chip");
  const to = placeAt(chip.offsetWidth, chip.offsetHeight);
  el.style.left = `${to.x}px`;
  el.style.top = `${to.y}px`;
  if (!reduced) {
    const dx = from.x - to.x;
    const dy = from.y - to.y;
    chip.animate(
      [
        { transform: `translate(${dx}px, ${dy}px) scale(0.3)`, opacity: 0 },
        { transform: `translate(${dx}px, ${dy + 14}px) scale(1.12)`, opacity: 1, offset: 0.22 },
        { transform: `translate(${dx * 0.35}px, ${dy * 0.35 - 30}px) scale(1.04)`, offset: 0.62 },
        { transform: "translate(0, 6px) scale(0.94)", offset: 0.86 },
        { transform: "translate(0, 0) scale(1)", opacity: 1 },
      ],
      { duration: 640, easing: "cubic-bezier(0.25, 0.8, 0.35, 1)", fill: "both" },
    );
  }
  return el;
}
