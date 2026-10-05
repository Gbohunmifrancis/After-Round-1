"use client";

import { useSession } from "./session";
import type {
  ActionOutcome,
  AuthResult,
  DailyClaimResult,
  DailyRewardStatus,
  Balance,
  ChallengeView,
  LeaderboardView,
  LedgerEntry,
  MatchEnvelope,
  OrderView,
  PlayerView,
  QueueStatus,
  RoomView,
  ShopItemView,
} from "./types";

/** Server-computed order state: "processing" until a verified Bachs webhook decides the order. */
export type PaymentOrderState = "processing" | "fulfilled" | "failed" | "expired" | "cancelled" | "review" | "refunded" | "disputed";
export type PaymentOrderView = OrderView & { state?: PaymentOrderState; refundStatus?: string | null };

export const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:5080").replace(/\/$/, "");

export class ApiError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

async function request<T>(path: string, init: RequestInit = {}, auth = true): Promise<T> {
  const headers: Record<string, string> = { "content-type": "application/json", ...(init.headers as Record<string, string> | undefined) };
  const token = useSession.getState().token;
  if (auth && token) headers.authorization = `Bearer ${token}`;
  let res: Response;
  try {
    res = await fetch(`${API_URL}/api/v1${path}`, { ...init, headers });
  } catch {
    throw new ApiError("NETWORK", "Can't reach the game server. Check your connection.", 0);
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  const body = text ? JSON.parse(text) : null;
  if (!res.ok) {
    if (res.status === 401 && auth) useSession.getState().clear();
    const code = body?.code ?? body?.title ?? `HTTP_${res.status}`;
    const message = body?.detail ?? body?.message ?? "Something went wrong.";
    throw new ApiError(code, message, res.status);
  }
  return body as T;
}

export async function register(body: { displayName?: string; username: string; password: string; email?: string; avatarId?: string; acceptTerms: boolean }): Promise<AuthResult> {
  // If a guest session exists, the server upgrades it so progress carries over.
  const r = await request<AuthResult>("/auth/register", { method: "POST", body: JSON.stringify(body) });
  useSession.getState().setSession(r.token, r.player, r.balance);
  return r;
}

export async function login(username: string, password: string): Promise<AuthResult> {
  const r = await request<AuthResult>("/auth/login", { method: "POST", body: JSON.stringify({ username, password }) }, false);
  useSession.getState().setSession(r.token, r.player, r.balance);
  return r;
}

export async function playAsGuest(displayName?: string): Promise<AuthResult> {
  const r = await request<AuthResult>("/auth/guest", { method: "POST", body: JSON.stringify({ displayName: displayName || null }) }, false);
  useSession.getState().setSession(r.token, r.player, r.balance);
  return r;
}

/** Creates a guest identity if none is stored, and refreshes profile + balance. */
export async function ensureSession(displayName?: string): Promise<PlayerView> {
  const s = useSession.getState();
  if (s.token) {
    try {
      const me = await request<{ player: PlayerView; balance: Balance }>("/me");
      s.setPlayer(me.player);
      s.setBalance(me.balance);
      return me.player;
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 401)) throw e;
    }
  }
  const created = await request<{ token: string; player: PlayerView; balance: Balance }>(
    "/auth/guest",
    { method: "POST", body: JSON.stringify({ displayName: displayName ?? null }) },
    false,
  );
  useSession.getState().setSession(created.token, created.player, created.balance);
  return created.player;
}

export async function refreshBalance(): Promise<Balance> {
  const me = await request<{ player: PlayerView; balance: Balance }>("/me");
  useSession.getState().setPlayer(me.player);
  useSession.getState().setBalance(me.balance);
  return me.balance;
}

export const api = {
  usernameAvailable: (username: string) => request<{ username: string; available: boolean }>(`/auth/username-available?username=${encodeURIComponent(username)}`, {}, false),
  daily: () => request<DailyRewardStatus>("/rewards/daily"),
  claimDaily: () => request<DailyClaimResult>("/rewards/daily/claim", { method: "POST" }),
  me: () => request<{ player: PlayerView; balance: Balance }>("/me"),
  updateProfile: (body: { displayName?: string; avatarId?: string; city?: string; tagline?: string }) => request<PlayerView>("/me", { method: "PUT", body: JSON.stringify(body) }),
  ledger: () => request<LedgerEntry[]>("/me/ledger"),
  onlinePlayers: () => request<PlayerView[]>("/players/online"),
  player: (id: string) => request<PlayerView>(`/players/${id}`),

  rooms: () => request<RoomView[]>("/rooms"),
  createRoom: (body: { name?: string; mode?: string; maxPlayers?: number; rounds?: number; scoreTarget?: number; auction?: boolean; ranked?: boolean; isPublic?: boolean }) =>
    request<RoomView>("/rooms", { method: "POST", body: JSON.stringify(body) }),
  room: (code: string) => request<RoomView>(`/rooms/${code}`),
  joinRoom: (code: string) => request<RoomView>(`/rooms/${code}/join`, { method: "POST" }),
  leaveRoom: (code: string) => request<RoomView>(`/rooms/${code}/leave`, { method: "POST" }),
  addBot: (code: string, difficulty: string) => request<RoomView>(`/rooms/${code}/bots`, { method: "POST", body: JSON.stringify({ difficulty }) }),
  startRoom: (code: string) => request<MatchEnvelope>(`/rooms/${code}/start`, { method: "POST" }),

  queue: (scoreTarget: number, ranked = false) => request<QueueStatus>("/matchmaking/queue", { method: "POST", body: JSON.stringify({ scoreTarget, ranked }) }),
  queueStatus: () => request<QueueStatus>("/matchmaking/status"),
  leaveQueue: () => request<void>("/matchmaking/queue", { method: "DELETE" }),
  computerMatch: (difficulty: string, scoreTarget: number, auction: boolean) =>
    request<MatchEnvelope>("/matches/computer", { method: "POST", body: JSON.stringify({ difficulty, scoreTarget, auction }) }),

  createChallenge: (body: { challengedPlayerId?: string; scoreTarget: number; ranked?: boolean; useAuction?: boolean }) =>
    request<ChallengeView>("/challenges", { method: "POST", body: JSON.stringify(body) }),
  incomingChallenges: () => request<ChallengeView[]>("/challenges/incoming"),
  challengeByToken: (token: string) => request<ChallengeView>(`/challenges/by-token/${token}`),
  acceptChallengeByToken: (token: string) => request<MatchEnvelope>(`/challenges/by-token/${token}/accept`, { method: "POST" }),
  acceptChallenge: (id: string) => request<MatchEnvelope>(`/challenges/${id}/accept`, { method: "POST" }),
  declineChallenge: (id: string) => request<void>(`/challenges/${id}/decline`, { method: "POST" }),

  match: (id: string) => request<MatchEnvelope>(`/matches/${id}`),
  selectTarget: (roundId: string, target: number, clientActionId?: string) =>
    request<ActionOutcome>(`/rounds/${roundId}/target`, { method: "POST", body: JSON.stringify({ target, clientActionId }) }),
  selectFinger: (roundId: string, value: number, clientActionId?: string) =>
    request<ActionOutcome>(`/rounds/${roundId}/finger`, { method: "POST", body: JSON.stringify({ value, clientActionId }) }),
  lock: (roundId: string, clientActionId?: string) => request<ActionOutcome>(`/rounds/${roundId}/lock`, { method: "POST", body: JSON.stringify({ clientActionId }) }),
  bid: (auctionId: string, amount: number, clientActionId?: string) =>
    request<ActionOutcome>(`/auctions/${auctionId}/bids`, { method: "POST", body: JSON.stringify({ amount, clientActionId }) }),
  rematch: (matchId: string) => request<{ newMatchId?: string | null }>(`/matches/${matchId}/rematch`, { method: "POST" }),
  leaveMatch: (matchId: string) => request<void>(`/matches/${matchId}/leave`, { method: "POST" }),

  catalog: () => request<ShopItemView[]>("/shop/catalog"),
  purchase: (itemId: string) => request<{ item: ShopItemView; balance: Balance }>("/shop/purchase", { method: "POST", body: JSON.stringify({ itemId, idempotencyKey: `${itemId}:${Date.now()}` }) }),
  equip: (itemId: string) => request<ShopItemView>("/shop/equip", { method: "POST", body: JSON.stringify({ itemId }) }),
  leaderboard: (scope: string) => request<LeaderboardView>(`/leaderboards?scope=${scope}`),

  createOrder: (productId: string) => request<OrderView>("/orders", { method: "POST", body: JSON.stringify({ productId, idempotencyKey: `${productId}:${Date.now()}` }) }),
  /** With refresh, the server re-reads the Bachs checkout session (throttled) but still only fulfils on the verified webhook. */
  order: (id: string, refresh = false) => request<PaymentOrderView>(`/orders/${encodeURIComponent(id)}${refresh ? "?refresh=true" : ""}`),
  /** Return page: Bachs appends ?checkout_id= to the success URL. */
  orderByCheckout: (checkoutId: string) => request<PaymentOrderView>(`/orders/by-checkout/${encodeURIComponent(checkoutId)}`),
  orders: () => request<OrderView[]>("/orders"),
  simulateWebhook: (orderId: string, type = "collection.succeeded") => request<unknown>("/dev/bachs/simulate", { method: "POST", body: JSON.stringify({ orderId, type }) }),
};
