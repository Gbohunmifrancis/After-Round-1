"use client";

import { Hand } from "./Hand";
import type { FingerFeasibility } from "@/lib/types";

interface Props {
  feasibility: FingerFeasibility;
  selected?: number | null;
  locked: boolean;
  skin: string;
  onPick: (value: number) => void;
  /** Story / Oracle: a small note under each finger (e.g. your hit chance from the Whisper). */
  notes?: Record<number, { text: string; tone: "good" | "bad" | "neutral" | "best" }>;
  /** One row of six small tiles (the match screen, so the table and the hands fit on a phone without scrolling). */
  compact?: boolean;
}

const noteTone = { good: "bg-green/85 text-ink", best: "bg-green-glow text-ink shadow-[0_0_10px_rgba(46,211,143,.8)]", bad: "bg-coral text-ink", neutral: "bg-black/60 text-cream/70" };

/** "Lay your fingers": six carved wood tiles, fist for zero, last round's value greyed out. */
export function FingerPicker({ feasibility, selected, locked, skin, onPick, notes, compact = false }: Props) {
  const legal = new Set(feasibility.legalValues);
  const prev = feasibility.previousValue ?? null;
  return (
    <div>
      {!compact && prev !== null && !feasibility.noRepeatException && (
        <div className="wood-tile mx-auto mb-3 flex w-fit items-center gap-3 px-4 py-1.5 opacity-80">
          <Hand fingers={prev} skin={skin} size={40} dim />
          <div className="leading-tight">
            <div className="heading text-2xl text-cream/60">{prev}</div>
            <div className="text-[11px] font-bold text-cream/60">Used last round</div>
          </div>
        </div>
      )}
      <div className={compact ? "grid grid-cols-6 gap-1.5" : "grid grid-cols-3 gap-3"} role="radiogroup" aria-label="Finger value">
        {[0, 1, 2, 3, 4, 5].map((v) => {
          const allowed = legal.has(v);
          const isSel = selected === v;
          const disabled = locked || !allowed;
          return (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={isSel}
              disabled={disabled}
              data-sfx="none"
              onClick={() => onPick(v)}
              className={`relative flex flex-col items-center rounded-2xl transition ${compact ? "pb-0.5 pt-1" : "pb-1 pt-2"} ${isSel ? "-translate-y-1 bg-gradient-to-b from-[#1fa874] to-[#0b5b3f] shadow-[0_0_0_3px_var(--color-yellow),0_0_24px_rgba(246,199,68,.65),0_8px_0_#053d2b]" : "wood-tile"} ${disabled && !isSel ? "opacity-45 grayscale" : "active:brightness-90"}`}
              aria-label={`${v === 0 ? "Fist, zero" : `${v} finger${v === 1 ? "" : "s"}`}${!allowed ? ", used last round" : ""}`}
            >
              <Hand fingers={v} skin={skin} size={compact ? 44 : 78} dim={!allowed} glow={isSel ? "yellow" : null} className={isSel ? "anim-float" : ""} />
              <span className={`title-3d digits leading-none ${compact ? "-mt-1 text-xl" : "-mt-2 text-[2rem]"} ${isSel ? "gold" : ""}`}>{v}</span>
              {!allowed && <span className={`absolute rounded bg-black/50 px-1 font-black uppercase ${compact ? "right-0.5 top-0.5 text-[10px]" : "right-2 top-2 text-[10px]"}`}>Last</span>}
              {allowed && notes?.[v] && <span className={`absolute left-1.5 top-1.5 rounded-full px-1.5 text-[10px] font-black leading-4 ${noteTone[notes[v].tone]}`}>{notes[v].text}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}
