"use client";

import { create } from "zustand";
import { kv } from "./kv";

/**
 * Cookie / storage consent. Essential storage (sign-in session, settings, guest progress on this device) is always on, because
 * the game cannot run without it. Analytics is optional and off until the player opts in; any analytics code must check
 * `analyticsAllowed()` before loading. Ads (Google AdSense, on a few content pages) are non-personalised unless the player opts in
 * to personalised ads (`personalAdsAllowed()`).
 */
export interface Consent {
  v: 1;
  analytics: boolean;
  /** Personalised ads from Google AdSense. Without it, Google shows non-personalised ads only. */
  ads?: boolean;
  decidedAt: string;
}

const KEY = "ar1-consent";

function read(): Consent | null {
  try {
    const raw = kv.getItem(KEY);
    if (!raw) return null;
    const c = JSON.parse(raw) as Consent;
    return c?.v === 1 ? c : null;
  } catch {
    return null;
  }
}

interface ConsentState {
  consent: Consent | null;
  loaded: boolean;
  settingsOpen: boolean;
  load: () => void;
  decide: (analytics: boolean, ads?: boolean) => void;
  openSettings: () => void;
  closeSettings: () => void;
}

export const useConsent = create<ConsentState>((set) => ({
  consent: null,
  loaded: false,
  settingsOpen: false,
  load: () => set({ consent: read(), loaded: true }),
  decide: (analytics, ads = analytics) => {
    const consent: Consent = { v: 1, analytics, ads, decidedAt: new Date().toISOString() };
    try {
      kv.setItem(KEY, JSON.stringify(consent));
    } catch {
      // Storage blocked: the choice holds for this visit only.
    }
    set({ consent, settingsOpen: false });
  },
  openSettings: () => set({ settingsOpen: true }),
  closeSettings: () => set({ settingsOpen: false }),
}));

/** True only after the player opted in to analytics. */
export const analyticsAllowed = () => !!useConsent.getState().consent?.analytics;

/** True only after the player opted in to personalised ads. */
export const personalAdsAllowed = () => !!useConsent.getState().consent?.ads;
