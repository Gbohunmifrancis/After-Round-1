"use client";

/* eslint-disable @next/next/no-img-element */

import { inVatar } from "@/lib/vatar";
import { isPlaygama } from "@/lib/host";
import { useEffect, useState } from "react";
import { Icon } from "./Icon";
import { kv } from "@/lib/kv";

/** Chrome / Edge / Samsung Internet: the deferred "Add to Home screen" prompt. */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const DISMISS_KEY = "ar1-install-dismissed";
const DISMISS_DAYS = 7;

let deferred: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();

if (typeof window !== "undefined") {
  // Captured as early as possible: the browser fires it once, often before the home page mounts.
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferred = e as BeforeInstallPromptEvent;
    listeners.forEach((fn) => fn());
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    listeners.forEach((fn) => fn());
  });
}

function standalone(): boolean {
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

function platform(): "ios" | "android" | "other" {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1)) return "ios";
  if (/Android/i.test(ua)) return "android";
  return "other";
}

function dismissedRecently(): boolean {
  try {
    const at = Number(kv.getItem(DISMISS_KEY) ?? 0);
    return at > 0 && Date.now() - at < DISMISS_DAYS * 86_400_000;
  } catch {
    return false;
  }
}

/** Registers the service worker (installability now, push notifications later). Mounted once in the root layout. */
export function ServiceWorkerRegistration() {
  useEffect(() => {
    if (!("serviceWorker" in navigator) || process.env.NODE_ENV !== "production" || inVatar() || isPlaygama()) return;
    navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  }, []);
  return null;
}

/**
 * Home-screen card suggesting the player install the game as an app: it opens full screen and can receive notifications
 * (on iPhone, web notifications only work for an installed app). One tap installs where the browser supports it (Android);
 * on iPhone it shows the Share → Add to Home Screen steps. Hidden once installed, on desktop, or for a week after "Not now".
 */
export function InstallPrompt({ force = false, onDone }: { force?: boolean; onDone?: () => void } = {}) {
  const [state, setState] = useState<{ show: boolean; os: "ios" | "android" | "other"; canPrompt: boolean; installed: boolean }>({ show: false, os: "other", canPrompt: false, installed: false });
  const [steps, setSteps] = useState(force);

  useEffect(() => {
    const update = () => {
      const os = platform();
      const mobile = os !== "other" || window.matchMedia("(pointer: coarse)").matches;
      const installed = standalone();
      // From the menu (force) it always shows: the steps, or "already installed".
      setState({ show: force || (mobile && !installed && !dismissedRecently()), os, canPrompt: !!deferred, installed });
    };
    update();
    listeners.add(update);
    return () => {
      listeners.delete(update);
    };
  }, [force]);

  if (!state.show) return null;

  if (force && state.installed) {
    return (
      <section className="panel flat p-4 text-center" aria-label="Install the app">
        <div className="text-4xl" aria-hidden>
          ✅
        </div>
        <p className="heading mt-1">You&apos;re already playing from the app.</p>
        <button className="btn3d mt-3 w-full" onClick={onDone}>
          Nice
        </button>
      </section>
    );
  }

  const dismiss = () => {
    if (force) {
      onDone?.();
      return;
    }
    try {
      kv.setItem(DISMISS_KEY, String(Date.now()));
    } catch {
      /* storage blocked: it just shows again next time */
    }
    setState((s) => ({ ...s, show: false }));
  };

  const install = async () => {
    if (deferred) {
      const e = deferred;
      deferred = null;
      await e.prompt();
      const choice = await e.userChoice.catch(() => ({ outcome: "dismissed" as const }));
      if (choice.outcome === "accepted") {
        setState((s) => ({ ...s, show: false }));
        onDone?.();
      }
      else setState((s) => ({ ...s, canPrompt: false }));
      return;
    }
    if (steps) {
      dismiss();
      return;
    }
    setSteps(true);
  };

  return (
    <section className={`panel flat p-3 ${force ? "" : "anim-bounce-in mt-4"}`} aria-label="Install the app">
      <div className="flex items-start gap-3">
        <img src="/icons/icon-192.png" alt="" className="h-12 w-12 shrink-0 rounded-xl shadow-[0_0_0_2px_var(--color-yellow)]" />
        <div className="min-w-0 flex-1">
          <div className="heading text-base leading-tight">Install After Round 1 on your phone</div>
          <p className="mt-0.5 text-xs font-bold text-cream/80">Get notified when friends challenge you or your match starts, and play full screen from your home screen.</p>
        </div>
        <button className="shrink-0 rounded-full p-1 text-muted" aria-label="Not now" onClick={dismiss}>
          <Icon name="x" size={18} />
        </button>
      </div>

      {steps ? (
        <ol className="mt-2 space-y-1 rounded-xl bg-ink-deep/60 p-2.5 text-xs font-bold text-cream">
          {state.os === "ios" ? (
            <>
              <li>
                1. Tap <span className="text-yellow">Share</span> <Icon name="share" size={13} className="inline -mt-0.5" /> at the bottom of Safari.
              </li>
              <li>
                2. Choose <span className="text-yellow">Add to Home Screen</span>, then <span className="text-yellow">Add</span>.
              </li>
              <li>3. Open After Round 1 from your home screen and allow notifications.</li>
            </>
          ) : (
            <>
              <li>
                1. Open your browser menu <span className="text-yellow">⋮</span>.
              </li>
              <li>
                2. Tap <span className="text-yellow">Install app</span> or <span className="text-yellow">Add to Home screen</span>.
              </li>
              <li>3. Open After Round 1 from your home screen and allow notifications.</li>
            </>
          )}
        </ol>
      ) : null}

      <div className="mt-2.5 grid grid-cols-[1fr_auto] gap-2">
        <button className="btn3d !h-11 w-full" data-sfx="open" onClick={install}>
          <Icon name="plus" size={18} /> {state.canPrompt ? "Install app" : steps ? "Got it" : "Show me how"}
        </button>
        <button className="btn3d dark !h-11 px-4" onClick={dismiss}>
          Not now
        </button>
      </div>
    </section>
  );
}
