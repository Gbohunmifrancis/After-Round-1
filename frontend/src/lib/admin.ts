"use client";

import { API_URL, ApiError, authFetch, errorFrom, getAccessToken, parseJson, refreshSession } from "./http";
import type { CharacterKitView } from "./types";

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
  /** Characters: their personality (the admin's edit, else the default in code). */
  kit?: CharacterKitView | null;
  /** Characters: true when an admin edited the personality (Reset returns to the default). */
  kitEdited?: boolean;
}

/** A character's personality as sent from the editor; all of it is replaced on save. */
export interface CharacterKitInput {
  title: string;
  frame: string;
  entrance: string;
  taunts: string[];
  victory: string;
  perks: { kind: string; value: number }[];
  theme?: string | null;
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
  /** Characters: a new personality (replaces the current one). */
  kit?: CharacterKitInput | null;
  /** Characters: go back to the default personality written in code. */
  resetKit?: boolean | null;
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

export type AdminRole = "player" | "admin" | "bot";

export interface AdminPlayersView {
  total: number;
  online: number;
  players: { player: PresenceView; balance: AdminBalance; role: AdminRole; email?: string | null; createdAt?: string; lockedUntil?: string | null }[];
}

export interface WhoAmI {
  actor: string;
  role: "admin";
  player: { id: string; displayName: string; username?: string | null; avatarId: string };
  account: { email?: string | null; role: string };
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
/* Fetch helpers: admins sign in like everyone else (email + password);  */
/* every admin route needs an access token with role=admin.            */
/* ------------------------------------------------------------------ */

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

const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

function qs(params: Record<string, string | number | boolean | null | undefined>) {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") s.set(k, String(v));
  const out = s.toString();
  return out ? `?${out}` : "";
}

/** Multipart upload with progress (fetch can't report upload progress). Field name is "file". Retries once after a token refresh. */
export async function uploadAsset(file: File, onProgress?: (fraction: number) => void): Promise<UploadedAssetView> {
  const send = (token: string | null) =>
    new Promise<{ status: number; body: unknown }>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", `${API_URL}/api/v1/admin/assets`);
      if (token) xhr.setRequestHeader("authorization", `Bearer ${token}`);
      xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
      xhr.onerror = () => reject(new ApiError("NETWORK", "Upload failed: can't reach the game server.", 0));
      xhr.onload = () => resolve({ status: xhr.status, body: parseJson(xhr.responseText) });
      const form = new FormData();
      form.append("file", file, file.name);
      xhr.send(form);
    });
  const token = await getAccessToken();
  let r = await send(token);
  if (r.status === 401 && (await refreshSession(token))) r = await send(await getAccessToken());
  if (r.status >= 200 && r.status < 300) {
    onProgress?.(1);
    return r.body as UploadedAssetView;
  }
  throw errorFrom(r.status, r.body);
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

export interface PushAudience {
  devices: number;
  players: number;
}

export interface PushAudienceInfo {
  audience: PushAudience;
  links: string[];
  maxTitle: number;
  maxBody: number;
  /** Most players a "Chosen players" send can go to. */
  maxSelected?: number;
}

/** One player's note from the menu's Feedback. platform: "web", "app" or "lagos" (Lagos Life). */
export interface FeedbackItem {
  id: string;
  playerId: string;
  displayName: string;
  username: string | null;
  avatarId: string;
  kind: "idea" | "bug" | "other";
  message: string;
  page: string | null;
  platform: string;
  createdAt: string;
  readAt: string | null;
}

/** One open problem from Sentry (backend Infrastructure/SentryIssues.cs). source: where it happened. */
export interface ErrorIssue {
  id: string;
  title: string;
  culprit?: string | null;
  level: string;
  source: "api" | "web" | "app";
  lagosLife: boolean;
  events: number;
  players: number;
  firstSeen: string;
  lastSeen: string;
  isNew: boolean;
  permalink?: string | null;
}

export interface ErrorsView {
  configured: boolean;
  /** Railway variables still to set when not configured. */
  missing: string[];
  period: string;
  totals?: { events: number; players: number; problems: number; newProblems: number; lagosLifeEvents: number } | null;
  issues: ErrorIssue[];
  error?: string | null;
}

/** A Lagos Life tournament as the admin sees it (Game/Tournaments.cs). */
export interface AdminTournament {
  id: string;
  name: string;
  status: "Scheduled" | "Running" | "Finishing" | "Finished" | "Cancelled";
  auto: boolean;
  opensAt: string;
  startsAt: string;
  endsAt: string;
  entryFee: number;
  minPlayers: number;
  prizeCharacterId?: string | null;
  entrants: number;
  pot: number;
  cancelReason?: string | null;
  /** Coins the organisers add on top of the entry fees (part of the pot). */
  bonusPrize: number;
}

/** The daily tournament's settings (the server makes the next one from them). startLagos: "HH:mm", Lagos time. */
export interface TournamentDaily {
  enabled: boolean;
  startLagos: string;
  minutes: number;
  entryFee: number;
  prizeCharacterId?: string | null;
  minPlayers: number;
  bonusPrize: number;
}

/** Gbedu Hour (Lagos Life): the daily happy hour's time, length and multiplier. */
export interface GbeduSettings {
  enabled: boolean;
  startLagos: string;
  minutes: number;
  multiplier: number;
}

export const admin = {
  tournaments: () => request<AdminTournament[]>("/tournaments"),
  tournamentDaily: () => request<TournamentDaily>("/tournaments/daily"),
  setTournamentDaily: (body: TournamentDaily) => request<TournamentDaily>("/tournaments/daily", json("PUT", body)),
  gbedu: () => request<GbeduSettings>("/gbedu"),
  setGbedu: (body: GbeduSettings) => request<GbeduSettings>("/gbedu", json("PUT", body)),
  updateTournament: (id: string, body: { name?: string; prizeCharacterId?: string; entryFee?: number; minutes?: number; minPlayers?: number; bonusPrize?: number; startsAt?: string }) =>
    request<AdminTournament>(`/tournaments/${encodeURIComponent(id)}`, json("PUT", body)),
  createTournament: (body: { name: string; startsAt: string; minutes: number; entryFee: number; prizeCharacterId?: string | null; minPlayers: number; bonusPrize: number }) =>
    request<AdminTournament>("/tournaments", json("POST", body)),
  cancelTournament: (id: string, reason: string) => request<AdminTournament[]>(`/tournaments/${encodeURIComponent(id)}/cancel`, json("POST", { reason })),
  errors: (source: string, period: string, lagos: boolean) => request<ErrorsView>(`/errors${qs({ source, period, lagos: lagos || undefined })}`),
  whoami: () => request<WhoAmI>("/whoami"),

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

  players: (q?: string, status?: string, skip = 0, take = 50, role?: "admin" | "player") => request<AdminPlayersView>(`/players${qs({ q, status, role, skip, take })}`),
  /** Promote to admin or demote to player (audited; you can't demote yourself). */
  setRole: (playerId: string, role: "admin" | "player", reason?: string) =>
    request<{ role: "admin" | "player" }>(`/players/${encodeURIComponent(playerId)}/role`, json("POST", { role, reason })),
  adjustCoins: (playerId: string, amount: number, reason: string) => request<AdminLedgerEntry>(`/players/${encodeURIComponent(playerId)}/coins`, json("POST", { amount, reason })),

  /** Push notifications to the mobile app: who a message would reach, and sending one (everyone who allows news, or one player). */
  pushAudience: (playerId?: string, playerIds?: string[]) => request<PushAudienceInfo>(`/push/audience${qs({ playerId, playerIds: playerIds?.length ? playerIds.join(",") : undefined })}`),
  sendPush: (body: { title: string; body: string; link: string; playerId?: string; playerIds?: string[] }) => request<PushAudience>("/push", json("POST", body)),

  live: () => request<LiveMatchView[]>("/live"),
  flags: () => request<FeatureFlagsView>("/flags"),
  setGameFlags: (body: { powersEnabled?: boolean; slapDuelEnabled?: boolean; reason: string }) => request<FeatureFlagsView>("/game-flags", json("PUT", body)),
  setFeatureFlags: (body: { auctionEnabled?: boolean; botsEnabled?: boolean; oneVsOneEnabled?: boolean; paymentsEnabled?: boolean; reason: string }) =>
    request<FeatureFlagsView>("/feature-flags", json("PUT", body)),
  audit: (take = 200) => request<AuditEntry[]>(`/audit${qs({ take })}`),

  /** Players' feedback from the menu, newest first (unread only when asked). */
  feedback: (unread = false, take = 200) => request<{ unread: number; items: FeedbackItem[] }>(`/feedback${qs({ unread, take })}`),
  markFeedback: (id: string, read: boolean) => request<{ ok: boolean }>(`/feedback/${encodeURIComponent(id)}/read${qs({ read })}`, json("POST", {})),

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
