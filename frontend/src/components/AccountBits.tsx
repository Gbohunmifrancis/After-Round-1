"use client";

import { useEffect, useState } from "react";
import { Icon } from "./Icon";

/** Seconds left until `until` (ms since epoch), ticking once a second; 0 when passed or null. */
export function useCountdown(until: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!until || until <= Date.now()) return;
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [until]);
  return until ? Math.max(0, Math.ceil((until - now) / 1000)) : 0;
}

/** The 6-digit code field: one big input (works with SMS/email autofill and paste), digits only. */
export function CodeInput({ value, onChange, autoFocus, invalid, id }: { value: string; onChange: (v: string) => void; autoFocus?: boolean; invalid?: boolean; id?: string }) {
  return (
    <input
      id={id}
      className={`field digits !h-16 text-center !text-[2rem] !tracking-[0.5em] !pl-[0.5em] ${invalid ? "invalid" : ""}`}
      inputMode="numeric"
      autoComplete="one-time-code"
      pattern="[0-9]*"
      maxLength={6}
      placeholder="••••••"
      autoFocus={autoFocus}
      value={value}
      aria-label="6-digit code"
      onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 6))}
    />
  );
}

export function ErrorLine({ message }: { message: string }) {
  return (
    <p role="alert" className="flex items-start gap-2 rounded-xl bg-coral/15 px-3 py-2 text-sm font-bold text-[#ff8a7d]">
      <Icon name="x" size={14} className="mt-1 shrink-0" /> <span>{message}</span>
    </p>
  );
}

export function OkLine({ message }: { message: string }) {
  return (
    <p role="status" className="flex items-start gap-2 rounded-xl bg-green/15 px-3 py-2 text-sm font-bold text-green-glow">
      <Icon name="check" size={14} className="mt-1 shrink-0" /> <span>{message}</span>
    </p>
  );
}
