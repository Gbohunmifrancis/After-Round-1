"use client";

import { useEffect } from "react";
import { inVatar, startVatar } from "@/lib/vatar";

/**
 * In Lagos Life mode (lib/vatar.ts), signs in through Lagos Life on every page load in the frame, including reloads on pages other
 * than /lagos. The /lagos entry page starts it itself.
 */
export function VatarBridge() {
  useEffect(() => {
    if (inVatar() && !window.location.pathname.startsWith("/lagos")) startVatar().catch(() => undefined);
  }, []);
  return null;
}
