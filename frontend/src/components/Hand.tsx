"use client";

import { handSkins } from "@/lib/copy";

interface HandProps {
  fingers: number; // 0..5, 0 = fist
  skin?: string;
  size?: number;
  className?: string;
  dim?: boolean;
  glow?: "green" | "yellow" | "coral" | null;
  mirror?: boolean;
}

/**
 * Procedural hand: palm + cuff + 0–5 extended fingers. Zero is a clearly distinct closed fist.
 * Rounded, friendly silhouette and slightly exaggerated fingers for small-screen readability.
 */
export function Hand({ fingers, skin = "hand-classic", size = 96, className = "", dim = false, glow = null, mirror = false }: HandProps) {
  const theme = handSkins[skin] ?? handSkins["hand-classic"];
  const n = Math.max(0, Math.min(5, fingers));
  const shade = "rgba(0,0,0,0.22)";
  const extended = [n >= 1, n >= 2, n >= 3, n >= 4, n >= 5];
  // finger slots: index, middle, ring, pinky, thumb
  const slots = [
    { x: 44, h: 46, w: 13 },
    { x: 60, h: 52, w: 13 },
    { x: 76, h: 48, w: 13 },
    { x: 91, h: 38, w: 12 },
  ];
  const glowColor = glow === "green" ? "#2ed38f" : glow === "yellow" ? "#f6c744" : glow === "coral" ? "#f05d4e" : null;

  return (
    <svg
      viewBox="0 0 130 160"
      width={size}
      height={size * (160 / 130)}
      className={className}
      style={{ opacity: dim ? 0.45 : 1, filter: `${dim ? "grayscale(1) " : ""}${glowColor ? `drop-shadow(0 0 14px ${glowColor})` : "drop-shadow(0 10px 10px rgba(0,0,0,0.45))"}`, transform: mirror ? "scaleX(-1)" : undefined }}
      aria-label={n === 0 ? "Fist (zero)" : `${n} finger${n === 1 ? "" : "s"}`}
      role="img"
    >
      {/* cuff */}
      <rect x="30" y="128" width="78" height="30" rx="8" fill={theme.cuff} />
      <path d="M30 136 h78 M30 146 h78" stroke={theme.cuffAccent} strokeWidth="3" strokeDasharray="6 5" opacity="0.9" />
      {/* palm */}
      <rect x="34" y="70" width="70" height="66" rx="22" fill={theme.skin} />
      <ellipse cx="69" cy="104" rx="26" ry="20" fill={shade} opacity="0.18" />
      {/* fingers */}
      {slots.map((s, i) =>
        extended[i] ? (
          <g key={i}>
            <rect x={s.x - s.w / 2} y={82 - s.h} width={s.w} height={s.h + 14} rx={s.w / 2} fill={theme.skin} />
            <rect x={s.x - s.w / 2 + 2} y={82 - s.h + 4} width={s.w - 4} height="5" rx="2.5" fill="#fff" opacity="0.18" />
          </g>
        ) : (
          <rect key={i} x={s.x - s.w / 2} y={62} width={s.w} height={22} rx={s.w / 2} fill={theme.skin} stroke={shade} strokeWidth="1" />
        ),
      )}
      {/* thumb */}
      {extended[4] ? (
        <g transform="rotate(-40 36 95)">
          <rect x="8" y="78" width="14" height="44" rx="7" fill={theme.skin} />
        </g>
      ) : (
        <rect x="26" y="88" width="16" height="30" rx="8" fill={theme.skin} stroke={shade} strokeWidth="1" />
      )}
      {n === 0 && <path d="M46 84 h44 M46 94 h44" stroke={shade} strokeWidth="2.5" strokeLinecap="round" opacity="0.5" />}
    </svg>
  );
}
