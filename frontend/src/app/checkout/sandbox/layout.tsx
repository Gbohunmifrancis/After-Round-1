import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { connection } from "next/server";

/**
 * The stand-in for the Bachs hosted checkout only exists where payments run in fake mode: the dev server, or a deployment that sets
 * SANDBOX_CHECKOUT=1 (a local stack without a Bachs key). Everywhere else it is a 404, not a page that looks like a checkout.
 * (The API refuses its simulated webhooks outside fake mode either way.)
 */
export default async function SandboxLayout({ children }: { children: ReactNode }) {
  await connection();
  if (process.env.NODE_ENV === "production" && process.env.SANDBOX_CHECKOUT !== "1") notFound();
  return children;
}
