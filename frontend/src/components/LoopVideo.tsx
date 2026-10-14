"use client";

import { usePrefs } from "@/lib/session";

/**
 * A short looping clip (muted). With reduce motion on it doesn't play by itself and shows its controls instead, so nothing moves
 * on the page unless the player starts it (WCAG 2.2.2).
 */
export function LoopVideo({ src, className, label }: { src: string; className?: string; label?: string }) {
  const reduced = usePrefs((p) => p.reducedMotion);
  return <video src={src} className={className} autoPlay={!reduced} controls={reduced} muted loop playsInline preload="metadata" aria-label={label} />;
}
