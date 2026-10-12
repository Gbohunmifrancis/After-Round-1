"use client";

import { useEffect, useState, type RefObject } from "react";

/**
 * The widest the match table can be while it, and everything under it, fits the screen: measures what is really above the table and
 * really below it (number pad, Oracle's Whisper, finger row, offers...) instead of guessing. Re-measures on any resize and on a light
 * 400 ms check (the table mounts late, after the match loads, and panels come and go with the phase); it only re-renders when the answer
 * changes. `aspect` is the table's height / width. Null until the table is on screen (use a fallback width until then).
 *
 * The panels under the table differ by phase (the number pad is taller than the finger row), so the space kept under it is the tallest
 * seen so far: the table settles at one size for the match instead of shrinking for every number pick and growing back for every drop.
 * That reservation starts over only when the screen itself changes size (rotation, the keyboard, a resized window).
 */
export function useFitWidth(table: RefObject<HTMLElement | null>, below: RefObject<HTMLElement | null>, aspect: number, bottomGap = 28): number | null {
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    let tallestUnder = 0;
    let screen = "";
    const measure = () => {
      const t = table.current;
      if (!t) return;
      const viewport = window.visualViewport?.height ?? window.innerHeight;
      const size = `${window.innerWidth}x${Math.round(viewport)}`;
      if (size !== screen) {
        screen = size;
        tallestUnder = 0;
      }
      const top = t.getBoundingClientRect().top + window.scrollY;
      tallestUnder = Math.max(tallestUnder, below.current?.offsetHeight ?? 0);
      const next = Math.max(200, Math.floor((viewport - top - tallestUnder - bottomGap) / aspect));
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
