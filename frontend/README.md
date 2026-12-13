# After Round 1 — web client

Mobile-first Next.js 16 app (App Router, TypeScript strict, Tailwind v4). Talks to the .NET API over REST and SignalR.

```bash
npm install
cp .env.example .env.local   # NEXT_PUBLIC_API_URL defaults to http://localhost:5080
npm run dev                  # http://localhost:3000
```

Checks: `npx tsc --noEmit`, `npx eslint src`, `npm run build`.

Key folders: `src/lib` (API client, session store, SignalR hook, audio, copy), `src/components` (hands, wheel, finger picker, reveal board, auction sheet, result), `src/app` (routes).

## Cloudflare (production)

The site runs on Cloudflare Workers through the OpenNext adapter (`wrangler.jsonc`, `open-next.config.ts`). `NEXT_PUBLIC_*` values are
baked in at build time, so set them in the shell (or the CI's environment) before building:

```bash
export NEXT_PUBLIC_API_URL=https://afterround1-api.francisgbohunmi.workers.dev
export NEXT_PUBLIC_PLAY_STORE_URL=https://play.google.com/store/apps/details?id=com.afterround1.com
# optional: NEXT_PUBLIC_SENTRY_DSN, NEXT_PUBLIC_SENTRY_ENVIRONMENT=production
npm run cf:preview   # build and run it locally in Cloudflare's runtime (http://localhost:8787)
CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... npm run cf:deploy
```

Production deploys run in GitHub Actions (`.github/workflows/deploy-web-cloudflare.yml`) on every push that touches `frontend/`,
with the `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` repository secrets (the workflow lists the optional ones).

`npm run cf:build` is `next build`, then `scripts/cf-middleware-trace.mjs` (fills in a file the admin proxy's bundle needs), then the
OpenNext bundling. `public/_headers` gives Next.js's hashed build files a one-year cache on Cloudflare. The Docker image (`Dockerfile`,
`output: "standalone"`) is unchanged.
