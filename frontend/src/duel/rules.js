// Slap duel numbers, from the preview's rules.js (docs/slap-duel/BUILD.md §4). The server decides every duel
// (backend Rules/SlapDuel.cs); the client only draws the gauge and plays the choreography on these beats.

export const CONFIG = Object.freeze({
  periodMs: 1100, // one sweep left→right (fallback; each hand has its own speed)
  windowMs: 4000, // how long the gauge is live: a test of precision, not reflexes
  perfectBand: 0.05,
  greatBand: 0.14,
  goodBand: 0.26,
  baseCoins: 20,
  perDuelCap: 60,
  dailyLossCap: 300,
  protectedFloor: 50,
});

/** Shared choreography clock (ms). Every module schedules against these so sound, UI and 3D stay in sync. */
export const TIMING = Object.freeze({
  introMs: 1200, // hands rise, slapper winds up; gauge not live yet
  windowMs: CONFIG.windowMs,
  holdAfterPressesMs: 260,
  resolveMs: 1800, // the outcome animation
  // Beats inside the resolve animation (offsets from resolve start).
  beats: Object.freeze({
    dodgeYank: 0,
    swing: 60,
    impact: 220,
    tableHit: 290,
    stamp: 320,
    coins: 620,
    settle: 1050,
  }),
});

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

/** Deterministic randomness for the stage's particles. */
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

export function clamp01(x) {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}
