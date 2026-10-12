"use client";

import { API_URL, ApiError, authFetch, errorFrom, parseJson } from "./http";
import { mediaUrl } from "./assets";
import type {
  ActionOutcome,
  CatalogItemView,
  InviteResult,
  InvitesView,
  LeaderboardView,
  PlayerDirectoryView,
  PresenceView,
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
  let res: Response;
  try {
    res = await authFetch(`${API_URL}/api/v1${path}`, { ...init, headers });
  } catch {
    throw new ApiError("NETWORK", "Can't reach the game server. Check your connection.", 0);
  }
  if (res.status === 204) return undefined as T;
  const body = parseJson(await res.text());
  if (!res.ok) throw errorFrom(res.status, body);
  return body as T;
}

/** Duel presses and powers answer 409 with an ActionOutcome body when refused; surface it as an outcome. */
async function action(path: string, body: unknown): Promise<ActionOutcome> {
  try {
    const res = await authFetch(`${API_URL}/api/v1${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const parsed = parseJson(await res.text()) as (Partial<ActionOutcome> & { detail?: string }) | null;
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

export interface FriendRequestView {
  id: string;
  player: PresenceView;
  createdAt: string;
}

/** Friends (online first), requests sent to me, requests I sent. */
export interface FriendsView {
  friends: PresenceView[];
  incoming: FriendRequestView[];
  outgoing: FriendRequestView[];
}

export type FriendRelation = "friend" | "incoming" | "outgoing" | "none";

export interface PlayerSearchHit {
  player: PresenceView;
  relation: FriendRelation;
  requestId?: string | null;
}

/** Lobby events about friends: "FriendOnline", "FriendRequest" and "FriendAccepted". */
export interface FriendEventPayload {
  playerId: string;
  displayName: string;
  username?: string | null;
  avatarId: string;
}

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

  friends: () => call<FriendsView>("/friends"),
  /** Name or @username, at least 2 characters. Accounts only (no bots or guests). */
  searchPlayers: (q: string) => call<PlayerSearchHit[]>(`/friends/search?q=${encodeURIComponent(q)}`),
  addFriend: (playerId: string) => call<FriendsView>("/friends/requests", { method: "POST", body: JSON.stringify({ playerId }) }),
  acceptFriend: (requestId: string) => call<FriendsView>(`/friends/requests/${encodeURIComponent(requestId)}/accept`, { method: "POST" }),
  declineFriend: (requestId: string) => call<FriendsView>(`/friends/requests/${encodeURIComponent(requestId)}/decline`, { method: "POST" }),
  /** Removes a friend, or cancels a request I sent. */
  removeFriend: (playerId: string) => call<FriendsView>(`/friends/${encodeURIComponent(playerId)}`, { method: "DELETE" }),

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
  /** Switch to a free username (402 USERNAME_PREMIUM for premium names). */
  changeUsername: (username: string) => call<UsernameCheck>("/me/username", { method: "PUT", body: JSON.stringify({ username }) }),

  checkUsername: (username: string) => call<UsernameCheck>(`/usernames/check?username=${encodeURIComponent(username)}`),
  premiumUsernames: (q?: string) => call<PremiumUsername[]>(`/usernames/premium${q ? `?q=${encodeURIComponent(q)}` : ""}`),
  buyPremiumUsername: (username: string) => call<UsernameCheck>("/usernames/premium", { method: "POST", body: JSON.stringify({ username }) }),

  /** Matches against the computer played offline in the Android app (the server replays and rewards them). */
  syncOfflineMatches: (matches: unknown[]) => call<{ results: { clientMatchId: string; status: string; won: boolean; rewards: { label: string; currency: string; amount: number }[] }[]; balance: import("./types").Balance; player: import("./types").PlayerView }>("/me/offline-matches", { method: "POST", body: JSON.stringify({ matches }) }),
  leaderboard: (scope: string, skip = 0) => call<LeaderboardView>(`/leaderboards?scope=${encodeURIComponent(scope)}&skip=${skip}`),
  /** The weekly league (everyone with an account): your league, your group of 30 and last week's result. Coins go to Lagos Life players. */
  leagues: () => call<LeagueView>("/leagues"),
  /** The menu's Feedback: an idea, a bug or anything else, straight to the developer. */
  sendFeedback: (body: { kind: "idea" | "bug" | "other"; message: string; page?: string; platform?: "web" | "app" | "lagos" }) =>
    call<{ id: string }>("/feedback", { method: "POST", body: JSON.stringify(body) }),
};

/** One row of a league group (rank 1 first). zone: "up" (moves up on Sunday), "down" (drops), or none. */
export interface LeagueRow {
  rank: number;
  playerId: string;
  displayName: string;
  avatarId: string;
  points: number;
  isMe: boolean;
  zone: "up" | "down" | null;
  /** Plays from Lagos Life: a top-3 finish pays coins. */
  lagosLife: boolean;
}

/** GET /leagues. tier: 0 Bronze … 4 Crown. */
export interface LeagueView {
  week: string;
  endsAt: string;
  tier: number;
  league: string;
  tiers: { tier: number; name: string; prizes: number[] }[];
  groupSize: number;
  promoteTop: number;
  relegateBottom: number;
  group: LeagueRow[] | null;
  me: LeagueRow | null;
  /** missedPrizeCoins: what the finish would have paid from Lagos Life (players outside it win no coins). */
  last: { week: string; tier: number; league: string; rank: number; size: number; outcome: "up" | "down" | "stay"; newTier: number; newLeague: string; prizeCoins: number; missedPrizeCoins: number } | null;
  /** The viewer plays from Lagos Life, so a top-3 finish pays them coins (never true in the app). */
  prizeEligible: boolean;
  /** The viewer can join a group (an account, not a guest). */
  canJoin: boolean;
  /** Where players go to play the league for the prizes. */
  lagosLifeUrl: string;
}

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
