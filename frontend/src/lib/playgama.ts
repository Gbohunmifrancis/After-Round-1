"use client";

import { create } from "zustand";
import { api, playgamaSignIn } from "./api";
import { playgamaBridge, type PlaygamaBridge } from "./host";
import { kv, kvReady } from "./kv";
import { usePrefs, useSession } from "./session";
import { sound } from "./sound";

/**
 * After Round 1 on Playgama (https://wiki.playgama.com). Playgama opens public/playgama/index.html, which loads Playgama's Bridge SDK,
 * initializes it and shows the game in a frame (lib/host.ts finds the Bridge from there). In that mode:
 * - No sign-in screen: every launch signs in through POST /auth/playgama. A player signed in to Playgama keeps one account on every
 *   device (Playgama vouches for player.extra); anyone else is known by a random key kept in Playgama's storage.
 * - Everything the game saves goes to Playgama's storage (lib/kv.ts): no localStorage, sessionStorage or cookies.
 * - Sound follows Playgama: muted while Playgama says audio is off or the game is paused (an ad showing, the tab hidden).
 * - Coin packs are Playgama's (bridge.payments); the server checks each purchase with Playgama and credits it once. Paid but not yet
 *   credited purchases are picked up on the next launch, then consumed so they can be bought again.
 * - A short ad between matches (bridge.advertisement); no other ads, cookie banner, install prompts, coin stakes or outside links.
 * - The Esc key does nothing, and scrolling never carries on into Playgama's page.
 */

interface PlaygamaState {
  status: "off" | "starting" | "ready" | "error";
  error: string | null;
}

/** Where the Playgama sign-in is: Shell holds pages until it is ready. */
export const usePlaygama = create<PlaygamaState>(() => ({ status: "off", error: null }));

/** Reactive "inside Playgama" for rendering: false on the server and during hydration. */
export const useInPlaygama = () => usePlaygama((s) => s.status !== "off");

/** Links to other sites: never inside Playgama unless Playgama allows them on this platform (bridge.platform.isExternalLinksAllowed). */
export const useOutsideLinks = () => {
  const pg = useInPlaygama();
  return !pg || !!playgamaBridge()?.platform.isExternalLinksAllowed;
};

const DEVICE_KEY = "ar1-pg-key";

/** The random key that identifies this player on this device when they aren't signed in to Playgama (kept in Playgama's storage). */
function deviceKey(): string {
  const saved = kv.getItem(DEVICE_KEY);
  if (saved && /^[0-9a-f]{48}$/.test(saved)) return saved;
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  const key = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  kv.setItem(DEVICE_KEY, key);
  return key;
}

async function signIn(bridge: PlaygamaBridge) {
  const player = bridge.player;
  await playgamaSignIn({
    authorization: player.isAuthorized ? player.extra : null,
    deviceKey: deviceKey(),
    name: player.isAuthorized ? player.name : null,
  });
}

let starting: Promise<void> | null = null;
let wired = false;
let pageRules = false;

/**
 * Playgama's page rules: the Esc key does nothing (Playgama uses it to leave full screen), so no dialog closes on it here (each has
 * its own close button); and scrolling inside the game never carries on into Playgama's page around it.
 */
function applyPageRules() {
  if (pageRules) return;
  pageRules = true;
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape" || e.key === "Esc") e.stopImmediatePropagation();
    },
    { capture: true },
  );
  document.documentElement.style.overscrollBehavior = "none";
  document.body.style.overscrollBehavior = "none";
}

/** Signs in through Playgama (single flight): saved data first, then POST /auth/playgama; then sound and unfinished purchases. */
export function startPlaygama(): Promise<void> {
  const bridge = playgamaBridge();
  if (!bridge) return Promise.resolve();
  applyPageRules();
  starting ??= (async () => {
    usePlaygama.setState({ status: "starting", error: null });
    await kvReady();
    await Promise.all([useSession.persist?.rehydrate(), usePrefs.persist?.rehydrate()]);
    await signIn(bridge);
    usePlaygama.setState({ status: "ready", error: null });
    if (!wired) {
      wired = true;
      wire(bridge);
    }
  })().catch((e) => {
    starting = null;
    usePlaygama.setState({ status: "error", error: e instanceof Error && e.message ? e.message : "Couldn't start the game. Try again." });
    throw e;
  });
  return starting;
}

/** The tokens were lost (a refresh failed): sign in again the same way. */
export async function reauthPlaygama(): Promise<void> {
  const bridge = playgamaBridge();
  if (!bridge) return;
  try {
    await signIn(bridge);
  } catch (e) {
    usePlaygama.setState({ status: "error", error: e instanceof Error && e.message ? e.message : "Couldn't sign you in again. Try again." });
  }
}

function wire(bridge: PlaygamaBridge) {
  const events = bridge.EVENT_NAME ?? {};
  let audioOn = bridge.platform.isAudioEnabled !== false;
  let paused = false;
  const apply = () => sound.hold(!audioOn || paused);
  apply();
  try {
    bridge.platform.on(events.AUDIO_STATE_CHANGED ?? "audio_state_changed", (on) => {
      audioOn = on !== false;
      apply();
    });
    bridge.platform.on(events.PAUSE_STATE_CHANGED ?? "pause_state_changed", (isPaused) => {
      paused = !!isPaused;
      apply();
    });
  } catch {
    // An older Bridge without these events: sound stays as set.
  }
  void creditUnfinishedPurchases(bridge);
}

let readySent = false;

/** Tells Playgama the game is loaded and can be played (once, when the first page is on screen). */
export function playgamaGameReady() {
  const bridge = playgamaBridge();
  if (!bridge || readySent) return;
  readySent = true;
  try {
    bridge.platform.sendMessage("game_ready");
  } catch {
    // Nothing to do: Playgama shows the game regardless.
  }
}

let playing = false;

/** gameplay_started / gameplay_stopped around a live match (Playgama uses them for its own pause and ad timing). */
export function playgamaGameplay(on: boolean) {
  const bridge = playgamaBridge();
  if (!bridge || playing === on) return;
  playing = on;
  try {
    bridge.platform.sendMessage(on ? "gameplay_started" : "gameplay_stopped");
  } catch {
    // As above.
  }
}

/** A short ad at a natural break (after a match). Playgama spaces them out (playgama-bridge-config.json) and skips when it has none. */
export function playgamaInterstitial(placement = "match_over") {
  const bridge = playgamaBridge();
  if (!bridge) return;
  try {
    if (bridge.advertisement.isInterstitialSupported !== false) bridge.advertisement.showInterstitial(placement);
  } catch {
    // No ad this time.
  }
}

/** Playgama can sell coin packs here (payments are on for this platform). */
export const playgamaPaymentsSupported = () => !!playgamaBridge()?.payments?.isSupported;

/** Playgama's prices for the coin packs, by product id (Playgama's catalog; the server's list says what each pack gives). */
export async function playgamaPrices(): Promise<Record<string, string>> {
  const bridge = playgamaBridge();
  if (!bridge?.payments?.isSupported) return {};
  try {
    const catalog = await bridge.payments.getCatalog();
    return Object.fromEntries(catalog.map((c) => [c.id, c.price ?? (c.priceValue != null ? `${c.priceValue} ${c.priceCurrencyCode ?? ""}`.trim() : "")]));
  } catch {
    return {};
  }
}

/** The JWT Playgama returns with a purchase (where it sits varies by platform). */
const jwtOf = (p: Record<string, unknown> | null | undefined): string | null => {
  if (!p) return null;
  for (const k of ["jwt", "signature", "token", "purchaseToken"]) if (typeof p[k] === "string" && (p[k] as string).length > 20) return p[k] as string;
  return null;
};

/** Paid but not credited (the game closed during the purchase, or our server was unreachable): credit, then consume. */
async function creditUnfinishedPurchases(bridge: PlaygamaBridge) {
  if (!bridge.payments?.isSupported) return;
  try {
    const list = await bridge.payments.getPurchases();
    for (const p of list) {
      const jwt = jwtOf(p);
      if (!jwt) continue;
      try {
        const r = await api.playgamaClaim(p.id, jwt);
        useSession.getState().setBalance(r.balance);
        await bridge.payments.consumePurchase(p.id);
      } catch {
        // Not confirmed yet, or a pack this player doesn't own: tried again on the next launch.
      }
    }
  } catch {
    // Playgama couldn't list purchases now: the next launch tries again.
  }
}

/**
 * Buys a coin pack through Playgama: the server's externalId ties it to this player and pack, Playgama takes the payment, then the
 * server checks it with Playgama and credits it, and the purchase is consumed so it can be bought again. Resolves with the coins, or
 * null when the player closed Playgama's payment window.
 */
export async function buyPlaygamaPack(productId: string): Promise<number | null> {
  const bridge = playgamaBridge();
  if (!bridge?.payments?.isSupported) throw new Error("Coin packs aren't on sale here.");
  const { externalId } = await api.playgamaIntent(productId);
  let paid: Record<string, unknown> & { id: string };
  try {
    paid = await bridge.payments.purchase(productId, { externalId });
  } catch {
    // Closed, failed or not on sale: Playgama has already told the player, and nothing was charged.
    return null;
  }
  const jwt = jwtOf(paid);
  if (!jwt) throw new Error("Payment received. Your coins will arrive the next time you open the game.");
  for (const wait of [0, 1500, 4000, 8000]) {
    if (wait) await new Promise((r) => setTimeout(r, wait));
    try {
      const r = await api.playgamaClaim(productId, jwt);
      useSession.getState().setBalance(r.balance);
      void Promise.resolve(bridge.payments.consumePurchase(productId)).catch(() => undefined);
      return r.coins;
    } catch (e) {
      const code = (e as { code?: string } | null)?.code;
      const status = (e as { status?: number } | null)?.status ?? 0;
      if (!(code === "PURCHASE_NOT_PAID" || code === "NETWORK" || status >= 500)) throw e;
    }
  }
  throw new Error("Payment received. Your coins are on their way: they'll arrive the next time you open the game. No need to pay again.");
}
