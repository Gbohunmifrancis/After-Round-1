import { palette } from "@/lib/palette";

/**
 * After Round 1's crown, for the parts of the game that belong to players in a Vatar world (lib/vatar.ts): the Crown of Lagos, today's
 * missions and the league's prizes. A hand held up, each finger a point of the crown, on a band of kente. It is ours: the names, logos
 * and looks of the worlds may not be used (docs/vatar.md).
 */
export const CROWN = {
  ink: "#121735",
  inkSoft: "#232c66",
  gold: palette.yellow,
  goldDeep: "#b9831a",
  cream: "#fdf3dc",
  green: palette.green,
  mint: palette.greenGlow,
} as const;

/** The game's navy with a gold edge (the kente goes on top: KenteBand). */
export const CROWN_PANEL = { background: `linear-gradient(180deg, ${CROWN.inkSoft}, ${CROWN.ink})`, boxShadow: `0 0 0 2px ${CROWN.gold}, 0 8px 0 rgba(0,0,0,.35)` } as const;

/** "2d 4h", "5h 12m", "9m": time left until `endsAt`. */
export function timeLeft(endsAt: string, now: number): string {
  const ms = Math.max(0, new Date(endsAt).getTime() - now);
  const m = Math.floor(ms / 60_000);
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  return d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m % 60}m` : `${m % 60}m`;
}

/** Thumb to little finger: where each starts from the left, and how far down its tip is. */
const FINGERS = [
  [11, 31],
  [27, 13],
  [43, 5],
  [59, 12],
  [75, 26],
];

/** The five fingers of the crown in a 100 × 80 box; what they stand on hides their lower ends. */
export function CrownFingers({ fill = CROWN.gold, stroke = CROWN.goldDeep }: { fill?: string; stroke?: string }) {
  return FINGERS.map(([x, top]) => <rect key={x} x={x} y={top} width="14" height={66 - top} rx="7" fill={fill} stroke={stroke} strokeWidth="3.5" />);
}

/** Kente from left to right: where each stripe starts (of 100) and its colour. */
export const KENTE: [number, string][] = [
  [0, palette.green],
  [30, palette.yellow],
  [38, palette.coral],
  [62, palette.yellow],
  [70, palette.green],
];

/** The crown mark. */
export function CrownMark({ size = 24, className = "" }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size * 0.8} viewBox="0 0 100 80" className={className} role="img" aria-label="Crown">
      <CrownFingers />
      {KENTE.map(([x, color], i) => (
        <rect key={x} x={8 + x * 0.84} y="54" width={((KENTE[i + 1]?.[0] ?? 100) - x) * 0.84} height="20" fill={color} />
      ))}
      <rect x="8" y="54" width="84" height="20" rx="4" fill="none" stroke={CROWN.goldDeep} strokeWidth="3.5" />
    </svg>
  );
}

/** The kente, as a thin strip across the top of a panel. */
export function KenteBand() {
  return <div aria-hidden className="kente-strip !h-1.5" />;
}

/** The crown with a word beside it, for small labels (tabs, badges, notes). */
export function CrownTag({ label, size = 16, className = "" }: { label: string; size?: number; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1 ${className}`}>
      <CrownMark size={size} />
      <span>{label}</span>
    </span>
  );
}
