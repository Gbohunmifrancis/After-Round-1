"use client";

import { useEffect, useRef, useState } from "react";
import { CHANT_LINES, sound } from "@/lib/sound";
import type { MatchView } from "@/lib/types";

/**
 * The table's song. A new round starts with the call ("After round one, original Panadol Extra, otungbede ooh") over the woro drum
 * groove at the table's tempo, and every drop of the hands is a "gbede ooh" (the reveal's slam lands on its beat). Returns which lyric
 * line is being sung, for the strip, and whether the big "GBEDE OOH!" is showing.
 */
export function useChant(match: MatchView | null, enabled: boolean) {
  const [line, setLine] = useState<number | null>(null);
  const [gbede, setGbede] = useState<string | null>(null);
  const roundSung = useRef<string | null>(null);
  const dropSung = useRef<string | null>(null);
  const bpm = match?.bpm ?? 96;
  const beatMs = 60000 / bpm;
  // Timers outlive the phase that started them (the call runs on into the finger pick); cleared only on unmount.
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  const later = (fn: () => void, ms: number) => timers.current.push(setTimeout(fn, ms));

  useEffect(() => {
    sound.setChantTempo(bpm);
  }, [bpm]);

  // The call, once per new round (a redrop goes straight to "gbede ooh").
  const roundKey = match && match.phase === "TargetSelection" ? `${match.matchId}:${match.roundIndex}` : null;
  useEffect(() => {
    if (!enabled || !roundKey || roundSung.current === roundKey) return;
    roundSung.current = roundKey;
    sound.sing("song");
    // The strip follows the call: two beats a line for the first three lines.
    [0, 1, 2].forEach((i) => later(() => setLine(i), i * beatMs * 2));
    later(() => setLine(null), 3 * beatMs * 2 + beatMs);
  }, [enabled, roundKey, beatMs]);

  // "gbede ooh" on every drop (each reveal).
  const dropKey = match && match.phase === "Reveal" ? (match.lastResult?.resultHash ?? null) : null;
  useEffect(() => {
    if (!enabled || !dropKey || dropSung.current === dropKey) return;
    dropSung.current = dropKey;
    sound.sing("gbede");
    later(() => setGbede(dropKey), Math.max(0, beatMs * 0.75));
    later(() => setGbede((cur) => (cur === dropKey ? null : cur)), beatMs * 0.75 + 1400);
  }, [enabled, dropKey, beatMs]);

  return { line, gbede, beatMs };
}

/** The lyric strip under the table while the call is sung. */
export function ChantStrip({ line }: { line: number | null }) {
  if (line === null) return null;
  return (
    <div aria-hidden className="pointer-events-none mx-auto mt-1 flex max-w-sm flex-wrap items-center justify-center gap-x-2 gap-y-0.5 text-center">
      {CHANT_LINES.slice(0, 3).map((l, i) => (
        <span key={l} className={`marker text-sm transition-[scale,color,filter] duration-300 ${i === line ? "scale-110 text-yellow drop-shadow-[0_0_8px_rgba(246,199,68,.7)]" : i < line ? "text-cream/60" : "text-cream/30"}`}>
          {l}
          {i < 2 ? "…" : "!"}
        </span>
      ))}
    </div>
  );
}

/** The big sung "GBEDE OOH!" over the drop. `small` (Lagos Life's short frame): a smaller shout at the very top, off the board. */
export function GbedeBurst({ show, small = false }: { show: string | null; small?: boolean }) {
  if (!show) return null;
  return (
    <div key={show} aria-hidden className={`anim-gbede pointer-events-none absolute inset-x-0 z-20 text-center ${small ? "top-0" : "top-[12%]"}`}>
      <span className={`title-3d gold leading-none ${small ? "text-[1.35rem] drop-shadow-[0_3px_0_rgba(0,0,0,.45)]" : "text-[2.6rem] drop-shadow-[0_6px_0_rgba(0,0,0,.45)]"}`}>GBEDE OOH!</span>
    </div>
  );
}
