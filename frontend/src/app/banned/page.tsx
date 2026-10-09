"use client";

import { useEffect } from "react";
import { Logo } from "@/components/Logo";
import { Shell } from "@/components/Shell";
import { useSession } from "@/lib/session";

/** Shown when the server refuses this address or device (BANNED): an admin-area probe. Sign-in is the only thing still open. */
export default function BannedPage() {
  useEffect(() => {
    // The account behind the probe is suspended and its sessions revoked; forget them here too.
    useSession.getState().clear();
  }, []);
  return (
    <Shell nav={false} publicPage>
      <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
        <Logo size="md" />
        <div className="panel p-6">
          <div className="text-5xl" aria-hidden>
            ⛔
          </div>
          <h1 className="title-3d coral mt-2 text-3xl">Access blocked</h1>
          <p className="mt-2 text-sm font-bold text-cream/85">This device was banned after trying to open the admin area without admin rights.</p>
          <p className="mt-2 text-xs text-muted">If you think this is a mistake, contact support from the email linked to your account.</p>
        </div>
      </div>
    </Shell>
  );
}
