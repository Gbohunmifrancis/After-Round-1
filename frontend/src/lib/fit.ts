"use client";

import { useEffect, useState, type RefObject } from "react";

/**
 * The widest the match table can be while it, and everything under it, fits the screen: measures what is really above the table and
 * really below it (number pad, Oracle's Whisper, finger row, offers...) instead of guessing. Re-measures on any resize and on a light
 * 400 ms check (the table mounts late, after the match loads, and panels come and go with the phase); it only re-renders when the answer
 * changes. `aspect` is the table's height / width. Null until the table is on screen (use a fallback width until then).
 */
export function useFitWidth(table: RefObject<HTMLElement | null>, below: RefObject<HTMLElement | null>, aspect: number, bottomGap = 28): number | null {
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    const measure = () => {
      const t = table.current;
      if (!t) return;
      const top = t.getBoundingClientRect().top + window.scrollY;
      const under = below.current?.offsetHeight ?? 0;
      const viewport = window.visualViewport?.height ?? window.innerHeight;
      const next = Math.max(200, Math.floor((viewport - top - under - bottomGap) / aspect));
      setWidth((cur) => (cur === next ? cur : next));
    };
    const frame = requestAnimationFrame(measure);
    const tick = setInterval(measure, 400);
    const ro = new ResizeObserver(measure);
    ro.observe(document.body);
    window.addEventListener("resize", measure);
    window.visualViewport?.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(frame);
      clearInterval(tick);
      ro.disconnect();
      window.removeEventListener("resize", measure);
      window.visualViewport?.removeEventListener("resize", measure);
    };
  }, [table, below, aspect, bottomGap]);
  return width;
}
