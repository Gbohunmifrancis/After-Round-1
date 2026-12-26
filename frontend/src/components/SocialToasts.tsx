"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef, useState } from "react";
import { Avatar } from "./Avatar";
import { toAnnounce, type ArrivalsPayload } from "@/lib/arrivals";
import type { FriendEventPayload } from "@/lib/game-api";
import { useLobbyEvents, type LobbyTopic } from "@/lib/realtime";
import { usePrefs, useSession } from "@/lib/session";
import { sfx } from "@/lib/sound";

interface Toast {
  id: number;
  kind: "online" | "request" | "accepted" | "arrival";
  p: FriendEventPayload;
  /** Arrivals: how many more people came online with them. */
  more?: number;
  others?: string[];
}

const TEXT: Record<Toast["kind"], (t: Toast) => string> = {
  online: (t) => `Your friend ${t.p.displayName} is online`,
  request: (t) => `${t.p.displayName} wants to be friends`,
  accepted: (t) => `${t.p.displayName} accepted your friend request`,
  arrival: (t) => {
    const others = (t.others?.length ?? 0) + (t.more ?? 0);
    return others > 0 ? `${t.p.displayName} and ${others} other${others === 1 ? "" : "s"} just came online` : `${t.p.displayName} just came online`;
  },
};

const WATCH: LobbyTopic[] = ["arrivals"];
const NONE: LobbyTopic[] = [];

/**
 * Short popups with a sound: a friend comes online, sends a request, or accepts yours; and anybody coming online (batched by the
 * server every few seconds; players can switch those off in Settings). Shown on every page except a live match (where they would
 * only distract); each disappears after a few seconds and taps through to the players list, where you can challenge them.
 */
export function SocialToasts() {
  const pathname = usePathname();
  const arrivalsOn = usePrefs((s) => s.arrivals);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const seq = useRef(0);
  // A friend's own popup wins over the general "came online" one for the same person.
  const friendSeen = useRef(new Map<string, number>());

  const show = (t: Omit<Toast, "id">, ms: number) => {
    const id = ++seq.current;
    sfx(t.kind === "arrival" ? "online" : "notify");
    setToasts((list) => [...list.slice(-2), { ...t, id }]);
    setTimeout(() => setToasts((list) => list.filter((x) => x.id !== id)), ms);
  };

  useLobbyEvents(
    (type, payload) => {
      if (pathname.startsWith("/match")) return;
      if (type === "PlayersOnline") {
        const batch = payload as ArrivalsPayload;
        const now = Date.now();
        const people = toAnnounce(batch, useSession.getState().player?.id, (id) => now - (friendSeen.current.get(id) ?? 0) <= 15_000);
        if (people.length === 0) return;
        show({ kind: "arrival", p: people[0], others: people.slice(1).map((p) => p.displayName), more: batch.more }, 4200);
        return;
      }
      const kind = type === "FriendOnline" ? "online" : type === "FriendRequest" ? "request" : type === "FriendAccepted" ? "accepted" : null;
      if (!kind) return;
      const p = payload as FriendEventPayload;
      if (kind === "online") friendSeen.current.set(p.playerId, Date.now());
      show({ kind, p }, kind === "online" ? 4200 : 6000);
    },
    arrivalsOn ? WATCH : NONE,
  );

  if (toasts.length === 0) return null;
  return (
    <ul className="pointer-events-none fixed inset-x-0 top-[calc(env(safe-area-inset-top)+0.6rem)] z-(--z-toast) mx-auto flex w-full max-w-md flex-col items-center gap-1.5 px-3" aria-live="polite">
      {toasts.map((t) => (
        <li key={t.id} className="anim-bounce-in pointer-events-auto w-full">
          <Link
            href={t.kind === "request" || t.kind === "accepted" ? "/players?tab=friends" : "/players"}
            className={`flex items-center gap-2.5 rounded-2xl px-3 py-2 text-ink shadow-[0_0_0_2px_var(--color-yellow),0_8px_20px_rgba(0,0,0,.5)] ${t.kind === "arrival" ? "bg-gradient-to-b from-[#ffe27a] to-yellow-deep" : "bg-gradient-to-b from-green to-green-deep"}`}
          >
            <span className="relative">
              <Avatar id={t.p.avatarId} name={t.p.displayName} size={34} />
              {(t.kind === "online" || t.kind === "arrival") && <span className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-green-deep bg-green-glow" aria-hidden />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-black">{TEXT[t.kind](t)}</span>
              {t.p.username && <span className="block truncate text-[11px] font-bold opacity-75">@{t.p.username}</span>}
            </span>
            <span className="shrink-0 rounded-full bg-ink/20 px-2 py-0.5 text-[11px] font-black">{t.kind === "request" ? "View" : t.kind === "accepted" ? "Friends" : "Challenge"}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
