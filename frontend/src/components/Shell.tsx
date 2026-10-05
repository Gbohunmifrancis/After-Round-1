"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Confetti } from "./Confetti";
import { GuestChip, SignUpPrompt } from "./Guest";
import { Hud } from "./Hud";
import { Notices } from "./Notices";
import { VerifyEmail } from "./VerifyEmail";
import { Icon, type IconName } from "./Icon";
import { Modal } from "./Modal";
import { refreshBalance } from "@/lib/api";
import { startSessionKeeper } from "@/lib/http";
import { sound, sfx, type SfxName } from "@/lib/sound";
import { usePrefs, useSession } from "@/lib/session";
import { useConsent } from "@/lib/consent";
import { SplashScene } from "./Splash";
import { ChinChin } from "./CookieConsent";

const tabs: { href: string; label: string; icon: IconName }[] = [
  { href: "/", label: "Home", icon: "home" },
  { href: "/play", label: "Play", icon: "play" },
  { href: "/leaderboard", label: "Ranks", icon: "trophy" },
  { href: "/shop", label: "Shop", icon: "bag" },
  { href: "/profile", label: "Profile", icon: "user" },
];

const PUBLIC_ROUTES = ["/login", "/terms", "/privacy", "/reset-password", "/unsubscribe"];

/** Rehydrates persisted stores once per page load, then reports readiness. */
function useHydrated() {
  // `persist` is absent during SSR (no storage), so every access is guarded.
  const [hydrated, setHydrated] = useState(() => !!useSession.persist?.hasHydrated() && !!usePrefs.persist?.hasHydrated());
  useEffect(() => {
    if (hydrated) return;
    let active = true;
    Promise.all([useSession.persist?.rehydrate(), usePrefs.persist?.rehydrate()]).then(() => active && setHydrated(true));
    return () => {
      active = false;
    };
  }, [hydrated]);
  return hydrated;
}

/** Wires prefs → sound engine, route → music track, and every button/link tap → a sound. */
function useSoundWiring(pathname: string) {
  const { muted, music, volume } = usePrefs();
  useEffect(() => {
    sound.configure({ sfx: !muted, music, volume });
  }, [muted, music, volume]);
  useEffect(() => {
    sound.setTrack(pathname.startsWith("/match") ? "match" : "lobby");
  }, [pathname]);
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      sound.unlock();
      const el = (e.target as HTMLElement | null)?.closest("button, a, [role=tab], [data-sfx]") as HTMLElement | null;
      if (!el || (el as HTMLButtonElement).disabled) return;
      const name = el.dataset.sfx;
      if (name === "none") return;
      sfx((name as SfxName) || (el.getAttribute("role") === "tab" ? "tab" : "tap"));
    };
    const onKey = () => sound.unlock();
    window.addEventListener("pointerdown", onDown, { capture: true });
    window.addEventListener("keydown", onKey, { capture: true });
    return () => {
      window.removeEventListener("pointerdown", onDown, { capture: true });
      window.removeEventListener("keydown", onKey, { capture: true });
    };
  }, []);
}

/** Celebrates when the server-reported level goes up. */
function LevelUpWatcher({ defer }: { defer: boolean }) {
  const level = useSession((s) => s.player?.level ?? null);
  const seen = useRef<number | null>(null);
  const [pendingLevel, setPendingLevel] = useState<number | null>(null);
  const [shown, setShown] = useState<number | null>(null);
  useEffect(() => {
    if (level === null) return;
    if (seen.current !== null && level > seen.current) {
      const id = setTimeout(() => setPendingLevel(level), 0);
      seen.current = level;
      return () => clearTimeout(id);
    }
    seen.current = level;
  }, [level]);
  // Never interrupt a live round: hold the celebration until the page says it's safe.
  useEffect(() => {
    if (defer || pendingLevel === null) return;
    const id = setTimeout(() => {
      setShown(pendingLevel);
      setPendingLevel(null);
      sfx("levelUp");
    }, 600);
    return () => clearTimeout(id);
  }, [defer, pendingLevel]);
  return (
    <>
      <Modal open={shown !== null} onClose={() => setShown(null)}>
        <div className="relative flex flex-col items-center text-center">
          <div className="rays absolute -top-10 h-64 w-64" aria-hidden />
          <span className="eyebrow relative">You don level up!</span>
          <span className="title-3d digits gold anim-stamp relative mt-2 text-7xl">{shown}</span>
          <p className="heading relative mt-3 text-xl">Level {shown} unlocked</p>
          <p className="relative mt-1 text-sm text-muted">Keep winning rounds to climb. Round Points are earned, never bought.</p>
          <button className="btn3d yellow relative mt-5 w-full" onClick={() => setShown(null)}>
            Oya, continue
          </button>
        </div>
      </Modal>
      <Confetti fireKey={shown} />
    </>
  );
}

export function SettingsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { muted, music, reducedMotion, volume, toggleMuted, toggleMusic, toggleReducedMotion, setVolume } = usePrefs();
  const row = "flex items-center justify-between rounded-2xl bg-ink-deep/60 px-4 py-3";
  const toggle = (on: boolean) => (
    <span className={`relative inline-block h-7 w-12 rounded-full transition ${on ? "bg-green" : "bg-white/15"}`}>
      <span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all ${on ? "left-6" : "left-1"}`} />
    </span>
  );
  return (
    <Modal open={open} onClose={onClose} title={<h2 className="title-3d text-3xl">Settings</h2>}>
      <div className="space-y-2">
        <button className={`${row} w-full`} onClick={toggleMusic} role="switch" aria-checked={music}>
          <span className="flex items-center gap-3 font-extrabold">
            <Icon name="music" /> Music
          </span>
          {toggle(music)}
        </button>
        <button className={`${row} w-full`} onClick={toggleMuted} role="switch" aria-checked={!muted}>
          <span className="flex items-center gap-3 font-extrabold">
            <Icon name={muted ? "mute" : "sound"} /> Sound effects
          </span>
          {toggle(!muted)}
        </button>
        <label className={row}>
          <span className="font-extrabold">Volume</span>
          <input type="range" min={0} max={1} step={0.05} value={volume} onChange={(e) => setVolume(Number(e.target.value))} className="w-36 accent-yellow" aria-label="Volume" />
        </label>
        <button className={`${row} w-full`} onClick={toggleReducedMotion} role="switch" aria-checked={reducedMotion}>
          <span className="flex items-center gap-3 font-extrabold">
            <Icon name="sparkle" /> Reduce motion
          </span>
          {toggle(reducedMotion)}
        </button>
      </div>
      <button
        className="mt-2 flex w-full items-center justify-between rounded-2xl bg-ink-deep/60 px-4 py-3 font-extrabold"
        onClick={() => {
          onClose();
          useConsent.getState().openSettings();
        }}
      >
        <span className="flex items-center gap-3">
          <ChinChin size={24} /> Cookie settings
        </span>
        <Icon name="back" size={16} className="rotate-180" />
      </button>
      <p className="mt-3 text-xs text-muted">Music and sounds are original, generated in your browser. Reduce motion turns off shakes, slams and confetti.</p>
    </Modal>
  );
}

interface ShellProps {
  children: ReactNode;
  nav?: boolean;
  hud?: boolean;
  className?: string;
  /** Pages that work without an account (login, terms). */
  publicPage?: boolean;
  /** Hold level-up celebrations (e.g. during a live round). */
  deferCelebrations?: boolean;
}

export function Shell({ children, nav = true, hud = false, className = "", publicPage = false, deferCelebrations = false }: ShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const hydrated = useHydrated();
  // Signed in = holds a refresh token (the short-lived access token is renewed in the background).
  const token = useSession((s) => s.refreshToken);
  const reducedMotion = usePrefs((s) => s.reducedMotion);
  const [settings, setSettings] = useState(false);
  const isPublic = publicPage || PUBLIC_ROUTES.some((r) => pathname.startsWith(r));

  useSoundWiring(pathname);

  useEffect(() => {
    document.documentElement.classList.toggle("reduced-motion", reducedMotion);
  }, [reducedMotion]);

  // Keep the access token fresh while the app is open (and follow sign-in / sign-out in other tabs).
  useEffect(() => (hydrated ? startSessionKeeper() : undefined), [hydrated]);

  // Auth guard: anything but public pages needs a session, an account or a guest (signed-out visitors land on /login, where they can
  // sign up, sign in or play as a guest).
  useEffect(() => {
    if (!hydrated || isPublic) return;
    if (!token) router.replace(`/login?next=${encodeURIComponent(pathname)}`);
    else refreshBalance().catch(() => undefined);
  }, [hydrated, token, isPublic, pathname, router]);

  const blocked = !isPublic && (!hydrated || !token);

  return (
    <div className="adire min-h-dvh w-full overflow-x-clip">
      <div className={`relative mx-auto flex min-h-dvh w-full max-w-md flex-col px-4 pt-2 ${nav ? "pb-28" : "pb-6"} ${className}`}>
        {blocked ? (
          <div className="flex flex-1 items-center justify-center" role="status" aria-label="Loading">
            <SplashScene compact />
          </div>
        ) : (
          <>
            {hud && <Hud onSettings={() => setSettings(true)} />}
            {hud && <GuestChip />}
            {/* Unverified accounts: a banner on the main tabs; the code sheet opens anywhere a purchase needs a verified email. */}
            {!isPublic && <VerifyEmail banner={nav} />}
            {children}
          </>
        )}
      </div>
      {nav && !blocked && (
        <nav className="fixed inset-x-0 bottom-0 z-40" aria-label="Primary">
          <div className="kente-strip" />
          <div className="bg-gradient-to-b from-[#161c44] to-ink-deep pb-[env(safe-area-inset-bottom)] shadow-[0_-10px_30px_rgba(0,0,0,.5)]">
            <div className="mx-auto flex max-w-md justify-around px-1 pb-2 pt-1.5">
              {tabs.map((t) => {
                const active = t.href === "/" ? pathname === "/" : pathname === t.href || pathname.startsWith(`${t.href}/`);
                return (
                  <Link
                    key={t.href}
                    href={t.href}
                    data-sfx="tab"
                    className={`relative flex min-w-[3.6rem] flex-col items-center gap-0.5 rounded-2xl px-2 py-1.5 text-[11px] font-black uppercase tracking-wide transition ${active ? "-translate-y-2 bg-gradient-to-b from-green-glow to-green text-ink shadow-[0_4px_0_#075c40,0_8px_18px_rgba(46,211,143,.45)]" : "text-muted"}`}
                    aria-current={active ? "page" : undefined}
                  >
                    <Icon name={t.icon} size={24} />
                    {t.label}
                  </Link>
                );
              })}
            </div>
          </div>
        </nav>
      )}
      <SettingsSheet open={settings} onClose={() => setSettings(false)} />
      {!blocked && <LevelUpWatcher defer={deferCelebrations} />}
      {/* Gifts, take-backs and the streak unlock: shown once when the app opens (not over a live match). */}
      {!blocked && !isPublic && !deferCelebrations && <Notices />}
      {!blocked && <SignUpPrompt />}
    </div>
  );
}

export function TopBar({ title, back, right, eyebrow }: { title?: string; back?: string; right?: ReactNode; eyebrow?: string }) {
  return (
    <header className="mb-3 flex items-center justify-between gap-3 pt-1">
      <div className="flex min-w-0 items-center gap-3">
        {back && (
          <Link href={back} className="icon-btn shrink-0 !bg-gradient-to-b !from-green !to-green-deep" aria-label="Back" data-sfx="close">
            <Icon name="back" size={18} />
          </Link>
        )}
        <div className="min-w-0">
          {eyebrow && <div className="eyebrow">{eyebrow}</div>}
          {title && <h1 className="title-3d truncate text-[1.9rem] leading-tight">{title}</h1>}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2">{right}</div>
    </header>
  );
}

export function SoundToggles() {
  const { muted, music, toggleMuted, toggleMusic } = usePrefs();
  return (
    <div className="flex gap-2">
      <button className="icon-btn" onClick={toggleMusic} aria-pressed={music} aria-label={music ? "Turn music off" : "Turn music on"}>
        <Icon name="music" size={18} className={music ? "text-yellow" : "opacity-40"} />
      </button>
      <button className="icon-btn" onClick={toggleMuted} aria-pressed={!muted} aria-label={muted ? "Unmute sounds" : "Mute sounds"}>
        <Icon name={muted ? "mute" : "sound"} size={18} />
      </button>
    </div>
  );
}
