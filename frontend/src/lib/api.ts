"use client";

import { API_URL, ApiError, COOKIE_SESSION, adoptSession, authCookieInit, authFetch, errorFrom, logout, parseJson } from "./http";
import { deviceHeaders } from "./device";
import { isGuestSession, useSession, type AccountInfo, type AuthResult } from "./session";
import type {
  AvatarOptions,
  FeaturedCharacter,
  ActionOutcome,
  DailyClaimResult,
  DailyRewardStatus,
  Balance,
  ChallengeView,
  LeaderboardView,
  LedgerEntry,
  MatchEnvelope,
  MatchHistoryItem,
  OrderView,
  PlayerView,
  QueueStatus,
  RoomView,
  ShopItemView,
} from "./types";

export { API_URL, ApiError, logout };

/** Server-computed order state: "processing" until a verified Bachs webhook decides the order. */
export type PaymentOrderState = "processing" | "fulfilled" | "failed" | "expired" | "cancelled" | "review" | "refunded" | "disputed";
export type PaymentOrderView = OrderView & { state?: PaymentOrderState; refundStatus?: string | null };

async function request<T>(path: string, init: RequestInit = {}, auth = true): Promise<T> {
  // Sign-in calls also receive the refresh cookie (lib/http.ts adoptSession).
  const cookie = path.startsWith("/auth/") ? authCookieInit() : { headers: {} };
  if (cookie.credentials) init = { ...init, credentials: cookie.credentials };
  const headers: Record<string, string> = { "content-type": "application/json", ...cookie.headers, ...(init.headers as Record<string, string> | undefined) };
  const url = `${API_URL}/api/v1${path}`;
  let res: Response;
  try {
    res = auth ? await authFetch(url, { ...init, headers }) : await fetch(url, { ...init, headers });
  } catch {
    throw new ApiError("NETWORK", "Can't reach the game server. Check your connection.", 0);
  }
  if (res.status === 204) return undefined as T;
  const body = parseJson(await res.text());
  if (!res.ok) throw errorFrom(res.status, body);
  return body as T;
}

export interface RegisterBody {
  email: string;
  password: string;
  username: string;
  displayName?: string;
  avatarId?: string;
  acceptTerms: boolean;
}

/** Starts a guest session (no account): same token pair as sign-in, so it survives reloads on this device. */
export async function playAsGuest(displayName?: string): Promise<AuthResult> {
  const r = await request<AuthResult>("/auth/guest", { method: "POST", body: JSON.stringify({ displayName }), headers: await deviceHeaders() }, false);
  await adoptSession(r);
  return r;
}

/**
 * Sign-up (email + password + username). Stores the new session. From a guest session the request carries the guest's token, so the
 * server turns that same player into the account: coins, items, story progress and stats come along.
 */
export async function register(body: RegisterBody): Promise<AuthResult> {
  const fromGuest = isGuestSession(useSession.getState());
  const r = await request<AuthResult>("/auth/register", { method: "POST", body: JSON.stringify(body), headers: await deviceHeaders() }, fromGuest);
  await adoptSession(r);
  return r;
}

/**
 * Sign-in for players and admins alike. Stores the session. Signing in from a guest session switches accounts: the guest's progress stays
 * on the guest (and is lost unless it signs up), so its session is signed out.
 */
export async function login(email: string, password: string): Promise<AuthResult> {
  const before = useSession.getState();
  const guest = isGuestSession(before) ? { token: before.token, refreshToken: before.refreshToken } : null;
  const r = await request<AuthResult>("/auth/login", { method: "POST", body: JSON.stringify({ email, password }), headers: await deviceHeaders() }, false);
  await adoptSession(r);
  // A guest whose token lives in the cookie can't be signed out separately (the cookie now holds the new session): it expires.
  if (guest?.token && guest.refreshToken && guest.refreshToken !== COOKIE_SESSION) {
    fetch(`${API_URL}/api/v1/auth/logout`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${guest.token}` },
      body: JSON.stringify({ refreshToken: guest.refreshToken }),
    }).catch(() => undefined);
  }
  return r;
}

/** A few characters with powers for the sign-up page (no sign-in needed). */
export async function featuredCharacters(): Promise<FeaturedCharacter[]> {
  return request("/characters/featured", {}, false);
}

/** Which sign-in methods the API has switched on (Google needs its web client id). */
export async function authProviders(): Promise<{ google: { webClientId: string } | null }> {
  return request("/auth/providers", {}, false);
}

/**
 * Sign in or sign up with a Google ID token (the Google button). A new Google account answers GOOGLE_DETAILS_REQUIRED (with email and a
 * suggested username) until the username and terms come along. From a guest session, sign-up keeps the guest; signing in to an existing
 * account leaves the guest behind, as with email sign-in.
 */
export async function googleSignIn(body: { credential: string; username?: string; displayName?: string; avatarId?: string; acceptTerms?: boolean }): Promise<AuthResult> {
  const before = useSession.getState();
  const guest = isGuestSession(before) ? { id: before.player?.id, token: before.token, refreshToken: before.refreshToken } : null;
  const r = await request<AuthResult>("/auth/google", { method: "POST", body: JSON.stringify(body), headers: await deviceHeaders() }, !!guest);
  await adoptSession(r);
  if (guest?.token && guest.refreshToken && guest.refreshToken !== COOKIE_SESSION && r.player.id !== guest.id) {
    fetch(`${API_URL}/api/v1/auth/logout`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${guest.token}` },
      body: JSON.stringify({ refreshToken: guest.refreshToken }),
    }).catch(() => undefined);
  }
  return r;
}

/** Inside Lagos Life: the Vatar SDK's session token signs in (or first creates) the player's account. Stores the session. */
export async function vatarSignIn(session: string): Promise<AuthResult> {
  const r = await request<AuthResult>("/auth/vatar", { method: "POST", body: JSON.stringify({ session }), headers: await deviceHeaders() }, false);
  await adoptSession(r);
  return r;
}

/**
 * Inside Playgama: signs in (or first creates) the player's account, with no screen of ours. Playgama vouches for a player signed in to
 * Playgama (`authorization` is bridge.player.extra); everyone else is known by the random key the game keeps in Playgama's storage.
 */
export async function playgamaSignIn(body: { authorization?: Record<string, unknown> | null; deviceKey: string; name?: string | null }): Promise<AuthResult> {
  const r = await request<AuthResult>("/auth/playgama", { method: "POST", body: JSON.stringify(body), headers: await deviceHeaders() }, false);
  await adoptSession(r);
  return r;
}

/** A coin pack sold inside Playgama (Playgama's catalog has the price). */
export interface PlaygamaProduct {
  productId: string;
  name: string;
  coins: number;
}

/** A coin pack sold inside Lagos Life (its own list and naira price; paid through Vatar's pay sheet). */
export interface VatarProduct {
  productId: string;
  name: string;
  coins: number;
  priceNaira: number;
}

/** After unusual activity: email + password again, plus the answer to the secret question. Starts a session when right. */
export async function identityCheck(email: string, password: string, answer: string): Promise<AuthResult> {
  const r = await request<AuthResult>("/auth/identity-check", { method: "POST", body: JSON.stringify({ email, password, answer }), headers: await deviceHeaders() }, false);
  await adoptSession(r);
  return r;
}

/** Sets or changes the secret question (the current password is needed). */
export async function setSecretQuestion(question: string, answer: string, password: string): Promise<void> {
  const r = await request<{ account: AccountInfo }>("/me/secret-question", { method: "PUT", body: JSON.stringify({ question, answer, password }) });
  useSession.getState().setAccount(r.account);
}

export async function refreshBalance(): Promise<Balance> {
  const me = await request<{ player: PlayerView; balance: Balance; account?: AccountInfo }>("/me");
  const s = useSession.getState();
  s.setPlayer(me.player);
  s.setBalance(me.balance);
  if (me.account) s.setAccount(me.account);
  return me.balance;
}

export const api = {
  usernameAvailable: (username: string) => request<{ username: string; available: boolean }>(`/auth/username-available?username=${encodeURIComponent(username)}`, {}, false),
  daily: () => request<DailyRewardStatus>("/rewards/daily"),
  claimDaily: () => request<DailyClaimResult>("/rewards/daily/claim", { method: "POST" }),
  /** `features`: what this server has switched on (older servers leave it out), e.g. "match-chat". */
  me: () => request<{ player: PlayerView; balance: Balance; account: AccountInfo; features?: string[] }>("/me"),
  /** Finished matches (durable history). */
  matchHistory: (take = 20) => request<MatchHistoryItem[]>(`/me/matches?take=${take}`),
  /** The profile-picture chooser: starter faces and every character's picture (owned ones usable). */
  avatarOptions: () => request<AvatarOptions>("/me/avatars"),
  updateProfile: (body: { displayName?: string; avatarId?: string; city?: string; tagline?: string }) => request<PlayerView>("/me", { method: "PUT", body: JSON.stringify(body) }),
  ledger: () => request<LedgerEntry[]>("/me/ledger"),
  onlinePlayers: () => request<PlayerView[]>("/players/online"),
  player: (id: string) => request<PlayerView>(`/players/${encodeURIComponent(id)}`),

  rooms: () => request<RoomView[]>("/rooms"),
  createRoom: (body: { name?: string; mode?: string; maxPlayers?: number; rounds?: number; scoreTarget?: number; auction?: boolean; ranked?: boolean; isPublic?: boolean }) =>
    request<RoomView>("/rooms", { method: "POST", body: JSON.stringify(body) }),
  room: (code: string) => request<RoomView>(`/rooms/${encodeURIComponent(code)}`),
  joinRoom: (code: string) => request<RoomView>(`/rooms/${encodeURIComponent(code)}/join`, { method: "POST" }),
  leaveRoom: (code: string) => request<RoomView>(`/rooms/${encodeURIComponent(code)}/leave`, { method: "POST" }),
  addBot: (code: string, difficulty: string) => request<RoomView>(`/rooms/${encodeURIComponent(code)}/bots`, { method: "POST", body: JSON.stringify({ difficulty }) }),
  startRoom: (code: string) => request<MatchEnvelope>(`/rooms/${encodeURIComponent(code)}/start`, { method: "POST" }),

  queue: (scoreTarget: number, ranked = false) => request<QueueStatus>("/matchmaking/queue", { method: "POST", body: JSON.stringify({ scoreTarget, ranked }) }),
  queueStatus: () => request<QueueStatus>("/matchmaking/status"),
  leaveQueue: () => request<void>("/matchmaking/queue", { method: "DELETE" }),
  /** characterId: play that bot character (at this difficulty); none: any bot, dealt at random. */
  computerMatch: (difficulty: string, scoreTarget: number, auction: boolean, characterId?: string | null) =>
    request<MatchEnvelope>("/matches/computer", { method: "POST", body: JSON.stringify({ difficulty, scoreTarget, auction, characterId: characterId ?? undefined }) }),

  createChallenge: (body: { challengedPlayerId?: string; scoreTarget: number; ranked?: boolean; useAuction?: boolean }) =>
    request<ChallengeView>("/challenges", { method: "POST", body: JSON.stringify(body) }),
  incomingChallenges: () => request<ChallengeView[]>("/challenges/incoming"),
  challengeByToken: (token: string) => request<ChallengeView>(`/challenges/by-token/${encodeURIComponent(token)}`),
  acceptChallengeByToken: (token: string) => request<MatchEnvelope>(`/challenges/by-token/${encodeURIComponent(token)}/accept`, { method: "POST" }),
  acceptChallenge: (id: string) => request<MatchEnvelope>(`/challenges/${encodeURIComponent(id)}/accept`, { method: "POST" }),
  declineChallenge: (id: string) => request<void>(`/challenges/${encodeURIComponent(id)}/decline`, { method: "POST" }),

  match: (id: string) => request<MatchEnvelope>(`/matches/${encodeURIComponent(id)}`),
  selectTarget: (roundId: string, target: number, clientActionId?: string) =>
    request<ActionOutcome>(`/rounds/${encodeURIComponent(roundId)}/target`, { method: "POST", body: JSON.stringify({ target, clientActionId }) }),
  selectFinger: (roundId: string, value: number, clientActionId?: string) =>
    request<ActionOutcome>(`/rounds/${encodeURIComponent(roundId)}/finger`, { method: "POST", body: JSON.stringify({ value, clientActionId }) }),
  lock: (roundId: string, clientActionId?: string) => request<ActionOutcome>(`/rounds/${encodeURIComponent(roundId)}/lock`, { method: "POST", body: JSON.stringify({ clientActionId }) }),
  bid: (auctionId: string, amount: number, clientActionId?: string) =>
    request<ActionOutcome>(`/auctions/${encodeURIComponent(auctionId)}/bids`, { method: "POST", body: JSON.stringify({ amount, clientActionId }) }),
  rematch: (matchId: string) => request<{ newMatchId?: string | null }>(`/matches/${encodeURIComponent(matchId)}/rematch`, { method: "POST" }),
  leaveMatch: (matchId: string) => request<void>(`/matches/${encodeURIComponent(matchId)}/leave`, { method: "POST" }),
  /** Asks that this match stands still, or goes on; it only does when nobody else at the table is waiting. Sent even as the page goes to the background. */
  pauseMatch: (matchId: string, paused: boolean) =>
    request<{ paused: boolean }>(`/matches/${encodeURIComponent(matchId)}/pause`, { method: "POST", body: JSON.stringify({ paused }), keepalive: true }),

  catalog: () => request<ShopItemView[]>("/shop/catalog"),
  purchase: (itemId: string) => request<{ item: ShopItemView; balance: Balance }>("/shop/purchase", { method: "POST", body: JSON.stringify({ itemId, idempotencyKey: `${itemId}:${Date.now()}` }) }),
  equip: (itemId: string) => request<ShopItemView>("/shop/equip", { method: "POST", body: JSON.stringify({ itemId }) }),
  leaderboard: (scope: string, skip = 0) => request<LeaderboardView>(`/leaderboards?scope=${scope}&skip=${skip}`),

  playgamaProducts: () => request<PlaygamaProduct[]>("/playgama/products"),
  /** Before bridge.payments.purchase: the externalId that ties the purchase to this player and pack. */
  playgamaIntent: (productId: string) => request<{ externalId: string }>("/playgama/purchases/intent", { method: "POST", body: JSON.stringify({ productId }) }),
  /** After it: the purchase's JWT; the server checks it with Playgama and credits the coins once per order (safe to repeat). */
  playgamaClaim: (productId: string, jwt: string) =>
    request<{ status: "credited" | "already_credited"; coins: number; balance: Balance }>("/playgama/purchases/claim", { method: "POST", body: JSON.stringify({ productId, jwt }) }),
  vatarProducts: () => request<VatarProduct[]>("/vatar/products"),
  /** Lagos Life staked matches: on for this player? The stakes and table sizes offered. */
  vatarStakes: () => request<{ enabled: boolean; stakes: number[]; seats: number[] }>("/vatar/stakes"),
  /** Our match for a Vatar match that is playing (the same one for every seated player). */
  playVatarMatch: (vatarMatchId: string) => request<{ matchId: string }>(`/vatar/matches/${encodeURIComponent(vatarMatchId)}/play`, { method: "POST" }),
  /** Credits a Lagos Life purchase once Vatar confirms it (safe to repeat: credited once). */
  vatarClaim: (purchaseId: string) =>
    request<{ status: "credited" | "already_credited"; coins: number; balance: Balance }>(`/vatar/purchases/${encodeURIComponent(purchaseId)}/claim`, { method: "POST" }),
  createOrder: (productId: string) => request<OrderView>("/orders", { method: "POST", body: JSON.stringify({ productId, idempotencyKey: `${productId}:${Date.now()}` }) }),
  /** With refresh, the server re-reads the Bachs checkout session (throttled) but still only fulfils on the verified webhook. */
  order: (id: string, refresh = false) => request<PaymentOrderView>(`/orders/${encodeURIComponent(id)}${refresh ? "?refresh=true" : ""}`),
  /** Return page: Bachs appends ?checkout_id= to the success URL. */
  orderByCheckout: (checkoutId: string) => request<PaymentOrderView>(`/orders/by-checkout/${encodeURIComponent(checkoutId)}`),
  orders: () => request<OrderView[]>("/orders"),
  simulateWebhook: (orderId: string, type = "collection.succeeded") => request<unknown>("/dev/bachs/simulate", { method: "POST", body: JSON.stringify({ orderId, type }) }),
};
