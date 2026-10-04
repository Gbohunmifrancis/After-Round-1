// Synth kit: the app's instruments and mix chain (frontend/src/lib/sound.ts), ported to plain functions over any
// BaseAudioContext so the exact same code renders live (AudioContext) and offline (OfflineAudioContext).
// Randomness (noise, buffer offsets, reverb) is seeded per context, so offline renders are reproducible to within a
// few 16-bit LSBs (peak differences of -70 to -90 dBFS, about -100 dB RMS, inaudible): Chromium's DSP is not
// bit-exact from run to run, so compare renders sample by sample with a -60 dBFS tolerance, never by hash.

export const midi = (n) => 440 * Math.pow(2, (n - 69) / 12);

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SEED = 0x51a9d0e1;
const KITS = new WeakMap(); // ctx → { noise, rng, hall, room }
const SENDS = new WeakMap(); // node → { verb, room } send inputs, or { parent, gain } (a trimmed bus, resolved lazily)

/** Shared per-context resources: a noise buffer and two generated impulse responses. */
export function kitFor(ctx) {
  let k = KITS.get(ctx);
  if (k) return k;
  const rng = mulberry32(SEED);
  const sr = ctx.sampleRate;
  const noise = ctx.createBuffer(1, Math.floor(sr * 2), sr);
  const d = noise.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = rng() * 2 - 1;
  // The app's room reverb: exponentially decaying stereo noise, 1.8 s, power 3.2.
  const hall = ctx.createBuffer(2, Math.floor(sr * 1.8), sr);
  for (let ch = 0; ch < 2; ch++) {
    const data = hall.getChannelData(ch);
    for (let i = 0; i < data.length; i++) data[i] = (rng() * 2 - 1) * Math.pow(1 - i / data.length, 3.2);
  }
  // A short, dense "room" for the slap (0.32 s, a few early reflections off the table and walls).
  const room = ctx.createBuffer(2, Math.floor(sr * 0.32), sr);
  for (let ch = 0; ch < 2; ch++) {
    const data = room.getChannelData(ch);
    for (let i = 0; i < data.length; i++) data[i] = (rng() * 2 - 1) * Math.pow(1 - i / data.length, 4) * 0.6;
    for (const [ms, a] of [[7 + ch * 2, 0.9], [13 + ch, 0.6], [21 - ch * 3, 0.45], [34 + ch * 4, 0.3]]) {
      const i = Math.floor((ms / 1000) * sr);
      if (i < data.length) data[i] += a * (ch ? -1 : 1);
    }
  }
  k = { noise, rng, hall, room };
  KITS.set(ctx, k);
  return k;
}

function convolverInto(ctx, buffer, dest) {
  const cv = ctx.createConvolver();
  cv.buffer = buffer;
  cv.connect(dest);
  return cv;
}

/**
 * The reverb send inputs ({ verb, room }) of a destination node, created on first use.
 * Mixer buses (buildMixer) and trimmed() buses carry their own; any other node (ctx.destination, a test gain)
 * gets the SFX bus's hall (0.28) and room attached once, so a sound is identical wherever it is routed.
 */
export function sendsFor(ctx, node) {
  let s = SENDS.get(node);
  if (s && s.verb) return s;
  if (s && s.parent) {
    const p = sendsFor(ctx, s.parent);
    s = { verb: gainNode(ctx, s.gain, p.verb), room: gainNode(ctx, s.gain, p.room) };
  } else {
    const k = kitFor(ctx);
    s = { verb: gainNode(ctx, 0.28, convolverInto(ctx, k.hall, node)), room: convolverInto(ctx, k.room, node) };
  }
  SENDS.set(node, s);
  return s;
}

/**
 * A voice: where a sound writes (optionally through a stereo panner), its noise and rng, and its reverb sends.
 * `dest` is any AudioNode (see sendsFor); sounds never depend on anything but (ctx, dest, when, opts).
 */
export function voice(ctx, dest, pan = null) {
  const k = kitFor(ctx);
  let out = dest;
  let panner = null;
  if (typeof pan === "number" && ctx.createStereoPanner) {
    panner = ctx.createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, pan));
    panner.connect(dest);
    out = panner;
  }
  return { ctx, out, panner, sends: (which) => sendsFor(ctx, dest)[which], noise: k.noise, rng: k.rng };
}

/** A level trim in front of a bus that keeps its reverb sends (trimmed by the same amount). */
export function trimmed(ctx, dest, gain) {
  if (gain == null || gain === 1) return dest;
  const g = gainNode(ctx, gain, dest);
  SENDS.set(g, { parent: dest, gain });
  return g;
}

/** Same voice, writing into another node (a filter, a level gain). */
export const into = (o, node) => ({ ...o, out: node });

export function gainNode(ctx, value, dest) {
  const g = ctx.createGain();
  g.gain.value = value;
  if (dest) g.connect(dest);
  return g;
}

/** Send `from` into the voice's "verb" (hall) or "room" reverb at `amount`. */
function send(o, from, amount, which) {
  if (!(amount > 0) || !o.sends) return;
  const s = o.ctx.createGain();
  s.gain.value = amount;
  from.connect(s).connect(o.sends(which));
}

// ---------------------------------------------------------------------------------------------------------
// Instruments (same recipes and numbers as the app; every one takes an absolute context time)
// ---------------------------------------------------------------------------------------------------------

export function env(g, t, peak, attack, decay) {
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
}

export function osc(o, type, freq, t, dur, peak, attack = 0.005, freqEnd, reverb = 0, room = 0) {
  const c = o.ctx;
  const n = c.createOscillator();
  const g = c.createGain();
  n.type = type;
  n.frequency.setValueAtTime(freq, t);
  if (freqEnd) n.frequency.exponentialRampToValueAtTime(freqEnd, t + dur);
  env(g, t, peak, attack, dur);
  n.connect(g).connect(o.out);
  send(o, g, reverb, "verb");
  send(o, g, room, "room");
  n.start(t);
  n.stop(t + attack + dur + 0.05);
  return n;
}

export function noiseHit(o, t, dur, peak, type, freq, q = 1, freqEnd, reverb = 0, attack = 0.002, room = 0) {
  const c = o.ctx;
  const src = c.createBufferSource();
  src.buffer = o.noise;
  if (dur > 1.2) src.loop = true;
  const f = c.createBiquadFilter();
  f.type = type;
  f.frequency.setValueAtTime(freq, t);
  if (freqEnd) f.frequency.exponentialRampToValueAtTime(freqEnd, t + dur);
  f.Q.value = q;
  const g = c.createGain();
  env(g, t, peak, attack, dur);
  src.connect(f).connect(g).connect(o.out);
  send(o, g, reverb, "verb");
  send(o, g, room, "room");
  src.start(t, o.rng() * 0.5);
  src.stop(t + attack + dur + 0.05);
  return f;
}

export function kick(o, t, peak = 0.9) {
  osc(o, "sine", 140, t, 0.32, peak, 0.002, 42);
  noiseHit(o, t, 0.02, peak * 0.25, "lowpass", 1800);
}

export function rim(o, t, peak = 0.3) {
  osc(o, "triangle", 1650, t, 0.035, peak, 0.001, 900);
  noiseHit(o, t, 0.03, peak * 0.7, "bandpass", 3200, 4);
}

export function clap(o, t, peak = 0.4) {
  for (let i = 0; i < 3; i++) noiseHit(o, t + i * 0.011, 0.02, peak * 0.6, "bandpass", 1400, 1.2);
  noiseHit(o, t + 0.033, 0.16, peak, "bandpass", 1300, 1.0, undefined, 0.5);
}

export function shaker(o, t, accent) {
  noiseHit(o, t, accent ? 0.07 : 0.04, accent ? 0.12 : 0.06, "highpass", 7000, 0.8);
}

/** Agogo / gankogui bell: the West African timeline instrument. */
export function bell(o, t, high, peak = 0.13) {
  const f = high ? 1180 : 880;
  osc(o, "square", f, t, 0.22, peak * 0.45, 0.001);
  osc(o, "sine", f * 2.76, t, 0.12, peak * 0.35, 0.001);
  osc(o, "triangle", f * 1.5, t, 0.18, peak * 0.3, 0.001, undefined, 0.2);
}

/** Talking drum: membrane tone with a pitch bend squeezed by the drummer's arm. */
export function talkingDrum(o, t, from, to, peak = 0.55, dur = 0.32) {
  osc(o, "sine", from, t, dur, peak, 0.004, to, 0.25);
  osc(o, "triangle", from * 1.5, t, dur * 0.6, peak * 0.25, 0.004, to * 1.5);
  noiseHit(o, t, 0.025, peak * 0.3, "bandpass", 900, 2);
}

/** Amapiano-style log drum bass. */
export function logDrum(o, t, note, peak = 0.38) {
  const f = midi(note);
  osc(o, "sine", f * 1.9, t, 0.42, peak, 0.004, f);
  osc(o, "square", f, t, 0.14, peak * 0.12, 0.004);
}

/** Clean highlife guitar pluck (two detuned oscillators + quick lowpass decay). */
export function pluck(o, t, note, peak = 0.09, bright = 4200) {
  const c = o.ctx;
  const f = midi(note);
  const lp = c.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.setValueAtTime(bright, t);
  lp.frequency.exponentialRampToValueAtTime(700, t + 0.3);
  lp.connect(o.out);
  send(o, lp, 0.35, "verb");
  const p = { ...o, out: lp, sends: null };
  osc(p, "triangle", f, t, 0.38, peak, 0.003);
  osc(p, "sawtooth", f * 1.003, t, 0.25, peak * 0.35, 0.003);
}

export function pad(o, t, notes, dur, peak = 0.035, cutoff = 1300) {
  const c = o.ctx;
  const lp = c.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = cutoff;
  lp.connect(o.out);
  send(o, lp, 0.6, "verb");
  for (const n of notes) {
    const a = c.createOscillator();
    const b = c.createOscillator();
    const g = c.createGain();
    a.type = "triangle";
    b.type = "sine";
    a.frequency.value = midi(n);
    b.frequency.value = midi(n) * 1.004;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.35);
    g.gain.setValueAtTime(peak, t + dur - 0.3);
    g.gain.linearRampToValueAtTime(0.0001, t + dur);
    a.connect(g);
    b.connect(g);
    g.connect(lp);
    a.start(t);
    b.start(t);
    a.stop(t + dur + 0.05);
    b.stop(t + dur + 0.05);
  }
}

export function marimba(o, t, note, peak = 0.3) {
  const f = midi(note);
  osc(o, "sine", f, t, 0.35, peak, 0.002, undefined, 0.3);
  osc(o, "sine", f * 4, t, 0.06, peak * 0.25, 0.001);
}

// ---------------------------------------------------------------------------------------------------------
// Mixer: the app's chain (master 0.8 → its compressor) at the app's own bus levels, then make-up and a limiter.
//   sfx bus (1.0) ───────────────────┐
//   hall / room sends ───────────────┼→ master → DC high-pass → app compressor → make-up ─┐
//   music 0.21 (track fade → duck → gate) ┘                                                 ├→ limiter → soft clip → out
//   impact bus (PAH!, pap, table) + its room, driven hard ──────────────────────────────────┘
// The impact bus skips the app's compressor and hits the limiter directly, so the slap keeps its crack and is the
// loudest moment. The limiter and soft clip hold true peaks under -1 dBTP; the demo lands near -17.5 LUFS.
// ---------------------------------------------------------------------------------------------------------

export const LEVELS = Object.freeze({
  volume: 0.8, // the app's default master volume, into the app's compressor
  sfx: 1, // the app's SFX bus
  music: 0.42 * 0.5, // the app's music bus (0.42), halved so the duel's sounds sit on top of the groove
  makeup: 1.4, // after the app's compressor (+2.9 dB): lifts the demo from about -20 to -17.5 LUFS integrated
  impact: 3.6, // the slap bus, driven into the limiter
});
const CEILING = 0.82; // soft-clip ceiling, -1.7 dBFS (true peak stays under -1 dBTP)
const LOOKAHEAD = 0.006; // every DynamicsCompressorNode delays its output by 6 ms (WebAudio pre-delay)
/** Output delay of the chain (compressor + limiter); renderOffline removes it so audio lines up with the clock. */
export const CHAIN_LATENCY = 2 * LOOKAHEAD;
const LIMIT_DB = -3.5; // limiter threshold

function softClipCurve(n = 8192, knee = 0.7, ceiling = CEILING) {
  const curve = new Float32Array(n);
  const range = ceiling - knee;
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    const a = Math.abs(x);
    const y = a <= knee ? a : knee + range * Math.tanh((a - knee) / range);
    curve[i] = Math.sign(x) * y;
  }
  return curve;
}

/** opts.levels overrides LEVELS (tests). */
export function buildMixer(ctx, { tracks = ["groove", "duel"], levels = null } = {}) {
  const L = levels ? { ...LEVELS, ...levels } : LEVELS;
  const k = kitFor(ctx);
  const comp = ctx.createDynamicsCompressor(); // the app's numbers
  comp.threshold.value = -14;
  comp.knee.value = 12;
  comp.ratio.value = 4;
  comp.attack.value = 0.004;
  comp.release.value = 0.2;
  // Limiter: hard knee 20:1 at LIMIT_DB; WebAudio adds make-up gain of 0.6 × the full-range reduction, undone here.
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = LIMIT_DB;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.001;
  limiter.release.value = 0.08;
  const unMakeup = gainNode(ctx, Math.pow(10, (0.6 * LIMIT_DB * (1 - 1 / 20)) / 20));
  const clip = ctx.createWaveShaper();
  clip.curve = softClipCurve();
  clip.oversample = "none"; // oversampling filters could overshoot the ceiling
  const dc = ctx.createBiquadFilter();
  dc.type = "highpass";
  dc.frequency.value = 18;
  dc.Q.value = 0.7;
  const master = gainNode(ctx, L.volume);
  const makeup = gainNode(ctx, L.makeup);
  master.connect(dc).connect(comp).connect(makeup).connect(limiter).connect(unMakeup).connect(clip).connect(ctx.destination);
  const convolver = (buffer, dest) => convolverInto(ctx, buffer, dest);

  // SFX bus
  const sfxGate = gainNode(ctx, 1, master);
  const sfxLevel = gainNode(ctx, L.sfx, sfxGate);
  const sfx = gainNode(ctx, 1, sfxLevel);
  const sfxVerb = gainNode(ctx, 0.28, convolver(k.hall, sfxLevel));
  const sfxRoom = gainNode(ctx, 1, convolver(k.room, sfxLevel));
  SENDS.set(sfx, { verb: sfxVerb, room: sfxRoom });

  // Impact bus: straight into the limiter (gated with the SFX), delayed like the compressor so both paths line up
  const align = ctx.createDelay(0.05);
  align.delayTime.value = LOOKAHEAD;
  align.connect(limiter);
  const impactGate = gainNode(ctx, 1, align);
  const impactLevel = gainNode(ctx, L.volume * L.impact, impactGate);
  const impact = gainNode(ctx, 1, impactLevel);
  const impactRoom = gainNode(ctx, 1, convolver(k.room, impactLevel));
  SENDS.set(impact, { verb: sfxVerb, room: impactRoom });

  // Music bus (its own hall, so ducking and muting also catch the reverb tails)
  const musicGate = gainNode(ctx, L.music, master);
  const duck = gainNode(ctx, 1, musicGate);
  const musicSum = gainNode(ctx, 1, duck);
  const musicVerb = gainNode(ctx, 0.28, convolver(k.hall, duck));
  const trackBus = {};
  for (const name of tracks) {
    const fade = gainNode(ctx, 0, musicSum);
    const fadeV = gainNode(ctx, 0, musicVerb);
    const input = gainNode(ctx, 1, fade);
    const verb = gainNode(ctx, 1, fadeV);
    SENDS.set(input, { verb, room: verb });
    trackBus[name] = { input, params: [fade.gain, fadeV.gain] };
  }

  return {
    ctx,
    sfx,
    impact,
    master,
    track: (name) => trackBus[name]?.input || null,
    /** Fade a music track's channel to `to` (0..1) from `when` with time constant `tc` (s). */
    fade(name, when, to, tc = 0.1) {
      for (const p of trackBus[name]?.params || []) {
        p.cancelScheduledValues(when);
        p.setTargetAtTime(to, when, Math.max(0.002, tc));
      }
    },
    /** Duck the music: down to `depth` with time constant `tc`, then back to 1 after `hold` s (time constant `release`). */
    duck(when, { depth = 0.3, tc = 0.01, hold = 0.25, release = 0.3 } = {}) {
      const p = duck.gain;
      p.cancelScheduledValues(when);
      p.setTargetAtTime(depth, when, tc);
      if (hold != null) p.setTargetAtTime(1, when + hold, release);
    },
    /** Sound / music toggles (same fade times as the app's configure()). */
    gate(when, { sfx: sfxOn = true, music = true } = {}) {
      for (const g of [sfxGate, impactGate]) {
        g.gain.cancelScheduledValues(when);
        g.gain.setTargetAtTime(sfxOn ? 1 : 0, when, 0.02);
      }
      musicGate.gain.cancelScheduledValues(when);
      musicGate.gain.setTargetAtTime(music ? L.music : 0, when, 0.25);
    },
  };
}
