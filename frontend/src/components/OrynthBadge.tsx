"use client";

/* eslint-disable @next/next/no-img-element */
import { useOutsideLinks } from "@/lib/hosted";

/** "Featured on Orynth" badge (orynth.dev listing); the image is served by Orynth. */
export function OrynthBadge({ className = "" }: { className?: string }) {
  if (!useOutsideLinks()) return null;
  return (
    <a href="https://orynth.dev/projects/after-round-1" target="_blank" rel="noopener" className={`inline-block ${className}`}>
      <img src="https://orynth.dev/api/badge/after-round-1?theme=light&style=default" alt="Featured on Orynth" width={260} height={80} loading="lazy" />
    </a>
  );
}
