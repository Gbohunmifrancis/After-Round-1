"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { Avatar } from "./Avatar";
import { Icon, type IconName } from "./Icon";
import { useIsGuest, useSession } from "@/lib/session";

interface Item {
  href?: string;
  label: string;
  sub?: string;
  icon?: IconName;
  emoji?: string;
  action?: "howto" | "settings" | "install";
}

const SECTIONS: { title: string; items: Item[] }[] = [
  {
    title: "Play",
    items: [
      { href: "/", label: "Home", icon: "home" },
      { href: "/play", label: "Play now", sub: "Quick match or computer", icon: "play" },
      { href: "/room/new", label: "Create a room", sub: "Host a game for your people", icon: "users" },
      { href: "/?join=1", label: "Join with code", icon: "grid" },
      { href: "/story", label: "Count of the Gods", sub: "Story mode", emoji: "🌍" },
    ],
  },
  {
    title: "People",
    items: [
      { href: "/players", label: "Friends & players", sub: "Who's online, search, add friends", icon: "user" },
      { href: "/leaderboard", label: "Leaderboard", icon: "trophy" },
    ],
  },
  {
    title: "You",
    items: [
      { href: "/profile", label: "Profile", icon: "user" },
      { href: "/shop", label: "Shop", sub: "Hands, characters, coins", icon: "bag" },
      { href: "/shop?tab=CoinPack", label: "Buy coins", emoji: "🪙" },
    ],
  },
  {
    title: "Help",
    items: [
      { label: "How to play", action: "howto", emoji: "✋" },
      { label: "Install the app", sub: "Notifications + full screen", action: "install", emoji: "📲" },
      { label: "Settings", action: "settings", icon: "settings" },
    ],
  },
];

/** Opens the side menu from anywhere (the menu button in the HUD and the page controls). */
export function openSideMenu() {
  window.dispatchEvent(new CustomEvent("ar1:menu"));
}

/**
 * The side menu: everything that used to crowd the home page (story mode, rooms, players, leaderboard, shop, help) one tap away.
 * Slides in from the left; tapping outside, Escape or any link closes it.
 */
export function SideMenu({ open, onClose, onSettings, onHowTo, onInstall }: { open: boolean; onClose: () => void; onSettings: () => void; onHowTo: () => void; onInstall: () => void }) {
  const pathname = usePathname();
  const player = useSession((s) => s.player);
  const guest = useIsGuest();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  return (
    <div className={`fixed inset-0 z-[70] ${open ? "" : "pointer-events-none"}`} aria-hidden={!open}>
      <div className={`absolute inset-0 bg-black/60 transition-opacity duration-200 ${open ? "opacity-100" : "opacity-0"}`} onClick={onClose} />
      <aside
        className={`absolute inset-y-0 left-0 flex w-[82%] max-w-xs flex-col bg-gradient-to-b from-[#161c44] to-ink-deep shadow-[10px_0_30px_rgba(0,0,0,.6)] transition-transform duration-200 ${open ? "translate-x-0" : "-translate-x-full"}`}
        role="dialog"
        aria-modal="true"
        aria-label="Menu"
      >
        <div className="flex items-center gap-3 border-b border-white/10 px-4 pb-3 pt-[calc(env(safe-area-inset-top)+0.9rem)]">
          <Avatar id={player?.avatarId ?? "avatar-1"} name={player?.displayName ?? "You"} size={44} />
          <div className="min-w-0 flex-1">
            <div className="heading truncate text-lg leading-tight">{player?.displayName ?? "…"}</div>
            <div className="truncate text-xs font-bold text-muted">{guest ? "Playing as guest" : player?.username ? `@${player.username}` : ""}</div>
          </div>
          <button className="icon-btn !h-9 !w-9" onClick={onClose} aria-label="Close menu" data-sfx="close">
            <Icon name="x" size={16} />
          </button>
        </div>
        <nav className="scrollbar-none flex-1 overflow-y-auto overscroll-contain px-3 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-2">
          {SECTIONS.map((s) => (
            <section key={s.title} className="mt-3">
              <h2 className="eyebrow mb-1 px-2 !tracking-[0.2em]">{s.title}</h2>
              <ul>
                {s.items.map((it) => {
                  const active = it.href && (it.href === "/" ? pathname === "/" : pathname.startsWith(it.href.split("?")[0]) && it.href.split("?")[0] !== "/");
                  const body = (
                    <>
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/5 text-lg" aria-hidden>
                        {it.icon ? <Icon name={it.icon} size={18} /> : it.emoji}
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-black">{it.label}</span>
                        {it.sub && <span className="block truncate text-[11px] font-bold text-muted">{it.sub}</span>}
                      </span>
                    </>
                  );
                  const cls = `flex w-full items-center gap-3 rounded-2xl px-2 py-1.5 text-left transition ${active ? "bg-green/25 text-green-glow" : "hover:bg-white/5"}`;
                  return (
                    <li key={it.label}>
                      {it.href ? (
                        <Link href={it.href} className={cls} onClick={onClose}>
                          {body}
                        </Link>
                      ) : (
                        <button
                          className={cls}
                          onClick={() => {
                            onClose();
                            if (it.action === "settings") onSettings();
                            if (it.action === "howto") onHowTo();
                            if (it.action === "install") onInstall();
                          }}
                        >
                          {body}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </nav>
      </aside>
    </div>
  );
}
