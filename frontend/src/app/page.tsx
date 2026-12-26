"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { DailyChest } from "@/components/DailyChest";
import { GetTheApp } from "@/components/GetTheApp";
import { DailyHunt } from "@/components/DailyHunt";
import { Spotlight } from "@/components/Spotlight";
import { InstallPrompt } from "@/components/InstallPrompt";
import { useInVatar } from "@/lib/vatar";
import { useInPlaygama } from "@/lib/playgama";
import { LagosLeagueCard } from "@/components/LagosLeague";
import { LagosOnline, LagosToday } from "@/components/LagosHome";
import { Icon } from "@/components/Icon";
import { Logo } from "@/components/Logo";
import { Modal } from "@/components/Modal";
import { PlayerItems, mergePresence, useChallenge } from "@/components/Players";
import { Shell } from "@/components/Shell";
import { WhatsNew } from "@/components/WhatsNew";
import { api } from "@/lib/api";
import { gameApi } from "@/lib/game-api";
import { useLobbyEvents, type LobbyTopic, type PresenceBatch } from "@/lib/realtime";
import { sfx } from "@/lib/sound";
import { useLite } from "@/lib/lite";
import { useAfterIdle } from "@/lib/idle";
import { usePrefs, useSession } from "@/lib/session";
import type { ChallengeView, PresenceView } from "@/lib/types";
import { useBusy } from "@/lib/busy";
import { challengesGone, useChallengesGone } from "@/lib/challenges";

import { CloseButton } from "@/components/CloseButton";
const LobbyScene = dynamic(() => import("@/three/LobbyScene"), { ssr: false });
/** The "who's around" panel follows presence live while the home page is open. */
const LOBBY_TOPICS: LobbyTopic[] = ["presence"];

export default function HomePage() {
  const router = useRouter();
  const player = useSession((s) => s.player);
  const reduced = usePrefs((s) => s.reducedMotion);
  const lite = useLite();
  const idle = useAfterIdle();
  const vatar = useInVatar();
  const pg = useInPlaygama();
  const [joinOpen, setJoinOpen] = useState(false);
  const [code, setCode] = useState("");
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [incoming, setIncoming] = useState<ChallengeView[]>([]);
  // Declined here or in the invite popup, or withdrawn by the sender: gone from the list.
  const dropIncoming = useCallback((ids: string[]) => setIncoming((l) => l.filter((x) => !ids.includes(x.id))), []);
  useChallengesGone(dropIncoming);
  const [toast, setToast] = useState<string | null>(null);
  // Every friend (any status): the strip shows whoever is online right now, so a friend who comes online appears by themself.
  const [friends, setFriends] = useState<PresenceView[] | null>(null);
  const friendsOnline = friends?.filter((p) => p.status !== "Offline") ?? null;
  // Friend requests waiting for me: a friend only shows here once the request is accepted.
  const [requests, setRequests] = useState(0);
  const [roomInvite, setRoomInvite] = useState<{ fromName: string; roomCode: string; roomName: string } | null>(null);
  // Everybody online right now (people only), a page at a time, kept live by presence pushes.
  const [online, setOnline] = useState<PresenceView[] | null>(null);
  const [onlineTotal, setOnlineTotal] = useState(0);
  const [onlinePage, setOnlinePage] = useState(1);
  const { challenge, sent, busy } = useChallenge();

  useEffect(() => {
    if (!player) return;
    api.incomingChallenges().then(setIncoming).catch(() => undefined);
  }, [player]);

  // Friends: loaded on open, kept live by presence pushes, and re-read every 30 s and when the app comes back to the foreground
  // (a push can be missed while the phone sleeps).
  useEffect(() => {
    if (!player) return;
    let alive = true;
    const load = () =>
      gameApi
        .friends()
        .then((f) => {
          if (!alive) return;
          setFriends(f.friends);
          setRequests(f.incoming.length);
        })
        .catch(() => alive && setFriends((cur) => cur ?? []));
    load();
    const timer = setInterval(load, 30_000);
    const onVisible = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [player]);

  useEffect(() => {
    if (!player) return;
    let alive = true;
    const load = () =>
      gameApi
        .directory({ status: "online", take: 24 * onlinePage })
        .then((d) => {
          if (!alive) return;
          setOnline(d.players.filter((p) => !p.isBot && p.playerId !== player.id));
          setOnlineTotal(d.online);
        })
        .catch(() => alive && setOnline((cur) => cur ?? []));
    load();
    const timer = setInterval(load, 30_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [player, onlinePage]);

  // The side menu's "Join with code" lands here with ?join=1 (also when already on home: it listens for the URL change).
  useEffect(() => {
    const check = () => {
      if (new URLSearchParams(window.location.search).get("join") !== "1") return;
      window.history.replaceState(null, "", "/");
      setJoinOpen(true);
    };
    const t = setTimeout(check, 0);
    window.addEventListener("popstate", check);
    return () => {
      clearTimeout(t);
      window.removeEventListener("popstate", check);
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2200);
    return () => clearTimeout(t);
  }, [toast]);

  useLobbyEvents((type, payload) => {
    if (type === "ChallengeReceived") {
      sfx("notify");
      const c = payload as ChallengeView;
      // A new challenge from someone replaces their last one (the server cancels it too): one card per rival, never a pile.
      setIncoming((list) => [c, ...list.filter((x) => x.id !== c.id && x.challengerId !== c.challengerId)]);
    }
    if (type === "ChallengeAccepted" || type === "MatchFound") router.push(`/match/${(payload as { matchId: string }).matchId}`);
    if (type === "PresenceBatch") {
      const batch = payload as PresenceBatch;
      // Somebody coming online, going into a match or leaving: update the online list.
      setOnline((cur) => {
        if (!cur) return cur;
        let list = cur;
        for (const p of batch.players) {
          if (p.isBot || p.playerId === player?.id) continue;
          if (p.status === "Offline") list = list.filter((x) => x.playerId !== p.playerId);
          else list = mergePresence(list, p, true);
        }
        return list;
      });
      // A friend coming online, going into a match or leaving: update their row (the strip shows the online ones).
      setFriends((cur) => {
        if (!cur) return cur;
        let list = cur;
        for (const p of batch.players) {
          if (list.some((f) => f.playerId === p.playerId)) list = mergePresence(list, p, true);
        }
        return list;
      });
    }
    if (type === "FriendOnline" || type === "FriendAccepted" || type === "FriendRequest") {
      gameApi
        .friends()
        .then((f) => {
          setFriends(f.friends);
          setRequests(f.incoming.length);
        })
        .catch(() => undefined);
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

  const [accepting, runAccept] = useBusy();
  const accept = (c: ChallengeView) =>
    runAccept(async () => {
    try {
      const env = await api.acceptChallenge(c.id);
      router.push(`/match/${env.match.matchId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not accept.");
    }
    });


  return (
    <Shell hud>
      <h1 className="sr-only">After Round 1</h1>
      {/* A one-time "New!" card for a feature that just shipped (today: chat at the table). */}
      <WhatsNew />
      {/* Hero with live 3D backdrop */}
      {/* Shorter on short screens and inside a Vatar world's frame, so Play Now and today's row are above the bottom bar on first view. */}
      <section className={`relative -mx-4 overflow-hidden ${vatar ? "h-[min(190px,25dvh)]" : "h-[min(330px,36dvh)]"}`}>
        {/* Lite mode: no 3D backdrop (its engine is never downloaded); otherwise it loads once the page is idle. */}
        {!lite && idle && <LobbyScene className="absolute inset-0" reducedMotion={reduced} board={false} hands={4} />}
        <Spotlight low={vatar} />
        <div className="absolute left-2 top-4">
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
          <span className="label-shadow block leading-none">Play now</span>
          <span className="sub">Jump into a game</span>
        </span>
        <span className="ml-auto mr-1 text-3xl" aria-hidden>
          ✋
        </span>
      </Link>

      {vatar ? (
        // Lagos Life: the rooms are a slim second row, so Play now is the one big thing to tap.
        <div className="mt-3 grid grid-cols-2 gap-2">
          <Link href="/room/new" className="btn3d yellow sm !h-11 gap-2 text-[15px]">
            <Icon name="users" size={18} /> Create room
          </Link>
          <button className="btn3d blue sm !h-11 gap-2 text-[15px]" data-sfx="open" onClick={() => setJoinOpen(true)}>
            <Icon name="grid" size={18} /> Join code
          </button>
        </div>
      ) : (
      <div className="mt-4 grid grid-cols-2 gap-3">
        <Link href="/room/new" className="btn3d yellow !h-auto flex-col !items-start !py-3 text-left">
          <Icon name="users" size={26} />
          <span className="block leading-none">Create a room</span>
          <span className="sub">Host a game</span>
        </Link>
        <button className="btn3d blue !h-auto flex-col !items-start !py-3 text-left" data-sfx="open" onClick={() => setJoinOpen(true)}>
          <Icon name="grid" size={26} />
          <span className="block leading-none">Join with a code</span>
          <span className="sub">Enter a room code</span>
        </button>
      </div>
      )}

      {!vatar && !pg && <InstallPrompt />}
      {/* Lagos Life: today's missions and the Crown of Lagos race; the weekly league is for everyone. */}
      {/* Lagos Life: the tournament, missions, league and crown as one swipeable row; everyone else keeps the league card. */}
      {vatar ? <LagosToday /> : <LagosLeagueCard />}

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
              <button className="btn3d sm" onClick={() => accept(c)} disabled={accepting} aria-busy={accepting}>
                Accept
              </button>
              <button className="icon-btn !h-9 !w-9" aria-label="Decline" onClick={() => {
                  // Off every screen straight away (with anything else this rival sent); the server is told in the background.
                  const ids = incoming.filter((x) => x.challengerId === c.challengerId).map((x) => x.id);
                  challengesGone(ids);
                  for (const id of ids) void api.declineChallenge(id).catch(() => undefined);
                }}>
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
          <CloseButton onClick={() => setRoomInvite(null)} label="Dismiss" />
        </section>
      )}

      {vatar ? (
        <LagosOnline online={online} friends={friendsOnline} total={onlineTotal} me={player?.id} onChallenge={challenge} sent={sent} busy={busy} />
      ) : (
      <>
      <section className="mt-5" aria-label="Friends online">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="heading flex items-center gap-2 text-lg tracking-wide">
            FRIENDS ONLINE
            <span className="chip !py-0.5 !text-green-glow">
              <span className="h-2 w-2 rounded-full bg-green-glow shadow-[0_0_6px_var(--color-green-glow)]" aria-hidden /> {friendsOnline?.length ?? "…"}
            </span>
          </h2>
          <span className="flex items-center gap-2">
            {requests > 0 && (
              <Link href="/players?tab=friends" className="chip !border-0 !bg-coral !py-0.5 !text-ink">
                {requests} request{requests === 1 ? "" : "s"}
              </Link>
            )}
            <Link href="/players" className="text-xs font-black text-green-glow">
              All players ›
            </Link>
          </span>
        </div>
        {friendsOnline && friendsOnline.length > 0 ? (
          <ul className="space-y-2">
            <PlayerItems players={friendsOnline.slice(0, 4)} me={player?.id} onChallenge={challenge} sent={sent} busy={busy} />
          </ul>
        ) : (
          friendsOnline && (
            <Link href="/players?tab=find" className="panel flat flex items-center gap-3 p-3 text-sm">
              <span className="text-2xl" aria-hidden>
                🤝
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-black">No friends online</span>
                <span className="block text-xs text-muted">Find people by @username and add them</span>
              </span>
              <Icon name="plus" size={18} className="text-green-glow" />
            </Link>
          )
        )}
      </section>
      <section className="mt-5" aria-label="Everyone online">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="heading flex items-center gap-2 text-lg tracking-wide">
            ONLINE NOW
            <span className="chip !py-0.5 !text-green-glow">
              <span className="h-2 w-2 rounded-full bg-green-glow shadow-[0_0_6px_var(--color-green-glow)]" aria-hidden /> {online ? Math.max(onlineTotal - 1, online.length) : "…"}
            </span>
          </h2>
          <Link href="/players" className="text-xs font-black text-green-glow">
            Find players ›
          </Link>
        </div>
        {online && online.length > 0 ? (
          <>
            <ul className="space-y-2">
              <PlayerItems players={online} me={player?.id} onChallenge={challenge} sent={sent} busy={busy} />
            </ul>
            {online.length >= 24 * onlinePage && (
              <button className="btn3d sm dark mt-2 w-full" onClick={() => setOnlinePage((n) => n + 1)}>
                Show more players
              </button>
            )}
          </>
        ) : (
          online && (
            <p className="panel flat p-3 text-sm font-bold text-cream/70">
              Nobody else is online right now. Play the computer, or invite a friend with a room code.
            </p>
          )
        )}
      </section>
      </>
      )}

      <DailyHunt />
      <p className="marker mt-4 text-center text-sm text-cream/60">Nigerian childhood lives on</p>

      <GetTheApp className="mt-6" />

      <Modal open={joinOpen} onClose={() => setJoinOpen(false)} title={<h2 className="title-3d text-3xl">Join with a code</h2>}>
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
          {error && (
            <p role="alert" className="mt-2 text-sm font-bold text-coral">
              {error}
            </p>
          )}
          <button className="btn3d mt-4 w-full" disabled={joining || code.length < 4}>
            {joining ? "Joining…" : "Abeg join room"}
          </button>
        </form>
      </Modal>

      {toast && <div className="anim-pop fixed inset-x-0 bottom-28 z-50 mx-auto w-fit rounded-xl bg-yellow px-4 py-2 text-sm font-black text-ink shadow-lg">{toast}</div>}
    </Shell>
  );
}
