"use client";

/* eslint-disable @next/next/no-img-element */
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Avatar } from "@/components/Avatar";
import { DailyChest } from "@/components/DailyChest";
import { Icon } from "@/components/Icon";
import { Logo } from "@/components/Logo";
import { Modal } from "@/components/Modal";
import { PlayerRow, mergePresence, useChallenge } from "@/components/Players";
import { Shell } from "@/components/Shell";
import { StoryHomeCard } from "@/components/story/StoryHomeCard";
import { Tilt } from "@/components/Tilt";
import { api } from "@/lib/api";
import { gameApi } from "@/lib/game-api";
import { characters, featuredRoomArt, games } from "@/lib/assets";
import { useLobbyEvents, type LobbyTopic, type PresenceBatch } from "@/lib/realtime";
import { sfx } from "@/lib/sound";
import { usePrefs, useSession } from "@/lib/session";
import type { ChallengeView, PresenceView, RoomView } from "@/lib/types";

const LobbyScene = dynamic(() => import("@/three/LobbyScene"), { ssr: false });
/** The "who's around" panel follows presence live while the home page is open. */
const LOBBY_TOPICS: LobbyTopic[] = ["presence"];

export default function HomePage() {
  const router = useRouter();
  const player = useSession((s) => s.player);
  const reduced = usePrefs((s) => s.reducedMotion);
  const [rooms, setRooms] = useState<RoomView[]>([]);
  const [joinOpen, setJoinOpen] = useState(false);
  const [code, setCode] = useState("");
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [incoming, setIncoming] = useState<ChallengeView[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const [around, setAround] = useState<{ players: PresenceView[]; online: number } | null>(null);
  const [roomInvite, setRoomInvite] = useState<{ fromName: string; roomCode: string; roomName: string } | null>(null);
  const { challenge, sent, busy } = useChallenge();

  useEffect(() => {
    if (!player) return;
    api.rooms().then(setRooms).catch(() => undefined);
    api.incomingChallenges().then(setIncoming).catch(() => undefined);
    gameApi
      .directory({ status: "online", take: 12 })
      .then((d) => setAround({ players: d.players, online: d.online }))
      .catch(() => undefined);
  }, [player]);
  const aroundBots = around?.players.filter((p) => p.isBot) ?? [];

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2200);
    return () => clearTimeout(t);
  }, [toast]);

  useLobbyEvents((type, payload) => {
    if (type === "ChallengeReceived") {
      sfx("notify");
      setIncoming((list) => [payload as ChallengeView, ...list.filter((c) => c.id !== (payload as ChallengeView).id)]);
    }
    if (type === "ChallengeAccepted" || type === "MatchFound") router.push(`/match/${(payload as { matchId: string }).matchId}`);
    if (type === "PresenceBatch") {
      const batch = payload as PresenceBatch;
      setAround((cur) => {
        if (!cur) return cur;
        // Oldest change first, so the most recent ends up on top.
        let players = cur.players;
        for (const p of [...batch.players].reverse()) {
          if (p.playerId !== player?.id) players = mergePresence(players, p, false);
        }
        // The server's count includes this player (online while connected); the directory leaves them out.
        return { players, online: Math.max(0, batch.online - 1) };
      });
    }
    if (type === "RoomInvite") {
      sfx("notify");
      setRoomInvite(payload as { fromName: string; roomCode: string; roomName: string });
    }
  }, LOBBY_TOPICS);

  async function join(e: React.FormEvent) {
    e.preventDefault();
    if (code.trim().length < 4) return;
    setJoining(true);
    setError(null);
    try {
      const room = await api.joinRoom(code.trim().toUpperCase());
      sfx("whoosh");
      router.push(room.matchId ? `/match/${room.matchId}` : `/room/${room.code}`);
    } catch (err) {
      sfx("error");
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
    <Shell hud>
      {/* Hero with live 3D backdrop */}
      <section className="relative -mx-4 h-[300px] overflow-hidden">
        <LobbyScene className="absolute inset-0" reducedMotion={reduced} board={false} hands={4} />
        <img src={characters.conductor} alt="Danfo conductor waving you in" className="absolute -right-4 bottom-0 h-[290px] w-auto object-contain" style={{ maskImage: "radial-gradient(ellipse 70% 75% at 60% 45%, #000 55%, transparent 80%)" }} />
        <div className="absolute left-4 top-6">
          <p className="marker mb-2 -rotate-6 text-sm leading-tight text-cream/85">
            Same games.
            <br />
            Bigger vibes.
          </p>
          <Logo size="md" />
        </div>
        <div className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-[#10163a] to-transparent" />
      </section>

      <Link href="/play" className="btn3d xl relative z-10 -mt-6 w-full justify-start !pl-5 text-left">
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-white/25 shadow-inner">
          <svg viewBox="0 0 24 24" width="26" height="26" fill="#fff" aria-hidden>
            <path d="M7 4.5v15l12-7.5z" />
          </svg>
        </span>
        <span>
          <span className="label-shadow block leading-none">Play Now</span>
          <span className="sub">Jump into a game</span>
        </span>
        <span className="ml-auto mr-1 text-3xl" aria-hidden>
          ✋
        </span>
      </Link>

      <div className="mt-4 grid grid-cols-2 gap-3">
        <Link href="/room/new" className="btn3d yellow !h-auto flex-col !items-start !py-3 text-left">
          <Icon name="users" size={26} />
          <span className="block leading-none">Create Room</span>
          <span className="sub">Host a game</span>
        </Link>
        <button className="btn3d blue !h-auto flex-col !items-start !py-3 text-left" data-sfx="open" onClick={() => setJoinOpen(true)}>
          <Icon name="grid" size={26} />
          <span className="block leading-none">Join with Code</span>
          <span className="sub">Enter a room code</span>
        </button>
      </div>

      <StoryHomeCard />

      <DailyChest />

      {incoming.length > 0 && (
        <section className="mt-5">
          <h2 className="eyebrow mb-2">Challenges for you</h2>
          {incoming.map((c) => (
            <div key={c.id} className="panel flat anim-bounce-in mb-2 flex items-center gap-3 p-3">
              <span className="text-3xl" aria-hidden>
                ⚔️
              </span>
              <div className="min-w-0 flex-1">
                <div className="heading truncate">{c.challengerName} challenged you</div>
                <div className="text-xs text-muted">
                  First to {c.scoreTarget} · {c.useAuction ? "auction on" : "no auction"}
                </div>
              </div>
              <button className="btn3d sm" onClick={() => accept(c)}>
                Accept
              </button>
              <button className="icon-btn !h-9 !w-9" aria-label="Decline" onClick={() => api.declineChallenge(c.id).then(() => setIncoming((l) => l.filter((x) => x.id !== c.id)))}>
                <Icon name="x" size={14} />
              </button>
            </div>
          ))}
        </section>
      )}

      {roomInvite && (
        <section className="panel flat anim-bounce-in mt-5 flex items-center gap-3 p-3">
          <span className="text-3xl" aria-hidden>
            📨
          </span>
          <div className="min-w-0 flex-1">
            <div className="heading truncate">{roomInvite.fromName} invited you</div>
            <div className="truncate text-xs text-muted">
              {roomInvite.roomName} · {roomInvite.roomCode}
            </div>
          </div>
          <button className="btn3d sm" onClick={() => router.push(`/room/${roomInvite.roomCode}`)}>
            Join
          </button>
          <button className="icon-btn !h-9 !w-9" aria-label="Dismiss" onClick={() => setRoomInvite(null)}>
            <Icon name="x" size={14} />
          </button>
        </section>
      )}

      <section className="mt-5" aria-label="Who's around">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="heading flex items-center gap-2 text-lg tracking-wide">
            WHO&apos;S AROUND
            <span className="chip !py-0.5 !text-green-glow">
              <span className="h-2 w-2 rounded-full bg-green-glow shadow-[0_0_6px_#2ed38f]" aria-hidden /> {around?.online ?? "…"} online
            </span>
          </h2>
          <Link href="/players" className="text-xs font-black text-green-glow">
            See all ›
          </Link>
        </div>
        <ul className="space-y-2">
          {[...(around?.players.filter((p) => !p.isBot) ?? []).slice(0, 3), ...aroundBots.slice(0, 2)].map((p) => (
            <PlayerRow key={p.playerId} p={p} me={player?.id} onChallenge={challenge} note={sent[p.playerId]} busy={busy === p.playerId} />
          ))}
          {around && around.players.length === 0 && aroundBots.length === 0 && (
            <li className="panel flat p-3 text-center text-sm text-muted">
              Nobody else online right now. <Link href="/players" className="font-black text-green-glow">Find players ›</Link>
            </li>
          )}
        </ul>
      </section>

      <section className="mt-5">
        <div className="panel overflow-hidden">
          <div className="relative p-4 pr-36">
            <span className="chip !border-0 !bg-green !text-ink">{featured ? "Featured room" : "No open rooms"}</span>
            <h3 className="heading mt-2 text-[1.4rem] leading-tight">{featured ? featured.name : "Be the first host tonight"}</h3>
            <p className="text-sm text-muted">{featured ? `${featured.mode === "Group" ? `Group · ${featured.rounds} rounds` : `1v1 · first to ${featured.scoreTarget}`} · ${featured.players.length}/${featured.maxPlayers} players` : "Create a room and share the code with your people."}</p>
            {featured && (
              <div className="mt-2 flex -space-x-2">
                {featured.players.slice(0, 4).map((p) => (
                  <Avatar key={p.playerId} id={p.avatarId} name={p.displayName} size={34} bot={p.isBot} />
                ))}
                {featured.players.length > 4 && <span className="flex h-[34px] w-[34px] items-center justify-center rounded-full bg-ink-soft text-xs font-black">+{featured.players.length - 4}</span>}
              </div>
            )}
            <img src={featuredRoomArt} alt="" className="absolute -right-3 bottom-0 w-44" style={{ maskImage: "radial-gradient(ellipse at 55% 55%, #000 50%, transparent 75%)" }} />
          </div>
          <button
            className="btn3d coral w-full !rounded-none !rounded-b-[1.4rem]"
            onClick={() => (featured ? api.joinRoom(featured.code).then((r) => router.push(`/room/${r.code}`)).catch((e) => setError(e.message)) : router.push("/room/new"))}
          >
            {featured ? "Join Room" : "Host a Room"}
          </button>
        </div>
      </section>

      <section className="mt-6">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="heading text-lg tracking-wide">OUR GAMES</h2>
          <span className="text-xs font-black text-green-glow">More coming ›</span>
        </div>
        <ul className="scrollbar-none -mx-4 flex gap-3 overflow-x-auto px-4 pb-3 pt-1">
          {games.map((g) => (
            <li key={g.id} className="shrink-0">
              <Tilt>
                <button
                  className={`relative block h-40 w-32 overflow-hidden rounded-2xl text-left shadow-[0_6px_0_rgba(0,0,0,.35)] ${g.live ? "ring-2 ring-yellow" : ""}`}
                  data-sfx={g.live ? "select" : "error"}
                  onClick={() => (g.live ? router.push("/play") : setToast(`${g.name} is coming soon!`))}
                >
                  {g.live ? (
                    <span className="absolute inset-0 bg-gradient-to-b from-green to-green-deep">
                      <img src={g.src} alt="" className="anim-float absolute left-1/2 top-2 w-28 -translate-x-1/2" />
                      <span className="heading absolute inset-x-0 bottom-2 text-center text-base text-soft drop-shadow">{g.name}</span>
                    </span>
                  ) : (
                    <>
                      <img src={g.src} alt={g.name} className="h-full w-full object-cover" />
                      <span className="absolute inset-0 bg-ink-deep/35" />
                      <span className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full bg-ink-deep/80">
                        <Icon name="lock" size={14} />
                      </span>
                    </>
                  )}
                  {g.live && <span className="absolute left-2 top-2 rounded-full bg-coral px-2 text-[10px] font-black text-ink">LIVE</span>}
                </button>
              </Tilt>
            </li>
          ))}
        </ul>
      </section>
      <p className="marker mt-4 text-center text-sm text-cream/60">Nigerian childhood lives on</p>

      <Modal open={joinOpen} onClose={() => setJoinOpen(false)} title={<h2 className="title-3d text-3xl">Join with Code</h2>}>
        <form onSubmit={join}>
          <p className="mb-3 text-sm text-muted">Abeg enter the 6-letter room code your friend shared.</p>
          <input
            autoFocus
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6))}
            placeholder="ABC123"
            className="field !h-16 text-center font-[family-name:var(--font-heading)] !text-3xl uppercase tracking-[0.4em]"
            autoCapitalize="characters"
            aria-label="Room code"
          />
          {error && <p className="mt-2 text-sm font-bold text-coral">{error}</p>}
          <button className="btn3d mt-4 w-full" disabled={joining || code.length < 4}>
            {joining ? "Joining…" : "Abeg join room"}
          </button>
        </form>
      </Modal>

      {toast && <div className="anim-pop fixed inset-x-0 bottom-28 z-50 mx-auto w-fit rounded-xl bg-yellow px-4 py-2 text-sm font-black text-ink shadow-lg">{toast}</div>}
    </Shell>
  );
}
