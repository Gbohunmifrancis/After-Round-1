"use client";

import { useState } from "react";
import { API_URL, authFetch } from "@/lib/http";
import { sfx } from "@/lib/sound";
import type { MatchView } from "@/lib/types";

/** Must match backend MatchOrchestrator.LoopOfferAt / LoopBreakAt. */
const OFFER_AT = 3;
const BREAK_AT = 8;

/**
 * Going round in circles: after a few drops in a row that nobody hits, both players get (1) a suggestion: the fingers that can still
 * make their number, given what the others are allowed to show, and (2) an offer to pick fresh numbers, which happens once everybody
 * at the table agrees (computer players always do). After a longer run the table re-picks by itself. `compact` (Lagos Life's short
 * frame, where it sits in the finger sheet over the table): one slim line with the suggestion and the button, so it never covers
 * the table.
 */
export function LoopOffer({ match, me, myTarget, compact = false }: { match: MatchView; me: string; myTarget: number | null | undefined; compact?: boolean }) {
  const [busy, setBusy] = useState(false);
  const misses = match.missStreak ?? 0;
  if (match.phase !== "FingerSelection" || misses < OFFER_AT) return null;

  const votes = match.freshNumberVotes ?? [];
  const iVoted = votes.includes(me);
  const others = match.players.filter((p) => p.active && !p.escaped && p.playerId !== me);
  const otherVoted = others.filter((p) => !p.isBot && votes.includes(p.playerId));

  // The suggestion: which of my fingers can make my number, if the other hands can add up to the rest.
  const fingers = match.snapshot?.playerFingers ?? {};
  const mine = fingers[me]?.legalValues ?? [];
  const reach = new Set<number>([0]);
  for (const o of others) {
    const legal = fingers[o.playerId]?.legalValues ?? [0, 1, 2, 3, 4, 5];
    const next = new Set<number>();
    for (const sum of reach) for (const f of legal) next.add(sum + f);
    reach.clear();
    next.forEach((v) => reach.add(v));
  }
  const good = myTarget == null ? [] : mine.filter((f) => reach.has(myTarget - f));

  async function accept() {
    setBusy(true);
    try {
      await authFetch(`${API_URL}/api/v1/matches/${match.matchId}/fresh-numbers`, { method: "POST" });
      sfx("lock");
    } finally {
      setBusy(false);
    }
  }

  if (compact)
    return (
      <div role="status" className="anim-bounce-in mt-1.5 flex items-center gap-2 rounded-xl bg-[#2a0b5c]/90 py-1 pl-2.5 pr-1 shadow-[0_0_0_1px_#c79bff]">
        <span className="min-w-0 flex-1 truncate text-[11px] font-black text-soft">
          🔁 {misses} misses in a row
          {good.length > 0 && (
            <>
              {" "}
              · lay <span className="text-yellow">{good.join(" or ")}</span>
            </>
          )}
        </span>
        <button className="btn3d sm yellow !h-8 shrink-0 !px-3 !text-xs" disabled={busy || iVoted} onClick={accept}>
          {iVoted ? "Waiting…" : otherVoted.length > 0 ? "Accept new numbers" : "New numbers?"}
        </button>
      </div>
    );

  return (
    <div role="status" className="anim-bounce-in mx-auto mt-2 max-w-sm rounded-2xl bg-gradient-to-b from-[#2a0b5c] to-ink-deep p-3 shadow-[0_0_0_1.5px_#c79bff,0_8px_20px_rgba(0,0,0,.45)]">
      <p className="text-sm font-black text-soft">🔁 {misses} misses in a row: you&apos;re going round in circles.</p>
      {good.length > 0 && myTarget != null && (
        <p className="mt-1 text-xs font-bold text-cream/90">
          <span className="text-yellow">Suggestion:</span> for your {myTarget}, lay {good.join(" or ")}. Those can still make it with what {others.length === 1 ? others[0].displayName : "the others"} can show.
        </p>
      )}
      <div className="mt-2 flex items-center gap-2">
        <button className="btn3d sm yellow flex-1" disabled={busy || iVoted} onClick={accept}>
          {iVoted ? "Waiting for the others…" : otherVoted.length > 0 ? `${otherVoted[0].displayName} offered: accept new numbers` : "Offer: pick new numbers"}
        </button>
      </div>
      <p className="mt-1 text-[10px] font-bold text-muted">Everyone must agree. After {BREAK_AT} misses the table picks fresh numbers by itself.</p>
    </div>
  );
}
