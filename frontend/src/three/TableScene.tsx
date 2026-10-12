"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Avatar } from "@/components/Avatar";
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
  center?: ReactNode;
  /** Where `center` sits: the middle of the board, or its near edge (the reveal: clear of the hands, which reach the middle). */
  centerSpot?: "middle" | "near";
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
  const { phase, targets, range, me, selected, interactive, inAuction, seats, reveal, reducedMotion, center, fallback } = props;
  const container = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const world = useRef<TableWorld | null>(null);
  const [webgl] = useState(() => (typeof window === "undefined" ? true : canUseWebGL()));
  const [failed, setFailed] = useState(false);
  const [stage, setStage] = useState<{ key: string | null; stage: RevealStage | null; counted: number }>({ key: null, stage: null, counted: -1 });
  const cbRef = useRef({ onPick: props.onPick, onStage: props.onStage });
  const revealKeyRef = useRef<string | null>(null);
  useEffect(() => {
    cbRef.current = { onPick: props.onPick, onStage: props.onStage };
    revealKeyRef.current = props.reveal?.key ?? null;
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
        onStage: (s, info) => {
          setStage({ key: revealKeyRef.current, stage: s, counted: info.index });
          cbRef.current.onStage?.(s, info);
        },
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

  // Reset the per-reveal label stage when a new reveal starts.
  const revealKey = reveal?.key ?? null;
  const labelStage = stage.key === revealKey ? stage : { key: revealKey, stage: null, counted: -1 };

  if (!webgl || failed) return <>{fallback}</>;

  const takenBy = (n: number) => {
    const t = targets?.find((x) => x.target === n);
    if (!t || !t.heldBy || t.heldBy === me) return null;
    if (t.status !== "Selected" && t.status !== "Reserved") return null;
    return seats.find((s) => s.playerId === t.heldBy) ?? null;
  };
  const showFingers = labelStage.stage === "drop" || labelStage.stage === "count" || labelStage.stage === "done";
  // The whole table is framed in Lagos Life and at group tables (TableWorld): only a thin feather at the edges. Five or more players get
  // smaller tags so they don't crowd the rim.
  const whole = !!props.close || seats.length >= 3;
  const small = seats.length >= 5;

  return (
    <div ref={container} className="relative mx-auto aspect-[1/0.92] w-full max-w-[760px] touch-manipulation select-none" style={{ ["--cx" as string]: "50%", ["--cy" as string]: "50%", ["--nx" as string]: "50%", ["--ny" as string]: "85%" }}>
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
      {phase === "targets" &&
        tokenStates.map((t) => {
          const who = takenBy(t.target);
          if (!who) return null;
          return (
            <div key={t.target} ref={(el) => world.current?.registerLabel(`token:${t.target}`, el)} className="pointer-events-none absolute left-0 top-0 will-change-transform">
              <Avatar id={who.avatarId} name={who.name} size={26} bot={who.isBot} ring={who.color} />
            </div>
          );
        })}
      {seats.map((s) => {
        const fingers = reveal?.fingers[s.playerId];
        const won = labelStage.stage === "done" && reveal?.winners.includes(s.playerId);
        return (
          <div key={s.playerId} ref={(el) => world.current?.registerLabel(`seat:${s.playerId}`, el)} className="pointer-events-none absolute left-0 top-0 will-change-transform">
            <div className="flex items-center gap-1">
              <Avatar id={s.avatarId} name={s.name} size={small ? 24 : 30} bot={s.isBot} ring={won ? "#2ed38f" : s.color} />
              {/* Five or more at the table: the face alone (the scores row says who called what), so the tags never bury the hands. */}
              {!small && (
                <div className={`rounded-lg px-1.5 py-0.5 text-[10px] font-black leading-tight shadow ${won ? "bg-green text-ink" : "bg-ink-deep/85"}`}>
                  <div className="max-w-[4.5rem] truncate">{s.isMe ? "You" : s.name}</div>
                  <div className="flex items-center gap-1 text-[9px] text-muted">
                    {s.target != null && <span className="text-yellow">🎯{s.target}</span>}
                    {s.locked && phase !== "reveal" && phase !== "done" && <span className="text-green-glow">✓</span>}
                  </div>
                </div>
              )}
              {showFingers && fingers !== undefined && (
                <span className="anim-pop flex h-6 w-6 items-center justify-center rounded-full bg-yellow text-xs font-black text-ink shadow-[0_2px_0_#7a5208]">{fingers}</span>
              )}
            </div>
          </div>
        );
      })}
      {center && (
        <div
          className="pointer-events-none absolute z-10 transition-[top] duration-300"
          style={props.centerSpot === "near" ? { left: "var(--nx)", top: "var(--ny)", transform: "translate(-50%,-50%)" } : { left: "var(--cx)", top: "var(--cy)", transform: "translate(-50%,-50%)" }}
        >
          {center}
        </div>
      )}
    </div>
  );
}
