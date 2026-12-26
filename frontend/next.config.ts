import { withSentryConfig } from "@sentry/nextjs/config";
import type { NextConfig } from "next";
import { frameAncestors } from "./src/lib/vatar-worlds";

/**
 * Vatar's worlds show the game in a frame in their Games app and Playgama in its catalog (src/lib/vatar-worlds.ts): only those sites may
 * frame it. X-Frame-Options can't list sites, so framing is controlled by CSP frame-ancestors alone (every current browser honours it).
 */
const csp = { key: "Content-Security-Policy", value: `frame-ancestors ${frameAncestors()}; base-uri 'self'; object-src 'none'; form-action 'self'` };

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(self)" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
];

/**
 * Cloudflare adds its visitor counter (Web Analytics) to every page of the site on the way out, unless the page says no-transform. Vatar
 * allows no tracking of players (docs/vatar.md), so pages shown in another site's frame say it. Browsers name what they fetch a page for
 * (Sec-Fetch-Dest); for those that don't, the address the worlds open says it always.
 */
const uncounted = [{ key: "Cache-Control", value: "public, max-age=0, must-revalidate, no-transform" }];

const nextConfig: NextConfig = {
  // Self-contained server (.next/standalone/server.js) for the Docker image (frontend/Dockerfile).
  output: "standalone",
  // Admin uploads (art, music) through Vercel's CDN: cached at the edge (the API marks them immutable) instead of every visitor
  // downloading them from the single API process (lib/assets.ts mediaUrl).
  async rewrites() {
    const api = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "");
    return api ? [{ source: "/uploads/:path*", destination: `${api}/uploads/:path*` }] : [];
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // Never framed by any other site (clickjacking on Buy / Challenge buttons). Not for admin pages: their stricter policy comes from
      // proxy.ts, and OpenNext on Cloudflare would let the one from here replace it (Next.js' own server keeps the proxy's).
      { source: "/((?!admin(?:/|$)).*)", headers: [csp] },
      { source: "/:path*", has: [{ type: "header", key: "sec-fetch-dest", value: "iframe" }], headers: uncounted },
      { source: "/lagos", headers: uncounted },
      // Admin is never framed, not even by those sites.
      { source: "/admin/:path*", headers: [{ key: "X-Frame-Options", value: "DENY" }] },
    ];
  },
};

// Sentry: readable stack traces need the source maps uploaded at build time, which happens only when SENTRY_AUTH_TOKEN (plus SENTRY_ORG and
// SENTRY_PROJECT) are set on Vercel; without them the build is unchanged. Source maps are deleted after upload, never served.
export default withSentryConfig(nextConfig, {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,
  silent: !process.env.CI,
  sourcemaps: { disable: !process.env.SENTRY_AUTH_TOKEN, deleteSourcemapsAfterUpload: true },
  telemetry: false,
});
