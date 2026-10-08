/** Slap-duel needle speed of a hand: cheaper hands sweep faster (server: Rules.HandNeedle). */
const SPEED_STYLE: Record<string, string> = {
  Insane: "bg-coral/20 text-coral",
  "Slow-mo": "bg-[#c084fc]/20 text-[#d8b4fe]",
  Fast: "bg-[#ff9a3c]/20 text-[#ffb15e]",
  Quick: "bg-yellow/20 text-yellow",
  Steady: "bg-green/25 text-green-glow",
  Calm: "bg-sky/20 text-sky",
};

export function NeedleSpeed({ speed, ms, className = "" }: { speed?: string | null; ms?: number | null; className?: string }) {
  if (!speed) return null;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-black uppercase tracking-wide ${SPEED_STYLE[speed] ?? SPEED_STYLE.Quick} ${className}`}
      title={ms ? `The duel needle sweeps the gauge in ${(ms / 1000).toFixed(2)} s with this hand. Pricier hands sweep slower and are easier to time.` : undefined}
    >
      <svg viewBox="0 0 24 24" width={10} height={10} aria-hidden fill="currentColor">
        <path d="M12 4a9 9 0 1 0 9 9 9 9 0 0 0-9-9Zm0 16a7 7 0 1 1 7-7 7 7 0 0 1-7 7Zm1-11h-2v5l4.2 2.5 1-1.7-3.2-1.9ZM9 1h6v2H9Z" />
      </svg>
      {speed} needle
    </span>
  );
}
