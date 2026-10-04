// Every sound in the duel, as (ctx, dest, when, opts) functions built from the app's instruments
// (sound-kit.js). APP holds the app's own effects unchanged; DUEL holds the new ones, made from the same
// instruments so the duel sounds like the same game. musicStep() plays one 16th of a music track.
import { bell, clap, gainNode, into, kick, logDrum, marimba, midi, noiseHit, osc, pad, pluck, rim, shaker, talkingDrum, voice } from "./sound-kit.js";

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const num = (p, d = 0) => (typeof p === "number" ? p : typeof p?.n === "number" ? p.n : d);

// ---------------------------------------------------------------------------------------------------------
// The app's effects (frontend/src/lib/sound.ts play()), same recipes and levels.
// ---------------------------------------------------------------------------------------------------------
export const APP = {
  tap(c, d, t) {
    const o = voice(c, d);
    osc(o, "sine", 820, t, 0.06, 0.22, 0.001, 520);
    noiseHit(o, t, 0.015, 0.08, "bandpass", 2500, 3);
  },
  tab: (c, d, t) => pluck(voice(c, d), t, 76, 0.12),
  select: (c, d, t, p) => marimba(voice(c, d), t, 72 + (num(p) % 12), 0.32),
  open(c, d, t) {
    const o = voice(c, d);
    noiseHit(o, t, 0.22, 0.12, "bandpass", 500, 2, 3500);
    marimba(o, t + 0.08, 79, 0.12);
  },
  close: (c, d, t) => noiseHit(voice(c, d), t, 0.18, 0.1, "bandpass", 3000, 2, 500),
  whoosh: (c, d, t) => noiseHit(voice(c, d), t, 0.35, 0.18, "bandpass", 300, 1.5, 4000, 0.3),
  lock(c, d, t) {
    const o = voice(c, d);
    osc(o, "square", 300, t, 0.05, 0.18, 0.001, 140);
    kick(o, t, 0.45);
    rim(o, t + 0.06, 0.35);
    bell(o, t + 0.08, true, 0.1);
  },
  coin(c, d, t) {
    const o = voice(c, d);
    osc(o, "square", midi(83), t, 0.07, 0.09, 0.001);
    osc(o, "square", midi(88), t + 0.07, 0.28, 0.09, 0.001, undefined, 0.2);
  },
  coins(c, d, t) {
    const o = voice(c, d);
    for (let i = 0; i < 6; i++) {
      osc(o, "square", midi(83 + (i % 3) * 2), t + i * 0.06, 0.05, 0.06, 0.001);
      osc(o, "square", midi(88 + (i % 3) * 2), t + i * 0.06 + 0.04, 0.12, 0.06, 0.001);
    }
  },
  purchase(c, d, t) {
    APP.coins(c, d, t);
    const o = voice(c, d);
    [76, 79, 84, 88].forEach((n, i) => marimba(o, t + 0.3 + i * 0.07, n, 0.22));
  },
  tick: (c, d, t) => rim(voice(c, d), t, 0.22),
  tickUrgent(c, d, t) {
    const o = voice(c, d);
    rim(o, t, 0.35);
    osc(o, "sine", 1320, t, 0.08, 0.12, 0.001);
  },
  ready: (c, d, t) => talkingDrum(voice(c, d), t, 190, 150, 0.6),
  set: (c, d, t) => talkingDrum(voice(c, d), t, 230, 175, 0.65),
  slam(c, d, t) {
    const o = voice(c, d);
    kick(o, t, 1.0);
    osc(o, "sine", 70, t, 0.6, 0.7, 0.002, 38);
    noiseHit(o, t, 0.25, 0.45, "lowpass", 2400, 0.7, 300, 0.6);
    clap(o, t + 0.01, 0.35);
  },
  count: (c, d, t, p) => marimba(voice(c, d), t, 60 + [0, 2, 4, 7, 9, 12, 14, 16, 19, 21][num(p) % 10], 0.32),
  spotlight: (c, d, t, p) => osc(voice(c, d), "triangle", midi(84 + (num(p) % 5)), t, 0.12, 0.08, 0.002, undefined, 0.3),
  win(c, d, t, p) {
    const o = voice(c, d);
    [67, 71, 74, 79, 83, 86].forEach((n, i) => marimba(o, t + i * 0.085, n, 0.3));
    bell(o, t + 0.5, true, 0.2);
    bell(o, t + 0.62, false, 0.18);
    bell(o, t + 0.74, true, 0.2);
    pad(o, t + 0.45, [67, 71, 74, 79], 1.4, 0.05);
    noiseHit(o, t + 0.4, 1.4, 0.12, "bandpass", 1100, 0.6, 1800, 0.6); // crowd cheer swell
    if (!(p && p.noCoins)) APP.coins(c, d, t);
  },
  lose(c, d, t) {
    const o = voice(c, d);
    talkingDrum(o, t, 200, 110, 0.55, 0.6);
    osc(o, "sawtooth", 233, t + 0.1, 0.7, 0.06, 0.02, 155, 0.3);
    osc(o, "sawtooth", 220, t + 0.45, 0.9, 0.05, 0.02, 130, 0.3);
  },
  levelUp(c, d, t) {
    const o = voice(c, d);
    [72, 76, 79, 84, 88, 91, 96].forEach((n, i) => marimba(o, t + i * 0.06, n, 0.26));
    pad(o, t + 0.4, [72, 76, 79, 84], 1.6, 0.06);
    noiseHit(o, t + 0.4, 1.2, 0.06, "highpass", 8000, 0.5, undefined, 0.8);
  },
  chest(c, d, t) {
    const o = voice(c, d);
    noiseHit(o, t, 0.3, 0.16, "bandpass", 400, 1.5, 2500);
    kick(o, t + 0.28, 0.5);
    APP.coins(c, d, t);
    [79, 83, 86, 91].forEach((n, i) => marimba(o, t + 0.45 + i * 0.08, n, 0.24));
  },
  error(c, d, t) {
    const o = voice(c, d);
    osc(o, "square", 196, t, 0.1, 0.1, 0.002);
    osc(o, "square", 147, t + 0.11, 0.18, 0.1, 0.002);
  },
  notify(c, d, t) {
    const o = voice(c, d);
    bell(o, t, true, 0.2);
    bell(o, t + 0.13, false, 0.18);
  },
};

// ---------------------------------------------------------------------------------------------------------
// Duel effects. Stereo follows the layout: slapper on the left, defender's guard on the right.
// ---------------------------------------------------------------------------------------------------------
const PAN_SLAPPER = -0.35;
const PAN_DEFENDER = 0.35;
const PAN_CONTACT = 0.12;

function panSweep(o, t, from, to, dur) {
  if (!o.panner) return;
  o.panner.pan.setValueAtTime(from, t);
  o.panner.pan.linearRampToValueAtTime(to, t + dur);
}

export const DUEL = {
  /** UI toggle: the app's tab pluck, up when switching on, down when off. */
  toggle(c, d, t, p = {}) {
    const o = voice(c, d);
    osc(o, "sine", 1100, t, 0.03, 0.1, 0.001, 800);
    pluck(o, t, p.on === false ? 71 : 78, 0.11);
  },

  /** Intro: the app's "set" hit on the grid, then a talking-drum roll that lands on the live downbeat.
   *  `when` is the intro start; opts.lead = ms until live (startsAt), opts.stepMs = the duel loop's 16th. */
  introRoll(c, d, t, p = {}) {
    const o = voice(c, d, 0);
    const L = (p.lead ?? 1200) / 1000;
    const S = (p.stepMs ?? 128.57) / 1000;
    talkingDrum(o, t + L - 6 * S, 230, 175, 0.5); // "set"
    [4, 3, 2, 1].forEach((k, i) => talkingDrum(o, t + L - k * S, 205 + i * 16, 168 + i * 14, 0.2 + i * 0.07, 0.11));
    talkingDrum(o, t + L - 0.5 * S, 285, 238, 0.36, 0.08);
    // the downbeat: the drum squeezes up ("go!") with a clap
    talkingDrum(o, t + L, 250, 330, 0.5, 0.22);
    clap(o, t + L, 0.22);
  },

  /** Gauge needle reaching an end of its sweep: a soft rim tick, higher at the right end. */
  gaugeTick(c, d, t, p = {}) {
    const o = voice(c, d, p.high ? 0.25 : -0.25);
    rim(o, t, 0.14);
    osc(o, "sine", p.high ? 2350 : 1760, t, 0.035, 0.07, 0.001);
  },

  /** Slapper's press: the app's lock thunk, then leather creak and a whip-load swish as the arm cocks. */
  lockSlapper(c, d, t, p = {}) {
    const L = p.who === "opp" ? 0.5 : 1;
    const o = voice(c, d, PAN_SLAPPER);
    osc(o, "square", 300, t, 0.05, 0.14 * L, 0.001, 140);
    kick(o, t, 0.36 * L);
    rim(o, t + 0.03, 0.22 * L);
    for (let i = 0; i < 7; i++) noiseHit(o, t + 0.04 + i * 0.016, 0.014, 0.15 * L * (0.55 + i * 0.08), "bandpass", 700 + i * 110, 9); // leather creak
    noiseHit(o, t + 0.05, 0.12, 0.16 * L, "bandpass", 600, 1.4, 3200, 0, 0.08); // whip load
  },

  /** Defender's press: a tense double knock on a woodblock (heard on a phone) over a soft heartbeat. */
  lockDefender(c, d, t, p = {}) {
    const L = p.who === "opp" ? 0.5 : 1;
    const o = voice(c, d, PAN_DEFENDER);
    osc(o, "sine", 74, t, 0.16, 0.26 * L, 0.004, 50); // heartbeat
    osc(o, "triangle", 1180, t, 0.05, 0.5 * L, 0.001, 940); // knock
    osc(o, "sine", 2950, t, 0.02, 0.1 * L, 0.0008); // its click
    noiseHit(o, t, 0.04, 0.7 * L, "bandpass", 1100, 3);
    osc(o, "triangle", 920, t + 0.085, 0.05, 0.42 * L, 0.001, 740); // second knock, lower
    noiseHit(o, t + 0.085, 0.04, 0.56 * L, "bandpass", 980, 3);
    bell(o, t + 0.02, false, 0.06 * L);
  },

  /** Pressed during the intro ("Wait for it…"): the app's error, softer. */
  early(c, d, t) {
    const o = voice(c, d);
    osc(o, "square", 196, t, 0.08, 0.06, 0.002);
    osc(o, "square", 147, t + 0.09, 0.12, 0.06, 0.002);
  },

  /** Tension riser over the live window. Returns a handle: stop(when) fades it out (the duel resolved), dip(when). */
  riser(c, d, t, p = {}) {
    const D = (p.durMs ?? 2500) / 1000;
    const pulse = 1000 / (p.stepMs ?? 128.57); // tremolo locked to the duel loop's 16ths
    const out = gainNode(c, 1, d);
    const o = voice(c, out, 0);
    // swelling band of noise
    const src = c.createBufferSource();
    src.buffer = o.noise;
    src.loop = true;
    const bp = c.createBiquadFilter();
    bp.type = "bandpass";
    bp.Q.value = 2.2;
    bp.frequency.setValueAtTime(380, t);
    bp.frequency.exponentialRampToValueAtTime(4200, t + D);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.06, t + 0.25);
    g.gain.exponentialRampToValueAtTime(0.42, t + D * 0.95);
    g.gain.exponentialRampToValueAtTime(0.0001, t + D + 0.25);
    src.connect(bp).connect(g).connect(o.out);
    src.start(t, o.rng() * 0.5);
    src.stop(t + D + 0.3);
    // rising tone: two detuned saws through an opening lowpass, pulsing on the 16ths
    const lp = c.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(420, t);
    lp.frequency.exponentialRampToValueAtTime(2600, t + D);
    const trem = c.createGain();
    trem.gain.value = 0.6;
    const lfo = c.createOscillator();
    const lfoAmt = c.createGain();
    lfo.frequency.value = pulse;
    lfoAmt.gain.value = 0.4;
    lfo.connect(lfoAmt).connect(trem.gain);
    const tg = c.createGain();
    tg.gain.setValueAtTime(0.0001, t);
    tg.gain.linearRampToValueAtTime(0.012, t + 0.25);
    tg.gain.exponentialRampToValueAtTime(0.085, t + D * 0.95);
    tg.gain.exponentialRampToValueAtTime(0.0001, t + D + 0.25);
    for (const det of [1, 1.006]) {
      const s = c.createOscillator();
      s.type = "sawtooth";
      s.frequency.setValueAtTime(midi(57) * det, t);
      s.frequency.exponentialRampToValueAtTime(midi(64) * det, t + D);
      s.connect(lp);
      s.start(t);
      s.stop(t + D + 0.3);
    }
    lp.connect(trem).connect(tg).connect(o.out);
    lfo.start(t);
    lfo.stop(t + D + 0.3);
    return {
      stop(when) {
        out.gain.cancelScheduledValues(when);
        out.gain.setTargetAtTime(0, when, 0.025);
      },
      /** Make room for your own press: down to `depth` for `hold` s. */
      dip(when, { depth = 0.63, hold = 0.2 } = {}) {
        out.gain.cancelScheduledValues(when);
        out.gain.setTargetAtTime(depth, when, 0.012);
        out.gain.setTargetAtTime(1, when + hold, 0.06);
      },
    };
  },

  /** Defender yanks the guard back (Dodged, beat 0): a quick cloth flick to the right. */
  yank(c, d, t) {
    const o = voice(c, d, PAN_DEFENDER + 0.1);
    noiseHit(o, t, 0.09, 0.36, "bandpass", 1400, 1.6, 4200, 0, 0.02);
    osc(o, "triangle", 380, t, 0.05, 0.1, 0.002, 220);
  },

  /** The swing leaving the wind-up (beat 60 ms): air rising into the impact; longer when it will whiff. */
  swing(c, d, t, p = {}) {
    const whiff = p.outcome === "Dodged";
    const above = p.slapFrom === "above";
    const i = whiff ? 0.75 : clamp(p.intensity ?? 0.7, 0.3, 1);
    const dur = whiff ? 0.3 : 0.2;
    const o = voice(c, d, PAN_SLAPPER);
    panSweep(o, t, -0.5, whiff ? 0.55 : PAN_CONTACT, dur);
    noiseHit(o, t, dur, 0.4 + 0.3 * i, "bandpass", above ? 2600 : 320, 1.3, above ? 520 : 3000 + 1400 * i, 0.15, dur * 0.7);
    noiseHit(o, t, dur * 0.8, 0.14 + 0.12 * i, "bandpass", above ? 5200 : 1400, 6, above ? 1600 : 5600, 0, dur * 0.7);
  },

  /** PAH! The slap, made to carry on a phone speaker: the skin crack and the smack (1.5-4 kHz) are the body, with a
   *  short 220 Hz thump for weight and a short room. Intensity scales level and brightness. A Perfect adds a
   *  second crack, the app's clap and a longer room, so it is audibly bigger than a Great on any speaker. */
  pah(c, d, t, p = {}) {
    const i = clamp(p.intensity ?? 0.8, 0, 1);
    const L = 0.6 + 0.4 * i;
    const B = 1900 + 1700 * i; // smack centre: 1.9 kHz (soft) to 3.6 kHz (Perfect)
    const P = i > 0.85 ? (i - 0.85) / 0.15 : 0; // how Perfect
    const o = voice(c, d, PAN_CONTACT);
    noiseHit(o, t, 0.014, 0.8 * L, "highpass", 1100 + 1500 * i, 0.7, undefined, 0, 0.0006, 0.5); // crack
    for (let k = 0; k < 3; k++) noiseHit(o, t + k * 0.0045, 0.02, 1.6 * L, "bandpass", B, 0.9); // flutter: the fingers land
    noiseHit(o, t + 0.005, 0.12, 3.2 * L, "bandpass", B * 0.85, 0.8, B * 0.45, 0.2 + 0.35 * P, 0.002, 0.9); // smack body
    noiseHit(o, t, 0.08, 0.7 * L, "bandpass", 900, 1.2, 560, 0, 0.002, 0.6); // flesh
    osc(o, "sine", 220, t, 0.06, 0.45 * L, 0.0015, 85); // thump: short, so it never covers the crack
    noiseHit(o, t, 0.03, 0.5 * i * i * L, "highpass", 5200, 0.7, undefined, 0, 0.0008); // sizzle: brighter when harder
    if (P > 0) {
      noiseHit(o, t + 0.028, 0.016, 0.7 * P, "highpass", 1800, 0.7, undefined, 0.3, 0.0006, 0.8); // second crack
      noiseHit(o, t + 0.03, 0.13, 3 * P, "bandpass", 2600, 0.9, 1400, 0.5, 0.002, 1); // its smack, into the hall
      clap(o, t + 0.012, 0.6 * P); // the app's clap: the room answers
    }
  },

  /** Glancing blow: a thin "pap" that skids off. */
  pap(c, d, t, p = {}) {
    const i = clamp(p.intensity ?? 0.37, 0, 1);
    const L = 1.3 + 0.9 * i;
    const o = voice(c, d, PAN_CONTACT);
    panSweep(o, t, PAN_CONTACT, 0.4, 0.15);
    noiseHit(o, t, 0.008, 0.5 * L, "highpass", 2400, 0.7, undefined, 0, 0.0008, 0.3);
    noiseHit(o, t + 0.003, 0.035, 0.45 * L, "bandpass", 3000, 1.6, 2000, 0.1, 0.0015, 0.4);
    noiseHit(o, t + 0.004, 0.06, 0.6 * L, "bandpass", 2100, 1, 1300, 0, 0.002, 0.6); // a little flesh
    osc(o, "sine", 320, t, 0.06, 0.4 * L, 0.0015, 160);
    noiseHit(o, t + 0.03, 0.09, 0.2 * L, "bandpass", 1800, 4, 4200, 0, 0.03); // skid
  },

  /** WHIFF! The palm cuts empty air, then a cartoon "womp" (two falling lowpassed saws). */
  whiff(c, d, t) {
    const o = voice(c, d, 0.1);
    panSweep(o, t, 0.1, 0.65, 0.3);
    noiseHit(o, t, 0.26, 0.9, "bandpass", 3000, 1.1, 480, 0.25, 0.03);
    noiseHit(o, t, 0.2, 0.12, "highpass", 6000, 0.7, undefined, 0, 0.02);
    const lp = c.createBiquadFilter();
    lp.type = "lowpass";
    lp.Q.value = 3;
    lp.frequency.setValueAtTime(1500, t + 0.07);
    lp.frequency.exponentialRampToValueAtTime(320, t + 0.65);
    lp.connect(o.out);
    const w = into(o, lp);
    osc(w, "sawtooth", midi(55), t + 0.07, 0.17, 0.3, 0.01, midi(54), 0.2);
    osc(w, "sawtooth", midi(50), t + 0.25, 0.38, 0.3, 0.01, midi(43), 0.2);
    osc(o, "sine", midi(38), t + 0.25, 0.38, 0.3, 0.01, midi(31));
  },

  /** Slap from above that misses: the palm smacks the wooden table (thud, knock, rattle). */
  tableThud(c, d, t) {
    const o = voice(c, d, 0.05);
    osc(o, "sine", 150, t, 0.2, 0.4, 0.0015, 62, 0, 0.6); // the table's body
    osc(o, "triangle", 760, t, 0.05, 0.3, 0.001, 480); // wood knock (what a phone plays)
    noiseHit(o, t, 0.05, 0.6, "bandpass", 1150, 2.2, 800, 0, 0.0015, 0.7);
    noiseHit(o, t, 0.12, 0.42, "bandpass", 380, 1.4, 220, 0, 0.0015, 0.7);
    noiseHit(o, t, 0.012, 0.6, "highpass", 1600, 0.7); // palm
    [0.045, 0.08, 0.118].forEach((dt, k) => noiseHit(o, t + dt, 0.02, 0.05 - k * 0.012, "bandpass", 5200 - k * 600, 6));
  },

  /** No slap: the wind-up sags (slow falling talking drum + an exhale). */
  sag(c, d, t) {
    const o = voice(c, d, PAN_SLAPPER);
    talkingDrum(o, t, 175, 95, 0.32, 0.7);
    noiseHit(o, t + 0.05, 0.45, 0.1, "bandpass", 1300, 0.8, 500, 0, 0.12); // an exhale
    osc(o, "triangle", midi(69), t + 0.1, 0.5, 0.08, 0.03, midi(62)); // the droop
  },

  // Rating stingers on the stamp beat (marimba and bells, quieter than the slap).
  stingPerfect(c, d, t) {
    const o = voice(c, d);
    [76, 79, 84, 88].forEach((n, i) => marimba(o, t + i * 0.05, n, 0.3));
    bell(o, t + 0.2, true, 0.16);
    bell(o, t + 0.3, false, 0.14);
    bell(o, t + 0.4, true, 0.16);
    osc(o, "triangle", midi(100), t + 0.22, 0.3, 0.035, 0.002, undefined, 0.6);
    noiseHit(o, t + 0.15, 0.7, 0.05, "highpass", 8000, 0.5, undefined, 0.8, 0.05);
  },
  stingGreat(c, d, t) {
    const o = voice(c, d);
    [72, 76, 79].forEach((n, i) => marimba(o, t + i * 0.06, n, 0.28));
    bell(o, t + 0.18, true, 0.12);
  },
  stingGood(c, d, t) {
    const o = voice(c, d);
    [72, 76].forEach((n, i) => marimba(o, t + i * 0.07, n, 0.24));
    pluck(o, t + 0.14, 79, 0.07);
  },
  stingWeak(c, d, t) {
    const o = voice(c, d);
    pluck(o, t, 69, 0.1, 2200);
    pluck(o, t + 0.12, 64, 0.1, 1600);
    marimba(o, t + 0.12, 52, 0.16);
  },
  stingFrozen(c, d, t) {
    const o = voice(c, d);
    [93, 96, 100].forEach((n, i) => osc(o, "sine", midi(n), t + i * 0.04, 0.6, 0.05, 0.002, midi(n) * 0.995, 0.6)); // glassy ice
    noiseHit(o, t, 0.03, 0.12, "highpass", 6000, 0.7); // crack
    talkingDrum(o, t + 0.12, 160, 108, 0.3, 0.32); // "huh?"
  },

  /** Coins burned: a descending square-wave jingle (the app's coin sound, falling) and a fizzling thunk.
   *  Practice ("would be") and the opponent paying are softer. */
  coinLoss(c, d, t, p = {}) {
    const practice = !(p.amount > 0);
    const L = (practice ? 0.55 : 1) * (p.youPay === false ? 0.75 : 1);
    const o = voice(c, d, 0);
    const seq = [88, 86, 84, 83, 81, 79, 76];
    seq.forEach((n, k) => {
      const last = k === seq.length - 1;
      osc(o, "square", midi(n), t + k * 0.055, last ? 0.22 : 0.05, 0.11 * L, 0.001, undefined, last ? 0.2 : 0);
    });
    osc(o, "sine", 180, t + 0.38, 0.18, 0.18 * L, 0.003, 90);
    noiseHit(o, t + 0.38, 0.25, 0.05 * L, "bandpass", 2400, 1, 600, 0.3, 0.02);
  },

  /** Result stingers: the app's win (without the coin payout: duel coins are burned) and lose. */
  duelWin: (c, d, t) => APP.win(c, d, t, { noCoins: true }),
  duelLose: (c, d, t) => APP.lose(c, d, t),
};

export const SFX = { ...APP, ...DUEL };

/**
 * Duel mix trims (into the bus, before the app's compressor). The app's own sounds play at the app's level, except
 * the two deep drums that would measure louder than the Perfect PAH! at full range (ready, the lose stinger). The
 * rating stingers sit about 6 dB under the slap that lands 100 ms before them; the dodge sounds (whiff, table) sit
 * under the weakest PAH!; the riser leaves room for the presses.
 */
export const TRIM = {
  ready: 0.8,
  duelLose: 0.6,
  introRoll: 0.7,
  riser: 0.8,
  stingPerfect: 0.32,
  stingGreat: 0.32,
  stingGood: 0.32,
  stingWeak: 0.45,
  stingFrozen: 0.4,
  tableThud: 0.4,
  whiff: 0.55,
  sag: 0.75,
};

/** Sounds on the impact bus (they skip the app's compressor, see sound-kit.js buildMixer). */
export const ROUTE = { pah: "impact", pap: "impact", tableThud: "impact" };

// ---------------------------------------------------------------------------------------------------------
// Music: 16-step bars, 4-bar loops (the app's sequencer patterns).
//   groove: the app's calm "lobby" track (104 BPM), for setup and result.
//   duel:   the app's "match" groove made tense: A minor (Am7 Fmaj7 Dm7 E7), busier log drum, talking-drum
//           fills. Its 16th is gauge period / 7 (900 ms → 116.7 BPM, the app's match tempo), so every gauge
//           tick at a sweep end lands exactly on the grid.
// ---------------------------------------------------------------------------------------------------------
export const TRACKS = {
  groove: { stepMs: 60000 / 104 / 4, steps: 64 },
  duel: { stepMs: 900 / 7, steps: 64 },
};

const GROOVE_CHORDS = [
  [57, 60, 64, 67],
  [53, 57, 60, 64],
  [48, 52, 55, 59],
  [55, 59, 62, 65],
];
const GROOVE_ROOTS = [45, 41, 48, 43];
const DUEL_CHORDS = [
  [57, 60, 64, 67],
  [53, 57, 60, 64],
  [50, 53, 57, 60],
  [52, 56, 59, 62],
];
const DUEL_ROOTS = [45, 41, 38, 40];
const BASS_OFFS = [0, 0, 12, 7, 0, 10, 12, 7];

export function musicStep(c, d, t, p = {}) {
  const o = voice(c, d);
  const step = p.step | 0;
  const s = step % 16;
  const bar = Math.floor(step / 16) % 4;
  const dur = p.stepDur ?? (TRACKS[p.track] ? TRACKS[p.track].stepMs / 1000 : 0.14);
  const on = (pattern) => pattern[s] === "x";
  const duel = p.track === "duel";
  const chord = (duel ? DUEL_CHORDS : GROOVE_CHORDS)[bar];
  const root = (duel ? DUEL_ROOTS : GROOVE_ROOTS)[bar];

  if (s === 0) pad(o, t, chord, dur * 16, duel ? 0.022 : 0.03, duel ? 950 : 1300);
  if (on(duel ? "x.....x.x...x..." : "x.....x...x.x...")) kick(o, t, duel ? 0.75 : 0.6);
  if (on("....x.......x...")) rim(o, t, 0.22);
  if (duel && on("....x.......x..x")) clap(o, t, 0.18);
  shaker(o, t, s % 2 === 1);
  if (on("x.x..x.x.x..x.x.")) bell(o, t, s % 4 === 0 || s === 9, duel ? 0.07 : 0.055);
  if (on(duel ? "x..x..x...x.x..x" : "x.....x...x..x..")) logDrum(o, t, root + BASS_OFFS[(s + bar) % BASS_OFFS.length] - 12, duel ? 0.32 : 0.26);
  if (on(".x.x.xx..x.x.x.x")) {
    const arp = [chord[0] + 12, chord[1] + 12, chord[2] + 12, chord[3] + 12, chord[2] + 12, chord[1] + 12];
    pluck(o, t, arp[(s + bar * 3) % arp.length], duel ? 0.06 : 0.07);
  }
  // Talking drum fills: end of each 4-bar phrase; the duel also answers at the end of its first two bars,
  // because a live window lasts barely more than a bar.
  if (bar === 3 && s >= 12) {
    const f = [210, 240, 190, 260][s - 12];
    talkingDrum(o, t, f, f * 0.75, 0.25, 0.18);
  }
  if (duel && bar === 0 && s === 15) talkingDrum(o, t, 250, 200, 0.16, 0.1);
  if (duel && bar === 1 && (s === 14 || s === 15)) talkingDrum(o, t, 180 + s * 6, 150, 0.18, 0.14);
}
