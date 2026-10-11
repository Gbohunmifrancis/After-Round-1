"use client";

import { useEffect } from "react";
import { inVatar, startVatar } from "@/lib/vatar";

/**
 * In Lagos Life mode (lib/vatar.ts), signs in through Lagos Life on every page load in the frame: the site root or any other page the
 * Vatar dashboard's game address points at, and reloads. The /lagos entry page starts it itself.
 */
export function VatarBridge() {
  useEffect(() => {
    if (inVatar() && !window.location.pathname.startsWith("/lagos")) startVatar().catch(() => undefined);
  }, []);
  return null;
}
