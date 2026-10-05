export const TIMING: {
  introMs: number;
  windowMs: number;
  holdAfterPressesMs: number;
  resolveMs: number;
  beats: { dodgeYank: number; swing: number; impact: number; tableHit: number; stamp: number; coins: number; settle: number };
};
export const CONFIG: { baseCoins: number; perDuelCap: number; dailyLossCap: number; protectedFloor: number; perfectBand: number; greatBand: number; goodBand: number };
export function gaugePosition(tMs: number, startsAtMs: number, periodMs?: number): number;
export function accuracyAt(position: number, zoneCenter: number): number;
