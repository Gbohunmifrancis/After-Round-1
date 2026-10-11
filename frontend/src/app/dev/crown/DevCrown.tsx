"use client";

import { LagosCrownBanner, LagosCrownCard } from "@/components/LagosCrown";
import { LL, LagosLifeMark, LagosLifeTag } from "@/components/LagosLifeBrand";
import { Logo } from "@/components/Logo";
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
      <p className="eyebrow">Opening screen</p>
      <div className="mt-2 flex flex-col items-center gap-3 rounded-3xl bg-ink-deep/60 py-4">
        <Logo />
        <div className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.2em]" style={{ color: LL.mint }}>
          <span className="text-cream/50">on</span> <LagosLifeMark size={22} /> Lagos Life
        </div>
      </div>
      <p className="eyebrow mt-6">Shop · profile · leaderboard tab</p>
      <div className="mt-2 space-y-2 rounded-3xl bg-ink-deep/60 p-3 text-xs font-bold text-muted">
        <LagosLifeTag label="Paid securely through Lagos Life." size={14} />
        <div>
          <LagosLifeTag label="Signed in with Lagos Life" size={16} />
        </div>
        <span className="heading inline-flex rounded-xl bg-gradient-to-b from-cream to-[#e6d6ad] px-3 py-1.5 text-sm text-wood-dark">
          <LagosLifeTag label="Lagos" size={14} />
        </span>
      </div>
      <p className="eyebrow mt-6">Home screen card</p>
      <LagosCrownCard preview={sample} />
      <p className="eyebrow mt-6">Leaderboard · Lagos Life tab</p>
      <LagosCrownBanner crown={sample} />
    </main>
  );
}
