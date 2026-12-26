"use client";

import { useHosted } from "@/lib/hosted";
import { useInVatar } from "@/lib/vatar";

/** What a page says about itself: `there` where the game is shown inside another site (lib/hosted.ts), else its children. */
export function Hosted({ there, children }: { there?: React.ReactNode; children?: React.ReactNode }) {
  return useHosted() ? there : children;
}

/** Only inside a Vatar world (lib/vatar.ts). */
export function InVatar({ children }: { children: React.ReactNode }) {
  return useInVatar() ? children : null;
}
