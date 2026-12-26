"use client";

import { useEffect, useRef } from "react";
import "@/duel/duel.css";
import { CLASSIC_HAND } from "@/duel/assets.js";
import { createDuelEngine, type DuelEngine } from "@/duel/engine.js";
import { CONFIG, TIMING, accuracyAt, gaugePosition } from "@/duel/rules.js";
import { avatarSrc } from "@/lib/assets";
import { contentUrl, loadHands } from "@/lib/game-api";
import type { SlapDuelPressPayload } from "@/lib/realtime";
import { loadSoundOverrides, sound as appSound } from "@/lib/sound";
import { usePrefs } from "@/lib/session";
import { useVatar } from "@/lib/vatar";
import type { ActionOutcome, CatalogItemView, DuelPressView, DuelView, GameEvent, MatchPlayerView, MatchView } from "@/lib/types";

/** Duel art of one hand skin: sprites + anchors (see docs/slap-duel/preview SPEC.md §1). */
interface HandArt {
  key: string;
  name: string;
  tier: string;
  guardOne: string;
  guardTwo: string;
  slapSide: string;
  anchors: { guardOne: unknown; guardTwo: unknown; slapSide: unknown };
}

type Role = "slapper" | "defender";
type You = Role | "spectator";

interface Side {
  name: string;
  avatar: string;
  isBot: boolean;
  isYou: boolean;
  power: number;
  guard: number;
  powers: string[];
  hand: HandArt;
  /** This side's needle sweep time (cheaper hands are faster). */
  needleMs: number;
}

interface Spec {
  id: string;
  index: number;
  count: number;
  you: You;
  startsAt: number;
  windowMs: number;
  periodMs: { slapper: number; defender: number };
  zoneCenter: number;
  bands: { perfect: number; great: number; good: number };
  slapper: Side;
  defender: Side;
  stakes: boolean;
  botInvolved: boolean;
  powersUsed: string[];
  watchNote: string;
  nextNote: string;
}

interface Score {
  position: number | null;
  accuracy: number;
  rating: string;
}

const POWER_NAMES: Record<string, string> = { IronPalm: "Iron Palm", DoubleSlap: "Double Slap", CoinLeech: "Coin Leech", SlowNeedle: "Slow Needle", SteadyBreath: "Steady Breath", CarriedAway: "Carried Away" };

/** Warm the duel art (hand content + anchors) before the first duel starts. */
export function preloadDuelArt() {
  void loadHands().catch(() => undefined);
  void loadAnchors();
}

let anchorsPromise: Promise<Record<string, HandArt["anchors"]>> | null = null;
function loadAnchors() {
  anchorsPromise ??= fetch("/assets/armory/duel-anchors.json")
    .then((r) => (r.ok ? r.json() : {}))
    .catch(() => {
      anchorsPromise = null;
      return {};
    });
  return anchorsPromise;
}

/** Duel art for a hand skin id ("hand-ankara-palm"): the armory key is the sprite folder (".../armory/ankara/guard-two.webp"). */
function artFor(handId: string, hands: CatalogItemView[], anchors: Record<string, HandArt["anchors"]>): HandArt {
  const item = hands.find((h) => h.id === handId);
  const guardTwo = item?.assets?.guardTwo;
  const key = guardTwo?.match(/\/armory\/([^/]+)\//)?.[1];
  if (!item || !guardTwo || !item.assets.guardOne || !item.assets.slapSide) return { ...CLASSIC_HAND, name: item?.name ?? CLASSIC_HAND.name, tier: item?.tier ?? "Common" };
  const a = key ? anchors[key] : null;
  return {
    key: key ?? item.id,
    name: item.name,
    tier: item.tier,
    guardOne: contentUrl(item.assets.guardOne)!,
    guardTwo: contentUrl(guardTwo)!,
    slapSide: contentUrl(item.assets.slapSide)!,
    // Uploaded art without anchors uses the classic geometry (same crop as the generated sprites).
    anchors: a ?? CLASSIC_HAND.anchors,
  };
}

function rate(position: number, zone: number, bands: Spec["bands"]): string {
  const d = Math.abs(position - zone);
  return d <= bands.perfect ? "Perfect" : d <= bands.great ? "Great" : d <= bands.good ? "Good" : "Weak";
}

function scoreOf(p: DuelPressView | null | undefined): Score {
  if (!p || p.position == null) return { position: null, accuracy: 0, rating: "Frozen" };
  return { position: p.position, accuracy: p.accuracy, rating: p.rating };
}

/**
 * Turns server duels (DuelView + SlapDuel* events) into the preview's bus events, on the engine's clock. Server epoch
 * ms are mapped to the local clock with the best offset seen (serverNowMs − Date.now(): the largest sample has the
 * least latency in it).
 */
class DuelDirector {
  private offset: number | null = null;
  private current: DuelView | null = null;
  private spec: Spec | null = null;
  private phase: "waiting" | "intro" | "live" | "resolve" | "result" = "waiting";
  private timers: (() => void)[] = [];
  private pressed: Record<Role, boolean> = { slapper: false, defender: false };
  private outcomes = new Map<string, DuelView>();
  private match: MatchView | null = null;
  private art: { hands: CatalogItemView[]; anchors: Record<string, HandArt["anchors"]> } = { hands: [], anchors: {} };
  balance: number | null = null;
  private artReady = false;
  private held: GameEvent[] = [];
  doneTimer: (() => void) | null = null;

  constructor(
    private engine: DuelEngine,
    private me: string,
    private cb: { press: (duelId: string) => Promise<ActionOutcome>; done: () => void; coins: () => void },
  ) {
    engine.bus.on("ui:press", () => this.humanPress());
    engine.bus.on("ui:done", () => this.cb.done());
  }

  /**
   * Duels start only once the hand catalogue is in, so a side's hand name, sprite and Power/Guard all come from the
   * same equipped hand (MatchPlayerView.handSkin → /content/hands item → its duel art) from the first frame.
   */
  setArt(hands: CatalogItemView[], anchors: Record<string, HandArt["anchors"]>) {
    this.art = { hands, anchors };
    const wasReady = this.artReady;
    this.artReady = true;
    if (!wasReady) {
      if (this.match) this.sync(this.match);
      for (const evt of this.held.splice(0)) this.onEvent(evt);
      return;
    }
    if (this.spec && this.match) {
      const s = this.buildSpec(this.current!, this.match);
      this.spec.slapper.hand = s.slapper.hand;
      this.spec.defender.hand = s.defender.hand;
      this.engine.bus.emit("duel:config", { hands: { slapper: s.slapper.hand, defender: s.defender.hand } });
      this.engine.bus.emit("duel:refresh", {});
    }
  }

  private now() {
    return this.engine.clock.now();
  }
  private sample(serverNowMs: number) {
    const s = serverNowMs - Date.now();
    if (this.offset === null || s > this.offset || this.offset - s > 3000) this.offset = s;
  }
  /** Server epoch ms → engine clock ms. */
  private local(serverMs: number) {
    return this.now() + (serverMs - (Date.now() + (this.offset ?? 0)));
  }
  private later(ms: number, fn: () => void) {
    this.timers.push(this.engine.clock.after(ms, fn));
  }
  private cancel() {
    this.timers.forEach((c) => c());
    this.timers = [];
  }

  private player(id: string): MatchPlayerView | undefined {
    return this.match?.players.find((p) => p.playerId === id);
  }

  private side(id: string, role: Role, d: DuelView): Side {
    const p = this.player(id);
    return {
      name: p?.displayName ?? (role === "slapper" ? "Champion" : "Loser"),
      avatar: avatarSrc(p?.avatarId, p?.isBot),
      isBot: !!p?.isBot,
      isYou: id === this.me,
      power: role === "slapper" ? d.slapperPower : (p?.handPower ?? 1),
      guard: role === "defender" ? d.defenderGuard : (p?.handGuard ?? 1),
      powers: role === "slapper" ? d.slapperPowers : d.defenderPowers,
      hand: artFor(p?.handSkin ?? "hand-classic", this.art.hands, this.art.anchors),
      needleMs: role === "slapper" ? d.slapperPeriodMs : d.defenderPeriodMs,
    };
  }

  /** Who the champion slaps, in order: last place first. */
  private order(m: MatchView, d: DuelView): string[] {
    const fromResult = m.result?.duels?.map((x) => x.defenderId);
    if (fromResult?.length) return fromResult;
    const losers = m.players.filter((p) => p.playerId !== d.slapperId);
    losers.sort((a, b) => (b.placement ?? 0) - (a.placement ?? 0) || a.score - b.score);
    const list = losers.map((p) => p.playerId).slice(0, d.count);
    // Keep the current defender at its index even if placements are not out yet.
    const at = list.indexOf(d.defenderId);
    if (at !== d.index && at >= 0) {
      list.splice(at, 1);
      list.splice(d.index, 0, d.defenderId);
    }
    return list;
  }

  private buildSpec(d: DuelView, m: MatchView): Spec {
    const you: You = d.slapperId === this.me ? "slapper" : d.defenderId === this.me ? "defender" : "spectator";
    const slapper = this.side(d.slapperId, "slapper", d);
    const defender = this.side(d.defenderId, "defender", d);
    const order = this.order(m, d);
    const nextId = order[d.index + 1];
    const next = nextId ? this.player(nextId) : null;
    const meSeat = this.player(this.me);
    return {
      id: d.duelId,
      index: d.index,
      count: d.count,
      you,
      startsAt: this.local(d.startsAtMs),
      windowMs: d.windowMs,
      periodMs: { slapper: d.slapperPeriodMs, defender: d.defenderPeriodMs },
      zoneCenter: d.zoneCenter,
      bands: { perfect: d.perfectBand, great: d.greatBand, good: d.goodBand },
      slapper,
      defender,
      stakes: d.stakes,
      botInvolved: slapper.isBot || defender.isBot,
      powersUsed: (d.powersUsed ?? []).map((x) => {
        const [pid, power] = x.split(":");
        return `${pid === this.me ? "You" : (this.player(pid)?.displayName ?? "Someone")}: ${POWER_NAMES[power] ?? power}`;
      }),
      watchNote: meSeat ? `You're watching · ${slapper.name} slaps ${defender.name}` : `Watching · ${slapper.name} slaps ${defender.name}`,
      nextNote: next ? `Next: ${slapper.isYou ? "you slap" : `${slapper.name} slaps`} ${next.playerId === this.me ? "you" : next.displayName}…` : "Last slap coming up…",
    };
  }

  /** The slap order beside the frame (desktop) and in the result panel. */
  private emitQueue() {
    const m = this.match;
    const d = this.current;
    if (!m || !d) return;
    const order = this.order(m, d);
    const items = order.map((id, i) => {
      const p = this.player(id);
      const done = [...this.outcomes.values()].find((x) => x.defenderId === id && x.slapperId === d.slapperId);
      const state = done?.outcome ? (done.outcome === "Hit" || done.outcome === "Glancing" ? "hit" : "dodged") : i === d.index ? "now" : "next";
      const short = done?.outcome ? { Hit: "Slapped", Glancing: "Glanced", Dodged: "Dodged", NoSlap: "Spared" }[done.outcome] ?? done.outcome : i === d.index ? "Now" : `#${i + 1}`;
      return {
        avatar: avatarSrc(p?.avatarId, p?.isBot),
        label: id === this.me ? "You" : (p?.displayName ?? "?"),
        detail: p?.placement ? `Place ${p.placement} of ${m.players.length}` : "Lost the table",
        state,
        short,
      };
    });
    const champ = this.player(d.slapperId);
    this.engine.bus.emit("duel:queue", {
      items,
      title: `${d.slapperId === this.me ? "Your" : `${champ?.displayName ?? "Champion"}’s`} slaps`,
      note: d.stakes ? "Stakes: coins move from the slapped loser to the champion." : "Practice: nobody pays. Bragging rights only.",
    });
  }

  /** The next duel, or this one from its start again (it was interrupted: the match had been paused). */
  private isNew(d: DuelView) {
    return !this.current || d.duelId !== this.current.duelId || (d.status === "Live" && d.startsAtMs > this.current.startsAtMs);
  }

  /** Called with every new MatchView (socket or REST). */
  sync(m: MatchView) {
    this.match = m;
    if (!this.artReady) return;
    const d = m.duel ?? null;
    if (d) this.sample(d.serverNowMs);
    if (m.phase === "SlapDuel" && d) {
      if (this.isNew(d)) this.start(d);
      else {
        this.current = d;
        if (d.status === "Resolved" && (this.phase === "intro" || this.phase === "live")) this.resolve(d);
        else if (this.phase === "live") {
          // REST/poll path: presses we never got an event for.
          for (const role of ["slapper", "defender"] as Role[]) {
            const flag = role === "slapper" ? d.slapperPressed : d.defenderPressed;
            if (flag && !this.pressed[role]) this.remotePress(role, null);
          }
        }
      }
    } else if (m.phase === "SlapDuel" && !d && this.phase === "waiting") {
      this.engine.bus.emit("duel:phase", { phase: "waiting", at: this.now(), note: "The champion is rolling up their sleeves…" });
    }
    // The last duel resolves as the match completes: its verdict is in result.duels.
    if (m.phase !== "SlapDuel" && this.current && (this.phase === "intro" || this.phase === "live")) {
      const final = m.result?.duels?.find((x) => x.duelId === this.current!.duelId);
      if (final?.outcome) this.resolve(final);
    }
    if (m.phase === "Completed" && this.phase === "result" && !this.doneTimer && this.spec && this.spec.index + 1 >= this.spec.count) {
      this.doneTimer = this.engine.clock.after(6500, () => this.cb.done());
    }
  }

  onEvent(evt: GameEvent) {
    if (!this.artReady) {
      if (evt.type.startsWith("SlapDuel")) this.held.push(evt);
      return;
    }
    if (evt.type === "SlapDuelStarted") {
      const d = evt.payload as DuelView;
      this.sample(d.serverNowMs);
      if (this.isNew(d)) this.start(d);
    } else if (evt.type === "SlapDuelPress") {
      const p = evt.payload as SlapDuelPressPayload;
      if (!this.current || p.duelId !== this.current.duelId) return;
      this.remotePress(p.role, p.serverMs);
    } else if (evt.type === "SlapDuelResolved") {
      const d = evt.payload as DuelView;
      this.sample(d.serverNowMs);
      if (this.current && d.duelId === this.current.duelId && (this.phase === "intro" || this.phase === "live")) this.resolve(d);
    }
  }

  private start(d: DuelView) {
    if (!this.match) return;
    this.cancel();
    this.doneTimer?.();
    this.doneTimer = null;
    this.current = d;
    this.pressed = { slapper: false, defender: false };
    const spec = this.buildSpec(d, this.match);
    this.spec = spec;
    this.engine.bus.emit("duel:config", { hands: { slapper: spec.slapper.hand, defender: spec.defender.hand } });
    if (this.balance != null && spec.you !== "spectator") this.engine.bus.emit("duel:wallet", { balance: this.balance, delta: 0 });
    this.emitQueue();
    if (d.status === "Resolved") {
      this.phase = "live";
      this.resolve(d);
      return;
    }
    const now = this.now();
    if (spec.startsAt > now) {
      this.phase = "intro";
      this.engine.bus.emit("duel:phase", { phase: "intro", at: Math.min(now, spec.startsAt - TIMING.introMs), spec });
      this.later(spec.startsAt - now, () => this.goLive());
    } else {
      this.phase = "intro";
      this.goLive();
    }
  }

  private goLive() {
    if (!this.spec || this.phase !== "intro") return;
    this.phase = "live";
    this.engine.bus.emit("duel:phase", { phase: "live", at: Math.min(this.now(), this.spec.startsAt), spec: this.spec });
  }

  private scoreAt(role: Role, t: number): Score {
    const s = this.spec!;
    const position = gaugePosition(t, s.startsAt, s.periodMs[role]);
    return { position, accuracy: accuracyAt(position, s.zoneCenter), rating: rate(position, s.zoneCenter, s.bands) };
  }

  private remotePress(role: Role, serverMs: number | null) {
    const s = this.spec;
    if (!s) return;
    const at = serverMs != null ? this.local(serverMs) : this.now();
    const mine = s[role].isYou;
    if (mine && this.pressed[role]) {
      // The server's timing of our own press: move the marker to where it really landed.
      this.engine.bus.emit("duel:press", { role, who: "you", at, score: this.scoreAt(role, at), final: true });
      return;
    }
    if (this.pressed[role]) return;
    this.pressed[role] = true;
    this.engine.bus.emit("duel:press", { role, who: mine ? "you" : "opp", at, score: this.scoreAt(role, at) });
  }

  private humanPress() {
    const s = this.spec;
    const d = this.current;
    if (!s || !d || s.you === "spectator") return;
    const role = s.you;
    if (this.pressed[role]) return;
    // Timers run on animation frames; a busy or throttled tab may not have flipped to live yet, so trust the clock.
    if (this.phase === "intro" && this.now() >= s.startsAt) this.goLive();
    if (this.phase === "intro") {
      this.engine.bus.emit("duel:early", {});
      return;
    }
    if (this.phase !== "live") return;
    const at = this.now();
    this.pressed[role] = true;
    this.engine.bus.emit("duel:press", { role, who: "you", at, score: this.scoreAt(role, at) });
    void this.cb.press(d.duelId).then((o) => {
      if (o.ok || o.code === "DUEL_ALREADY_PRESSED") return;
      console.warn("[duel] press refused:", o.code, o.message, `(${Math.round(at - s.startsAt)} ms into the window)`);
      if (o.code === "DUEL_TOO_EARLY" && this.current?.duelId === d.duelId) {
        this.pressed[role] = false;
        this.engine.bus.emit("duel:early", {});
      }
    });
  }

  private resolve(d: DuelView) {
    const spec = this.spec;
    if (!spec || !d.outcome) return;
    this.cancel();
    this.current = d;
    this.outcomes.set(d.duelId, d);
    this.phase = "resolve";
    spec.powersUsed = this.buildSpec(d, this.match ?? ({ players: [] } as unknown as MatchView)).powersUsed;
    const o = d.outcome;
    const intensity = d.intensity ?? 0;
    const result = { outcome: o, intensity, slapper: scoreOf(d.slapper), defender: scoreOf(d.defender), raw: d.rawCoins ?? 0 };
    const landed = o === "Hit" || o === "Glancing";
    const rounded = Math.round(d.rawCoins ?? 0);
    const would = d.wouldCoins ?? d.coins ?? 0;
    const limitedBy = d.limitedBy ?? null;
    const money = {
      raw: d.rawCoins ?? 0,
      rounded,
      debit: landed ? (d.coins ?? 0) : 0,
      wouldDebit: landed ? would : 0,
      limitedBy,
      stakes: d.stakes,
      floor: CONFIG.protectedFloor,
      perDuelCap: CONFIG.perDuelCap,
      dailyCap: CONFIG.dailyLossCap,
      formula: { base: CONFIG.baseCoins, intensity, power: Number(d.slapperPower), guard: Number(d.defenderGuard) },
    };
    const t0 = this.now();
    this.engine.bus.emit("duel:phase", { phase: "resolve", at: t0, spec, result, money, config: { slapFrom: "side" } });
    const B = TIMING.beats;
    const beat = (name: string, at: number, extra: Record<string, unknown> = {}) =>
      this.later(at, () => this.engine.bus.emit("duel:beat", { name, outcome: o, intensity, slapFrom: "side", ...extra }));
    if (o === "Dodged") beat("dodgeYank", B.dodgeYank);
    if (o !== "NoSlap") beat("swing", B.swing);
    beat("impact", B.impact, { kind: o === "Hit" ? "hit" : o === "Glancing" ? "glance" : o === "Dodged" ? "whiff" : "none" });
    const decisive = o === "Dodged" ? result.defender : result.slapper;
    beat("stamp", B.stamp, { rating: decisive.rating, role: o === "Dodged" ? "defender" : "slapper" });
    if (money.debit > 0 || (!money.stakes && money.wouldDebit > 0)) {
      beat("coins", B.coins, { amount: money.debit, wouldDebit: money.wouldDebit, youPay: spec.defender.isYou });
      if (money.stakes && money.debit > 0 && spec.you !== "spectator" && this.balance != null) {
        const delta = spec.you === "slapper" ? money.debit : -money.debit;
        this.later(B.coins, () => {
          this.balance = (this.balance ?? 0) + delta;
          this.engine.bus.emit("duel:wallet", { balance: this.balance, delta });
          this.cb.coins();
        });
      }
    }
    beat("settle", B.settle);
    // The server starts the next duel ~2.5 s after this one resolves: between duels the result shows right after the
    // settle so it can be read; the last one keeps the preview's full resolve.
    const last = spec.index + 1 >= spec.count;
    this.later(last ? TIMING.resolveMs : B.settle + 200, () => {
      this.phase = "result";
      this.emitQueue();
      this.engine.bus.emit("duel:phase", { phase: "result", at: this.now(), spec, result, money });
      if (this.match?.phase === "Completed" && spec.index + 1 >= spec.count && !this.doneTimer) this.doneTimer = this.engine.clock.after(6500, () => this.cb.done());
    });
  }

  dispose() {
    this.cancel();
    this.doneTimer?.();
  }
}

interface Props {
  match: MatchView;
  me: string;
  balance: number | null;
  subscribe: (fn: (evt: GameEvent) => void) => () => void;
  press: (duelId: string) => Promise<ActionOutcome>;
  /** The last duel's result has been seen: show the match results. */
  onDone: () => void;
  /** Coins moved for you (refresh the wallet). */
  onCoins?: () => void;
}

/**
 * The end-of-match slap duel, full screen: the top-down duel (src/duel/top-view.js: the owner's hand photos in each player's skin,
 * the closing ring) and its sounds, fed by the server's duels. The slapper and the defender each get the ring; everyone else watches.
 */
export function SlapDuel({ match, me, balance, subscribe, press, onDone, onCoins }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const director = useRef<DuelDirector | null>(null);
  const engine = useRef<DuelEngine | null>(null);
  const cbs = useRef({ press, onDone, onCoins });
  const latest = useRef({ match, balance });
  const { muted, music, volume, reducedMotion } = usePrefs();
  const prefs = useRef({ muted, music, volume, reducedMotion });
  useEffect(() => {
    cbs.current = { press, onDone, onCoins };
    latest.current = { match, balance };
  });

  // Boot the engine once; it owns the DOM inside the root.
  useEffect(() => {
    if (!root.current) return;
    const p = prefs.current;
    const e = createDuelEngine(root.current, { reducedMotion: p.reducedMotion, sound: !p.muted, music: p.music, volume: p.volume });
    engine.current = e;
    const d = new DuelDirector(e, me, {
      press: (id) => cbs.current.press(id),
      done: () => cbs.current.onDone(),
      coins: () => cbs.current.onCoins?.(),
    });
    d.balance = latest.current.balance;
    director.current = d;
    e.bus.on("ui:sound", () => {
      const s = usePrefs.getState();
      const audible = !s.muted || s.music;
      if (audible !== s.muted) s.toggleMuted();
      if (audible === s.music) s.toggleMusic();
    });
    // The app's match music gives way to the duel's own groove.
    appSound.setTrack(null);
    let alive = true;
    void Promise.all([loadHands().catch(() => [] as CatalogItemView[]), loadAnchors()]).then(([hands, anchors]) => alive && d.setArt(hands, anchors));
    // The duel only needs its own sounds (not the lobby/room/finale music, a few MB each).
    void loadSoundOverrides().then((map) => alive && e.sound.setOverrides(Object.fromEntries(Object.entries(map).filter(([k]) => !k.startsWith("music.") || k === "music.duel"))));
    d.sync(latest.current.match);
    return () => {
      alive = false;
      d.dispose();
      e.dispose();
      director.current = null;
      engine.current = null;
      appSound.setTrack("chant");
    };
  }, [me]);

  useEffect(() => subscribe((evt) => director.current?.onEvent(evt)), [subscribe]);

  useEffect(() => {
    director.current?.sync(match);
  }, [match]);

  useEffect(() => {
    if (director.current && director.current.balance == null) director.current.balance = balance;
  }, [balance]);

  const paused = useVatar((s) => s.paused);
  useEffect(() => engine.current?.hold(paused), [paused]);

  useEffect(() => {
    engine.current?.bus.emit("duel:config", { sound: !muted, music, reducedMotion });
    engine.current?.sound.setVolume(volume);
    engine.current?.clock.setReducedMotion(reducedMotion);
  }, [muted, music, volume, reducedMotion]);

  return <div ref={root} className="sd-root" />;
}
