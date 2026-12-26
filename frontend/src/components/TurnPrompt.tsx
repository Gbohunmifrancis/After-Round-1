"use client";

import { useEffect, useRef, useState } from "react";
import { Avatar } from "./Avatar";
import type { MatchView } from "@/lib/types";

/** Seconds left until an ISO deadline (server time), ticking every 250 ms; `still`: the match is paused. */
function useSecondsLeft(deadline: string | null | undefined, serverOffset: number, still: boolean) {
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    if (!deadline || still) return;
    const tick = () => setLeft(Math.max(0, Math.ceil((Date.parse(deadline) - (Date.now() + serverOffset)) / 1000)));
    tick();
    const id = setInterval(tick, 250);
    return () => clearInterval(id);
  }, [deadline, serverOffset, still]);
  return deadline ? left : null;
}

/**
 * What the table is waiting for, spelled out large. Your turn: a big pulsing "PICK YOUR NUMBER" / "LAY YOUR FINGERS" (with a buzz on
 * phones). Done: "Waiting for Tunde…" with their faces. Out of time: a red warning that you forfeit if you don't move. The lobby: who
 * hasn't opened the table yet. Nobody is ever played for, so the table never moves on without you.
 */
/**
 * `compact` (Lagos Life's short frame, where the prompt sits over the top edge of the table): every prompt is one slim pill, the
 * late warning included, so none of them covers the board.
 */
export function TurnPrompt({ match, me, myTurn, watching, serverOffset, still = false, compact = false }: { match: MatchView; me: string; myTurn: boolean; watching: boolean; serverOffset: number; still?: boolean; compact?: boolean }) {
  const phase = match.phase;
  const waiting = (match.waitingFor ?? []).filter((id) => id !== me);
  const iAmLate = !!match.overtime && (match.waitingFor ?? []).includes(me);
  const left = useSecondsLeft(match.phaseDeadline, serverOffset, still);
  const buzzed = useRef<string | null>(null);
  const key = `${match.roundIndex}:${phase}`;

  useEffect(() => {
    if (!myTurn || watching || buzzed.current === key) return;
    buzzed.current = key;
    try {
      navigator.vibrate?.([60, 40, 60]);
    } catch {
      /* no vibration */
    }
  }, [myTurn, watching, key]);

  const people = (ids: string[]) => ids.map((id) => match.players.find((p) => p.playerId === id)).filter((p) => !!p);
  const names = (ids: string[]) => {
    const list = people(ids).map((p) => p!.displayName);
    return list.length <= 2 ? list.join(" and ") : `${list.slice(0, 2).join(", ")} and ${list.length - 2} more`;
  };

  if (phase === "Lobby") {
    if (waiting.length === 0) return null;
    return (
      <div role="status" className="wood-tile anim-bounce-in mx-auto mt-2 flex max-w-sm items-center gap-2 px-3 py-2">
        <div className="flex -space-x-2">
          {people(waiting).map((p) => (
            <Avatar key={p!.playerId} id={p!.avatarId} name={p!.displayName} size={30} bot={p!.isBot} />
          ))}
        </div>
        <p className="text-sm font-black text-cream">
          Waiting for {names(waiting)} to join the table…
          <span className="block text-[11px] font-bold text-cream/70">The game starts when everybody is in.</span>
        </p>
      </div>
    );
  }

  if (phase !== "TargetSelection" && phase !== "FingerSelection") return null;
  if (watching) return null;

  if (iAmLate && compact) {
    return (
      <div className="anim-shake mx-auto mt-1 flex w-fit max-w-[94%] items-center gap-2 whitespace-nowrap rounded-full bg-gradient-to-b from-coral to-[#a3291d] px-3.5 py-1 shadow-[0_0_0_2px_#ffe27a,0_6px_14px_rgba(0,0,0,.45)]">
        {/* Announced once (the seconds below change every moment and would be read out again and again). */}
        <span className="sr-only" role="alert">
          {phase === "TargetSelection" ? "Pick your number now, or you forfeit this match." : "Lay your hand now, or you forfeit this match."}
        </span>
        <span className="title-3d text-[1.05rem] leading-none text-cream" aria-hidden>
          {phase === "TargetSelection" ? "Pick now!" : "Lay your hand now!"}
        </span>
        <span className="rounded-full bg-ink/40 px-2 py-0.5 text-xs font-black text-cream" aria-hidden>
          {left ?? "…"}s
        </span>
      </div>
    );
  }

  if (iAmLate) {
    return (
      <div className="anim-shake mx-auto mt-2 max-w-sm rounded-2xl bg-gradient-to-b from-coral to-[#a3291d] px-4 py-2.5 text-center text-ink shadow-[0_0_0_3px_#ffe27a,0_10px_24px_rgba(0,0,0,.5)]">
        {/* Announced once; the visible countdown below isn't re-read every second. */}
        <span className="sr-only" role="alert">
          {phase === "TargetSelection" ? "Pick your number now." : "Lay your hand now."} Everybody is waiting for you, or you forfeit this match.
        </span>
        <div className="title-3d text-2xl leading-none text-cream" aria-hidden>
          {phase === "TargetSelection" ? "PICK YOUR NUMBER NOW!" : "LAY YOUR HAND NOW!"}
        </div>
        <div className="mt-1 text-sm font-black text-cream/95" aria-hidden>
          Everybody is waiting for you. Move in {left ?? "…"}s or you forfeit this match.
        </div>
      </div>
    );
  }

  if (myTurn) {
    return (
      // One line, so the table keeps its size (the number pad and finger picker below say what to tap).
      <div role="status" className="mx-auto mt-1 flex max-w-sm justify-center text-center">
        <div
          className={`anim-pulse-big bg-gradient-to-b from-[#ffe27a] to-yellow-deep shadow-[0_5px_0_#7a5208,0_10px_22px_rgba(0,0,0,.45)] ${compact ? "rounded-full px-4 py-1" : "rounded-2xl px-5 py-1.5"}`}
          title={phase === "TargetSelection" ? "Tap the total you think all hands will make." : `Tap how many fingers you'll show for your ${match.selectedTargets[me] ?? ""}.`}
        >
          <div className={`title-3d leading-none text-ink ${compact ? "text-[1.05rem]" : "text-[1.45rem]"}`}>{phase === "TargetSelection" ? "👇 PICK YOUR NUMBER" : "✋ LAY YOUR FINGERS"}</div>
        </div>
      </div>
    );
  }

  if (waiting.length === 0) return null;
  return (
    <div role="status" className="mx-auto mt-2 flex max-w-sm items-center justify-center gap-2 rounded-2xl bg-ink-deep/80 px-3 py-2 shadow-[0_0_0_1.5px_rgba(46,211,143,.6)]">
      <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-green-glow" aria-hidden />
      <div className="flex -space-x-2">
        {people(waiting).slice(0, 4).map((p) => (
          <Avatar key={p!.playerId} id={p!.avatarId} name={p!.displayName} size={26} bot={p!.isBot} />
        ))}
      </div>
      <p className="text-sm font-black text-cream">
        Locked in ✓ Waiting for {names(waiting)} to {phase === "TargetSelection" ? "pick a number" : "lay a hand"}…
      </p>
    </div>
  );
}
