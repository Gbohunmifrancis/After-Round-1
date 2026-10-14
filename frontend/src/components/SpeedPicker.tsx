"use client";

import { usePrefs, type GameSpeed } from "@/lib/session";
import { sfx } from "@/lib/sound";

/** The three paces (mirror backend Game/MatchPace.cs): seconds to pick a number, to lay your hand, and the chant's tempo. */
export const SPEEDS: { id: GameSpeed; icon: string; label: string; pick: number; lay: number; blurb: string }[] = [
  { id: "Relaxed", icon: "🐢", label: "Relaxed", pick: 30, lay: 20, blurb: "Plenty of time to think. Best while you learn." },
  { id: "Normal", icon: "🥁", label: "Normal", pick: 20, lay: 12, blurb: "The classic compound pace." },
  { id: "Quick", icon: "⚡", label: "Quick", pick: 12, lay: 8, blurb: "For sharp counters. Hands fly." },
];

export const speedInfo = (id: string | null | undefined) => SPEEDS.find((s) => s.id === id) ?? SPEEDS[1];

/**
 * Pick how fast your tables play. Nobody is ever played for: when time runs out you get a reminder, and only a player who stays away
 * for a long while forfeits. A table with people who picked different speeds plays at the slowest one.
 */
export function SpeedPicker({ compact = false, onPicked }: { compact?: boolean; onPicked?: (s: GameSpeed) => void }) {
  const speed = usePrefs((s) => s.speed);
  const setSpeed = usePrefs((s) => s.setSpeed);
  const current = speed ?? "Normal";
  return (
    <div role="radiogroup" aria-label="Game speed" className={`grid grid-cols-3 gap-2 ${compact ? "" : "mt-1"}`}>
      {SPEEDS.map((s) => {
        const on = current === s.id && (speed !== null || compact);
        return (
          <button
            key={s.id}
            role="radio"
            aria-checked={on}
            onClick={() => {
              sfx("select", 2);
              setSpeed(s.id);
              onPicked?.(s.id);
            }}
            className={`flex flex-col items-center rounded-2xl px-1.5 py-2 text-center transition ${on ? "bg-gradient-to-b from-green to-green-deep text-ink shadow-[0_0_0_2px_var(--color-yellow),0_6px_14px_rgba(0,0,0,.4)]" : "bg-ink-deep/70 text-cream shadow-[0_0_0_1px_rgba(255,255,255,.12)]"}`}
          >
            <span className="text-2xl" aria-hidden>
              {s.icon}
            </span>
            <span className="heading text-sm leading-tight">{s.label}</span>
            <span className={`text-[10px] font-black ${on ? "text-ink/80" : "text-muted"}`}>
              {s.pick}s pick · {s.lay}s hand
            </span>
            {!compact && <span className={`mt-0.5 text-[10px] font-bold leading-tight ${on ? "text-ink/75" : "text-cream/70"}`}>{s.blurb}</span>}
          </button>
        );
      })}
    </div>
  );
}
