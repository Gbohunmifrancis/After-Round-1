"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Avatar } from "@/components/Avatar";
import { Shell, TopBar } from "@/components/Shell";
import { api } from "@/lib/api";
import { useLobbyEvents } from "@/lib/realtime";
import { useSession } from "@/lib/session";
import type { ChallengeView, PlayerView } from "@/lib/types";

export default function ChallengePage() {
  const router = useRouter();
  const me = useSession((s) => s.player);
  const [players, setPlayers] = useState<PlayerView[]>([]);
  const [rival, setRival] = useState<PlayerView | null>(null);
  const [scoreTarget, setScoreTarget] = useState(5);
  const [useAuction, setUseAuction] = useState(true);
  const [ranked, setRanked] = useState(false);
  const [challenge, setChallenge] = useState<ChallengeView | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!me) return;
    const load = () => api.onlinePlayers().then(setPlayers).catch(() => undefined);
    load();
    const id = setInterval(load, 10000);
    return () => clearInterval(id);
  }, [me]);

  useLobbyEvents((type, payload) => {
    if (type === "ChallengeAccepted") router.push(`/match/${(payload as { matchId: string }).matchId}`);
    if (type === "ChallengeDeclined") setError("Your rival declined. Try someone else or share the link.");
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

  async function send(withLinkOnly = false) {
    setError(null);
    try {
      const c = await api.createChallenge({ challengedPlayerId: withLinkOnly ? undefined : rival?.id, scoreTarget, ranked, useAuction: ranked ? false : useAuction });
      setChallenge(c);
      if (withLinkOnly) await copyLink(c);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not send challenge.");
    }
  }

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
      <TopBar title="Challenge Player" back="/" />
      <p className="-mt-2 mb-3 text-[11px] font-bold uppercase tracking-[0.3em] text-muted">Pick a rival. Set the rules. Let’s play!</p>

      <section className="card p-4">
        <h2 className="text-xs font-bold uppercase tracking-[0.3em] text-muted">Online now</h2>
        {players.length === 0 ? (
          <p className="mt-2 text-sm text-muted">Nobody else is online right now. Share a challenge link instead, or play the computer.</p>
        ) : (
          <ul className="scrollbar-none -mx-2 mt-2 flex gap-2 overflow-x-auto px-2">
            {players.map((p) => (
              <li key={p.id}>
                <button className={`card flex w-24 flex-col items-center p-2 ${rival?.id === p.id ? "!border-yellow shadow-glow-yellow" : ""}`} onClick={() => setRival(p)} aria-pressed={rival?.id === p.id}>
                  <Avatar id={p.avatarId} name={p.displayName} size={44} ring={p.online ? "#2ed38f" : undefined} />
                  <span className="mt-1 w-full truncate text-xs font-bold">{p.displayName}</span>
                  <span className="text-[10px] text-muted">Lvl {p.level}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {rival && (
        <section className="card mt-3 flex gap-3 p-4">
          <Avatar id={rival.avatarId} name={rival.displayName} size={64} ring="#2ed38f" />
          <div className="flex-1">
            <div className="flex items-center justify-between">
              <h3 className="display text-xl">{rival.displayName}</h3>
              <span className="chip !bg-yellow/20 !text-yellow">👑 Level {rival.level}</span>
            </div>
            <p className="text-xs text-muted">
              🇳🇬 {rival.city ?? "Nigeria"} · “{rival.tagline}”
            </p>
            <div className="mt-2 grid grid-cols-3 gap-2 text-center">
              <Stat label="Wins" value={rival.wins} tone="text-green-glow" />
              <Stat label="Losses" value={rival.losses} tone="text-soft" />
              <Stat label="Win streak" value={rival.winStreak} tone="text-yellow" />
            </div>
          </div>
        </section>
      )}

      <section className="mt-4">
        <h2 className="display text-center text-xl">
          🎮 Select game <span className="text-yellow">mode</span>
        </h2>
        <p className="text-center text-xs text-muted">How many rounds to win?</p>
        <div className="mt-2 grid grid-cols-3 gap-2">
          {[3, 5, 10].map((n) => (
            <button key={n} className={`card p-3 text-center ${scoreTarget === n ? "!border-yellow !bg-green/30" : ""}`} onClick={() => setScoreTarget(n)} aria-pressed={scoreTarget === n}>
              <div className="text-2xl" aria-hidden>
                {n === 3 ? "🥉" : n === 5 ? "🥈" : "🏆"}
              </div>
              <div className="display text-lg">First to {n}</div>
              <div className="text-[11px] text-muted">{n === 3 ? "Quick game" : n === 5 ? "Classic mode" : "For real ones"}</div>
            </button>
          ))}
        </div>
      </section>

      <section className="card mt-3 p-4">
        <div className="flex items-start gap-3">
          <span className="text-3xl" aria-hidden>
            🛡️
          </span>
          <div className="flex-1">
            <h3 className="font-extrabold">Fair play rules</h3>
            <p className="text-xs text-muted">Let’s keep it real.</p>
            <ul className="mt-1 text-xs">
              <li>✅ Zero allowed</li>
              <li>✅ No repeat fingers</li>
              <li>✅ Unique targets</li>
              <li>✅ Server timed</li>
            </ul>
          </div>
        </div>
        <label className="mt-3 flex items-center justify-between rounded-xl bg-ink-soft px-3 py-2 text-sm">
          <span>
            Ranked match <span className="block text-[11px] text-muted">Counts the same for points; auction is always off.</span>
          </span>
          <input type="checkbox" checked={ranked} onChange={(e) => setRanked(e.target.checked)} className="h-5 w-5 accent-green" />
        </label>
        <label className={`mt-2 flex items-center justify-between rounded-xl bg-ink-soft px-3 py-2 text-sm ${ranked ? "opacity-50" : ""}`}>
          <span>
            Use number reservation auction <span className="block text-[11px] text-muted">{ranked ? "Auction disabled in ranked matches." : "Optional. Bids use Game Coins; lost bids are refunded."}</span>
          </span>
          <input type="checkbox" disabled={ranked} checked={!ranked && useAuction} onChange={(e) => setUseAuction(e.target.checked)} className="h-5 w-5 accent-green" />
        </label>
      </section>

      {challenge && (
        <div className="card mt-3 p-3 text-sm">
          <b>Challenge sent.</b> Waiting for {challenge.challengedName ?? "someone with your link"} to accept… (expires {new Date(challenge.expiresAt).toLocaleTimeString()})
        </div>
      )}
      {error && <p className="mt-2 text-sm text-coral">{error}</p>}

      <button className="btn btn-primary mt-4 w-full" onClick={() => send(false)} disabled={!rival}>
        🚀 Send challenge
      </button>
      <button className="btn btn-ghost mt-2 w-full" onClick={() => (challenge ? copyLink(challenge) : send(true))}>
        🔗 {copied ? "Link copied!" : "Copy challenge link"}
      </button>
    </Shell>
  );
}

function Stat({ label, value, tone }: { label: string; value: number; tone: string }) {
  return (
    <div className="rounded-xl bg-ink-soft px-2 py-1">
      <div className={`display text-xl ${tone}`}>{value}</div>
      <div className="text-[10px] text-muted">{label}</div>
    </div>
  );
}
