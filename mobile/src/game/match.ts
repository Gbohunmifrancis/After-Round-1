import { botChooseFinger, botChooseTarget, legalFingers, reachableTotals, seeded, totalDistribution, type Difficulty, type Rng } from "./rules";

/** One drop as the server's OfflineMatchService expects it. */
export type Drop = { target: number; fingers: number; botTarget: number; botFingers: number };

export type Phase = "pick" | "drop" | "reveal" | "done";

export type MatchState = {
  id: string;
  seed: number;
  difficulty: Difficulty;
  scoreTarget: number;
  startedAt: string;
  endedAt: string | null;
  phase: Phase;
  /** Who calls first this pick (the other must choose a different number). */
  botCallsFirst: boolean;
  myTarget: number | null;
  botTarget: number | null;
  myLast: number | null;
  botLast: number | null;
  me: number;
  bot: number;
  misses: number;
  drops: Drop[];
  /** The last reveal, for the animation. */
  reveal: (Drop & { total: number; winner: "me" | "bot" | null }) | null;
};

/** After this many misses in a row both sides call fresh numbers (the server's loop breaker). */
export const LOOP_BREAK = 8;

const rngs = new Map<string, Rng>();
function rng(s: MatchState): Rng {
  let r = rngs.get(s.id);
  if (!r) rngs.set(s.id, (r = seeded(s.seed)));
  return r;
}

export function newMatch(difficulty: Difficulty, scoreTarget: number): MatchState {
  const seed = Math.floor(Math.random() * 2 ** 31);
  const id = `m-${Date.now().toString(36)}-${seed.toString(36)}`;
  const s: MatchState = {
    id,
    seed,
    difficulty,
    scoreTarget,
    startedAt: new Date().toISOString(),
    endedAt: null,
    phase: "pick",
    botCallsFirst: false,
    myTarget: null,
    botTarget: null,
    myLast: null,
    botLast: null,
    me: 0,
    bot: 0,
    misses: 0,
    drops: [],
    reveal: null,
  };
  return startPick(s);
}

/** Numbers that can still come up this drop. */
export function available(s: MatchState): number[] {
  return reachableTotals([s.myLast, s.botLast]);
}

export function legalForMe(s: MatchState): number[] {
  return legalFingers(s.myLast);
}

function startPick(s: MatchState): MatchState {
  const next: MatchState = { ...s, phase: "pick", myTarget: null, botTarget: null, misses: 0, botCallsFirst: rng(s)() < 0.5 };
  return next.botCallsFirst ? { ...next, botTarget: botPick(next, null) } : next;
}

function botPick(s: MatchState, taken: number | null): number {
  const options = available(s).filter((t) => t !== taken);
  return botChooseTarget(options, totalDistribution([s.myLast, s.botLast]), s.difficulty, rng(s));
}

/** The player calls a number; the computer answers if it hasn't called yet. */
export function callNumber(s: MatchState, target: number): MatchState {
  if (s.phase !== "pick" || target === s.botTarget || !available(s).includes(target)) return s;
  const botTarget = s.botTarget ?? botPick(s, target);
  return { ...s, myTarget: target, botTarget, phase: "drop" };
}

/** The player lays a hand; the computer lays its own and the fingers are counted. */
export function layHand(s: MatchState, fingers: number): MatchState {
  if (s.phase !== "drop" || s.myTarget === null || s.botTarget === null || !legalForMe(s).includes(fingers)) return s;
  const botFingers = botChooseFinger(s.botLast, s.botTarget, s.difficulty, rng(s), s.drops.map((d) => d.botFingers).reverse().slice(0, 3));
  const total = fingers + botFingers;
  const winner = total === s.myTarget ? "me" : total === s.botTarget ? "bot" : null;
  const drop: Drop = { target: s.myTarget, fingers, botTarget: s.botTarget, botFingers };
  const me = s.me + (winner === "me" ? 1 : 0);
  const bot = s.bot + (winner === "bot" ? 1 : 0);
  const done = me >= s.scoreTarget || bot >= s.scoreTarget;
  return {
    ...s,
    me,
    bot,
    myLast: fingers,
    botLast: botFingers,
    misses: winner ? 0 : s.misses + 1,
    drops: [...s.drops, drop],
    reveal: { ...drop, total, winner },
    phase: done ? "done" : "reveal",
    endedAt: done ? new Date().toISOString() : null,
  };
}

/**
 * After the reveal: a hit (or a long run of misses) starts a fresh pick; a miss keeps both numbers and drops again, unless the
 * no-repeat rule has made one of the kept numbers impossible.
 */
export function nextDrop(s: MatchState): MatchState {
  if (s.phase !== "reveal") return s;
  const reach = available(s);
  const keep = s.reveal?.winner === null && s.misses < LOOP_BREAK && s.myTarget !== null && s.botTarget !== null && reach.includes(s.myTarget) && reach.includes(s.botTarget);
  return keep ? { ...s, phase: "drop" } : startPick(s);
}

export function iWon(s: MatchState): boolean {
  return s.phase === "done" && s.me > s.bot;
}
