"use client";
import { inVatar, isPlaygama } from "./host";
import { kv } from "./kv";

/**
 * Device identity for the duplicate-account limits (see /privacy).
 *
 * - A persistent device id: random, made once per browser, kept in localStorage and in a first-party cookie (so clearing one of them
 *   doesn't reset it). It is not shared with anyone else and identifies this browser, not the person.
 * - A light fingerprint hash: browser family, platform, screen size, time zone and language, hashed here so only the hash leaves the
 *   device. No canvas, audio, font or hardware probing.
 *
 * Both are sent as headers on sign-up, sign-in and guest creation only. Clearing site data or using another browser resets them: this
 * stops casual duplicate accounts, not a determined person.
 *
 * Neither exists inside a Vatar world: its rules forbid tracking and fingerprinting players, and it says itself who is playing.
 */

const KEY = "ar1-device-id";
const COOKIE = "ar1_did";
const VALID = /^[A-Za-z0-9_-]{16,64}$/;

function readCookie(): string | null {
  // Playgama's rules forbid cookies: there the id lives in Playgama's storage only (lib/kv.ts).
  if (typeof document === "undefined" || isPlaygama()) return null;
  const m = document.cookie.match(/(?:^|;\s*)ar1_did=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}

function writeCookie(id: string) {
  if (isPlaygama()) return;
  const secure = typeof location !== "undefined" && location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${COOKIE}=${encodeURIComponent(id)}; Max-Age=${60 * 60 * 24 * 730}; Path=/; SameSite=Lax${secure}`;
}

function newId(): string {
  const raw = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
  return `d_${raw.replace(/-/g, "")}`;
}

/** This browser's device id (created on first use); null inside a Vatar world. */
export function deviceId(): string | null {
  if (typeof window === "undefined" || inVatar()) return null;
  let id: string | null = null;
  try {
    id = kv.getItem(KEY);
  } catch {
    /* storage blocked */
  }
  if (!id || !VALID.test(id)) id = readCookie();
  if (!id || !VALID.test(id)) id = newId();
  try {
    kv.setItem(KEY, id);
  } catch {
    /* storage blocked: the cookie still carries it */
  }
  try {
    writeCookie(id);
  } catch {
    /* cookies blocked */
  }
  return id;
}

function browserFamily(ua: string): string {
  const browser = /Edg\//.test(ua) ? "edge" : /OPR\/|Opera/.test(ua) ? "opera" : /SamsungBrowser/.test(ua) ? "samsung" : /Firefox\/|FxiOS/.test(ua) ? "firefox" : /CriOS|Chrome\//.test(ua) ? "chrome" : /Safari\//.test(ua) ? "safari" : "other";
  const os = /Android/.test(ua) ? "android" : /iPhone|iPad|iPod/.test(ua) ? "ios" : /Windows/.test(ua) ? "windows" : /CrOS/.test(ua) ? "chromeos" : /Mac OS X|Macintosh/.test(ua) ? "mac" : /Linux/.test(ua) ? "linux" : "other";
  return `${browser}/${os}`;
}

async function sha256Hex(text: string): Promise<string> {
  try {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    // No SubtleCrypto (plain http on a LAN address): a 64-bit FNV-1a, enough to compare.
    let h = BigInt("0xcbf29ce484222325");
    for (const c of new TextEncoder().encode(text)) {
      h ^= BigInt(c);
      h = (h * BigInt("0x100000001b3")) & BigInt("0xffffffffffffffff");
    }
    return h.toString(16).padStart(16, "0");
  }
}

let fpCache: Promise<string> | null = null;

/** The light fingerprint hash (stable for one browser on one device); null inside a Vatar world. */
export function fingerprint(): Promise<string> | null {
  if (typeof window === "undefined" || inVatar()) return null;
  fpCache ??= (() => {
    const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
    const parts = [
      browserFamily(nav.userAgent),
      nav.userAgentData?.platform ?? nav.platform ?? "",
      `${screen.width}x${screen.height}x${screen.colorDepth}@${Math.round((window.devicePixelRatio || 1) * 100) / 100}`,
      Intl.DateTimeFormat().resolvedOptions().timeZone ?? "",
      nav.language ?? "",
    ];
    return sha256Hex(parts.join("|"));
  })();
  return fpCache;
}

/** Headers for auth calls (sign-up, sign-in, guest, password reset). */
export async function deviceHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {};
  const id = deviceId();
  if (id) headers["x-device-id"] = id;
  try {
    const fp = await fingerprint();
    if (fp) headers["x-device-fp"] = fp;
  } catch {
    /* no fingerprint: the device id still works */
  }
  return headers;
}
