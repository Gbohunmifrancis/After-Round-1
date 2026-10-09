"use client";

import { Avatar } from "./Avatar";
import type { MatchPlayerView, RuleSnapshot } from "@/lib/types";

interface Props {
  snapshot: RuleSnapshot;
  selected?: number | null;
  locked: boolean;
  players: MatchPlayerView[];
  me: string;
  onPick: (target: number) => void;
  inAuction?: Set<number>;
}

/**
 * Target selector for the board (snapshot.targetMin..targetMax, 0..5×players): a wooden wheel for small boards, a
 * wooden grid for big ones. Feasible / selected / taken / reserved / in-auction states with explanations.
 */
export function NumberWheel({ snapshot, selected, locked, players, me, onPick, inAuction }: Props) {
  const targets = [...snapshot.targets].sort((a, b) => a.target - b.target);
  const count = targets.length;
  const radius = 128;
  const center = 160;
  const grid = count > 12;
  const nameOf = (id?: string | null) => players.find((p) => p.playerId === id);

  return (
    <div className={grid ? "wood-panel mx-auto w-full max-w-[400px] p-3" : "relative mx-auto"} style={grid ? undefined : { width: 320, height: 320 }}>
      {!grid && (
        <>
          <div className="wood absolute inset-0 rounded-full" aria-hidden />
          <div className="absolute inset-[92px] rounded-full border-4 border-wood-dark/70 bg-wood-dark/40 shadow-inner" aria-hidden>
            <div className="flex h-full w-full items-center justify-center text-5xl opacity-70">🌍</div>
          </div>
        </>
      )}
      <ul className={grid ? "m-0 grid list-none grid-cols-6 gap-2 p-0 min-[400px]:grid-cols-7" : "absolute inset-0 m-0 list-none p-0"} aria-label={`Target numbers ${snapshot.targetMin} to ${snapshot.targetMax}`}>
        {targets.map((t, i) => {
          const angle = (i / count) * 2 * Math.PI - Math.PI / 2;
          const x = center + radius * Math.cos(angle);
          const y = center + radius * Math.sin(angle);
          const isMine = selected === t.target;
          const takenBy = t.status === "Selected" || t.status === "Reserved" ? nameOf(t.heldBy) : null;
          const takenByMe = t.heldBy === me;
          const auction = inAuction?.has(t.target) && t.status !== "Selected" && t.status !== "Reserved";
          const disabled = locked || (t.status !== "Reachable" && !takenByMe);
          const base = grid
            ? "relative flex aspect-square w-full flex-col items-center justify-center rounded-full border-[3px] text-lg font-black transition"
            : "absolute flex h-16 w-16 -translate-x-1/2 -translate-y-1/2 flex-col items-center justify-center rounded-full border-4 text-2xl font-black transition";
          let look = "border-wood-light bg-gradient-to-b from-[#c48a4d] to-[#8a5529] text-wood-dark shadow-lg";
          if (t.status === "DisabledByRule") look = "border-black/40 bg-[#2a2a33] text-white/40";
          else if (takenBy && !takenByMe) look = "border-black/40 bg-[#2a2a33] text-white/70";
          else if (auction) look = "border-yellow bg-[#3a2d12] text-yellow";
          if (isMine || takenByMe) look = "border-yellow bg-gradient-to-b from-green-glow to-green text-ink shadow-glow-yellow scale-110";
          const reason = t.status === "Selected" ? `Taken by ${takenBy?.displayName ?? "another player"}` : t.status === "Reserved" ? `Reserved by ${takenBy?.displayName ?? "another player"}` : auction ? "In auction right now" : t.reason ?? undefined;
          return (
            <li key={t.target} className={grid ? "relative" : "absolute"} style={grid ? undefined : { left: x, top: y }}>
              <button
                type="button"
                className={`${base} ${look} ${disabled ? "cursor-not-allowed" : "active:brightness-90"}`}
                disabled={disabled}
                onClick={() => onPick(t.target)}
                aria-pressed={isMine}
                aria-label={`Target ${t.target}${reason ? `, ${reason}` : ""}`}
                title={reason}
              >
                {t.status === "DisabledByRule" ? <span className="text-xs" aria-hidden>🔒</span> : null}
                <span className="leading-none">{t.target}</span>
                {takenBy && !takenByMe ? (
                  <span className="absolute -bottom-2 -right-1">
                    <Avatar id={takenBy.avatarId} name={takenBy.displayName} size={22} bot={takenBy.isBot} />
                  </span>
                ) : null}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
