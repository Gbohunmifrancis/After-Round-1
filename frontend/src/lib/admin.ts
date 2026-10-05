"use client";

import { API_URL, ApiError } from "./api";
import { useSession } from "./session";

/* ------------------------------------------------------------------ */
/* Shapes (mirror backend/src/AfterRound1.Api: Content, Domain, Payments) */
/* ------------------------------------------------------------------ */

export type CatalogCategory = "HandSkin" | "Character" | "Outfit" | "RoomTheme" | "ChantPack" | "Sound" | "CoinPack";
export type ItemTier = "Common" | "Rare" | "Epic" | "Legendary" | "Mythic";
export type BotDifficulty = "Chill" | "Sharp" | "Oga";
export type UsernameClass = "System" | "Game" | "Celebrity";

export const TIERS: ItemTier[] = ["Common", "Rare", "Epic", "Legendary", "Mythic"];
export const DIFFICULTIES: BotDifficulty[] = ["Chill", "Sharp", "Oga"];
export const USERNAME_CLASSES: UsernameClass[] = ["System", "Game", "Celebrity"];

/** Tier colours from public/assets/armory/manifest.json. */
export const TIER_COLOR: Record<ItemTier, string> = {
  Common: "#b8c0dc",
  Rare: "#2ed38f",
  Epic: "#e0479e",
  Legendary: "#f6c744",
  Mythic: "#ff8a3d",
};

export interface PowerView {
  kind: string;
  name: string;
  description: string;
  usesPerMatch: number;
}

export interface CatalogItemView {
  id: string;
  category: CatalogCategory;
  name: string;
  description: string;
  priceGameCoins: number;
  priceMoney?: string | null;
  moneyCurrency?: string | null;
  grantsGameCoins: number;
  theme: string;
  defaultOwned: boolean;
  assetUrl?: string | null;
  assets: Record<string, string>;
  tier: ItemTier;
  power: number;
  guard: number;
  powers: PowerView[];
  diabolical: boolean;
  botDifficulty?: BotDifficulty | null;
  soundEvent?: string | null;
  region?: string | null;
  enabled: boolean;
  sortOrder: number;
  updatedAt: string;
}

export interface CatalogItemInput {
  id?: string | null;
  category: CatalogCategory;
  name: string;
  description?: string | null;
  priceGameCoins?: number | null;
  priceMoney?: string | null;
  grantsGameCoins?: number | null;
  theme?: string | null;
  defaultOwned?: boolean | null;
  assetUrl?: string | null;
  assets?: Record<string, string> | null;
  tier?: ItemTier | null;
  power?: number | null;
  guard?: number | null;
  powers?: { kind: string; usesPerMatch: number }[] | null;
  /** "" clears it (the character stops being a bot). */
  botDifficulty?: BotDifficulty | "" | null;
  soundEvent?: string | null;
  region?: string | null;
  enabled?: boolean | null;
  sortOrder?: number | null;
}

export interface UploadedAssetView {
  id: string;
  url: string;
  contentType: string;
  kind: "image" | "audio" | string;
  bytes: number;
  originalName: string;
  uploadedAt: string;
  uploadedBy?: string;
}

export interface SoundEventView {
  event: string;
  label: string;
  uploadedUrl?: string | null;
}

export interface PresenceView {
  playerId: string;
  displayName: string;
  username?: string | null;
  avatarId: string;
  isBot: boolean;
  status: string;
  matchId?: string | null;
  lastSeenAt: string;
  level: number;
  wins: number;
  losses: number;
  matchesPlayed: number;
  characterId?: string | null;
  botDifficulty?: BotDifficulty | null;
}

export interface BotRosterEntry {
  character: CatalogItemView;
  botPlayer?: PresenceView | null;
}

export interface ReservedUsernameView {
  name: string;
  class: UsernameClass;
  priceGameCoins: number;
  forSale: boolean;
  ownerPlayerId?: string | null;
  soldAt?: string | null;
}

export interface AdminBalance {
  roundPoints: number;
  gameCoinsAvailable: number;
  gameCoinsHeld: number;
}

export interface AdminPlayersView {
  total: number;
  online: number;
  players: { player: PresenceView; balance: AdminBalance }[];
}

export interface AdminLedgerEntry {
  id: string;
  playerId: string;
  currency: string;
  amount: number;
  direction: string;
  reasonCode: string;
  balanceBefore: number;
  balanceAfter: number;
  actor: string;
  timestamp: string;
}

export interface LiveMatchView {
  matchId: string;
  mode: string;
  phase: string;
  roundIndex: number;
  createdAt: string;
  players: { playerId: string; displayName: string; isBot: boolean; active: boolean; escaped: boolean }[];
}

export interface FeatureFlagsView {
  auctionEnabled: boolean;
  botsEnabled: boolean;
  oneVsOneEnabled: boolean;
  paymentsEnabled: boolean;
  powersEnabled: boolean;
  slapDuelEnabled: boolean;
}

export interface AuditEntry {
  at: string;
  actor: string;
  action: string;
  target: string;
  detail?: string | null;
}

export type OrderStatus = "Created" | "CheckoutOpen" | "Paid" | "Fulfilled" | "Cancelled" | "Expired" | "Failed" | "Refunded" | "Disputed" | "NeedsReview";
export const ORDER_STATUSES: OrderStatus[] = ["Created", "CheckoutOpen", "Paid", "Fulfilled", "Cancelled", "Expired", "Failed", "Refunded", "Disputed", "NeedsReview"];

export interface AdminOrderView {
  id: string;
  playerId: string;
  productId: string;
  amount: string;
  currency: string;
  status: OrderStatus | string;
  state: string;
  checkoutId?: string | null;
  checkoutStatus?: string | null;
  paymentStatus?: string | null;
  providerStatus?: string | null;
  chargeId?: string | null;
  amountReceived?: string | null;
  flagged: boolean;
  reviewReason?: string | null;
  failureReason?: string | null;
  coinsGranted: number;
  coinsReversed: number;
  coinsDebt: number;
  coinsFrozen: boolean;
  coinsFrozenAmount: number;
  refundId?: string | null;
  refundStatus?: string | null;
  refundReason?: string | null;
  refundedAt?: string | null;
  disputeId?: string | null;
  disputeStatus?: string | null;
  lastWebhookEventId?: string | null;
  createdAt: string;
  updatedAt: string;
  expiresAt?: string | null;
  fulfilledAt?: string | null;
  lastReconciledAt?: string | null;
}

export interface ProcessedWebhookView {
  eventId: string;
  type: string;
  processedAt: string;
  outcome: string;
  orderId?: string | null;
  eventCreatedAt?: string | null;
  deliveries: number;
}

/** Loosely typed: AnalyticsService.Overview is an anonymous object and may grow. */
export interface AnalyticsOverview {
  generatedAt?: string;
  players?: { total?: number; bots?: number; onlineLast5Min?: number };
  matches?: { total?: number; active?: number; completed?: number; abandoned?: number; completionRate?: number; roundsPlayed?: number; withBots?: number; humanOnly?: number };
  economy?: { gameCoinsIssued?: number; gameCoinsSpent?: number; gameCoinsOutstanding?: number; gameCoinsPurchased?: number; roundPointsIssued?: number };
  payments?: { orders?: number; checkoutToSuccessRate?: number; byStatus?: Record<string, number>; webhooksProcessed?: number };
  rooms?: { open?: number; inMatch?: number; stale?: number };
}

/* ------------------------------------------------------------------ */
/* Credentials: an admin key (sessionStorage only) or the player session */
/* ------------------------------------------------------------------ */

export type AdminCredential = { kind: "key"; key: string; name?: string } | { kind: "account" };

const STORAGE_KEY = "ar1-admin-credential";
let credential: AdminCredential | null = null;

export function loadCredential(): AdminCredential | null {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AdminCredential;
    if (parsed?.kind === "account" || (parsed?.kind === "key" && typeof parsed.key === "string")) {
      credential = parsed;
      return parsed;
    }
  } catch {
    /* storage blocked or corrupt: sign in again */
  }
  return null;
}

export function setCredential(next: AdminCredential | null) {
  credential = next;
  try {
    if (next) window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    else window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    /* storage blocked: the credential still lives in memory for this tab */
  }
}

function authHeaders(): Record<string, string> {
  if (credential?.kind === "key") {
    const h: Record<string, string> = { "X-Admin-Key": credential.key };
    if (credential.name?.trim()) h["X-Admin-Name"] = credential.name.trim();
    return h;
  }
  if (credential?.kind === "account") {
    const token = useSession.getState().token;
    if (token) return { authorization: `Bearer ${token}` };
  }
  return {};
}

/* ------------------------------------------------------------------ */
/* Fetch helpers                                                        */
/* ------------------------------------------------------------------ */

function errorFrom(status: number, body: unknown): ApiError {
  const b = (body ?? {}) as { code?: string; title?: string; detail?: string; message?: string };
  const code = b.code ?? b.title ?? `HTTP_${status}`;
  const message = b.detail ?? b.message ?? (status === 404 ? "Not found on this server." : status === 401 ? "Admin sign-in required." : "Something went wrong.");
  return new ApiError(code, message, status);
}

function parse(text: string): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { ...authHeaders(), ...(init.headers as Record<string, string> | undefined) };
  if (init.body && typeof init.body === "string") headers["content-type"] = "application/json";
  let res: Response;
  try {
    res = await fetch(`${API_URL}/api/v1/admin${path}`, { ...init, headers, cache: "no-store" });
  } catch {
    throw new ApiError("NETWORK", "Can't reach the game server. Check your connection.", 0);
  }
  if (res.status === 204) return undefined as T;
  const body = parse(await res.text());
  if (!res.ok) throw errorFrom(res.status, body);
  return body as T;
}

const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

function qs(params: Record<string, string | number | boolean | null | undefined>) {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") s.set(k, String(v));
  const out = s.toString();
  return out ? `?${out}` : "";
}

/** Multipart upload with progress (fetch can't report upload progress). Field name is "file". */
export function uploadAsset(file: File, onProgress?: (fraction: number) => void): Promise<UploadedAssetView> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${API_URL}/api/v1/admin/assets`);
    for (const [k, v] of Object.entries(authHeaders())) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    xhr.onerror = () => reject(new ApiError("NETWORK", "Upload failed: can't reach the game server.", 0));
    xhr.onload = () => {
      const body = parse(xhr.responseText);
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.(1);
        resolve(body as UploadedAssetView);
      } else reject(errorFrom(xhr.status, body));
    };
    const form = new FormData();
    form.append("file", file, file.name);
    xhr.send(form);
  });
}

/** Uploaded files come back as /uploads/... on the API host; built-in art (/assets/...) is served by this app. */
export function assetSrc(url: string | null | undefined): string | undefined {
  // Only same-app (/assets) or API (/uploads) paths are previewed; anything else is never fetched.
  if (!url || !url.startsWith("/") || url.startsWith("//")) return undefined;
  const u = url.replace("{n}", "5");
  return u.startsWith("/uploads/") ? `${API_URL}${u}` : u;
}

export const MAX_UPLOAD_MB = 15;
export const ACCEPTED_UPLOADS = {
  images: ["PNG", "JPEG", "WebP", "GIF"],
  audio: ["MP3", "OGG", "WAV", "WebM", "M4A"],
  accept: "image/png,image/jpeg,image/webp,image/gif,audio/mpeg,audio/ogg,audio/wav,audio/x-wav,audio/webm,audio/mp4,audio/x-m4a,.mp3,.ogg,.wav,.webm,.m4a",
};

/* ------------------------------------------------------------------ */
/* Admin API                                                            */
/* ------------------------------------------------------------------ */

export const admin = {
  whoami: () => request<{ actor: string }>("/whoami"),

  catalog: (category?: CatalogCategory) => request<CatalogItemView[]>(`/catalog${qs({ category })}`),
  createItem: (input: CatalogItemInput) => request<CatalogItemView>("/catalog", json("POST", input)),
  updateItem: (id: string, input: CatalogItemInput) => request<CatalogItemView>(`/catalog/${encodeURIComponent(id)}`, json("PUT", input)),
  setEnabled: (id: string, enabled: boolean) => request<CatalogItemView>(`/catalog/${encodeURIComponent(id)}/enabled`, json("POST", { enabled })),
  powers: () => request<PowerView[]>("/powers"),
  soundEvents: () => request<SoundEventView[]>("/sound-events"),

  assets: (kind?: "image" | "audio") => request<UploadedAssetView[]>(`/assets${qs({ kind })}`),
  deleteAsset: (id: string) => request<void>(`/assets/${encodeURIComponent(id)}`, { method: "DELETE" }),

  bots: () => request<BotRosterEntry[]>("/bots"),

  usernames: (q?: string, cls?: UsernameClass, take = 2000) => request<ReservedUsernameView[]>(`/usernames${qs({ q, class: cls, take })}`),
  saveUsername: (input: { name: string; class: UsernameClass; priceGameCoins?: number; forSale?: boolean }) => request<ReservedUsernameView>("/usernames", json("POST", input)),
  releaseUsername: (name: string) => request<void>(`/usernames/${encodeURIComponent(name)}`, { method: "DELETE" }),

  players: (q?: string, status?: string, skip = 0, take = 50) => request<AdminPlayersView>(`/players${qs({ q, status, skip, take })}`),
  adjustCoins: (playerId: string, amount: number, reason: string) => request<AdminLedgerEntry>(`/players/${encodeURIComponent(playerId)}/coins`, json("POST", { amount, reason })),

  live: () => request<LiveMatchView[]>("/live"),
  flags: () => request<FeatureFlagsView>("/flags"),
  setGameFlags: (body: { powersEnabled?: boolean; slapDuelEnabled?: boolean; reason: string }) => request<FeatureFlagsView>("/game-flags", json("PUT", body)),
  setFeatureFlags: (body: { auctionEnabled?: boolean; botsEnabled?: boolean; oneVsOneEnabled?: boolean; paymentsEnabled?: boolean; reason: string }) =>
    request<FeatureFlagsView>("/feature-flags", json("PUT", body)),
  audit: (take = 200) => request<AuditEntry[]>(`/audit${qs({ take })}`),

  analytics: () => request<AnalyticsOverview>("/analytics/overview"),
  orders: (status?: string, flagged?: boolean, take = 100) => request<AdminOrderView[]>(`/orders${qs({ status, flagged, take })}`),
  order: (id: string) => request<{ order: AdminOrderView; webhooks: ProcessedWebhookView[] }>(`/orders/${encodeURIComponent(id)}`),
  webhooks: (orderId?: string, take = 100) => request<ProcessedWebhookView[]>(`/payments/webhooks${qs({ orderId, take })}`),
  reconcile: (id: string) => request<AdminOrderView>(`/orders/${encodeURIComponent(id)}/reconcile`, { method: "POST" }),
  refund: (id: string, reason: string) => request<AdminOrderView>(`/orders/${encodeURIComponent(id)}/refund`, json("POST", { reason })),
};

/** Turns a catalogue view back into a full input (PUT replaces fields; omitted ones fall back to the stored value server-side). */
export function toInput(i: CatalogItemView): CatalogItemInput {
  const carriesPowers = i.category === "HandSkin" || i.category === "Character";
  return {
    id: i.id,
    category: i.category,
    name: i.name,
    description: i.description,
    priceGameCoins: i.priceGameCoins,
    priceMoney: i.category === "CoinPack" ? i.priceMoney : undefined,
    grantsGameCoins: i.grantsGameCoins,
    theme: i.theme,
    defaultOwned: i.defaultOwned,
    assetUrl: i.assetUrl ?? undefined,
    assets: i.assets,
    tier: i.tier,
    power: i.power,
    guard: i.guard,
    powers: carriesPowers ? i.powers.map((p) => ({ kind: p.kind, usesPerMatch: p.usesPerMatch })) : undefined,
    botDifficulty: i.category === "Character" ? (i.botDifficulty ?? "") : undefined,
    soundEvent: i.category === "Sound" ? i.soundEvent : undefined,
    region: i.region ?? undefined,
    enabled: i.enabled,
    sortOrder: i.sortOrder,
  };
}

export { ApiError };
