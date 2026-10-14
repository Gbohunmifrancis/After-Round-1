"use client";

import { useEffect } from "react";

const GONE = "ar1:challenge-gone";

/**
 * Says challenges are off this screen (declined in the invite popup or on the home list, cancelled or replaced by the challenger),
 * so every list showing them drops them: one decline clears the card everywhere instead of leaving copies to pile up.
 */
export function challengesGone(ids: string[]) {
  if (ids.length) window.dispatchEvent(new CustomEvent<string[]>(GONE, { detail: ids }));
}

export function useChallengesGone(onGone: (ids: string[]) => void) {
  useEffect(() => {
    const on = (e: Event) => onGone((e as CustomEvent<string[]>).detail);
    window.addEventListener(GONE, on);
    return () => window.removeEventListener(GONE, on);
  }, [onGone]);
}
