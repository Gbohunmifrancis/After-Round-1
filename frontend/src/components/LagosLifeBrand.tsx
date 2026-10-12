/**
 * Lagos Life's brand, for the parts of the game that belong to Lagos Life (its sign-in, pay sheet, the Crown of Lagos): the gold crown
 * with the green gem on a green-white-green band, on Lagos Life's near-black. Shown only inside Lagos Life (lib/vatar.ts).
 */
export const LL = {
  ink: "#151311",
  inkSoft: "#221e1a",
  gold: "#f5c443",
  goldDeep: "#b9831a",
  cream: "#fdf3dc",
  green: "#109a5c",
  mint: "#2fc28a",
} as const;

/** A Lagos Life panel: its near-black, a gold edge (the band goes on top: LagosLifeBand). */
export const LL_PANEL = { background: `linear-gradient(180deg, ${LL.inkSoft}, ${LL.ink})`, boxShadow: `0 0 0 2px ${LL.gold}, 0 8px 0 rgba(0,0,0,.35)` } as const;

/** "2d 4h", "5h 12m", "9m": time left until `endsAt`. */
export function timeLeft(endsAt: string, now: number): string {
  const ms = Math.max(0, new Date(endsAt).getTime() - now);
  const m = Math.floor(ms / 60_000);
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  return d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m % 60}m` : `${m % 60}m`;
}

/** The crown mark. */
export function LagosLifeMark({ size = 24, className = "" }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size * 0.8} viewBox="0 0 100 80" className={className} role="img" aria-label="Lagos Life">
      <path d="M14 58 L18 24 L36 42 L50 16 L64 42 L82 24 L86 58 Z" fill={LL.gold} stroke={LL.goldDeep} strokeWidth="4" strokeLinejoin="round" />
      <path d="M50 30 L57 39 L50 48 L43 39 Z" fill={LL.mint} />
      <rect x="12" y="56" width="76" height="17" rx="6" fill={LL.green} />
      <rect x="40" y="56" width="20" height="17" fill="#ffffff" />
      {[
        [18, 21],
        [50, 13],
        [82, 21],
      ].map(([cx, cy]) => (
        <circle key={cx} cx={cx} cy={cy} r="7" fill={LL.cream} stroke={LL.goldDeep} strokeWidth="3" />
      ))}
    </svg>
  );
}

/** The green-white-green band, as a thin strip across the top of a Lagos Life panel. */
export function LagosLifeBand({ className = "" }: { className?: string }) {
  return <div aria-hidden className={`h-1.5 w-full ${className}`} style={{ background: `linear-gradient(90deg, ${LL.green} 0 38%, #fff 38% 62%, ${LL.green} 62% 100%)` }} />;
}

/** "Lagos Life" with the crown, for small labels (tabs, badges, notes). */
export function LagosLifeTag({ label = "Lagos Life", size = 16, className = "" }: { label?: string; size?: number; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1 ${className}`}>
      <LagosLifeMark size={size} />
      <span>{label}</span>
    </span>
  );
}
