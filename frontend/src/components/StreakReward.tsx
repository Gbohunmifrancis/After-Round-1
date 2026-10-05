"use client";

/* eslint-disable @next/next/no-img-element */
import Link from "next/link";
import { contentUrl } from "@/lib/game-api";
import type { StreakRewardView } from "@/lib/types";

/** Seven pips: filled for each consecutive day so far. */
function Pips({ progress, goal }: { progress: number; goal: number }) {
  return (
    <span className="flex gap-1" aria-hidden>
      {Array.from({ length: goal }).map((_, i) => (
        <span
          key={i}
          className={`h-2.5 flex-1 rounded-full ${i < progress ? "bg-gradient-to-b from-[#ffe08a] to-yellow shadow-[0_0_8px_rgba(246,199,68,.55)]" : "bg-black/35 shadow-[inset_0_1px_2px_rgba(0,0,0,.5)]"}`}
        />
      ))}
    </span>
  );
}

/**
 * Progress toward the 7-day streak character ("Day 4 of 7"), or the character once it is unlocked. Used in the daily chest and on
 * the profile.
 */
export function StreakRewardCard({ reward, compact = false }: { reward: StreakRewardView; compact?: boolean }) {
  const art = contentUrl(reward.assetUrl);
  const days = Math.min(reward.progress, reward.goal);
  return (
    <div className={`relative flex items-center gap-3 overflow-hidden rounded-2xl bg-ink-deep/55 p-2.5 shadow-[inset_0_2px_6px_rgba(0,0,0,.45)] ${reward.unlocked ? "ring-2 ring-green-glow/70" : ""}`}>
      <span className={`relative h-16 w-16 shrink-0 overflow-hidden rounded-2xl bg-gradient-to-b from-[#1f6b4f] to-[#0b2a20] ${reward.unlocked ? "" : "grayscale-[.65]"}`}>
        {art && <img src={art} alt={reward.name} className="h-full w-full object-cover object-top" />}
        {!reward.unlocked && <span className="absolute bottom-0.5 right-0.5 rounded-full bg-ink-deep/85 px-1 text-[10px]">🔒</span>}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <span className="heading truncate text-[1.02rem] leading-tight text-cream">{reward.name}</span>
          <span className="shrink-0 text-[11px] font-black text-yellow">{reward.unlocked ? "Unlocked" : `Day ${days} of ${reward.goal}`}</span>
        </div>
        {!compact && (
          <p className="mb-1.5 mt-0.5 line-clamp-2 text-[11px] font-bold text-cream/75">
            {reward.unlocked ? `Yours to keep. ${reward.powerName ? `${reward.powerName}: ${reward.powerDescription}` : ""}` : `Collect the daily reward ${reward.goal} days in a row to unlock him. Miss a day and the count starts again.`}
          </p>
        )}
        {reward.unlocked ? (
          <Link href="/shop?tab=Character" className="mt-1 inline-block text-[11px] font-black text-green-glow">
            Equip in the shop ›
          </Link>
        ) : (
          <div className={compact ? "mt-1.5" : ""}>
            <Pips progress={days} goal={reward.goal} />
          </div>
        )}
      </div>
    </div>
  );
}
