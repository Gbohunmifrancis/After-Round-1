"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Avatar } from "./Avatar";
import { copy } from "@/lib/copy";
import type { MatchView } from "@/lib/types";

interface Props {
  match: MatchView;
  me: string;
  onRematch: () => Promise<string | null>;
}

export function ResultScreen({ match, me, onRematch }: Props) {
  const result = match.result!;
  const won = result.winners.includes(me);
  const drawn = result.outcome === "Drawn";
  const rewards = result.rewards[me];
  const self = match.players.find((p) => p.playerId === me);
  const others = match.players.filter((p) => p.playerId !== me);
  const router = useRouter();
  const [waiting, setWaiting] = useState(false);
  const [shared, setShared] = useState(false);
  const title = won ? copy.youWin : drawn ? copy.draw : copy.youLose;
  const subtitle = result.abandonedBy ? (result.abandonedBy === me ? "You left the match." : "Your opponent left the match.") : won ? "Another round, another victory!" : drawn ? "Nobody hit the total this time." : copy.betterLuck;

  async function share() {
    const text = `${won ? "I don win" : "I played"} After Round 1 — ${self?.score ?? 0}–${others.map((o) => o.score).join("/")}. Same hands. Bigger vibes.`;
    try {
      if (navigator.share) await navigator.share({ title: "After Round 1", text, url: window.location.origin });
      else await navigator.clipboard.writeText(`${text} ${window.location.origin}`);
      setShared(true);
    } catch {
      /* user cancelled */
    }
  }

  async function rematch() {
    setWaiting(true);
    const id = await onRematch();
    if (id) router.push(`/match/${id}`);
  }

  const rematchId = match.rematchMatchId;

  return (
    <div className="anim-pop">
      <div className={`card mb-4 p-5 text-center ${won ? "!border-yellow shadow-glow-yellow" : ""}`}>
        <div className="mb-1 text-5xl" aria-hidden>
          {won ? "👑" : drawn ? "🤝" : "😮‍💨"}
        </div>
        <h1 className={`display text-4xl ${won ? "text-yellow" : "text-soft"}`}>{title}</h1>
        <p className="text-sm text-muted">{subtitle}</p>
        <div className="mt-4 flex items-center justify-center gap-4">
          <ScoreCard name="You" avatar={self} score={self?.score ?? 0} highlight={won} />
          <span className="display text-xl text-muted">vs</span>
          {others.map((o) => (
            <ScoreCard key={o.playerId} name={o.displayName} avatar={o} score={o.score} highlight={result.winners.includes(o.playerId)} />
          ))}
        </div>
      </div>

      {rewards && (
        <div className="card mb-4 p-4">
          <div className="mb-2 flex items-center justify-between text-sm">
            <span className="text-muted">Rounds won</span>
            <span aria-label={`${self?.score ?? 0} rounds won`}>{"👑".repeat(Math.min(10, self?.score ?? 0)) || "—"}</span>
          </div>
          <div className="mb-3 flex items-center justify-between text-sm">
            <span className="text-muted">Current streak</span>
            <span>
              🔥 <b>{rewards.winStreak}</b> win{rewards.winStreak === 1 ? "" : "s"}
            </span>
          </div>
          <ul className="divide-y divide-white/10 text-sm">
            {rewards.lines.map((l, i) => (
              <li key={i} className="flex items-center justify-between py-2">
                <span>
                  {l.currency === "RoundPoints" ? "⭐" : "🪙"} {l.label}
                </span>
                <b className="text-yellow">
                  +{l.amount} {l.currency === "RoundPoints" ? "RP" : "coins"}
                </b>
              </li>
            ))}
            {rewards.auctionSpent > 0 && (
              <li className="flex items-center justify-between py-2">
                <span>🎯 Reservation charged</span>
                <b className="text-coral">−{rewards.auctionSpent} coins</b>
              </li>
            )}
            {rewards.auctionRefunded > 0 && (
              <li className="flex items-center justify-between py-2">
                <span>↩️ Reservation refund</span>
                <b className="text-green-glow">+{rewards.auctionRefunded} coins</b>
              </li>
            )}
          </ul>
          <div className="mt-2 flex justify-between rounded-xl bg-ink-soft px-3 py-2 text-sm">
            <span>
              ⭐ <b>{rewards.roundPoints}</b> Round Points
            </span>
            <span>
              🪙 <b>{rewards.gameCoins}</b> Game Coins
            </span>
          </div>
          <p className="mt-2 text-[11px] text-muted">Round Points rank you on the leaderboard and are never sold. Game Coins buy cosmetics and optional reservations.</p>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3">
        {rematchId ? (
          <Link href={`/match/${rematchId}`} className="btn btn-yellow flex-col !items-start !py-3">
            <span>🔁 Rematch ready</span>
            <span className="text-xs font-semibold opacity-80">Tap to jump in</span>
          </Link>
        ) : (
          <button className="btn btn-yellow flex-col !items-start !py-3" onClick={rematch} disabled={waiting}>
            <span>🔁 Rematch</span>
            <span className="text-xs font-semibold opacity-80">{waiting ? "Waiting for opponent…" : "Play again now"}</span>
          </button>
        )}
        <Link href="/challenge" className="btn btn-primary flex-col !items-start !py-3">
          <span>👥 Challenge someone</span>
          <span className="text-xs font-semibold opacity-80">New opponent, new fun</span>
        </Link>
        <button className="btn btn-coral flex-col !items-start !py-3" onClick={share}>
          <span>📤 {shared ? "Shared!" : "Share result"}</span>
          <span className="text-xs font-semibold opacity-80">Tell your people</span>
        </button>
        <Link href="/" className="btn btn-ghost flex-col !items-start !py-3">
          <span>🏠 Return home</span>
          <span className="text-xs font-semibold opacity-80">Back to main menu</span>
        </Link>
      </div>
      {match.rematchRequestedBy.length > 0 && !rematchId && (
        <p className="mt-3 text-center text-xs text-muted">Rematch requested by {match.rematchRequestedBy.map((id) => (id === me ? "you" : match.players.find((p) => p.playerId === id)?.displayName)).join(", ")}.</p>
      )}
    </div>
  );
}

function ScoreCard({ name, avatar, score, highlight }: { name: string; avatar?: { avatarId: string; displayName: string; isBot: boolean }; score: number; highlight: boolean }) {
  return (
    <div className={`flex flex-col items-center rounded-2xl px-4 py-3 ${highlight ? "bg-green/30" : "bg-ink-soft"}`}>
      <Avatar id={avatar?.avatarId ?? "avatar-1"} name={avatar?.displayName ?? name} size={40} bot={avatar?.isBot} />
      <span className="mt-1 max-w-20 truncate text-xs font-bold">{name}</span>
      <span className="display text-3xl text-yellow">{score}</span>
    </div>
  );
}
