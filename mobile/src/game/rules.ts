/**
 * The 1v1 rules, ported from the server's AfterRound1.Rules (RulesEngine, TargetDistribution, BotBrain, SlapDuelEngine) so a match
 * against the computer can be played with no connection. The server replays every synced match through its own engine
 * (OfflineMatchService), so these must stay identical to it: hands 0–5, no repeating your last hand, totals are the raw sum (0–10
 * for two players), numbers are unique, first to the score target (win by 1). After a miss both sides keep their numbers and drop again.
 */

export const FINGER_MIN = 0;
export const FINGER_MAX = 5;
export type Difficulty = "chill" | "sharp" | "oga";
export const SCORE_TARGETS = [3, 5, 7] as const;

/** Legal hands this drop: everything except last drop's hand (if that would leave nothing, everything). */
export function legalFingers(previous: number | null): number[] {
  const all = range(FINGER_MIN, FINGER_MAX);
  if (previous === null) return all;
  const legal = all.filter((v) => v !== previous);
  return legal.length ? legal : all;
}

/** Totals both hands together can reach this drop (set-based, like GetReachableRawTotals). */
export function reachableTotals(previous: (number | null)[]): number[] {
  let sums = new Set([0]);
  for (const p of previous) {
    const next = new Set<number>();
    for (const s of sums) for (const v of legalFingers(p)) next.add(s + v);
    sums = next;
  }
  return [...sums].sort((a, b) => a - b);
}

/** Probability of each total if everyone lays a legal hand uniformly (TargetDistribution.RawTotals). */
export function totalDistribution(previous: (number | null)[]): Map<number, number> {
  let dist = new Map([[0, 1]]);
  for (const p of previous) {
    const legal = legalFingers(p);
    const next = new Map<number, number>();
    for (const [sum, mass] of dist) for (const v of legal) next.set(sum + v, (next.get(sum + v) ?? 0) + mass / legal.length);
    dist = next;
  }
  return dist;
}

export type Rng = () => number;

/** Small seeded generator (mulberry32), so a match can be replayed from its seed while debugging. */
export function seeded(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** BotBrain.ChooseTarget: chill = random, sharp = weighted by likelihood, oga = best (15% second best). */
export function botChooseTarget(available: number[], dist: Map<number, number>, difficulty: Difficulty, rng: Rng): number {
  if (!available.length) throw new Error("No numbers left for the computer.");
  if (difficulty === "chill") return available[Math.floor(rng() * available.length)];
  if (difficulty === "sharp") {
    const weights = available.map((t) => Math.max(dist.get(t) ?? 0, 1e-9));
    let roll = rng() * weights.reduce((a, b) => a + b, 0);
    for (let i = 0; i < available.length; i++) if ((roll -= weights[i]) <= 0) return available[i];
    return available[available.length - 1];
  }
  const best = [...available].sort((a, b) => (dist.get(b) ?? 0) - (dist.get(a) ?? 0) || a - b);
  return best.length > 1 && rng() < 0.15 ? best[1] : best[0];
}

/**
 * BotBrain.ChooseFinger: a random legal hand, mostly one that can still make its own number with the other hand's 0–5, now and then
 * a bluff (any legal hand) so a kept low number doesn't leave it swinging between two hands. Its hand from two drops ago (three, a
 * little) is less likely again. `recent` is its own last hands, newest first.
 */
export function botChooseFinger(previous: number | null, ownTarget: number, difficulty: Difficulty, rng: Rng, recent: number[] = []): number {
  const legal = legalFingers(previous);
  const canMake = (v: number) => v <= ownTarget && v + FINGER_MAX >= ownTarget;
  const [bluff, maxBluff] = difficulty === "chill" ? [0.45, 0.45] : difficulty === "sharp" ? [0.3, 0.4] : [0.18, 0.3];
  let weights = legal.map((v) => {
    let w = canMake(v) ? 1 : bluff;
    if (recent.length > 1 && recent[1] === v) w *= 0.4;
    if (recent.length > 2 && recent[2] === v) w *= 0.75;
    return w;
  });
  const made = legal.reduce((a, v, i) => a + (canMake(v) ? weights[i] : 0), 0);
  const bluffed = weights.reduce((a, b) => a + b, 0) - made;
  if (made > 0 && bluffed / (made + bluffed) > maxBluff) {
    const k = (maxBluff * made) / ((1 - maxBluff) * bluffed);
    weights = legal.map((v, i) => (canMake(v) ? weights[i] : weights[i] * k));
  }
  let roll = rng() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < legal.length; i++) if ((roll -= weights[i]) <= 0) return legal[i];
  return legal[legal.length - 1];
}

// ---- Slap duel (SlapDuelEngine) ---------------------------------------------------------------------------------------------

export const DUEL = { windowMs: 4000, periodMs: 1100, perfect: 0.03, great: 0.08, good: 0.16, tie: 0.01 };
export type Rating = "Frozen" | "Weak" | "Good" | "Great" | "Perfect";
export type DuelOutcome = "NoSlap" | "Dodged" | "Glancing" | "Hit";

/** Triangle wave in [0, 1]: one sweep across per period. */
export function gaugePosition(elapsedMs: number, periodMs: number): number {
  const phase = (Math.max(0, elapsedMs) / periodMs) % 2;
  return phase < 1 ? phase : 2 - phase;
}

export function accuracy(position: number, zone: number): number {
  return clamp(1 - Math.abs(position - zone) / Math.max(zone, 1 - zone), 0, 1);
}

export function rate(position: number | null, zone: number): Rating {
  if (position === null) return "Frozen";
  const d = Math.abs(position - zone);
  return d <= DUEL.perfect ? "Perfect" : d <= DUEL.great ? "Great" : d <= DUEL.good ? "Good" : "Weak";
}

export function zoneCenter(rng: Rng): number {
  return 0.3 + rng() * 0.4;
}

/** Winner's precision decides the slap, the loser's decides the dodge. */
export function resolveDuel(slapperAcc: number, defenderAcc: number): { outcome: DuelOutcome; intensity: number } {
  if (slapperAcc === 0) return { outcome: "NoSlap", intensity: 0 };
  if (defenderAcc > slapperAcc + DUEL.tie) return { outcome: "Dodged", intensity: 0 };
  if (Math.abs(slapperAcc - defenderAcc) <= DUEL.tie) return { outcome: "Glancing", intensity: slapperAcc * 0.5 };
  return { outcome: "Hit", intensity: slapperAcc };
}

/** A computer's duel precision: Chill N(0.45, 0.20), Sharp N(0.65, 0.15), Oga N(0.80, 0.10). */
export function botDuelAccuracy(difficulty: Difficulty, rng: Rng): number {
  const [mean, sd] = difficulty === "chill" ? [0.45, 0.2] : difficulty === "sharp" ? [0.65, 0.15] : [0.8, 0.1];
  const normal = Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng());
  return clamp(mean + sd * normal, 0, 1);
}

function range(a: number, b: number): number[] {
  return Array.from({ length: b - a + 1 }, (_, i) => a + i);
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}
