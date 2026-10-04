# After Round 1 — web client

Mobile-first Next.js 16 app (App Router, TypeScript strict, Tailwind v4). Talks to the .NET API over REST and SignalR.

```bash
npm install
cp .env.example .env.local   # NEXT_PUBLIC_API_URL defaults to http://localhost:5080
npm run dev                  # http://localhost:3000
```

Checks: `npx tsc --noEmit`, `npx eslint src`, `npm run build`.

Key folders: `src/lib` (API client, session store, SignalR hook, audio, copy), `src/components` (hands, wheel, finger picker, reveal board, auction sheet, result), `src/app` (routes).
