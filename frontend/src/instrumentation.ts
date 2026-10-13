import * as Sentry from "@sentry/nextjs";

/**
 * Server-side crash and error reports to Sentry (server rendering, route handlers, middleware), only when SENTRY_DSN or
 * NEXT_PUBLIC_SENTRY_DSN is set. Nothing personal is sent. The browser side is in instrumentation-client.ts.
 */
export function register() {
  const dsn = process.env.SENTRY_DSN ?? process.env.NEXT_PUBLIC_SENTRY_DSN;
  if (!dsn) return;
  Sentry.init({
    dsn,
    environment: process.env.SENTRY_ENVIRONMENT ?? process.env.VERCEL_ENV ?? "development",
    // Nothing personal: no user details, cookies, headers, bodies or query strings.
    dataCollection: { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false },
    tracesSampleRate: Number(process.env.SENTRY_TRACES_SAMPLE_RATE ?? 0.05),
  });
}

export const onRequestError = Sentry.captureRequestError;
