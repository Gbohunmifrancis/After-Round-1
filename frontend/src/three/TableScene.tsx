"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { armoryKey, skinOf } from "@/lib/assets";
import type { TargetAvailability } from "@/lib/types";
import { canUseWebGL, type TokenState } from "./textures";
import { TableWorld, type RevealStage, type TablePhase } from "./TableWorld";

export interface TableSeat {
  playerId: string;
  name: string;
  avatarId: string;
  isBot: boolean;
  isMe: boolean;
  skin: string;
  locked: boolean;
  color: string;
  score: number;
  target?: number | null;
}

export interface TableReveal {
  key: string;
  fingers: Record<string, number>;
  winners: string[];
  rawTotal: number;
  transformedTotal: number;
}

interface Props {
  phase: TablePhase;
  targets: TargetAvailability[] | null;
  /** The board's numbers when no snapshot is out (between rounds): targetMin..targetMax. */
  range?: { min: number; max: number } | null;
  me: string;
  selected: number | null;
  interactive: boolean;
  inAuction: Set<number>;
  seats: TableSeat[];
  reveal: TableReveal | null;
  reducedMotion: boolean;
  onPick: (target: number) => void;
  onStage?: (stage: RevealStage, info: { running: number; index: number; playerId?: string }) => void;
  /** Rendered instead of the 3D table when WebGL is unavailable. */
  fallback: ReactNode;
  /** One beat of the chant in ms: the reveal's slam lands on it. */
  beatMs?: number;
  /** The equipped room (catalog id): the 3D table becomes that room's own table, as painted in its plate. */
  room?: string | null;
  /** The room's brand theme: lights, accent and the words round the rim. */
  theme?: string | null;
  /** Admin table art set on the room (catalog assets "table" and "band"). */
  roomArt?: { table?: string; band?: string };
  /** A small frame (Lagos Life): the whole board and the fists on its rim in view, with only a light fade at the sides. */
  close?: boolean;
}

const FADE_MASK = "linear-gradient(to bottom, transparent 0, #000 10%, #000 86%, transparent 100%), linear-gradient(to right, transparent 0, #000 6%, #000 94%, transparent 100%)";
const TABLE_FADE = {
  maskImage: FADE_MASK,
  WebkitMaskImage: FADE_MASK,
  maskComposite: "intersect",
  WebkitMaskComposite: "source-in",
} as const;
// Close view: the hands rest near the sides, so the fade there is a thin feather instead of 6 %.
const CLOSE_MASK = "linear-gradient(to bottom, transparent 0, #000 6%, #000 92%, transparent 100%), linear-gradient(to right, transparent 0, #000 1.5%, #000 98.5%, transparent 100%)";
const CLOSE_FADE = { ...TABLE_FADE, maskImage: CLOSE_MASK, WebkitMaskImage: CLOSE_MASK } as const;

export function TableScene(props: Props) {
  const { phase, targets, range, me, selected, interactive, inAuction, seats, reveal, reducedMotion, fallback } = props;
  const container = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const world = useRef<TableWorld | null>(null);
  const [webgl] = useState(() => (typeof window === "undefined" ? true : canUseWebGL()));
  const [failed, setFailed] = useState(false);
  const cbRef = useRef({ onPick: props.onPick, onStage: props.onStage });
  useEffect(() => {
    cbRef.current = { onPick: props.onPick, onStage: props.onStage };
  });

  const rangeMin = range?.min ?? 1;
  const rangeMax = range?.max ?? 10;
  const tokenStates = useMemo(() => {
    const list: { target: number; state: TokenState }[] = [];
    const numbers = targets?.length ? targets.map((t) => t.target).sort((a, b) => a - b) : Array.from({ length: Math.max(0, rangeMax - rangeMin + 1) }, (_, i) => rangeMin + i);
    for (const n of numbers) {
      const t = targets?.find((x) => x.target === n);
      let state: TokenState = "free";
      if (!t || t.status === "DisabledByRule") state = "disabled";
      else if (selected === n || ((t.status === "Selected" || t.status === "Reserved") && t.heldBy === me)) state = "selected";
      else if (t.status === "Selected" || t.status === "Reserved") state = "taken";
      else if (t.status === "TemporarilyUnavailable" || inAuction.has(n)) state = "auction";
      list.push({ target: n, state });
    }
    return list;
  }, [targets, selected, me, inAuction, rangeMin, rangeMax]);

  useEffect(() => {
    if (!webgl || !container.current || !canvas.current) return;
    let w: TableWorld;
    try {
      w = new TableWorld(container.current, canvas.current, {
        onPick: (t) => cbRef.current.onPick(t),
        onStage: (s, info) => cbRef.current.onStage?.(s, info),
      });
    } catch {
      queueMicrotask(() => setFailed(true));
      return;
    }
    world.current = w;
    w.init().catch(() => setFailed(true));
    return () => {
      world.current = null;
      w.dispose();
    };
  }, [webgl]);

  useEffect(() => {
    world.current?.setState({
      phase,
      tokens: tokenStates,
      selected: phase === "targets" || phase === "fingers" ? selected : null,
      interactive,
      seats: seats.map((s) => ({ playerId: s.playerId, skinTint: skinOf(s.skin).tint, armory: armoryKey(s.skin), isMe: s.isMe, locked: s.locked, color: s.color })),
      reveal: reveal ? { key: reveal.key, fingers: reveal.fingers, winners: reveal.winners, rawTotal: reveal.rawTotal } : null,
      reducedMotion,
      beatMs: props.beatMs,
      room: props.room ?? undefined,
      theme: props.theme ?? undefined,
      roomArt: props.roomArt,
      close: props.close,
    });
  }, [phase, tokenStates, selected, interactive, seats, reveal, reducedMotion, props.beatMs, props.room, props.theme, props.roomArt, props.close]);

  if (!webgl || failed) return <>{fallback}</>;

  // The whole table is framed in Lagos Life and at group tables (TableWorld): only a thin feather at the edges. Nothing is drawn over
  // the board (no name tags, avatars or totals): the hands and the numbers are the whole picture.
  const whole = !!props.close || seats.length >= 3;

  return (
    <div ref={container} className="relative mx-auto aspect-[1/0.92] w-full max-w-[760px] touch-manipulation select-none">
      {/* Feathered edges: seats and legs reaching past the box fade into the room plate instead of being cut off. */}
      <canvas ref={canvas} className="absolute inset-0 h-full w-full" style={whole ? CLOSE_FADE : TABLE_FADE} aria-hidden />
      {/* Screen-reader / keyboard access to the 3D tokens */}
      {phase === "targets" && interactive && (
        <ul className="sr-only" aria-label="Target numbers">
          {tokenStates.map((t) => (
            <li key={t.target}>
              <button disabled={t.state === "disabled" || t.state === "taken"} onClick={() => props.onPick(t.target)} aria-pressed={selected === t.target}>
                Target {t.target} {t.state === "disabled" ? "(not possible)" : t.state === "taken" ? "(taken)" : ""}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
