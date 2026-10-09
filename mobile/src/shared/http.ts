import { Platform } from "react-native";
import { emit } from "./events";
import { deviceId } from "./device";
import { usePrefs, useSession, type AuthResult } from "./session";

/**
 * Authenticated fetch for every API module (the same contract as the web's lib/http.ts, so api.ts, game-api.ts, story-api.ts and
 * realtime.ts are shared with the web unchanged). Sessions are a short-lived access JWT plus a rotating refresh token, refreshed
 * shortly before expiry and once after a 401, single-flight.
 *
 * Errors never show server internals: anything that looks technical, every 5xx and every network failure becomes a plain message.
 */

export const API_URL = (process.env.EXPO_PUBLIC_API_URL ?? "https://api.afterround1.tech").replace(/\/$/, "");

export class ApiError extends Error {
  code: string;
  status: number;
  retryAfterSeconds?: number;
  extra: Record<string, unknown>;
  constructor(code: string, message: string, status: number, extra: Record<string, unknown> = {}) {
    super(message);
    this.code = code;
    this.status = status;
    this.extra = extra;
    if (typeof extra.retryAfterSeconds === "number") this.retryAfterSeconds = extra.retryAfterSeconds;
  }
}

export const OFFLINE_MESSAGE = "You're offline. Check your connection and try again.";
const SERVER_MESSAGE = "Something went wrong on our side. Please try again in a moment.";

/** Text that should never reach a player: exception names, SQL, stack frames, infrastructure. */
const TECHNICAL = /exception|npgsql|postgres|\bsql\b|stack ?trace|\bSystem\.|Microsoft\.|\bat [A-Z][\w.]+\(|object reference|null reference|redis|timeout expired|connection string|ef ?core|\bline \d+|\{"/i;

/** A message that is safe and useful to show for this error. */
export function friendlyMessage(status: number, code: string | undefined, detail: string | undefined): string {
  if (status === 0) return OFFLINE_MESSAGE;
  if (status >= 500) return SERVER_MESSAGE;
  if (detail && detail.length <= 240 && !TECHNICAL.test(detail)) return detail;
  switch (status) {
    case 400:
      return "That didn't work. Check what you entered and try again.";
    case 401:
      return "Please sign in again.";
    case 402:
      return "You don't have enough coins for that.";
    case 403:
      return "You can't do that.";
    case 404:
      return "We couldn't find that. It may have ended or been removed.";
    case 409:
      return "That changed while you were looking. Try again.";
    case 429:
      return "Too many tries. Wait a moment and try again.";
    default:
      return code === "NETWORK" ? OFFLINE_MESSAGE : "That didn't work. Please try again.";
  }
}

/** Refresh this long before the access token expires. */
const REFRESH_EARLY_MS = 90_000;
const REQUEST_TIMEOUT_MS = 20_000;

let inflight: Promise<boolean> | null = null;

function expiresAt(): number {
  const at = useSession.getState().accessTokenExpiresAt;
  return at ? Date.parse(at) : 0;
}

const fresh = () => !!useSession.getState().token && expiresAt() - Date.now() > REFRESH_EARLY_MS;

async function callRefresh(rejected?: string | null): Promise<boolean> {
  if (fresh() && (rejected === undefined || useSession.getState().token !== rejected)) return true;
  const refreshToken = useSession.getState().refreshToken;
  if (!refreshToken) return false;
  let res: Response;
  try {
    res = await fetch(`${API_URL}/api/v1/auth/refresh`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ refreshToken }) });
  } catch {
    // Offline: keep the session; the next call retries.
    return !!useSession.getState().token;
  }
  if (!res.ok) {
    if (res.status === 403) {
      const body = parseJson(await res.text().catch(() => "")) as { code?: string; detail?: string } | null;
      if (body?.code === "ACCOUNT_SUSPENDED") {
        emit("suspended", friendlyMessage(403, body.code, body.detail));
        useSession.getState().clear();
      }
    }
    if (res.status === 401 || res.status === 400) useSession.getState().clear();
    return false;
  }
  useSession.getState().setSession((await res.json()) as AuthResult);
  return true;
}

export function refreshSession(rejected?: string | null): Promise<boolean> {
  inflight ??= callRefresh(rejected).finally(() => {
    inflight = null;
  });
  return inflight;
}

export async function getAccessToken(): Promise<string | null> {
  const s = useSession.getState();
  if (!s.token && !s.refreshToken) return null;
  if (!fresh()) await refreshSession();
  return useSession.getState().token;
}

/** Which app this is, for the admin's web vs mobile analytics (sent with every request, and on the hub URLs). */
export const CLIENT_PLATFORM = Platform.OS === "ios" ? "ios" : "android";

export async function authFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const send = async (token: string | null) => {
    const headers = new Headers(init.headers);
    if (token) headers.set("authorization", `Bearer ${token}`);
    if (!headers.has("x-device-id")) headers.set("x-device-id", deviceId());
    headers.set("x-game-speed", usePrefs.getState().speed ?? "Normal");
    headers.set("x-client-platform", CLIENT_PLATFORM);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
    try {
      return await fetch(url, { ...init, headers, signal: init.signal ?? ctrl.signal });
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

/** Problem-details body → ApiError with a message safe to show. */
export function errorFrom(status: number, body: unknown, _fallback?: string): ApiError {
  const b = (body ?? {}) as { code?: string; title?: string; detail?: string; message?: string } & Record<string, unknown>;
  const code = b.code ?? (status >= 500 ? "SERVER" : `HTTP_${status}`);
  const { detail: _d, message: _m, title: _t, ...extra } = b;
  const err = new ApiError(code, friendlyMessage(status, code, b.detail ?? b.message), status, extra);
  if (err.code === "EMAIL_NOT_VERIFIED") emit("verify-email");
  if (err.code === "BANNED") emit("banned");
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

const beforeLogout: (() => Promise<void>)[] = [];

/** Work to do while still signed in, just before signing out (e.g. forgetting this phone's push token). */
export function onBeforeLogout(fn: () => Promise<void>) {
  beforeLogout.push(fn);
}

export async function logout(): Promise<void> {
  const refreshToken = useSession.getState().refreshToken;
  try {
    await Promise.all(beforeLogout.map((fn) => fn().catch(() => undefined)));
    if (refreshToken) {
      await authFetch(`${API_URL}/api/v1/auth/logout`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ refreshToken }) });
    }
  } catch {
    /* offline: the token expires on its own */
  } finally {
    useSession.getState().clear();
  }
}

let keeperTimer: ReturnType<typeof setTimeout> | null = null;

function schedule() {
  if (keeperTimer) clearTimeout(keeperTimer);
  keeperTimer = null;
  if (!useSession.getState().refreshToken) return;
  const due = Math.max(5_000, expiresAt() - Date.now() - REFRESH_EARLY_MS);
  keeperTimer = setTimeout(() => void refreshSession().finally(schedule), due);
}

/** Keeps the access token fresh while the app is open. Returns the stop function. */
export function startSessionKeeper(): () => void {
  const unsub = useSession.subscribe((s, prev) => {
    if (s.accessTokenExpiresAt !== prev.accessTokenExpiresAt || s.refreshToken !== prev.refreshToken) schedule();
  });
  schedule();
  return () => {
    unsub();
    if (keeperTimer) clearTimeout(keeperTimer);
    keeperTimer = null;
  };
}

/** Called when the app returns to the foreground: refresh a stale token straight away. */
export function onForeground() {
  if (useSession.getState().refreshToken && !fresh()) void refreshSession().finally(schedule);
}
