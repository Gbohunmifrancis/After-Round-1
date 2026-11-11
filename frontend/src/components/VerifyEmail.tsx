"use client";

import { useEffect, useState } from "react";
import { CodeInput, ErrorLine, useCountdown } from "./AccountBits";
import { Confetti } from "./Confetti";
import { Icon } from "./Icon";
import { Modal } from "./Modal";
import { mmss, sendVerification, verifyEmail } from "@/lib/account-api";
import { ApiError } from "@/lib/http";
import { sfx } from "@/lib/sound";
import { isGuestSession, useSession } from "@/lib/session";
import { kvSession } from "@/lib/kv";

const DISMISS_KEY = "ar1-verify-dismissed";

export function MailIcon({ size = 20, className = "" }: { size?: number; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden className={className}>
      <path d="M3 5h18a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zm1.6 2 7.4 5.6L19.4 7zM4 8.6V17h16V8.6l-8 6z" />
    </svg>
  );
}

/** True for a signed-in account whose email still needs its code (guests and old sessions without the flag are left alone). */
export function useNeedsVerification() {
  return useSession((s) => !!s.refreshToken && !isGuestSession(s) && !s.account?.lagosLife && s.account?.emailVerified === false);
}

/**
 * The friendly "verify your email" prompt: a slim banner on the main tabs (dismissible for the session) and a sheet to type the code.
 * The sheet also opens by itself whenever the server answers EMAIL_NOT_VERIFIED (buying coins or a premium name), from anywhere.
 */
export function VerifyEmail({ banner = true }: { banner?: boolean }) {
  const needs = useNeedsVerification();
  const email = useSession((s) => s.account?.email);
  const [open, setOpen] = useState(false);
  const [dismissed, setDismissed] = useState(() => {
    try {
      return typeof window !== "undefined" && kvSession.getItem(DISMISS_KEY) === "1";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    // Lagos Life players have no email with us: never ask them for a code.
    const onNeed = () => !useSession.getState().account?.lagosLife && setOpen(true);
    window.addEventListener("ar1:verify-email", onNeed);
    return () => window.removeEventListener("ar1:verify-email", onNeed);
  }, []);

  return (
    <>
      {banner && needs && !dismissed && (
        <div className="anim-pop mb-3 flex items-center gap-3 rounded-2xl bg-gradient-to-r from-[#2a2205] to-ink-deep/90 p-3 shadow-[inset_0_0_0_2px_rgba(246,199,68,.55)]">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-yellow text-ink shadow-[0_3px_0_#a8790f]">
            <MailIcon size={22} />
          </span>
          <button className="min-w-0 flex-1 text-left" onClick={() => setOpen(true)}>
            <span className="block text-sm font-black text-cream">Verify your email</span>
            <span className="block truncate text-xs font-bold text-muted">Unlocks coin packs, premium names and news. Code sent to {email}.</span>
          </button>
          <button className="btn3d yellow sm shrink-0 !px-3" onClick={() => setOpen(true)}>
            Enter code
          </button>
          <button
            className="shrink-0 text-muted hover:text-soft"
            aria-label="Hide for now"
            onClick={() => {
              setDismissed(true);
              try {
                kvSession.setItem(DISMISS_KEY, "1");
              } catch {
                /* ignore */
              }
            }}
          >
            <Icon name="x" size={16} />
          </button>
        </div>
      )}
      <VerifySheet open={open && needs} onClose={() => setOpen(false)} />
    </>
  );
}

function VerifySheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const email = useSession((s) => s.account?.email);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [resendAt, setResendAt] = useState<number | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [done, setDone] = useState<number | null>(null);
  const wait = useCountdown(resendAt);
  const close = () => {
    setDone(null);
    onClose();
  };

  async function submit(e?: React.FormEvent) {
    e?.preventDefault();
    if (code.length !== 6) return;
    setBusy(true);
    setError(null);
    try {
      await verifyEmail(code);
      sfx("levelUp");
      setDone(Date.now());
      setTimeout(close, 1600);
    } catch (err) {
      sfx("error");
      setError(err instanceof ApiError ? err.message : "Couldn't check the code. Try again.");
      if (err instanceof ApiError && (err.code === "CODE_ATTEMPTS" || err.code === "CODE_EXPIRED")) setCode("");
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    setError(null);
    setNote(null);
    try {
      const r = await sendVerification();
      setResendAt(Date.now() + r.resendAfterSeconds * 1000);
      setNote(`New code sent to ${r.email ?? email}. It works for ${r.expiresInMinutes} minutes.`);
      setCode("");
    } catch (err) {
      if (err instanceof ApiError && err.retryAfterSeconds) setResendAt(Date.now() + err.retryAfterSeconds * 1000);
      setError(err instanceof ApiError ? err.message : "Couldn't send a new code.");
    }
  }

  return (
    <Modal open={open || done !== null} onClose={close} title={<h2 className="title-3d text-3xl">Verify your email</h2>}>
      {done !== null ? (
        <div className="flex flex-col items-center py-4 text-center">
          <span className="flex h-16 w-16 items-center justify-center rounded-full bg-green text-ink shadow-[0_4px_0_#075c40]">
            <Icon name="check" size={34} />
          </span>
          <p className="heading mt-3 text-2xl">Email verified!</p>
          <p className="text-sm text-muted">Coin packs and premium names are open.</p>
          <Confetti fireKey={done} />
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-3" noValidate>
          <p className="text-sm font-semibold text-cream/90">
            We emailed a 6-digit code to <b className="text-yellow">{email}</b>. Check spam too. It unlocks coin packs, premium usernames and news about new features.
          </p>
          <CodeInput value={code} onChange={setCode} autoFocus invalid={!!error} />
          {error && <ErrorLine message={error} />}
          {note && !error && <p className="text-xs font-bold text-green-glow">{note}</p>}
          <button className="btn3d xl w-full" disabled={busy || code.length !== 6} data-sfx="none">
            {busy ? "Checking…" : "Verify"}
          </button>
          <button type="button" className="w-full text-center text-sm font-bold text-muted underline disabled:no-underline disabled:opacity-60" disabled={wait > 0} onClick={resend}>
            {wait > 0 ? `Send a new code in ${mmss(wait)}` : "Didn't get it? Send a new code"}
          </button>
        </form>
      )}
    </Modal>
  );
}
