import type { CSSProperties } from "react";
import { fmtInt } from "@/lib/format";

/** The coin scale: one of six sizes instead of a new one per screen. */
const SIZES = { xs: "0.9rem", sm: "1.1rem", md: "1.35rem", lg: "1.6rem", xl: "2rem", hero: "2.6rem" } as const;
export type CoinSize = keyof typeof SIZES;

/** The spinning Game Coin (the .coin art in globals.css), decorative: say "coins" in the text next to it. */
export function Coin({ size = "sm", className = "", style }: { size?: CoinSize; className?: string; style?: CSSProperties }) {
  return <i className={`coin ${className}`.trim()} style={{ ["--s" as string]: SIZES[size], ...style }} aria-hidden />;
}

/** A coin and an amount, written the same way everywhere (9,999 with en-NG grouping). */
export function CoinAmount({ value, size = "sm", className = "" }: { value: number | null | undefined; size?: CoinSize; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1.5 ${className}`}>
      <Coin size={size} className="shrink-0" />
      <span className="digits">{fmtInt(value)}</span>
      <span className="sr-only"> coins</span>
    </span>
  );
}
