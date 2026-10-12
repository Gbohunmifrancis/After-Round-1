"use client";

/* eslint-disable @next/next/no-img-element */
import { useEffect, useState } from "react";
import { Confetti } from "./Confetti";
import { Modal } from "./Modal";
import { refreshBalance } from "@/lib/api";
import { contentUrl } from "@/lib/game-api";
import { API_URL, authFetch } from "@/lib/http";
import { useLobbyEvents } from "@/lib/realtime";
import { sfx } from "@/lib/sound";
import { useSession } from "@/lib/session";
import type { NoticeView } from "@/lib/types";

/** Notices are checked once per app load (and again when the player changes): opening the app is when they are shown. */
let checkedFor: string | null = null;

async function call<T>(path: string, init?: RequestInit): Promise<T | null> {
  try {
    const res = await authFetch(`${API_URL}/api/v1${path}`, { ...init, headers: { "content-type": "application/json" }, cache: "no-store" });
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

/** Good news gets confetti; take-backs and a league drop don't. */
const good = (n: NoticeView) => n.kind !== "take_back" && n.kind !== "coins_removed" && n.kind !== "league_down";

/**
 * "You received …" / "… was removed": gifts and take-backs from the team, coins granted or removed, role changes and the 7-day
 * streak unlock. Shown the moment it happens when the app is open (the server pushes a "Notice"), otherwise the next time the player
 * opens the app; then acknowledged so they don't come back.
 */
export function Notices() {
  const playerId = useSession((s) => s.player?.id);
  const [notices, setNotices] = useState<NoticeView[]>([]);
  const [burst, setBurst] = useState<number | null>(null);

  const load = () =>
    call<NoticeView[]>("/me/notices").then((list) => {
      if (!list?.length) return;
      setNotices(list);
      if (list.some(good)) {
        setBurst(Date.now());
        sfx("chest");
      } else sfx("notify");
      // Coins, items or the role changed: refresh the wallet and the profile.
      refreshBalance().catch(() => undefined);
    });

  useEffect(() => {
    if (!playerId || checkedFor === playerId) return;
    // Once per app load: no cancellation on cleanup (a dev-mode double effect would otherwise drop the only fetch).
    checkedFor = playerId;
    void load();
  }, [playerId]);

  // An admin changed something on this account just now: show it at once.
  useLobbyEvents((type) => {
    if (type === "Notice") void load();
  });

  if (!notices.length) return null;

  const close = () => {
    const ids = notices.map((n) => n.id);
    setNotices([]);
    void call("/me/notices/ack", { method: "POST", body: JSON.stringify({ ids }) });
  };

  return (
    <>
      <Confetti fireKey={burst} count={80} />
      <Modal
        open
        onClose={close}
        tone="wood"
        title={
          <div>
            <span className="eyebrow !text-cream/70">From the After Round 1 team</span>
            <h2 className="title-3d gold text-3xl">{notices.length === 1 ? "News for you" : `${notices.length} updates`}</h2>
          </div>
        }
      >
        <ul className="space-y-2">
          {notices.map((n) => {
            const art = n.itemArt ? contentUrl(n.itemArt) : null;
            return (
              <li key={n.id} className="wood-tile flex items-center gap-3 p-2.5">
                <span className={`flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-2xl ${good(n) ? "bg-green/25" : "bg-coral/20"}`}>
                  {art ? (
                    <img src={art} alt="" className={`h-full w-full object-cover ${good(n) ? "" : "opacity-60 grayscale"}`} />
                  ) : n.coins ? (
                    <i className="coin" style={{ ["--s" as string]: "2rem" }} />
                  ) : (
                    <span className="text-2xl">🎁</span>
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className={`heading block leading-tight ${good(n) ? "text-yellow" : "text-cream"}`}>{n.title}</span>
                  {n.body && <span className="mt-0.5 block text-xs font-bold text-cream/80">{n.body}</span>}
                </span>
              </li>
            );
          })}
        </ul>
        <button className="btn3d yellow mt-4 w-full" onClick={close}>
          Nice one
        </button>
      </Modal>
    </>
  );
}
