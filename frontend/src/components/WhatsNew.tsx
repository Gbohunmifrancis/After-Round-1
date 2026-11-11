"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Confetti } from "./Confetti";
import { Modal } from "./Modal";
import { api } from "@/lib/api";
import { sfx } from "@/lib/sound";
import { useSession } from "@/lib/session";
import { kv } from "@/lib/kv";

/** The feature being announced: bump the key to announce the next one (each player sees each announcement once). */
const KEY = "ar1-whats-new:match-chat";

/**
 * "New!": a one-time card on the home page when a feature ships, so players who already know the game notice it. Waits until
 * nothing else is open (the daily chest, a notice, an unlock walkthrough), and never shows to a brand-new player (everything is
 * new to them). Today: chat at the table.
 */
export function WhatsNew() {
  const player = useSession((s) => (s.account?.isGuest ? null : s.player));
  const [open, setOpen] = useState(false);
  const [burst, setBurst] = useState<number | null>(null);
  const playerId = player?.id ?? null;
  const veteran = (player?.matchesPlayed ?? 0) > 0;

  useEffect(() => {
    if (!playerId || !veteran) return;
    let seen = false;
    try {
      seen = kv.getItem(KEY) === "1";
    } catch {
      // Storage blocked: show it once for this visit.
    }
    if (seen) return;
    let tries = 0;
    let t: ReturnType<typeof setTimeout>;
    // Not on top of another sheet: look again in a few seconds, for up to a minute.
    const attempt = () => {
      // A sheet that's open (the closed side menu stays in the page, inert and hidden, so it doesn't count).
      const busy = [...document.querySelectorAll('[role="dialog"]')].some((d) => !d.closest('[inert], [aria-hidden="true"]'));
      if (busy) {
        if (++tries < 12) t = setTimeout(attempt, 5000);
        return;
      }
      try {
        kv.setItem(KEY, "1");
      } catch {
        // As above.
      }
      setOpen(true);
      setBurst(Date.now());
      sfx("notify");
    };
    // Only once the server has the feature switched on: the website can go live before the server does.
    let live = true;
    api
      .me()
      .then((me) => {
        if (live && me.features?.includes("match-chat")) t = setTimeout(attempt, 2500);
      })
      .catch(() => undefined);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [playerId, veteran]);

  return (
    <Modal open={open} onClose={() => setOpen(false)} title={<h2 className="title-3d gold text-3xl leading-tight">New: table chat!</h2>}>
      <Confetti fireKey={burst} count={70} />
      <div className="anim-pop text-center">
        <div className="text-6xl" aria-hidden>
          💬
        </div>
        <p className="mt-2 text-base font-black text-cream">Talk to the people you play</p>
        <p className="mt-1 text-sm font-bold text-cream/85">Tap the chat button at the top of a match: 1v1s, group games and tournament games. One tap for quick lines like “Oya now! 🔥” and “Gbege! 😱”, or type your own.</p>
        <ul className="mx-auto mt-3 max-w-xs space-y-1 text-left text-[12px] font-bold text-cream/80">
          <li>👥 People only: bots and the computer don&apos;t chat</li>
          <li>👀 Watchers can read, only players can write</li>
          <li>🙅 No links or numbers, strong words get starred out</li>
          <li>🔕 Turn the bubbles off any time in the chat</li>
        </ul>
      </div>
      <div className="mt-4 flex gap-2">
        <button className="btn3d dark flex-1" onClick={() => setOpen(false)} data-sfx="close">
          Got it
        </button>
        <Link href="/play?people=1" className="btn3d yellow flex-[2]" onClick={() => setOpen(false)} data-sfx="open">
          Play a person
        </Link>
      </div>
    </Modal>
  );
}
