import { legalFingers, reachableTotals } from "./rules";

/**
 * A 1v1 between two phones nearby (no internet): the same rules as the computer match (game/match.ts), with a person in the bot's
 * seat. The phone that hosts the table is the referee: it decides who called a number first, keeps both hands hidden until both are
 * down, counts the fingers and sends every phone the new state (app/nearby.tsx). Pure functions, so both phones can't disagree.
 */

export type Side = "host" | "guest";
export type DuoPhase = "pick" | "drop" | "reveal" | "done";

export interface DuoReveal {
  targets: Record<Side, number>;
  fingers: Record<Side, number>;
  total: number;
  winner: Side | null;
}

export interface DuoState {
  id: string;
  scoreTarget: number;
  phase: DuoPhase;
  /** Called numbers (each side's own; the second caller can't take the first one's). */
  targets: Record<Side, number | null>;
  /** Hands laid this drop: kept by the referee and only sent once both are down (the reveal). */
  fingers: Record<Side, number | null>;
  /** Each side's hand last drop: it can't be shown again this drop. */
  last: Record<Side, number | null>;
  score: Record<Side, number>;
  misses: number;
  drops: number;
  reveal: DuoReveal | null;
}

/** After this many misses in a row both sides call fresh numbers. */
export const DUO_LOOP_BREAK = 8;

export const other = (side: Side): Side => (side === "host" ? "guest" : "host");

export function newDuo(scoreTarget: number): DuoState {
  return {
    id: `duo-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`,
    scoreTarget,
    phase: "pick",
    targets: { host: null, guest: null },
    fingers: { host: null, guest: null },
    last: { host: null, guest: null },
    score: { host: 0, guest: 0 },
    misses: 0,
    drops: 0,
    reveal: null,
  };
}

/** Numbers that can still come up this drop. */
export const duoAvailable = (s: DuoState): number[] => reachableTotals([s.last.host, s.last.guest]);

export const duoLegalFingers = (s: DuoState, side: Side): number[] => legalFingers(s.last[side]);

/** A side calls its number. Refused (same state) when it is taken, unreachable or already called. */
export function duoPick(s: DuoState, side: Side, target: number): DuoState {
  if (s.phase !== "pick" || s.targets[side] !== null || target === s.targets[other(side)] || !duoAvailable(s).includes(target)) return s;
  const targets = { ...s.targets, [side]: target };
  return { ...s, targets, phase: targets.host !== null && targets.guest !== null ? "drop" : "pick" };
}

/** A side lays its hand; when both are down the fingers are counted. */
export function duoDrop(s: DuoState, side: Side, fingers: number): DuoState {
  if (s.phase !== "drop" || s.fingers[side] !== null || !duoLegalFingers(s, side).includes(fingers)) return s;
  const laid = { ...s.fingers, [side]: fingers };
  if (laid.host === null || laid.guest === null) return { ...s, fingers: laid };
  const targets = { host: s.targets.host!, guest: s.targets.guest! };
  const total = laid.host + laid.guest;
  const winner: Side | null = total === targets.host ? "host" : total === targets.guest ? "guest" : null;
  const score = { host: s.score.host + (winner === "host" ? 1 : 0), guest: s.score.guest + (winner === "guest" ? 1 : 0) };
  const done = score.host >= s.scoreTarget || score.guest >= s.scoreTarget;
  return {
    ...s,
    score,
    fingers: { host: null, guest: null },
    last: { host: laid.host, guest: laid.guest },
    misses: winner ? 0 : s.misses + 1,
    drops: s.drops + 1,
    reveal: { targets, fingers: { host: laid.host, guest: laid.guest }, total, winner },
    phase: done ? "done" : "reveal",
  };
}

/** After the reveal: a hit (or a long run of misses) means fresh numbers; a miss keeps both numbers unless one can no longer come up. */
export function duoNext(s: DuoState): DuoState {
  if (s.phase !== "reveal") return s;
  const reach = duoAvailable(s);
  const keep = s.reveal?.winner === null && s.misses < DUO_LOOP_BREAK && s.targets.host !== null && s.targets.guest !== null && reach.includes(s.targets.host) && reach.includes(s.targets.guest);
  return keep ? { ...s, phase: "drop" } : { ...s, phase: "pick", targets: { host: null, guest: null }, misses: 0 };
}

/** What the referee sends the other phone: the opponent's hand stays secret until the reveal. */
export function duoForGuest(s: DuoState): DuoState {
  return { ...s, fingers: { host: s.fingers.host === null ? null : -1, guest: s.fingers.guest } };
}

// ---------------------------------------------------------------- messages over the nearby connection

export const DUO_VERSION = 1;

export interface DuoProfile {
  name: string;
  avatarId: string | null;
  skin: string;
}

export type DuoMessage =
  | { t: "hello"; v: number; profile: DuoProfile; scoreTarget?: number }
  | { t: "state"; s: DuoState }
  | { t: "pick"; target: number }
  | { t: "drop"; fingers: number }
  | { t: "rematch" }
  | { t: "bye" };

/** Parses a message from the other phone; anything malformed or from another version is dropped. */
export function parseDuo(text: string): DuoMessage | null {
  try {
    const m = JSON.parse(text) as DuoMessage;
    if (!m || typeof m !== "object" || typeof (m as { t?: unknown }).t !== "string") return null;
    switch (m.t) {
      case "hello":
        return m.v === DUO_VERSION && typeof m.profile?.name === "string" ? { ...m, profile: { name: m.profile.name.slice(0, 24), avatarId: m.profile.avatarId ?? null, skin: m.profile.skin ?? "hand-classic" } } : null;
      case "pick":
        return Number.isInteger(m.target) ? m : null;
      case "drop":
        return Number.isInteger(m.fingers) ? m : null;
      case "state":
        return m.s && typeof m.s.phase === "string" ? m : null;
      case "rematch":
      case "bye":
        return m;
      default:
        return null;
    }
  } catch {
    return null;
  }
}
