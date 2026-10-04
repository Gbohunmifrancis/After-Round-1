"use client";

/* eslint-disable @next/next/no-img-element */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Avatar } from "./Avatar";
import { Confetti } from "./Confetti";
import { Icon } from "./Icon";
import { characters } from "@/lib/assets";
import { copy } from "@/lib/copy";
import { sfx } from "@/lib/sound";
import type { MatchView } from "@/lib/types";

interface Props {
  match: MatchView;
  me: string;
  onRematch: () => Promise<string | null>;
}

export function ResultScreen({ match, me, onRematch }: Props) {
  const result = match.result!;
  const router = useRouter();
  const won = result.winners.includes(me);
  const drawn = result.outcome === "Drawn";
  const rewards = result.rewards[me];
  const self = match.players.find((p) => p.playerId === me);
  const others = match.players.filter((p) => p.playerId !== me);
  const [waiting, setWaiting] = useState(false);
  const [shared, setShared] = useState(false);
  const [burst] = useState(() => (won ? Date.now() : null));
  const title = won ? copy.youWin : drawn ? copy.draw : copy.youLose;
  const subtitle = result.abandonedBy ? (result.abandonedBy === me ? "You left the match." : "Your opponent left the match.") : won ? "Another round, another victory!" : drawn ? "Nobody hit the total this time." : copy.betterLuck;

  useEffect(() => {
    const t = setTimeout(() => sfx(won ? "win" : "lose"), 250);
    return () => clearTimeout(t);
  }, [won]);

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
  const target = match.scoreTarget || Math.max(self?.score ?? 0, 3);

  return (
    <div>
      <Confetti fireKey={burst} />
      <section className="relative overflow-visible">
        <div className="relative flex items-end gap-2">
          <img
            src={won ? characters.winner : characters.loseCard}
            alt=""
            className={`pointer-events-none -ml-3 w-[42%] shrink-0 ${won ? "anim-float" : "grayscale-[0.3]"}`}
            style={{ maskImage: "linear-gradient(180deg,#000 70%,transparent)" }}
          />
          <div className="flex-1 pb-4 text-center">
            {won && <div className="rays absolute right-0 top-0 h-48 w-48" aria-hidden />}
            <h1 className={`title-3d ${won ? "gold" : drawn ? "" : "coral"} anim-stamp relative text-[2.6rem] leading-[0.95]`}>{title}</h1>
            <p className="relative mt-2 text-[11px] font-black uppercase tracking-[0.2em] text-cream/80">{subtitle}</p>
          </div>
        </div>
      </section>

      <div className="panel -mt-2 p-3">
        <div className="flex items-center justify-center gap-3">
          <Score name="You" avatar={self} score={self?.score ?? 0} highlight={won} />
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-ink-deep font-[family-name:var(--font-display)] text-cream shadow-[0_0_0_2px_#2ed38f]">VS</span>
          {others.map((o) => (
            <Score key={o.playerId} name={o.displayName} avatar={o} score={o.score} highlight={result.winners.includes(o.playerId)} />
          ))}
        </div>
        {rewards && (
          <div className="mt-3 grid grid-cols-2 gap-2 text-center">
            <div className="rounded-2xl bg-ink-deep/60 py-2">
              <div className="eyebrow !tracking-[0.18em]">Rounds won</div>
              <div className="mt-1 text-xl" aria-label={`${self?.score ?? 0} rounds won`}>
                {Array.from({ length: Math.min(10, target) }).map((_, i) => (
                  <span key={i} className={i < (self?.score ?? 0) ? "" : "opacity-20 grayscale"}>
                    👑
                  </span>
                ))}
              </div>
            </div>
            <div className="rounded-2xl bg-ink-deep/60 py-2">
              <div className="eyebrow !tracking-[0.18em]">Current streak</div>
              <div className="heading mt-1 text-xl text-yellow">🔥 {rewards.winStreak} win{rewards.winStreak === 1 ? "" : "s"}</div>
            </div>
          </div>
        )}
      </div>

      {rewards && (
        <div className="panel stagger mt-4 space-y-2 p-3">
          {rewards.lines.map((l, i) => (
            <div key={i} className="flex items-center gap-3 rounded-xl bg-ink-deep/50 px-3 py-2">
              {l.currency === "RoundPoints" ? <i className="star" style={{ ["--s" as string]: "1.6rem" }} /> : <i className="coin" style={{ ["--s" as string]: "1.6rem" }} />}
              <span className="flex-1 text-sm font-extrabold">
                {l.label} <span className="text-muted">· {l.currency === "RoundPoints" ? "Round Points" : "Game Coins"}</span>
              </span>
              <b className="heading text-xl text-yellow">+{l.amount}</b>
            </div>
          ))}
          {rewards.auctionSpent > 0 && (
            <div className="flex items-center gap-3 rounded-xl bg-coral/15 px-3 py-2">
              <Icon name="target" size={24} className="text-coral" />
              <span className="flex-1 text-sm font-extrabold">Reservation charged</span>
              <b className="heading text-xl text-coral">−{rewards.auctionSpent}</b>
            </div>
          )}
          {rewards.auctionRefunded > 0 && (
            <div className="flex items-center gap-3 rounded-xl bg-green/20 px-3 py-2">
              <Icon name="refresh" size={24} className="text-green-glow" />
              <span className="flex-1 text-sm font-extrabold">Reservation refund</span>
              <b className="heading text-xl text-green-glow">+{rewards.auctionRefunded}</b>
            </div>
          )}
          <p className="px-1 pt-1 text-[11px] text-muted">Round Points rank you on the leaderboard and are never sold. Game Coins buy cosmetics and optional reservations.</p>
        </div>
      )}

      {won && (
        <div className="relative mx-auto mt-4 w-fit rounded-2xl bg-[#c9f7dc] px-4 py-2 text-center font-[family-name:var(--font-heading)] text-ink shadow-lg">
          Sharp fingers! You played well!
        </div>
      )}

      <div className="mt-5 grid grid-cols-2 gap-3">
        {rematchId ? (
          <Link href={`/match/${rematchId}`} className="btn3d yellow !h-auto flex-col !items-start !py-3">
            <span className="flex items-center gap-2">
              <Icon name="refresh" size={22} /> Rematch ready
            </span>
            <span className="sub">Tap to jump in</span>
          </Link>
        ) : (
          <button className="btn3d yellow !h-auto flex-col !items-start !py-3" onClick={rematch} disabled={waiting}>
            <span className="flex items-center gap-2">
              <Icon name="refresh" size={22} /> Rematch
            </span>
            <span className="sub">{waiting ? "Waiting for opponent…" : "Play again now"}</span>
          </button>
        )}
        <Link href="/challenge" className="btn3d !h-auto flex-col !items-start !py-3">
          <span className="flex items-center gap-2">
            <Icon name="users" size={22} /> Challenge
          </span>
          <span className="sub">New opponent, new fun</span>
        </Link>
        <button className="btn3d coral !h-auto flex-col !items-start !py-3" onClick={share}>
          <span className="flex items-center gap-2">
            <Icon name="share" size={22} /> {shared ? "Shared!" : "Share result"}
          </span>
          <span className="sub">Tell your people</span>
        </button>
        <Link href="/" className="btn3d blue !h-auto flex-col !items-start !py-3">
          <span className="flex items-center gap-2">
            <Icon name="home" size={22} /> Return home
          </span>
          <span className="sub">Back to main menu</span>
        </Link>
      </div>
      {match.rematchRequestedBy.length > 0 && !rematchId && (
        <p className="mt-3 text-center text-xs text-muted">Rematch requested by {match.rematchRequestedBy.map((id) => (id === me ? "you" : match.players.find((p) => p.playerId === id)?.displayName)).join(", ")}.</p>
      )}
      <p className="mt-6 text-center text-[10px] font-black uppercase tracking-[0.35em] text-cream/50">Our game · Our people · Higher together</p>
    </div>
  );
}

function Score({ name, avatar, score, highlight }: { name: string; avatar?: { avatarId: string; displayName: string; isBot: boolean }; score: number; highlight: boolean }) {
  return (
    <div className={`relative flex min-w-[6.5rem] flex-col items-center rounded-2xl px-3 py-2 ${highlight ? "bg-gradient-to-b from-green to-green-deep shadow-[0_0_0_2px_#f6c744]" : "bg-ink-soft"}`}>
      {highlight && <span className="absolute -top-4 text-2xl">👑</span>}
      <Avatar id={avatar?.avatarId ?? "avatar-1"} name={avatar?.displayName ?? name} size={40} bot={avatar?.isBot} />
      <span className="mt-1 max-w-24 truncate text-xs font-black">{name}</span>
      <span className={`title-3d digits ${highlight ? "gold" : ""} text-4xl leading-none`}>{score}</span>
    </div>
  );
}
