/** Types for the plain-JS duel engine (ported from docs/slap-duel/preview). */

export interface DuelBus {
  on(type: string, fn: (payload: never) => void): () => void;
  emit(type: string, payload?: unknown): void;
  clear(): void;
}

export interface DuelClock {
  now(): number;
  after(ms: number, fn: (now: number) => void): () => void;
  clearTimers(): void;
  setReducedMotion(on: boolean): void;
}

export interface DuelSound {
  unlock(): void;
  setOverrides(map: Record<string, string>): void;
  setVolume(v: number): void;
}

export interface DuelEngine {
  bus: DuelBus;
  clock: DuelClock;
  sound: DuelSound;
  hold(on: boolean): void;
  dispose(): void;
}

export function createDuelEngine(
  root: HTMLElement,
  opts?: { reducedMotion?: boolean; sound?: boolean; music?: boolean; volume?: number; overrides?: Record<string, string> },
): DuelEngine;
