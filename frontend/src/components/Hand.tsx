/* eslint-disable @next/next/no-img-element */
import { handSrc, skinOf } from "@/lib/assets";

import { palette } from "@/lib/palette";
interface HandProps {
  fingers: number;
  skin?: string;
  size?: number;
  className?: string;
  dim?: boolean;
  glow?: "green" | "yellow" | "coral" | null;
  rotate?: number;
}

const glowColor = { green: palette.greenGlow, yellow: palette.yellow, coral: palette.coral } as const;

/** Clay-render hand (0 = closed fist). Skins tint the shared renders. */
export function Hand({ fingers, skin, size = 96, className = "", dim = false, glow = null, rotate = 0 }: HandProps) {
  const s = skinOf(skin);
  const filters = [s.css !== "none" ? s.css : "", dim ? "grayscale(1) brightness(0.55)" : "", glow ? `drop-shadow(0 0 ${size / 8}px ${glowColor[glow]})` : `drop-shadow(0 ${size / 16}px ${size / 12}px rgba(0,0,0,0.5))`]
    .filter(Boolean)
    .join(" ");
  const label = fingers === 0 ? "Fist (zero)" : `${fingers} finger${fingers === 1 ? "" : "s"}`;
  return (
    <img
      src={handSrc(fingers)}
      alt={label}
      width={size}
      height={size}
      draggable={false}
      className={`select-none ${className}`}
      style={{ width: size, height: size, filter: filters, transform: rotate ? `rotate(${rotate}deg)` : undefined }}
    />
  );
}
