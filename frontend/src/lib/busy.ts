"use client";

import { useCallback, useRef, useState } from "react";

/**
 * One action at a time: `run(fn)` ignores calls while the previous one is still in flight (a double tap, a tap during a slow
 * request), and `busy` is true meanwhile so the button can show it. The lock is a ref, so two taps in the same frame can't both
 * get through before React re-renders.
 */
export function useBusy(): [boolean, <T>(fn: () => Promise<T>) => Promise<T | undefined>] {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    if (lock.current) return undefined;
    lock.current = true;
    setBusy(true);
    try {
      return await fn();
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }, []);
  return [busy, run];
}
