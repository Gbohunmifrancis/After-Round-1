"use client";

/* eslint-disable @next/next/no-img-element */
import { useEffect, useState } from "react";
import { useSession, usePrefs } from "@/lib/session";
import { Logo } from "./Logo";
import { autoLite } from "@/lib/lite";
import { kvSession } from "@/lib/kv";

const TIPS = [
  "Count what they cannot play.",
  "Nobody can show the same fingers twice in a row.",
  "Zero is a closed fist, and it counts.",
  "Lose the round, take the slap.",
  "Five gods are counting. Is your clan ready?",
];

/** Three clay hands slam on the beat (Ready, Set, Drop!) and the total pops: the reveal of a round, as a loading loop. */
export function SplashScene({ compact = false }: { compact?: boolean }) {
  const [tip, setTip] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => setTip((i) => (i + 1) % TIPS.length), 2400);
    return () => window.clearInterval(t);
  }, []);
  return (
    <div className="flex flex-col items-center justify-center text-center">
      <Logo size={compact ? "md" : "lg"} tagline={!compact} text />
      <div className={`relative ${compact ? "mt-7 h-24" : "mt-10 h-32"} flex items-end justify-center gap-1`} aria-hidden>
        {["hand-0", "hand-2", "hand-5"].map((h, i) => (
          <img
            key={h}
            src={`/assets/hands/${h}.webp`}
            alt=""
            draggable={false}
            className={`splash-hand ${compact ? "h-20 w-20" : "h-28 w-28"}`}
            style={{ animationDelay: `${i * 90}ms` }}
          />
        ))}
        <span className="splash-dust" />
        <span className="splash-total font-display">7</span>
      </div>
      <div className="splash-words mt-3 font-display text-2xl tracking-wide" aria-hidden>
        <span>Ready</span>
        <span>Set</span>
        <span>Drop!</span>
      </div>
      <div className="mt-4 h-2.5 w-52 overflow-hidden rounded-full bg-white/10 shadow-[inset_0_1px_3px_rgba(0,0,0,.5)]">
        <div className="splash-bar h-full rounded-full" />
      </div>
      <p key={tip} className="anim-pop mt-4 min-h-[2.6rem] max-w-[17rem] text-sm font-bold leading-snug text-cream/80">
        {TIPS[tip]}
      </p>
    </div>
  );
}

/** The six table hands that slam down under the logo, fingers 0 to 5, each in a different hand skin. */
const SPLASH_HANDS: { skin: string; x: number; y: number; r: number }[] = [
  { skin: "owambe-gold", x: 0, y: 2.6, r: -26 },
  { skin: "ankara", x: 15.5, y: 0.9, r: -14 },
  { skin: "benin-bronze", x: 31.5, y: 0, r: -4 },
  { skin: "carnival-flare", x: 47.5, y: 0, r: 5 },
  { skin: "adire-indigo", x: 63.5, y: 0.9, r: 15 },
  { skin: "classic", x: 78.5, y: 2.6, r: 27 },
];

/**
 * The loading screen (approved mockup, Oct 2026): the AR1 lockup drops in over slowly turning gold rays and lands with a squash, then
 * six hands in six skins slam down one by one counting 0 to 5, "Ready · Set · DROP!", the loading bar and a rotating game tip.
 */
function LogoSplash() {
  const [tip, setTip] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => setTip((i) => (i + 1) % TIPS.length), 2400);
    return () => window.clearInterval(t);
  }, []);
  return (
    <div className="splash-logo relative flex w-full max-w-sm flex-col items-center text-center">
      <span className="splash-rays" aria-hidden />
      <span className="splash-glow" aria-hidden />
      {[
        [8, 6, 1],
        [86, 2, 1.5],
        [4, 44, 0.8],
        [92, 40, 1],
      ].map(([x, y, s], i) => (
        <span key={i} className="splash-spark" style={{ left: `${x}%`, top: `${y}%`, ["--k" as string]: s, animationDelay: `${0.9 + i * 0.35}s` }} aria-hidden />
      ))}
      <img src="/assets/brand/ar1-lockup.webp" alt="AR1: After Round 1. Same games, bigger vibes." width={720} height={496} className="splash-drop relative w-[min(84vw,21rem)]" draggable={false} />
      <div className="relative mt-3 h-[7.5rem] w-[min(92vw,22rem)]" aria-hidden>
        {SPLASH_HANDS.map((h, n) => (
          <img
            key={h.skin}
            src={`/assets/armory/${h.skin}/flat-${n}.webp`}
            alt=""
            draggable={false}
            className="splash-slam absolute w-[19%]"
            style={{ left: `${h.x}%`, top: `${h.y}rem`, ["--r" as string]: `${h.r}deg`, animationDelay: `${0.6 + n * 0.13}s` }}
          />
        ))}
      </div>
      <div className="splash-ready relative mt-1 font-display text-[1.7rem] leading-none text-yellow" aria-hidden>
        Ready · Set · Drop!
      </div>
      <div className="relative mt-4 h-3 w-56 overflow-hidden rounded-full bg-white/10 shadow-[inset_0_1px_3px_rgba(0,0,0,.5)]">
        <div className="splash-bar h-full rounded-full" />
      </div>
      <p key={tip} className="anim-pop relative mt-3 min-h-[2.6rem] max-w-[17rem] text-sm font-bold leading-snug text-cream/85">
        {TIPS[tip]}
      </p>
    </div>
  );
}

function storesHydrated(): Promise<void> {
  const ready = () => (useSession.persist?.hasHydrated() ?? true) && (usePrefs.persist?.hasHydrated() ?? true);
  if (ready()) return Promise.resolve();
  return new Promise((resolve) => {
    const unsubs = [useSession.persist?.onFinishHydration(check), usePrefs.persist?.onFinishHydration(check)];
    function check() {
      if (!ready()) return;
      unsubs.forEach((u) => u?.());
      resolve();
    }
  });
}

/**
 * Full-screen loading screen shown from the very first paint (it is in the server HTML) until fonts and the saved session are
 * ready, then it fades out. Longer on the first open of a tab, brief on later reloads. A CSS failsafe hides it if scripts never run.
 */
export function BootSplash() {
  const [phase, setPhase] = useState<"show" | "leaving" | "gone">("show");

  useEffect(() => {
    let seen = false;
    try {
      seen = kvSession.getItem("ar1-splash") === "1";
      kvSession.setItem("ar1-splash", "1");
    } catch {
      // storage blocked: treat as a first visit
    }
    const started = performance.now();
    // Lite devices (Data Saver, slow data, small phones) skip the show and open as soon as they're ready. The first open of a tab plays
    // the whole drop (logo, then the six hands); a reload only waits for the logo to land.
    const minimum = autoLite() ? 0 : seen ? 900 : 1900;
    const fonts = document.fonts?.ready.then(() => undefined).catch(() => undefined) ?? Promise.resolve();
    const cap = new Promise<void>((resolve) => window.setTimeout(resolve, 5000));
    let timer: number | undefined;
    let active = true;
    Promise.race([Promise.all([fonts, storesHydrated()]), cap]).then(() => {
      if (!active) return;
      timer = window.setTimeout(() => setPhase("leaving"), Math.max(0, minimum - (performance.now() - started)));
    });
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    if (phase !== "leaving") return;
    const t = window.setTimeout(() => setPhase("gone"), 450);
    return () => window.clearTimeout(t);
  }, [phase]);

  if (phase === "gone") return null;
  return (
    <div className={`splash-overlay adire ${phase === "leaving" ? "splash-leave" : ""}`} role="status" aria-live="polite" aria-label="Loading After Round 1">
      <div className="kente-strip absolute inset-x-0 top-0" />
      <LogoSplash />
    </div>
  );
}
