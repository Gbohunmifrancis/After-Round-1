// Slap Duel rules, ported 1:1 from docs/slap-duel/BUILD.md §4. Pure functions, no DOM, no three.js.

export const CONFIG = Object.freeze({
  periodMs: 900, // one sweep left→right
  windowMs: 2500, // how long the gauge is live
  perfectBand: 0.05,
  greatBand: 0.14,
  goodBand: 0.26,
  tieEpsilon: 0.01,
  baseCoins: 20,
  perDuelCap: 60,
  dailyLossCap: 300,
  protectedFloor: 50,
});

/** Shared choreography clock (ms). Every module schedules against these so sound, UI and 3D stay in sync. */
export const TIMING = Object.freeze({
  introMs: 1200, // hands rise, slapper winds up; gauge not live yet
  windowMs: CONFIG.windowMs,
  holdAfterPressesMs: 260, // once both players pressed, wait this long before resolving
  resolveMs: 1800, // the outcome animation
  // Beats inside the resolve animation (offsets from resolve start).
  beats: Object.freeze({
    dodgeYank: 0, // defender's hands snap back (Dodged only)
    swing: 60, // slapper's hand leaves the wind-up
    impact: 220, // palm meets the back of the hand (Hit, Glancing) / passes through empty air (Dodged)
    tableHit: 290, // Dodged + slap from above: the slapper's hand smacks the table
    stamp: 320, // rating stamp lands
    coins: 620, // coin-loss chip flies
    settle: 1050, // hands drift back to rest
  }),
});

export const RATINGS = ["Frozen", "Weak", "Good", "Great", "Perfect"];

/** Triangle wave gauge position in [0,1]. */
export function gaugePosition(tMs, startsAtMs, periodMs = CONFIG.periodMs) {
  const elapsed = Math.max(0, tMs - startsAtMs);
  const phase = (elapsed / periodMs) % 2;
  return phase < 1 ? phase : 2 - phase;
}

/** Accuracy in [0,1]: 1 at the zone centre, 0 at the far end of the bar. */
export function accuracyAt(position, zoneCenter) {
  return clamp01(1 - Math.abs(position - zoneCenter) / Math.max(zoneCenter, 1 - zoneCenter));
}

export function ratingFor(position, zoneCenter, cfg = CONFIG) {
  if (position == null) return "Frozen";
  const d = Math.abs(position - zoneCenter);
  if (d <= cfg.perfectBand) return "Perfect";
  if (d <= cfg.greatBand) return "Great";
  if (d <= cfg.goodBand) return "Good";
  return "Weak";
}

/** @returns {{position:number|null, accuracy:number, rating:string, pressedAt:number|null}} */
export function scorePress(pressAtMs, spec) {
  if (pressAtMs == null || pressAtMs < spec.startsAt || pressAtMs > spec.startsAt + spec.windowMs) {
    return { position: null, accuracy: 0, rating: "Frozen", pressedAt: null };
  }
  const position = gaugePosition(pressAtMs, spec.startsAt, spec.periodMs);
  return { position, accuracy: accuracyAt(position, spec.zoneCenter), rating: ratingFor(position, spec.zoneCenter), pressedAt: pressAtMs };
}

/**
 * Resolve a duel.
 * @returns {{outcome:"Hit"|"Glancing"|"Dodged"|"NoSlap", intensity:number, slapper:object, defender:object, raw:number, factor:number}}
 */
export function resolveDuel(spec, slapperPressAt, defenderPressAt, cfg = CONFIG) {
  const s = scorePress(slapperPressAt, spec);
  const d = scorePress(defenderPressAt, spec);
  let outcome, intensity;
  if (s.accuracy === 0) (outcome = "NoSlap"), (intensity = 0);
  else if (d.accuracy > s.accuracy + cfg.tieEpsilon) (outcome = "Dodged"), (intensity = 0);
  else if (Math.abs(s.accuracy - d.accuracy) <= cfg.tieEpsilon) (outcome = "Glancing"), (intensity = s.accuracy * 0.5);
  else (outcome = "Hit"), (intensity = s.accuracy);
  const factor = spec.slapper.power / spec.defender.guard;
  const raw = cfg.baseCoins * intensity * factor;
  return { outcome, intensity, slapper: s, defender: d, raw, factor };
}

/** Coin debit after caps. `stakes=false` (Practice) always debits 0 but still reports what it would have been. */
export function applyCaps(raw, { lostToday = 0, balance = 0, stakes = true } = {}, cfg = CONFIG) {
  const rounded = Math.round(raw);
  const capped = Math.max(0, Math.min(rounded, cfg.perDuelCap, cfg.dailyLossCap - lostToday, balance - cfg.protectedFloor));
  let limitedBy = null;
  if (capped < rounded) {
    if (capped === cfg.perDuelCap) limitedBy = "perDuelCap";
    else if (capped === Math.max(0, cfg.dailyLossCap - lostToday)) limitedBy = "dailyLossCap";
    else limitedBy = "protectedFloor";
  }
  return { rounded, debit: stakes ? capped : 0, wouldDebit: capped, limitedBy };
}

// ---------- deterministic randomness ----------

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

export function zoneCenterFromRng(rng) {
  return 0.3 + rng() * 0.4;
}

function gaussian(rng) {
  let u = 0;
  while (u === 0) u = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
}

export const BOTS = Object.freeze({
  chill: { label: "Chill", mean: 0.45, sd: 0.2 },
  sharp: { label: "Sharp", mean: 0.65, sd: 0.15 },
  oga: { label: "Oga", mean: 0.8, sd: 0.1 },
});

/**
 * Returns the press time (ms, absolute clock) whose gauge position gives `targetAccuracy`,
 * choosing the first crossing after `notBefore`. Used by bots and by the scripted demo.
 */
export function pressTimeForAccuracy(spec, targetAccuracy, notBefore, rng = Math.random) {
  const a = clamp01(targetAccuracy);
  const span = Math.max(spec.zoneCenter, 1 - spec.zoneCenter);
  const dist = (1 - a) * span;
  const candidates = [spec.zoneCenter - dist, spec.zoneCenter + dist].filter((p) => p >= 0 && p <= 1);
  const positions = candidates.length ? candidates : [spec.zoneCenter < 0.5 ? 1 : 0];
  // Walk forward through sweeps until a crossing of one of the positions comes after notBefore.
  const T = spec.periodMs;
  const order = rng() < 0.5 ? positions : positions.slice().reverse();
  for (let sweep = 0; sweep < Math.ceil(spec.windowMs / T) + 1; sweep++) {
    for (const p of order) {
      const local = sweep % 2 === 0 ? p * T : (1 - p) * T; // even sweeps go left→right
      const t = spec.startsAt + sweep * T + local;
      if (t >= notBefore && t <= spec.startsAt + spec.windowMs) return t;
    }
  }
  return null; // ran out of window
}

/** Bot press: sample accuracy from the difficulty, react no earlier than 250 ms. */
export function sampleBotPress(spec, difficulty, rng) {
  const bot = BOTS[difficulty] || BOTS.sharp;
  const acc = clamp01(bot.mean + bot.sd * gaussian(rng));
  const reaction = 250 + rng() * 500;
  return { accuracy: acc, at: pressTimeForAccuracy(spec, acc, spec.startsAt + reaction, rng) };
}

export function clamp01(x) {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}
