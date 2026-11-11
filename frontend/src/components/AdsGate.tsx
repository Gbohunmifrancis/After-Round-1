"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { useConsent } from "@/lib/consent";
import { inApp } from "@/lib/app-bridge";
import { inVatar } from "@/lib/vatar";
import { isPlaygama } from "@/lib/host";
import { useSession } from "@/lib/session";

export const ADSENSE_CLIENT = "ca-pub-4167159170101513";

/**
 * Pages with real content where Google ads may appear (Google Publisher Policies: no ads on screens without publisher content,
 * on screens used for navigation, alerts or sign-in, or where they could interfere with play). Never on a live match, a room,
 * the duel, checkout, sign-in, admin, or account and moderation screens.
 */
const AD_PAGES: RegExp[] = [/^\/$/, /^\/rules\/?$/, /^\/about\/?$/, /^\/leaderboard\/?$/, /^\/story\/?$/];

export const adsAllowedOn = (pathname: string) => AD_PAGES.some((r) => r.test(pathname));

type AdsQueue = unknown[] & { pauseAdRequests?: number; requestNonPersonalizedAds?: number };

function queue(): AdsQueue {
  const w = window as unknown as { adsbygoogle?: AdsQueue };
  w.adsbygoogle = w.adsbygoogle ?? ([] as unknown as AdsQueue);
  return w.adsbygoogle;
}

/**
 * Loads Google AdSense only once a visitor is on a content page and has answered the cookie banner, asks for non-personalised ads
 * unless they opted in to personalised ones, and pauses ad requests on every other screen (a match, sign-in, checkout…), so Auto ads
 * are never placed there.
 */
export function AdsGate() {
  const pathname = usePathname();
  const consent = useConsent((s) => s.consent);
  // Never for an admin: a third-party script on the page could reach their session.
  const admin = useSession((s) => !!s.account?.isAdmin);
  const allowed = adsAllowedOn(pathname) && !admin;

  // AdSense stays in the page across in-app navigation once loaded: entering the admin area, or signing in as an admin, with it loaded
  // reloads the page so it is gone.
  useEffect(() => {
    if ((admin || pathname.startsWith("/admin")) && document.getElementById("adsbygoogle-js")) window.location.reload();
  }, [admin, pathname]);

  useEffect(() => {
    const q = queue();
    // Personalised only with an explicit yes in the cookie choices.
    q.requestNonPersonalizedAds = consent?.ads ? 0 : 1;
    // Never inside the Android app (AdSense isn't allowed in app WebViews), Lagos Life's frame (no ads in Vatar games) or Playgama
    // (only Playgama's own ads, lib/playgama.ts).
    const hosted = inApp() || inVatar() || isPlaygama();
    // Nothing from Google until the visitor has answered the cookie banner: even non-personalised ads set cookies (frequency
    // capping, fraud checks). After "Essential only" the ads are non-personalised; personalised only with an explicit yes.
    const decided = !!consent;
    q.pauseAdRequests = allowed && !hosted && decided ? 0 : 1;
    if (!allowed || hosted || !decided || document.getElementById("adsbygoogle-js")) return;
    const s = document.createElement("script");
    s.id = "adsbygoogle-js";
    s.async = true;
    s.crossOrigin = "anonymous";
    s.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${ADSENSE_CLIENT}`;
    document.head.appendChild(s);
  }, [allowed, consent]);

  return null;
}
