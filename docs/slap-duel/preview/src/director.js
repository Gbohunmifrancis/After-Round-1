// The duel state machine. Owns the rules, the timeline and the scripted demo; talks to everything else
// only through the bus (SPEC.md §5). No DOM, no three.js.
import { HANDS, IMG } from "./assets.js";
import * as R from "./rules.js";

export const DEFAULT_CONFIG = Object.freeze({
  youAre: "defender", // "defender" (you lost the round, you hold out your hands) | "slapper"
  guard: "two", // "two" = both hands pressed palm to palm (prayer), "one" = a single blade hand like the photo
  slapFrom: "side", // "side" = palm swings in and smacks the back of the hand | "above" = palm comes down on the top edge
  camera: "table", // "table" = the match camera from the app (TableWorld) | "close" = lower and tighter on the hands
  yourHand: "classic",
  oppHand: "durbar-royal",
  bot: "sharp", // "chill" | "sharp" | "oga"
  stakes: true, // true = coins are debited (with caps), false = Practice
  sound: true,
  music: true,
  reducedMotion: false,
});

const START_BALANCE = 1250;
const PHASES = ["setup", "intro", "live", "resolve", "result"];

// Scripted demo: one of each outcome, then a big Perfect. Accuracies are hit exactly via pressTimeForAccuracy.
export const DEMO_SCRIPT = [
  { youAre: "defender", slapper: 0.97, defender: 0.52, note: "Perfect slap lands" },
  { youAre: "defender", slapper: 0.6, defender: 0.93, note: "Defender dodges" },
  { youAre: "slapper", slapper: 0.74, defender: 0.745, note: "Too close to call: glancing" },
  { youAre: "slapper", slapper: 0.88, defender: 0.31, note: "Great slap" },
];

export class Director {
  constructor({ bus, clock, seed = 20261004 }) {
    this.bus = bus;
    this.clock = clock;
    this.rng = R.mulberry32(seed);
    this.config = { ...DEFAULT_CONFIG, reducedMotion: clock.reducedMotion };
    this.phase = "setup";
    this.round = 2;
    this.balance = START_BALANCE;
    this.lostToday = 0;
    this.record = { landed: 0, taken: 0, dodges: 0, whiffs: 0, coinsLost: 0, coinsBurned: 0 };
    this.spec = null;
    this.presses = { slapper: null, defender: null };
    this.result = null;
    this.money = null;
    this.demo = null;
    this.timers = [];
    this.lastAt = 0;
    bus.on("ui:start", () => this.startDuel());
    bus.on("ui:press", () => this.humanPress());
    bus.on("ui:next", () => this.startDuel());
    bus.on("ui:swap", () => {
      this.setConfig({ youAre: this.config.youAre === "slapper" ? "defender" : "slapper" });
      this.startDuel();
    });
    bus.on("ui:setup", () => this.toSetup());
    bus.on("ui:config", (patch) => this.setConfig(patch));
    bus.on("ui:demo", () => this.runDemo());
    bus.on("ui:stopDemo", () => this.stopDemo());
    bus.on("ui:resetCoins", () => {
      this.balance = START_BALANCE;
      this.lostToday = 0;
      this.emitWallet(0);
    });
  }

  /** Emit initial config + setup phase. Call once every module is listening. */
  boot() {
    this.clock.setReducedMotion(this.config.reducedMotion);
    this.bus.emit("duel:config", { ...this.config });
    this.emitWallet(0);
    this.toSetup();
  }

  setConfig(patch) {
    const next = { ...this.config, ...patch };
    for (const k of Object.keys(next)) if (!(k in DEFAULT_CONFIG)) delete next[k];
    this.config = next;
    if ("reducedMotion" in patch) this.clock.setReducedMotion(next.reducedMotion);
    this.bus.emit("duel:config", { ...this.config });
  }

  emitWallet(delta) {
    this.bus.emit("duel:wallet", { balance: this.balance, delta, lostToday: this.lostToday, record: { ...this.record } });
  }

  // ---------- timeline helpers ----------
  later(ms, fn) {
    this.timers.push(this.clock.after(ms, fn));
  }
  cancelAll() {
    this.timers.forEach((c) => c());
    this.timers = [];
  }
  setPhase(phase, extra = {}) {
    this.phase = phase;
    this.lastAt = this.clock.now();
    this.bus.emit("duel:phase", {
      phase,
      at: this.lastAt,
      spec: this.spec,
      config: { ...this.config },
      result: this.result,
      money: this.money,
      demo: this.demo ? { index: this.demo.index, total: DEMO_SCRIPT.length, note: DEMO_SCRIPT[this.demo.index]?.note } : null,
      ...extra,
    });
  }

  toSetup() {
    this.cancelAll();
    this.demo = null;
    this.spec = null;
    this.result = null;
    this.money = null;
    this.setPhase("setup");
  }

  // ---------- one duel ----------
  makeSpec() {
    const c = this.config;
    const you = { who: "you", name: "You", avatar: IMG.avatarYou, hand: c.yourHand };
    const opp = { who: "opp", name: "Baba Byte", avatar: IMG.avatarBot, hand: c.oppHand, bot: c.bot };
    const slapper = c.youAre === "slapper" ? you : opp;
    const defender = c.youAre === "slapper" ? opp : you;
    const fill = (p) => ({ ...p, handName: HANDS[p.hand].name, tier: HANDS[p.hand].tier, power: HANDS[p.hand].power, guard: HANDS[p.hand].guard });
    const now = this.clock.now();
    return {
      id: `duel-${this.round + 1}-${Math.floor(this.rng() * 1e6)}`,
      round: this.round + 1,
      you: c.youAre,
      startsAt: now + R.TIMING.introMs,
      periodMs: R.CONFIG.periodMs,
      windowMs: R.CONFIG.windowMs,
      zoneCenter: R.zoneCenterFromRng(this.rng),
      slapper: fill(slapper),
      defender: fill(defender),
      stakes: c.stakes,
      balanceBefore: this.balance,
    };
  }

  startDuel(script = null) {
    if (!script && this.demo) this.demo = null; // a manual start ends the demo
    this.cancelAll();
    this.result = null;
    this.money = null;
    this.presses = { slapper: null, defender: null };
    this.spec = this.makeSpec();
    this.round = this.spec.round;
    this.script = script;
    this.setPhase("intro");
    this.later(R.TIMING.introMs, () => this.goLive());
  }

  goLive() {
    const spec = this.spec;
    this.setPhase("live");
    const roles = ["slapper", "defender"];
    for (const role of roles) {
      const isYou = spec.you === role;
      if (this.script) {
        const acc = this.script[role];
        if (acc == null) continue;
        const t = R.pressTimeForAccuracy(spec, acc, spec.startsAt + (role === "slapper" ? 420 : 640), this.rng);
        if (t != null) this.later(t - this.clock.now(), () => this.registerPress(role, t));
      } else if (!isYou) {
        const bot = R.sampleBotPress(spec, this.config.bot, this.rng);
        if (bot.at != null) this.later(bot.at - this.clock.now(), () => this.registerPress(role, bot.at));
      }
    }
    this.later(spec.windowMs, () => this.resolve());
  }

  humanPress() {
    if (this.phase !== "live" || this.script) {
      if (this.phase === "intro") this.bus.emit("duel:early", {});
      return;
    }
    this.registerPress(this.spec.you, this.clock.now());
  }

  registerPress(role, at) {
    if (this.phase !== "live" || this.presses[role] != null) return;
    this.presses[role] = at;
    const score = R.scorePress(at, this.spec);
    const who = this.spec[role].who;
    this.bus.emit("duel:press", { role, who, at, score });
    if (this.presses.slapper != null && this.presses.defender != null) {
      this.later(R.TIMING.holdAfterPressesMs, () => this.resolve());
    }
  }

  resolve() {
    if (this.phase !== "live") return;
    this.cancelAll();
    const spec = this.spec;
    const result = R.resolveDuel(spec, this.presses.slapper, this.presses.defender);
    const youDefend = spec.you === "defender";
    const caps = R.applyCaps(result.raw, { lostToday: youDefend ? this.lostToday : 0, balance: youDefend ? this.balance : 99999, stakes: spec.stakes });
    this.result = result;
    this.money = {
      raw: result.raw,
      rounded: caps.rounded,
      debit: result.outcome === "Hit" || result.outcome === "Glancing" ? caps.debit : 0,
      wouldDebit: result.outcome === "Hit" || result.outcome === "Glancing" ? caps.wouldDebit : 0,
      limitedBy: caps.limitedBy,
      stakes: spec.stakes,
      payer: "defender",
      youPay: youDefend,
      formula: { base: R.CONFIG.baseCoins, intensity: result.intensity, power: spec.slapper.power, guard: spec.defender.guard },
    };
    // Record
    const r = this.record;
    if (result.outcome === "Hit" || result.outcome === "Glancing") youDefend ? r.taken++ : r.landed++;
    if (result.outcome === "Dodged") youDefend ? r.dodges++ : r.whiffs++;

    this.setPhase("resolve");
    this.bus.emit("duel:resolved", { spec, result, money: this.money });

    const B = R.TIMING.beats;
    const o = result.outcome;
    const beat = (name, at, extra = {}) =>
      this.later(at, () => this.bus.emit("duel:beat", { name, outcome: o, intensity: result.intensity, slapFrom: this.config.slapFrom, ...extra }));
    if (o === "Dodged") beat("dodgeYank", B.dodgeYank);
    if (o !== "NoSlap") beat("swing", B.swing);
    if (o === "Hit") beat("impact", B.impact, { kind: "hit" });
    if (o === "Glancing") beat("impact", B.impact, { kind: "glance" });
    if (o === "Dodged") beat("impact", B.impact, { kind: "whiff" });
    if (o === "Dodged" && this.config.slapFrom === "above") beat("tableHit", B.tableHit);
    if (o === "NoSlap") beat("impact", B.impact, { kind: "none" });
    const decisive = o === "Dodged" ? result.defender : result.slapper;
    beat("stamp", B.stamp, { rating: decisive.rating, role: o === "Dodged" ? "defender" : "slapper" });
    if (this.money.debit > 0 || (!spec.stakes && this.money.wouldDebit > 0)) {
      beat("coins", B.coins, { amount: this.money.debit, wouldDebit: this.money.wouldDebit, youPay: youDefend });
      if (youDefend && this.money.debit > 0) {
        this.later(B.coins, () => {
          this.balance -= this.money.debit;
          this.lostToday += this.money.debit;
          r.coinsLost += this.money.debit;
          r.coinsBurned += this.money.debit;
          this.emitWallet(-this.money.debit);
        });
      } else if (!youDefend && this.money.debit > 0) {
        this.later(B.coins, () => {
          r.coinsBurned += this.money.debit;
          this.emitWallet(0);
        });
      }
    }
    beat("settle", B.settle);
    this.later(R.TIMING.resolveMs, () => this.finish());
  }

  finish() {
    this.setPhase("result", { record: { ...this.record } });
    if (this.demo) {
      const hold = this.demo.holdMs;
      this.later(hold, () => this.nextDemo());
    }
  }

  // ---------- demo ----------
  runDemo({ holdMs = 2600, startIndex = 0 } = {}) {
    this.cancelAll();
    this.demo = { index: startIndex - 1, holdMs, restore: this.config.youAre };
    this.nextDemo();
  }
  nextDemo() {
    if (!this.demo) return;
    this.demo.index += 1;
    const step = DEMO_SCRIPT[this.demo.index];
    if (!step) {
      const restore = this.demo.restore;
      this.demo = null;
      this.setConfig({ youAre: restore });
      this.bus.emit("duel:demoDone", {});
      return;
    }
    if (step.youAre !== this.config.youAre) this.setConfig({ youAre: step.youAre });
    this.startDuel({ slapper: step.slapper, defender: step.defender });
  }
  stopDemo() {
    if (!this.demo) return;
    const restore = this.demo.restore;
    this.demo = null;
    this.setConfig({ youAre: restore });
    this.toSetup();
  }
}

export { PHASES };
