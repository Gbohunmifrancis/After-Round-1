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
  /** Lagos Life's short frame: slimmer keys, and no hint or "Picked" lines (the prompt and the keys' faces say it). */
  compact?: boolean;
}

/** Columns for the pad: a short board stays big and easy to hit, a big group board packs tighter. */
export function padColumns(count: number) {
  return count <= 12 ? 6 : count <= 24 ? 7 : count <= 32 ? 8 : 10;
}

/** A big group board (5+ players: 0 to 25 and beyond) gets slimmer keys, so the table above keeps its room. */
const dense = (count: number) => count > 24;

/** One row of keys and its gap, in px (the match page leaves this much room under the table per row). */
export function padRowHeight(count: number, compact = false) {
  return dense(count) ? (compact ? 32 : 36) + 6 : (compact ? 40 : 44) + 6;
}

/**
 * The number pad: every number on the board as a big, obvious button (players didn't realise they could tap the numbers on the 3D
 * table). Numbers someone already took show their avatar and can't be picked; a line underneath says who picked what.
 */
export function NumberPad({ snapshot, selected, locked, players, me, onPick, inAuction, compact = false }: Props) {
  const targets = [...snapshot.targets].sort((a, b) => a.target - b.target);
  const byId = (id?: string | null) => players.find((p) => p.playerId === id);
  const cols = padColumns(targets.length);
  const slim = dense(targets.length);
  const keyHeight = slim ? (compact ? "h-8" : "h-9") : compact ? "h-10" : "h-11";
  const taken = targets
    .filter((t) => (t.status === "Selected" || t.status === "Reserved") && t.heldBy && t.heldBy !== me)
    .map((t) => ({ target: t.target, player: byId(t.heldBy) }))
    .filter((x) => x.player);

  return (
    <div>
      {!locked && !compact && (
        <p className="mb-1.5 flex items-center justify-center gap-1.5 text-sm font-black text-yellow">
          <span className="anim-float inline-block" aria-hidden>
            👇
          </span>
          Tap your number
        </p>
      )}
      <ul className="m-0 grid list-none gap-1.5 p-0" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }} aria-label={`Pick a number from ${snapshot.targetMin} to ${snapshot.targetMax}`}>
        {targets.map((t) => {
          const mine = selected === t.target || t.heldBy === me;
          const owner = (t.status === "Selected" || t.status === "Reserved") && t.heldBy !== me ? byId(t.heldBy) : null;
          const auction = !owner && inAuction?.has(t.target);
          const blocked = t.status === "DisabledByRule" || t.status === "TemporarilyUnavailable";
          const disabled = locked || !!owner || blocked;
          const look = mine
            ? "bg-gradient-to-b from-green-glow to-green text-ink shadow-[0_0_0_3px_var(--color-yellow),0_0_16px_rgba(246,199,68,.6)]"
            : owner
              ? "bg-[#2a2a33] text-white/60"
              : blocked
                ? "bg-[#2a2a33] text-white/30"
                : auction
                  ? "bg-[#3a2d12] text-yellow shadow-[inset_0_0_0_2px_var(--color-yellow)]"
                  : // Lighter wood with near-black digits: at least 5.3:1 over the whole key (WCAG 1.4.3).
                    "bg-gradient-to-b from-[#e2b277] to-[#b9813f] text-[#241306] shadow-[0_3px_0_#5a3412]";
          const label = owner
            ? `${t.target}, taken by ${owner.displayName}`
            : blocked
              ? `${t.target}, not possible this round`
              : auction
                ? `${t.target}, in auction`
                : `${t.target}`;
          return (
            <li key={t.target} className="relative">
              <button
                type="button"
                data-sfx="none"
                className={`relative flex ${keyHeight} w-full items-center justify-center ${slim ? "rounded-lg text-lg" : "rounded-xl text-xl"} font-[family-name:var(--font-heading)] leading-none transition ${look} ${disabled ? "cursor-not-allowed" : "active:brightness-90"}`}
                // aria-disabled, not disabled: a key that becomes unavailable (after locking) keeps keyboard focus instead of dropping it.
                aria-disabled={disabled}
                onClick={() => !disabled && onPick(t.target)}
                aria-pressed={mine}
                aria-label={`Number ${label}`}
                title={owner ? `Taken by ${owner.displayName}` : undefined}
              >
                {t.target}
                {owner && (
                  <span className="absolute -right-1 -top-1.5">
                    <Avatar id={owner.avatarId} name={owner.displayName} size={slim ? 15 : 18} bot={owner.isBot} />
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
      {taken.length > 0 && !compact && (
        <p className="mt-1.5 text-center text-xs font-black text-cream/85">
          Picked:{" "}
          {taken.map((x, i) => (
            <span key={x.target}>
              {i > 0 && " · "}
              {x.player!.displayName} <span className="text-yellow">{x.target}</span>
            </span>
          ))}
        </p>
      )}
    </div>
  );
}
