"use client";

import { useInVatar } from "@/lib/vatar";
import { useInPlaygama } from "@/lib/playgama";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useConsent } from "@/lib/consent";
import { Modal } from "./Modal";
import { SwitchKnob } from "./SwitchKnob";

import { palette } from "@/lib/palette";
/** A chin-chin "cookie": the house snack. */
export function ChinChin({ size = 44 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden className="shrink-0 drop-shadow-[0_4px_6px_rgba(0,0,0,.45)]">
      <defs>
        <radialGradient id="cc-dough" cx="40%" cy="35%" r="70%">
          <stop offset="0" stopColor="#f3c672" />
          <stop offset="0.7" stopColor="#d9973d" />
          <stop offset="1" stopColor="#a8661f" />
        </radialGradient>
      </defs>
      {/* the bite */}
      <path d="M24 3a21 21 0 1 0 20.6 25.1 6 6 0 0 1-7.3-5.9 6 6 0 0 1-6.7-7.5A6 6 0 0 1 27.4 3.3 21 21 0 0 0 24 3Z" fill="url(#cc-dough)" stroke={palette.wood} strokeWidth="1.6" />
      <g fill="#5b3214">
        <circle cx="16" cy="17" r="2.4" />
        <circle cx="13" cy="29" r="2" />
        <circle cx="24" cy="35" r="2.6" />
        <circle cx="22" cy="23" r="1.6" />
        <circle cx="33" cy="30" r="2" />
      </g>
      <g fill="#fff4d6" opacity="0.7">
        <circle cx="19" cy="12" r="1" />
        <circle cx="30" cy="38" r="0.9" />
      </g>
    </svg>
  );
}

function Toggle({ on, locked = false }: { on: boolean; locked?: boolean }) {
  return <SwitchKnob on={on} className={locked ? "opacity-60" : ""} />;
}

function ConsentSettings() {
  const { settingsOpen, closeSettings } = useConsent();
  return (
    <Modal
      open={settingsOpen}
      onClose={closeSettings}
      title={
        <div className="flex items-center gap-3">
          <ChinChin size={36} />
          <h2 className="title-3d text-3xl">Cookies</h2>
        </div>
      }
    >
      {settingsOpen && <ConsentChoices />}
    </Modal>
  );
}

/** Mounted each time the dialog opens, so it starts from the saved choice. */
function ConsentChoices() {
  const { consent, decide } = useConsent();
  const [analytics, setAnalytics] = useState(consent?.analytics ?? false);
  const [ads, setAds] = useState(consent?.ads ?? false);
  const row = "flex w-full items-center justify-between gap-3 rounded-2xl bg-ink-deep/60 px-4 py-3 text-left";
  return (
    <>
      <div className="space-y-2">
        <div className={row}>
          <span>
            <span className="block font-extrabold">Essential</span>
            <span className="block text-xs text-muted">Keeps you signed in, remembers your sound and motion settings, and keeps a guest&apos;s progress on this device. Always on.</span>
          </span>
          <Toggle on locked />
        </div>
        <button className={row} onClick={() => setAnalytics((a) => !a)} role="switch" aria-checked={analytics}>
          <span>
            <span className="block font-extrabold">Analytics</span>
            <span className="block text-xs text-muted">Anonymous counts of which screens and modes get played, to make the game better. Never sold, never used for ads.</span>
          </span>
          <Toggle on={analytics} />
        </button>
        <button className={row} onClick={() => setAds((a) => !a)} role="switch" aria-checked={ads}>
          <span>
            <span className="block font-extrabold">Personalised ads</span>
            <span className="block text-xs text-muted">
              A few pages (home, rules, leaderboard) show Google ads. Off: Google shows non-personalised ads only. On: Google may use cookies to show ads based on your interests.
            </span>
          </span>
          <Toggle on={ads} />
        </button>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <button className="btn3d dark" onClick={() => decide(false, false)}>
          Essential only
        </button>
        <button className="btn3d yellow" onClick={() => decide(analytics, ads)}>
          Save
        </button>
      </div>
    </>
  );
}

/** Branded cookie banner (first visit) and the cookie settings dialog (opened from Settings or the Privacy page). */
export function CookieConsent() {
  const { consent, loaded, settingsOpen, load, decide, openSettings } = useConsent();
  // Let the loading screen finish before asking.
  const [waited, setWaited] = useState(false);
  // Hidden while the settings dialog is open (it sits above everything but this banner).
  // Not inside Lagos Life: no ads or optional cookies there.
  const vatar = useInVatar();
  const pg = useInPlaygama();
  const show = waited && loaded && !consent && !settingsOpen && !vatar && !pg;

  useEffect(() => {
    load();
    const t = window.setTimeout(() => setWaited(true), 1700);
    return () => window.clearTimeout(t);
  }, [load]);

  return (
    <>
      {show && (
        <div className="fixed inset-x-0 bottom-0 z-(--z-float) px-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)]" role="region" aria-label="Cookie consent">
          <div className="anim-bounce-in mx-auto max-w-md overflow-hidden rounded-3xl border-2 border-yellow/40 bg-gradient-to-b from-ink-soft to-ink-deep shadow-[0_18px_40px_rgba(0,0,0,.6)]">
            <div className="kente-strip" />
            <div className="p-4">
              <div className="flex items-start gap-3">
                <ChinChin />
                <div className="min-w-0">
                  <h2 className="font-display text-xl leading-tight text-yellow">Chin-chin before we play?</h2>
                  <p className="mt-1 text-[13px] leading-snug text-cream/85">
                    We use essential cookies and storage to keep you signed in, remember your settings and keep a guest&apos;s coins on this device. With your OK we&apos;ll also count, anonymously, how the game gets played, and Google may personalise the ads on our home, rules and leaderboard pages.{" "}
                    <Link href="/privacy" className="font-bold text-green-glow underline">
                      Privacy
                    </Link>
                  </p>
                </div>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button className="btn3d dark sm" onClick={() => decide(false, false)}>
                  Essential only
                </button>
                <button className="btn3d yellow sm" onClick={() => decide(true, true)}>
                  Accept all
                </button>
              </div>
              <button className="mt-2 w-full text-center text-xs font-bold text-muted underline" onClick={openSettings}>
                Choose what&apos;s on
              </button>
            </div>
          </div>
        </div>
      )}
      <ConsentSettings />
    </>
  );
}

/** "Cookie settings" link for server-rendered pages (Privacy). */
export function CookieSettingsButton({ className = "" }: { className?: string }) {
  const openSettings = useConsent((s) => s.openSettings);
  return (
    <button className={className} onClick={openSettings}>
      Cookie settings
    </button>
  );
}
