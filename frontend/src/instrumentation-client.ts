// Runs before the app (Next.js client instrumentation). Small polyfills so older phones (iOS Safari 15.0–15.3, older Android
// WebViews) can run the app: the build targets them (package.json "browserslist"), but built-ins can't be compiled away.

if (!Array.prototype.at) {
  Object.defineProperty(Array.prototype, "at", {
    configurable: true,
    writable: true,
    value: function at<T>(this: T[], n: number) {
      const i = Math.trunc(n) || 0;
      const k = i < 0 ? this.length + i : i;
      return k < 0 || k >= this.length ? undefined : this[k];
    },
  });
}

if (!String.prototype.at) {
  Object.defineProperty(String.prototype, "at", {
    configurable: true,
    writable: true,
    value: function at(this: string, n: number) {
      const i = Math.trunc(n) || 0;
      const k = i < 0 ? this.length + i : i;
      return k < 0 || k >= this.length ? undefined : this.charAt(k);
    },
  });
}

if (!Object.hasOwn) {
  Object.defineProperty(Object, "hasOwn", {
    configurable: true,
    writable: true,
    value: (o: object, key: PropertyKey) => Object.prototype.hasOwnProperty.call(o, key),
  });
}

if (typeof globalThis.structuredClone !== "function") {
  (globalThis as { structuredClone?: unknown }).structuredClone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
}

// Crash and error reports to Sentry, only when NEXT_PUBLIC_SENTRY_DSN is set (Vercel). Nothing personal is sent (no IP addresses, no
// cookies, no session replay: Lagos Life allows no personal data), and performance is sampled lightly.
import * as Sentry from "@sentry/nextjs";
import { isPlaygama } from "./lib/host";

// Not inside Playgama, whose rules allow no outside analytics or tracking.
const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
if (dsn && !isPlaygama()) {
  Sentry.init({
    dsn,
    environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT ?? process.env.NEXT_PUBLIC_VERCEL_ENV ?? "development",
    // Nothing personal: no user details, cookies, headers, bodies or query strings.
    dataCollection: { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false },
    tracesSampleRate: Number(process.env.NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE ?? 0.05),
    // Browser noise that isn't ours: extensions, a benign layout warning, and requests cut off by leaving the page.
    denyUrls: [/^chrome-extension:\/\//, /^moz-extension:\/\//, /^safari-web-extension:\/\//],
    ignoreErrors: ["ResizeObserver loop limit exceeded", "ResizeObserver loop completed with undelivered notifications", "AbortError", "Load failed", "Failed to fetch"],
  });
}

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
