"use client";

import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { challengesGone, useChallengesGone } from "@/lib/challenges";
import { api } from "@/lib/api";
import { gameApi } from "@/lib/game-api";
import { useLobbyEvents } from "@/lib/realtime";
import { useSession } from "@/lib/session";
import { sfx } from "@/lib/sound";
import type { ChallengeView } from "@/lib/types";
import { Avatar } from "./Avatar";
import { useDialogFocus } from "@/lib/focus";

import { palette } from "@/lib/palette";
type RoomInvite = { from: string; fromName: string; fromAvatarId?: string | null; roomCode: string; roomName: string; players?: number };
type Invite =
  | { kind: "challenge"; key: string; c: ChallengeView; total: number }
  | { kind: "room"; key: string; r: RoomInvite };

const clock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/**
 * A challenge or a room invite takes over the screen, wherever the player is (mounted once in the Shell): who sent it, the match or
 * room, a ring counting down to a challenge's expiry, Accept / Join and Not now. Several at once queue up behind the first. Pending
 * challenges are picked up on load too, so one sent while the page was closed still shows.
 */
export function InviteTakeover() {
  const router = useRouter();
  const pathname = usePathname();
  const signedIn = useSession((s) => !!s.refreshToken);
  const [queue, setQueue] = useState<Invite[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const acceptRef = useRef<HTMLButtonElement>(null);

  const add = (inv: Invite) => {
    setQueue((q) => (q.some((x) => x.key === inv.key) ? q : [...q, inv]));
    sfx("notify");
    try {
      navigator.vibrate?.([0, 120, 60, 120]);
    } catch {
      /* not on this device */
    }
  };

  // Challenges declined elsewhere (the home list) or withdrawn by their sender leave the queue too.
  const forget = useCallback((ids: string[]) => setQueue((q) => q.filter((x) => x.kind !== "challenge" || !ids.includes(x.c.id))), []);
  useChallengesGone(forget);

  useLobbyEvents((type, payload) => {
    if (type === "ChallengeReceived") {
      const c = payload as ChallengeView;
      // A new challenge from someone replaces their last one: one per rival in the queue.
      setQueue((q) => q.filter((x) => x.kind !== "challenge" || x.c.challengerId !== c.challengerId));
      add({ kind: "challenge", key: `c:${c.id}`, c, total: Math.max(1, Date.parse(c.expiresAt) - Date.now()) });
    }
    if (type === "ChallengeWithdrawn") challengesGone([(payload as { challengeId: string }).challengeId]);
    if (type === "RoomInvite") {
      const r = payload as RoomInvite;
      add({ kind: "room", key: `r:${r.roomCode}:${r.from}`, r });
    }
  });

  // Challenges sent while the page was closed.
  useEffect(() => {
    if (!signedIn) return;
    api
      .incomingChallenges()
      .then((list) =>
        setQueue((q) => [
          ...q,
          ...list
            .filter((c) => c.status === "Pending" && Date.parse(c.expiresAt) > Date.now() && !q.some((x) => x.key === `c:${c.id}`))
            .map((c) => ({ kind: "challenge" as const, key: `c:${c.id}`, c, total: Math.max(1, Date.parse(c.expiresAt) - Date.now()) })),
        ]),
      )
      .catch(() => undefined);
  }, [signedIn]);

  // Expired challenges, and invites to the room you're already in, drop out; the countdown ticks while one is up. Nothing covers a
  // live match: invites wait until it's over.
  const live = queue.filter((x) => (x.kind === "challenge" ? Date.parse(x.c.expiresAt) > now : pathname !== `/room/${x.r.roomCode}`));
  const first = pathname.startsWith("/match/") ? undefined : live[0];
  const showing = !!first;
  useEffect(() => {
    if (!showing) return;
    const t = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(t);
  }, [showing]);
  // Focus stays in the takeover while it's up and goes back where it was afterwards; Accept gets it first.
  const box = useRef<HTMLDivElement>(null);
  useDialogFocus(showing, box);
  useEffect(() => {
    acceptRef.current?.focus();
  }, [first?.key]);

  if (!first) return null;

  const drop = () => {
    setError(null);
    setQueue((q) => q.filter((x) => x.key !== first.key));
  };
  async function accept() {
    if (!first || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (first.kind === "challenge") {
        const env = await api.acceptChallenge(first.c.id);
        drop();
        router.push(`/match/${env.match.matchId}`);
      } else {
        drop();
        router.push(`/room/${first.r.roomCode}`);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "That invite isn't open any more.");
    } finally {
      setBusy(false);
    }
  }
  function notNow() {
    if (!first) return;
    // Declined either way, so nobody is left waiting: the challenger hears it, and the room shows it.
    if (first.kind === "challenge") {
      void api.declineChallenge(first.c.id).catch(() => undefined);
      challengesGone([first.c.id]);
    } else {
      void gameApi.declineRoomInvite(first.r.roomCode).catch(() => undefined);
    }
    drop();
  }

  const challenge = first.kind === "challenge" ? first.c : null;
  const room = first.kind === "room" ? first.r : null;
  const left = challenge ? Date.parse(challenge.expiresAt) - now : 0;
  const share = first.kind === "challenge" ? Math.max(0, Math.min(1, left / first.total)) : 1;
  const name = challenge ? challenge.challengerName : room!.fromName;
  const avatarId = (challenge ? challenge.challengerAvatarId : room!.fromAvatarId) ?? "avatar-1";
  const ring = challenge ? palette.yellow : palette.greenGlow;
  const more = live.length - 1;

  return (
    <div
      className="fixed inset-0 z-(--z-takeover) flex items-center justify-center bg-[radial-gradient(circle_at_50%_40%,rgba(246,199,68,.18),rgba(5,8,20,.88)_60%)] p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="invite-title"
      ref={box}
      tabIndex={-1}
      onKeyDown={(e) => e.key === "Escape" && notNow()}
    >
      <section key={first.key} className="anim-bounce-in relative w-full max-w-sm overflow-hidden rounded-[30px] bg-gradient-to-b from-[#1b2458] to-[#0c1130] px-5 pb-5 pt-7 text-center shadow-[0_0_0_3px_var(--color-yellow),0_30px_60px_rgba(0,0,0,.6)]">
        <div className="kente-strip absolute inset-x-0 top-0" aria-hidden />
        <p className="eyebrow !tracking-[0.24em]">{challenge ? "Challenge" : "Room invite"}</p>
        <h2 id="invite-title" className="title-3d mt-2 font-display text-[2rem] leading-none text-yellow">
          {challenge ? "YOU'VE BEEN CHALLENGED!" : "YOU'RE INVITED!"}
        </h2>
        <div className="mx-auto mt-5 h-[118px] w-[118px] rounded-full p-[5px]" style={{ background: `conic-gradient(${ring} 0 ${share * 100}%, rgba(255,255,255,.12) ${share * 100}% 100%)` }} aria-hidden>
          <div className="h-full w-full overflow-hidden rounded-full border-4 border-[#0c1130]">
            <Avatar id={avatarId} name={name} size={100} />
          </div>
        </div>
        <div className="heading mt-3 truncate text-[1.6rem] leading-tight">{name}</div>
        <p className="text-sm font-bold text-cream/90">{challenge ? "wants a 1v1 at the table" : "invited you to their room"}</p>
        <div className="mt-3 flex flex-wrap justify-center gap-1.5">
          {challenge ? (
            <>
              <span className="chip">First to {challenge.scoreTarget}</span>
              <span className="chip">{challenge.useAuction ? "Auction on" : "No auction"}</span>
              <span className="chip">{challenge.ranked ? "Ranked" : "Casual"}</span>
            </>
          ) : (
            <>
              <span className="chip">{room!.roomName}</span>
              {room!.players ? <span className="chip">{room!.players} {room!.players === 1 ? "player" : "players"} in</span> : null}
              <span className="chip">Code {room!.roomCode}</span>
            </>
          )}
        </div>
        {challenge && (
          <p className="mt-3 text-xs font-black text-muted" aria-live="off">
            Expires in <b className="text-yellow">{clock(left)}</b>
          </p>
        )}
        {error && <p className="mt-3 rounded-xl bg-coral/15 px-3 py-2 text-xs font-bold text-coral">{error}</p>}
        <div className="mt-5 flex flex-col gap-2.5">
          <button ref={acceptRef} className="btn3d w-full !min-h-[3.6rem] font-display !text-2xl" disabled={busy} onClick={() => void accept()} data-sfx="open">
            {busy ? "Joining…" : challenge ? "Accept" : "Join room"}
          </button>
          <button className="rounded-2xl bg-white/[0.08] py-3 text-[15px] font-black text-cream transition hover:bg-white/[0.14]" onClick={notNow} data-sfx="close">
            Not now
          </button>
        </div>
        {more > 0 && (
          <span className="mt-3 inline-block rounded-full bg-coral/20 px-3 py-1 text-xs font-black text-coral">
            +{more} more {more === 1 ? "invite" : "invites"} waiting
          </span>
        )}
      </section>
    </div>
  );
}
