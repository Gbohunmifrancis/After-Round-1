// All DOM for the Slap Duel preview (SPEC §4.2): game frame + stage canvas, HUD, plank title, name tags,
// gauge, action button, resolve FX, result panel, setup card, preview controls and the no-WebGL fallback.
// Talks to the rest only through the bus. Every timed change runs on `clock` (ticks, renders, after()) or on
// CSS/Web Animations, which clock.js steps in capture mode.
import { DUEL, HANDS, IMG, TIER_COLORS } from "./assets.js";
import { DEFAULT_CONFIG } from "./director.js";
import { CONFIG, TIMING, gaugePosition } from "./rules.js";
import { buildControls, h, segmented } from "./ui-controls.js";
import { RATING_COLORS, coinChip, papBurst, pahBurst, ratingStamp, whiffBurst } from "./ui-fx.js";
import { icon } from "./ui-icons.js";

const OPP = { name: "Baba Byte", avatar: IMG.avatarBot }; // mirrors director.makeSpec
const BOT_LABEL = { chill: "Chill", sharp: "Sharp", oga: "Oga" };
// Resting hand boxes around the projected hand centres, in units of the slapper↔defender spacing. Measured
// from the stage's sprite bounds (both guards, both cameras, every size); the projector only returns points.
// They keep bursts, stamps and name tags off the hands at any zoom.
const HAND_BOX = {
  defender: { l: 0.54, r: 0.87, t: 0.33, b: 0.34 },
  slapper: { l: 0.81, r: 0.52, t: 0.35, b: 0.31 },
};
// Width / height of each rating stamp image ("Frozen" is the CSS stamp).
const STAMP_ASPECT = { Perfect: 2.16, Great: 1.81, Good: 1.68, Weak: 1.73, Frozen: 2.15 };
const finePointer = () => typeof matchMedia !== "undefined" && matchMedia("(pointer: fine)").matches;
const easeOut = (t) => 1 - Math.pow(1 - t, 3); // TableWorld easeOut (cubic)
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const fmt = (n) => Math.round(n).toLocaleString("en-US");
const pct = (a) => `${Math.round(a * 100)}%`;
const replay = (el, cls) => {
  el.classList.remove(cls);
  void el.offsetWidth; // restart the CSS animation
  el.classList.add(cls);
};

/** Zone edges of the gauge, clipped to [0, 1]. */
function zones(c) {
  const b = (w) => [clamp01(c - w), clamp01(c + w)];
  return { perfect: b(CONFIG.perfectBand), great: b(CONFIG.greatBand), good: b(CONFIG.goodBand) };
}

/** Zone fills (weak track + good/great/perfect bands). */
function zoneFills(c) {
  const z = zones(c);
  const band = (cls, [a, b2]) => h("span", { class: `ui-zone ${cls}`, style: `left:${a * 100}%;width:${(b2 - a) * 100}%` });
  return [h("span", { class: "ui-zone weak" }), band("good", z.good), band("great", z.great), band("perfect", z.perfect)];
}

export class UI {
  constructor(root, { bus, clock }) {
    this.root = root;
    this.bus = bus;
    this.clock = clock;
    this.config = { ...DEFAULT_CONFIG, reducedMotion: clock.reducedMotion };
    this.phase = "setup";
    this.phaseAt = 0;
    this.spec = null;
    this.result = null;
    this.money = null;
    this.demo = null;
    this.record = null;
    this.myScore = null;
    this.oppScore = null;
    this.frozenPos = 0;
    this.balance = null;
    this.coinAnim = null;
    this.projector = null;
    this.tagsDirty = true;
    this.countLabel = "";
    this.timeLeftText = "";
    this.sheetOpen = false;
    this.fxItems = [];
    this.timers = [];

    root.classList.add("app");
    // index.html marks #app polite; we announce through our own region so the ticking gauge stays silent.
    root.setAttribute("aria-live", "off");
    this.build();
    this.listen();
    clock.onTick((now) => this.tick(now));
    clock.onRender((now) => this.render(now));
    this.syncConfig();
    this.enterPhase({ phase: "setup", at: clock.now() });
  }

  // ---------------------------------------------------------------- public API (SPEC §4.2)
  setProjector(fn) {
    this.projector = fn;
    this.tagsDirty = true;
  }

  showNoWebGL(err) {
    const hand = this.config.youAre === "defender" ? this.config.yourHand : this.config.oppHand;
    const key = this.config.guard === "one" ? "guardOne" : "guardTwo";
    this.nogl.replaceChildren(
      h("img", { src: DUEL[hand][key], alt: "The guard pose: hands held out sideways like a blade, fingers pointing at the slapper" }),
      h("p", { class: "heading" }, "3D needs WebGL"),
      h("p", null, "This is the guard pose. The duel, gauge and coins still play below."),
    );
    this.nogl.hidden = false;
    this.frame.classList.add("no-gl");
    if (err) this.nogl.dataset.error = String(err.message || err);
  }

  // ---------------------------------------------------------------- DOM
  build() {
    const bus = this.bus;
    this.stageCanvas = h("canvas", { class: "ui-stage", "aria-label": "3D duel table", role: "img" });

    // HUD -----------------------------------------------------------
    // One master switch for sound effects AND music (the sheet keeps them as separate switches).
    this.soundBtn = h("button", {
      type: "button",
      class: "icon-btn ui-sound",
      "aria-label": "Mute sound and music",
      onclick: () => {
        const on = !!(this.config.sound || this.config.music);
        bus.emit("ui:config", { sound: !on, music: !on });
      },
    });
    this.gearBtn = h("button", { type: "button", class: "icon-btn ui-gear", "aria-label": "Preview controls", "aria-controls": "ui-controls", "aria-expanded": "false", html: icon("settings", 20), onclick: () => this.openSheet(true) });
    this.roundEyebrow = h("div", { class: "ui-round-eyebrow" }, "Preview");
    this.roundTitle = h("span", null, "Slap Time!");
    this.modeTag = h("span", { class: "ui-mode" }, "Stakes");
    this.coinText = h("span", { class: "digits ui-coins-n" }, "1,250");
    this.coinPill = h("span", { class: "pill ui-coins", "aria-label": "Your coins" }, h("i", { class: "coin", vars: { "--s": "1.45rem" } }), this.coinText);
    this.oppName = h("span", { class: "ui-card-name heading" }, OPP.name);
    this.oppSub = h("span", { class: "ui-card-label" }, "Bot · Sharp");
    this.oppAvatar = h("span", { class: "ui-avatar", vars: { "--ring": "#f6c744" } }, h("img", { src: OPP.avatar, alt: "", width: 40, height: 40 }));
    this.youAvatar = h("span", { class: "ui-avatar", vars: { "--ring": "#2ed38f" } }, h("img", { src: IMG.avatarYou, alt: "", width: 40, height: 40 }));
    this.plank = h("h1", { class: "plank title-3d ui-plank" }, "Hold your hands out…");
    this.instr = h("p", { class: "ui-instr" }, "Dodge when the needle hits the green");
    this.demoNote = h("span", { class: "ui-demo-note" });
    this.demoBanner = h(
      "div",
      { class: "ui-demo", hidden: true },
      h("span", { class: "ui-demo-tag" }, "Demo"),
      this.demoNote,
      h("button", { type: "button", class: "ui-demo-stop", onclick: () => bus.emit("ui:stopDemo") }, "Stop"),
    );
    this.hud = h(
      "header",
      { class: "ui-hud" },
      h("div", { class: "ui-hud-bar" }, this.soundBtn, h("div", { class: "wood-tile ui-round" }, this.roundEyebrow, h("div", { class: "ui-round-title" }, this.roundTitle, this.modeTag)), this.gearBtn),
      h(
        "div",
        { class: "ui-score", "aria-label": "Players" },
        h("div", { class: "ui-card you" }, this.youAvatar, h("div", { class: "ui-card-body" }, h("span", { class: "ui-card-label" }, "You"), this.coinPill)),
        h("span", { class: "ui-vs", "aria-hidden": "true" }, "VS"),
        h("div", { class: "ui-card opp" }, this.oppAvatar, h("div", { class: "ui-card-body" }, this.oppName, this.oppSub)),
      ),
      h("div", { class: "ui-titlebox" }, this.plank, this.instr, this.demoBanner),
    );

    // Name tags -------------------------------------------------------
    this.tags = {
      slapper: this.makeTag("slapper"),
      defender: this.makeTag("defender"),
    };

    // FX layer + flash -----------------------------------------------
    this.fx = h("div", { class: "ui-fx", "aria-hidden": "true" });
    this.flash = h("div", { class: "ui-flash", "aria-hidden": "true" });

    // Gauge + action button ------------------------------------------
    this.gaugeTitle = h("span", { class: "eyebrow" }, "Dodge gauge");
    this.gaugeHint = h("span", { class: "ui-gauge-hint" }, finePointer() ? "Click the bar, or press Space" : "Tap the bar or the button");
    this.zoneLayer = h("div", { class: "ui-zones" });
    this.needle = h("span", { class: "ui-needle" });
    this.myMark = h("span", { class: "ui-mark", hidden: true }, h("span", { class: "ui-mark-chip" }));
    this.countEl = h("span", { class: "ui-count", hidden: true });
    this.track = h("div", { class: "ui-track" }, this.zoneLayer, this.myMark, this.needle);
    this.gauge = h("div", { class: "ui-gauge", "aria-hidden": "true", onpointerdown: (e) => this.pointerPress(e) }, this.track, this.countEl);
    this.labels = h("div", { class: "ui-labels", "aria-hidden": "true" });
    this.oppLabel = h("span", { class: "ui-opp-label" }, "Baba Byte’s gauge");
    this.oppNeedle = h("span", { class: "ui-opp-needle" });
    this.oppMark = h("span", { class: "ui-opp-mark", hidden: true });
    this.oppZones = h("div", { class: "ui-zones dim" });
    this.timeLeft = h("span", { class: "ui-time digits" }, "2.5s");
    this.actionImg = h("img", { class: "ui-action-img", alt: "", src: DUEL.classic.guardTwo });
    this.actionLabel = h("span", { class: "ui-action-label" }, "DODGE!");
    this.actionSub = h("span", { class: "sub ui-action-sub" }, "Get ready…");
    this.action = h(
      "button",
      { type: "button", class: "btn3d blue xl ui-action", "aria-describedby": "ui-action-sub", onpointerdown: (e) => this.pointerPress(e), onclick: (e) => e.detail === 0 && this.press(), onkeydown: (e) => this.actionKey(e) },
      this.actionImg,
      h("span", { class: "ui-action-text" }, this.actionLabel, this.actionSub),
    );
    this.actionSub.id = "ui-action-sub";
    this.bottom = h(
      "section",
      { class: "ui-bottom", "aria-label": "Timing gauge" },
      h("div", { class: "ui-gauge-head" }, this.gaugeTitle, this.gaugeHint),
      this.gauge,
      this.labels,
      // The inner track carries the same inset as the zones, so the needle and marker sit on the zone scale.
      h("div", { class: "ui-opp", "aria-hidden": "true" }, this.oppLabel, h("div", { class: "ui-opp-bar" }, h("div", { class: "ui-opp-track" }, this.oppZones, this.oppMark, this.oppNeedle)), this.timeLeft),
      this.action,
    );

    // Result panel ---------------------------------------------------
    this.resultEl = h("section", { class: "panel ui-result", "aria-label": "Duel result", hidden: true });

    // Setup card -----------------------------------------------------
    this.setupSegs = [segmented("youAre", bus, { compact: true }), segmented("guard", bus, { compact: true })];
    this.startBtn = h("button", { type: "button", class: "btn3d yellow", html: `${icon("bolt", 22)}<span>Start duel</span>`, onclick: () => bus.emit("ui:start") });
    this.setupEl = h(
      "section",
      { class: "panel ui-setup", "aria-label": "Slap Duel setup" },
      h("div", { class: "eyebrow" }, "Preview · Slap Duel"),
      h("h2", { class: "title-3d gold ui-setup-title" }, "Slap Duel"),
      h("p", { class: "ui-setup-line" }, "Loser holds their hands out. Winner slaps. Both race the gauge."),
      h("div", { class: "ui-setup-segs" }, this.setupSegs.map((s) => s.el)),
      h("div", { class: "ui-setup-btns" }, this.startBtn, h("button", { type: "button", class: "btn3d blue", html: `${icon("eye", 22)}<span>Watch demo</span>`, onclick: () => bus.emit("ui:demo") })),
    );

    // No-WebGL fallback ------------------------------------------------
    this.nogl = h("div", { class: "ui-nogl", hidden: true });

    // Frame ------------------------------------------------------------
    this.frame = h(
      "main",
      { class: "ui-frame", "aria-label": "Slap Duel" },
      this.stageCanvas,
      this.nogl,
      this.tags.slapper.el,
      this.tags.defender.el,
      this.fx,
      this.hud,
      this.bottom,
      this.resultEl,
      this.setupEl,
      this.flash,
    );

    // Controls (column >= 960px, bottom sheet below) -------------------
    this.controls = buildControls(bus, { onClose: () => this.openSheet(false) });
    this.scrim = h("div", { class: "ui-scrim", "aria-hidden": "true", onclick: () => this.openSheet(false) });

    this.live = h("div", { class: "sr-only", role: "status", "aria-live": "polite" });
    this.shell = h("div", { class: "ui-shell adire" }, this.frame, this.scrim, this.controls.el);
    this.root.append(this.shell, this.live);

    new ResizeObserver(() => {
      this.tagsDirty = true;
      this.layoutLabels();
    }).observe(this.frame);
    // At >= 960px the sheet becomes the side column: drop the modal state if it was open.
    const wide = typeof matchMedia !== "undefined" ? matchMedia("(min-width: 960px)") : null;
    wide?.addEventListener?.("change", (e) => e.matches && this.openSheet(false));
    window.addEventListener("keydown", (e) => this.onKey(e));
    window.addEventListener("keydown", () => (this.lastInput = "key"), true);
    window.addEventListener("pointerdown", () => (this.lastInput = "pointer"), true);
  }

  makeTag(role) {
    const who = h("span", { class: "ui-tag-who" });
    const name = h("b", { class: "ui-tag-name" });
    const stat = h("span", { class: "ui-tag-stat digits" });
    const el = h("div", { class: `ui-tag ${role}`, "aria-hidden": "true" }, who, h("span", { class: "ui-tag-main" }, h("i", { class: "ui-tag-dot" }), name, stat));
    return { el, who, name, stat };
  }

  // ---------------------------------------------------------------- bus
  listen() {
    const on = (t, fn) => this.bus.on(t, fn.bind(this));
    on("duel:config", (cfg) => {
      this.config = { ...cfg };
      this.syncConfig();
      this.tagsUntil = this.clock.now() + 900; // the stage eases its camera/hands for a while: keep the tags on them
    });
    on("duel:wallet", this.onWallet);
    on("duel:phase", (p) => this.enterPhase(p));
    on("duel:press", this.onPress);
    on("duel:early", this.onEarly);
    on("duel:resolved", ({ result, money, spec }) => {
      this.result = result;
      this.money = money;
      this.spec = spec;
    });
    on("duel:beat", this.onBeat);
    on("duel:demoDone", () => {
      this.demo = null;
      this.demoBanner.hidden = true;
      if (this.phase === "result") this.buildResult(false);
      this.announce("Demo finished.");
    });
  }

  syncConfig() {
    const c = this.config;
    this.root.classList.toggle("reduced-motion", !!c.reducedMotion);
    const audible = !!(c.sound || c.music);
    this.soundBtn.innerHTML = icon(audible ? "sound" : "mute", 20);
    this.soundBtn.setAttribute("aria-label", audible ? "Mute sound and music" : "Unmute sound and music");
    this.controls.sync(c);
    this.setupSegs.forEach((s) => s.sync(c));
    this.oppSub.textContent = `Bot · ${BOT_LABEL[c.bot] || c.bot}`;
    if (!this.spec || this.phase === "setup") this.modeTag.textContent = c.stakes ? "Stakes" : "Practice";
    this.modeTag.classList.toggle("practice", !(this.spec && this.phase !== "setup" ? this.spec.stakes : c.stakes));
    this.updateRoleViews();
  }

  // People in the duel: from the spec during a duel, from config in setup.
  roles() {
    if (this.spec && this.phase !== "setup") return { slapper: this.spec.slapper, defender: this.spec.defender, you: this.spec.you };
    const c = this.config;
    const fill = (who, hand) => ({ who, name: who === "you" ? "You" : OPP.name, hand, handName: HANDS[hand].name, tier: HANDS[hand].tier, power: HANDS[hand].power, guard: HANDS[hand].guard });
    const you = fill("you", c.yourHand);
    const opp = fill("opp", c.oppHand);
    return c.youAre === "slapper" ? { slapper: you, defender: opp, you: "slapper" } : { slapper: opp, defender: you, you: "defender" };
  }

  updateRoleViews() {
    const r = this.roles();
    for (const role of ["slapper", "defender"]) {
      const p = r[role];
      const t = this.tags[role];
      t.who.textContent = `${p.who === "you" ? "You" : p.name} · ${role === "slapper" ? "Slapper" : "Defender"}`;
      t.name.textContent = p.handName;
      t.stat.textContent = role === "slapper" ? `Power ${p.power.toFixed(2)}×` : `Guard ${p.guard.toFixed(2)}×`;
      t.el.style.setProperty("--tier", TIER_COLORS[p.tier]);
      t.el.classList.toggle("is-you", p.who === "you");
    }
    const youSlap = r.you === "slapper";
    const mine = youSlap ? r.slapper : r.defender;
    const guardKey = this.config.guard === "one" ? "guardOne" : "guardTwo";
    this.actionImg.src = youSlap ? DUEL[mine.hand].slapSide : DUEL[mine.hand][guardKey];
    this.action.classList.toggle("coral", youSlap);
    this.action.classList.toggle("blue", !youSlap);
    this.action.classList.toggle("is-dodge", !youSlap);
    if (!this.myScore && !this.action.classList.contains("is-early")) this.actionLabel.textContent = youSlap ? "SLAP!" : "DODGE!";
    this.action.setAttribute("aria-label", youSlap ? "Slap" : "Dodge");
    this.gaugeTitle.textContent = youSlap ? "Your gauge" : "Dodge gauge";
    this.tagsDirty = true;
  }

  // ---------------------------------------------------------------- phases
  enterPhase(p) {
    const prev = this.phase;
    this.phase = p.phase;
    this.phaseAt = p.at;
    if (p.spec !== undefined) this.spec = p.spec;
    this.result = p.result ?? null;
    this.money = p.money ?? null;
    this.demo = p.demo ?? null;
    if (p.record) this.record = p.record;
    this.frame.dataset.phase = p.phase;
    const r = this.roles();
    const youSlap = r.you === "slapper";

    this.setupEl.hidden = p.phase !== "setup";
    this.bottom.hidden = !["intro", "live", "resolve"].includes(p.phase);
    this.resultEl.hidden = p.phase !== "result";
    const titled = ["intro", "live", "resolve"].includes(p.phase);
    this.plank.hidden = !titled;
    this.instr.hidden = !titled || !!this.demo;
    this.demoBanner.hidden = !this.demo || p.phase === "result" || p.phase === "setup";
    if (this.demo) this.demoNote.textContent = `${this.demo.index + 1}/${this.demo.total} · ${this.demo.note}`;

    // Round chip
    if (p.phase === "setup") {
      this.roundEyebrow.textContent = "Preview · setup";
      this.roundTitle.textContent = "Slap Time!";
      this.modeTag.textContent = this.config.stakes ? "Stakes" : "Practice";
      this.modeTag.classList.toggle("practice", !this.config.stakes);
    } else if (this.spec) {
      this.roundEyebrow.textContent = `Round ${this.spec.round} · ${youSlap ? "You won" : "You lost"}`;
      this.roundTitle.textContent = "Slap Time!";
      this.modeTag.textContent = this.spec.stakes ? "Stakes" : "Practice";
      this.modeTag.classList.toggle("practice", !this.spec.stakes);
    }

    if (p.phase === "setup") {
      this.clearFx();
      this.cancelTimers();
      this.myScore = this.oppScore = null;
      this.updateRoleViews();
      this.showTags(true);
    }
    if (p.phase === "intro") {
      this.clearFx();
      this.cancelTimers();
      this.myScore = this.oppScore = null;
      this.resetGauge();
      this.coinPill.classList.remove("hurt");
      this.updateRoleViews();
      this.plank.textContent = youSlap ? "Oya, slap am!" : "Hold your hands out…";
      this.plank.classList.toggle("gold", youSlap);
      replay(this.plank, "anim-pop");
      this.instr.textContent = youSlap ? "Slap when the needle hits the green" : "Dodge when the needle hits the green";
      this.oppLabel.textContent = `${(youSlap ? r.defender : r.slapper).name}’s gauge`;
      this.setAction("armed", "Get ready…");
      this.gaugeHint.textContent = finePointer() ? "Click the bar, or press Space" : "Tap the bar or the button";
      this.gaugeHint.hidden = !!this.demo;
      this.showTags(true);
      this.announce(youSlap ? "Get ready to slap." : "Get ready to dodge.");
    }
    if (p.phase === "live") {
      this.bottom.classList.remove("is-intro");
      // In the demo the presses are scripted: the button must not pulse as if it took input.
      if (!this.myScore) this.setAction(this.demo ? "demo" : "live", this.demo ? "Demo · scripted press" : youSlap ? "Stop the needle in the green" : "Pull back in the green");
    }
    if (p.phase === "resolve") {
      this.frozenPos = this.spec ? gaugePosition(p.at, this.spec.startsAt, this.spec.periodMs) : 0;
      this.bottom.classList.add("is-done");
      if (!this.myScore) this.setAction("done", "Too slow: frozen");
      this.showTags(false);
    }
    if (p.phase === "result") {
      this.showTags(false);
      this.buildResult();
      this.settleFx();
      const keyboard = this.lastInput === "key" && (document.activeElement === document.body || document.activeElement === this.action);
      if (keyboard && !this.demo) this.resultEl.querySelector(".ui-next")?.focus({ preventScroll: true });
    }
    if (prev === "result" && p.phase !== "result" && this.resultEl.contains(document.activeElement)) this.frame.focus?.();
    this.tagsDirty = true;
  }

  resetGauge() {
    const s = this.spec;
    this.zoneLayer.replaceChildren(...zoneFills(s.zoneCenter));
    this.oppZones.replaceChildren(...zoneFills(s.zoneCenter));
    this.myMark.hidden = true;
    this.oppMark.hidden = true;
    this.bottom.classList.add("is-intro");
    this.bottom.classList.remove("is-done", "is-pressed");
    this.countLabel = "";
    this.layoutLabels();
  }

  /**
   * Zone labels under the bar: all seven (Weak Good Great Perfect Great Good Weak), coloured like their zones.
   * Each wants the centre of its zone; labels that would touch are merged into clusters that sit centred on
   * their wanted spots (1D label relaxation), clamped to the bar, so nothing hides and nothing overlaps.
   */
  layoutLabels() {
    if (!this.spec || this.bottom.hidden) return;
    const z = zones(this.spec.zoneCenter);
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
        i = Math.max(0, i - 1); // the merged cluster may now touch its left neighbour
      } else i++;
    }
    for (const g of groups) g.forEach((it, i) => (it.el.style.left = `${g.left + g.offs[i]}px`));
  }

  setAction(state, sub) {
    const a = this.action;
    a.classList.remove("is-armed", "is-live", "is-demo", "is-locked", "is-done");
    a.classList.add(`is-${state}`);
    a.disabled = state === "locked" || state === "done";
    if (state === "armed" || state === "demo") a.setAttribute("aria-disabled", "true");
    else a.removeAttribute("aria-disabled");
    if (sub != null) this.actionSub.textContent = sub;
    if (state !== "locked") this.actionLabel.textContent = this.roles().you === "slapper" ? "SLAP!" : "DODGE!";
  }

  // ---------------------------------------------------------------- input
  press() {
    if (this.demo) return; // scripted duel: the director ignores human presses
    if (this.phase === "intro" || this.phase === "live") this.bus.emit("ui:press");
  }
  pointerPress(e) {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    this.press();
  }
  actionKey(e) {
    if ((e.key === " " || e.key === "Enter") && !e.repeat) {
      e.preventDefault(); // fire on keydown (no keyup lag for a timing game)
      this.press();
    }
  }
  onKey(e) {
    if (e.key === "Escape" && this.sheetOpen) return this.openSheet(false);
    const isPress = e.key === " " || e.key === "Enter";
    if (!isPress || e.repeat || e.altKey || e.ctrlKey || e.metaKey || this.sheetOpen) return;
    if (e.target.closest?.("button, a, input, select, textarea, [role=button], [role=switch]")) return;
    if (this.phase === "intro" || this.phase === "live") {
      e.preventDefault();
      this.press();
    } else if (this.phase === "result" && !this.demo) {
      e.preventDefault();
      this.bus.emit("ui:next");
    } else if (this.phase === "setup") {
      e.preventDefault();
      this.bus.emit("ui:start");
    }
  }

  /** Bottom sheet (< 960px). Modal while open: the game frame is inert and the sheet is a labelled dialog. */
  openSheet(open) {
    if (open === this.sheetOpen) return;
    this.sheetOpen = open;
    const el = this.controls.el;
    el.classList.toggle("open", open);
    this.scrim.classList.toggle("open", open);
    this.gearBtn.setAttribute("aria-expanded", String(open));
    if (open) {
      el.setAttribute("role", "dialog");
      el.setAttribute("aria-modal", "true");
      el.setAttribute("aria-labelledby", "ui-controls-title");
      el.removeAttribute("aria-label");
      this.controls.reveal();
      this.focusSheet();
      this.frame.inert = true;
    } else {
      el.removeAttribute("role");
      el.removeAttribute("aria-modal");
      el.removeAttribute("aria-labelledby");
      el.setAttribute("aria-label", "Preview controls");
      const hadFocus = el.contains(document.activeElement) || document.activeElement === document.body;
      this.frame.inert = false;
      if (hadFocus) this.gearBtn.focus({ preventScroll: true });
    }
  }
  /** Focus the sheet's close button; if the sheet is not visible yet (mid-transition), retry on the next tick. */
  focusSheet(tries = 6) {
    const btn = this.controls.closeBtn;
    btn.focus({ preventScroll: true });
    if (document.activeElement !== btn && tries > 0 && this.sheetOpen) this.later(1, () => this.focusSheet(tries - 1), "sheetFocus");
  }

  // ---------------------------------------------------------------- duel events
  onWallet({ balance, delta, record }) {
    if (record) this.record = record;
    this.controls.setBalance(balance);
    this.coinPill.setAttribute("aria-label", `Your coins: ${fmt(balance)}`);
    if (this.balance == null) {
      this.balance = balance;
      this.coinText.textContent = fmt(balance);
      return;
    }
    const from = this.coinAnim ? this.coinAnim.value : this.balance;
    this.balance = balance;
    if (from === balance) return;
    // Count toward the new value like the app's useCountUp (easeOut cubic, 800 ms), on the clock.
    this.coinAnim = { from, to: balance, t0: this.clock.now(), dur: this.config.reducedMotion ? 1 : 800, value: from };
    if (delta < 0) {
      this.coinPill.classList.add("hurt");
      if (!this.config.reducedMotion) replay(this.coinPill, "anim-shake");
      this.later(900, () => this.coinPill.classList.remove("hurt"));
    }
  }

  onPress({ who, score }) {
    if (who === "you") {
      this.myScore = score;
      const col = RATING_COLORS[score.rating];
      this.myMark.hidden = false;
      this.myMark.style.left = `${score.position * 100}%`;
      this.myMark.style.setProperty("--c", col);
      const chip = this.myMark.firstChild;
      chip.textContent = score.rating;
      chip.style.translate = `${score.position > 0.82 ? -88 : score.position < 0.18 ? -12 : -50}% 0`;
      replay(chip, "anim-pop");
      this.bottom.classList.add("is-pressed");
      this.action.classList.remove("is-early");
      this.setAction("locked", `${score.rating} · ${pct(score.accuracy)}`);
      this.actionLabel.textContent = "LOCKED!";
      this.announce(`Locked in: ${score.rating}, ${pct(score.accuracy)}.`);
    } else {
      this.oppScore = score;
      this.oppMark.hidden = false;
      this.oppMark.style.left = `${score.position * 100}%`;
      replay(this.oppMark, "anim-pop");
    }
  }

  onEarly() {
    if (this.myScore) return;
    this.action.classList.add("is-early");
    replay(this.action, "anim-shake");
    this.actionLabel.textContent = "Wait for it…";
    this.cancelTimer("early");
    this.later(
      750,
      () => {
        this.action.classList.remove("is-early");
        if (!this.myScore) this.actionLabel.textContent = this.roles().you === "slapper" ? "SLAP!" : "DODGE!";
      },
      "early",
    );
  }

  onBeat(b) {
    const reduced = this.config.reducedMotion;
    const W = this.frame.clientWidth;
    if (b.name === "impact" && b.kind && b.kind !== "none") {
      // Bursts never sit on the hands: the squash, red tint, recoil and wobble must read. ~0.36W like the
      // mockup's PAH!, smaller "pap!" for a glance, a wide WHIFF! swoosh for a dodge.
      const size = Math.min(W * 0.36, 160);
      const spec = { hit: [size, 1, pahBurst], glance: [size * 0.66, 1, papBurst], whiff: [Math.min(W * 0.48, 210), 2, whiffBurst] }[b.kind];
      if (spec) {
        const [w, aspect, make] = spec;
        const c = this.burstPlace(b.kind, w, aspect);
        this.addFx(make(this.fx, c.x, c.y, c.w), "burst");
        // Fade well before settle so the recoil and wobble play out in the clear.
        this.later(450, () => this.fxItems.forEach((f) => f.kind === "burst" && f.el.classList.add("ui-fade")), "burstFade");
      }
      if (b.kind === "hit" && !reduced) {
        replay(this.flash, "go");
        replay(this.hud, "anim-shake");
      }
    }
    if (b.name === "stamp") {
      this.stampRole = b.role;
      this.stampRating = b.rating;
      const pos = this.stampPos(b.role, b.rating);
      this.stampEl = this.addFx(ratingStamp(this.fx, pos.x, pos.y, pos.w, b.rating), "stamp");
      this.stamp = pos;
    }
    if (b.name === "coins") {
      const practice = !this.money?.stakes;
      const amount = practice ? b.wouldDebit : b.amount;
      const from = this.coinsFrom(b.youPay);
      this.chipEl = this.addFx(coinChip(this.fx, from, (cw) => this.chipPos(cw), { amount, practice, reduced, scale: this.chipScale() }), "chip");
    }
    // The outcome and coins are announced once, with the result panel (buildResult).
  }

  /**
   * Where a resolve burst goes (centre + width), never on the hands.
   * - Hit / glance: on the empty table under the guard, right of the rating stamp (which sits under the slapper).
   *   If that strip is too short (short phones) it goes above the guard instead, whichever has more room, and
   *   shrinks to fit.
   * - Whiff: on the slapper's side at hand height, where the swing came from, clear of the swing path.
   */
  burstPlace(kind, w, aspect) {
    const W = this.frame.clientWidth;
    const hs = this.hands();
    const G = this.handBox("defender", hs);
    const p = this.project("contact") || { x: G.left + hs.sp * 0.1, y: (G.top + G.bottom) / 2 };
    const top = this.fxTop();
    const bottom = this.bandBottom() - 8;
    const clampX = (x, bw) => Math.min(Math.max(x, bw / 2 + 6), W - bw / 2 - 6);
    if (kind === "whiff") {
      const h = w / aspect;
      const y = Math.min(Math.max(p.y - h * 0.35, top + h / 2), bottom - h / 2);
      return { x: clampX(p.x - hs.sp * 0.6 - w / 2, w), y, w };
    }
    const recoil = hs.sp * 0.08; // a hit pushes the guard right and down
    const st = this.stampPos("slapper", this.result?.slapper?.rating);
    const rooms = { below: bottom - G.bottom - recoil, above: G.top + hs.sp * 0.04 - top };
    const h0 = w / aspect;
    const side = rooms.below >= h0 * 0.92 ? "below" : rooms.above > rooms.below ? "above" : "below";
    w *= Math.min(1, Math.max(0.62, rooms[side] / h0));
    const h = w / aspect;
    if (side === "below") {
      const y = Math.min(G.bottom + recoil + h / 2, bottom - h / 2);
      return { x: clampX(Math.max(p.x + w * 0.1, st.x + st.w / 2 + w / 2 + 6), w), y, w };
    }
    // Above the guard, up and right: the slapper lifts away to the left.
    return { x: clampX(p.x + w * 0.15, w), y: Math.max(top + h / 2, G.top + hs.sp * 0.04 - h / 2), w };
  }

  /** Resting hand centres and their spacing (frame px); the stage's usual layout when nothing projects. */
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

  /**
   * Rating stamp: low in the free band, under the side whose timing decided it, sized to fit between that hand
   * and whatever bottom UI is showing. `fits` is false when even the smallest stamp would cover the hand.
   */
  stampPos(role, rating) {
    const W = this.frame.clientWidth;
    const bandBottom = this.bandBottom();
    const side = role === "defender" ? "right" : "left";
    const box = this.handBox(side === "left" ? "slapper" : "defender");
    const k = 1 / (STAMP_ASPECT[rating] || 2) + 0.1; // height / width, incl. the -8° tilt
    const room = bandBottom - 10 - (box.bottom + 4);
    const w = Math.max(Math.min(W * 0.44, 190, room / k), W * 0.28);
    const hgt = w * k;
    const x = side === "left" ? 14 + w / 2 : W - 14 - w / 2;
    return { x, y: bandBottom - 10 - hgt / 2, w, h: hgt, side, fits: room >= hgt - 8 };
  }
  /** The coin chip shrinks with the stamp (a small stamp beside a full-size chip looks lopsided). */
  chipScale() {
    const W = this.frame.clientWidth;
    const st = this.stamp || this.stampPos(this.stampRole || "slapper", this.stampRating);
    return +Math.min(1, Math.max(0.72, st.w / Math.min(W * 0.44, 190))).toFixed(3);
  }
  /** Coin chip beside the stamp (measured width: the Practice chip is much wider than "−24"). */
  chipPos(cw) {
    const W = this.frame.clientWidth;
    const st = this.stamp || this.stampPos(this.stampRole || "slapper", this.stampRating);
    const x = st.side === "left" ? Math.min(W - cw / 2 - 10, st.x + st.w / 2 + cw / 2 - 2) : Math.max(cw / 2 + 10, st.x - st.w / 2 - cw / 2 + 2);
    return { x, y: st.y + 4 };
  }
  coinsFrom(youPay) {
    const fr = this.frame.getBoundingClientRect();
    const el = youPay ? this.coinPill : this.oppAvatar;
    const r = el.getBoundingClientRect();
    return { x: r.left - fr.left + r.width / 2, y: r.top - fr.top + r.height / 2 };
  }

  /** Top of the space resolve FX may use: under the plank (the instruction line fades out) or the demo banner. */
  fxTop() {
    const els = [this.hud.querySelector(".ui-score"), this.plank, this.demoBanner].filter((e) => !e.hidden && e.offsetParent);
    return Math.max(0, ...els.map((e) => this.offsetIn(e) + e.offsetHeight)) + 6;
  }

  /** Bottom edge (frame px) of the free middle band: top of whatever bottom UI is showing. */
  bandBottom() {
    const el = !this.resultEl.hidden ? this.resultEl : !this.setupEl.hidden ? this.setupEl : !this.bottom.hidden ? this.bottom : null;
    if (!el) return this.frame.clientHeight * 0.68;
    return this.offsetIn(el) + (el === this.bottom ? 16 : 0);
  }
  bandTop() {
    const els = [this.hud.querySelector(".ui-score"), this.plank, this.instr, this.demoBanner].filter((e) => !e.hidden && e.offsetParent);
    return Math.max(0, ...els.map((e) => this.offsetIn(e) + e.offsetHeight));
  }
  /** Layout y of an element inside the frame (ignores CSS transforms such as entry animations). */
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
  /**
   * When the result panel slides up, lift the stamp and chip so they sit just above it (shrinking the stamp if
   * needed). On short frames there is no room above the panel without covering the hands: they fade out, and
   * the panel header carries the same news (title, coin chip, rating chips).
   */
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
  buildResult(animate = true) {
    const { spec, result, money } = this;
    if (!spec || !result) return this.resultEl.replaceChildren();
    const youSlap = spec.you === "slapper";
    const opp = youSlap ? spec.defender : spec.slapper;
    const o = result.outcome;
    const above = this.config.slapFrom === "above";
    const T = {
      Hit: ["PAH! Slap landed", "coral", youSlap ? "You landed it! Your timing beat theirs." : `${opp.name} got you. Their timing beat yours.`],
      Glancing: ["Glancing blow", "gold", "Too close to call: the slap only brushed. Half power."],
      Dodged: ["WHIFF! Dodged", "blue", youSlap ? `${opp.name} dodged. Your ${spec.slapper.handName} ${above ? "hit the table" : "hit air"}.` : `You dodged! Their ${spec.slapper.handName} ${above ? "hit the table" : "hit air"}.`],
      NoSlap: ["No slap", "", youSlap ? "You froze. The gauge ran out." : `${opp.name} froze. You’re safe this round.`],
    }[o];
    const coinsLost = o === "Hit" || o === "Glancing" ? (money.stakes ? money.debit : money.wouldDebit) : 0;
    const side =
      coinsLost > 0
        ? h("span", { class: `ui-res-coins${money.stakes ? "" : " practice"}` }, h("i", { class: "coin", vars: { "--s": "1.3rem" } }), money.stakes ? `−${coinsLost}` : `Practice`)
        : h("span", { class: "ui-res-zero heading" }, "0 coins lost");

    const winner = o === "Hit" ? "slapper" : o === "Dodged" || o === "NoSlap" ? "defender" : null;
    const row = (role) => {
      const p = spec[role];
      const s = result[role];
      const col = RATING_COLORS[s.rating];
      const track = h("span", { class: "ui-mini-track" }, h("span", { class: "ui-zones" }, zoneFills(spec.zoneCenter)));
      if (s.position != null) track.append(h("span", { class: "ui-mini-mark", style: `left:${s.position * 100}%`, vars: { "--c": col } }));
      const bar = h("span", { class: "ui-mini" }, track);
      return h(
        "div",
        { class: `ui-row${winner === role ? " won" : ""}` },
        h("span", { class: "ui-avatar sm", vars: { "--ring": p.who === "you" ? "#2ed38f" : "#f6c744" } }, h("img", { src: p.who === "you" ? IMG.avatarYou : p.avatar || OPP.avatar, alt: "", width: 28, height: 28 })),
        h("span", { class: "ui-row-who" }, h("b", null, p.who === "you" ? "You" : p.name), h("small", null, role === "slapper" ? "Slapper" : "Defender")),
        h("b", { class: "ui-row-acc digits" }, s.position == null ? "–" : pct(s.accuracy)),
        h("span", { class: "ui-chip-rating", vars: { "--c": col } }, s.rating),
        bar,
      );
    };

    const f = money.formula;
    const tok = (v, label, cls = "") => h("span", { class: `ui-tok ${cls}` }, h("b", { class: "digits" }, v), h("small", null, label));
    const op = (s) => h("span", { class: "ui-op" }, s);
    const formula = h(
      "div",
      { class: "ui-formula", "aria-label": `Base ${f.base} times intensity ${f.intensity.toFixed(2)} times power ${f.power.toFixed(2)} divided by guard ${f.guard.toFixed(2)} equals ${money.rounded} coins` },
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
      protectedFloor: `Capped to ${money.wouldDebit}: duels never take your last ${CONFIG.protectedFloor} coins.`,
      perDuelCap: `Capped to ${money.wouldDebit}: at most ${CONFIG.perDuelCap} coins per duel.`,
      dailyLossCap: `Capped to ${money.wouldDebit}: at most ${CONFIG.dailyLossCap} coins lost a day.`,
    };
    const landed = o === "Hit" || o === "Glancing";
    if (landed && money.limitedBy) notes.push(h("span", { class: "ui-note cap" }, capText[money.limitedBy]));
    if (coinsLost > 0) {
      const payer = money.youPay ? "You lose" : `${spec.defender.name} loses`;
      notes.push(money.stakes ? h("span", { class: "ui-note" }, `${payer} ${coinsLost}. Burned, not paid to the winner.`) : h("span", { class: "ui-note" }, `Practice · would be −${coinsLost}. No coins move.`));
    } else if (!landed) notes.push(h("span", { class: "ui-note" }, o === "Dodged" ? "Dodged: intensity 0, nobody pays." : "No press, no slap: nobody pays."));

    const rec = this.record || { landed: 0, taken: 0, dodges: 0, whiffs: 0, coinsBurned: 0 };
    const stat = (n, label) => h("span", { class: "ui-stat" }, h("b", { class: "digits" }, String(n)), h("small", null, label));
    const record = h(
      "div",
      { class: "ui-record", role: "group", "aria-label": "Slap record this match" },
      h("span", { class: "ui-record-title" }, "Slap", h("br"), "record"),
      stat(rec.landed, "landed"),
      stat(rec.taken, "taken"),
      stat(rec.dodges, "dodges"),
      stat(rec.whiffs, "whiffs"),
      stat(rec.coinsBurned, "burned"),
    );

    const actions = this.demo
      ? h(
          "div",
          { class: "ui-res-demo" },
          h("span", { class: "ui-demo-tag" }, `Demo ${this.demo.index + 1}/${this.demo.total}`),
          h("span", { class: "ui-res-demo-note" }, this.demo.index + 1 < this.demo.total ? `${this.demo.note} · next duel coming…` : `${this.demo.note} · last one`),
          h("button", { type: "button", class: "btn3d dark sm", onclick: () => this.bus.emit("ui:stopDemo") }, "Stop demo"),
        )
      : h(
          "div",
          { class: "ui-res-actions" },
          h("button", { type: "button", class: "btn3d yellow sm ui-next", onclick: () => this.bus.emit("ui:next") }, "Next round ›"),
          h("button", { type: "button", class: "btn3d blue sm", html: `${icon("refresh", 18)}<span>Swap roles</span>`, onclick: () => this.bus.emit("ui:swap") }),
          h("button", { type: "button", class: "btn3d dark sm", html: `${icon("grid", 18)}<span>Setup</span>`, onclick: () => this.bus.emit("ui:setup") }),
        );

    this.resultEl.replaceChildren(
      h("div", { class: "ui-res-head" }, h("h2", { class: `title-3d ${T[1]} ui-res-title` }, T[0]), side),
      h("p", { class: "ui-res-sub" }, T[2]),
      h("div", { class: "ui-rows" }, row("slapper"), row("defender")),
      h("div", { class: "ui-calc" }, formula, h("div", { class: "ui-notes" }, notes)),
      record,
      actions,
    );
    if (!animate) return;
    replay(this.resultEl, "anim-bounce-in");
    // The one outcome announcement (stamp and coin beats stay silent): outcome, deciding rating, coins.
    const decisive = o === "Dodged" ? result.defender : result.slapper;
    const payer = money.youPay ? "You lose" : `${spec.defender.name} loses`;
    const coinsText = coinsLost > 0 ? (money.stakes ? `${payer} ${coinsLost} coins, burned.` : `Practice: would be ${coinsLost} coins.`) : "No coins lost.";
    this.announce(`${T[0]}: ${decisive.rating}. ${T[2]} ${coinsText}`);
  }

  // ---------------------------------------------------------------- clock
  tick(now) {
    // Coin count-up / count-down.
    const a = this.coinAnim;
    if (a) {
      const k = clamp01((now - a.t0) / a.dur);
      a.value = Math.round(a.from + (a.to - a.from) * easeOut(k));
      this.coinText.textContent = fmt(a.value);
      if (k >= 1) this.coinAnim = null;
    }
    // Intro 3-2-1 and GO!
    let label = "";
    if (this.phase === "intro") label = String(Math.max(1, 3 - Math.floor((now - this.phaseAt) / (TIMING.introMs / 3))));
    else if (this.phase === "live" && now - this.phaseAt < 420) label = "GO!";
    if (label !== this.countLabel) {
      this.countLabel = label;
      this.countEl.hidden = !label;
      if (label) {
        this.countEl.textContent = label;
        this.countEl.classList.toggle("go", label === "GO!");
        replay(this.countEl, "anim-pop");
      }
    }
    // Time left on the opponent's bar.
    if (this.spec && !this.bottom.hidden) {
      const end = this.spec.startsAt + this.spec.windowMs;
      const t = this.phase === "intro" ? this.spec.windowMs : this.phase === "live" ? Math.max(0, end - now) : Math.max(0, end - this.phaseAt);
      const text = `${(t / 1000).toFixed(1)}s`;
      if (text !== this.timeLeftText) this.timeLeft.textContent = this.timeLeftText = text;
    }
    if (this.tagsDirty || now < (this.tagsUntil || 0)) this.placeTags();
    for (const tm of this.timers) if (!tm.done && now >= tm.at) (tm.done = true), tm.fn();
    if (this.timers.length && this.timers.every((t) => t.done)) this.timers = [];
  }

  render(now) {
    if (this.spec && !this.bottom.hidden) {
      const pos = this.phase === "live" ? gaugePosition(now, this.spec.startsAt, this.spec.periodMs) : this.phase === "intro" ? 0 : this.frozenPos;
      const left = `${(pos * 100).toFixed(3)}%`;
      this.needle.style.left = left;
      this.oppNeedle.style.left = left;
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
  /**
   * Name tags next to their hands: the defender's just above the guard, the slapper's just under its resting
   * hand (it winds up above that). x and y follow the projector; both stay inside the free band.
   */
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
    this.tagsDirty = !this.projOk && !!this.projector; // keep trying until the stage can project
  }

  announce(text) {
    this.live.textContent = "";
    this.live.textContent = text;
  }
}
