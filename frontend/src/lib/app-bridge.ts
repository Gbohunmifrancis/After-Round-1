"use client";

import { useSyncExternalStore } from "react";

/**
 * The Android app (mobile/) shows this site in a WebView whose user agent carries "AR1App". The page and the app talk through
 * window.ReactNativeWebView.postMessage (page → app) and an "ar1-native" window event (app → page, injected by the app):
 * - Google sign-in: Google blocks its web sign-in inside embedded browsers, so in the app the Google button asks the app to sign in
 *   natively and gets the ID token back.
 * - Offline matches: matches against the computer played with no connection are kept by the app and handed to the page once it is
 *   online and signed in; the page syncs them with its own session (POST /me/offline-matches) and reports back.
 * In the app, coin packs aren't sold (Play Store rules for digital goods) and no AdSense ads are shown (not allowed in app WebViews).
 */

type NativeWindow = Window & { ReactNativeWebView?: { postMessage: (data: string) => void } };

export type NativeMessage =
  | { type: "google-result"; credential?: string; error?: string }
  | { type: "offline-matches"; matches: unknown[] }
  | { type: "back" };

export function inApp(): boolean {
  return typeof navigator !== "undefined" && /AR1App/.test(navigator.userAgent);
}

export function postToApp(message: Record<string, unknown>): boolean {
  const rn = typeof window !== "undefined" ? (window as NativeWindow).ReactNativeWebView : undefined;
  if (!rn) return false;
  rn.postMessage(JSON.stringify(message));
  return true;
}

export function onNative(handler: (m: NativeMessage) => void): () => void {
  const listener = (e: Event) => handler((e as CustomEvent<NativeMessage>).detail);
  window.addEventListener("ar1-native", listener);
  return () => window.removeEventListener("ar1-native", listener);
}

/** Native Google sign-in (app only): resolves with the Google ID token, or null when the player cancelled. */
export function nativeGoogleSignIn(): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const stop = onNative((m) => {
      if (m.type !== "google-result") return;
      stop();
      if (m.credential) resolve(m.credential);
      else if (m.error === "cancelled") resolve(null);
      else reject(new Error(m.error ?? "Google sign-in didn't work."));
    });
    if (!postToApp({ type: "google-signin" })) {
      stop();
      reject(new Error("Google sign-in isn't available here."));
    }
  });
}

const noop = () => () => undefined;

/** inApp() for rendering: false on the server and during hydration, then the real answer. */
export function useInApp(): boolean {
  return useSyncExternalStore(noop, inApp, () => false);
}
