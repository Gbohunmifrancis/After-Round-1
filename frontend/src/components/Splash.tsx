"use client";

/* eslint-disable @next/next/no-img-element */
import { useEffect, useState } from "react";
import { useSession, usePrefs } from "@/lib/session";
import { Logo } from "./Logo";
import { autoLite } from "@/lib/lite";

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
      <Logo size={compact ? "md" : "lg"} tagline={!compact} />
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
      seen = sessionStorage.getItem("ar1-splash") === "1";
      sessionStorage.setItem("ar1-splash", "1");
    } catch {
      // storage blocked: treat as a first visit
    }
    const started = performance.now();
    // Lite devices (Data Saver, slow data, small phones) skip the show and open as soon as they're ready.
    const minimum = autoLite() ? 0 : seen ? 400 : 1500;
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
      <SplashScene />
    </div>
  );
}
