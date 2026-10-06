"use client";

import { useSyncExternalStore } from "react";
import { usePrefs } from "./session";

interface NetworkInfo {
  saveData?: boolean;
  effectiveType?: string;
}

/**
 * Should the app start in lite mode on this device? Only on clear signals: the phone asks to save data (Data Saver / Low Data Mode),
 * the connection is 2G, or there is no WebGL for the 3D table. Everyone else gets the 3D table by default (memory, core counts and
 * "3G" ratings proved unreliable: iPhones and plenty of capable Android phones report low values, and they lost the 3D table).
 */
export function autoLite(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const nav = navigator as Navigator & { connection?: NetworkInfo };
    if (nav.connection?.saveData) return true;
    if (nav.connection?.effectiveType && ["slow-2g", "2g"].includes(nav.connection.effectiveType)) return true;
    if (window.matchMedia?.("(prefers-reduced-data: reduce)").matches) return true;
    // Probe once and release the context right away (live WebGL contexts are scarce, especially on iPhones).
    const canvas = document.createElement("canvas");
    const gl = (canvas.getContext("webgl2") || canvas.getContext("webgl")) as WebGLRenderingContext | null;
    if (!gl) return true;
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  } catch {
    return false;
  }
  return false;
}

let cachedAuto: boolean | null = null;
const autoSnapshot = () => (cachedAuto ??= autoLite());
const noSubscribe = () => () => undefined;

/** Whether lite mode would switch on by itself on this device. */
export function useAutoLite(): boolean {
  return useSyncExternalStore(noSubscribe, autoSnapshot, () => false);
}

/**
 * Lite mode (Settings → Lite mode: Auto / On / Off; 3D unless the player or a clear device signal asks otherwise): no 3D scenes (the 3D engine isn't even downloaded), no animations, no confetti,
 * no background music. For slow data, small phones and older iPhones.
 */
export function useLite(): boolean {
  const pref = usePrefs((s) => s.lite);
  const auto = useAutoLite();
  const hydrated = useSyncExternalStore(subscribePrefs, prefsHydrated, () => false);
  // Until the saved setting is read, assume lite: nothing heavy starts loading for a player who turned it on.
  if (!hydrated) return true;
  return pref ?? auto;
}

const prefsHydrated = () => usePrefs.persist?.hasHydrated() ?? true;
const subscribePrefs = (onChange: () => void) => usePrefs.persist?.onFinishHydration(onChange) ?? (() => undefined);
