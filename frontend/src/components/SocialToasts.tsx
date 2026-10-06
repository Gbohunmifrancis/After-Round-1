"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef, useState } from "react";
import { Avatar } from "./Avatar";
import type { FriendEventPayload } from "@/lib/game-api";
import { useLobbyEvents } from "@/lib/realtime";
import { sfx } from "@/lib/sound";

interface Toast {
  id: number;
  kind: "online" | "request" | "accepted";
  p: FriendEventPayload;
}

const TEXT: Record<Toast["kind"], (name: string) => string> = {
  online: (n) => `${n} is online`,
  request: (n) => `${n} wants to be friends`,
  accepted: (n) => `${n} accepted your friend request`,
};

/**
 * Short popups for friends: one comes online, sends a request, or accepts yours. Shown on every page except a live match (where they
 * would only distract); each disappears after a few seconds and taps through to Friends.
 */
export function SocialToasts() {
  const pathname = usePathname();
  const [toasts, setToasts] = useState<Toast[]>([]);
  const seq = useRef(0);

  useLobbyEvents((type, payload) => {
    const kind = type === "FriendOnline" ? "online" : type === "FriendRequest" ? "request" : type === "FriendAccepted" ? "accepted" : null;
    if (!kind || pathname.startsWith("/match")) return;
    const id = ++seq.current;
    sfx("notify");
    setToasts((list) => [...list.slice(-2), { id, kind, p: payload as FriendEventPayload }]);
    setTimeout(() => setToasts((list) => list.filter((t) => t.id !== id)), kind === "online" ? 3500 : 6000);
  });

  if (toasts.length === 0) return null;
  return (
    <ul className="pointer-events-none fixed inset-x-0 top-[calc(env(safe-area-inset-top)+0.6rem)] z-[85] mx-auto flex w-full max-w-md flex-col items-center gap-1.5 px-3" aria-live="polite">
      {toasts.map((t) => (
        <li key={t.id} className="anim-bounce-in pointer-events-auto w-full">
          <Link
            href={t.kind === "request" ? "/players?tab=friends" : "/players?tab=friends"}
            className="flex items-center gap-2.5 rounded-2xl bg-gradient-to-b from-green to-green-deep px-3 py-2 text-ink shadow-[0_0_0_2px_#f6c744,0_8px_20px_rgba(0,0,0,.5)]"
          >
            <span className="relative">
              <Avatar id={t.p.avatarId} name={t.p.displayName} size={34} />
              {t.kind === "online" && <span className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-green-deep bg-green-glow" aria-hidden />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-black">{TEXT[t.kind](t.p.displayName)}</span>
              {t.p.username && <span className="block truncate text-[11px] font-bold opacity-75">@{t.p.username}</span>}
            </span>
            <span className="shrink-0 rounded-full bg-ink/20 px-2 py-0.5 text-[11px] font-black">{t.kind === "request" ? "View" : t.kind === "online" ? "Play" : "Friends"}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
