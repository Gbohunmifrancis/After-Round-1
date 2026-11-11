"use client";

import { create } from "zustand";
import { api, vatarSignIn } from "./api";
import { useSession } from "./session";
import { sound } from "./sound";
import { isPlaygama } from "./host";

/**
 * Lagos Life (the first Vatar world) shows this site in a locked-down frame in its Games app (https://lagoslife.app/developers/docs).
 * The game is opened at /lagos, which turns on "Lagos Life mode" for the rest of the visit (sessionStorage, so it survives reloads in
 * the frame but never leaks into a normal visit). In that mode:
 * - Vatar's SDK gives the player's identity on every frame load: the stored session is kept when it belongs to that same Lagos Life
 *   player, otherwise it signs in (POST /auth/vatar), so two people sharing a phone never see each other's account. No sign-in,
 *   sign-out or account screens of ours.
 * - Coin packs are Lagos Life's own list, paid through Vatar's pay sheet; the server checks and credits each purchase (claims are safe
 *   to repeat), including ones paid while the game was closed (Vatar.purchases() on start, Vatar.onPurchase while open).
 * - Total Round Points go to the Lagos Life leaderboard (Vatar.submitScore: one per 20 s, the latest value wins).
 * - No ads, cookie banner, app install prompts or coin stakes (the server makes every duel with a Lagos Life player practice).
 * - Vatar's pause (backgrounded, pay sheet open) silences the game's audio.
 */

export const VATAR_SDK = "https://lagoslife.app/sdk/vatar-games-v1.js";
const FLAG = "ar1-vatar";

type VatarPurchase = { purchaseId: string; productId: string };

interface VatarSdk {
  init(): Promise<{ player: { id: string; name: string; avatar: string | null }; session: string; mode: "test" | "live" }>;
  session(): Promise<{ session: string; exp: number }>;
  purchase(productId: string): Promise<VatarPurchase>;
  onPurchase(fn: (p: VatarPurchase) => void): () => void;
  purchases(): Promise<Array<VatarPurchase & { id?: string }>>;
  submitScore(n: number): Promise<{ best: number; accepted: boolean }>;
  onPause(fn: () => void): () => void;
  onResume(fn: () => void): () => void;
  /** Staked matches (missing on an SDK without them). */
  match?: VatarMatchApi;
}

/** A Lagos Life match (Vatar.match): the world holds the stakes; our server plays it and posts the result. */
export interface VatarMatch {
  id: string;
  code: string;
  status: "open" | "playing" | "done" | "cancelled" | "void";
  stake: number;
  seats: number;
  players: { id: string; name: string }[];
  me?: string;
  winner?: string | null;
  mode?: "test" | "live";
}

interface VatarMatchApi {
  create(o: { stake: number; seats: number }): Promise<VatarMatch>;
  join(code: string): Promise<VatarMatch>;
  quick(o: { stake: number }): Promise<VatarMatch>;
  current(): Promise<VatarMatch | null>;
  leave(): Promise<unknown>;
  onUpdate(fn: (m: VatarMatch) => void): () => void;
}

/** Vatar.match, or a not_available error when this world's SDK has no matches. */
export async function vatarMatches(): Promise<VatarMatchApi> {
  const sdk = await loadSdk();
  if (!sdk.match) throw Object.assign(new Error("Staked matches aren't available here yet."), { code: "not_available" });
  return sdk.match;
}

/** Plain words for Vatar.match's error codes. */
export function matchErrorMessage(e: unknown): string | null {
  switch (vatarCode(e)) {
    case "cancelled":
      return null;
    case "not_available":
    case "not_multiplayer":
      return "Staked matches aren't switched on for this game yet.";
    case "friendly_only":
      return "Only friendly matches for now: stakes aren't switched on yet.";
    case "limit":
      return "That's over a stake or daily limit. Try a smaller stake, or another opponent.";
    case "not_found":
      return "No open match with that code.";
    case "not_open":
      return "That match is full, has started or is over.";
    case "busy":
      return "Finish what's open in Lagos Life first.";
    case "rate_limited":
      return "Too fast. Wait a few seconds and try again.";
    default:
      return e instanceof Error && e.message ? e.message : "Lagos Life couldn't start the match. Try again.";
  }
}

/** An SDK error: Vatar puts a code on it (cancelled, payment_failed, not_framed, too_soon, …). */
export const vatarCode = (e: unknown): string | undefined => (e as { code?: string } | null)?.code;

let memoryFlag = false;

function framed(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    // A cross-origin parent can make the comparison throw: that is a frame too.
    return true;
  }
}

/** The sites that frame the game (same list as frame-ancestors in next.config.ts). */
const VATAR_WORLDS = ["https://lagoslife.app", "https://www.lagoslife.app", "https://naijalife.app", "https://www.naijalife.app", "https://lagoslife.eliysites.com"];

/**
 * Framed by a Vatar world, whatever page the frame opened (the game address in the Vatar dashboard may be the site root rather than
 * /lagos): the frame's ancestors where the browser lists them (Chrome, Safari), else the referrer of the first load (Firefox).
 */
function framedByVatar(): boolean {
  try {
    const ancestors = (window.location as Location & { ancestorOrigins?: DOMStringList }).ancestorOrigins;
    if (ancestors && ancestors.length > 0) return Array.from(ancestors).some((o) => VATAR_WORLDS.includes(o));
    return !!document.referrer && VATAR_WORLDS.includes(new URL(document.referrer).origin);
  } catch {
    return false;
  }
}

/** True in Lagos Life mode: inside a Vatar world's frame (opened through /lagos, or any page of the site). */
export function inVatar(): boolean {
  if (typeof window === "undefined" || !framed() || isPlaygama()) return false;
  if (memoryFlag) return true;
  try {
    if (sessionStorage.getItem(FLAG) !== null) return true;
  } catch {
    // Storage blocked: fall back to who framed us.
  }
  if (framedByVatar()) {
    memoryFlag = true;
    return true;
  }
  return false;
}

function markVatar(mode: string) {
  memoryFlag = true;
  try {
    sessionStorage.setItem(FLAG, mode);
  } catch {
    // Storage blocked in the frame: the in-memory flag covers this page load.
  }
}

/** Turns Lagos Life mode on before the SDK has answered (the /lagos entry page), so the rest of the app waits for it. */
export function enterVatar() {
  markVatar("pending");
}

interface VatarState {
  status: "off" | "starting" | "ready" | "error";
  mode: "test" | "live" | null;
  error: string | null;
}

/** Where the Lagos Life sign-in is: Shell holds pages until it is ready. */
export const useVatar = create<VatarState>(() => ({ status: "off", mode: null, error: null }));

/** Reactive inVatar() for rendering: false on the server and during hydration. */
export function useInVatar(): boolean {
  const status = useVatar((s) => s.status);
  return status !== "off";
}

let sdkPromise: Promise<VatarSdk> | null = null;

function loadSdk(): Promise<VatarSdk> {
  const w = window as unknown as { Vatar?: VatarSdk };
  if (w.Vatar) return Promise.resolve(w.Vatar);
  sdkPromise ??= new Promise<VatarSdk>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = VATAR_SDK;
    s.async = true;
    s.onload = () => (w.Vatar ? resolve(w.Vatar) : reject(new Error("Lagos Life didn't load.")));
    s.onerror = () => reject(new Error("Couldn't reach Lagos Life. Check your connection and open the game again."));
    document.head.appendChild(s);
  }).catch((e) => {
    sdkPromise = null;
    throw e;
  });
  return sdkPromise;
}

const message = (e: unknown, fallback: string) =>
  vatarCode(e) === "not_framed" ? "Open After Round 1 from the Games app in Lagos Life." : e instanceof Error && e.message ? e.message : fallback;

let starting: Promise<void> | null = null;
let wired = false;

/**
 * Signs in through Lagos Life (single flight): load the SDK, Vatar.init(), POST /auth/vatar. Then, once per page load: pause/resume,
 * purchase listeners, recovery of paid-but-undelivered purchases, and leaderboard updates.
 */
export function startVatar(): Promise<void> {
  starting ??= (async () => {
    useVatar.setState({ status: "starting", error: null });
    const sdk = await loadSdk();
    const init = await sdk.init();
    markVatar(init.mode);
    // Same Lagos Life player as the stored session: keep it (the token refresh keeps it alive) instead of a sign-in on every frame load.
    // A different player on this phone, or no session, signs in afresh.
    const stored = useSession.getState();
    if (!(stored.refreshToken && stored.account?.lagosLifeId === `${init.mode}:${init.player.id}`)) await vatarSignIn(init.session);
    useVatar.setState({ status: "ready", mode: init.mode, error: null });
    if (!wired) {
      wired = true;
      wire(sdk);
    }
  })().catch((e) => {
    starting = null;
    useVatar.setState({ status: "error", error: message(e, "Lagos Life couldn't sign you in. Close the game and open it again.") });
    throw e;
  });
  return starting;
}

/** The access and refresh tokens were lost (refresh failed): sign in again with a fresh Vatar session. */
export async function reauthVatar(): Promise<void> {
  try {
    const sdk = await loadSdk();
    const { session } = await sdk.session();
    await vatarSignIn(session);
  } catch (e) {
    useVatar.setState({ status: "error", error: message(e, "Lagos Life couldn't sign you in again. Close the game and open it again.") });
  }
}

function wire(sdk: VatarSdk) {
  sdk.onPause(() => sound.hold(true));
  sdk.onResume(() => sound.hold(false));
  // Paid outside a purchase() we are waiting on (e.g. confirmed late): credit it.
  sdk.onPurchase((p) => void claim(p.purchaseId).catch(() => undefined));
  // Paid before a crash or a closed tab, never delivered: credit now.
  sdk
    .purchases()
    .then((list) => list.forEach((p) => void claim(p.purchaseId ?? p.id ?? "").catch(() => undefined)))
    .catch(() => undefined);
  // Leaderboard: the lifetime Round Points, whenever they grow.
  let last = useSession.getState().balance?.roundPoints ?? 0;
  if (last > 0) queueScore(last);
  useSession.subscribe((s) => {
    const rp = s.balance?.roundPoints ?? 0;
    if (rp > last) {
      last = rp;
      queueScore(rp);
    }
  });
}

const claiming = new Map<string, Promise<number>>();
/** Paid but not credited yet (Vatar still confirming, or our server unreachable): tried again until it goes through. */
const owed = new Set<string>();
let owedTimer: ReturnType<typeof setInterval> | null = null;

/** Worth trying again: Vatar still confirming, Vatar or our server unreachable, or a server error. */
const retryable = (e: unknown) => {
  const code = vatarCode(e);
  const status = (e as { status?: number } | null)?.status ?? 0;
  return code === "PURCHASE_NOT_PAID" || code === "VATAR_UNAVAILABLE" || code === "NETWORK" || status >= 500;
};

function retryOwed() {
  for (const id of owed) void claim(id).catch(() => undefined);
}

function keepTrying(purchaseId: string) {
  owed.add(purchaseId);
  if (owedTimer || typeof window === "undefined") return;
  owedTimer = setInterval(() => {
    if (owed.size === 0 && owedTimer) {
      clearInterval(owedTimer);
      owedTimer = null;
      return;
    }
    retryOwed();
  }, 30_000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") retryOwed();
  });
}

/** Credits a purchase (the server checks it with Vatar; repeats are harmless). Retries while Vatar is still confirming. Returns the coins. */
function claim(purchaseId: string): Promise<number> {
  if (!purchaseId) return Promise.resolve(0);
  const running = claiming.get(purchaseId);
  if (running) return running;
  const job = (async () => {
    for (const wait of [0, 1500, 4000, 8000]) {
      if (wait) await new Promise((r) => setTimeout(r, wait));
      try {
        const r = await api.vatarClaim(purchaseId);
        owed.delete(purchaseId);
        useSession.getState().setBalance(r.balance);
        return r.coins;
      } catch (e) {
        if (!retryable(e)) {
          owed.delete(purchaseId);
          throw e;
        }
      }
    }
    // Paid, but not credited yet: keep trying in the background (every 30 s and when the game comes back to the front).
    keepTrying(purchaseId);
    throw new Error("Payment received. Your coins are on their way and will appear in a moment. No need to pay again.");
  })().finally(() => claiming.delete(purchaseId));
  claiming.set(purchaseId, job);
  return job;
}

/**
 * Buys a Lagos Life coin pack: Vatar's pay sheet (the game is paused meanwhile), then the server credits it. Resolves with the coins,
 * or null when the player closed the sheet.
 */
export async function buyVatarPack(productId: string): Promise<number | null> {
  const sdk = await loadSdk();
  let paid: VatarPurchase;
  try {
    paid = await sdk.purchase(productId);
  } catch (e) {
    if (vatarCode(e) === "cancelled") return null;
    if (vatarCode(e) === "payment_failed") throw new Error("The payment didn't go through. You weren't charged.");
    if (vatarCode(e) === "busy") throw new Error("A payment is already open. Finish or close it first.");
    // The pack isn't on sale in Lagos Life (not created, still in review, or switched off in the developer dashboard).
    if (vatarCode(e) === "not_for_sale") throw new Error("This coin pack isn't on sale in Lagos Life yet. Try again later.");
    if (vatarCode(e) === "owned") throw new Error("You already own this.");
    if (vatarCode(e) === "off") throw new Error("Payments for this game are switched off in Lagos Life right now.");
    throw new Error(message(e, "Couldn't open the Lagos Life payment."));
  }
  return claim(paid.purchaseId);
}

const SCORE_GAP_MS = 20_500;
let lastScoreAt = 0;
let pendingScore: number | null = null;
let scoreTimer: ReturnType<typeof setTimeout> | null = null;

/** Sends the latest Round Points total, at most once per 20 s (Vatar's limit); a newer total replaces one still waiting. */
function queueScore(n: number) {
  pendingScore = Math.max(pendingScore ?? 0, Math.floor(n));
  if (scoreTimer) return;
  const wait = Math.max(0, lastScoreAt + SCORE_GAP_MS - Date.now());
  scoreTimer = setTimeout(() => void sendScore(), wait);
}

async function sendScore() {
  scoreTimer = null;
  const n = pendingScore;
  if (n === null) return;
  pendingScore = null;
  lastScoreAt = Date.now();
  try {
    const sdk = await loadSdk();
    await sdk.submitScore(n);
  } catch (e) {
    // too_soon / rate_limited: try again after the gap; anything else is dropped (the next match sends the total again).
    if (vatarCode(e) === "too_soon" || vatarCode(e) === "rate_limited") queueScore(n);
  }
}
