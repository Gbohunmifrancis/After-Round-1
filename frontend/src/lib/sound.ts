"use client";

import { mediaUrl } from "./assets";
import { gameApi } from "./game-api";

/**
 * After Round 1 sound engine. Everything is synthesized with WebAudio (no sample files, no licensing questions):
 * percussion (kick, rim, shaker, agogo bell, talking drum, log drum), a highlife-style pluck, chord pads,
 * a generated reverb, two looping music tracks and ~20 UI/game effects.
 *
 * Admins can upload a replacement for a sound event (GET /content/sounds → { "slap.hit": "/uploads/…" }). When one
 * exists it plays instead of the synthesized sound; music overrides loop in place of the sequencer.
 */

export type SfxName =
  | "tap"
  | "tab"
  | "open"
  | "close"
  | "select"
  | "lock"
  | "coin"
  | "coins"
  | "purchase"
  | "checkout"
  | "tick"
  | "tickUrgent"
  | "ready"
  | "set"
  | "slam"
  | "count"
  | "win"
  | "lose"
  | "levelUp"
  | "chest"
  | "error"
  | "notify"
  | "whoosh"
  | "spotlight"
  | "online"
  | "power";

/** App sound → admin sound event (backend CatalogSeed.SoundEvents). */
const SOUND_EVENT: Partial<Record<SfxName, string>> = {
  tap: "ui.tap",
  ready: "reveal.ready",
  set: "reveal.set",
  slam: "reveal.slam",
  win: "round.win",
  lose: "round.lose",
  coin: "coins.gain",
  coins: "coins.gain",
  power: "power.used",
};

let overridesPromise: Promise<Record<string, string>> | null = null;

/**
 * Bundled recordings (frontend/public/assets/generated, from the brand asset pack): the lobby, room and champion music and the real
 * slap and dodge sounds. An admin upload for the same event replaces any of them.
 */
const BUILT_IN: Record<string, string> = {
  "music.lobby": "/assets/generated/music/lagos-night-beat.mp3",
  "music.room": "/assets/generated/music/yard-chant.mp3",
  "music.finale": "/assets/generated/music/owambe-finale.mp3",
  "slap.hit": "/assets/generated/sfx/palm-impact.mp3",
  "slap.whiff": "/assets/generated/sfx/dodge-thump.mp3",
};

/** Sounds by event, as absolute URLs: the bundled ones, with admin uploads on top. Loaded once per page. */
export function loadSoundOverrides(): Promise<Record<string, string>> {
  overridesPromise ??= gameApi
    .sounds()
    .then((map) => ({ ...BUILT_IN, ...Object.fromEntries(Object.entries(map ?? {}).map(([k, v]) => [k, mediaUrl(v)])) }))
    .catch(() => {
      overridesPromise = null;
      return { ...BUILT_IN };
    });
  return overridesPromise;
}

/** "chant": the soft woro drum groove under the table's song (tempo from the match pace, see setChantTempo). */
export type Track = "lobby" | "match" | "chant" | "room" | "finale";

/** The table's song, line by line, as the lyric strip shows it. Every "gbede ooh" is a drop. */
export const CHANT_LINES = ["After round one", "original Panadol Extra", "otungbede ooh", "gbede ooh", "gbede ooh", "gbede ooh"];

/** Overall loudness (the slider scales this) and the music under it: kept low so effects and voices sit on top. */
const MASTER_LEVEL = 0.6;
const MUSIC_LEVEL = 0.26;

/**
 * Low-end phones (few cores or little memory) get a lighter mix (no pads or plucks in the music) and a longer scheduling look-ahead,
 * so a busy main thread doesn't make the beat stutter.
 */
const LOW_END =
  typeof navigator !== "undefined" &&
  ((navigator.hardwareConcurrency ?? 8) <= 4 || ((navigator as unknown as { deviceMemory?: number }).deviceMemory ?? 8) <= 3);
const LOOKAHEAD_S = LOW_END ? 0.4 : 0.2;
const TICK_MS = LOW_END ? 70 : 40;

const A4 = 440;
const midi = (n: number) => A4 * Math.pow(2, (n - 69) / 12);

class SoundEngine {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private sfxBus!: GainNode;
  private musicBus!: GainNode;
  private reverbSend!: GainNode;
  private noise!: AudioBuffer;
  private sfxOn = true;
  private musicOn = true;
  private volume = 0.8;
  private track: Track | null = null;
  private wantTrack: Track | null = null;
  private schedulerId: ReturnType<typeof setInterval> | null = null;
  private step = 0;
  private nextStepTime = 0;
  private unlocked = false;
  private overrides: Record<string, string> = {};
  private buffers = new Map<string, AudioBuffer | null>();
  private loop: { src: AudioBufferSourceNode; gain: GainNode } | null = null;
  private chantBpm = 96;
  /** Paused by the host (Lagos Life backgrounds the game or opens its pay sheet): silent until released. */
  private held = false;

  /** Must be called from a user gesture at least once (autoplay policy). Safe to call repeatedly. */
  unlock() {
    if (typeof window === "undefined") return;
    if (!this.ctx) {
      try {
        const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        this.ctx = new Ctor({ latencyHint: "interactive" });
      } catch {
        return;
      }
      this.build();
      // Minimised, locked or switched away: everything goes quiet (and stops using the CPU) until the app is back.
      const sync = () => {
        if (!this.ctx) return;
        if (document.visibilityState === "hidden" || this.held) void this.ctx.suspend();
        else if (this.unlocked) void this.ctx.resume();
      };
      document.addEventListener("visibilitychange", sync);
      window.addEventListener("pagehide", () => void this.ctx?.suspend());
      window.addEventListener("pageshow", sync);
    }
    if (this.ctx.state === "suspended" && document.visibilityState !== "hidden" && !this.held) void this.ctx.resume();
    if (!this.unlocked) {
      this.unlocked = true;
      if (this.wantTrack) this.startMusic(this.wantTrack);
      void loadSoundOverrides().then((map) => {
        this.overrides = map;
        this.decodeOverrides();
      });
    }
  }

  /** Host pause (Vatar onPause / onResume): everything goes quiet while held. */
  hold(paused: boolean) {
    this.held = paused;
    if (!this.ctx) return;
    if (paused) void this.ctx.suspend();
    else if (this.unlocked && document.visibilityState !== "hidden") void this.ctx.resume();
  }

  /** Decodes the effect overrides now; music (a few MB each) only when its track plays (loadMusic). */
  private decodeOverrides() {
    const c = this.ctx;
    if (!c) return;
    for (const [event, url] of Object.entries(this.overrides)) {
      if (this.buffers.has(event) || (event.startsWith("music.") && event !== `music.${this.track}`)) continue;
      this.buffers.set(event, null);
      fetch(url)
        .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
        .then((b) => c.decodeAudioData(b))
        .then((buf) => {
          this.buffers.set(event, buf);
          if (this.track && event === `music.${this.track}`) this.startMusic(this.track);
        })
        .catch(() => this.buffers.delete(event));
    }
  }

  private playBuffer(buf: AudioBuffer, out: AudioNode, loop = false, gain = 1) {
    const c = this.ctx!;
    const src = c.createBufferSource();
    src.buffer = buf;
    src.loop = loop;
    const g = c.createGain();
    g.gain.value = gain;
    src.connect(g).connect(out);
    src.start(c.currentTime + 0.005);
    return { src, gain: g };
  }

  private build() {
    const c = this.ctx!;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 12;
    comp.ratio.value = 4;
    comp.attack.value = 0.004;
    comp.release.value = 0.2;
    this.master = c.createGain();
    this.master.gain.value = this.volume * MASTER_LEVEL;
    this.master.connect(comp).connect(c.destination);
    this.sfxBus = c.createGain();
    this.sfxBus.gain.value = this.sfxOn ? 1 : 0;
    this.sfxBus.connect(this.master);
    this.musicBus = c.createGain();
    this.musicBus.gain.value = this.musicOn ? MUSIC_LEVEL : 0;
    this.musicBus.connect(this.master);

    // Noise buffer shared by shaker, rim, claps, whooshes.
    const len = c.sampleRate * 1.5;
    this.noise = c.createBuffer(1, len, c.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

    // Generated room reverb (exponentially decaying stereo noise).
    const ir = c.createBuffer(2, c.sampleRate * 1.8, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = ir.getChannelData(ch);
      for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / data.length, 3.2);
    }
    const conv = c.createConvolver();
    conv.buffer = ir;
    this.reverbSend = c.createGain();
    this.reverbSend.gain.value = 0.28;
    this.reverbSend.connect(conv).connect(this.master);
  }

  configure(opts: { sfx?: boolean; music?: boolean; volume?: number }) {
    if (opts.sfx !== undefined) this.sfxOn = opts.sfx;
    if (opts.music !== undefined) this.musicOn = opts.music;
    if (opts.volume !== undefined) this.volume = opts.volume;
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.sfxBus.gain.setTargetAtTime(this.sfxOn ? 1 : 0, t, 0.02);
    this.musicBus.gain.setTargetAtTime(this.musicOn ? MUSIC_LEVEL : 0, t, 0.25);
    this.master.gain.setTargetAtTime(this.volume * MASTER_LEVEL, t, 0.05);
    if (this.musicOn && this.wantTrack && !this.track && this.unlocked) this.startMusic(this.wantTrack);
  }

  get ready() {
    return !!this.ctx && this.unlocked;
  }

  // ---------------------------------------------------------------------------
  // Instruments (all take an absolute AudioContext time and a destination bus)
  // ---------------------------------------------------------------------------

  private env(g: GainNode, t: number, peak: number, attack: number, decay: number) {
    g.gain.cancelScheduledValues(t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }

  private osc(type: OscillatorType, freq: number, t: number, dur: number, out: AudioNode, peak: number, attack = 0.005, freqEnd?: number, reverb = 0) {
    const c = this.ctx!;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (freqEnd) o.frequency.exponentialRampToValueAtTime(freqEnd, t + dur);
    this.env(g, t, peak, attack, dur);
    o.connect(g).connect(out);
    if (reverb > 0) {
      const s = c.createGain();
      s.gain.value = reverb;
      g.connect(s).connect(this.reverbSend);
    }
    o.start(t);
    o.stop(t + attack + dur + 0.05);
  }

  private noiseHit(t: number, dur: number, out: AudioNode, peak: number, type: BiquadFilterType, freq: number, q = 1, freqEnd?: number, reverb = 0) {
    const c = this.ctx!;
    const src = c.createBufferSource();
    src.buffer = this.noise;
    const f = c.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, t);
    if (freqEnd) f.frequency.exponentialRampToValueAtTime(freqEnd, t + dur);
    f.Q.value = q;
    const g = c.createGain();
    this.env(g, t, peak, 0.002, dur);
    src.connect(f).connect(g).connect(out);
    if (reverb > 0) {
      const s = c.createGain();
      s.gain.value = reverb;
      g.connect(s).connect(this.reverbSend);
    }
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.05);
  }

  private kick(t: number, out: AudioNode, peak = 0.9) {
    this.osc("sine", 140, t, 0.32, out, peak, 0.002, 42);
    this.noiseHit(t, 0.02, out, peak * 0.25, "lowpass", 1800);
  }

  private rim(t: number, out: AudioNode, peak = 0.3) {
    this.osc("triangle", 1650, t, 0.035, out, peak, 0.001, 900);
    this.noiseHit(t, 0.03, out, peak * 0.7, "bandpass", 3200, 4);
  }

  private clap(t: number, out: AudioNode, peak = 0.4) {
    for (let i = 0; i < 3; i++) this.noiseHit(t + i * 0.011, 0.02, out, peak * 0.6, "bandpass", 1400, 1.2);
    this.noiseHit(t + 0.033, 0.16, out, peak, "bandpass", 1300, 1.0, undefined, 0.5);
  }

  private shaker(t: number, out: AudioNode, accent: boolean) {
    this.noiseHit(t, accent ? 0.07 : 0.04, out, accent ? 0.12 : 0.06, "highpass", 7000, 0.8);
  }

  /** Agogo / gankogui bell — the West African timeline instrument. */
  private bell(t: number, out: AudioNode, high: boolean, peak = 0.13) {
    const f = high ? 1180 : 880;
    this.osc("square", f, t, 0.22, out, peak * 0.45, 0.001);
    this.osc("sine", f * 2.76, t, 0.12, out, peak * 0.35, 0.001);
    this.osc("triangle", f * 1.5, t, 0.18, out, peak * 0.3, 0.001, undefined, 0.2);
  }

  /** Talking drum: membrane tone with a pitch bend squeezed by the drummer's arm. */
  talkingDrum(t: number, from: number, to: number, out: AudioNode = this.sfxBus, peak = 0.55, dur = 0.32) {
    if (!this.ctx) return;
    this.osc("sine", from, t, dur, out, peak, 0.004, to, 0.25);
    this.osc("triangle", from * 1.5, t, dur * 0.6, out, peak * 0.25, 0.004, to * 1.5);
    this.noiseHit(t, 0.025, out, peak * 0.3, "bandpass", 900, 2);
  }

  /** Amapiano-style log drum bass. */
  private logDrum(t: number, note: number, out: AudioNode, peak = 0.38) {
    const f = midi(note);
    this.osc("sine", f * 1.9, t, 0.42, out, peak, 0.004, f);
    this.osc("square", f, t, 0.14, out, peak * 0.12, 0.004);
  }

  /** Clean highlife guitar pluck (two detuned triangles + quick lowpass decay). */
  private pluck(t: number, note: number, out: AudioNode, peak = 0.09) {
    const c = this.ctx!;
    const f = midi(note);
    const lp = c.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(4200, t);
    lp.frequency.exponentialRampToValueAtTime(700, t + 0.3);
    lp.connect(out);
    const s = c.createGain();
    s.gain.value = 0.35;
    lp.connect(s).connect(this.reverbSend);
    this.osc("triangle", f, t, 0.38, lp, peak, 0.003);
    this.osc("sawtooth", f * 1.003, t, 0.25, lp, peak * 0.35, 0.003);
  }

  private pad(t: number, notes: number[], dur: number, out: AudioNode, peak = 0.035) {
    const c = this.ctx!;
    const lp = c.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 1300;
    lp.connect(out);
    const s = c.createGain();
    s.gain.value = 0.6;
    lp.connect(s).connect(this.reverbSend);
    for (const n of notes) {
      const o = c.createOscillator();
      const o2 = c.createOscillator();
      const g = c.createGain();
      o.type = "triangle";
      o2.type = "sine";
      o.frequency.value = midi(n);
      o2.frequency.value = midi(n) * 1.004;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(peak, t + 0.35);
      g.gain.setValueAtTime(peak, t + dur - 0.3);
      g.gain.linearRampToValueAtTime(0.0001, t + dur);
      o.connect(g);
      o2.connect(g);
      g.connect(lp);
      o.start(t);
      o2.start(t);
      o.stop(t + dur + 0.05);
      o2.stop(t + dur + 0.05);
    }
  }

  private marimba(t: number, note: number, out: AudioNode, peak = 0.3) {
    const f = midi(note);
    this.osc("sine", f, t, 0.35, out, peak, 0.002, undefined, 0.3);
    this.osc("sine", f * 4, t, 0.06, out, peak * 0.25, 0.001);
  }

  // ---------------------------------------------------------------------------
  // Sound effects
  // ---------------------------------------------------------------------------

  play(name: SfxName, param = 0) {
    if (!this.ctx || !this.sfxOn) return;
    const c = this.ctx;
    const t = c.currentTime + 0.005;
    const out = this.sfxBus;
    const event = SOUND_EVENT[name];
    const custom = event ? this.buffers.get(event) : null;
    if (custom) {
      this.playBuffer(custom, out, false, 0.9);
      return;
    }
    switch (name) {
      case "tap":
        this.osc("sine", 820, t, 0.06, out, 0.22, 0.001, 520);
        this.noiseHit(t, 0.015, out, 0.08, "bandpass", 2500, 3);
        break;
      case "tab":
        this.pluck(t, 76, out, 0.12);
        break;
      case "select":
        this.marimba(t, 72 + (param % 12), out, 0.32);
        break;
      case "open":
        this.noiseHit(t, 0.22, out, 0.12, "bandpass", 500, 2, 3500);
        this.marimba(t + 0.08, 79, out, 0.12);
        break;
      case "close":
        this.noiseHit(t, 0.18, out, 0.1, "bandpass", 3000, 2, 500);
        break;
      case "whoosh":
        this.noiseHit(t, 0.35, out, 0.18, "bandpass", 300, 1.5, 4000, 0.3);
        break;
      case "lock":
        this.osc("square", 300, t, 0.05, out, 0.18, 0.001, 140);
        this.kick(t, out, 0.45);
        this.rim(t + 0.06, out, 0.35);
        this.bell(t + 0.08, out, true, 0.1);
        break;
      case "coin":
        this.osc("square", midi(83), t, 0.07, out, 0.09, 0.001);
        this.osc("square", midi(88), t + 0.07, 0.28, out, 0.09, 0.001, undefined, 0.2);
        break;
      case "coins":
        for (let i = 0; i < 6; i++) {
          this.osc("square", midi(83 + (i % 3) * 2), t + i * 0.06, 0.05, out, 0.06, 0.001);
          this.osc("square", midi(88 + (i % 3) * 2), t + i * 0.06 + 0.04, 0.12, out, 0.06, 0.001);
        }
        break;
      case "purchase":
        this.play("coins");
        [76, 79, 84, 88].forEach((n, i) => this.marimba(t + 0.3 + i * 0.07, n, out, 0.22));
        break;
      case "checkout":
        // Cash register: the drawer clunk, a bright "ka-ching" bell pair, a shower of coins, then a rising flourish.
        this.noiseHit(t, 0.09, out, 0.35, "bandpass", 420, 1.2);
        this.osc("triangle", 180, t, 0.08, out, 0.25, 0.001);
        this.bell(t + 0.06, out, true, 0.24);
        this.bell(t + 0.16, out, true, 0.28);
        this.osc("sine", midi(96), t + 0.16, 0.6, out, 0.08, 0.002);
        for (let i = 0; i < 10; i++) {
          this.osc("square", midi(84 + (i % 4) * 2), t + 0.26 + i * 0.045, 0.05, out, 0.05, 0.001);
          this.osc("square", midi(91 + (i % 3) * 2), t + 0.26 + i * 0.045 + 0.03, 0.1, out, 0.045, 0.001);
        }
        [72, 76, 79, 84, 88].forEach((n, i) => this.marimba(t + 0.75 + i * 0.07, n, out, 0.24));
        break;
      case "tick":
        this.rim(t, out, 0.22);
        break;
      case "tickUrgent":
        this.rim(t, out, 0.35);
        this.osc("sine", 1320, t, 0.08, out, 0.12, 0.001);
        break;
      case "ready":
        this.talkingDrum(t, 190, 150, out, 0.6);
        break;
      case "set":
        this.talkingDrum(t, 230, 175, out, 0.65);
        break;
      case "slam":
        this.kick(t, out, 1.0);
        this.osc("sine", 70, t, 0.6, out, 0.7, 0.002, 38);
        this.noiseHit(t, 0.25, out, 0.45, "lowpass", 2400, 0.7, 300, 0.6);
        this.clap(t + 0.01, out, 0.35);
        break;
      case "count":
        this.marimba(t, 60 + [0, 2, 4, 7, 9, 12, 14, 16, 19, 21][param % 10], out, 0.32);
        break;
      case "spotlight":
        this.osc("triangle", midi(84 + (param % 5)), t, 0.12, out, 0.08, 0.002, undefined, 0.3);
        break;
      case "win": {
        const seq = [67, 71, 74, 79, 83, 86];
        seq.forEach((n, i) => this.marimba(t + i * 0.085, n, out, 0.3));
        this.bell(t + 0.5, out, true, 0.2);
        this.bell(t + 0.62, out, false, 0.18);
        this.bell(t + 0.74, out, true, 0.2);
        this.pad(t + 0.45, [67, 71, 74, 79], 1.4, out, 0.05);
        // crowd cheer swell
        this.noiseHit(t + 0.4, 1.4, out, 0.12, "bandpass", 1100, 0.6, 1800, 0.6);
        this.play("coins");
        break;
      }
      case "lose":
        this.talkingDrum(t, 200, 110, out, 0.55, 0.6);
        this.osc("sawtooth", 233, t + 0.1, 0.7, out, 0.06, 0.02, 155, 0.3);
        this.osc("sawtooth", 220, t + 0.45, 0.9, out, 0.05, 0.02, 130, 0.3);
        break;
      case "levelUp": {
        [72, 76, 79, 84, 88, 91, 96].forEach((n, i) => this.marimba(t + i * 0.06, n, out, 0.26));
        this.pad(t + 0.4, [72, 76, 79, 84], 1.6, out, 0.06);
        this.noiseHit(t + 0.4, 1.2, out, 0.06, "highpass", 8000, 0.5, undefined, 0.8);
        break;
      }
      case "chest":
        this.noiseHit(t, 0.3, out, 0.16, "bandpass", 400, 1.5, 2500);
        this.kick(t + 0.28, out, 0.5);
        this.play("coins");
        [79, 83, 86, 91].forEach((n, i) => this.marimba(t + 0.45 + i * 0.08, n, out, 0.24));
        break;
      case "error":
        this.osc("square", 196, t, 0.1, out, 0.1, 0.002);
        this.osc("square", 147, t + 0.11, 0.18, out, 0.1, 0.002);
        break;
      case "notify":
        this.bell(t, out, true, 0.2);
        this.bell(t + 0.13, out, false, 0.18);
        break;
      case "online":
        // Somebody arrived: a rising talking-drum "hello" and two bright bells.
        this.talkingDrum(t, 150, 230, out, 0.35, 0.22);
        this.bell(t + 0.16, out, false, 0.16);
        this.bell(t + 0.28, out, true, 0.2);
        this.shaker(t + 0.28, out, true);
        break;
      case "power":
        // Diabolical: a detuned minor drone, a reversed-feeling swell and a low talking-drum answer.
        this.osc("sawtooth", midi(45), t, 0.9, out, 0.05, 0.25, midi(44), 0.5);
        this.osc("sawtooth", midi(45) * 1.012, t, 0.9, out, 0.05, 0.25, midi(44) * 1.012, 0.5);
        this.noiseHit(t, 0.7, out, 0.08, "bandpass", 300, 3, 2400, 0.6);
        [81, 80, 77].forEach((n, i) => this.marimba(t + 0.12 + i * 0.11, n, out, 0.16));
        this.talkingDrum(t + 0.5, 150, 95, out, 0.4, 0.4);
        break;
    }
  }

  // ---------------------------------------------------------------------------
  // Music: 16-step sequencer, 4-bar loops, lookahead scheduling
  // ---------------------------------------------------------------------------

  setTrack(track: Track | null) {
    this.wantTrack = track;
    if (!track) {
      this.stopMusic();
      return;
    }
    if (this.track === track) return;
    if (this.unlocked) this.startMusic(track);
  }

  private startMusic(track: Track) {
    if (!this.ctx) return;
    this.stopMusic();
    this.track = track;
    const key = `music.${track}`;
    const custom = this.buffers.get(key);
    if (custom) {
      this.loop = this.playBuffer(custom, this.musicBus, true, 1.2);
      return;
    }
    // A recording exists but isn't loaded yet: fetch it now (the synthesized groove plays meanwhile, then hands over).
    if (this.overrides[key] && !this.buffers.has(key)) this.decodeOverrides();
    this.step = 0;
    this.nextStepTime = this.ctx.currentTime + 0.1;
    this.schedulerId = setInterval(() => this.schedule(), TICK_MS);
  }

  stopMusic() {
    if (this.schedulerId) clearInterval(this.schedulerId);
    this.schedulerId = null;
    if (this.loop && this.ctx) {
      const { src, gain } = this.loop;
      gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.15);
      src.stop(this.ctx.currentTime + 0.8);
    }
    this.loop = null;
    this.track = null;
  }

  /** The chant's tempo (the match pace: Relaxed 84, Normal 96, Quick 112). */
  setChantTempo(bpm: number) {
    this.chantBpm = Math.min(140, Math.max(60, bpm || 96));
  }

  private bpm() {
    return this.track === "chant" ? this.chantBpm : this.track === "match" ? 116 : 104;
  }

  /** Current beat phase in [0,1) of a quarter note, for syncing visuals to the music. */
  beatPhase(): number {
    if (!this.ctx || !this.track) return (performance.now() / 1000 * (104 / 60)) % 1;
    return (this.ctx.currentTime * (this.bpm() / 60)) % 1;
  }

  /**
   * The table's song. "song" is the whole call ("After round one, original Panadol Extra, otungbede ooh"), sung when a round starts;
   * "gbede" is one "gbede ooh", sung on every drop. An admin-uploaded recording (sound events chant.song / chant.gbede) is played
   * when there is one (no synthetic voice), and every "gbede" gets its drum hit. Silent when sound effects are off.
   */
  sing(line: "song" | "gbede") {
    if (!this.ctx || !this.sfxOn) return;
    const t = this.ctx.currentTime + 0.01;
    const custom = this.buffers.get(line === "song" ? "chant.song" : "chant.gbede");
    if (line === "gbede") {
      // The drop: a deep talking-drum "gbe-de" under the voice.
      this.talkingDrum(t, 180, 120, this.sfxBus, 0.55, 0.22);
      this.talkingDrum(t + 0.18, 230, 140, this.sfxBus, 0.5, 0.3);
      this.kick(t + 0.18, this.sfxBus, 0.5);
    }
    if (custom) this.playBuffer(custom, this.sfxBus, false, 1);
  }

  private schedule() {
    if (!this.ctx || !this.track) return;
    if (!this.musicOn) {
      this.nextStepTime = this.ctx.currentTime + 0.1;
      return;
    }
    const stepDur = 60 / this.bpm() / 4;
    // Fell far behind (the tab was throttled): skip ahead instead of firing a burst of late notes.
    if (this.nextStepTime < this.ctx.currentTime - 0.25) this.nextStepTime = this.ctx.currentTime + 0.05;
    while (this.nextStepTime < this.ctx.currentTime + LOOKAHEAD_S) {
      this.playStep(this.step, this.nextStepTime, stepDur);
      this.nextStepTime += stepDur;
      this.step = (this.step + 1) % 64;
    }
  }

  /** The woro groove under the chant: soft talking drums, shekere, a bell timeline and a low pulse. Quiet, so voices sit on top. */
  private playWoro(step: number, t: number) {
    const out = this.musicBus;
    const s = step % 16;
    const bar = Math.floor(step / 16) % 4;
    const on = (pattern: string) => pattern[s] === "x";
    if (on("x.......x.......")) this.kick(t, out, 0.38);
    this.shaker(t, out, s % 4 === 2);
    if (on("x.x.xx.x.x.x....")) this.bell(t, out, s % 8 === 0, 0.045);
    // Talking drum call and answer: "gbe-de" shapes, higher at the end of each phrase.
    if (on("x..x....x.x.....")) {
      const lift = bar === 3 ? 40 : 0;
      this.talkingDrum(t, (s === 0 ? 170 : s === 3 ? 200 : 185) + lift, s === 0 ? 120 : 150, out, 0.22, 0.2);
    }
    if (on("......x.......x.")) this.rim(t, out, 0.12);
  }

  private playStep(step: number, t: number, stepDur: number) {
    if (this.track === "chant") {
      this.playWoro(step, t);
      return;
    }
    const out = this.musicBus;
    const s = step % 16;
    const bar = Math.floor(step / 16);
    const match = this.track === "match";
    const on = (pattern: string) => pattern[s] === "x";

    // Chord loop: Am7 – Fmaj7 – Cmaj7 – G (highlife-friendly, warm)
    const chords = [
      [57, 60, 64, 67],
      [53, 57, 60, 64],
      [48, 52, 55, 59],
      [55, 59, 62, 65],
    ];
    const roots = [45, 41, 48, 43];
    const chord = chords[bar];

    if (s === 0 && !LOW_END) this.pad(t, chord, stepDur * 16, out, match ? 0.022 : 0.03);

    if (on(match ? "x.....x.x...x..." : "x.....x...x.x...")) this.kick(t, out, match ? 0.75 : 0.6);
    if (on("....x.......x...")) this.rim(t, out, 0.22);
    if (match && on("....x.......x..x")) this.clap(t, out, 0.18);
    this.shaker(t, out, s % 2 === 1);
    if (on("x.x..x.x.x..x.x.")) this.bell(t, out, s % 4 === 0 || s === 9, match ? 0.07 : 0.055);

    // Log drum bass line with octave jumps.
    const bassPattern = match ? "x..x..x...x.x..x" : "x.....x...x..x..";
    if (on(bassPattern)) {
      const offs = [0, 0, 12, 7, 0, 10, 12, 7];
      this.logDrum(t, roots[bar] + offs[(s + bar) % offs.length] - 12, out, match ? 0.32 : 0.26);
    }

    // Highlife pluck: arpeggiated chord tones on the off-beats.
    if (!LOW_END && on(".x.x.xx..x.x.x.x")) {
      const arp = [chord[0] + 12, chord[1] + 12, chord[2] + 12, chord[3] + 12, chord[2] + 12, chord[1] + 12];
      this.pluck(t, arp[(s + bar * 3) % arp.length], out, match ? 0.06 : 0.07);
    }

    // Talking drum fill at the end of each 4-bar phrase.
    if (bar === 3 && s >= 12) {
      const f = [210, 240, 190, 260][s - 12];
      this.talkingDrum(t, f, f * 0.75, out, 0.25, 0.18);
    }
    if (match && bar === 1 && (s === 14 || s === 15)) this.talkingDrum(t, 180 + s * 6, 150, out, 0.18, 0.14);
  }
}

export const sound = new SoundEngine();

export function sfx(name: SfxName, param?: number) {
  sound.play(name, param);
}
