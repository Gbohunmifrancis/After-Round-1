"use client";

import { useEffect, useState } from "react";

/** A Vatar world has paused the game (lib/vatar.ts): loops that draw frame by frame leave the picture as it is. */
export const standsStill = () => document.documentElement.dataset.paused !== undefined;

/**
 * True once the page has loaded and the browser has gone idle (or after `maxWaitMs`). Gates heavy extras such as the 3D lobby
 * backdrop so their download and first frame don't compete with the form or buttons becoming tappable.
 */
export function useAfterIdle(maxWaitMs = 2500): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let cancelled = false;
    let idleId: number | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const go = () => !cancelled && setReady(true);
    const schedule = () => {
      if ("requestIdleCallback" in window) idleId = window.requestIdleCallback(go, { timeout: maxWaitMs });
      else timer = setTimeout(go, 600);
    };
    if (document.readyState === "complete") schedule();
    else window.addEventListener("load", schedule, { once: true });
    return () => {
      cancelled = true;
      window.removeEventListener("load", schedule);
      if (idleId !== undefined) window.cancelIdleCallback(idleId);
      if (timer) clearTimeout(timer);
    };
  }, [maxWaitMs]);
  return ready;
}
