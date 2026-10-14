"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Avatar } from "./Avatar";
import { PLAY_URL } from "./GetTheApp";
import { Icon, type IconName } from "./Icon";
import { CreditsModal, FeedbackModal } from "./MenuExtras";
import { useInApp } from "@/lib/app-bridge";
import { useDialogFocus } from "@/lib/focus";
import { useIsGuest, useSession } from "@/lib/session";
import { useInVatar } from "@/lib/vatar";

/** Line glyphs the shared icon set doesn't have (story globe, hand, phone, speech bubble). */
function Glyph({ name, size = 19 }: { name: "globe" | "hand" | "phone" | "chat"; size?: number }) {
  const paths: Record<typeof name, ReactNode> = {
    globe: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M3 12h18M12 3c2.6 2.6 3.8 5.7 3.8 9s-1.2 6.4-3.8 9c-2.6-2.6-3.8-5.7-3.8-9S9.4 5.6 12 3z" />
      </>
    ),
    hand: <path d="M8 13V5.5a1.5 1.5 0 013 0V12M11 11.5V4.5a1.5 1.5 0 013 0v7M14 11.5V6a1.5 1.5 0 013 0v8a7 7 0 01-7 7h-.5a6 6 0 01-4.6-2.2L3.6 15a1.5 1.5 0 012.3-1.9L8 15" />,
    phone: (
      <>
        <rect x="6" y="2.5" width="12" height="19" rx="2.5" />
        <path d="M12 7v7M9 11.5l3 3 3-3" />
      </>
    ),
    chat: <path d="M4 5.5A2.5 2.5 0 016.5 3h11A2.5 2.5 0 0120 5.5v8a2.5 2.5 0 01-2.5 2.5H10l-4.5 4v-4h0A2.5 2.5 0 014 13.5z" />,
  };
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {paths[name]}
    </svg>
  );
}

/** The four places only the menu leads to (Home, Play, Ranks, Shop and Profile are in the bottom tabs). */
const TILES: { href: string; label: string; icon: ReactNode; tone: string }[] = [
  { href: "/room/new", label: "Create a room", icon: <Icon name="users" size={19} />, tone: "bg-yellow/15 text-yellow" },
  { href: "/?join=1", label: "Join with a code", icon: <Icon name="grid" size={19} />, tone: "bg-sky/15 text-sky" },
  { href: "/story", label: "Count of the Gods", icon: <Glyph name="globe" />, tone: "bg-coral/15 text-coral" },
  { href: "/players", label: "Friends & players", icon: <Icon name="user" size={19} />, tone: "bg-green-glow/15 text-green-glow" },
];

const ROWS: { href: string; label: string; icon: IconName }[] = [
  { href: "/leaderboard", label: "Leaderboard", icon: "trophy" },
  { href: "/league", label: "Weekly league", icon: "trophy" },
  { href: "/shop", label: "Shop · hands & characters", icon: "bag" },
];

/** Opens the side menu from anywhere (the menu button in the HUD and the page controls). */
export function openSideMenu() {
  window.dispatchEvent(new CustomEvent("ar1:menu"));
}

const isActive = (pathname: string, href: string) => {
  const path = href.split("?")[0];
  return path !== "/" && pathname.startsWith(path);
};

/**
 * The side menu: who you are and your coins, one big Play now, the four places only the menu leads to as tiles, Leaderboard and Shop
 * as plain rows, and help (how to play, the app on Google Play, feedback, settings) at the foot, with a small credits line under it.
 * Slides in from the left; tapping outside, Escape or any link closes it.
 */
export function SideMenu({ open, onClose, onSettings, onHowTo }: { open: boolean; onClose: () => void; onSettings: () => void; onHowTo: () => void }) {
  const pathname = usePathname();
  const player = useSession((s) => s.player);
  const coins = useSession((s) => s.balance?.gameCoinsAvailable);
  const guest = useIsGuest();
  const vatar = useInVatar();
  const app = useInApp();
  const [feedback, setFeedback] = useState(false);
  const [credits, setCredits] = useState(false);
  const panel = useRef<HTMLElement>(null);
  // Focus moves into the menu, stays there while it's open, and returns to the menu button when it closes. Not while one of its
  // own dialogs (Feedback, Credits) is up: those take focus themselves.
  useDialogFocus(open && !feedback && !credits, panel);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const foot: { label: string; icon: ReactNode; run: () => void }[] = [
    { label: "How to play", icon: <Glyph name="hand" />, run: onHowTo },
    // The Android app on Google Play (not inside Lagos Life, whose Games app is the game's home there, nor inside the app itself).
    ...(vatar || app ? [] : [{ label: "Get the app", icon: <Glyph name="phone" />, run: () => void window.open(PLAY_URL, "_blank", "noopener,noreferrer") }]),
    { label: "Feedback", icon: <Glyph name="chat" />, run: () => setFeedback(true) },
    { label: "Settings", icon: <Icon name="settings" size={19} />, run: onSettings },
  ];

  return (
    <>
      {/* Closed: inert, so its links are out of the Tab order and hidden from screen readers (not just slid off-screen). */}
      <div className={`fixed inset-0 z-[70] ${open ? "" : "pointer-events-none"}`} aria-hidden={!open} inert={!open}>
        <div className={`absolute inset-0 bg-black/60 transition-opacity duration-200 ${open ? "opacity-100" : "opacity-0"}`} onClick={onClose} />
        <aside
          ref={panel}
          tabIndex={-1}
          className={`absolute inset-y-0 left-0 flex w-[84%] max-w-xs flex-col bg-gradient-to-b from-[#141a3d] to-ink-deep shadow-[10px_0_30px_rgba(0,0,0,.6)] transition-transform duration-200 ${open ? "translate-x-0" : "-translate-x-full"}`}
          role="dialog"
          aria-modal="true"
          aria-label="Menu"
        >
          <div className="kente-strip absolute inset-x-0 top-0" aria-hidden />
          <nav className="scrollbar-none flex flex-1 flex-col overflow-y-auto overscroll-contain px-4 pb-[calc(env(safe-area-inset-bottom)+0.9rem)] pt-[calc(env(safe-area-inset-top)+1.4rem)]">
            <div className="flex items-center gap-3">
              <span className="shrink-0 rounded-full shadow-[0_0_0_3px_#f6c744]">
                <Avatar id={player?.avatarId ?? "avatar-1"} name={player?.displayName ?? "You"} size={50} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="heading truncate text-xl leading-none">{player?.displayName ?? "…"}</div>
                <div className="mt-1 truncate text-xs font-bold text-muted">
                  {guest ? "Playing as guest" : player?.username ? `@${player.username}` : ""}
                  {player?.level ? ` · Level ${player.level}` : ""}
                </div>
              </div>
              <button className="icon-btn !h-9 !w-9 shrink-0 self-start" onClick={onClose} aria-label="Close menu" data-sfx="close">
                <Icon name="x" size={16} />
              </button>
            </div>

            <div className="mt-4 flex items-center justify-between rounded-2xl bg-yellow/10 py-2 pl-3 pr-2 shadow-[inset_0_0_0_1.5px_rgba(246,199,68,.35)]">
              <span className="flex items-center gap-2 font-[family-name:var(--font-heading)] text-xl text-yellow">
                <i className="coin shrink-0" style={{ ["--s" as string]: "1.35rem" }} aria-hidden />
                {(coins ?? 0).toLocaleString("en-NG")}
                <span className="sr-only">Game Coins</span>
              </span>
              <Link href="/shop?tab=CoinPack" onClick={onClose} className="rounded-xl bg-gradient-to-b from-[#ffe27a] to-yellow-deep px-3 py-1.5 text-xs font-black text-ink shadow-[0_3px_0_#7a5208] active:translate-y-px">
                + Buy coins
              </Link>
            </div>

            <Link href="/play" onClick={onClose} className="btn3d mt-4 w-full !min-h-[3.6rem] font-display !text-2xl" data-sfx="open">
              <svg width={20} height={20} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                <path d="M7 4.5v15l13-7.5z" />
              </svg>
              Play now
            </Link>

            <ul className="mt-4 grid grid-cols-2 gap-2.5">
              {TILES.map((t) => (
                <li key={t.href}>
                  <Link
                    href={t.href}
                    onClick={onClose}
                    className={`flex h-full min-h-[5.4rem] flex-col justify-between gap-2 rounded-2xl p-3 transition ${isActive(pathname, t.href) ? "bg-green/25 shadow-[inset_0_0_0_1.5px_#2ed38f]" : "bg-white/5 shadow-[inset_0_0_0_1px_rgba(255,255,255,.07)] hover:bg-white/10"}`}
                  >
                    <span className={`flex h-9 w-9 items-center justify-center rounded-xl ${t.tone}`} aria-hidden>
                      {t.icon}
                    </span>
                    <span className="text-[13.5px] font-black leading-tight">{t.label}</span>
                  </Link>
                </li>
              ))}
            </ul>

            <h2 className="eyebrow mb-1 mt-5 px-1 !tracking-[0.22em]">More</h2>
            <ul>
              {ROWS.map((r) => (
                <li key={r.href}>
                  <Link href={r.href} onClick={onClose} className={`flex items-center gap-3 rounded-2xl px-1.5 py-2 text-sm font-black transition ${isActive(pathname, r.href) ? "text-green-glow" : "hover:bg-white/5"}`}>
                    <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-white/5" aria-hidden>
                      <Icon name={r.icon} size={17} />
                    </span>
                    {r.label}
                    <span className="ml-auto text-muted" aria-hidden>
                      ›
                    </span>
                  </Link>
                </li>
              ))}
            </ul>

            <div className="mt-auto flex gap-2 border-t border-white/10 pt-4">
              {foot.map((f) => (
                <button
                  key={f.label}
                  className="flex flex-1 flex-col items-center gap-1.5 rounded-2xl py-1 text-[11px] font-bold text-cream transition hover:bg-white/5"
                  onClick={() => {
                    onClose();
                    f.run();
                  }}
                >
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/5" aria-hidden>
                    {f.icon}
                  </span>
                  {f.label}
                </button>
              ))}
            </div>
            <button
              className="mt-2 self-center rounded-full px-3 py-1 text-[11px] font-bold text-muted transition hover:text-cream"
              onClick={() => {
                onClose();
                setCredits(true);
              }}
            >
              Made by <span className="font-black text-cream/80">Francis Gbohunmi</span> · Credits
            </button>
          </nav>
        </aside>
      </div>
      {/* Outside the menu's layer, which stops taking taps once it slides away. */}
      <FeedbackModal open={feedback} onClose={() => setFeedback(false)} />
      <CreditsModal open={credits} onClose={() => setCredits(false)} />
    </>
  );
}
