"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Avatar } from "./Avatar";
import { Confetti } from "./Confetti";
import { Icon } from "./Icon";
import { LagosLeagueCard } from "./LagosLeague";
import { LagosMissionsCard } from "./LagosMissions";
import { copy } from "@/lib/copy";
import { sfx, sound } from "@/lib/sound";
import type { DuelView, MatchView } from "@/lib/types";
import { useInVatar } from "@/lib/vatar";
import { useHosted } from "@/lib/hosted";
import { playgamaInterstitial, useInPlaygama } from "@/lib/playgama";
import { fmtInt } from "@/lib/format";

import { palette } from "@/lib/palette";
import { Coin } from "@/components/Coin";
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
  const vatar = useInVatar();
  const pg = useInPlaygama();
  const hosted = useHosted();
  // Lagos Life daily missions finished by this match (the server adds them to the reward lines).
  const missionsDone = rewards?.lines.filter((l) => l.label.startsWith("Mission: ")) ?? [];
  // Lagos Life welcome rewards: the first match win ever, or a one-point loss in a welcome game.
  const firstWin = rewards?.lines.some((l) => l.label.startsWith("First win bonus")) ?? false;
  const goodGame = rewards?.lines.some((l) => l.label.startsWith("Good game")) ?? false;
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
  // The match clock ran out: ahead won; level at the top drew and shared the win prize (no slaps).
  const sharedDraw = drawn && (result.sharedDraw ?? []).includes(me);
  const title = won ? copy.youWin : drawn ? copy.draw : elim && !lastPlace && myPlace > 0 ? `${ordinal(myPlace)} place` : copy.youLose;
  const subtitle = result.abandonedBy
    ? result.abandonedBy === me
      ? "You left the match."
      : "Your opponent left the match."
    : result.timeUp && drawn
      ? sharedDraw
        ? "Time's up, level! The win prize is shared. No slaps."
        : "Time's up. The leaders share the win prize."
    : result.timeUp && !elim
      ? won
        ? "Time's up, and you were ahead!"
        : "Time's up. They were ahead."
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
    // One thing at a time: the table music stops, the win (or lose) sting plays on its own, and the champion's Owambe finale only
    // starts once the sting (about two seconds) has rung out, instead of on top of it.
    sound.setTrack(null);
    const t = setTimeout(() => sfx(won ? "win" : "lose"), 250);
    const m = won ? setTimeout(() => sound.setTrack("finale"), 2400) : null;
    return () => {
      clearTimeout(t);
      if (m) clearTimeout(m);
    };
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

  const [rematchError, setRematchError] = useState<string | null>(null);
  async function rematch() {
    setWaiting(true);
    setRematchError(null);
    try {
      const id = await onRematch();
      if (id) router.push(`/match/${id}`);
    } catch (e) {
      // The opponent left, or the connection dropped: say so and let them try again instead of waiting forever.
      setWaiting(false);
      setRematchError(e instanceof Error ? e.message : "Couldn't ask for a rematch. Try again.");
    }
  }

  const rematchId = match.rematchMatchId;
  const coins = rewards ? rewards.gameCoins - rewards.auctionSpent + rewards.auctionRefunded : 0;
  const tone = won ? palette.yellow : drawn ? palette.muted : palette.coral;

  return (
    <div>
      <Confetti fireKey={burst} />

      {/* You: your own avatar, the verdict and why. */}
      <section className="flex flex-col items-center text-center">
        <div className={`relative ${won ? "anim-float" : ""}`}>
          {won && <span className="absolute -top-6 left-1/2 -translate-x-1/2 text-3xl" aria-hidden>👑</span>}
          <Avatar id={self?.avatarId ?? "avatar-1"} name={self?.displayName ?? "You"} size={104} ring={tone} />
        </div>
        <h1 className={`title-3d ${won ? "gold" : drawn ? "" : "coral"} anim-stamp mt-3 text-[2.4rem] leading-[0.95]`}>{title}</h1>
        <p className="mt-1 text-xs font-black uppercase tracking-[0.18em] text-cream/75">{subtitle}</p>
      </section>

      {elim ? (
        <EliminationBoard match={match} me={me} />
      ) : (
        <section className="panel mt-4 flex items-center justify-between gap-2 p-3" aria-label="Final score">
          <Side name="You" avatar={self} winner={won} />
          <div className="flex items-center gap-2">
            <span className={`title-3d digits ${won ? "gold" : ""} text-[2.6rem] leading-none`}>{self?.score ?? 0}</span>
            <span className="text-lg font-black text-cream/50">–</span>
            <span className={`title-3d digits ${!won && !drawn ? "gold" : ""} text-[2.6rem] leading-none`}>{others.map((o) => o.score).join("–")}</span>
          </div>
          <div className="flex flex-col items-end gap-1">
            {others.slice(0, 1).map((o) => (
              <Side key={o.playerId} name={o.displayName} avatar={o} winner={result.winners.includes(o.playerId)} right />
            ))}
          </div>
        </section>
      )}

      {rewards && (
        <section className="mt-3 grid grid-cols-3 gap-2 text-center" aria-label="Your rewards">
          <Stat label="Round Points" value={`${rewards.roundPoints >= 0 ? "+" : ""}${fmtInt(rewards.roundPoints)}`} icon={<i className="star" style={{ ["--s" as string]: "1.1rem" }} />} />
          <Stat label="Coins" value={`${coins >= 0 ? "+" : "−"}${fmtInt(Math.abs(coins))}`} icon={<Coin size="sm" />} bad={coins < 0} />
          <Stat label="Streak" value={`${rewards.winStreak}`} icon={<span aria-hidden>🔥</span>} />
        </section>
      )}
      {(firstWin || goodGame) && (
        <section
          className={`anim-bounce-in mt-3 rounded-3xl px-4 py-3 text-center ${firstWin ? "bg-gradient-to-r from-yellow to-[#ff8a5c] text-ink" : "bg-ink-deep/70 text-cream"}`}
          aria-label={firstWin ? "First win" : "Good game"}
        >
          <p className="heading text-xl">{firstWin ? "🎉 Your first win!" : "💪 So close!"}</p>
          <p className="text-xs font-bold">
            {firstWin
              ? `A first win bonus of ${fmtInt(rewards!.lines.filter((l) => l.label.startsWith("First win bonus") && l.currency === "GameCoins").reduce((n, l) => n + l.amount, 0))} coins is yours. Keep it going!`
              : "One point in it. Here's a little something for a good game: go again!"}
          </p>
        </section>
      )}
      {missionsDone.length > 0 && (
        <section className="mt-2 space-y-1.5" aria-label="Missions completed">
          {missionsDone.map((l, i) => (
            <div key={i} className="anim-bounce-in flex items-center gap-2 rounded-2xl bg-gradient-to-r from-green to-green-deep px-3 py-2" style={{ animationDelay: `${300 + i * 180}ms` }}>
              <span className="anim-stamp flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-green-glow text-sm font-black text-ink" aria-hidden>
                ✓
              </span>
              <span className="min-w-0 flex-1 truncate text-[13px] font-black text-white">{l.label.slice("Mission: ".length)}</span>
              <span className="rounded-full bg-black/25 px-2 py-0.5 text-[11px] font-black text-yellow">+{fmtInt(l.amount)} RP</span>
            </div>
          ))}
        </section>
      )}
      {rewards && rewards.lines.length > 0 && (
        <details className="mt-2 rounded-2xl bg-ink-deep/50 px-3 py-2">
          <summary className="cursor-pointer text-xs font-black text-cream/80">See what you earned</summary>
          <ul className="mt-2 space-y-1">
            {rewards.lines.map((l, i) => (
              <li key={i} className="flex items-center justify-between gap-2 text-xs font-bold">
                <span className="text-cream/85">{l.label}</span>
                <span className={l.amount < 0 ? "text-coral" : "text-yellow"}>
                  {l.amount < 0 ? `−${fmtInt(Math.abs(l.amount))}` : `+${fmtInt(l.amount)}`} {l.currency === "RoundPoints" ? "RP" : "coins"}
                </span>
              </li>
            ))}
            {rewards.auctionSpent > 0 && (
              <li className="flex justify-between text-xs font-bold">
                <span className="text-cream/85">Reservation charged</span>
                <span className="text-coral">−{rewards.auctionSpent} coins</span>
              </li>
            )}
            {rewards.auctionRefunded > 0 && (
              <li className="flex justify-between text-xs font-bold">
                <span className="text-cream/85">Reservation refund</span>
                <span className="text-green-glow">+{rewards.auctionRefunded} coins</span>
              </li>
            )}
          </ul>
        </details>
      )}

      <div className="mt-5 space-y-2">
        {match.tournamentId ? (
          // Tournament games are drawn at random: the next one comes from the tournament.
          <Link href="/tournament" className="btn3d yellow xl w-full">
            🏆 Back to the tournament
          </Link>
        ) : match.lagosStake ? (
          // A match through the world is one game: it pays the pot; the next one starts from the Play page.
          <div className="space-y-2 text-center">
            {match.lagosStake.stake > 0 && (
              <p className="text-sm font-bold text-cream/90">
                {match.result?.winners.length === 1 ? "The world pays the winner the pot." : "A draw: every stake goes back."}
              </p>
            )}
            <Link href="/play" className="btn3d yellow xl w-full">
              🤝 Another match
            </Link>
          </div>
        ) : rematchId ? (
          <Link href={`/match/${rematchId}`} className="btn3d yellow xl w-full">
            <Icon name="refresh" size={22} /> Rematch ready: jump in
          </Link>
        ) : (
          <button className="btn3d yellow xl w-full" onClick={rematch} disabled={waiting}>
            <Icon name="refresh" size={22} /> {waiting ? "Waiting for opponent…" : "Rematch"}
          </button>
        )}
        {rematchError && (
          <p role="alert" className="text-center text-sm font-bold text-coral">
            {rematchError}
          </p>
        )}
        {/* Inside Playgama: a short Playgama ad on the way out of the result (never before a rematch, whose clock is already running).
            No Share inside another site: it links to ours. */}
        <div className={`grid gap-2 ${hosted ? "grid-cols-2" : "grid-cols-3"}`}>
          <Link href="/" className="btn3d blue sm" onClick={() => pg && playgamaInterstitial()}>
            <Icon name="home" size={18} /> Home
          </Link>
          <Link href="/challenge" className="btn3d sm" onClick={() => pg && playgamaInterstitial()}>
            <Icon name="users" size={18} /> Challenge
          </Link>
          {!hosted && (
            <button className="btn3d coral sm" onClick={share}>
              <Icon name="share" size={18} /> {shared ? "Shared" : "Share"}
            </button>
          )}
        </div>
      </div>
      {/* How this week's league stands after this match (and, in Lagos Life, today's missions). */}
      {vatar && <LagosMissionsCard />}
      <LagosLeagueCard />
      {match.rematchRequestedBy.length > 0 && !rematchId && (
        <p className="mt-3 text-center text-xs text-muted">Rematch requested by {match.rematchRequestedBy.map((id) => (id === me ? "you" : match.players.find((p) => p.playerId === id)?.displayName)).join(", ")}.</p>
      )}
    </div>
  );
}

function Side({ name, avatar, winner, right = false }: { name: string; avatar?: { avatarId: string; displayName: string; isBot: boolean }; winner: boolean; right?: boolean }) {
  return (
    <div className={`flex min-w-0 items-center gap-2 ${right ? "flex-row-reverse text-right" : ""}`}>
      <Avatar id={avatar?.avatarId ?? "avatar-1"} name={avatar?.displayName ?? name} size={44} bot={avatar?.isBot} ring={winner ? palette.yellow : "#3a4166"} />
      <span className="max-w-[5.5rem] truncate text-sm font-black">
        {name}
        {winner && <span className="block text-[10px] font-black uppercase text-yellow">Winner</span>}
      </span>
    </div>
  );
}

function Stat({ label, value, icon, bad = false }: { label: string; value: string; icon: React.ReactNode; bad?: boolean }) {
  return (
    <div className="rounded-2xl bg-ink-deep/60 py-2">
      <div className="text-[10px] font-black uppercase tracking-[0.18em] text-muted">{label}</div>
      <div className={`heading mt-0.5 flex items-center justify-center gap-1 text-xl ${bad ? "text-coral" : "text-yellow"}`}>
        {icon} {value}
      </div>
    </div>
  );
}

function duelLine(d: DuelView | undefined): { text: string; tone: string } {
  if (!d || !d.outcome) return { text: "No slap", tone: "text-muted" };
  const coins = d.coins ? ` · −${d.coins} coins` : d.stakes ? "" : " · practice";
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
            👋 {landed}/{duels.length} slaps landed · {duels.some((d) => d.stakes) ? "Stakes" : "Practice"}
          </span>
        )}
      </div>
      <ol className="mt-2 space-y-1.5">
        {standings.map((id, i) => {
          const p = match.players.find((x) => x.playerId === id);
          const d = duels.find((x) => x.defenderId === id);
          const line = id === champion ? { text: duels.length ? `Champion · gave ${duels.length} slap${duels.length === 1 ? "" : "s"}` : "Champion · first out", tone: "text-yellow" } : duels.length ? duelLine(d) : { text: i === standings.length - 1 ? "Last at the table" : "Escaped", tone: "text-muted" };
          return (
            <li key={id} className={`flex items-center gap-2.5 rounded-2xl px-2 py-1.5 ${id === me ? "bg-green/25 shadow-[0_0_0_1.5px_var(--color-green-glow)]" : "bg-ink-deep/55"}`}>
              <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full font-[family-name:var(--font-heading)] text-lg ${i === 0 ? "bg-gradient-to-b from-[#ffe27a] to-[#b07f12] text-ink shadow-[0_2px_0_#7a5208]" : i === standings.length - 1 ? "bg-gradient-to-b from-[#ff8f80] to-coral-deep text-ink" : "bg-ink-soft text-cream"}`}>
                {i + 1}
              </span>
              <Avatar id={p?.avatarId ?? "avatar-1"} name={p?.displayName ?? "?"} size={34} bot={p?.isBot} ring={i === 0 ? palette.yellow : undefined} />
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
