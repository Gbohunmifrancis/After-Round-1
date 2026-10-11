"use client";

import { LagosCrownBanner, LagosCrownCard } from "@/components/LagosCrown";
import type { LagosCrownView } from "@/lib/game-api";

const row = (rank: number, name: string, rp: number, id = `plr_${rank}`) => ({
  rank,
  playerId: id,
  displayName: name,
  avatarId: `avatar-${rank + 1}`,
  roundPoints: rp,
  wins: 12 - rank,
  winStreak: 2,
  isBot: false,
  username: name.toLowerCase().replace(/\s/g, ""),
  losses: rank,
  matchesPlayed: 14,
  slapsLanded: 6,
  slapCoinsWon: 420,
});

const sample: LagosCrownView = {
  week: "2026-W42",
  endsAt: new Date(Date.now() + (2 * 24 + 5) * 3600_000).toISOString(),
  minScore: 1000,
  repeatWinnerCoins: 10000,
  prize: {
    itemId: "char-ade-eko",
    name: "Adé Eko",
    description: "The Crown of Lagos.",
    tier: "Mythic",
    priceGameCoins: 250000,
    art: null,
    powers: [
      { kind: "DoubleSlap", name: "Double Slap", usesPerMatch: 2 },
      { kind: "CoinLeech", name: "Coin Leech", usesPerMatch: 2 },
      { kind: "SlowNeedle", name: "Slow Needle", usesPerMatch: 2 },
      { kind: "IronPalm", name: "Iron Palm", usesPerMatch: 1 },
    ],
    owned: false,
  },
  top: [row(1, "Tobi Lagos", 4820), row(2, "Ada Eko", 4210), row(3, "Femi", 3990)],
  me: row(7, "You", 2140, "me"),
  winners: [
    { week: "2026-W41", playerId: "plr_9", displayName: "Kemi Yaba", avatarId: "avatar-4", score: 6120, prize: "character", at: new Date().toISOString() },
    { week: "2026-W40", playerId: "plr_8", displayName: "Chidi", avatarId: "avatar-9", score: 5480, prize: "character", at: new Date().toISOString() },
  ],
};

export function DevCrown() {
  return (
    <main className="adire mx-auto min-h-dvh w-full max-w-md px-4 py-4">
      <p className="eyebrow">Home screen card</p>
      <LagosCrownCard preview={sample} />
      <p className="eyebrow mt-6">Leaderboard · Lagos Life tab</p>
      <LagosCrownBanner crown={sample} />
    </main>
  );
}
