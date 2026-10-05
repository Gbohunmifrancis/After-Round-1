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
import type { DuelView, MatchView } from "@/lib/types";

const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;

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
  const standings = result.standings ?? [];
  const elim = match.format === "Elimination" && standings.length > 0;
  const myPlace = standings.indexOf(me) + 1;
  const lastPlace = elim && myPlace === standings.length;
  const myDuel = result.duels?.find((d) => d.defenderId === me);
  const title = won ? copy.youWin : drawn ? copy.draw : elim && !lastPlace && myPlace > 0 ? `${ordinal(myPlace)} place` : copy.youLose;
  const subtitle = result.abandonedBy
    ? result.abandonedBy === me
      ? "You left the match."
      : "Your opponent left the match."
    : elim
      ? won
        ? `First out of ${standings.length}. The slaps were yours to give.`
        : myDuel
          ? myDuel.outcome === "Dodged" || myDuel.outcome === "NoSlap"
            ? "You dodged the champion's slap!"
            : "The champion's slap found you."
          : lastPlace
            ? "Last one at the table."
            : `Escaped in place ${myPlace} of ${standings.length}.`
      : won
        ? "Another round, another victory!"
        : drawn
          ? "Nobody hit the total this time."
          : copy.betterLuck;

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

      {elim && <EliminationBoard match={match} me={me} />}

      <div className={`panel -mt-2 p-3 ${elim ? "!mt-4" : ""}`}>
        <div className={`flex items-center justify-center gap-3 ${elim ? "hidden" : ""}`}>
          <Score name="You" avatar={self} score={self?.score ?? 0} highlight={won} />
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-ink-deep font-[family-name:var(--font-display)] text-cream shadow-[0_0_0_2px_#2ed38f]">VS</span>
          {others.map((o) => (
            <Score key={o.playerId} name={o.displayName} avatar={o} score={o.score} highlight={result.winners.includes(o.playerId)} />
          ))}
        </div>
        {rewards && (
          <div className="mt-3 grid grid-cols-2 gap-2 text-center">
            {elim ? (
              <div className="rounded-2xl bg-ink-deep/60 py-2">
                <div className="eyebrow !tracking-[0.18em]">Your place</div>
                <div className="heading mt-1 text-xl text-yellow">
                  {myPlace > 0 ? `${ordinal(myPlace)} of ${standings.length}` : "—"} {won ? "👑" : ""}
                </div>
              </div>
            ) : (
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
            )}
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
            <div key={i} className={`flex items-center gap-3 rounded-xl px-3 py-2 ${l.amount < 0 ? "bg-coral/15" : "bg-ink-deep/50"}`}>
              {l.currency === "RoundPoints" ? <i className="star" style={{ ["--s" as string]: "1.6rem" }} /> : <i className="coin" style={{ ["--s" as string]: "1.6rem" }} />}
              <span className="flex-1 text-sm font-extrabold">
                {l.label} <span className="text-muted">· {l.currency === "RoundPoints" ? "Round Points" : "Game Coins"}</span>
              </span>
              <b className={`heading text-xl ${l.amount < 0 ? "text-coral" : "text-yellow"}`}>{l.amount < 0 ? `−${Math.abs(l.amount)}` : `+${l.amount}`}</b>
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

function duelLine(d: DuelView | undefined): { text: string; tone: string } {
  if (!d || !d.outcome) return { text: "No slap", tone: "text-muted" };
  const coins = d.coins ? ` · −${d.coins}` : d.wouldCoins ? ` · would be −${d.wouldCoins}` : "";
  if (d.outcome === "Hit") return { text: `Slapped (${d.slapper?.rating ?? "Hit"})${coins}`, tone: "text-coral" };
  if (d.outcome === "Glancing") return { text: `Glancing slap${coins}`, tone: "text-yellow" };
  if (d.outcome === "Dodged") return { text: "Dodged the slap!", tone: "text-sky" };
  return { text: "Champion froze · no slap", tone: "text-green-glow" };
}

/** Elimination: the final standings (champion first, last at the table last) and what each slap did. */
function EliminationBoard({ match, me }: { match: MatchView; me: string }) {
  const result = match.result!;
  const standings = result.standings ?? [];
  const champion = standings[0];
  const duels = result.duels ?? [];
  const landed = duels.filter((d) => d.outcome === "Hit" || d.outcome === "Glancing").length;
  return (
    <section className="panel mt-3 p-3" aria-label="Final standings">
      <div className="flex items-center justify-between">
        <h2 className="eyebrow !tracking-[0.18em]">Final standings</h2>
        {duels.length > 0 && (
          <span className="chip !py-0.5 text-[10px]">
            👋 {landed}/{duels.length} slaps landed · {match.slapDuel === "Stakes" ? "Stakes" : "Practice"}
          </span>
        )}
      </div>
      <ol className="mt-2 space-y-1.5">
        {standings.map((id, i) => {
          const p = match.players.find((x) => x.playerId === id);
          const d = duels.find((x) => x.defenderId === id);
          const line = id === champion ? { text: duels.length ? `Champion · gave ${duels.length} slap${duels.length === 1 ? "" : "s"}` : "Champion · first out", tone: "text-yellow" } : duels.length ? duelLine(d) : { text: i === standings.length - 1 ? "Last at the table" : "Escaped", tone: "text-muted" };
          return (
            <li key={id} className={`flex items-center gap-2.5 rounded-2xl px-2 py-1.5 ${id === me ? "bg-green/25 shadow-[0_0_0_1.5px_#2ed38f]" : "bg-ink-deep/55"}`}>
              <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full font-[family-name:var(--font-heading)] text-lg ${i === 0 ? "bg-gradient-to-b from-[#ffe27a] to-[#b07f12] text-ink shadow-[0_2px_0_#7a5208]" : i === standings.length - 1 ? "bg-gradient-to-b from-[#ff8f80] to-coral-deep text-ink" : "bg-ink-soft text-cream"}`}>
                {i + 1}
              </span>
              <Avatar id={p?.avatarId ?? "avatar-1"} name={p?.displayName ?? "?"} size={34} bot={p?.isBot} ring={i === 0 ? "#f6c744" : undefined} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-black">
                  {id === me ? "You" : p?.displayName}
                  {p?.isBot ? <span className="ml-1 text-[10px] font-bold text-muted">bot</span> : null}
                </div>
                <div className={`truncate text-[11px] font-extrabold ${line.tone}`}>{line.text}</div>
              </div>
              {i === 0 && <span className="text-xl" aria-hidden>👑</span>}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
