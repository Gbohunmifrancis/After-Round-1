import { withSentryConfig } from "@sentry/nextjs/config";
import type { NextConfig } from "next";

/**
 * Lagos Life (and the other Vatar worlds) show the game in a frame in their Games app (lib/vatar.ts), and Playgama in its catalog
 * (lib/playgama.ts): only those sites may frame it.
 * X-Frame-Options can't list sites, so framing is controlled by CSP frame-ancestors alone (every current browser honours it).
 */
const VATAR_WORLDS = ["https://lagoslife.app", "https://www.lagoslife.app", "https://naijalife.app", "https://www.naijalife.app", "https://lagoslife.eliysites.com"];
/** Playgama shows the game (public/playgama/index.html) in its catalog's frame; the game frame inside it has Playgama as an ancestor too. */
const PLAYGAMA = ["https://playgama.com", "https://*.playgama.com"];

const csp = (frameAncestors: string) => `frame-ancestors ${frameAncestors}; base-uri 'self'; object-src 'none'; form-action 'self'`;

const securityHeaders = [
  // Never framed by any other site (clickjacking on Buy / Challenge buttons).
  { key: "Content-Security-Policy", value: csp(`'self' ${[...VATAR_WORLDS, ...PLAYGAMA].join(" ")}`) },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(self)" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
];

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
      // Admin is never framed, not even by Lagos Life (later entries win for the same header).
      {
        source: "/admin/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: csp("'none'") },
        ],
      },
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
