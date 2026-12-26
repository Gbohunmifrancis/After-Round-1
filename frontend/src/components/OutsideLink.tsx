"use client";

import { useOutsideLinks } from "@/lib/hosted";

/** A link to another site, in a new tab; just its words where the game is shown inside a site that opens none (lib/hosted.ts). */
export function OutsideLink({ href, children }: { href: string; children: React.ReactNode }) {
  if (!useOutsideLinks()) return children;
  return (
    <a href={href} className="font-bold text-green-glow underline" target="_blank" rel="noreferrer">
      {children}
    </a>
  );
}
