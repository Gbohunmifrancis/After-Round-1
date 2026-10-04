// Slap Duel sound engine (SPEC.md §4.3). Synthesized with WebAudio in the app's style (frontend/src/lib/sound.ts):
// the instruments and mix chain live in sound-kit.js, every sound and the music patterns in sound-lib.js.
//
// Everything goes through fire(name, t, opts) with an exact clock time t:
// - live: t is mapped to AudioContext time through an anchor, minus the output latency (mix chain + device), so a
//   sound scheduled ahead comes out of the speaker when its frame is on screen; sounds and music share one grid;
// - capture (clock.capture): nothing plays; {t, name, opts} is logged and renderOffline() rebuilds the soundtrack.
// The music sequencer, the gauge ticks, the riser (known when the intro starts) and the resolve beats (known when
// the resolve starts) are queued ahead and run on clock.onTick, never on timers.
import { TIMING } from "./rules.js";
import { CHAIN_LATENCY, buildMixer, trimmed } from "./sound-kit.js";
import { ROUTE, SFX, TRACKS, TRIM, musicStep } from "./sound-lib.js";

const LATENCY = 0.018; // s: clock "now" maps this far ahead of ctx.currentTime (room for frame jitter)
const DRIFT = [0.005, 0.04]; // s: re-anchor when "now" drifts outside currentTime + this band
const MAX_DEVICE_LATENCY = 0.08; // s: the most output latency compensated (beyond it, sounds just play late)
const LOOKAHEAD = 150; // ms of music and resolve beats scheduled ahead (live)
const TICK_AHEAD = 60; // ms of gauge ticks scheduled ahead (live; short, so no tick sounds after the duel resolves)
const MAX_LOG = 250000;
const CONTROL = new Set(["music", "fade", "duck", "gate", "stop", "dip"]); // not muted by the sound toggle
const MUSIC_ONLY = new Set(["music", "fade", "duck"]);

const STING = { Perfect: "stingPerfect", Great: "stingGreat", Good: "stingGood", Weak: "stingWeak", Frozen: "stingFrozen" };

function playEntry(T, e, when) {
  const o = e.opts || {};
  switch (e.name) {
    case "music":
      return musicStep(T.ctx, T.mix.track(o.track), when, o);
    case "fade":
      return T.mix.fade(o.track, when, o.to, o.tc);
    case "duck":
      return T.mix.duck(when, o);
    case "gate":
      return T.mix.gate(when, o);
    case "stop": {
      T.handles.get(o.id)?.stop(when);
      T.handles.delete(o.id);
      return;
    }
    case "dip":
      return T.handles.get(o.id)?.dip?.(when, o);
    default: {
      const fn = SFX[e.name];
      if (!fn) return;
      const bus = ROUTE[e.name] === "impact" ? T.mix.impact : T.mix.sfx;
      const h = fn(T.ctx, trimmed(T.ctx, bus, o.gain ?? TRIM[e.name]), when, o);
      if (h && o.id) T.handles.set(o.id, h);
    }
  }
}

function toWav(buffer) {
  if (!buffer) return new ArrayBuffer(0);
  const nch = buffer.numberOfChannels;
  const n = buffer.length;
  const sr = buffer.sampleRate;
  const bytes = n * nch * 2;
  const out = new ArrayBuffer(44 + bytes);
  const v = new DataView(out);
  const str = (o, s) => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  str(0, "RIFF");
  v.setUint32(4, 36 + bytes, true);
  str(8, "WAVE");
  str(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, nch, true);
  v.setUint32(24, sr, true);
  v.setUint32(28, sr * nch * 2, true);
  v.setUint16(32, nch * 2, true);
  v.setUint16(34, 16, true);
  str(36, "data");
  v.setUint32(40, bytes, true);
  const ch = [];
  for (let c = 0; c < nch; c++) ch.push(buffer.getChannelData(c));
  let off = 44;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < nch; c++) {
      const s = ch[c][i];
      v.setInt16(off, Math.round((s > 1 ? 1 : s < -1 ? -1 : s) * 32767), true);
      off += 2;
    }
  }
  return out;
}

function toBase64(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function createSound() {
  let bus = null;
  let clock = null;
  let attached = false;
  let ctx = null;
  let unlocked = false;
  const live = { ctx: null, mix: null, handles: new Map() };
  let sfxOn = true;
  let musicOn = true;
  let log = [];
  let anchor = null; // { a: audio s, c: clock ms }
  const seq = { track: null, t0: 0, n: 0, stepMs: 0, steps: 64, pending: null };
  const gauge = { next: null, end: 0, period: 900, k: 0 };
  let resolveAt = 0;
  let riserOn = false;
  let phase = "setup";
  let lastAutoTap = -1e9;
  let queue = []; // timed sounds waiting for the scheduler: { t, name, opts }, sorted by t
  let planned = new Set(); // resolve beats already queued from the resolve phase
  const timing = []; // last live schedules (debug): { name, t, now, cur, when, out }

  const capture = () => !!clock?.capture;

  /** Output delay after scheduling: the mix chain's look-ahead plus the device's own latency (capped). */
  const outLatency = () => CHAIN_LATENCY + Math.min(MAX_DEVICE_LATENCY, ctx.outputLatency || ctx.baseLatency || 0);

  /**
   * Clock ms → AudioContext seconds. The anchor (clock now ↔ currentTime + LATENCY) is re-set only when it drifts
   * out of DRIFT, so sounds keep their exact spacing; the output latency is taken off so a sound scheduled ahead is
   * heard at its clock time. Sounds for "now" play as soon as possible.
   */
  function toAudio(t) {
    const cur = ctx.currentTime;
    const now = clock.now();
    const m = anchor ? anchor.a + (now - anchor.c) / 1000 : 0;
    if (!anchor || m < cur + DRIFT[0] || m > cur + DRIFT[1]) anchor = { a: cur + LATENCY, c: now };
    return Math.max(cur, anchor.a + (t - anchor.c) / 1000 - outLatency());
  }

  function fire(name, t, opts = {}) {
    if (!CONTROL.has(name) && !sfxOn) return;
    if (name === "music" && !musicOn) return;
    const cap = capture();
    if (!cap && !(ctx && unlocked)) return;
    const e = { t, name, opts };
    if (log.length < MAX_LOG) log.push(e);
    if (!cap) {
      try {
        const when = toAudio(t);
        if (name !== "music") {
          timing.push({ name, t, now: clock.now(), cur: ctx.currentTime, when, out: outLatency() });
          if (timing.length > 48) timing.shift();
        }
        playEntry(live, e, when);
      } catch (err) {
        console.warn("[sound]", name, err);
      }
    }
  }

  // ---------- music ----------
  function startTrack(track, at, tc) {
    if ((seq.track === track && !seq.pending) || seq.pending?.track === track) return;
    if (seq.track && seq.track !== track) fire("fade", at, { track: seq.track, to: 0, tc: 0.15 });
    seq.pending = { track, at, stepMs: TRACKS[track].stepMs, tc };
  }
  function stopTrack(at, tc) {
    if (seq.track) fire("fade", at, { track: seq.track, to: 0, tc });
    seq.track = null;
    seq.pending = null;
  }

  /** Queue a sound for clock time t (played by tick() once t is within the look-ahead). */
  function schedule(name, t, opts = {}) {
    queue.push({ t, name, opts });
    queue.sort((a, b) => a.t - b.t);
  }

  function tick(now) {
    const horizon = capture() ? now : now + LOOKAHEAD;
    while (queue.length && queue[0].t <= horizon) {
      const q = queue.shift();
      fire(q.name, q.t, q.opts);
    }
    if (seq.pending && seq.pending.at <= horizon) {
      const p = seq.pending;
      seq.pending = null;
      Object.assign(seq, { track: p.track, t0: p.at, n: 0, stepMs: p.stepMs, steps: TRACKS[p.track].steps });
      fire("fade", p.at, { track: p.track, to: 1, tc: p.tc });
    }
    if (seq.track) {
      let t = seq.t0 + seq.n * seq.stepMs;
      if (!capture() && t < now - 250) {
        // the page was hidden: rejoin the grid after now, keeping the bar position
        const skip = Math.ceil((now - t) / seq.stepMs);
        seq.n += skip;
        t = seq.t0 + seq.n * seq.stepMs;
      }
      while (t <= horizon) {
        if (musicOn) fire("music", t, { track: seq.track, step: seq.n % seq.steps, stepDur: seq.stepMs / 1000 });
        seq.n++;
        t = seq.t0 + seq.n * seq.stepMs;
      }
    }
    const gh = capture() ? now : now + TICK_AHEAD;
    while (gauge.next != null && gauge.next <= gh) {
      if (gauge.next > gauge.end + 1e-6) {
        gauge.next = null;
        break;
      }
      fire("gaugeTick", gauge.next, { high: gauge.k % 2 === 1 });
      gauge.k++;
      gauge.next += gauge.period;
    }
  }

  // ---------- duel events ----------
  function stopRiser(t) {
    if (riserOn) fire("stop", t, { id: "riser" });
    riserOn = false;
  }

  function onPhase(e) {
    const t = e.at ?? clock.now();
    const s = e.spec;
    phase = e.phase;
    if (e.phase !== "resolve") {
      // a restart or setup during the resolve cancels the beats that have not played yet
      queue = queue.filter((q) => q.t <= t);
      planned.clear();
    }
    switch (e.phase) {
      case "setup":
        stopRiser(t);
        gauge.next = null;
        startTrack("groove", t, 0.6);
        break;
      case "intro": {
        stopRiser(t);
        gauge.next = null;
        const stepMs = s.periodMs / 7;
        stopTrack(t, 0.08);
        fire("ready", t);
        fire("introRoll", t, { lead: s.startsAt - t, stepMs });
        seq.pending = { track: "duel", at: s.startsAt, stepMs, tc: 0.004 };
        // the live window's start is known now: queue its riser and gauge ticks so they land on the downbeat
        schedule("riser", s.startsAt, { durMs: s.windowMs, stepMs, id: "riser" });
        riserOn = true;
        Object.assign(gauge, { period: s.periodMs, next: s.startsAt + s.periodMs, end: s.startsAt + s.windowMs, k: 1 });
        break;
      }
      case "live":
        if (!riserOn) {
          fire("riser", s.startsAt, { durMs: s.windowMs, stepMs: s.periodMs / 7, id: "riser" });
          riserOn = true;
          Object.assign(gauge, { period: s.periodMs, next: s.startsAt + s.periodMs, end: s.startsAt + s.windowMs, k: 1 });
        }
        break;
      case "resolve":
        stopRiser(t);
        gauge.next = null;
        resolveAt = t;
        planned.clear();
        for (const b of planResolve(e)) {
          planned.add(b.name);
          beatSounds(b, t + TIMING.beats[b.name], schedule);
        }
        break;
      case "result": {
        const r = e.result;
        if (r && s) {
          const slapperWon = r.outcome === "Hit" || r.outcome === "Glancing";
          fire((s.you === "slapper") === slapperWon ? "duelWin" : "duelLose", t + 120);
        }
        stopTrack(t, 0.15);
        startTrack("groove", t + 450, 0.8);
        break;
      }
    }
  }

  /**
   * The resolve beats, known in full when the resolve phase starts (the same choices director.js makes for its
   * duel:beat events), so they are queued ahead and land on time. Coins and settle follow their events.
   */
  function planResolve(e) {
    const r = e.result;
    if (!r) return [];
    const o = r.outcome;
    const slapFrom = e.config?.slapFrom;
    const list = [];
    const beat = (name, extra = {}) => list.push({ name, outcome: o, intensity: r.intensity || 0, slapFrom, ...extra });
    if (o === "Dodged") beat("dodgeYank");
    if (o !== "NoSlap") beat("swing");
    beat("impact", { kind: { Hit: "hit", Glancing: "glance", Dodged: "whiff" }[o] || "none" });
    if (o === "Dodged" && slapFrom === "above") beat("tableHit");
    beat("stamp", { rating: (o === "Dodged" ? r.defender : r.slapper)?.rating });
    return list;
  }

  /** The sounds of one resolve beat at clock time t; `out` is fire (now) or schedule (queued ahead). */
  function beatSounds(b, t, out) {
    const i = b.intensity || 0;
    switch (b.name) {
      case "dodgeYank":
        out("yank", t);
        break;
      case "swing":
        out("swing", t, { intensity: i, outcome: b.outcome, slapFrom: b.slapFrom });
        out("duck", t, { depth: 0.6, tc: 0.05, hold: 0.6, release: 0.4 });
        break;
      case "impact":
        if (b.kind === "hit") {
          out("pah", t, { intensity: i });
          out("duck", t, { depth: 0.2 + 0.2 * (1 - i), tc: 0.008, hold: 0.3, release: 0.35 });
        } else if (b.kind === "glance") {
          out("pap", t, { intensity: i });
          out("duck", t, { depth: 0.5, tc: 0.01, hold: 0.2, release: 0.3 });
        } else if (b.kind === "whiff") {
          out("whiff", t);
          out("duck", t, { depth: 0.45, tc: 0.02, hold: 0.35, release: 0.35 });
        } else if (b.kind === "none") out("sag", t);
        break;
      case "tableHit":
        out("tableThud", t);
        out("duck", t, { depth: 0.4, tc: 0.008, hold: 0.25, release: 0.3 });
        break;
      case "stamp":
        if (STING[b.rating]) out(STING[b.rating], t);
        break;
      case "coins":
        out("coinLoss", t, { amount: b.amount || 0, wouldDebit: b.wouldDebit || 0, youPay: b.youPay !== false });
        break;
    }
  }

  function onBeat(b) {
    if (planned.has(b.name)) return void planned.delete(b.name); // already queued at the resolve start
    const now = clock.now();
    let t = resolveAt + (TIMING.beats[b.name] ?? 0);
    if (Math.abs(t - now) > 100) t = now;
    beatSounds(b, t, fire);
  }

  function autoTap(target) {
    if (!clock || phase === "intro" || phase === "live") return;
    const el = target?.closest?.("button, a, [role=tab], [role=switch], [data-sfx]");
    if (!el || el.disabled || el.getAttribute("aria-disabled") === "true" || el.closest('[data-sfx="none"]')) return;
    // switches, segmented buttons and the HUD sound button play the app-style "toggle"
    const role = el.getAttribute("role");
    const pressed = el.getAttribute("aria-pressed");
    const isToggle = role === "switch" || pressed != null || el.classList.contains("ui-sound");
    const name = el.dataset.sfx || (role === "tab" ? "tab" : isToggle ? "toggle" : "tap");
    if (name === "none" || !SFX[name]) return;
    let on = true; // a segmented button always switches its option on
    if (role === "switch") on = el.getAttribute("aria-checked") !== "true";
    else if (el.classList.contains("ui-sound")) on = !(sfxOn || musicOn);
    lastAutoTap = clock.now();
    fire(name, clock.now(), name === "toggle" ? { on } : {});
  }

  function onConfig(c) {
    const s = c?.sound !== false;
    const m = c?.music !== false;
    if (s === sfxOn && m === musicOn) return;
    const now = clock.now();
    const sfxOff = sfxOn && !s;
    const sfxBack = !sfxOn && s;
    sfxOn = s;
    musicOn = m;
    // Muting waits 150 ms so the switch's own "toggle" (played on pointerdown) is heard. Unmuting confirms itself
    // once the gate is open (its pointerdown "toggle" was still muted).
    fire("gate", sfxOff ? now + 150 : now, { sfx: s, music: m });
    if (sfxBack && phase !== "intro" && phase !== "live") fire("toggle", now + 40, { on: true });
  }

  // ---------- public API ----------
  const api = {
    /** opts: { bus, clock, dom = true } (dom: false skips the window listeners, for offline test engines). */
    attach(opts) {
      if (attached) return;
      attached = true;
      bus = opts.bus;
      clock = opts.clock;
      bus.on("duel:config", onConfig);
      bus.on("duel:phase", onPhase);
      bus.on("duel:press", (p) => {
        const t = p.at ?? clock.now();
        fire(p.role === "slapper" ? "lockSlapper" : "lockDefender", t, { who: p.who });
        if (p.who === "you" && riserOn) fire("dip", t, { id: "riser", depth: 0.63, hold: 0.2 }); // -4 dB for 200 ms
      });
      bus.on("duel:early", () => fire("early", clock.now()));
      bus.on("duel:beat", onBeat);
      clock.onTick((now) => tick(now));
      if (typeof window === "undefined" || opts.dom === false) return;
      if (!clock.capture) {
        const u = () => api.unlock();
        for (const type of ["pointerdown", "keydown", "touchend", "click"]) window.addEventListener(type, u, { capture: true, passive: true });
        // The app's scheduler pattern: keep music on time even when animation frames stall (rAF drives the clock).
        setInterval(() => tick(clock.now()), 25);
        document.addEventListener("visibilitychange", () => {
          if (!ctx || !unlocked) return;
          if (document.hidden) ctx.suspend().catch(() => {});
          else ctx.resume().catch(() => {});
        });
      }
      // UI taps, like the app's Shell: every button / link press plays "tap" (or its data-sfx name), tabs "tab",
      // switches / segmented buttons / the HUD sound button "toggle". data-sfx="none" opts out. Silent during intro and live, where the press itself has a sound (lock / early).
      // Registered after unlock so the very first tap is heard.
      window.addEventListener("pointerdown", (ev) => autoTap(ev.target), { capture: true, passive: true });
    },

    /** Create / resume the AudioContext. Call from a user gesture (attach() installs the listeners). */
    unlock() {
      if (capture() || typeof window === "undefined") return;
      // iOS: play as media, so the ringer switch does not silence the game (Safari 16.4+)
      try {
        if (navigator.audioSession && navigator.audioSession.type !== "playback") navigator.audioSession.type = "playback";
      } catch {
        /* not supported */
      }
      if (!ctx) {
        const C = window.AudioContext || window.webkitAudioContext;
        if (!C) return;
        try {
          ctx = new C({ latencyHint: "interactive" });
          live.ctx = ctx;
          live.mix = buildMixer(ctx);
        } catch (err) {
          console.warn("[sound] no WebAudio", err);
          ctx = null;
          return;
        }
      }
      if (ctx.state === "suspended") ctx.resume().catch(() => {});
      if (!unlocked) {
        unlocked = true;
        anchor = null;
        const now = clock ? clock.now() : 0;
        fire("gate", now, { sfx: sfxOn, music: musicOn });
        if (seq.track) fire("fade", now, { track: seq.track, to: 1, tc: 0.3 });
      }
    },

    /** Play a named sound now (UI: "tap", "toggle" {on}, "select" {n}, …; any name in sound-lib.js SFX). */
    play(name, opts) {
      if (!clock || !SFX[name]) return;
      if (name === "tap" && clock.now() - lastAutoTap < 350) return; // the pointerdown already tapped
      fire(name, clock.now(), typeof opts === "number" ? { n: opts } : opts || {});
    },

    /** Force a music track now (lab use): "groove" | "duel" | null. */
    setTrack(track) {
      if (!clock) return;
      const now = clock.now();
      if (!track) return stopTrack(now, 0.2);
      if (seq.track === track) return;
      stopTrack(now, 0.15);
      seq.pending = { track, at: now, stepMs: TRACKS[track].stepMs, tc: 0.05 };
    },

    /**
     * Re-render everything logged so far in an OfflineAudioContext.
     * opts: from (clock ms that maps to 0 s, default 0), stem ("all" | "music" | "sfx"), sampleRate (48000),
     * levels (LEVELS overrides, tests).
     */
    async renderOffline(durationMs, opts = {}) {
      const OAC = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
      if (!OAC) return null;
      const from = opts.from ?? 0;
      const sr = opts.sampleRate ?? 48000;
      const stem = opts.stem ?? "all";
      const dur = Math.max(0.05, durationMs / 1000);
      const skip = Math.round(CHAIN_LATENCY * sr); // rendered, then dropped: the chain's look-ahead delay
      const octx = new OAC(2, Math.ceil(dur * sr) + skip, sr);
      const T = { ctx: octx, mix: buildMixer(octx, { levels: opts.levels }), handles: new Map() };
      const keep = (e) => (stem === "music" ? MUSIC_ONLY.has(e.name) || e.name === "gate" : stem === "sfx" ? !MUSIC_ONLY.has(e.name) : true);
      for (const e of log) if (e.t < from && (e.name === "fade" || e.name === "gate")) playEntry(T, e, 0);
      const list = log
        .map((e, i) => ({ e, i }))
        .filter(({ e }) => e.t >= from && e.t < from + durationMs && keep(e))
        .sort((a, b) => a.e.t - b.e.t || a.i - b.i)
        .map((x) => x.e);
      let i = 0;
      const until = (lim) => {
        while (i < list.length && (list[i].t - from) / 1000 < lim) {
          const e = list[i++];
          playEntry(T, e, Math.max(0, (e.t - from) / 1000));
        }
      };
      // Schedule in half-second chunks (suspend/resume) so long renders never hold every node at once.
      const CH = 0.5;
      until(2 * CH);
      for (let s = CH; s < dur - 0.02; s += CH) {
        const at = s;
        octx.suspend(at).then(() => {
          until(at + 2 * CH);
          octx.resume();
        });
      }
      const raw = await octx.startRendering();
      const buf = octx.createBuffer(raw.numberOfChannels, raw.length - skip, sr);
      const fadeN = Math.min(buf.length, Math.floor(sr * 0.01));
      for (let c = 0; c < buf.numberOfChannels; c++) {
        const d = buf.getChannelData(c);
        d.set(raw.getChannelData(c).subarray(skip));
        for (let k = 0; k < fadeN; k++) d[d.length - 1 - k] *= k / fadeN;
      }
      return buf;
    },

    toWav,

    /** Convenience for capture tools: renderOffline → 16-bit WAV → base64 string. */
    async renderWavBase64(durationMs, opts) {
      return toBase64(toWav(await api.renderOffline(durationMs, opts)));
    },

    /** A copy of the sound log ({t, name, opts}). */
    log: () => log.slice(),
    /** Live scheduling of the last sounds (debug): clock t and now (ms), ctx.currentTime and the start time (s). */
    timing: () => timing.slice(),
    clearLog() {
      log = [];
    },
    get state() {
      return { unlocked, sfxOn, musicOn, track: seq.track, ctxState: ctx?.state ?? null, logged: log.length };
    },
  };
  return api;
}

export const sound = createSound();
