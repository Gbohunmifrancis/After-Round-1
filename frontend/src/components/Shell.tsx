"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { ensureSession } from "@/lib/api";
import { usePrefs, useSession } from "@/lib/session";

const tabs = [
  { href: "/", label: "Home", icon: "🏠" },
  { href: "/play", label: "Play", icon: "🎮" },
  { href: "/leaderboard", label: "Ranks", icon: "🏆" },
  { href: "/shop", label: "Shop", icon: "🛍️" },
  { href: "/profile", label: "Profile", icon: "👤" },
];

export function Shell({ children, nav = true, className = "" }: { children: ReactNode; nav?: boolean; className?: string }) {
  const pathname = usePathname();
  const reducedMotion = usePrefs((s) => s.reducedMotion);
  const token = useSession((s) => s.token);
  const [hydrated, setHydrated] = useState(false);

  // Persisted stores hydrate after the first paint so server and client markup match.
  useEffect(() => {
    let active = true;
    Promise.all([useSession.persist.rehydrate(), usePrefs.persist.rehydrate()]).then(() => {
      if (active) setHydrated(true);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("reduced-motion", reducedMotion);
  }, [reducedMotion]);

  useEffect(() => {
    if (hydrated && !token) ensureSession().catch(() => undefined);
  }, [hydrated, token]);

  return (
    <div className="adire min-h-dvh w-full">
      <div className={`relative mx-auto flex min-h-dvh w-full max-w-md flex-col px-4 pt-3 ${nav ? "pb-24" : "pb-6"} ${className}`}>{children}</div>
      {nav && (
        <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-white/10 bg-ink-deep/90 backdrop-blur" aria-label="Primary">
          <div className="mx-auto flex max-w-md justify-around px-2 py-2">
            {tabs.map((t) => {
              const active = t.href === "/" ? pathname === "/" : pathname.startsWith(t.href);
              return (
                <Link key={t.href} href={t.href} className={`flex min-w-14 flex-col items-center gap-0.5 rounded-xl px-2 py-1 text-[11px] font-bold ${active ? "text-green-glow" : "text-muted"}`} aria-current={active ? "page" : undefined}>
                  <span className="text-xl" aria-hidden>
                    {t.icon}
                  </span>
                  {t.label}
                </Link>
              );
            })}
          </div>
        </nav>
      )}
    </div>
  );
}

export function TopBar({ title, back, right }: { title?: string; back?: string; right?: ReactNode }) {
  return (
    <header className="mb-3 flex items-center justify-between gap-3">
      <div className="flex items-center gap-2">
        {back && (
          <Link href={back} className="btn btn-ghost !min-h-10 !px-3" aria-label="Back">
            ‹
          </Link>
        )}
        {title && <h1 className="display text-xl">{title}</h1>}
      </div>
      <div className="flex items-center gap-2">{right}</div>
    </header>
  );
}

export function CoinPill() {
  const balance = useSession((s) => s.balance);
  return (
    <Link href="/shop" className="chip !bg-ink-soft !text-yellow" aria-label="Game Coins balance">
      <span aria-hidden>🪙</span> {balance?.gameCoinsAvailable ?? "—"}
      <span className="ml-1 rounded-full bg-green px-1.5 text-[10px] text-ink">+</span>
    </Link>
  );
}

export function PrefsToggles() {
  const { muted, reducedMotion, toggleMuted, toggleReducedMotion } = usePrefs();
  return (
    <div className="flex gap-2">
      <button className="btn btn-ghost !min-h-10 !px-3" onClick={toggleMuted} aria-pressed={muted} aria-label={muted ? "Unmute sounds" : "Mute sounds"}>
        {muted ? "🔇" : "🔊"}
      </button>
      <button className="btn btn-ghost !min-h-10 !px-3" onClick={toggleReducedMotion} aria-pressed={reducedMotion} aria-label="Toggle reduced motion">
        {reducedMotion ? "🐢" : "✨"}
      </button>
    </div>
  );
}
