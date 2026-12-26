"use client";

import { useHosted } from "@/lib/hosted";
import { Avatar } from "./Avatar";
import type { MatchPlayerView, PowerStateView } from "@/lib/types";

/** Diabolical powers: how each one looks on a badge. Only Third Eye is used by hand; the rest fire by themselves. */
export const POWER_LOOK: Record<string, { icon: string; short: string; tone: string }> = {
  ThirdEye: { icon: "👁️", short: "Third Eye", tone: "from-[#7b2ff7] to-[#3a0f7a]" },
  Shapeshift: { icon: "🌀", short: "Shapeshift", tone: "from-[#2fb3f7] to-[#0f3f7a]" },
  IronPalm: { icon: "🛡️", short: "Iron Palm", tone: "from-[#8a9bb5] to-[#2f3b52]" },
  DoubleSlap: { icon: "👋", short: "Double Slap", tone: "from-[#ff7a6b] to-[#8f2f26]" },
  CoinLeech: { icon: "🪙", short: "Coin Leech", tone: "from-[#ffd34d] to-[#8a5a06]" },
  SlowNeedle: { icon: "🐢", short: "Slow Needle", tone: "from-green-glow to-[#075c40]" },
  SteadyBreath: { icon: "🫁", short: "Steady Breath", tone: "from-[#7fd8c0] to-[#1f6b4f]" },
  CarriedAway: { icon: "😵‍💫", short: "Carried Away", tone: "from-yellow to-[#7a3d0f]" },
};

export function powerLook(kind: string) {
  return POWER_LOOK[kind] ?? { icon: "⚡", short: kind, tone: "from-[#c264ff] to-[#4a1060]" };
}

/** Where slaps are only practice (lib/hosted.ts), the one power that takes coins has nothing to take: say so before anyone buys it. */
export function PracticeNote({ kind }: { kind: string }) {
  return useHosted() && kind === "CoinLeech" ? <span className="block text-xs font-black text-yellow">Slaps are just for fun here, so it takes no coins.</span> : null;
}

/** A row of power badges (passive powers show what they do; used-up ones are dimmed). */
export function PowerBadges({ powers, compact = false, label }: { powers: PowerStateView[]; compact?: boolean; label?: string }) {
  if (!powers.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5" aria-label={label ?? "Diabolical powers"}>
      {powers.map((p) => {
        const look = powerLook(p.kind);
        // Passive powers (Steady Breath) work in every duel and are never used up.
        const passive = p.kind === "SteadyBreath";
        const out = !passive && p.usesLeft <= 0;
        return (
          <span
            key={p.kind}
            title={`${p.name}: ${p.description}${passive ? " · always on" : out ? " (used up)" : ` · ${p.usesLeft} left`}`}
            className={`inline-flex items-center gap-1 rounded-full bg-gradient-to-b ${look.tone} px-2 py-0.5 text-[11px] font-black text-soft shadow-[0_2px_0_rgba(0,0,0,.4),0_0_0_1px_rgba(255,255,255,.18)] ${out ? "opacity-40 grayscale" : ""}`}
          >
            <span aria-hidden>{look.icon}</span>
            {!compact && <span>{look.short}</span>}
            <span className="rounded-full bg-black/35 px-1 text-[10px] leading-4">{passive ? "∞" : out ? "0" : `×${p.usesLeft}`}</span>
          </span>
        );
      })}
    </div>
  );
}

/**
 * Third Eye: once an opponent has locked their finger, you may peek at it (everyone at the table is told a peek
 * happened, not what was seen). Shows what you already saw this round.
 */
export function ThirdEyePanel({
  usesLeft,
  opponents,
  locked,
  peeks,
  busy,
  onPeek,
}: {
  usesLeft: number;
  opponents: MatchPlayerView[];
  locked: string[];
  peeks: Record<string, number>;
  busy: boolean;
  onPeek: (playerId: string) => void;
}) {
  const seen = Object.keys(peeks);
  if (usesLeft <= 0 && seen.length === 0) return null;
  return (
    <section className="panel flat mt-3 overflow-hidden p-3" aria-label="Third Eye">
      <div className="flex items-center gap-2">
        <span className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-b from-[#7b2ff7] to-[#3a0f7a] text-xl shadow-[0_0_14px_rgba(123,47,247,.6)]" aria-hidden>
          👁️
        </span>
        <div className="min-w-0 flex-1">
          <div className="heading text-base leading-tight">Third Eye</div>
          <div className="text-[11px] font-bold text-muted">{usesLeft > 0 ? `Peek at one locked finger · ${usesLeft} left. The table will know.` : "Used up for this match."}</div>
        </div>
      </div>
      <ul className="mt-2 grid grid-cols-2 gap-2">
        {opponents.map((o) => {
          const value = peeks[o.playerId];
          const isLocked = locked.includes(o.playerId);
          return (
            <li key={o.playerId} className="flex items-center gap-2 rounded-xl bg-ink-deep/60 p-1.5 pr-2">
              <Avatar id={o.avatarId} name={o.displayName} size={28} bot={o.isBot} />
              <span className="min-w-0 flex-1 truncate text-xs font-black">{o.displayName}</span>
              {value !== undefined ? (
                <span className="anim-pop flex h-7 min-w-7 items-center justify-center rounded-full bg-gradient-to-b from-[#c79bff] to-[#7b2ff7] px-1.5 font-[family-name:var(--font-heading)] text-base text-ink shadow-[0_0_12px_rgba(123,47,247,.7)]" aria-label={`${o.displayName} laid ${value}`}>
                  {value}
                </span>
              ) : usesLeft > 0 ? (
                <button className="btn3d blue sm !min-h-8 !px-2.5 !text-xs" disabled={!isLocked || busy} onClick={() => onPeek(o.playerId)} data-sfx="open">
                  {isLocked ? "Peek" : "Not locked"}
                </button>
              ) : (
                <span className="text-[10px] font-black text-muted">—</span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
