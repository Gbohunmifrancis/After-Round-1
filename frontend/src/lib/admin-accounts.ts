"use client";

import { API_URL, ApiError, authFetch, errorFrom, parseJson } from "./http";

/* Admin API for the Emails and Moderation tabs (backend: Endpoints/AccountEndpoints.cs). */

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
  if (!res.ok) throw errorFrom(res.status, body, res.status === 404 ? "Not found on this server." : undefined);
  return body as T;
}

const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

function qs(params: Record<string, string | number | boolean | null | undefined>) {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") s.set(k, String(v));
  const out = s.toString();
  return out ? `?${out}` : "";
}

/* ---------- Emails ---------- */

export interface TemplateDefaults {
  key: string;
  subject: string;
  preheader: string;
  heading: string;
  body: string;
  buttonLabel?: string | null;
  sample: Record<string, string>;
}

export interface EmailTemplateView {
  key: string;
  name: string;
  description: string;
  category: "transactional" | "marketing";
  hasCode: boolean;
  hasButton: boolean;
  placeholders: string[];
  subject: string;
  preheader: string;
  heading: string;
  body: string;
  buttonLabel?: string | null;
  defaults: TemplateDefaults;
  customized: boolean;
  updatedAt?: string | null;
  updatedBy?: string | null;
}

export interface TemplateDraft {
  subject?: string;
  preheader?: string;
  heading?: string;
  body?: string;
  buttonLabel?: string;
}

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

export type EmailStatus = "Pending" | "Sending" | "Sent" | "Failed" | "Cancelled";

export interface OutboxRowView {
  id: string;
  to: string;
  toName?: string | null;
  playerId?: string | null;
  template: string;
  category: string;
  campaignId?: string | null;
  subject: string;
  status: EmailStatus;
  attempts: number;
  createdAt: string;
  nextAttemptAt: string;
  sentAt?: string | null;
  lastError?: string | null;
  providerMessageId?: string | null;
  redacted: boolean;
  html?: string | null;
  text?: string | null;
  headers?: Record<string, string> | null;
}

export interface EmailStatusView {
  transport: "smtp" | "log" | string;
  from: string;
  smtpHost?: string | null;
  webOrigin: string;
  apiOrigin: string;
  last24h: Partial<Record<EmailStatus, number>>;
}

export type Audience = "all" | "active" | "single";

export interface CampaignInput {
  title: string;
  subject?: string;
  preheader?: string;
  body: string;
  imageUrl?: string;
  buttonLabel?: string;
  buttonUrl?: string;
  audience: Audience;
  activeDays?: number;
  singleEmail?: string;
}

export interface CampaignView {
  id: string;
  title: string;
  subject: string;
  audience: Audience;
  activeDays?: number | null;
  singleEmail?: string | null;
  status: "queuing" | "queued" | "failed" | string;
  recipients: number;
  pending: number;
  sent: number;
  failed: number;
  createdBy: string;
  createdAt: string;
  queuedAt?: string | null;
  imageUrl?: string | null;
  buttonLabel?: string | null;
  buttonUrl?: string | null;
  body: string;
}

export interface AudienceView {
  audience: Audience;
  recipients: number;
  description: string;
}

/* ---------- Moderation ---------- */

export interface ModPlayer {
  playerId: string;
  displayName: string;
  username?: string | null;
  email?: string | null;
  avatarId: string;
  role: "player" | "admin" | "guest" | string;
  isBot: boolean;
  isGuest: boolean;
  emailVerified: boolean;
  featureUpdates: boolean;
  createdAt: string;
  lastSeenAt: string;
  lastLoginAt?: string | null;
  suspended: boolean;
  suspendedAt?: string | null;
  suspendedUntil?: string | null;
  suspensionReason?: string | null;
  suspendedBy?: string | null;
  /** Fraud score now (halves weekly): 50+ means an identity check at the next sign-in. */
  fraudScore?: number;
  identityCheckRequired?: boolean;
  hasSecretQuestion?: boolean;
}

export interface Sighting {
  kind: "signup" | "guest" | "upgrade" | "login" | string;
  deviceId?: string | null;
  fingerprint?: string | null;
  ip?: string | null;
  ipPrefix?: string | null;
  device: string;
  at: string;
}

export interface LinkedAccount {
  playerId: string;
  displayName: string;
  username?: string | null;
  email?: string | null;
  role: string;
  suspended: boolean;
  createdAt: string;
  lastSeenAt: string;
  shared: ("device" | "fingerprint" | "network" | string)[];
}

export interface ModPlayerDetail {
  player: ModPlayer;
  sightings: Sighting[];
  linked: LinkedAccount[];
}

export type ClusterBy = "device" | "fingerprint" | "network";

export interface AccountCluster {
  by: ClusterBy;
  value: string;
  accounts: number;
  lastSeen: string;
  allowlisted: boolean;
  players: LinkedAccount[];
}

export interface AllowEntry {
  value: string;
  note?: string | null;
  addedBy?: string | null;
  addedAt: string;
}

export interface GuardPolicy {
  enabled: boolean;
  maxAccountsPerDevice: number;
  maxAccountsPerIpPerDay: number;
  maxAccountsPerFingerprintPerNetworkPerDay: number;
  allowedDevices: AllowEntry[];
  allowedIps: AllowEntry[];
}

export interface SuspendInput {
  reason: string;
  days?: number;
  until?: string;
  indefinite?: boolean;
}

/** A permanent server ban on an address or device (written when a non-admin probes the admin area). */
export interface BanView {
  id: string;
  kind: "ip" | "device";
  value: string;
  reason: string;
  playerId?: string | null;
  createdBy?: string | null;
  createdAt: string;
}

/** An account that looks like a test account (test email domain, test name), for review before deleting. */
export interface TestAccountView {
  playerId: string;
  displayName: string;
  username?: string | null;
  email?: string | null;
  role: string;
  createdAt: string;
  lastSeenAt: string;
  why: string;
}

export interface DeletionResult {
  playerId: string;
  deleted: boolean;
  reason?: string | null;
}

export const adminAccounts = {
  testAccounts: () => request<TestAccountView[]>("/moderation/test-accounts"),
  /** Deletes players and all their data. Refused (per player, with a reason) for admins, bots, live matches and payment history. */
  deletePlayers: (playerIds: string[], reason?: string) => request<DeletionResult[]>("/moderation/players/delete", json("POST", { playerIds, reason })),
  bans: () => request<BanView[]>("/moderation/bans"),
  liftBan: (id: string) => request<void>(`/moderation/bans/${encodeURIComponent(id)}`, { method: "DELETE" }),
  emailStatus: () => request<EmailStatusView>("/emails/status"),
  templates: () => request<EmailTemplateView[]>("/emails/templates"),
  saveTemplate: (key: string, draft: TemplateDraft) => request<EmailTemplateView>(`/emails/templates/${encodeURIComponent(key)}`, json("PUT", draft)),
  resetTemplate: (key: string) => request<EmailTemplateView>(`/emails/templates/${encodeURIComponent(key)}`, { method: "DELETE" }),
  previewTemplate: (key: string, draft: TemplateDraft) => request<RenderedEmail>(`/emails/templates/${encodeURIComponent(key)}/preview`, json("POST", draft)),
  testTemplate: (key: string, draft: TemplateDraft) => request<{ sentTo: string }>(`/emails/templates/${encodeURIComponent(key)}/test`, json("POST", draft)),

  log: (p: { status?: string; template?: string; q?: string; campaignId?: string; take?: number } = {}) => request<OutboxRowView[]>(`/emails/log${qs(p)}`),
  logEntry: (id: string) => request<OutboxRowView>(`/emails/log/${encodeURIComponent(id)}`),
  retry: (id: string) => request<{ retried: boolean }>(`/emails/log/${encodeURIComponent(id)}/retry`, { method: "POST" }),

  previewCampaign: (c: CampaignInput) => request<RenderedEmail>("/emails/campaigns/preview", json("POST", c)),
  audience: (c: CampaignInput) => request<AudienceView>("/emails/campaigns/audience", json("POST", c)),
  testCampaign: (c: CampaignInput) => request<{ sentTo: string }>("/emails/campaigns/test", json("POST", c)),
  sendCampaign: (c: CampaignInput) => request<CampaignView>("/emails/campaigns", json("POST", { campaign: c, confirm: true })),
  campaigns: () => request<CampaignView[]>("/emails/campaigns"),

  searchPlayers: (q: string, filter?: "suspended") => request<ModPlayer[]>(`/moderation/players${qs({ q, filter, take: 30 })}`),
  player: (id: string) => request<ModPlayerDetail>(`/moderation/players/${encodeURIComponent(id)}`),
  suspend: (id: string, input: SuspendInput) => request<ModPlayer>(`/moderation/players/${encodeURIComponent(id)}/suspend`, json("POST", input)),
  reinstate: (id: string, reason?: string) => request<ModPlayer>(`/moderation/players/${encodeURIComponent(id)}/reinstate`, json("POST", { reason })),
  /** Clears the fraud score and its identity check (the admin vouches for the account). */
  clearFraud: (id: string) => request<ModPlayer>(`/moderation/players/${encodeURIComponent(id)}/fraud/clear`, json("POST", {})),
  suspended: () => request<ModPlayer[]>("/moderation/suspended"),
  clusters: (by: ClusterBy, days = 30) => request<AccountCluster[]>(`/moderation/clusters${qs({ by, days })}`),
  policy: () => request<GuardPolicy>("/moderation/policy"),
  savePolicy: (p: Partial<Omit<GuardPolicy, "allowedDevices" | "allowedIps">> & { reason?: string }) => request<GuardPolicy>("/moderation/policy", json("PUT", p)),
  allow: (kind: "device" | "ip", value: string, note?: string) => request<GuardPolicy>("/moderation/allowlist", json("POST", { kind, value, note })),
  unallow: (kind: "device" | "ip", value: string) => request<GuardPolicy>(`/moderation/allowlist${qs({ kind, value })}`, { method: "DELETE" }),
};
