// "Preview controls": every DEFAULT_CONFIG key as app-styled segmented controls, hand pickers and switches.
// A column beside the frame at >= 960px, a bottom sheet (opened from the HUD) below that. See SPEC §4.2.
import { CARDS, HANDS, TIER_COLORS } from "./assets.js";
import { icon } from "./ui-icons.js";

/** Tiny DOM helper shared by the UI modules. */
export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  if (props)
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === "class") el.className = v;
      else if (k === "text") el.textContent = v;
      else if (k === "html") el.innerHTML = v;
      else if (k === "vars") for (const [n, val] of Object.entries(v)) el.style.setProperty(n, val);
      else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? "" : String(v));
    }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
  return el;
}

export const SEGMENTS = {
  youAre: { label: "You are", options: [["defender", "Defender"], ["slapper", "Slapper"]] },
  guard: { label: "Guard", options: [["two", "Two hands"], ["one", "One hand"]] },
  slapFrom: { label: "Slap from", options: [["side", "Side"], ["above", "Above"]] },
  camera: { label: "Camera", options: [["table", "Table"], ["close", "Close"]] },
  bot: { label: "Bot", options: [["chill", "Chill"], ["sharp", "Sharp"], ["oga", "Oga"]] },
  stakes: { label: "Coins", options: [[true, "Stakes"], [false, "Practice"]] },
};

/** Segmented control for one config key. Returns { el, sync(config) }. */
export function segmented(key, bus, { compact = false } = {}) {
  const seg = SEGMENTS[key];
  const id = `ui-seg-${key}-${Math.random().toString(36).slice(2, 7)}`;
  const buttons = seg.options.map(([value, label]) =>
    h("button", { type: "button", class: "ui-seg-btn", "aria-pressed": "false", onclick: () => bus.emit("ui:config", { [key]: value }) }, label),
  );
  const el = h(
    "div",
    { class: `ui-field${compact ? " compact" : ""}` },
    h("span", { class: "ui-field-label", id }, seg.label),
    h("div", { class: "ui-seg", role: "group", "aria-labelledby": id }, buttons),
  );
  return {
    el,
    sync(config) {
      seg.options.forEach(([value], i) => buttons[i].setAttribute("aria-pressed", String(config[key] === value)));
    },
  };
}

function handPicker(key, label, bus) {
  const id = `ui-hp-${key}`;
  const items = Object.entries(HANDS).map(([hand, s]) =>
    h(
      "button",
      { type: "button", class: "ui-hand", "aria-pressed": "false", "aria-label": `${s.name}, ${s.tier}, power ${s.power.toFixed(2)}, guard ${s.guard.toFixed(2)}`, vars: { "--tier": TIER_COLORS[s.tier] }, onclick: () => bus.emit("ui:config", { [key]: hand }), "data-hand": hand },
      h("img", { src: CARDS[hand], alt: "", width: 70, height: 98, loading: "lazy", draggable: "false" }),
      h("span", { class: "nm" }, s.name),
      h("span", { class: "tier" }, s.tier),
      h("span", { class: "pg" }, `P${s.power.toFixed(2)} · G${s.guard.toFixed(2)}`),
    ),
  );
  // A scroller in the bottom sheet (about 4.5 cards show, so the cut-off card signals more), a 4×2 grid in the column.
  const row = h("div", { class: "ui-hands", role: "group", "aria-labelledby": id }, items);
  // Desktop mouse wheels scroll vertically: map that to the row while it can still move that way.
  row.addEventListener(
    "wheel",
    (e) => {
      if (row.scrollWidth <= row.clientWidth + 1 || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
      const max = row.scrollWidth - row.clientWidth;
      if ((e.deltaY < 0 && row.scrollLeft <= 0) || (e.deltaY > 0 && row.scrollLeft >= max - 1)) return;
      e.preventDefault();
      row.scrollLeft += e.deltaY;
    },
    { passive: false },
  );
  const el = h("div", { class: "ui-field" }, h("span", { class: "ui-field-label", id }, label), row);
  let shown = null;
  /** Scroll the row (only the row, never its ancestors) so the selected card sits in the middle. */
  const reveal = () => {
    const b = items.find((x) => x.getAttribute("aria-pressed") === "true");
    if (!b || row.scrollWidth <= row.clientWidth + 1) return;
    row.scrollLeft = b.offsetLeft - (row.clientWidth - b.offsetWidth) / 2;
  };
  return {
    el,
    reveal,
    sync(config) {
      for (const b of items) b.setAttribute("aria-pressed", String(b.dataset.hand === config[key]));
      if (config[key] !== shown) {
        shown = config[key];
        reveal();
      }
    },
  };
}

function toggle(key, label, iconName, bus) {
  const knob = h("span", { class: "ui-knob", "aria-hidden": "true" });
  const btn = h("button", { type: "button", class: "ui-switch", role: "switch", "aria-checked": "false" }, h("span", { class: "ui-switch-label", html: icon(iconName, 20) }), knob);
  btn.querySelector(".ui-switch-label").append(label);
  let value = false;
  btn.addEventListener("click", () => bus.emit("ui:config", { [key]: !value }));
  return {
    el: btn,
    sync(config) {
      value = !!config[key];
      btn.setAttribute("aria-checked", String(value));
    },
  };
}

/** Builds the controls panel. Returns { el, closeBtn, sync(config), reveal(), setBalance(n) }. */
export function buildControls(bus, { onClose }) {
  const segs = ["youAre", "guard", "slapFrom", "camera", "bot", "stakes"].map((k) => segmented(k, bus));
  const hands = [handPicker("yourHand", "Your hand", bus), handPicker("oppHand", "Their hand", bus)];
  const toggles = [toggle("sound", "Sound effects", "sound", bus), toggle("music", "Music", "music", bus), toggle("reducedMotion", "Reduce motion", "sparkle", bus)];
  const balance = h("b", { class: "digits" }, "1,250");
  const closeBtn = h("button", { type: "button", class: "icon-btn ui-controls-close", "aria-label": "Close preview controls", html: icon("x", 16), onclick: onClose });
  const el = h(
    "aside",
    { class: "ui-controls wood-panel", "aria-label": "Preview controls", id: "ui-controls" },
    h(
      "div",
      { class: "ui-controls-head" },
      h("div", null, h("div", { class: "eyebrow" }, "After Round 1 · Preview"), h("h2", { class: "title-3d ui-controls-title", id: "ui-controls-title" }, "Preview controls")),
      closeBtn,
    ),
    h("div", { class: "kente-strip" }),
    h(
      "div",
      { class: "ui-controls-body" },
      h(
        "div",
        { class: "ui-ctl-actions" },
        h("button", { type: "button", class: "btn3d yellow sm", html: `${icon("bolt", 20)}<span>Start duel</span>`, onclick: () => (onClose(), bus.emit("ui:start")) }),
        h("button", { type: "button", class: "btn3d blue sm", html: `${icon("eye", 20)}<span>Watch demo</span>`, onclick: () => (onClose(), bus.emit("ui:demo")) }),
      ),
      h("div", { class: "ui-ctl-sec" }, h("div", { class: "ui-ctl-grid" }, segs.map((s) => s.el))),
      h("div", { class: "ui-ctl-sec" }, hands.map((s) => s.el)),
      h("div", { class: "ui-ctl-sec ui-ctl-toggles" }, toggles.map((s) => s.el)),
      h(
        "div",
        { class: "ui-ctl-sec ui-ctl-coins" },
        h("span", { class: "pill" }, h("i", { class: "coin", vars: { "--s": "1.5rem" } }), balance),
        h("button", { type: "button", class: "btn3d dark sm", html: `${icon("refresh", 18)}<span>Reset coins</span>`, onclick: () => bus.emit("ui:resetCoins") }),
      ),
      h("p", { class: "ui-ctl-note" }, "Every control works mid-duel: looks apply live, roles, hands and coins count from the next duel."),
    ),
  );
  return {
    el,
    closeBtn,
    sync(config) {
      for (const s of [...segs, ...hands, ...toggles]) s.sync(config);
    },
    /** Re-centre the selected hand cards (layout may have changed, e.g. the sheet just opened). */
    reveal() {
      hands.forEach((s) => s.reveal());
    },
    setBalance(n) {
      balance.textContent = Math.round(n).toLocaleString("en-US");
    },
  };
}
