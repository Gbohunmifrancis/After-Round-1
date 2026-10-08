// All DOM of the in-match slap duel, ported from the approved preview (docs/slap-duel/preview/src/ui.js): game frame +
// stage canvas, HUD, plank title, name tags, gauge, action button, resolve FX and the result panel. The preview's
// setup card, demo and preview controls are gone: duels come from the server (see SlapDuel.tsx).
// Talks to the rest only through the bus. Timed changes run on `clock` or on CSS animations.
//
// Layout never moves with your role: the slapper's hand and card are on the left, the defender's on the right.
// The main gauge is yours (the slapper's when you are watching); the thin bar under it is the other side's.
import { gaugePosition } from "./rules.js";
import { TIER_COLORS } from "./assets.js";
import { h } from "./ui-dom.js";
import { RATING_COLORS, coinChip, papBurst, pahBurst, ratingStamp, whiffBurst } from "./ui-fx.js";
import { icon } from "./ui-icons.js";

/** Needle speed label from a sweep time (mirrors Rules.HandNeedle.Label on the server). */
function needleLabel(ms) {
  if (!ms) return "";
  return ms < 420 ? "Insane" : ms < 560 ? "Fast" : ms < 720 ? "Quick" : ms < 950 ? "Steady" : "Calm";
}

// Resting hand boxes around the projected hand centres, in units of the slapper↔defender spacing (from the preview).
const HAND_BOX = {
  defender: { l: 0.54, r: 0.87, t: 0.33, b: 0.34 },
  slapper: { l: 0.81, r: 0.52, t: 0.35, b: 0.31 },
};
const STAMP_ASPECT = { Perfect: 2.16, Great: 1.81, Good: 1.68, Weak: 1.73, Frozen: 2.15 };
const finePointer = () => typeof matchMedia !== "undefined" && matchMedia("(pointer: fine)").matches;
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const fmt = (n) => Math.round(n).toLocaleString("en-US");
const pct = (a) => `${Math.round(a * 100)}%`;
const replay = (el, cls) => {
  el.classList.remove(cls);
  void el.offsetWidth; // restart the CSS animation
  el.classList.add(cls);
};
const POWER_NAMES = { IronPalm: "Iron Palm", DoubleSlap: "Double Slap", CoinLeech: "Coin Leech", SlowNeedle: "Slow Needle" };

function zones(c, b) {
  const band = (w) => [clamp01(c - w), clamp01(c + w)];
  return { perfect: band(b.perfect), great: band(b.great), good: band(b.good) };
}

function zoneFills(c, b) {
  const z = zones(c, b);
  const band = (cls, [a, b2]) => h("span", { class: `ui-zone ${cls}`, style: `left:${a * 100}%;width:${(b2 - a) * 100}%` });
  return [h("span", { class: "ui-zone weak" }), band("good", z.good), band("great", z.great), band("perfect", z.perfect)];
}

export class UI {
  /** opts: { bus, clock, reducedMotion } */
  constructor(root, { bus, clock, reducedMotion = false }) {
    this.root = root;
    this.bus = bus;
    this.clock = clock;
    this.reduced = reducedMotion;
    this.phase = "waiting";
    this.phaseAt = 0;
    this.spec = null;
    this.result = null;
    this.money = null;
    this.record = null;
    this.myScore = null;
    this.oppScore = null;
    this.frozenPos = { main: 0, opp: 0 };
    this.balance = null;
    this.coinAnim = null;
    this.projector = null;
    this.tagsDirty = true;
    this.countLabel = "";
    this.timeLeftText = "";
    this.fxItems = [];
    this.timers = [];
    this.offs = [];

    root.classList.add("app", "sd-root");
    root.setAttribute("aria-live", "off");
    this.build();
    this.listen();
    this.offs.push(clock.onTick((now) => this.tick(now)));
    this.offs.push(clock.onRender((now) => this.render(now)));
    this.enterPhase({ phase: "waiting", at: clock.now() });
  }

  setProjector(fn) {
    this.projector = fn;
    this.tagsDirty = true;
  }

  showNoWebGL() {
    const d = this.spec?.defender?.hand;
    this.nogl.replaceChildren(
      d ? h("img", { src: d.guardTwo, alt: "The guard pose: hands held out sideways like a blade, fingers pointing at the slapper" }) : null,
      h("p", { class: "heading" }, "3D needs WebGL"),
      h("p", null, "The duel, gauge and coins still play below."),
    );
    this.nogl.hidden = false;
    this.frame.classList.add("no-gl");
  }

  // ---------------------------------------------------------------- DOM
  build() {
    const bus = this.bus;
    this.stageCanvas = h("canvas", { class: "ui-stage", "aria-label": "3D duel table", role: "img" });

    // HUD -----------------------------------------------------------
    this.soundBtn = h("button", { type: "button", class: "icon-btn ui-sound", "aria-label": "Mute sound and music", onclick: () => bus.emit("ui:sound") });
    this.roundEyebrow = h("div", { class: "ui-round-eyebrow" }, "Slap duel");
    this.roundTitle = h("span", null, "Slap Time!");
    this.modeTag = h("span", { class: "ui-mode" }, "Stakes");
    this.cards = { slapper: this.makeCard("slapper"), defender: this.makeCard("defender") };
    this.plank = h("h1", { class: "plank title-3d ui-plank" }, "Slap Time!");
    this.instr = h("p", { class: "ui-instr" }, "");
    this.hud = h(
      "header",
      { class: "ui-hud" },
      h("div", { class: "ui-hud-bar" }, this.soundBtn, h("div", { class: "wood-tile ui-round" }, this.roundEyebrow, h("div", { class: "ui-round-title" }, this.roundTitle, this.modeTag)), h("span", { class: "ui-hud-spacer" })),
      h("div", { class: "ui-score", "aria-label": "Players" }, this.cards.slapper.el, h("span", { class: "ui-vs", "aria-hidden": "true" }, "VS"), this.cards.defender.el),
      h("div", { class: "ui-titlebox" }, this.plank, this.instr),
    );

    this.tags = { slapper: this.makeTag("slapper"), defender: this.makeTag("defender") };
    this.fx = h("div", { class: "ui-fx", "aria-hidden": "true" });
    this.flash = h("div", { class: "ui-flash", "aria-hidden": "true" });

    // Gauge + action button ------------------------------------------
    this.gaugeTitle = h("span", { class: "eyebrow" }, "Your gauge");
    this.gaugeHint = h("span", { class: "ui-gauge-hint" }, finePointer() ? "Click the bar, or press Space" : "Tap the bar or the button");
    this.zoneLayer = h("div", { class: "ui-zones" });
    this.needle = h("span", { class: "ui-needle" });
    this.myMark = h("span", { class: "ui-mark", hidden: true }, h("span", { class: "ui-mark-chip" }));
    this.countEl = h("span", { class: "ui-count", hidden: true });
    this.track = h("div", { class: "ui-track" }, this.zoneLayer, this.myMark, this.needle);
    this.gauge = h("div", { class: "ui-gauge", "aria-hidden": "true", onpointerdown: (e) => this.pointerPress(e) }, this.track, this.countEl);
    this.labels = h("div", { class: "ui-labels", "aria-hidden": "true" });
    this.oppLabel = h("span", { class: "ui-opp-label" }, "");
    this.oppNeedle = h("span", { class: "ui-opp-needle" });
    this.oppMark = h("span", { class: "ui-opp-mark", hidden: true });
    this.oppZones = h("div", { class: "ui-zones dim" });
    this.timeLeft = h("span", { class: "ui-time digits" }, "2.5s");
    this.actionImg = h("img", { class: "ui-action-img", alt: "" });
    this.actionLabel = h("span", { class: "ui-action-label" }, "DODGE!");
    this.actionSub = h("span", { class: "sub ui-action-sub" }, "Get ready…");
    this.action = h(
      "button",
      { type: "button", class: "btn3d blue xl ui-action", "data-sfx": "none", onpointerdown: (e) => this.pointerPress(e), onclick: (e) => e.detail === 0 && this.press(), onkeydown: (e) => this.actionKey(e) },
      this.actionImg,
      h("span", { class: "ui-action-text" }, this.actionLabel, this.actionSub),
    );
    this.watchText = h("span", null, "");
    this.watch = h("div", { class: "ui-watch", hidden: true }, h("span", { class: "ui-watch-eye", html: icon("eye", 20) }), this.watchText);
    this.bottom = h(
      "section",
      { class: "ui-bottom", "aria-label": "Timing gauge" },
      h("div", { class: "ui-gauge-head" }, this.gaugeTitle, this.gaugeHint),
      this.gauge,
      this.labels,
      h("div", { class: "ui-opp", "aria-hidden": "true" }, this.oppLabel, h("div", { class: "ui-opp-bar" }, h("div", { class: "ui-opp-track" }, this.oppZones, this.oppMark, this.oppNeedle)), this.timeLeft),
      this.action,
      this.watch,
    );

    this.resultEl = h("section", { class: "panel ui-result", "aria-label": "Duel result", hidden: true });
    this.waitEl = h("section", { class: "panel ui-wait", "aria-live": "polite" }, h("div", { class: "eyebrow" }, "Slap duel"), h("p", { class: "heading ui-wait-line" }, "The champion is rolling up their sleeves…"));
    this.nogl = h("div", { class: "ui-nogl", hidden: true });

    this.frame = h(
      "main",
      { class: "ui-frame", "aria-label": "Slap Duel", tabindex: "-1" },
      this.stageCanvas,
      this.nogl,
      this.tags.slapper.el,
      this.tags.defender.el,
      this.fx,
      this.hud,
      this.bottom,
      this.resultEl,
      this.waitEl,
      this.flash,
    );
    this.side = h("aside", { class: "ui-side", "aria-label": "Slap order" });
    this.live = h("div", { class: "sr-only", role: "status", "aria-live": "polite" });
    this.shell = h("div", { class: "ui-shell adire" }, this.frame, this.side);
    this.root.append(this.shell, this.live);

    this.ro = new ResizeObserver(() => {
      this.tagsDirty = true;
      this.layoutLabels();
    });
    this.ro.observe(this.frame);
    this.onKeyDown = (e) => this.onKey(e);
    window.addEventListener("keydown", this.onKeyDown);
  }

  makeCard(role) {
    const avatar = h("span", { class: "ui-avatar" }, h("img", { alt: "", width: 40, height: 40 }));
    const label = h("span", { class: "ui-card-label" }, role === "slapper" ? "Slapper" : "Defender");
    const name = h("span", { class: "ui-card-name heading" }, "");
    const coinText = h("span", { class: "digits ui-coins-n" }, "");
    const coins = h("span", { class: "pill ui-coins", hidden: true }, h("i", { class: "coin", vars: { "--s": "1.3rem" } }), coinText);
    const el = h("div", { class: `ui-card ${role}` }, avatar, h("div", { class: "ui-card-body" }, label, name, coins));
    return { el, avatar, label, name, coins, coinText };
  }

  makeTag(role) {
    const who = h("span", { class: "ui-tag-who" });
    const name = h("b", { class: "ui-tag-name" });
    const stat = h("span", { class: "ui-tag-stat digits" });
    const powers = h("span", { class: "ui-tag-powers" });
    const el = h("div", { class: `ui-tag ${role}`, "aria-hidden": "true" }, who, h("span", { class: "ui-tag-main" }, h("i", { class: "ui-tag-dot" }), name, stat), powers);
    return { el, who, name, stat, powers };
  }

  // ---------------------------------------------------------------- bus
  listen() {
    const on = (t, fn) => this.offs.push(this.bus.on(t, fn.bind(this)));
    on("duel:config", (cfg) => {
      if ("reducedMotion" in cfg) this.reduced = !!cfg.reducedMotion;
      if ("sound" in cfg || "music" in cfg) {
        const audible = cfg.sound !== false || cfg.music !== false;
        this.soundBtn.innerHTML = icon(audible ? "sound" : "mute", 20);
        this.soundBtn.setAttribute("aria-label", audible ? "Mute sound and music" : "Unmute sound and music");
      }
      this.root.classList.toggle("reduced-motion", this.reduced);
      this.tagsUntil = this.clock.now() + 900;
    });
    on("duel:wallet", this.onWallet);
    on("duel:phase", (p) => this.enterPhase(p));
    on("duel:press", this.onPress);
    on("duel:early", this.onEarly);
    on("duel:beat", this.onBeat);
    on("duel:queue", this.renderQueue);
    on("duel:refresh", () => this.updateRoleViews());
  }

  /** The gauge role shown big: yours, or the slapper's when you are watching. */
  mainRole() {
    return this.spec?.you === "defender" ? "defender" : "slapper";
  }
  watching() {
    return !this.spec || this.spec.you === "spectator";
  }

  updateRoleViews() {
    const s = this.spec;
    if (!s) return;
    const mode = s.stakes ? "Stakes" : "Practice";
    this.modeTag.textContent = mode;
    this.modeTag.classList.toggle("practice", !s.stakes);
    for (const role of ["slapper", "defender"]) {
      const p = s[role];
      const c = this.cards[role];
      c.avatar.firstChild.src = p.avatar;
      c.avatar.style.setProperty("--ring", p.isYou ? "#2ed38f" : role === "slapper" ? "#f6c744" : "#38bdf8");
      c.label.textContent = `${p.isYou ? "You · " : p.isBot ? "Bot · " : ""}${role === "slapper" ? "Slapper" : "Defender"}`;
      c.name.textContent = p.name;
      c.el.classList.toggle("is-you", !!p.isYou);
      c.coins.hidden = !p.isYou || this.balance == null;
      const t = this.tags[role];
      t.who.textContent = `${p.isYou ? "You" : p.name} · ${role === "slapper" ? "Slapper" : "Defender"}`;
      t.name.textContent = p.hand.name;
      const speed = needleLabel(p.needleMs);
      t.stat.textContent = `${role === "slapper" ? `Power ${Number(p.power).toFixed(2)}×` : `Guard ${Number(p.guard).toFixed(2)}×`}${speed ? ` · ${speed} needle` : ""}`;
      t.el.style.setProperty("--tier", TIER_COLORS[p.hand.tier] || TIER_COLORS.Common);
      t.el.classList.toggle("is-you", !!p.isYou);
      const pw = (p.powers || []).map((k) => POWER_NAMES[k] || k);
      t.powers.textContent = pw.length ? `⚡ ${pw.join(" · ")}` : "";
      t.powers.hidden = !pw.length;
    }
    const mainRole = this.mainRole();
    const you = s.you;
    const mine = s[mainRole];
    const guardKey = "guardTwo";
    this.actionImg.src = you === "slapper" ? mine.hand.slapSide : mine.hand[guardKey];
    this.action.classList.toggle("coral", you === "slapper");
    this.action.classList.toggle("blue", you !== "slapper");
    this.action.classList.toggle("is-dodge", you === "defender");
    if (!this.myScore && !this.action.classList.contains("is-early")) this.actionLabel.textContent = you === "slapper" ? "SLAP!" : "DODGE!";
    this.action.setAttribute("aria-label", you === "slapper" ? "Slap" : "Dodge");
    const other = mainRole === "slapper" ? s.defender : s.slapper;
    this.gaugeTitle.textContent = you === "spectator" ? `${s.slapper.name}’s gauge` : you === "slapper" ? "Your gauge" : "Dodge gauge";
    this.oppLabel.textContent = `${other.isYou ? "Your" : `${other.name}’s`} gauge`;
    this.action.hidden = you === "spectator";
    this.watch.hidden = you !== "spectator";
    this.gaugeHint.hidden = you === "spectator";
    this.watchText.textContent = s.watchNote || "You're watching this one";
    this.tagsDirty = true;
  }

  // ---------------------------------------------------------------- phases
  enterPhase(p) {
    this.phase = p.phase;
    this.phaseAt = p.at;
    if (p.spec !== undefined) this.spec = p.spec;
    this.result = p.result ?? null;
    this.money = p.money ?? null;
    if (p.record) this.record = p.record;
    this.frame.dataset.phase = p.phase;
    const s = this.spec;
    const you = s?.you ?? "spectator";
    const duelOn = ["intro", "live", "resolve"].includes(p.phase);

    this.waitEl.hidden = p.phase !== "waiting";
    this.bottom.hidden = !duelOn || !s;
    this.resultEl.hidden = p.phase !== "result";
    this.plank.hidden = !duelOn;
    this.instr.hidden = !duelOn;
    this.hud.querySelector(".ui-score").hidden = !s;

    if (s) {
      this.roundEyebrow.textContent = `Duel ${s.index + 1} of ${s.count} · ${you === "slapper" ? "You won" : you === "defender" ? "You lost" : "Champion's slaps"}`;
      this.roundTitle.textContent = "Slap Time!";
    }

    if (p.phase === "waiting") {
      this.clearFx();
      this.cancelTimers();
      this.showTags(!!s);
      const line = this.waitEl.querySelector(".ui-wait-line");
      line.textContent = p.note || "The champion is rolling up their sleeves…";
    }
    if (p.phase === "intro") {
      this.clearFx();
      this.cancelTimers();
      this.myScore = this.oppScore = null;
      this.resetGauge();
      this.cards.slapper.coins.classList.remove("hurt");
      this.cards.defender.coins.classList.remove("hurt");
      this.updateRoleViews();
      this.plank.textContent = you === "slapper" ? "Oya, slap am!" : you === "defender" ? "Hold your hands out…" : "Watch the slap!";
      this.plank.classList.toggle("gold", you === "slapper");
      replay(this.plank, "anim-pop");
      this.instr.textContent =
        you === "slapper" ? "Slap when the needle hits the green" : you === "defender" ? "Dodge when the needle hits the green" : `${s.slapper.name} slaps · ${s.defender.name} dodges`;
      this.setAction(you === "spectator" ? "watch" : "armed", "Get ready…");
      this.showTags(true);
      this.announce(you === "slapper" ? "Get ready to slap." : you === "defender" ? "Get ready to dodge." : `${s.slapper.name} is about to slap ${s.defender.name}.`);
    }
    if (p.phase === "live") {
      this.bottom.classList.remove("is-intro");
      if (!this.myScore && you !== "spectator") this.setAction("live", you === "slapper" ? "Stop the needle in the green" : "Pull back in the green");
    }
    if (p.phase === "resolve" && s) {
      this.frozenPos = {
        main: gaugePosition(p.at, s.startsAt, s.periodMs[this.mainRole()]),
        opp: gaugePosition(p.at, s.startsAt, s.periodMs[this.mainRole() === "slapper" ? "defender" : "slapper"]),
      };
      this.bottom.classList.add("is-done");
      if (!this.myScore && you !== "spectator") this.setAction("done", "Too slow: frozen");
      this.showTags(false);
      // The server's verdict: put both final presses on the bars.
      const r = this.result;
      if (r) {
        for (const role of ["slapper", "defender"]) {
          const sc = r[role];
          if (sc && sc.position != null) this.onPress({ role, score: sc, final: true });
        }
      }
    }
    if (p.phase === "result") {
      this.showTags(false);
      this.buildResult();
      this.settleFx();
    }
    this.tagsDirty = true;
  }

  resetGauge() {
    const s = this.spec;
    this.zoneLayer.replaceChildren(...zoneFills(s.zoneCenter, s.bands));
    this.oppZones.replaceChildren(...zoneFills(s.zoneCenter, s.bands));
    this.myMark.hidden = true;
    this.oppMark.hidden = true;
    this.bottom.classList.add("is-intro");
    this.bottom.classList.remove("is-done", "is-pressed");
    this.countLabel = "";
    this.layoutLabels();
  }

  /** Zone labels under the bar (Weak Good Great Perfect Great Good Weak), relaxed so none overlap (from the preview). */
  layoutLabels() {
    if (!this.spec || this.bottom.hidden) return;
    const z = zones(this.spec.zoneCenter, this.spec.bands);
    const segs = [
      ["Weak", 0, z.good[0], "weak"],
      ["Good", z.good[0], z.great[0], "good"],
      ["Great", z.great[0], z.perfect[0], "great"],
      ["Perfect", z.perfect[0], z.perfect[1], "perfect"],
      ["Great", z.perfect[1], z.great[1], "great"],
      ["Good", z.great[1], z.good[1], "good"],
      ["Weak", z.good[1], 1, "weak"],
    ].filter((s) => s[2] - s[1] > 0.005);
    const W = this.labels.clientWidth;
    if (!W) return;
    const items = segs.map(([t, a, b, cls]) => ({ el: h("span", { class: `ui-label ${cls}` }, t), want: ((a + b) / 2) * W }));
    this.labels.replaceChildren(...items.map((it) => it.el));
    for (const it of items) it.w = it.el.offsetWidth;
    const gap = 5;
    const fit = (g) => {
      let off = 0;
      g.offs = g.map((it) => {
        const o = off + it.w / 2;
        off += it.w + gap;
        return o;
      });
      const span = off - gap;
      const left = g.reduce((sum, it, i) => sum + it.want - g.offs[i], 0) / g.length;
      g.left = Math.min(Math.max(left, 0), Math.max(0, W - span));
      g.right = g.left + span;
      return g;
    };
    const groups = items.map((it) => fit([it]));
    for (let i = 0; i + 1 < groups.length; ) {
      if (groups[i + 1].left < groups[i].right + gap) {
        groups.splice(i, 2, fit([...groups[i], ...groups[i + 1]]));
        i = Math.max(0, i - 1);
      } else i++;
    }
    for (const g of groups) g.forEach((it, i) => (it.el.style.left = `${g.left + g.offs[i]}px`));
  }

  setAction(state, sub) {
    const a = this.action;
    a.classList.remove("is-armed", "is-live", "is-locked", "is-done", "is-watch");
    a.classList.add(`is-${state}`);
    a.disabled = state === "locked" || state === "done" || state === "watch";
    if (state === "armed") a.setAttribute("aria-disabled", "true");
    else a.removeAttribute("aria-disabled");
    if (sub != null) this.actionSub.textContent = sub;
    if (state !== "locked") this.actionLabel.textContent = this.spec?.you === "slapper" ? "SLAP!" : "DODGE!";
  }

  // ---------------------------------------------------------------- input
  press() {
    if (this.watching()) return;
    if (this.phase === "intro" || this.phase === "live") this.bus.emit("ui:press");
  }
  pointerPress(e) {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    this.press();
  }
  actionKey(e) {
    if ((e.key === " " || e.key === "Enter") && !e.repeat) {
      e.preventDefault(); // fire on keydown: no keyup lag in a timing game
      this.press();
    }
  }
  onKey(e) {
    const isPress = e.key === " " || e.key === "Enter";
    if (!isPress || e.repeat || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.target.closest?.("button, a, input, select, textarea, [role=button], [role=switch]")) return;
    if (this.phase === "intro" || this.phase === "live") {
      e.preventDefault();
      this.press();
    }
  }

  // ---------------------------------------------------------------- duel events
  onWallet({ balance, delta }) {
    if (balance == null) return;
    for (const role of ["slapper", "defender"]) if (this.spec?.[role]?.isYou) this.cards[role].coins.hidden = false;
    const pill = this.spec?.slapper?.isYou ? this.cards.slapper : this.cards.defender;
    if (this.balance == null) {
      this.balance = balance;
      this.cards.slapper.coinText.textContent = this.cards.defender.coinText.textContent = fmt(balance);
      return;
    }
    const from = this.coinAnim ? this.coinAnim.value : this.balance;
    this.balance = balance;
    if (from === balance) return;
    this.coinAnim = { from, to: balance, t0: this.clock.now(), dur: this.reduced ? 1 : 800, value: from };
    if (delta < 0) {
      pill.coins.classList.add("hurt");
      if (!this.reduced) replay(pill.coins, "anim-shake");
      this.later(900, () => pill.coins.classList.remove("hurt"));
    }
  }

  /** A press lands on the bars: on the big gauge for the main role, as a diamond on the thin bar for the other. */
  onPress({ role, score, final = false }) {
    if (!score || score.position == null) return;
    const main = role === this.mainRole();
    const col = RATING_COLORS[score.rating] || "#fff";
    if (main) {
      this.myScore = score;
      this.myMark.hidden = false;
      this.myMark.style.left = `${score.position * 100}%`;
      this.myMark.style.setProperty("--c", col);
      const chip = this.myMark.firstChild;
      chip.textContent = score.rating;
      chip.style.translate = `${score.position > 0.82 ? -88 : score.position < 0.18 ? -12 : -50}% 0`;
      if (!final) replay(chip, "anim-pop");
      this.bottom.classList.add("is-pressed");
      if (!this.watching()) {
        this.action.classList.remove("is-early");
        this.setAction("locked", `${score.rating} · ${pct(score.accuracy)} precise`);
        this.actionLabel.textContent = "LOCKED!";
        if (!final) this.announce(`Locked in: ${score.rating}, ${pct(score.accuracy)}.`);
      }
    } else {
      this.oppScore = score;
      this.oppMark.hidden = false;
      this.oppMark.style.left = `${score.position * 100}%`;
      if (!final) replay(this.oppMark, "anim-pop");
    }
  }

  onEarly() {
    if (this.myScore || this.watching()) return;
    this.action.classList.add("is-early");
    replay(this.action, "anim-shake");
    this.actionLabel.textContent = "Wait for it…";
    this.cancelTimer("early");
    this.later(
      750,
      () => {
        this.action.classList.remove("is-early");
        if (!this.myScore) this.actionLabel.textContent = this.spec?.you === "slapper" ? "SLAP!" : "DODGE!";
      },
      "early",
    );
  }

  onBeat(b) {
    const W = this.frame.clientWidth;
    if (b.name === "impact" && b.kind && b.kind !== "none") {
      const size = Math.min(W * 0.36, 160);
      const spec = { hit: [size, 1, pahBurst], glance: [size * 0.66, 1, papBurst], whiff: [Math.min(W * 0.48, 210), 2, whiffBurst] }[b.kind];
      if (spec) {
        const [w, aspect, make] = spec;
        const c = this.burstPlace(b.kind, w, aspect);
        this.addFx(make(this.fx, c.x, c.y, c.w), "burst");
        this.later(450, () => this.fxItems.forEach((f) => f.kind === "burst" && f.el.classList.add("ui-fade")), "burstFade");
      }
      if (b.kind === "hit" && !this.reduced) {
        replay(this.flash, "go");
        replay(this.hud, "anim-shake");
      }
    }
    if (b.name === "stamp" && b.rating) {
      this.stampRole = b.role;
      this.stampRating = b.rating;
      const pos = this.stampPos(b.role, b.rating);
      this.stampEl = this.addFx(ratingStamp(this.fx, pos.x, pos.y, pos.w, b.rating), "stamp");
      this.stamp = pos;
    }
    if (b.name === "coins") {
      const practice = !this.money?.stakes;
      const amount = practice ? b.wouldDebit : b.amount;
      const from = this.coinsFrom();
      this.chipEl = this.addFx(coinChip(this.fx, from, (cw) => this.chipPos(cw), { amount, practice, reduced: this.reduced, scale: this.chipScale() }), "chip");
    }
  }

  burstPlace(kind, w, aspect) {
    const W = this.frame.clientWidth;
    const hs = this.hands();
    const G = this.handBox("defender", hs);
    const p = this.project("contact") || { x: G.left + hs.sp * 0.1, y: (G.top + G.bottom) / 2 };
    const top = this.fxTop();
    const bottom = this.bandBottom() - 8;
    const clampX = (x, bw) => Math.min(Math.max(x, bw / 2 + 6), W - bw / 2 - 6);
    if (kind === "whiff") {
      const hh = w / aspect;
      const y = Math.min(Math.max(p.y - hh * 0.35, top + hh / 2), bottom - hh / 2);
      return { x: clampX(p.x - hs.sp * 0.6 - w / 2, w), y, w };
    }
    const recoil = hs.sp * 0.08;
    const st = this.stampPos("slapper", this.result?.slapper?.rating);
    const rooms = { below: bottom - G.bottom - recoil, above: G.top + hs.sp * 0.04 - top };
    const h0 = w / aspect;
    const side = rooms.below >= h0 * 0.92 ? "below" : rooms.above > rooms.below ? "above" : "below";
    w *= Math.min(1, Math.max(0.62, rooms[side] / h0));
    const hh = w / aspect;
    if (side === "below") {
      const y = Math.min(G.bottom + recoil + hh / 2, bottom - hh / 2);
      return { x: clampX(Math.max(p.x + w * 0.1, st.x + st.w / 2 + w / 2 + 6), w), y, w };
    }
    return { x: clampX(p.x + w * 0.15, w), y: Math.max(top + hh / 2, G.top + hs.sp * 0.04 - hh / 2), w };
  }

  hands() {
    const W = this.frame.clientWidth;
    const H = this.frame.clientHeight;
    const sl = this.project("slapper");
    const df = this.project("defender");
    this.projOk = !!(sl && df);
    const a = sl || { x: W * 0.31, y: H * 0.445 };
    const b = df || { x: W * 0.69, y: H * 0.445 };
    return { sl: a, df: b, sp: Math.max(40, Math.abs(b.x - a.x)) };
  }
  handBox(role, hs = this.hands()) {
    const c = role === "defender" ? hs.df : hs.sl;
    const k = HAND_BOX[role];
    return { left: c.x - k.l * hs.sp, right: c.x + k.r * hs.sp, top: c.y - k.t * hs.sp, bottom: c.y + k.b * hs.sp };
  }

  stampPos(role, rating) {
    const W = this.frame.clientWidth;
    const bandBottom = this.bandBottom();
    const side = role === "defender" ? "right" : "left";
    const box = this.handBox(side === "left" ? "slapper" : "defender");
    const k = 1 / (STAMP_ASPECT[rating] || 2) + 0.1;
    const room = bandBottom - 10 - (box.bottom + 4);
    const w = Math.max(Math.min(W * 0.44, 190, room / k), W * 0.28);
    const hgt = w * k;
    const x = side === "left" ? 14 + w / 2 : W - 14 - w / 2;
    return { x, y: bandBottom - 10 - hgt / 2, w, h: hgt, side, fits: room >= hgt - 8 };
  }
  chipScale() {
    const W = this.frame.clientWidth;
    const st = this.stamp || this.stampPos(this.stampRole || "slapper", this.stampRating);
    return +Math.min(1, Math.max(0.72, st.w / Math.min(W * 0.44, 190))).toFixed(3);
  }
  chipPos(cw) {
    const W = this.frame.clientWidth;
    const st = this.stamp || this.stampPos(this.stampRole || "slapper", this.stampRating);
    const x = st.side === "left" ? Math.min(W - cw / 2 - 10, st.x + st.w / 2 + cw / 2 - 2) : Math.max(cw / 2 + 10, st.x - st.w / 2 - cw / 2 + 2);
    return { x, y: st.y + 4 };
  }
  /** Coins fly off the defender's card (the payer). */
  coinsFrom() {
    const fr = this.frame.getBoundingClientRect();
    const r = this.cards.defender.avatar.getBoundingClientRect();
    return { x: r.left - fr.left + r.width / 2, y: r.top - fr.top + r.height / 2 };
  }

  fxTop() {
    const els = [this.hud.querySelector(".ui-score"), this.plank].filter((e) => !e.hidden && e.offsetParent);
    return Math.max(0, ...els.map((e) => this.offsetIn(e) + e.offsetHeight)) + 6;
  }
  bandBottom() {
    const el = !this.resultEl.hidden ? this.resultEl : !this.waitEl.hidden ? this.waitEl : !this.bottom.hidden ? this.bottom : null;
    if (!el) return this.frame.clientHeight * 0.68;
    return this.offsetIn(el) + (el === this.bottom ? 16 : 0);
  }
  bandTop() {
    const els = [this.hud.querySelector(".ui-score"), this.plank, this.instr].filter((e) => !e.hidden && e.offsetParent);
    return Math.max(0, ...els.map((e) => this.offsetIn(e) + e.offsetHeight));
  }
  offsetIn(el) {
    let y = 0;
    for (let e = el; e && e !== this.frame; e = e.offsetParent) y += e.offsetTop;
    return y;
  }

  addFx(el, kind) {
    this.fxItems.push({ el, kind });
    return el;
  }
  clearFx() {
    for (const f of this.fxItems) f.el.remove();
    this.fxItems = [];
    this.stampEl = this.chipEl = this.stamp = null;
    this.flash.classList.remove("go");
  }
  settleFx() {
    for (const f of this.fxItems) if (f.kind === "burst") f.el.remove();
    this.fxItems = this.fxItems.filter((f) => f.kind !== "burst");
    if (!this.stampEl) return;
    const st = this.stampPos(this.stampRole, this.stampRating);
    if (!st.fits) {
      this.stampEl.classList.add("ui-fade");
      this.chipEl?.classList.add("ui-fade");
      return;
    }
    this.stamp = st;
    Object.assign(this.stampEl.style, { left: `${st.x}px`, top: `${st.y}px` });
    this.stampEl.style.setProperty("--w", `${st.w}px`);
    if (this.chipEl) {
      this.chipEl.firstChild.style.setProperty("--k", this.chipScale());
      const c = this.chipPos(this.chipEl.firstChild.offsetWidth);
      Object.assign(this.chipEl.style, { left: `${c.x}px`, top: `${c.y}px` });
    }
  }

  // ---------------------------------------------------------------- result panel
  buildResult() {
    const { spec, result, money } = this;
    if (!spec || !result) return this.resultEl.replaceChildren();
    const you = spec.you;
    const S = spec.slapper;
    const D = spec.defender;
    const o = result.outcome;
    const T = {
      Hit: ["PAH! Slap landed", "coral", you === "slapper" ? "You landed it! Your timing beat theirs." : you === "defender" ? `${S.name} got you. Their timing beat yours.` : `${S.name} caught ${D.name} clean.`],
      Glancing: ["Glancing blow", "gold", "Too close to call: the slap only brushed. Half power."],
      Dodged: ["WHIFF! Dodged", "blue", you === "slapper" ? `${D.name} dodged. Your slap hit air.` : you === "defender" ? "You dodged! Their slap hit air." : `${D.name} pulled back in time.`],
      NoSlap: ["No slap", "", you === "slapper" ? "You froze. The gauge ran out." : `${S.name} froze. No slap this time.`],
    }[o] || ["Duel over", "", ""];
    const landed = o === "Hit" || o === "Glancing";
    const moved = landed ? (money.stakes ? money.debit : money.wouldDebit) : 0;
    const side =
      moved > 0
        ? h("span", { class: `ui-res-coins${money.stakes ? "" : " practice"}` }, h("i", { class: "coin", vars: { "--s": "1.3rem" } }), money.stakes ? `${you === "slapper" ? "+" : "−"}${moved}` : "Practice")
        : h("span", { class: "ui-res-zero heading" }, "0 coins moved");

    const winner = o === "Hit" ? "slapper" : o === "Dodged" || o === "NoSlap" ? "defender" : null;
    const row = (role) => {
      const p = spec[role];
      const sc = result[role] || { position: null, accuracy: 0, rating: "Frozen" };
      const col = RATING_COLORS[sc.rating];
      const track = h("span", { class: "ui-mini-track" }, h("span", { class: "ui-zones" }, zoneFills(spec.zoneCenter, spec.bands)));
      if (sc.position != null) track.append(h("span", { class: "ui-mini-mark", style: `left:${sc.position * 100}%`, vars: { "--c": col } }));
      return h(
        "div",
        { class: `ui-row${winner === role ? " won" : ""}` },
        h("span", { class: "ui-avatar sm", vars: { "--ring": p.isYou ? "#2ed38f" : "#f6c744" } }, h("img", { src: p.avatar, alt: "", width: 28, height: 28 })),
        h("span", { class: "ui-row-who" }, h("b", null, p.isYou ? "You" : p.name), h("small", null, role === "slapper" ? "Slapper" : "Defender")),
        h("b", { class: "ui-row-acc digits" }, sc.position == null ? "–" : pct(sc.accuracy)),
        h("span", { class: "ui-chip-rating", vars: { "--c": col } }, sc.rating),
        h("span", { class: "ui-mini" }, track),
      );
    };

    const f = money.formula;
    const tok = (v, label, cls = "") => h("span", { class: `ui-tok ${cls}` }, h("b", { class: "digits" }, v), h("small", null, label));
    const op = (x) => h("span", { class: "ui-op" }, x);
    const formula = h(
      "div",
      { class: "ui-formula", "aria-label": `Base ${f.base} times timing ${f.intensity.toFixed(2)} times power ${f.power.toFixed(2)} divided by guard ${f.guard.toFixed(2)} equals ${money.rounded} coins` },
      tok(String(f.base), "base"),
      op("×"),
      tok(f.intensity.toFixed(2), "timing"),
      op("×"),
      tok(f.power.toFixed(2), "power"),
      op("÷"),
      tok(f.guard.toFixed(2), "guard"),
      op("="),
      tok(String(money.rounded), "coins", "total"),
      money.limitedBy ? [op("→"), tok(String(money.wouldDebit), "capped", "capped")] : null,
    );
    const notes = [];
    const capText = {
      protectedFloor: `Capped to ${money.wouldDebit}: duels never take a player's last ${money.floor ?? 50} coins.`,
      perDuelCap: `Capped to ${money.wouldDebit}: at most ${money.perDuelCap ?? 60} coins per duel.`,
      dailyLossCap: `Capped to ${money.wouldDebit}: at most ${money.dailyCap ?? 300} coins lost a day.`,
    };
    if (landed && money.limitedBy && capText[money.limitedBy]) notes.push(h("span", { class: "ui-note cap" }, capText[money.limitedBy]));
    if (moved > 0) {
      notes.push(
        money.stakes
          ? h("span", { class: "ui-note" }, `${D.isYou ? "You pay" : `${D.name} pays`} ${moved} coins to ${S.isYou ? "you" : S.name}.`)
          : h("span", { class: "ui-note" }, `${spec.botInvolved ? "Bots play for fun" : "Practice"} · would be ${moved} coins. No coins move.`),
      );
    } else if (!landed) notes.push(h("span", { class: "ui-note" }, o === "Dodged" ? "Dodged: nobody pays." : "No press, no slap: nobody pays."));
    if (spec.powersUsed?.length) notes.push(h("span", { class: "ui-note power" }, `⚡ ${spec.powersUsed.join(" · ")}`));

    const rec = this.record || [];
    const record = h(
      "div",
      { class: "ui-record", role: "group", "aria-label": "Slap order" },
      h("span", { class: "ui-record-title" }, "Slap", h("br"), "order"),
      h(
        "span",
        { class: "ui-record-list" },
        rec.map((d) => h("span", { class: `ui-rec ${d.state}`, title: d.label }, h("img", { src: d.avatar, alt: "", width: 22, height: 22 }), h("small", null, d.short))),
      ),
    );
    const last = spec.index + 1 >= spec.count;
    const actions = last
      ? h("div", { class: "ui-res-actions one" }, h("button", { type: "button", class: "btn3d yellow sm ui-next", onclick: () => this.bus.emit("ui:done") }, "See the results ›"))
      : h("p", { class: "ui-res-next" }, spec.nextNote || "Next duel coming up…");

    this.resultEl.replaceChildren(
      h("div", { class: "ui-res-head" }, h("h2", { class: `title-3d ${T[1]} ui-res-title` }, T[0]), side),
      h("p", { class: "ui-res-sub" }, T[2]),
      h("div", { class: "ui-rows" }, row("slapper"), row("defender")),
      h("div", { class: "ui-calc" }, formula, h("div", { class: "ui-notes" }, notes)),
      record,
      actions,
    );
    replay(this.resultEl, "anim-bounce-in");
    const decisive = o === "Dodged" ? result.defender : result.slapper;
    this.announce(`${T[0]}: ${decisive?.rating ?? ""}. ${T[2]}`);
  }

  /** The slap order beside the frame on wide screens (and its compact twin in the result panel). */
  renderQueue({ items = [], title = "Slap order", note = "" } = {}) {
    this.record = items;
    this.side.replaceChildren(
      h("div", { class: "wood-tile ui-side-head" }, h("div", { class: "eyebrow" }, "Champion slaps every loser"), h("h2", { class: "title-3d ui-side-title" }, title)),
      h(
        "ol",
        { class: "ui-side-list" },
        items.map((d) =>
          h(
            "li",
            { class: `ui-side-item ${d.state}` },
            h("img", { src: d.avatar, alt: "", width: 36, height: 36 }),
            h("span", { class: "ui-side-who" }, h("b", null, d.label), h("small", null, d.detail)),
            h("span", { class: "ui-side-state" }, d.short),
          ),
        ),
      ),
      note ? h("p", { class: "ui-side-note" }, note) : null,
    );
  }

  // ---------------------------------------------------------------- clock
  tick(now) {
    const a = this.coinAnim;
    if (a) {
      const k = clamp01((now - a.t0) / a.dur);
      a.value = Math.round(a.from + (a.to - a.from) * easeOut(k));
      this.cards.slapper.coinText.textContent = this.cards.defender.coinText.textContent = fmt(a.value);
      if (k >= 1) this.coinAnim = null;
    }
    let label = "";
    if (this.phase === "intro" && this.spec) {
      const lead = Math.max(1, this.spec.startsAt - this.phaseAt);
      label = String(Math.max(1, 3 - Math.floor(((now - this.phaseAt) / lead) * 3)));
    } else if (this.phase === "live" && now - this.phaseAt < 420) label = "GO!";
    if (label !== this.countLabel) {
      this.countLabel = label;
      this.countEl.hidden = !label;
      if (label) {
        this.countEl.textContent = label;
        this.countEl.classList.toggle("go", label === "GO!");
        replay(this.countEl, "anim-pop");
      }
    }
    if (this.spec && !this.bottom.hidden) {
      const end = this.spec.startsAt + this.spec.windowMs;
      const t = this.phase === "intro" ? this.spec.windowMs : this.phase === "live" ? Math.max(0, end - now) : Math.max(0, end - this.phaseAt);
      const text = `${(t / 1000).toFixed(1)}s`;
      if (text !== this.timeLeftText) this.timeLeft.textContent = this.timeLeftText = text;
    }
    if (this.tagsDirty || now < (this.tagsUntil || 0)) this.placeTags();
    for (const tm of this.timers) {
      if (!tm.done && now >= tm.at) {
        tm.done = true;
        tm.fn();
      }
    }
    if (this.timers.length && this.timers.every((t) => t.done)) this.timers = [];
  }

  render(now) {
    const s = this.spec;
    if (s && !this.bottom.hidden) {
      const main = this.mainRole();
      const other = main === "slapper" ? "defender" : "slapper";
      const live = this.phase === "live";
      const pm = live ? gaugePosition(now, s.startsAt, s.periodMs[main]) : this.phase === "intro" ? 0 : this.frozenPos.main;
      const po = live ? gaugePosition(now, s.startsAt, s.periodMs[other]) : this.phase === "intro" ? 0 : this.frozenPos.opp;
      this.needle.style.left = `${(pm * 100).toFixed(3)}%`;
      this.oppNeedle.style.left = `${(po * 100).toFixed(3)}%`;
    }
  }

  later(ms, fn, name) {
    this.timers.push({ at: this.clock.now() + ms, fn, name, done: false });
  }
  cancelTimer(name) {
    for (const t of this.timers) if (t.name === name) t.done = true;
  }
  cancelTimers() {
    this.timers = [];
  }

  // ---------------------------------------------------------------- name tags
  showTags(on) {
    for (const t of Object.values(this.tags)) t.el.classList.toggle("off", !on);
  }
  project(what) {
    try {
      const p = this.projector?.(what);
      return p && Number.isFinite(p.x) && Number.isFinite(p.y) ? p : null;
    } catch {
      return null;
    }
  }
  placeTags() {
    const W = this.frame.clientWidth;
    if (!W) return;
    const hs = this.hands();
    const top = this.bandTop() + 6;
    const bottom = this.bandBottom() - 6;
    const S = this.tags.slapper.el;
    const D = this.tags.defender.el;
    const G = this.handBox("defender", hs);
    const SB = this.handBox("slapper", hs);
    const clampX = (x, el) => Math.min(Math.max(x - el.offsetWidth / 2, 10), W - el.offsetWidth - 10);
    const clampY = (y, el) => Math.max(top, Math.min(y, bottom - el.offsetHeight));
    D.style.left = `${clampX(hs.df.x, D)}px`;
    D.style.top = `${clampY(G.top - D.offsetHeight - 10, D)}px`;
    S.style.left = `${clampX(hs.sl.x, S)}px`;
    S.style.top = `${clampY(SB.bottom + 6, S)}px`;
    this.tagsDirty = !this.projOk && !!this.projector;
  }

  announce(text) {
    this.live.textContent = "";
    this.live.textContent = text;
  }

  dispose() {
    this.offs.forEach((f) => f());
    this.ro?.disconnect();
    window.removeEventListener("keydown", this.onKeyDown);
    this.root.replaceChildren();
  }
}
