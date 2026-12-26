"use client";

import { useEffect, useState } from "react";

import { palette } from "@/lib/palette";
/** `still`: the match is paused, so the ring stays where it is. */
export function Countdown({ deadline, serverOffset, total, label = "seconds", size = 84, still = false }: { deadline?: string | null; serverOffset: number; total: number; label?: string; size?: number; still?: boolean }) {
  const [now, setNow] = useState(() => Date.now() + serverOffset);
  useEffect(() => {
    if (still) return;
    const id = setInterval(() => setNow(Date.now() + serverOffset), 200);
    return () => clearInterval(id);
  }, [serverOffset, still]);
  if (!deadline) return null;
  const remainingMs = Math.max(0, Date.parse(deadline) - now);
  const remaining = Math.ceil(remainingMs / 1000);
  const fraction = total > 0 ? Math.min(1, remainingMs / (total * 1000)) : 0;
  const r = (size - 10) / 2;
  const c = 2 * Math.PI * r;
  const urgent = remaining <= 5;
  const small = size < 64; // no room for the word under the number
  return (
    // A timer isn't read out every second (that drowns everything else out): screen readers hear it at 10 and at 5 seconds.
    <div className="relative flex items-center justify-center" style={{ width: size, height: size }} role="timer">
      <span className="sr-only" aria-live="polite">
        {remaining <= 10 && remaining > 5 ? `10 ${label} left` : remaining <= 5 && remaining > 0 ? `5 ${label} left` : ""}
      </span>
      <svg width={size} height={size} className="-rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} stroke="rgba(255,255,255,0.12)" strokeWidth="6" fill="rgba(17,22,46,0.9)" />
        <circle cx={size / 2} cy={size / 2} r={r} stroke={urgent ? palette.coral : palette.greenGlow} strokeWidth="6" fill="none" strokeDasharray={c} strokeDashoffset={c * (1 - fraction)} strokeLinecap="round" style={{ transition: "stroke-dashoffset 200ms linear" }} />
      </svg>
      <div className="absolute flex flex-col items-center leading-none" aria-hidden>
        <span className={`display ${small ? "text-lg" : "text-2xl"} ${urgent ? "text-coral" : "text-soft"}`}>{remaining}</span>
        {!small && <span className="text-[10px] uppercase tracking-widest text-muted">{label}</span>}
      </div>
    </div>
  );
}
