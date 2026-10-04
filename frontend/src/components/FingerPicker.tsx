"use client";

import { Hand } from "./Hand";
import type { FingerFeasibility } from "@/lib/types";

interface Props {
  feasibility: FingerFeasibility;
  selected?: number | null;
  locked: boolean;
  skin: string;
  onPick: (value: number) => void;
}

export function FingerPicker({ feasibility, selected, locked, skin, onPick }: Props) {
  const legal = new Set(feasibility.legalValues);
  const prev = feasibility.previousValue ?? null;
  return (
    <div>
      {prev !== null && (
        <div className="card mx-auto mb-3 flex w-fit items-center gap-3 px-4 py-2 text-sm text-muted">
          <Hand fingers={prev} skin={skin} size={34} dim />
          <div>
            <div className="display text-lg text-soft">{prev}</div>
            <div className="text-xs">Used last round</div>
          </div>
        </div>
      )}
      <div className="grid grid-cols-3 gap-3" role="radiogroup" aria-label="Finger value">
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
              onClick={() => onPick(v)}
              className={`card flex flex-col items-center rounded-2xl p-2 transition ${isSel ? "!border-yellow !bg-green/30 shadow-glow-yellow" : ""} ${disabled ? "opacity-50" : "active:scale-95"}`}
              aria-label={`${v === 0 ? "Fist, zero" : `${v} fingers`}${!allowed ? ", used last round" : ""}`}
              title={!allowed ? "Used last round" : undefined}
            >
              <Hand fingers={v} skin={skin} size={64} dim={!allowed} glow={isSel ? "yellow" : null} />
              <span className="display mt-1 text-2xl text-yellow">{v}</span>
              <span className="text-[10px] uppercase tracking-wider text-muted">{v === 0 ? "Fist" : !allowed ? "Last round" : v === 5 ? "Open palm" : ""}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
