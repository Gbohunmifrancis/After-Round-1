"use client";

/* eslint-disable @next/next/no-img-element */
import { useInApp } from "@/lib/app-bridge";

/**
 * "Get the app": the Android app on Google Play. Links to the Play Store listing with Google's
 * official badge. The rating shows only when NEXT_PUBLIC_PLAY_RATING (and optionally
 * NEXT_PUBLIC_PLAY_RATING_COUNT) are set from the real Play Console numbers, never a made-up score.
 * Hidden inside the app itself.
 */
const PLAY_URL =
  process.env.NEXT_PUBLIC_PLAY_STORE_URL?.trim() ||
  "https://play.google.com/store/apps/details?id=com.afterround1.com";
const RATING = Number(process.env.NEXT_PUBLIC_PLAY_RATING) || null;
const RATING_COUNT = process.env.NEXT_PUBLIC_PLAY_RATING_COUNT?.trim() || null;
const BADGE =
  "https://play.google.com/intl/en_us/badges/static/images/badges/en_badge_web_generic.png";

export function GetTheApp({ className = "", compact = false }: { className?: string; compact?: boolean }) {
  const app = useInApp();
  if (app) return null;

  return (
    <section
      className={`panel flat flex flex-col gap-3 p-3 ${className}`}
      aria-label="After Round 1 on Google Play"
    >
      <div className="flex items-center gap-3">
        <img
          src="/icons/icon-192.png"
          alt=""
          className={`${compact ? "h-12 w-12" : "h-16 w-16"} shrink-0 rounded-2xl shadow-[0_3px_0_rgba(0,0,0,.35)]`}
        />
        <div className="min-w-0 flex-1">
          <p className="heading truncate text-lg leading-tight">After Round 1 for Android</p>
          <Stars rating={RATING} count={RATING_COUNT} />
          {!compact && (
            <p className="mt-0.5 text-xs text-muted">Play anywhere, even offline against the computer.</p>
          )}
        </div>
        <a
          href={PLAY_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="shrink-0"
          aria-label="Get it on Google Play"
        >
          <img src={BADGE} alt="Get it on Google Play" className={compact ? "h-12" : "h-14"} />
        </a>
      </div>
      {/* Live badge + direct navigation link */}
      {!compact && (
        <div className="flex items-center justify-between gap-2 rounded-xl bg-green/15 px-3 py-2">
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 shrink-0 rounded-full bg-green-glow shadow-[0_0_6px_#2ed38f]" aria-hidden />
            <span className="text-xs font-black text-green-glow">Now live on Google Play</span>
          </div>
          <a
            href={PLAY_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="shrink-0 rounded-lg bg-green px-3 py-1 text-[11px] font-black text-ink shadow-[0_2px_0_#1a7a4a] transition active:translate-y-px active:shadow-none"
          >
            Download ›
          </a>
        </div>
      )}
    </section>
  );
}

function Stars({ rating, count }: { rating: number | null; count: string | null }) {
  const value = rating ? Math.max(0, Math.min(5, rating)) : 0;
  return (
    <div
      className="mt-0.5 flex items-center gap-1.5"
      aria-label={
        rating
          ? `Rated ${value.toFixed(1)} out of 5${count ? ` from ${count} ratings` : ""}`
          : "Not rated yet"
      }
    >
      <span className="relative inline-block text-sm leading-none tracking-[1px]" aria-hidden>
        <span className="text-white/20">★★★★★</span>
        <span
          className="absolute inset-0 overflow-hidden whitespace-nowrap text-yellow"
          style={{ width: `${(value / 5) * 100}%` }}
        >
          ★★★★★
        </span>
      </span>
      <span className="text-[11px] font-black text-cream/80">
        {rating
          ? `${value.toFixed(1)}${count ? ` · ${count} ratings` : ""}`
          : "Be one of the first to rate it"}
      </span>
    </div>
  );
}
