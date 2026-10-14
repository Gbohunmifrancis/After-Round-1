import { NextResponse, type NextRequest } from "next/server";

/**
 * A strict script policy for the admin area (a stolen admin session is the most damaging one): only scripts carrying this request's
 * nonce run, plus what they load themselves ('strict-dynamic'), so an injected <script> or inline handler does nothing. The admin area
 * has no ads or partner SDKs; it connects only to the API (REST and the realtime socket) and Sentry. Player pages are served from the
 * CDN as static pages, which a per-request nonce would rule out; they keep the policy in next.config.ts.
 */
const API = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:5080").replace(/\/$/, "");
const API_WS = API.replace(/^http/, "ws");
const SENTRY = (() => {
  try {
    const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
    return dsn ? `https://${new URL(dsn).host}` : "";
  } catch {
    return "";
  }
})();

export function proxy(request: NextRequest) {
  const nonce = btoa(crypto.randomUUID());
  const dev = process.env.NODE_ENV !== "production";
  const csp = [
    "default-src 'self'",
    // 'unsafe-eval' only for the dev server's hot reload.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: ${API}`,
    `media-src 'self' blob: ${API}`,
    "font-src 'self' data:",
    `connect-src 'self' ${API} ${API_WS} ${SENTRY}`.trim(),
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");

  // Next.js reads the nonce from the request's policy and puts it on its own scripts.
  const headers = new Headers(request.headers);
  headers.set("x-nonce", nonce);
  headers.set("content-security-policy", csp);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("content-security-policy", csp);
  return response;
}

export const config = {
  matcher: ["/admin/:path*"],
};
