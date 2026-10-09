// The trailer soundtrack, rendered offline in the browser from the game's own synthesizer (frontend/src/duel/sound-kit.js and
// sound-lib.js, the WebAudio port of frontend/src/lib/sound.ts): the same kick, rim, shaker, agogo bell, talking drum, log drum,
// highlife pluck, pads and effects, arranged for 30 s at 110 BPM. No samples, no recordings.
//
// window.renderSoundtrack({ seconds, bpm, sections, cues }) → base64 WAV (48 kHz stereo, 16-bit)
//   sections: [{ from, to, style }] in seconds; style ∈ hook | groove | duel | gods | lift | end | none
//   cues:     [{ t, name, p }] in seconds; name is any SFX in sound-lib.js (slam, select, lock, pah, coins, …) or a trailer
//             hit defined here (cut, boom, riser, logo, final)
import { bell, clap, kick, logDrum, marimba, midi, noiseHit, osc, pad, pluck, rim, shaker, talkingDrum, voice, buildMixer } from "/frontend/src/duel/sound-kit.js";
import { SFX, ROUTE, TRIM } from "/frontend/src/duel/sound-lib.js";

const CHORDS = [
  [57, 60, 64, 67], // Am7
  [53, 57, 60, 64], // Fmaj7
  [48, 52, 55, 59], // Cmaj7
  [55, 59, 62, 65], // G7
];
const ROOTS = [45, 41, 48, 43];
const DARK = [
  [57, 60, 64, 67],
  [53, 57, 60, 64],
  [50, 53, 57, 60],
  [52, 56, 59, 62],
];
const DARK_ROOTS = [45, 41, 38, 40];
const OFFS = [0, 0, 12, 7, 0, 10, 12, 7];

/** One 16th of the arrangement. `s` = 16th index in the bar, `bar` = bar in the 4-bar phrase. */
function step(o, t, s, bar, dur, style) {
  const on = (p) => p[s] === "x";
  const dark = style === "duel" || style === "gods";
  const chord = (dark ? DARK : CHORDS)[bar];
  const root = (dark ? DARK_ROOTS : ROOTS)[bar];
  if (style === "gods") {
    // Breakdown for the gods: pad, bell timeline, talking-drum calls, soft log drum on the one.
    if (s === 0) pad(o, t, chord, dur * 16, 0.04, 900);
    if (on("x.x..x.x.x..x.x.")) bell(o, t, s % 4 === 0, 0.05);
    if (s === 0) logDrum(o, t, root - 12, 0.3);
    if (s === 0 || s === 8) kick(o, t, 0.45);
    if (s === 6 || s === 14) talkingDrum(o, t, 200 + bar * 15, 150, 0.22, 0.2);
    shaker(o, t, s % 2 === 1);
    return;
  }
  const full = style === "groove" || style === "end" || style === "duel" || style === "lift";
  if (s === 0) pad(o, t, chord, dur * 16, dark ? 0.024 : 0.03, dark ? 950 : 1300);
  if (on(style === "duel" ? "x.....x.x...x..." : "x.....x.x...x...")) kick(o, t, 0.78);
  if (on("....x.......x...")) rim(o, t, 0.24);
  if (full && on("....x.......x..x")) clap(o, t, 0.2);
  shaker(o, t, s % 2 === 1);
  if (on("x.x..x.x.x..x.x.")) bell(o, t, s % 4 === 0 || s === 9, 0.07);
  if (on("x..x..x...x.x..x")) logDrum(o, t, root + OFFS[(s + bar) % OFFS.length] - 12, 0.33);
  if (on(".x.x.xx..x.x.x.x")) {
    const arp = [chord[0] + 12, chord[1] + 12, chord[2] + 12, chord[3] + 12, chord[2] + 12, chord[1] + 12];
    pluck(o, t, arp[(s + bar * 3) % arp.length], style === "end" ? 0.08 : 0.065);
  }
  if (style === "end" && on("x.......x.......")) marimba(o, t, chord[2] + 24, 0.12);
  if (bar === 3 && s >= 12) {
    const f = [210, 240, 190, 260][s - 12];
    talkingDrum(o, t, f, f * 0.75, 0.26, 0.18);
  }
  if (style === "duel" && bar === 1 && (s === 14 || s === 15)) talkingDrum(o, t, 180 + s * 6, 150, 0.2, 0.14);
}

/** Trailer-only hits, made from the same instruments. */
const HITS = {
  /** A scene cut on the beat: air into a short thump. */
  cut(c, d, t) {
    const o = voice(c, d);
    noiseHit(o, t - 0.16, 0.2, 0.16, "bandpass", 500, 1.4, 5200, 0.25, 0.14);
    kick(o, t, 0.55);
    rim(o, t + 0.01, 0.2);
  },
  /** Whip-pan swish. */
  swish(c, d, t) {
    const o = voice(c, d);
    noiseHit(o, t - 0.12, 0.24, 0.22, "bandpass", 900, 1.2, 4800, 0.2, 0.1);
  },
  /** The fists slam: the app's slam plus a deeper floor. */
  boom(c, d, t, p = {}) {
    SFX.slam(c, d, t);
    const o = voice(c, d);
    osc(o, "sine", 52, t, 0.7, 0.55 * (p.level ?? 1), 0.003, 34);
  },
  /** The logo lands: slam + bells + a bright marimba run. */
  logo(c, d, t) {
    HITS.boom(c, d, t, { level: 1.1 });
    const o = voice(c, d);
    bell(o, t + 0.02, true, 0.2);
    bell(o, t + 0.16, false, 0.16);
    [69, 72, 76, 79, 84].forEach((n, i) => marimba(o, t + 0.05 + i * 0.05, n, 0.22));
    noiseHit(o, t, 1.1, 0.1, "highpass", 6000, 0.6, undefined, 0.7);
  },
  /** A big riser into the end card (noise sweep + rising saws + snare-ish roll). */
  riser(c, d, t, p = {}) {
    const D = p.dur ?? 2.2;
    SFX.riser(c, d, t, { durMs: D * 1000, stepMs: (60000 / 110) / 4 });
    const o = voice(c, d);
    const n = Math.floor(D / 0.068);
    for (let i = 0; i < n; i++) {
      const k = i / n;
      if (k < 0.45 && i % 2) continue;
      noiseHit(o, t + i * 0.068, 0.05, 0.05 + 0.2 * k * k, "bandpass", 1800 + 1800 * k, 1.1);
    }
  },
  /** The gods arrive: the app's "power" sound (a detuned minor drone, a swell, a low talking-drum answer). */
  power(c, d, t) {
    const o = voice(c, d);
    osc(o, "sawtooth", midi(45), t, 0.9, 0.05, 0.25, midi(44), 0.5);
    osc(o, "sawtooth", midi(45) * 1.012, t, 0.9, 0.05, 0.25, midi(44) * 1.012, 0.5);
    noiseHit(o, t, 0.7, 0.08, "bandpass", 300, 3, 2400, 0.6);
    [81, 80, 77].forEach((n, i) => marimba(o, t + 0.12 + i * 0.11, n, 0.16));
    talkingDrum(o, t + 0.5, 150, 95, 0.4, 0.4);
  },
  /** The last hit of the trailer: everything lands on one chord, then rings out. */
  final(c, d, t) {
    const o = voice(c, d);
    kick(o, t, 1.0);
    osc(o, "sine", 55, t, 0.9, 0.6, 0.003, 36);
    clap(o, t, 0.5);
    pad(o, t, [57, 60, 64, 69], 0.9, 0.07, 1800);
    [57, 64, 69, 72, 76].forEach((n) => pluck(o, t, n, 0.08));
    bell(o, t, true, 0.22);
    talkingDrum(o, t, 260, 330, 0.5, 0.25);
  },
};

function toWav(buf) {
  const ch = buf.numberOfChannels;
  const len = buf.length;
  const sr = buf.sampleRate;
  const out = new DataView(new ArrayBuffer(44 + len * ch * 2));
  const w = (o, s) => [...s].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
  w(0, "RIFF");
  out.setUint32(4, 36 + len * ch * 2, true);
  w(8, "WAVE");
  w(12, "fmt ");
  out.setUint32(16, 16, true);
  out.setUint16(20, 1, true);
  out.setUint16(22, ch, true);
  out.setUint32(24, sr, true);
  out.setUint32(28, sr * ch * 2, true);
  out.setUint16(32, ch * 2, true);
  out.setUint16(34, 16, true);
  w(36, "data");
  out.setUint32(40, len * ch * 2, true);
  const data = [...Array(ch)].map((_, i) => buf.getChannelData(i));
  let o = 44;
  for (let i = 0; i < len; i++)
    for (let c = 0; c < ch; c++) {
      const v = Math.max(-1, Math.min(1, data[c][i]));
      out.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true);
      o += 2;
    }
  return new Uint8Array(out.buffer);
}

window.renderSoundtrack = async ({ seconds = 30, bpm = 110, sections = [], cues = [] }) => {
  const sr = 48000;
  const pre = 0.05; // render a little before 0 so the first hit's attack is intact; trimmed below
  const c = new OfflineAudioContext(2, Math.ceil((seconds + pre + 0.02) * sr), sr);
  // The app's mix chain, with the music bus brought up to trailer level (the app keeps it under the game's effects).
  const mix = buildMixer(c, { tracks: ["groove"], levels: { music: 0.62 } });
  mix.fade("groove", 0, 1, 0.001);
  const music = mix.track("groove");
  const o = voice(c, music);
  const dur = 60 / bpm / 4;
  const total = Math.floor(seconds / dur);
  for (let i = 0; i < total; i++) {
    const t = i * dur;
    const sec = sections.find((x) => t >= x.from - 1e-6 && t < x.to - 1e-6);
    if (!sec || sec.style === "none") continue;
    if (sec.style === "hook") {
      // Under the hook: only the shaker and the bell timeline, so the slams own the beat.
      const s16 = i % 16;
      shaker(o, t + pre, s16 % 2 === 1);
      if ("x.x..x.x.x..x.x."[s16] === "x") bell(o, t + pre, s16 % 4 === 0, 0.05);
      continue;
    }
    step(o, t + pre, i % 16, Math.floor(i / 16) % 4, dur, sec.style);
  }
  for (const q of cues) {
    const t = q.t + pre;
    if (q.duck) mix.duck(t - 0.01, q.duck);
    if (HITS[q.name]) HITS[q.name](c, mix.sfx, t, q.p ?? {});
    else if (SFX[q.name]) {
      const bus = ROUTE[q.name] === "impact" ? mix.impact : mix.sfx;
      const g = c.createGain();
      g.gain.value = (TRIM[q.name] ?? 1) * (q.gain ?? 1);
      g.connect(bus);
      SFX[q.name](c, g, t, q.p ?? {});
    } else console.warn("unknown cue", q.name);
  }
  // Clean ending: fade the master over the last 0.35 s to digital silence at exactly `seconds`.
  mix.master.gain.setValueAtTime(mix.master.gain.value, seconds + pre - 0.35);
  mix.master.gain.linearRampToValueAtTime(0, seconds + pre - 0.005);
  const buf = await c.startRendering();
  // Trim the pre-roll and the chain latency, keep exactly `seconds`.
  const skip = Math.round((pre + 0.012) * sr);
  const n = Math.round(seconds * sr);
  const out = new AudioBuffer({ numberOfChannels: 2, length: n, sampleRate: sr });
  for (let ch = 0; ch < 2; ch++) out.getChannelData(ch).set(buf.getChannelData(ch).subarray(skip, skip + n));
  const bytes = toWav(out);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};
window.__musicReady = true;
