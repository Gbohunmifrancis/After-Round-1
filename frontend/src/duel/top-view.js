// The slap duel seen from above, like the match table: the defender's two hands pressed together at the bottom, the slapper's
// hand above them, both the owner's photos in each player's skin (tools/armory/flat_hands.py → armory/<skin>/duel-*.webp).
// A gold ring breathes in and out over the defender's hands; it is the same gauge the server scores (gaugePosition), drawn as a
// ring: tap when it sits on the green one. Fed by DuelDirector (components/SlapDuel.tsx) over the bus; sound listens to the same bus.
import { IMG } from "./assets.js";
import { gaugePosition } from "./rules.js";

const POWER_NAMES = { IronPalm: "Iron Palm", DoubleSlap: "Double Slap", CoinLeech: "Coin Leech", SlowNeedle: "Slow Needle", SteadyBreath: "Steady Breath", CarriedAway: "Carried Away" };
const RATING_COLOR = { Perfect: "#2ed38f", Great: "#2ed38f", Good: "#f6c744", Weak: "#f05d4e", Frozen: "#9aa3c7" };
// Where the defender's hands sit in the scene (fractions of its width / height): the rings are centred on them.
const GUARD_AT = { x: 0.5, y: 0.66 };

const sprite = (key, pose) => `/assets/armory/${key || "classic"}/duel-${pose}.webp`;

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v);
  }
  for (const kid of kids) if (kid != null) el.append(kid);
  return el;
}

/** An <img> that falls back to the Classic Palm's sprite when a skin has no duel art (uploaded hands). */
function skinImg(cls) {
  const img = h("img", { class: cls, alt: "", draggable: "false" });
  img.addEventListener("error", () => {
    const pose = img.dataset.pose;
    if (pose && !img.src.includes("/classic/")) img.src = sprite("classic", pose);
  });
  return img;
}

export class TopView {
  constructor(root, { bus, clock, reducedMotion = false }) {
    this.root = root;
    this.bus = bus;
    this.clock = clock;
    this.reduced = reducedMotion;
    this.spec = null;
    this.phase = "waiting";
    this.press = { slapper: null, defender: null };
    this.keys = { slapper: "classic", defender: "classic" };
    this.build();
    this.offs = [
      bus.on("duel:config", (c) => this.onConfig(c)),
      bus.on("duel:phase", (e) => this.onPhase(e)),
      bus.on("duel:press", (e) => this.onPress(e)),
      bus.on("duel:early", () => this.toast("Too early! Wait for the ring.")),
      bus.on("duel:beat", (e) => this.onBeat(e)),
      bus.on("duel:wallet", (w) => this.onWallet(w)),
      bus.on("duel:queue", (q) => this.onQueue(q)),
      clock.onRender((now) => this.draw(now)),
    ];
    this.onKeyDown = (e) => {
      if ((e.key === " " || e.key === "Enter") && !this.btn.disabled && !this.btn.hidden) {
        e.preventDefault();
        this.btn.click();
      }
    };
    window.addEventListener("keydown", this.onKeyDown);
    this.ro = new ResizeObserver(() => this.sizeCanvas());
    this.ro.observe(this.scene);
    this.render();
  }

  // ---------------------------------------------------------------- DOM

  build() {
    this.sub = h("div", { class: "td-sub" });
    this.count = h("div", { class: "td-count" });
    this.wallet = h("div", { class: "td-wallet", hidden: "" });
    this.slap = skinImg("td-slap");
    this.halfL = h("div", { class: "td-half td-half-l" });
    this.halfR = h("div", { class: "td-half td-half-r" });
    this.guard = h("div", { class: "td-guard" }, this.halfL, this.halfR);
    this.guardProbe = skinImg("td-probe");
    this.guardProbe.addEventListener("load", () => {
      if (this.guardProbe.naturalWidth) this.guard.style.aspectRatio = `${this.guardProbe.naturalWidth} / ${this.guardProbe.naturalHeight}`;
      for (const half of [this.halfL, this.halfR]) half.style.backgroundImage = `url("${this.guardProbe.src}")`;
    });
    this.canvas = h("canvas", { class: "td-rings", "aria-hidden": "true" });
    this.swirl = h("div", { class: "td-swirl", hidden: "", "aria-hidden": "true" });
    this.pah = h("img", { class: "td-fx td-pah", src: IMG.impactPah, alt: "", hidden: "" });
    this.whiff = h("img", { class: "td-fx td-whiff", src: IMG.dodgeWhiff, alt: "", hidden: "" });
    this.stamp = h("img", { class: "td-stamp", alt: "", hidden: "" });
    this.coins = h("div", { class: "td-coins", hidden: "" });
    this.tagS = h("div", { class: "td-tag td-tag-s" });
    this.tagD = h("div", { class: "td-tag td-tag-d" });
    this.toastEl = h("div", { class: "td-toast", hidden: "", role: "status" });
    this.scene = h(
      "div",
      { class: "td-scene", onpointerdown: (e) => this.scenePress(e) },
      h("div", { class: "td-wood" }),
      this.guard,
      this.canvas,
      this.swirl,
      this.slap,
      this.pah,
      this.whiff,
      this.stamp,
      this.coins,
      this.tagS,
      this.tagD,
      this.toastEl,
    );
    this.hint = h("p", { class: "td-hint", "aria-live": "polite" });
    this.btn = h("button", { class: "td-btn btn3d", type: "button", onclick: () => this.buttonPress() });
    this.next = h("p", { class: "td-next" });
    this.queue = h("ol", { class: "td-queue" });
    this.frame = h(
      "div",
      { class: "td" },
      h("header", { class: "td-head" }, h("div", { class: "td-title" }, "SLAP TIME!"), this.sub, this.count),
      this.wallet,
      this.scene,
      this.hint,
      this.btn,
      this.next,
      this.queue,
    );
    this.root.append(this.frame);
  }

  sizeCanvas() {
    const r = this.scene.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(r.width * dpr);
    this.canvas.height = Math.round(r.height * dpr);
    this.cw = r.width;
    this.ch = r.height;
    this.dpr = dpr;
  }

  // ---------------------------------------------------------------- events

  onConfig(c) {
    if (c.reducedMotion != null) this.reduced = c.reducedMotion;
    if (c.hands) {
      this.keys = { slapper: c.hands.slapper?.key || "classic", defender: c.hands.defender?.key || "classic" };
      this.setSprites(false);
    }
  }

  setSprites(swinging) {
    this.slap.dataset.pose = swinging ? "swing" : "slap";
    this.slap.src = sprite(this.keys.slapper, this.slap.dataset.pose);
    this.guardProbe.dataset.pose = "guard";
    const g = sprite(this.keys.defender, "guard");
    if (!this.guardProbe.src.endsWith(g)) this.guardProbe.src = g;
  }

  onPhase(e) {
    this.phase = e.phase;
    if (e.spec) this.spec = e.spec;
    if (e.phase === "intro" || e.phase === "waiting") {
      this.press = { slapper: null, defender: null };
      this.result = null;
      this.money = null;
      this.clearFx();
    }
    if (e.result) this.result = e.result;
    if (e.money) this.money = e.money;
    if (e.note) this.waitNote = e.note;
    this.render();
  }

  onPress(e) {
    if (!e || !(e.role in this.press)) return;
    this.press[e.role] = { at: e.at, rating: e.score?.rating, position: e.score?.position };
    this.render();
  }

  onWallet(w) {
    this.wallet.hidden = false;
    const d = w.delta ? ` (${w.delta > 0 ? "+" : "−"}${Math.abs(w.delta)})` : "";
    this.wallet.textContent = `🪙 ${w.balance}${d}`;
    this.wallet.classList.toggle("up", w.delta > 0);
    this.wallet.classList.toggle("down", w.delta < 0);
  }

  onQueue(q) {
    this.queue.replaceChildren(
      ...q.items.map((it) =>
        h("li", { class: `td-q td-q-${it.state}` }, h("img", { src: it.avatar, alt: "" }), h("span", null, it.label), h("em", null, it.short)),
      ),
    );
  }

  onBeat(e) {
    const anim = !this.reduced;
    if (e.name === "dodgeYank") this.guard.classList.add("split");
    if (e.name === "swing") {
      this.setSprites(true);
      if (anim) this.slap.classList.add(e.outcome === "Dodged" ? "swing-through" : "swing");
    }
    if (e.name === "impact") {
      if (e.kind === "hit" || e.kind === "glance") {
        this.pah.hidden = false;
        if (anim) {
          this.scene.classList.remove("shake");
          void this.scene.offsetWidth;
          this.scene.classList.add("shake");
        }
      } else if (e.kind === "whiff") this.whiff.hidden = false;
    }
    if (e.name === "stamp" && e.rating && IMG.rating[e.rating]) {
      this.stamp.src = IMG.rating[e.rating];
      this.stamp.hidden = false;
    }
    if (e.name === "coins" && (e.amount > 0 || e.wouldDebit > 0)) {
      this.coins.hidden = false;
      const n = e.amount || e.wouldDebit;
      const s = this.spec;
      this.coins.textContent = !e.amount ? `Practice: would have been ${n} coins` : s?.slapper.isYou ? `+${n} coins` : s?.defender.isYou ? `−${n} coins` : `${n} coins to ${s?.slapper.name}`;
      this.coins.classList.toggle("down", !!s?.defender.isYou && e.amount > 0);
    }
    if (e.name === "settle") {
      this.slap.classList.remove("swing", "swing-through");
      this.setSprites(false);
    }
  }

  clearFx() {
    this.guard.classList.remove("split");
    this.slap.classList.remove("swing", "swing-through");
    this.scene.classList.remove("shake");
    for (const el of [this.pah, this.whiff, this.stamp, this.coins]) el.hidden = true;
    this.setSprites(false);
  }

  // ---------------------------------------------------------------- input

  you() {
    return this.spec?.you ?? "spectator";
  }

  carried() {
    return !!this.spec?.slapper.powers?.includes("CarriedAway");
  }

  canPress() {
    const you = this.you();
    if (you === "spectator" || (this.phase !== "intro" && this.phase !== "live")) return false;
    if (this.press[you]) return false;
    return !(you === "defender" && this.carried());
  }

  buttonPress() {
    if (this.phase === "result") {
      this.bus.emit("ui:done", {});
      return;
    }
    if (this.canPress()) this.bus.emit("ui:press", {});
  }

  scenePress(e) {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    if (this.canPress()) this.bus.emit("ui:press", {});
  }

  toast(text) {
    this.toastEl.textContent = text;
    this.toastEl.hidden = false;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => (this.toastEl.hidden = true), 900);
  }

  // ---------------------------------------------------------------- text

  render() {
    const s = this.spec;
    const you = this.you();
    const carried = this.carried();
    if (!s) {
      this.sub.textContent = this.waitNote || "The champion is rolling up their sleeves…";
      this.count.textContent = "";
      this.hint.textContent = "";
      this.btn.hidden = true;
      this.tagS.textContent = "";
      this.tagD.textContent = "";
      return;
    }
    const name = (side) => (side.isYou ? "You" : side.name);
    this.sub.textContent = `${name(s.slapper)} ${s.slapper.isYou ? "slap" : "slaps"} ${s.defender.isYou ? "you" : s.defender.name}  ·  ${s.stakes ? "stakes" : "practice"}`;
    this.count.textContent = `Slap ${s.index + 1} of ${s.count}`;
    const powers = (side) => (side.powers?.length ? ` · ${side.powers.map((p) => POWER_NAMES[p] ?? p).join(", ")}` : "");
    this.tagS.textContent = `${name(s.slapper)} · ${s.slapper.hand?.name ?? "Classic Palm"}${powers(s.slapper)}`;
    this.tagD.textContent = `${name(s.defender)} · ${s.defender.hand?.name ?? "Classic Palm"}${carried ? " · carried away" : powers(s.defender)}`;
    this.guard.classList.toggle("carried", carried && this.phase !== "result");
    this.swirl.hidden = !carried || this.phase === "result" || this.phase === "resolve";

    const live = this.phase === "live";
    const mine = you !== "spectator" ? this.press[you] : null;
    if (this.phase === "intro" || live) {
      this.btn.hidden = you === "spectator";
      this.next.textContent = you === "spectator" ? s.watchNote : "";
      if (you === "defender" && carried) {
        this.btn.textContent = "CARRIED AWAY";
        this.btn.disabled = true;
        this.hint.textContent = `${s.slapper.name} carried you away: you're looking elsewhere and can't dodge this one.`;
      } else if (mine) {
        this.btn.textContent = `Locked ✓ ${mine.rating ?? ""}`.trim();
        this.btn.disabled = true;
        this.hint.textContent = "Locked in. Watch it land…";
      } else {
        this.btn.textContent = you === "slapper" ? "SLAP!" : "DODGE!";
        this.btn.disabled = !live;
        this.hint.textContent = !live
          ? "Get ready…"
          : you === "slapper"
            ? "Tap SLAP as the gold ring closes on the green one"
            : you === "defender"
              ? "Tap DODGE as the gold ring closes on the green one"
              : `${s.slapper.name} slaps · ${s.defender.name} dodges`;
      }
      this.btn.classList.toggle("yellow", you === "slapper");
      this.btn.classList.toggle("coral", you === "defender");
    } else if (this.phase === "resolve") {
      this.btn.hidden = true;
      this.hint.textContent = "";
      this.next.textContent = "";
    } else if (this.phase === "result") {
      const o = this.result?.outcome;
      const S = name(s.slapper);
      const D = s.defender.isYou ? "you" : s.defender.name;
      this.hint.textContent =
        o === "Hit"
          ? `${S} slapped ${D}!`
          : o === "Glancing"
            ? `A glancing slap on ${D}.`
            : o === "Dodged"
              ? `${s.defender.isYou ? "You" : s.defender.name} dodged it!`
              : `${S} held back.`;
      if (s.powersUsed?.length) this.hint.textContent += `  ${s.powersUsed.join(" · ")}`;
      const last = s.index + 1 >= s.count;
      this.btn.hidden = !last;
      this.btn.disabled = false;
      this.btn.textContent = "Continue";
      this.btn.classList.remove("yellow", "coral");
      this.next.textContent = last ? "" : s.nextNote;
    }
  }

  // ---------------------------------------------------------------- rings

  /** Ring radius for a gauge position: wide at 0, tight at 1 (the gauge's left→right is the ring closing in). */
  radius(p) {
    const w = this.cw || 1;
    const max = w * 0.44;
    const min = w * 0.1;
    return max - p * (max - min);
  }

  draw(now) {
    const s = this.spec;
    const g = this.canvas.getContext("2d");
    if (!g || !this.cw) return;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.clearRect(0, 0, this.cw, this.ch);
    // The rings are for timing the press: once both are in (resolve) they go, so nothing is left over the hands for the slap.
    if (!s || this.phase === "result" || this.phase === "resolve" || this.phase === "waiting") return;
    const cx = this.cw * GUARD_AT.x;
    const cy = this.ch * GUARD_AT.y;
    const ring = (r, color, width, dash) => {
      g.beginPath();
      g.setLineDash(dash || []);
      g.strokeStyle = color;
      g.lineWidth = width;
      g.arc(cx, cy, Math.max(4, r), 0, Math.PI * 2);
      g.stroke();
    };
    // the green zone: a soft band (Good) and its sharp centre
    const z = s.zoneCenter;
    const outer = this.radius(Math.max(0, z - s.bands.good));
    const inner = this.radius(Math.min(1, z + s.bands.good));
    g.beginPath();
    g.setLineDash([]);
    g.fillStyle = "rgba(46,211,143,0.16)";
    g.arc(cx, cy, outer, 0, Math.PI * 2);
    g.arc(cx, cy, inner, 0, Math.PI * 2, true);
    g.fill("evenodd");
    ring(this.radius(z), "#2ed38f", 4);

    const role = this.you() === "spectator" ? "slapper" : this.you();
    const other = role === "slapper" ? "defender" : "slapper";
    const mine = this.press[role];
    if (this.phase === "live" && !mine && !(role === "defender" && this.carried())) {
      const p = gaugePosition(now, s.startsAt, s.periodMs[role]);
      ring(this.radius(p), "#f6c744", 6);
      ring(this.radius(p) + 8, "rgba(246,199,68,0.35)", 3);
    } else if (this.phase === "intro") {
      ring(this.radius(0), "rgba(246,199,68,0.55)", 5, [10, 8]);
    }
    if (mine?.position != null) ring(this.radius(mine.position), RATING_COLOR[mine.rating] || "#f6c744", 6);
    const theirs = this.press[other];
    if (theirs?.position != null) ring(this.radius(theirs.position), "rgba(255,249,238,0.7)", 2, [6, 6]);
  }

  dispose() {
    this.offs.forEach((f) => f());
    this.ro.disconnect();
    window.removeEventListener("keydown", this.onKeyDown);
    clearTimeout(this.toastTimer);
    this.frame.remove();
  }
}
