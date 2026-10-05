"use client";

import Link from "next/link";
import { useState } from "react";
import { Icon } from "./Icon";
import { MailIcon } from "./VerifyEmail";
import { setFeatureUpdates } from "@/lib/account-api";
import { ApiError } from "@/lib/http";
import { useIsGuest, useSession } from "@/lib/session";

/** Profile card: the account email, whether it is verified, feature-update emails on/off, and a link to change the password. */
export function EmailPrefs() {
  const guest = useIsGuest();
  const account = useSession((s) => s.account);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (guest || !account?.email) return null;
  const on = account.featureUpdates !== false;
  const verified = account.emailVerified !== false;

  async function toggle() {
    setBusy(true);
    setError(null);
    try {
      await setFeatureUpdates(!on);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't save that.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel mt-4 p-4" aria-label="Email">
      <h2 className="eyebrow">Email</h2>
      <div className="mt-2 flex items-center gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-ink-deep/80 text-yellow">
          <MailIcon size={20} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-black">{account.email}</span>
          {verified ? (
            <span className="flex items-center gap-1 text-xs font-bold text-green-glow">
              <Icon name="check" size={12} /> Verified
            </span>
          ) : (
            <button className="text-xs font-bold text-yellow underline" onClick={() => window.dispatchEvent(new CustomEvent("ar1:verify-email"))}>
              Not verified yet · enter your code
            </button>
          )}
        </span>
      </div>
      <button
        className="mt-3 flex w-full items-center justify-between gap-3 rounded-2xl bg-ink-deep/60 px-4 py-3 text-left"
        role="switch"
        aria-checked={on}
        disabled={busy}
        onClick={toggle}
      >
        <span>
          <span className="block font-extrabold">Feature updates</span>
          <span className="block text-xs font-semibold text-muted">{verified ? "New games, story chapters and events. A few a month at most." : "Verify your email to get them."}</span>
        </span>
        <span className={`relative inline-block h-7 w-12 shrink-0 rounded-full transition ${on ? "bg-green" : "bg-white/15"}`}>
          <span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all ${on ? "left-6" : "left-1"}`} />
        </span>
      </button>
      {error && <p className="mt-2 text-xs font-bold text-coral">{error}</p>}
      <p className="mt-2 text-[11px] font-semibold text-muted">Codes, password and security emails are always sent.</p>
      <Link href={`/reset-password?email=${encodeURIComponent(account.email)}`} className="mt-2 inline-flex items-center gap-1 text-xs font-black text-green-glow underline">
        <Icon name="lock" size={12} /> Change password
      </Link>
    </section>
  );
}
