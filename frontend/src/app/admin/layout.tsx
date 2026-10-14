import type { Metadata } from "next";
import type { ReactNode } from "react";
import { connection } from "next/server";
import { AdminShell } from "./_components/AdminShell";

export const metadata: Metadata = {
  title: "Back Room · After Round 1",
  description: "Admin dashboard for After Round 1: catalogue, uploads, bots, usernames, players, flags, orders and audit.",
  robots: { index: false, follow: false },
};

/** The admin area has its own chrome (no player nav or HUD); pages here never use Shell. */
export default async function AdminLayout({ children }: { children: ReactNode }) {
  // Rendered per request, so each page carries the nonce of its strict script policy (src/proxy.ts).
  await connection();
  return <AdminShell>{children}</AdminShell>;
}
