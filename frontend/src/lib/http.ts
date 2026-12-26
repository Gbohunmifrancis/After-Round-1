"use client";

import { deviceId } from "./device";
import { inVatar } from "./host";
import { usePrefs, useSession, type AuthResult } from "./session";
import { kvSession } from "./kv";

/**
 * Authenticated fetch for every API module (api.ts, game-api.ts, admin.ts, realtime.ts).
 *
 * Sessions are a short-lived access JWT (~30 min) plus a rotating refresh token. The access token is refreshed shortly before it expires
 * (and once after a 401), single-flight: concurrent callers share one refresh, and across tabs a Web Lock plus the persisted store make
 * sure only one tab spends the refresh token (spending an old one would sign every tab out: the server treats reuse as theft).
 */

export const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:5080").replace(/\/$/, "");

export class ApiError extends Error {
  code: string;
  status: number;
  /** Sign-in backoff and code cooldowns: how long to wait before trying again. */
  retryAfterSeconds?: number;
  /** Any other fields of the problem body (attemptsLeft, suspendedUntil, …). */
  extra: Record<string, unknown>;
  constructor(code: string, message: string, status: number, extra: Record<string, unknown> = {}) {
    super(message);
    this.code = code;
    this.status = status;
    this.extra = extra;
    if (typeof extra.retryAfterSeconds === "number") this.retryAfterSeconds = extra.retryAfterSeconds;
  }
}

/** Set when a refresh finds the account suspended; the login page shows it once. */
export const SUSPENDED_NOTICE_KEY = "ar1-suspended";

/**
 * The refresh token in an HttpOnly cookie (backend Auth/RefreshCookie.cs) instead of in storage scripts can read: what the session
 * stores in its place. Only on the web app's own pages: inside Lagos Life's frame the cookie would be a third-party one, and the
 * session is kept in memory only (each launch signs in again through Vatar).
 */
export const COOKIE_SESSION = "cookie";

export const cookieSessions = () => typeof window !== "undefined" && window.self === window.top;

/** What a call to /auth/* adds to use (and receive) the refresh cookie. */
export function authCookieInit(): { headers: Record<string, string>; credentials?: RequestCredentials } {
  return cookieSessions() ? { headers: { "x-session-cookie": "1" }, credentials: "include" } : { headers: {} };
}

/**
 * Stores a new session. When it came with the token itself (a sign-in, or a refresh from storage) and the browser kept the cookie,
 * the stored token is swapped for the placeholder: from then on it lives only in the HttpOnly cookie. A browser that blocks the cookie
 * (strict tracking protection) keeps the token as before, so nobody is signed out by this.
 */
export async function adoptSession(r: AuthResult): Promise<void> {
  useSession.getState().setSession(r);
  if (!cookieSessions() || !r.refreshToken || r.refreshToken === COOKIE_SESSION) return;
  try {
    const cookie = authCookieInit();
    const res = await fetch(`${API_URL}/api/v1/auth/cookie-check`, {
      method: "POST",
      credentials: cookie.credentials,
      headers: { "content-type": "application/json", ...cookie.headers },
      body: JSON.stringify({ refreshToken: r.refreshToken }),
    });
    const ok = res.ok && ((await res.json()) as { ok?: boolean }).ok === true;
    if (ok && useSession.getState().refreshToken === r.refreshToken) useSession.setState({ refreshToken: COOKIE_SESSION });
  } catch {
    /* offline: the token stays stored; the next refresh tries again */
  }
}

/** Refresh this long before the access token expires. */
const REFRESH_EARLY_MS = 90_000;

let inflight: Promise<boolean> | null = null;

function expiresAt(): number {
  const at = useSession.getState().accessTokenExpiresAt;
  return at ? Date.parse(at) : 0;
}

const fresh = () => !!useSession.getState().token && expiresAt() - Date.now() > REFRESH_EARLY_MS;

/** Re-reads the persisted session (another tab may have refreshed or signed out). */
async function syncFromStorage() {
  try {
    await useSession.persist?.rehydrate();
  } catch {
    /* storage blocked: keep the in-memory session */
  }
}

const REFRESH_TIMEOUT_MS = 15_000;

/** Signed out because the account is suspended: the login page shows why. */
function suspendedSignOut(detail?: string) {
  try {
    kvSession.setItem(SUSPENDED_NOTICE_KEY, detail ?? "Your account is suspended.");
  } catch {
    /* storage blocked */
  }
  useSession.getState().clear();
}

async function callRefresh(rejected?: string | null): Promise<boolean> {
  await syncFromStorage();
  // Another caller or tab already refreshed (and, after a 401, it isn't the token the server just rejected).
  if (fresh() && (rejected === undefined || useSession.getState().token !== rejected)) return true;
  const refreshToken = useSession.getState().refreshToken;
  if (!refreshToken) return false;
  let res: Response;
  // A stalled connection must not hold every request (in every tab, through the shared lock) until the browser gives up.
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), REFRESH_TIMEOUT_MS);
  try {
    const cookie = authCookieInit();
    res = await fetch(`${API_URL}/api/v1/auth/refresh`, {
      method: "POST",
      credentials: cookie.credentials,
      headers: { "content-type": "application/json", ...cookie.headers },
      body: JSON.stringify({ refreshToken }),
      signal: ctrl.signal,
    });
  } catch {
    // Offline or timed out: keep the session, the next call retries.
    return !!useSession.getState().token;
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) {
    if (res.status === 403) {
      // Suspended: sign out here and tell the player why (with the end date) on the login page.
      const body = parseJson(await res.text().catch(() => "")) as { code?: string; detail?: string } | null;
      if (body?.code === "ACCOUNT_SUSPENDED") suspendedSignOut(body.detail);
    }
    if (res.status === 401 || res.status === 400) useSession.getState().clear();
    return false;
  }
  // A session still keeping its token in storage moves it to the cookie here (existing sign-ins switch over on their next refresh).
  await adoptSession((await res.json()) as AuthResult);
  return true;
}

/**
 * Refreshes the session (single-flight across callers and tabs). Resolves false when the user must sign in again.
 * Pass the access token the server just rejected (401) to force a refresh even though it has not expired yet.
 */
export function refreshSession(rejected?: string | null): Promise<boolean> {
  inflight ??= (async () => {
    try {
      const locks = typeof navigator !== "undefined" ? (navigator as Navigator & { locks?: LockManager }).locks : undefined;
      return locks ? await locks.request("ar1-auth-refresh", () => callRefresh(rejected)) : await callRefresh(rejected);
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

/** A Vatar world signs the player in on every page load (lib/vatar.ts): a call that comes earlier waits for that instead of failing. */
function signedInThere(): Promise<string | null> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      stop();
      resolve(useSession.getState().token);
    };
    const stop = useSession.subscribe((s) => s.token && done());
    const timer = setTimeout(done, REFRESH_TIMEOUT_MS);
  });
}

/** A usable access token (refreshed first when it is about to expire), or null when signed out. */
export async function getAccessToken(): Promise<string | null> {
  const s = useSession.getState();
  if (!s.token && !s.refreshToken) return inVatar() ? signedInThere() : null;
  if (!fresh()) await refreshSession();
  return useSession.getState().token;
}

/** Give up on a request after this long: a stalled mobile connection must not leave a button "busy" forever. */
const REQUEST_TIMEOUT_MS = 20_000;

/** fetch with the bearer token; on a 401 the session is refreshed once and the request retried. Times out after 20 s. */
export async function authFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const send = async (token: string | null) => {
    const headers = new Headers(init.headers);
    if (token) headers.set("authorization", `Bearer ${token}`);
    // The device id on every call: it lets the server recognise an admin's device (trusted, never banned), not just sign-ins.
    if (!headers.has("x-device-id")) {
      const id = deviceId();
      if (id) headers.set("x-device-id", id);
    }
    // The player's table speed: the server plays a match at the slowest speed of the people at it.
    headers.set("x-game-speed", usePrefs.getState().speed ?? "Normal");
    headers.set("x-client-platform", "web");
    if (init.signal) return fetch(url, { ...init, headers });
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
    try {
      return await fetch(url, { ...init, headers, signal: ctrl.signal });
    } finally {
      clearTimeout(timer);
    }
  };
  const token = await getAccessToken();
  const res = await send(token);
  if (res.status !== 401 || !useSession.getState().refreshToken) return res;
  if (!(await refreshSession(token))) return res;
  return send(useSession.getState().token);
}

/** Problem-details body → ApiError. */
export function errorFrom(status: number, body: unknown, fallback = "Something went wrong."): ApiError {
  const b = (body ?? {}) as { code?: string; title?: string; detail?: string; message?: string } & Record<string, unknown>;
  const err = new ApiError(b.code ?? b.title ?? `HTTP_${status}`, b.detail ?? b.message ?? fallback, status, b);
  // "Verify your email to …": the verify-email sheet (components/VerifyEmail.tsx) opens wherever the action was tried.
  if (err.code === "EMAIL_NOT_VERIFIED" && typeof window !== "undefined") window.dispatchEvent(new CustomEvent("ar1:verify-email"));
  // Suspended while signed in (the server refuses the session at once): sign out, the login page says why.
  if (err.code === "ACCOUNT_SUSPENDED" && status === 403 && typeof window !== "undefined" && useSession.getState().token) {
    suspendedSignOut(err.message);
    if (!window.location.pathname.startsWith("/login")) window.location.replace("/login");
  }
  // Banned address or device (admin-area probe): nothing else will work, so show the banned page.
  if (err.code === "BANNED" && typeof window !== "undefined" && !window.location.pathname.startsWith("/banned")) window.location.replace("/banned");
  return err;
}

export function parseJson(text: string): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Signs out: revokes this session's refresh-token family on the server, then forgets it locally. */
export async function logout(): Promise<void> {
  const refreshToken = useSession.getState().refreshToken;
  try {
    if (refreshToken) {
      const cookie = authCookieInit();
      await authFetch(`${API_URL}/api/v1/auth/logout`, {
        method: "POST",
        credentials: cookie.credentials,
        headers: { "content-type": "application/json", ...cookie.headers },
        body: JSON.stringify({ refreshToken }),
      });
    }
  } catch {
    /* offline: the token expires on its own */
  } finally {
    useSession.getState().clear();
  }
}

let keeperTimer: ReturnType<typeof setTimeout> | null = null;
let keeperUsers = 0;

function schedule() {
  if (keeperTimer) clearTimeout(keeperTimer);
  keeperTimer = null;
  const s = useSession.getState();
  if (!s.refreshToken) return;
  const due = Math.max(5_000, expiresAt() - Date.now() - REFRESH_EARLY_MS);
  keeperTimer = setTimeout(() => {
    void refreshSession().finally(schedule);
  }, due);
}

function onVisible() {
  if (document.visibilityState === "visible" && useSession.getState().refreshToken && !fresh()) void refreshSession().finally(schedule);
}

function onStorage(e: StorageEvent) {
  if (e.key === "ar1-session") void syncFromStorage().then(schedule);
}

/** Keeps the session fresh while the app is open: refreshes before expiry, on return to the tab, and follows other tabs. */
export function startSessionKeeper(): () => void {
  if (typeof window === "undefined") return () => undefined;
  if (keeperUsers++ === 0) {
    window.addEventListener("storage", onStorage);
    document.addEventListener("visibilitychange", onVisible);
  }
  const unsub = useSession.subscribe((s, prev) => {
    if (s.accessTokenExpiresAt !== prev.accessTokenExpiresAt || s.refreshToken !== prev.refreshToken) schedule();
  });
  schedule();
  return () => {
    unsub();
    if (--keeperUsers === 0) {
      window.removeEventListener("storage", onStorage);
      document.removeEventListener("visibilitychange", onVisible);
      if (keeperTimer) clearTimeout(keeperTimer);
      keeperTimer = null;
    }
  };
}
