import * as Sentry from "@sentry/nextjs";
import { framed } from "./host";

/**
 * What crash reports may say about the player: a scrambled id (the first 16 hex characters of SHA-256("ar1:" + playerId), the same on
 * the server and in the app, so Sentry can count the players an error hit; never a name, email or address). Does nothing when Sentry is
 * off: without NEXT_PUBLIC_SENTRY_DSN, and in the frame of a Vatar world or Playgama (instrumentation-client.ts).
 */
export async function tagSentryPlayer(playerId: string | null) {
  if (!process.env.NEXT_PUBLIC_SENTRY_DSN || framed()) return;
  Sentry.setTag("platform", "web");
  if (!playerId || !globalThis.crypto?.subtle) {
    Sentry.setUser(null);
    return;
  }
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`ar1:${playerId}`));
  const id = Array.from(new Uint8Array(digest).slice(0, 8), (b) => b.toString(16).padStart(2, "0")).join("");
  Sentry.setUser({ id });
}
