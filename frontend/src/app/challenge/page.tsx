"use client";

/* eslint-disable @next/next/no-img-element */
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Avatar } from "@/components/Avatar";
import { Icon } from "@/components/Icon";
import { Shell, TopBar } from "@/components/Shell";
import { api } from "@/lib/api";
import { avatarSrc } from "@/lib/assets";
import { useLobbyEvents } from "@/lib/realtime";
import { sfx } from "@/lib/sound";
import { useSession } from "@/lib/session";
import type { ChallengeView, PlayerView } from "@/lib/types";
import { useBusy } from "@/lib/busy";

import { palette } from "@/lib/palette";
import { useHosted } from "@/lib/hosted";
export default function ChallengePage() {
  const router = useRouter();
  const me = useSession((s) => s.player);
  const [players, setPlayers] = useState<PlayerView[]>([]);
  const [rival, setRival] = useState<PlayerView | null>(null);
  const [scoreTarget, setScoreTarget] = useState(3);
  const [useAuction, setUseAuction] = useState(true);
  const [ranked, setRanked] = useState(false);
  const [challenge, setChallenge] = useState<ChallengeView | null>(null);
  const [copied, setCopied] = useState(false);
  const hosted = useHosted();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!me) return;
    const load = () => api.onlinePlayers().then(setPlayers).catch(() => undefined);
    load();
    const id = setInterval(load, 10000);
    return () => clearInterval(id);
  }, [me]);

  useLobbyEvents((type, payload) => {
    if (type === "ChallengeAccepted") {
      sfx("notify");
      router.push(`/match/${(payload as { matchId: string }).matchId}`);
    }
    if (type === "ChallengeDeclined") {
      sfx("error");
      setError("Your rival declined. Try someone else.");
    }
  });

  useEffect(() => {
    if (!challenge) return;
    const id = setInterval(async () => {
      try {
        const c = await api.challengeByToken(challenge.token!);
        if (c.status === "Accepted" && c.matchId) router.push(`/match/${c.matchId}`);
        if (c.status === "Expired") setError("Challenge expired.");
      } catch {
        /* ignore */
      }
    }, 2500);
    return () => clearInterval(id);
  }, [challenge, router]);

  const [sending, runSend] = useBusy();
  const send = (withLinkOnly = false) =>
    runSend(async () => {
    setError(null);
    try {
      const c = await api.createChallenge({ challengedPlayerId: withLinkOnly ? undefined : rival?.id, scoreTarget, ranked, useAuction: ranked ? false : useAuction });
      setChallenge(c);
      sfx("whoosh");
      if (withLinkOnly) await copyLink(c);
    } catch (e) {
      sfx("error");
      setError(e instanceof Error ? e.message : "Could not send challenge.");
    }
    });

  async function copyLink(c: ChallengeView) {
    const url = `${window.location.origin}/challenge/${c.token}`;
    try {
      if (navigator.share) await navigator.share({ title: "After Round 1 challenge", text: `${me?.displayName} dey challenge you. First to ${c.scoreTarget}!`, url });
      else await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      /* cancelled */
    }
  }

  return (
    <Shell>
      <TopBar back="/" right={<span className="marker -rotate-6 text-right text-xs leading-tight text-cream/80">Same hands
        <br />bigger vibes</span>} />
      <div className="-mt-2 text-center">
        <h1 className="title-3d text-[2.6rem] leading-none">
          Challenge <span className="text-yellow">Player</span>
        </h1>
        <div className="mx-auto mt-2 flex h-1.5 w-40 overflow-hidden rounded-full">
          <span className="flex-1 bg-green" />
          <span className="flex-1 bg-yellow" />
          <span className="flex-1 bg-coral" />
        </div>
        <p className="eyebrow mt-2">Pick a rival. Set the rules. Let&apos;s play!</p>
      </div>

      <section className="mt-4">
        <h2 className="eyebrow mb-2">Online now</h2>
        {players.length === 0 ? (
          <div className="panel flat p-4 text-sm text-muted">Nobody else is online right now. {hosted ? "Play the computer, or give a friend a room code." : "Share a challenge link instead, or play the computer."}</div>
        ) : (
          <ul className="scrollbar-none -mx-4 flex gap-3 overflow-x-auto px-4 pb-2 pt-1">
            {players.map((p) => (
              <li key={p.id}>
                <button data-sfx="select" className={`flex w-20 flex-col items-center rounded-2xl p-2 transition ${rival?.id === p.id ? "-translate-y-1 bg-green/30 shadow-[0_0_0_2px_var(--color-yellow)]" : "bg-ink-deep/50"}`} onClick={() => setRival(p)} aria-pressed={rival?.id === p.id}>
                  <Avatar id={p.avatarId} name={p.displayName} size={52} ring={p.online ? palette.greenGlow : undefined} />
                  <span className="mt-1 w-full truncate text-xs font-black">{p.displayName}</span>
                  <span className="text-[10px] text-muted">Lvl {p.level}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {rival && (
        <section className="panel anim-bounce-in mt-3 flex gap-3 overflow-hidden p-3">
          <div className="relative w-32 shrink-0 overflow-hidden rounded-2xl bg-gradient-to-b from-green to-green-deep">
            <img src={avatarSrc(rival.avatarId)} alt={rival.displayName} className="h-full w-full object-cover" />
            <span className="absolute bottom-1.5 left-1.5 flex items-center gap-1 rounded-full bg-ink-deep/80 px-2 py-0.5 text-[11px] font-black">
              <span className="h-2 w-2 rounded-full bg-green-glow" /> Online
            </span>
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-2">
              <h3 className="heading truncate text-xl">{rival.displayName}</h3>
              <span className="shrink-0 rounded-lg border border-gold px-1.5 text-[10px] font-black leading-4 text-yellow">👑 Lvl {rival.level}</span>
            </div>
            <p className="text-xs text-muted">🇳🇬 {rival.city ?? "Nigeria"}</p>
            <p className="text-xs text-cream/80">{rival.tagline}</p>
            <div className="mt-2 grid grid-cols-3 gap-1.5 text-center">
              <Stat label="Wins" value={rival.wins} tone="from-green to-green-deep" />
              <Stat label="Losses" value={rival.losses} tone="from-[#2b3366] to-ink-soft" />
              <Stat label="Streak" value={rival.winStreak} tone="from-[#8a5a16] to-wood-dark" />
            </div>
          </div>
        </section>
      )}

      <section className="mt-5">
        <h2 className="heading text-center text-xl">
          🎮 Select Game <span className="text-yellow">Mode</span>
        </h2>
        <div className="mt-2 grid grid-cols-3 gap-2">
          {[
            [3, "Quick game", "🥉"],
            [5, "Classic mode", "🥈"],
            [10, "For real ones", "🏆"],
          ].map(([n, sub, icon]) => (
            <button key={n} data-sfx="select" className={`flex flex-col items-center rounded-2xl py-3 transition ${scoreTarget === n ? "-translate-y-1 bg-gradient-to-b from-green to-green-deep shadow-[0_0_0_3px_var(--color-yellow),0_6px_0_#053d2b]" : "panel flat"}`} onClick={() => setScoreTarget(n as number)} aria-pressed={scoreTarget === n}>
              <span className="text-3xl" aria-hidden>
                {icon}
              </span>
              <span className="heading text-lg leading-tight">First to {n}</span>
              <span className="text-[11px] font-bold text-cream/70">{sub}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="panel mt-4 p-4">
        <div className="flex items-center gap-3">
          <Icon name="shield" size={44} className="shrink-0 text-green-glow" />
          <div className="flex-1">
            <h3 className="heading text-lg">Fair Play Rules</h3>
            <p className="text-xs text-muted">Let&apos;s keep it real.</p>
          </div>
          <ul className="space-y-1 text-xs font-extrabold">
            {["Zero allowed", "No repeat fingers", "Unique targets"].map((r) => (
              <li key={r} className="flex items-center gap-1.5">
                <span className="flex h-4 w-4 items-center justify-center rounded-full bg-green text-ink">
                  <Icon name="check" size={10} />
                </span>
                {r}
              </li>
            ))}
          </ul>
        </div>
        <p className="marker mt-2 text-right text-sm text-yellow">Skill, not luck</p>
        <label className="mt-2 flex items-center justify-between gap-3 rounded-xl bg-ink-deep/60 px-3 py-2 text-sm font-bold">
          <span>
            Ranked match <span className="block text-[11px] font-semibold text-muted">Auction is always off in ranked.</span>
          </span>
          <input type="checkbox" checked={ranked} onChange={(e) => setRanked(e.target.checked)} className="h-5 w-5 accent-green" />
        </label>
        <label className={`mt-2 flex items-center justify-between gap-3 rounded-xl bg-ink-deep/60 px-3 py-2 text-sm font-bold ${ranked ? "opacity-50" : ""}`}>
          <span>
            Number reservation auction <span className="block text-[11px] font-semibold text-muted">{ranked ? "Auction disabled in ranked matches." : "Optional. Bids use Game Coins; lost bids are refunded."}</span>
          </span>
          <input type="checkbox" disabled={ranked} checked={!ranked && useAuction} onChange={(e) => setUseAuction(e.target.checked)} className="h-5 w-5 accent-green" />
        </label>
      </section>

      {challenge && (
        <div className="panel flat anim-bounce-in mt-3 flex items-center gap-3 p-3 text-sm">
          <span className="text-2xl">📨</span>
          <span>
            <b>Challenge sent.</b> Waiting for {challenge.challengedName ?? "someone with your link"} to accept…
          </span>
        </div>
      )}
      {error && <p className="mt-2 text-center text-sm font-bold text-coral">{error}</p>}

      <button className="btn3d xl mt-4 w-full" onClick={() => send(false)} disabled={!rival || sending} aria-busy={sending}>
        <Icon name="send" size={24} /> Send Challenge <span className="ml-auto">›</span>
      </button>
      {/* Shown inside another site there are no links to ours: challenge a player by name instead. */}
      {!hosted && (
        <button className="btn3d dark mt-3 w-full" onClick={() => (challenge ? copyLink(challenge) : send(true))}>
          <Icon name="link" size={20} /> {copied ? "Link copied!" : "Copy Challenge Link"}
        </button>
      )}
      <p className="mt-6 text-center text-[10px] font-black uppercase tracking-[0.35em] text-cream/50">Nigerian games · brighter together</p>
    </Shell>
  );
}

function Stat({ label, value, tone }: { label: string; value: number; tone: string }) {
  return (
    <div className={`rounded-xl bg-gradient-to-b px-1 py-1 ${tone}`}>
      <div className="heading text-xl leading-none">{value}</div>
      <div className="text-[10px] font-bold text-cream/80">{label}</div>
    </div>
  );
}
