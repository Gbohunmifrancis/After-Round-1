"use client";

import { useEffect } from "react";
import { VATAR_ENTRY } from "@/lib/host";
import { inVatar, startVatar } from "@/lib/vatar";

/**
 * Inside a Vatar world (lib/vatar.ts), signs in there on every page load in the frame: the site root or any other page the dashboard's
 * game address points at, and reloads. The game's address for them (app/lagos/page.tsx) starts it itself.
 */
export function VatarBridge() {
  useEffect(() => {
    if (inVatar() && !window.location.pathname.startsWith(VATAR_ENTRY)) startVatar().catch(() => undefined);
  }, []);
  return null;
}
