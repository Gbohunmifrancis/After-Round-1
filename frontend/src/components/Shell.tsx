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
import { useAutoLite, useLite } from "@/lib/lite";
import { usePrefs, useSession } from "@/lib/session";
import { tagSentryPlayer } from "@/lib/telemetry";
import { inVatar, reauthVatar, useVatar } from "@/lib/vatar";
import { isPlaygama } from "@/lib/host";
import { kvReady } from "@/lib/kv";
import { useHosted } from "@/lib/hosted";
import { playgamaGameReady, playgamaGameplay, reauthPlaygama, usePlaygama } from "@/lib/playgama";
import { useConsent } from "@/lib/consent";
import { SplashScene } from "./Splash";
import { ChinChin } from "./CookieConsent";
import { HowToPlay, openHowToPlay } from "./HowToPlay";
import { SideMenu, openSideMenu } from "./SideMenu";
import { HiddenCowrie } from "./DailyHunt";
import { GbeduAlert } from "./GbeduHour";
import { InviteTakeover } from "./InviteTakeover";
import { UnlockGuide } from "./UnlockGuide";
import { LiveAlerts } from "./LiveAlerts";
import { SocialToasts } from "./SocialToasts";
import { SpeedPicker } from "./SpeedPicker";
import { BackButton, MenuGlyph, RefreshButton } from "./NavButtons";
import { SwitchKnob } from "./SwitchKnob";

export { BackButton, RefreshButton };

const tabs: { href: string; label: string; icon: IconName }[] = [
  { href: "/", label: "Home", icon: "home" },
  { href: "/play", label: "Play", icon: "play" },
  { href: "/leaderboard", label: "Ranks", icon: "trophy" },
  { href: "/shop", label: "Shop", icon: "bag" },
  { href: "/profile", label: "Profile", icon: "user" },
];

/** The browser tab's title for a route (the page's own heading, more or less). */
function pageTitle(path: string): string | null {
  const exact: Record<string, string> = {
    "/": "Home",
    "/play": "Play",
    "/shop": "Shop",
    "/leaderboard": "Leaderboard",
    "/players": "Players",
    "/profile": "Profile",
    "/league": "Weekly League",
    "/story": "Story",
    "/challenge": "Challenge",
    "/login": "Sign in",
    "/rules": "How to play",
    "/about": "About",
    "/terms": "Terms",
    "/privacy": "Privacy",
    "/reset-password": "Reset password",
    "/unsubscribe": "Email settings",
    "/room/new": "Create room",
  };
  if (exact[path]) return exact[path];
  if (path.startsWith("/match/")) return "Match";
  if (path.startsWith("/room/")) return "Room";
  if (path.startsWith("/challenge/")) return "Challenge";
  if (path.startsWith("/checkout")) return "Checkout";
  return null;
}

const PUBLIC_ROUTES = ["/login", "/terms", "/privacy", "/reset-password", "/unsubscribe", "/banned", "/rules", "/about"];

/** Rehydrates persisted stores once per page load, then reports readiness. */
function useHydrated() {
  // `persist` is absent during SSR (no storage), so every access is guarded.
  const [hydrated, setHydrated] = useState(() => !!useSession.persist?.hasHydrated() && !!usePrefs.persist?.hasHydrated());
  useEffect(() => {
    if (hydrated) return;
    let active = true;
    const done = () => active && setHydrated(true);
    // Storage can throw or hang (private browsing, storage full or blocked, old WebViews): never leave the player on the loading
    // screen; go on with whatever was read (or signed out) after a short wait.
    const fallback = window.setTimeout(done, 3000);
    // Inside Playgama the saved data comes from Playgama's storage, read once first (lib/kv.ts).
    kvReady()
      .then(() => Promise.all([useSession.persist?.rehydrate(), usePrefs.persist?.rehydrate()]))
      .catch(() => undefined)
      .then(() => {
        window.clearTimeout(fallback);
        done();
      });
    return () => {
      window.clearTimeout(fallback);
      active = false;
    };
  }, [hydrated]);
  return hydrated;
}

/** Wires prefs → sound engine, route → music track, and every button/link tap → a sound. */
function useSoundWiring(pathname: string) {
  const { muted, music, volume } = usePrefs();
  const lite = useLite();
  // Lite mode keeps the sound effects but drops the background music loop (battery).
  useEffect(() => {
    sound.configure({ sfx: !muted, music: music && !lite, volume });
  }, [muted, music, volume, lite]);
  useEffect(() => {
    sound.setTrack(pathname.startsWith("/match") ? "chant" : pathname.startsWith("/room") ? "room" : "lobby");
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
    // Sound starts on a real activation (Enter / Space), not the first Tab: a screen-reader user moving around shouldn't get music.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Enter" || e.key === " ") sound.unlock();
    };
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
  const { muted, music, reducedMotion, volume, lite, arrivals, toggleMuted, toggleMusic, toggleReducedMotion, setVolume, setLite, toggleArrivals } = usePrefs();
  const autoLite = useAutoLite();
  const liteOn = lite ?? autoLite;
  // No cookie banner where the game is shown inside another site (nothing there needs one), so no cookie settings either.
  const hosted = useHosted();
  const row = "flex items-center justify-between rounded-2xl bg-ink-deep/60 px-4 py-3";
  const toggle = (on: boolean) => <SwitchKnob on={on} />;
  return (
    <Modal open={open} onClose={onClose} title={<h2 className="title-3d text-3xl">Settings</h2>}>
      <div className="space-y-2">
        <div className="rounded-2xl bg-ink-deep/60 px-4 py-3">
          <div className="mb-1.5 font-extrabold">🥁 Game speed</div>
          <SpeedPicker compact />
          <p className="mt-1 text-[11px] font-bold text-muted">Nobody is ever played for: if time runs out you get a reminder first. A table plays at the slowest pace of its players.</p>
        </div>
        <button className={`${row} w-full`} onClick={toggleArrivals} role="switch" aria-checked={arrivals}>
          <span className="flex items-center gap-3 font-extrabold">
            <Icon name="users" /> &quot;Someone is online&quot; popups
          </span>
          {toggle(arrivals)}
        </button>
        <div className="rounded-2xl bg-ink-deep/60 px-4 py-3">
          <div className="flex items-center justify-between gap-3">
            <span className="font-extrabold">
              🪶 Lite mode <span className={`text-xs ${liteOn ? "text-green-glow" : "text-muted"}`}>{liteOn ? "on" : "off"}</span>
            </span>
            <div className="flex rounded-xl bg-black/30 p-0.5 text-xs font-black" role="radiogroup" aria-label="Lite mode">
              {([
                [null, "Auto"],
                [true, "On"],
                [false, "Off"],
              ] as const).map(([v, label]) => (
                <button key={label} role="radio" aria-checked={(lite ?? null) === v} onClick={() => setLite(v)} className={`rounded-lg px-2.5 py-1 ${(lite ?? null) === v ? "bg-green text-ink" : "text-cream/80"}`}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <p className="mt-1 text-[11px] font-bold text-muted">
            Saves data and battery: no 3D table, animations, confetti or music (sound effects stay). Auto turns it on only with Data Saver or a 2G connection{autoLite ? " (it's on for this phone)" : ""}.
          </p>
        </div>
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
      {hosted ? (
        <Link href="/privacy" onClick={onClose} className="mt-2 block rounded-2xl bg-ink-deep/60 px-4 py-3 font-extrabold">
          Privacy
        </Link>
      ) : (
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
      )}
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
  /** A scene behind the page (the player's room theme at the table), dimmed so the game stays readable. */
  backdrop?: string | null;
}

/** Back (or home), the menu and a refresh: on every page, since an installed app has no browser buttons. */
export function PageControls({ back = true }: { back?: boolean }) {
  return (
    <div className="mb-2 flex items-center gap-2 pt-1">
      {back && <BackButton />}
      <button className="icon-btn" onClick={openSideMenu} aria-label="Open menu" data-sfx="open">
        <MenuGlyph />
      </button>
      <span className="flex-1" />
      <RefreshButton />
    </div>
  );
}

/** Balance refresh on page changes, at most every 20 s: purchases, matches and rewards refresh it themselves when it changes. */
let lastBalanceRefresh = 0;
function refreshBalanceSoon() {
  if (Date.now() - lastBalanceRefresh < 20_000) return;
  lastBalanceRefresh = Date.now();
  refreshBalance().catch(() => {
    lastBalanceRefresh = 0;
  });
}

export function Shell({ children, nav = true, hud = false, className = "", publicPage = false, deferCelebrations = false, backdrop = null }: ShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const hydrated = useHydrated();
  // Signed in = holds a refresh token (the short-lived access token is renewed in the background).
  const token = useSession((s) => s.refreshToken);
  const reducedMotion = usePrefs((s) => s.reducedMotion);
  const lite = useLite();
  const [settings, setSettings] = useState(false);
  const [menu, setMenu] = useState(false);
  const isPublic = publicPage || PUBLIC_ROUTES.some((r) => pathname.startsWith(r));

  useSoundWiring(pathname);

  // Each page says what it is in the browser tab and to screen readers (WCAG 2.4.2), not just "After Round 1".
  useEffect(() => {
    const name = pageTitle(pathname);
    document.title = name ? `${name} · After Round 1` : "After Round 1";
  }, [pathname]);

  useEffect(() => {
    const open = () => setMenu(true);
    window.addEventListener("ar1:menu", open);
    return () => window.removeEventListener("ar1:menu", open);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("reduced-motion", reducedMotion || lite);
    document.documentElement.classList.toggle("lite", lite);
  }, [reducedMotion, lite]);

  // The device's own "reduce motion" setting turns the in-app one on (script-driven motion — confetti, camera moves, the typewriter —
  // reads the in-app setting, which CSS alone can't reach). It can still be switched off in Settings for this visit.
  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!mq) return;
    const follow = () => {
      if (mq.matches && !usePrefs.getState().reducedMotion) usePrefs.getState().toggleReducedMotion();
    };
    follow();
    mq.addEventListener?.("change", follow);
    return () => mq.removeEventListener?.("change", follow);
  }, []);

  // Keep the access token fresh while the app is open (and follow sign-in / sign-out in other tabs).
  useEffect(() => (hydrated ? startSessionKeeper() : undefined), [hydrated]);

  // Inside Lagos Life (lib/vatar.ts) the player signs in through Lagos Life on every load: pages wait for it, and a lost session signs
  // in again the same way (there is no login page there).
  const vatarStatus = useVatar((s) => s.status);
  const vatarError = useVatar((s) => s.error);
  const vatar = hydrated && inVatar();
  // Inside Playgama (lib/playgama.ts) the same: every launch signs in through Playgama, with no login page.
  const pgStatus = usePlaygama((s) => s.status);
  const pgError = usePlaygama((s) => s.error);
  const pg = hydrated && isPlaygama();

  // Crash reports: a scrambled player id (lib/telemetry.ts).
  const sentryPlayerId = useSession((s) => s.player?.id ?? null);
  useEffect(() => {
    if (hydrated) void tagSentryPlayer(sentryPlayerId);
  }, [hydrated, sentryPlayerId]);

  // Auth guard: anything but public pages needs a session, an account or a guest (signed-out visitors land on /login, where they can
  // sign up, sign in or play as a guest).
  useEffect(() => {
    if (!hydrated || isPublic) return;
    if (isPlaygama()) {
      if (pgStatus !== "ready") return;
      if (!token) void reauthPlaygama();
      else refreshBalanceSoon();
      return;
    }
    if (inVatar()) {
      if (vatarStatus !== "ready") return;
      if (!token) void reauthVatar();
      else refreshBalanceSoon();
      return;
    }
    if (!token) router.replace(`/login?next=${encodeURIComponent(pathname)}`);
    else refreshBalanceSoon();
  }, [hydrated, token, isPublic, pathname, router, vatarStatus, pgStatus]);

  const blocked = !isPublic && (!hydrated || !token || (vatar && vatarStatus !== "ready") || (pg && pgStatus !== "ready"));
  const hostError = vatar && vatarStatus === "error" ? vatarError : pg && pgStatus === "error" ? pgError : null;

  // Playgama: "game_ready" once the first page can be played, and gameplay_started / _stopped around a live round.
  useEffect(() => {
    if (pg && !blocked) playgamaGameReady();
  }, [pg, blocked]);
  useEffect(() => {
    if (!pg || blocked) return;
    playgamaGameplay(deferCelebrations);
  }, [pg, blocked, deferCelebrations]);

  return (
    <div className="adire min-h-dvh w-full overflow-x-clip">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-(--z-top) focus:rounded-xl focus:bg-yellow focus:px-4 focus:py-2 focus:font-black focus:text-ink"
      >
        Skip to content
      </a>
      {backdrop && (
        <div aria-hidden className="pointer-events-none fixed inset-0">
          <div className="absolute inset-0 bg-cover bg-center" style={{ backgroundImage: `url(${backdrop})` }} />
          <div className="absolute inset-0 bg-gradient-to-b from-ink-deep/80 via-ink-deep/55 to-ink-deep/90" />
        </div>
      )}
      <div className={`relative mx-auto flex min-h-dvh w-full max-w-md flex-col px-4 pt-2 ${nav ? "pb-28" : "pb-6"} ${className}`}>
        {blocked ? (
          hostError ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center" role="alert">
              <p className="max-w-xs text-sm font-bold text-cream/90">{hostError}</p>
              <button className="btn3d" onClick={() => window.location.reload()} data-sfx="open">
                Try again
              </button>
            </div>
          ) : (
            <div className="flex flex-1 items-center justify-center" role="status" aria-label="Loading">
              <SplashScene compact />
            </div>
          )
        ) : (
          <>
            {hud && <Hud onMenu={() => setMenu(true)} back={pathname !== "/"} />}
            {!hud && nav && !isPublic && <PageControls />}
            {hud && <GuestChip />}
            {/* Unverified accounts: a banner on the main tabs; the code sheet opens anywhere a purchase needs a verified email. */}
            {!isPublic && <VerifyEmail banner={nav} />}
            {/* The page's own content: the main landmark the skip link jumps to. */}
            <main id="main" tabIndex={-1} className="flex flex-1 flex-col outline-none">
              {children}
            </main>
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
      {!blocked && !isPublic && (
        <>
          <SideMenu open={menu} onClose={() => setMenu(false)} onSettings={() => setSettings(true)} onHowTo={openHowToPlay} />
          <HowToPlay />
          <SocialToasts />
          <LiveAlerts />
          <InviteTakeover />
          {/* Lagos Life: "Gbedu Hour don start!" when the daily happy hour begins. */}
          {vatar && !deferCelebrations && <GbeduAlert />}
          <HiddenCowrie />
        </>
      )}
      {!blocked && <LevelUpWatcher defer={deferCelebrations} />}
      {/* Gifts, take-backs and the streak unlock: shown once when the app opens (not over a live match). */}
      {!blocked && !isPublic && !deferCelebrations && <Notices />}
      {/* A walkthrough for a newly unlocked character or hand: what it does and how to use it. */}
      {!blocked && !isPublic && !deferCelebrations && <UnlockGuide />}
      {!blocked && <SignUpPrompt />}
    </div>
  );
}

export function TopBar({ title, back, right, eyebrow }: { title?: string; back?: string; right?: ReactNode; eyebrow?: string }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-3 pt-1">
      <div className="flex min-w-0 items-center gap-3" data-back={back}>
        <div className="min-w-0">
          {eyebrow && <div className="eyebrow">{eyebrow}</div>}
          {title && <h1 className="title-3d truncate text-[1.9rem] leading-tight">{title}</h1>}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2">{right}</div>
    </div>
  );
}

/** Music and sound switches. `compact` (Lagos Life's narrow header): just the one sound switch. */
export function SoundToggles({ compact = false }: { compact?: boolean } = {}) {
  const { muted, music, toggleMuted, toggleMusic } = usePrefs();
  return (
    <div className="flex gap-2">
      {!compact && (
        <button className="icon-btn" onClick={toggleMusic} aria-pressed={music} aria-label={music ? "Turn music off" : "Turn music on"}>
          <Icon name="music" size={18} className={music ? "text-yellow" : "opacity-40"} />
        </button>
      )}
      <button className="icon-btn" onClick={toggleMuted} aria-pressed={!muted} aria-label={muted ? "Unmute sounds" : "Mute sounds"}>
        <Icon name={muted ? "mute" : "sound"} size={18} />
      </button>
    </div>
  );
}
