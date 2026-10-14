"use client";

import { deviceHeaders } from "./device";
import { API_URL, ApiError, adoptSession, authCookieInit, authFetch, errorFrom, parseJson } from "./http";
import { useSession, type AccountInfo, type AuthResult } from "./session";

/** Email verification, forgot / reset password and email preferences (backend: Endpoints/AccountEndpoints.cs). */

export interface CodeSent {
  sent: boolean;
  /** Masked address the code went to (verification only). */
  email?: string | null;
  /** Wait this long before asking for another code. */
  resendAfterSeconds: number;
  expiresInMinutes: number;
}

async function call<T>(path: string, init: RequestInit = {}, auth = true): Promise<T> {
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

const post = (body: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(body) });

function mergeAccount(account: AccountInfo) {
  const s = useSession.getState();
  s.setAccount({ ...(s.account ?? account), ...account });
}

/** Sends a code to the email if it has an account (the answer is the same either way). */
export async function forgotPassword(email: string): Promise<CodeSent> {
  return call<CodeSent>("/auth/password/forgot", { ...post({ email }), headers: await deviceHeaders() }, false);
}

/** Sets the new password with the emailed code; every other session is signed out and this one is signed in fresh. */
export async function resetPassword(email: string, code: string, newPassword: string): Promise<AuthResult> {
  const r = await call<AuthResult>("/auth/password/reset", { ...post({ email, code, newPassword }), headers: await deviceHeaders() }, false);
  await adoptSession(r);
  return r;
}

export const sendVerification = () => call<CodeSent>("/auth/verify-email/send", { method: "POST" });

export async function verifyEmail(code: string): Promise<AccountInfo> {
  const r = await call<{ account: AccountInfo }>("/auth/verify-email", post({ code }));
  mergeAccount(r.account);
  return r.account;
}

export async function setFeatureUpdates(featureUpdates: boolean): Promise<AccountInfo> {
  const r = await call<{ account: AccountInfo }>("/me/email-preferences", { method: "PUT", body: JSON.stringify({ featureUpdates }) });
  mergeAccount(r.account);
  return r.account;
}

export interface Subscription {
  email: string;
  featureUpdates: boolean;
}

const tokenQs = (token: string) => `?token=${encodeURIComponent(token)}`;
export const subscription = (token: string) => call<Subscription>(`/email/subscription${tokenQs(token)}`, {}, false);
export const unsubscribe = (token: string) => call<Subscription>(`/email/unsubscribe${tokenQs(token)}`, { method: "POST" }, false);
export const resubscribe = (token: string) => call<Subscription>(`/email/resubscribe${tokenQs(token)}`, { method: "POST" }, false);

/** "0:42" / "12:05" */
export function mmss(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
