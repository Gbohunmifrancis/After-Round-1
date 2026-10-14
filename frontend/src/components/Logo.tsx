import { palette } from "@/lib/palette";
/* eslint-disable @next/next/no-img-element */

/**
 * The AR1 brand: the full lockup (AR1, AFTER ROUND 1, "Same games. Bigger vibes.") or, without the tagline, the AR1 tile beside
 * the wordmark. `text` keeps the hand-lettered CSS wordmark (the hands loading screen).
 */
export function Logo({ size = "lg", tagline = true, text = false }: { size?: "sm" | "md" | "lg"; tagline?: boolean; text?: boolean }) {
  if (!text && tagline) {
    const w = size === "lg" ? "w-[min(80vw,19rem)]" : size === "md" ? "w-[13.5rem]" : "w-36";
    return <img src="/assets/brand/ar1-lockup.webp" alt="AR1: After Round 1. Same games, bigger vibes." width={720} height={496} className={`${w} select-none drop-shadow-[0_8px_18px_rgba(0,0,0,.5)]`} draggable={false} />;
  }
  if (!text) {
    const px = size === "lg" ? 72 : size === "md" ? 52 : 34;
    return (
      <span className="inline-flex select-none items-center gap-2" aria-label="After Round 1">
        <img src="/assets/brand/ar1-tile.webp" alt="" width={px} height={px} className="shrink-0 drop-shadow-[0_4px_10px_rgba(0,0,0,.45)]" draggable={false} />
        <Logo size={size === "lg" ? "md" : "sm"} tagline={false} text />
      </span>
    );
  }
  const scale = size === "lg" ? "text-[3.6rem]" : size === "md" ? "text-[2.6rem]" : "text-[1.7rem]";
  return (
    <div className="relative inline-flex select-none flex-col items-center leading-[0.85]" aria-label="After Round 1">
      <span className={`title-3d ${scale} -rotate-2`}>AFTER</span>
      <span className={`title-3d gold ${scale} relative -mt-1 rotate-1`}>
        ROUND 1
        <svg className="absolute -bottom-3 left-[6%] h-3 w-[88%]" viewBox="0 0 200 12" preserveAspectRatio="none" aria-hidden>
          <path d="M2 8 C 40 2, 90 11, 130 5 S 190 6, 198 4" stroke={palette.coral} strokeWidth="6" fill="none" strokeLinecap="round" />
        </svg>
      </span>
      {tagline && (
        <span className="mt-5 flex items-center gap-2 text-[0.65rem] font-black uppercase tracking-[0.35em] text-cream/90">
          <span className="h-0.5 w-5 rounded bg-green-glow" />
          Nigerian games forever
          <span className="h-0.5 w-5 rounded bg-green-glow" />
        </span>
      )}
    </div>
  );
}
