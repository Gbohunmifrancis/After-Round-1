"use client";

import { API_URL, ApiError, authFetch, errorFrom, parseJson } from "./http";
import type { AdminBalance, AdminLedgerEntry, PresenceView } from "./admin";

/* ------------------------------------------------------------------ */
/* Analytics, the presence-aware Players list, gifts and take-backs.  */
/* Mirrors backend Analytics/AnalyticsReportService.cs, Economy/ItemGrantService.cs, Endpoints/AdminOpsEndpoints.cs. */
/* ------------------------------------------------------------------ */

export interface AnalyticsKpis {
  activeUsers: number;
  avgDau: number;
  dau: number;
  wau: number;
  mau: number;
  stickiness: number;
  newGuests: number;
  newAccounts: number;
  conversions: number;
  guestsCreatedInRangeConverted: number;
  conversionRate: number;
  onlineNow: number;
  inMatchNow: number;
  peakOnline: number;
  peakOnlineAt?: string | null;
  matches: number;
  sessions: number;
  avgSessionSeconds: number;
  coinsEarned: number;
  coinsSpent: number;
  coinsBought: number;
  coinsGifted: number;
  coinsTakenBack: number;
  duels: number;
  duelCoinsMoved: number;
  distinctDevices?: number | null;
  /** Accounts made inside Lagos Life in the range, and Lagos Life players active in it. */
  newLagosLife?: number;
  activeLagosLife?: number;
}

export interface AnalyticsReport {
  timeZone: string;
  from: string;
  to: string;
  today: string;
  includeAdmins: boolean;
  generatedAt: string;
  queryMs: number;
  kpis: AnalyticsKpis;
  active: { day: string; dau: number; wau: number; mau: number; stickiness: number }[];
  /** lagosLife: of the accounts, those made inside Lagos Life. */
  signups: { day: string; guests: number; accounts: number; conversions: number; lagosLife?: number }[];
  retention: { day: string; size: number; d1?: number | null; d7?: number | null; d30?: number | null }[];
  online: { day: string; peak: number; peakInMatch: number; samples: number }[];
  matches: { day: string; mode: string; matches: number }[];
  sessions: { day: string; sessions: number; players: number; avgSeconds: number; medianSeconds: number }[];
  storyFunnel: { number: number; levelId: string; opponent: string; reached: number; cleared: number; clearedInRange: number }[];
  economy: { day: string; earned: number; spent: number; bought: number; gifted: number; takenBack: number; duelWon: number; duelLost: number; reversed: number; other: number }[];
  economyByReason: { day: string; reason: string; direction: string; category: string; coins: number; entries: number }[];
  /** source: "web" (checkout orders), "google_play" (Android in-app purchases, at Google's listed price before its fee) or "lagos_life" (Vatar pay sheet, before Vatar's share). */
  revenue: { day: string; currency: string; orders: number; amount: number; refunds: number; refunded: number; source?: "web" | "google_play" | "lagos_life" }[];
  duels: { day: string; duels: number; coinsWon: number; coinsLost: number }[];
  topPlayers: { playerId: string; displayName: string; username?: string | null; role: string; matches: number; wins: number; roundPoints: number; coins: number; activeDays: number; lagosLife?: boolean }[];
  /** Web vs mobile (the Android and iOS apps): who used each app, who played matches on it, and the matches played there. */
  platforms?: {
    totals: PlatformTotal[];
    webOnly: number;
    mobileOnly: number;
    both: number;
    /** People who played inside Lagos Life (its own platform, never counted as web). */
    lagosLife?: number;
    days: (PlatformTotal & { day: string })[];
  };
}

export interface PlatformTotal {
  platform: "web" | "android" | "ios" | string;
  active: number;
  played: number;
  matches: number;
}

export type AdminRoleName = "player" | "admin" | "guest" | "bot";

export interface AdminPlayerRow {
  player: PresenceView;
  balance: AdminBalance;
  role: AdminRoleName;
  email?: string | null;
  createdAt?: string;
  lockedUntil?: string | null;
  /** Moderation: suspended right now (until null = indefinitely). */
  suspended?: boolean;
  suspendedUntil?: string | null;
  /** Apps used in the last 30 days ("web", "android", "ios"), and the most recent one. */
  platforms?: string[];
  lastPlatform?: string | null;
}

/** Which app filter the Players list applies (apps used in the last 30 days). */
export type PlatformFilter = "all" | "web" | "mobile" | "both" | "lagoslife";

export interface AdminPresencePage {
  total: number;
  /** Signed-up people around now (guests left out). */
  online: number;
  /** Signed-up people per status (guests left out). */
  byStatus: Record<string, number>;
  asOf: string;
  /** How many guests there are; they're listed only under the Guests filter. */
  guests?: number;
  /** Signed-up players by the apps they used in the last `windowDays` days. */
  apps?: { web: number; mobile: number; both: number; webOnly: number; mobileOnly: number; lagosLife?: number; windowDays: number };
  players: AdminPlayerRow[];
}

export interface OwnedItemView {
  itemId: string;
  name: string;
  category: string;
  tier: string;
  assetUrl?: string | null;
  source: string;
  acquiredAt?: string | null;
  equipped: boolean;
  default: boolean;
  storyOnly: boolean;
  unlock?: string | null;
  diabolical: boolean;
}

export interface ItemGrantRow {
  id: number;
  playerId: string;
  itemId: string;
  action: "grant" | "revoke";
  source: "admin" | "streak";
  reason?: string | null;
  actor: string;
  unequipped: boolean;
  at: string;
}

export interface AdminPlayerDetail {
  player: PresenceView;
  balance: AdminBalance;
  role: AdminRoleName;
  email?: string | null;
  createdAt: string;
  lastLoginAt?: string | null;
  dailyStreak: number;
  lastDailyClaim?: string | null;
  equipped: { handSkin: string; outfit: string; roomTheme: string; chantPack: string; character?: string | null };
  inventory: OwnedItemView[];
  itemHistory: ItemGrantRow[];
}

export interface ItemGrantResult {
  action: "grant" | "revoke";
  playerId: string;
  itemId: string;
  itemName: string;
  category: string;
  replayed: boolean;
  unequipped: boolean;
  equippedNow?: string | null;
  at: string;
}

export type PlayerSort = "status" | "lastSeen" | "lastSeenAsc" | "name";

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { ...(init.headers as Record<string, string> | undefined) };
  if (init.body && typeof init.body === "string") headers["content-type"] = "application/json";
  let res: Response;
  try {
    res = await authFetch(`${API_URL}/api/v1/admin${path}`, { ...init, headers, cache: "no-store" });
  } catch {
    throw new ApiError("NETWORK", "Can't reach the game server. Check your connection.", 0);
  }
  if (res.status === 204) return undefined as T;
  const body = parseJson(await res.text());
  if (!res.ok) throw errorFrom(res.status, body, res.status === 404 ? "Not found on this server." : res.status === 401 ? "Admin sign-in required." : res.status === 403 ? "This account is not an admin." : undefined);
  return body as T;
}

function qs(params: Record<string, string | number | boolean | null | undefined>) {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") s.set(k, String(v));
  const out = s.toString();
  return out ? `?${out}` : "";
}

const post = (body: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(body) });

/** A fresh key per user action, so a retried request is applied once. */
export const newKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

export const adminOps = {
  report: (from: string, to: string, admins = false) => request<AnalyticsReport>(`/analytics/report${qs({ from, to, admins })}`),
  players: (o: { q?: string; status?: string; role?: string; sort?: PlayerSort; platform?: PlatformFilter; skip?: number; take?: number }) => request<AdminPresencePage>(`/players${qs(o)}`),
  player: (id: string) => request<AdminPlayerDetail>(`/players/${encodeURIComponent(id)}`),
  gift: (playerId: string, itemId: string, reason: string, idempotencyKey: string) => request<ItemGrantResult>(`/players/${encodeURIComponent(playerId)}/items`, post({ itemId, reason, idempotencyKey })),
  takeBack: (playerId: string, itemId: string, reason: string, idempotencyKey: string) =>
    request<ItemGrantResult>(`/players/${encodeURIComponent(playerId)}/items/${encodeURIComponent(itemId)}/take-back`, post({ reason, idempotencyKey })),
  adjustCoins: (playerId: string, amount: number, reason: string, idempotencyKey: string) =>
    request<AdminLedgerEntry>(`/players/${encodeURIComponent(playerId)}/coins`, post({ amount, reason, idempotencyKey })),
};
