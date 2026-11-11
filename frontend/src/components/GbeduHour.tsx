"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Confetti } from "./Confetti";
import { Modal } from "./Modal";
import { gameApi } from "@/lib/game-api";
import { sfx } from "@/lib/sound";
import { useSession } from "@/lib/session";
import type { GbeduView } from "@/lib/types";
import { kv } from "@/lib/kv";

/** Gbedu Hour (the server's Game/GbeduHour.cs) with the server's clock: `skew` is how far this device's clock is behind it. */
export interface Gbedu {
  view: GbeduView;
  skew: number;
}

/** Today's (or the next) Gbedu Hour, for Lagos Life players; null when it's switched off or not for this player. */
export function useGbedu(enabled: boolean): Gbedu | null {
  const [state, setState] = useState<Gbedu | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const load = () =>
      gameApi
        .gbedu()
        .then((v) => live && setState(v ? { view: v, skew: Date.parse(v.serverTime) - Date.now() } : null))
        .catch(() => undefined);
    load();
    const t = setInterval(load, 5 * 60_000);
    const onVisible = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      live = false;
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [enabled]);
  return state;
}

/** Where the hour stands at device time `now`: on (with the time left) or coming (with the time until it starts). */
export function gbeduAt(g: Gbedu, now: number): { on: boolean; ms: number } {
  const at = now + g.skew;
  const start = Date.parse(g.view.startsAt);
  const end = Date.parse(g.view.endsAt);
  if (at >= start && at < end) return { on: true, ms: end - at };
  // Past this window: the next one is the same time tomorrow (the next refresh brings the real one).
  return { on: false, ms: (at >= end ? start + 86_400_000 : start) - at };
}

/** "7pm–8pm", Lagos time. */
export function gbeduHours(g: Gbedu): string {
  const f = (iso: string) =>
    new Intl.DateTimeFormat("en-NG", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Africa/Lagos" })
      .format(new Date(iso))
      .replace(":00", "")
      .replace(/\s/g, "")
      .toLowerCase();
  return `${f(g.view.startsAt)}–${f(g.view.endsAt)}`;
}

const SEEN = (playerId: string) => `ar1-gbedu-seen:${playerId}`;

/**
 * "Gbedu Hour don start!": shown once per hour to a Lagos Life player who has the app open when it starts, or opens it during the
 * hour. Never over a live match (it waits until they're back).
 */
export function GbeduAlert() {
  const playerId = useSession((s) => s.player?.id ?? null);
  const pathname = usePathname();
  const g = useGbedu(!!playerId);
  const [now, setNow] = useState(() => Date.now());
  const [open, setOpen] = useState(false);
  const [burst, setBurst] = useState<number | null>(null);
  const shownFor = useRef<string | null>(null);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);

  const state = g ? gbeduAt(g, now) : null;
  const key = g ? g.view.startsAt : null;
  useEffect(() => {
    if (!playerId || !state?.on || !key || pathname.startsWith("/match") || shownFor.current === key) return;
    let seen: string | null = null;
    try {
      seen = kv.getItem(SEEN(playerId));
    } catch {
      // Storage blocked: show it once for this visit.
    }
    shownFor.current = key;
    if (seen === key) return;
    try {
      kv.setItem(SEEN(playerId), key);
    } catch {
      // As above.
    }
    queueMicrotask(() => {
      setOpen(true);
      setBurst(Date.now());
    });
    sfx("levelUp");
  }, [playerId, state?.on, key, pathname]);

  if (!g || !state) return null;
  const minutes = Math.max(1, Math.round(state.ms / 60_000));
  return (
    <Modal open={open && state.on} onClose={() => setOpen(false)} title={<h2 className="title-3d gold text-3xl leading-tight">Gbedu Hour don start!</h2>}>
      <Confetti fireKey={burst} count={110} />
      <div className="anim-pop text-center">
        <div className="text-6xl" aria-hidden>
          🥁
        </div>
        <p className="mt-2 text-lg font-black text-cream">
          Double Round Points <span className="text-yellow">×{g.view.multiplier}</span>
        </p>
        <p className="mt-1 text-sm font-bold text-cream/85">Every game against a real person pays double for the next {minutes} minutes. Everybody is online: find a player now.</p>
        <p className="mt-1 text-[11px] font-bold text-muted">Rooms, quick matches and challenges. Not the computer or the tournament.</p>
      </div>
      <div className="mt-4 flex gap-2">
        <button className="btn3d dark flex-1" onClick={() => setOpen(false)} data-sfx="close">
          Later
        </button>
        <Link href="/play?people=1" className="btn3d yellow flex-[2]" onClick={() => setOpen(false)} data-sfx="open">
          Play a person
        </Link>
      </div>
    </Modal>
  );
}
