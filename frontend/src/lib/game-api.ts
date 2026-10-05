"use client";

import { API_URL, ApiError } from "./api";
import { mediaUrl } from "./assets";
import { useSession } from "./session";
import type {
  ActionOutcome,
  CatalogItemView,
  InviteResult,
  InvitesView,
  LeaderboardView,
  PlayerDirectoryView,
  PowerView,
  PremiumUsername,
  RoomView,
  UsernameCheck,
} from "./types";

/**
 * REST calls for the newer game features (presence, invites, duels, powers, content, usernames). Kept apart from
 * api.ts on purpose; the fetch helper mirrors api.ts's error mapping.
 */
async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { "content-type": "application/json", ...(init.headers as Record<string, string> | undefined) };
  const token = useSession.getState().token;
  if (token) headers.authorization = `Bearer ${token}`;
  let res: Response;
  try {
    res = await fetch(`${API_URL}/api/v1${path}`, { ...init, headers });
  } catch {
    throw new ApiError("NETWORK", "Can't reach the game server. Check your connection.", 0);
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (!res.ok) {
    if (res.status === 401 && token) useSession.getState().clear();
    const b = (body ?? {}) as { code?: string; title?: string; detail?: string; message?: string };
    throw new ApiError(b.code ?? b.title ?? `HTTP_${res.status}`, b.detail ?? b.message ?? "Something went wrong.", res.status);
  }
  return body as T;
}

/** Duel presses and powers answer 409 with an ActionOutcome body when refused; surface it as an outcome. */
async function action(path: string, body: unknown): Promise<ActionOutcome> {
  const token = useSession.getState().token;
  try {
    const res = await fetch(`${API_URL}/api/v1${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    const parsed = text ? (JSON.parse(text) as Partial<ActionOutcome> & { detail?: string }) : null;
    if (parsed && typeof parsed.ok === "boolean") return parsed as ActionOutcome;
    return { ok: res.ok, code: res.ok ? null : `HTTP_${res.status}`, message: parsed?.message ?? parsed?.detail ?? null };
  } catch {
    return { ok: false, code: "NETWORK", message: "Connection hiccup. Try again." };
  }
}

/** Uploaded content lives on the API host ("/uploads/…"); bundled art is served by the frontend ("/assets/…"). */
export function contentUrl(url: string | null | undefined): string | null {
  return url ? mediaUrl(url) : null;
}

export type DirectoryStatus = "online" | "all" | "Online" | "InMatch" | "Spectating" | "Offline";

export const gameApi = {
  directory: (opts: { q?: string; status?: DirectoryStatus; skip?: number; take?: number } = {}) => {
    const p = new URLSearchParams();
    if (opts.q) p.set("q", opts.q);
    if (opts.status) p.set("status", opts.status);
    if (opts.skip) p.set("skip", String(opts.skip));
    p.set("take", String(opts.take ?? 50));
    return call<PlayerDirectoryView>(`/players/directory?${p}`);
  },
  invite: (body: { toPlayerId: string; kind?: "duel" | "room"; roomCode?: string; scoreTarget?: number; ranked?: boolean; useAuction?: boolean }) =>
    call<InviteResult>("/invites", { method: "POST", body: JSON.stringify(body) }),
  invites: () => call<InvitesView>("/invites"),

  pressGauge: (matchId: string, duelId: string, clientActionId?: string) => action(`/matches/${matchId}/duel/press`, { duelId, clientActionId }),
  usePower: (matchId: string, power: string, targetPlayerId: string, clientActionId?: string) => action(`/matches/${matchId}/powers`, { power, targetPlayerId, clientActionId }),

  createRoom: (body: {
    name?: string;
    mode?: string;
    maxPlayers?: number;
    rounds?: number;
    scoreTarget?: number;
    auction?: boolean;
    ranked?: boolean;
    isPublic?: boolean;
    format?: "elimination" | "rounds";
    slapDuel?: "Off" | "Practice" | "Stakes";
    powers?: boolean;
  }) => call<RoomView>("/rooms", { method: "POST", body: JSON.stringify(body) }),

  characters: () => call<CatalogItemView[]>("/content/characters"),
  hands: () => call<CatalogItemView[]>("/content/hands"),
  sounds: () => call<Record<string, string>>("/content/sounds"),
  powers: () => call<PowerView[]>("/content/powers"),

  /** Seat a bot: exactly this character when given, else any character of the difficulty. */
  addBot: (code: string, opts: { characterId?: string; difficulty?: string }) => call<RoomView>(`/rooms/${encodeURIComponent(code)}/bots`, { method: "POST", body: JSON.stringify(opts) }),
  /** Registered players switch to a free username (402 USERNAME_PREMIUM, 403 ACCOUNT_REQUIRED for guests). */
  changeUsername: (username: string) => call<UsernameCheck>("/me/username", { method: "PUT", body: JSON.stringify({ username }) }),

  checkUsername: (username: string) => call<UsernameCheck>(`/usernames/check?username=${encodeURIComponent(username)}`),
  premiumUsernames: (q?: string) => call<PremiumUsername[]>(`/usernames/premium${q ? `?q=${encodeURIComponent(q)}` : ""}`),
  buyPremiumUsername: (username: string) => call<UsernameCheck>("/usernames/premium", { method: "POST", body: JSON.stringify({ username }) }),

  leaderboard: (scope: string) => call<LeaderboardView>(`/leaderboards?scope=${encodeURIComponent(scope)}`),
};

// ---------------------------------------------------------------- cached content

let charactersPromise: Promise<CatalogItemView[]> | null = null;
let handsPromise: Promise<CatalogItemView[]> | null = null;

/** Characters (bots play as them). Cached for the page's life; failures are retried next time. */
export function loadCharacters(): Promise<CatalogItemView[]> {
  charactersPromise ??= gameApi.characters().catch((e) => {
    charactersPromise = null;
    throw e;
  });
  return charactersPromise;
}

export function loadHands(): Promise<CatalogItemView[]> {
  handsPromise ??= gameApi.hands().catch((e) => {
    handsPromise = null;
    throw e;
  });
  return handsPromise;
}
