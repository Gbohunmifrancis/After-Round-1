"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { CodeInput, ErrorLine, OkLine, useCountdown } from "@/components/AccountBits";
import { Confetti } from "@/components/Confetti";
import { Icon } from "@/components/Icon";
import { Logo } from "@/components/Logo";
import { Shell } from "@/components/Shell";
import { MailIcon } from "@/components/VerifyEmail";
import { forgotPassword, mmss, resetPassword } from "@/lib/account-api";
import { ApiError } from "@/lib/http";
import { sfx } from "@/lib/sound";

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s.]{2,}$/;
const MIN_PASSWORD = 8;

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={null}>
      <Reset />
    </Suspense>
  );
}

type Step = "email" | "code" | "done";

function Reset() {
  const router = useRouter();
  const params = useSearchParams();
  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState(params.get("email") ?? "");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [resendAt, setResendAt] = useState<number | null>(null);
  const [expiresMin, setExpiresMin] = useState(15);
  const [celebrate, setCelebrate] = useState<number | null>(null);
  const wait = useCountdown(resendAt);
  const cleanEmail = email.trim();
  const emailValid = EMAIL.test(cleanEmail);

  function fail(e: unknown) {
    sfx("error");
    if (e instanceof ApiError && e.retryAfterSeconds) setResendAt(Date.now() + e.retryAfterSeconds * 1000);
    setError(e instanceof ApiError ? { code: e.code, message: e.message } : { code: "ERROR", message: "Something went wrong. Try again." });
  }

  async function send(e?: React.FormEvent) {
    e?.preventDefault();
    if (!emailValid) return;
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const r = await forgotPassword(cleanEmail);
      setResendAt(Date.now() + r.resendAfterSeconds * 1000);
      setExpiresMin(r.expiresInMinutes);
      setStep("code");
      setCode("");
      setNote(`If ${cleanEmail} has an After Round 1 account, a 6-digit code is on its way. It works for ${r.expiresInMinutes} minutes.`);
    } catch (err) {
      fail(err);
      // Still in a cooldown from an earlier request: the code that was sent then still works.
      if (err instanceof ApiError && err.code === "CODE_COOLDOWN") setStep("code");
    } finally {
      setBusy(false);
    }
  }

  async function reset(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await resetPassword(cleanEmail, code, password);
      sfx("levelUp");
      setCelebrate(Date.now());
      setStep("done");
    } catch (err) {
      fail(err);
      if (err instanceof ApiError && (err.code === "CODE_ATTEMPTS" || err.code === "CODE_EXPIRED")) setCode("");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Shell nav={false} publicPage>
      <div className="flex min-h-dvh flex-col pb-8 pt-4">
        <Link href={`/login?mode=login`} className="flex items-center gap-1 self-start text-sm font-black text-muted hover:text-soft">
          <Icon name="back" size={14} /> Back to log in
        </Link>
        <div className="mt-4 flex justify-center">
          <Logo size="md" tagline={false} />
        </div>

        <section className="panel anim-bounce-in mt-8 p-5">
          <ol className="mb-4 flex items-center gap-2 text-[11px] font-black uppercase tracking-widest" aria-label="Steps">
            {(["email", "code", "done"] as const).map((s, i) => {
              const active = step === s;
              const past = (step === "code" && i === 0) || (step === "done" && i < 2);
              return (
                <li key={s} className="flex flex-1 items-center gap-2">
                  <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${active ? "bg-yellow text-ink shadow-[0_3px_0_#a8790f]" : past ? "bg-green text-ink" : "bg-white/10 text-muted"}`}>
                    {past ? <Icon name="check" size={14} /> : i + 1}
                  </span>
                  <span className={active ? "text-cream" : "text-muted"}>{s === "email" ? "Email" : s === "code" ? "Code" : "Done"}</span>
                </li>
              );
            })}
          </ol>

          {step === "email" && (
            <form onSubmit={send} className="space-y-3" noValidate>
              <h1 className="title-3d text-[2rem] leading-tight">Forgot your password?</h1>
              <p className="text-sm font-semibold text-muted">No wahala. Enter the email you signed up with and we&apos;ll send a 6-digit code.</p>
              <label className="block">
                <span className="mb-1.5 block text-sm font-extrabold text-cream/90">Email</span>
                <input className={`field ${email && !emailValid ? "invalid" : ""}`} type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false} maxLength={254} autoFocus
                  value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@email.com" />
              </label>
              {error && <ErrorLine message={error.message} />}
              <button className="btn3d xl w-full" disabled={busy || !emailValid} data-sfx="none">
                <MailIcon size={22} /> {busy ? "Sending…" : "Send me a code"}
              </button>
            </form>
          )}

          {step === "code" && (
            <form onSubmit={reset} className="space-y-3" noValidate>
              <h1 className="title-3d text-[2rem] leading-tight">Check your email</h1>
              {note ? <OkLine message={note} /> : <p className="text-sm font-semibold text-muted">Enter the code we sent to {cleanEmail}.</p>}
              <label className="block" htmlFor="reset-code">
                <span className="mb-1.5 block text-sm font-extrabold text-cream/90">6-digit code</span>
              </label>
              <CodeInput id="reset-code" value={code} onChange={setCode} autoFocus invalid={!!error && error.code.includes("CODE")} />
              <label className="block">
                <span className="mb-1.5 block text-sm font-extrabold text-cream/90">New password</span>
                <div className="relative">
                  <input className={`field !pr-12 ${password && password.length < MIN_PASSWORD ? "invalid" : ""}`} type={show ? "text" : "password"} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
                  <button type="button" onClick={() => setShow((v) => !v)} className="absolute right-2 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full text-muted hover:text-soft" aria-label={show ? "Hide password" : "Show password"}>
                    <Icon name={show ? "eye-off" : "eye"} size={20} />
                  </button>
                </div>
                <span className={`mt-1 block text-xs font-semibold ${password && password.length < MIN_PASSWORD ? "text-coral" : "text-muted"}`}>At least {MIN_PASSWORD} characters. Skip the obvious ones.</span>
              </label>
              {error && <ErrorLine message={error.message} />}
              <button className="btn3d xl w-full" disabled={busy || code.length !== 6 || password.length < MIN_PASSWORD} data-sfx="none">
                <Icon name="lock" size={22} /> {busy ? "Saving…" : "Set new password"}
              </button>
              <div className="flex items-center justify-between text-sm font-bold">
                <button type="button" className="text-muted underline" onClick={() => { setStep("email"); setError(null); }}>
                  Change email
                </button>
                <button type="button" className="text-green-glow underline disabled:text-muted disabled:no-underline" disabled={wait > 0 || busy} onClick={() => send()}>
                  {wait > 0 ? `Resend in ${mmss(wait)}` : "Send a new code"}
                </button>
              </div>
              <p className="text-[11px] font-bold text-muted">Codes work for {expiresMin} minutes and once only. Five wrong tries and you&apos;ll need a new one.</p>
            </form>
          )}

          {step === "done" && (
            <div className="flex flex-col items-center py-2 text-center">
              <span className="flex h-16 w-16 items-center justify-center rounded-full bg-green text-ink shadow-[0_4px_0_#075c40]">
                <Icon name="check" size={34} />
              </span>
              <h1 className="title-3d gold mt-3 text-[2rem]">Password changed</h1>
              <p className="mt-1 text-sm font-semibold text-muted">You&apos;re signed in. Every other device was signed out, and we emailed you a note about it.</p>
              <button className="btn3d xl mt-5 w-full" onClick={() => router.replace("/")}>
                <Icon name="play" size={24} /> Let&apos;s play
              </button>
              <Confetti fireKey={celebrate} />
            </div>
          )}
        </section>
      </div>
    </Shell>
  );
}
