"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { useConsent } from "@/lib/consent";
import { inApp } from "@/lib/app-bridge";
import { inVatar } from "@/lib/vatar";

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
 * Loads Google AdSense only once a visitor is on a content page, asks for non-personalised ads unless they opted in to personalised
 * ones, and pauses ad requests on every other screen (a match, sign-in, checkout…), so Auto ads are never placed there.
 */
export function AdsGate() {
  const pathname = usePathname();
  const consent = useConsent((s) => s.consent);
  const allowed = adsAllowedOn(pathname);

  useEffect(() => {
    const q = queue();
    // Personalised only with an explicit yes in the cookie choices.
    q.requestNonPersonalizedAds = consent?.ads ? 0 : 1;
    // Never inside the Android app (AdSense isn't allowed in app WebViews) or Lagos Life's frame (no ads in Vatar games).
    const hosted = inApp() || inVatar();
    q.pauseAdRequests = allowed && !hosted ? 0 : 1;
    if (!allowed || hosted || document.getElementById("adsbygoogle-js")) return;
    const s = document.createElement("script");
    s.id = "adsbygoogle-js";
    s.async = true;
    s.crossOrigin = "anonymous";
    s.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${ADSENSE_CLIENT}`;
    document.head.appendChild(s);
  }, [allowed, consent?.ads]);

  return null;
}
