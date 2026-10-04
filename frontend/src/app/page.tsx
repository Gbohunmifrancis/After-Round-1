"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Avatar } from "@/components/Avatar";
import { CoinPill, Shell } from "@/components/Shell";
import { api } from "@/lib/api";
import { useLobbyEvents } from "@/lib/realtime";
import { useSession } from "@/lib/session";
import type { ChallengeView, RoomView } from "@/lib/types";
import { copy } from "@/lib/copy";

const games = [
  { name: "After Round 1", emoji: "✋", color: "from-green-deep to-ink-soft", live: true },
  { name: "Ludo", emoji: "🎲", color: "from-[#3b4bd1] to-ink-soft", live: false },
  { name: "Ayo", emoji: "🪙", color: "from-[#8a6a1f] to-ink-soft", live: false },
  { name: "Skipping", emoji: "🪢", color: "from-[#a63a2f] to-ink-soft", live: false },
  { name: "Five Stones", emoji: "🪨", color: "from-[#2d6ea8] to-ink-soft", live: false },
  { name: "Hopscotch", emoji: "🦶", color: "from-[#1f7a4b] to-ink-soft", live: false },
];

export default function HomePage() {
  const router = useRouter();
  const player = useSession((s) => s.player);
  const [rooms, setRooms] = useState<RoomView[]>([]);
  const [code, setCode] = useState("");
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [incoming, setIncoming] = useState<ChallengeView[]>([]);

  useEffect(() => {
    if (!player) return;
    api.rooms().then(setRooms).catch(() => undefined);
    api.incomingChallenges().then(setIncoming).catch(() => undefined);
  }, [player]);

  useLobbyEvents((type, payload) => {
    if (type === "ChallengeReceived") setIncoming((list) => [payload as ChallengeView, ...list.filter((c) => c.id !== (payload as ChallengeView).id)]);
    if (type === "ChallengeAccepted") router.push(`/match/${(payload as { matchId: string }).matchId}`);
    if (type === "MatchFound") router.push(`/match/${(payload as { matchId: string }).matchId}`);
  });

  async function join(e: React.FormEvent) {
    e.preventDefault();
    if (!code.trim()) return;
    setJoining(true);
    setError(null);
    try {
      const room = await api.joinRoom(code.trim().toUpperCase());
      router.push(room.matchId ? `/match/${room.matchId}` : `/room/${room.code}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not join.");
    } finally {
      setJoining(false);
    }
  }

  async function accept(c: ChallengeView) {
    try {
      const env = await api.acceptChallenge(c.id);
      router.push(`/match/${env.match.matchId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not accept.");
    }
  }

  const featured = rooms.find((r) => r.status === "Open" && r.players.length < r.maxPlayers);

  return (
    <Shell>
      <header className="flex items-center justify-between">
        <Link href="/profile" className="flex items-center gap-2">
          <Avatar id={player?.avatarId ?? "avatar-1"} name={player?.displayName ?? "You"} size={40} />
          <div>
            <div className="font-extrabold leading-tight">{player?.displayName ?? "…"}</div>
            <div className="text-[11px] text-muted">{copy.tagline}</div>
          </div>
        </Link>
        <CoinPill />
      </header>

      <section className="card relative mt-4 overflow-hidden p-5">
        <div className="absolute -right-6 -top-6 text-[120px] opacity-20" aria-hidden>
          ✋
        </div>
        <p className="text-[11px] font-bold uppercase tracking-[0.3em] text-muted">Same games. Bigger vibes.</p>
        <h1 className="display mt-1 text-5xl leading-[0.95]">
          <span className="text-soft">After</span>
          <br />
          <span className="text-yellow">Round 1</span>
        </h1>
        <p className="mt-2 text-xs font-bold uppercase tracking-[0.25em] text-green-glow">Nigerian games forever</p>
        <p className="mt-3 max-w-[18rem] text-sm text-muted">Everybody gathers. Everybody chooses. Everybody drops. Somebody survives.</p>
      </section>

      <Link href="/play" className="btn btn-primary mt-4 w-full flex-col !items-start !py-3 text-left">
        <span className="text-lg">▶ {copy.playNow}</span>
        <span className="text-xs font-semibold opacity-80">{copy.jump}</span>
      </Link>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <Link href="/room/new" className="btn btn-yellow flex-col !items-start !py-3 text-left">
          <span>👥 {copy.createRoom}</span>
          <span className="text-xs font-semibold opacity-80">{copy.hostGame}</span>
        </Link>
        <form onSubmit={join} className="card flex flex-col gap-1 p-2">
          <label className="text-xs font-bold" htmlFor="code">
            🔡 {copy.joinCode}
          </label>
          <div className="flex gap-1">
            <input id="code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="ABC123" maxLength={6} className="w-full rounded-lg bg-ink-deep px-2 py-1 text-sm uppercase tracking-widest outline-none ring-green focus:ring-2" autoCapitalize="characters" />
            <button className="btn btn-ghost !min-h-8 !px-2 text-xs" disabled={joining}>
              Go
            </button>
          </div>
        </form>
      </div>
      {error && <p className="mt-2 text-sm text-coral">{error}</p>}

      {incoming.length > 0 && (
        <section className="mt-5">
          <h2 className="mb-2 text-xs font-bold uppercase tracking-[0.3em] text-muted">Challenges for you</h2>
          {incoming.map((c) => (
            <div key={c.id} className="card mb-2 flex items-center justify-between p-3">
              <div>
                <div className="font-bold">{c.challengerName} challenged you</div>
                <div className="text-xs text-muted">
                  First to {c.scoreTarget} · {c.useAuction ? "auction on" : "no auction"}
                </div>
              </div>
              <div className="flex gap-2">
                <button className="btn btn-primary !min-h-9 !px-3 text-sm" onClick={() => accept(c)}>
                  Accept
                </button>
                <button className="btn btn-ghost !min-h-9 !px-3 text-sm" onClick={() => api.declineChallenge(c.id).then(() => setIncoming((l) => l.filter((x) => x.id !== c.id)))}>
                  Decline
                </button>
              </div>
            </div>
          ))}
        </section>
      )}

      <section className="mt-5">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-xs font-bold uppercase tracking-[0.3em] text-muted">Featured room</h2>
          <Link href="/room/new" className="text-xs font-bold text-green-glow">
            Host one ›
          </Link>
        </div>
        {featured ? (
          <div className="card p-4">
            <span className="chip !bg-green !text-ink">Open room</span>
            <h3 className="display mt-2 text-xl">{featured.name}</h3>
            <p className="text-xs text-muted">
              {featured.mode === "Group" ? `Group · ${featured.rounds} rounds` : `1v1 · first to ${featured.scoreTarget}`} · {featured.players.length}/{featured.maxPlayers} players
            </p>
            <div className="mt-2 flex -space-x-2">
              {featured.players.map((p) => (
                <Avatar key={p.playerId} id={p.avatarId} name={p.displayName} size={30} bot={p.isBot} />
              ))}
            </div>
            <button className="btn btn-coral mt-3 w-full" onClick={() => api.joinRoom(featured.code).then((r) => router.push(`/room/${r.code}`)).catch((e) => setError(e.message))}>
              Join room
            </button>
          </div>
        ) : (
          <div className="card p-4 text-sm text-muted">No open public rooms right now. Host one, or play the computer while you wait.</div>
        )}
      </section>

      <section className="mt-5">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-xs font-bold uppercase tracking-[0.3em] text-muted">Our games</h2>
          <span className="text-xs text-muted">More coming</span>
        </div>
        <ul className="scrollbar-none -mx-4 flex gap-3 overflow-x-auto px-4 pb-1">
          {games.map((g) => (
            <li key={g.name} className={`relative flex h-36 w-28 shrink-0 flex-col justify-end rounded-2xl bg-gradient-to-b ${g.color} p-2 ${g.live ? "" : "opacity-60"}`}>
              <span className="absolute left-1/2 top-5 -translate-x-1/2 text-5xl" aria-hidden>
                {g.emoji}
              </span>
              <span className="text-sm font-extrabold">{g.name}</span>
              <span className="text-[10px] text-muted">{g.live ? "Live now" : "Coming soon"}</span>
            </li>
          ))}
        </ul>
      </section>
      <p className="mt-6 text-center text-[10px] uppercase tracking-[0.3em] text-muted">Nigerian childhood lives on</p>
    </Shell>
  );
}
