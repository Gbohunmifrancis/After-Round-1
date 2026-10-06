"use client";

/* eslint-disable @next/next/no-img-element */
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { useCountdown } from "@/components/AccountBits";
import { GUEST_CARRY_OVER, GUEST_DISCLAIMER } from "@/components/Guest";
import { Icon } from "@/components/Icon";
import { Logo } from "@/components/Logo";
import { Modal } from "@/components/Modal";
import { Shell, SoundToggles } from "@/components/Shell";
import { ApiError, login, logout, playAsGuest, register } from "@/lib/api";
import { mmss } from "@/lib/account-api";
import { SUSPENDED_NOTICE_KEY } from "@/lib/http";
import { useUsernameCheck, usernameHint } from "@/components/Username";
import { avatars, characters } from "@/lib/assets";
import { sfx } from "@/lib/sound";
import { useLite } from "@/lib/lite";
import { isGuestSession, usePrefs, useSession } from "@/lib/session";

const LobbyScene = dynamic(() => import("@/three/LobbyScene"), { ssr: false });

/** Minimum age shown at sign-up. Business decision per the BRD (age policy); change here. */
const MIN_AGE = 13;
const MIN_PASSWORD = 8;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s.]{2,}$/;

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <Login />
    </Suspense>
  );
}

type Mode = "create" | "login";

function Login() {
  const router = useRouter();
  const params = useSearchParams();
  // Only paths on this site: "//host" and "/\\host" would leave the site (an open redirect a phishing link could use).
  const rawNext = params.get("next");
  const next = rawNext && /^\/(?![\/\\])/.test(rawNext) && !rawNext.startsWith("/login") ? rawNext : "/";
  const session = useSession();
  const lite = useLite();
  const reduced = usePrefs((s) => s.reducedMotion) || lite;
  const [mode, setMode] = useState<Mode>(params.get("mode") === "login" ? "login" : "create");
  const [celebrate, setCelebrate] = useState<number | null>(null);
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  // Sign-in backoff: the server says how long to wait after repeated wrong passwords.
  const [waitUntil, setWaitUntil] = useState<number | null>(null);
  const wait = useCountdown(waitUntil);
  // A session that was signed out because the account is suspended (set by the token refresh).
  const [suspendedNotice, setSuspendedNotice] = useState<string | null>(null);
  useEffect(() => {
    let notice: string | null = null;
    try {
      notice = sessionStorage.getItem(SUSPENDED_NOTICE_KEY);
      sessionStorage.removeItem(SUSPENDED_NOTICE_KEY);
    } catch {
      /* storage blocked */
    }
    if (!notice) return;
    const id = setTimeout(() => setSuspendedNotice(notice), 0);
    return () => clearTimeout(id);
  }, []);

  // form
  const [displayName, setDisplayName] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [email, setEmail] = useState("");
  const [avatarPick, setAvatarPick] = useState<string | null>(null);
  const [agree, setAgree] = useState(false);
  const [showPw, setShowPw] = useState(false);

  // A guest session isn't an account: show the forms (sign-up upgrades the guest in place; signing in switches accounts).
  const guest = !!session.refreshToken && isGuestSession(session);
  const hasAccount = !!session.refreshToken && !!session.player && !guest;
  const avatarId = avatarPick ?? (guest ? session.player?.avatarId : null) ?? "avatar-1";
  const setAvatarId = setAvatarPick;
  const [guestOpen, setGuestOpen] = useState(false);

  // Live username check (debounced): taken, reserved, or premium (bought with coins from Profile once registered).
  const cleanUser = username.trim().replace(/^@/, "").toLowerCase();
  const userValid = /^[a-z0-9_]{3,20}$/.test(cleanUser);
  const check = useUsernameCheck(username, mode === "create");
  const available = check ? check.available : null;
  const hint = usernameHint(username, check, { signup: true });
  const cleanEmail = email.trim();
  const emailValid = EMAIL.test(cleanEmail);

  function fail(e: unknown) {
    sfx("error");
    const err = e instanceof ApiError ? { code: e.code, message: e.message } : { code: "ERROR", message: "Something went wrong. Try again." };
    if (e instanceof ApiError && e.retryAfterSeconds) setWaitUntil(Date.now() + e.retryAfterSeconds * 1000);
    setError(err);
    cardRef.current?.classList.remove("anim-shake");
    void cardRef.current?.offsetWidth;
    cardRef.current?.classList.add("anim-shake");
  }

  function succeed() {
    sfx("levelUp");
    setCelebrate(Date.now());
    setTimeout(() => router.replace(next), reduced ? 100 : 1100);
  }

  async function onCreate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!agree) return fail(new ApiError("TERMS_REQUIRED", "Tick the box to accept the Terms and Privacy Policy.", 400));
    setBusy(true);
    try {
      await register({ email: cleanEmail, password, username: cleanUser, displayName: displayName.trim() || undefined, avatarId: guest && !avatarPick ? undefined : avatarId, acceptTerms: agree });
      succeed();
    } catch (err) {
      fail(err);
      setBusy(false);
    }
  }

  async function onLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await login(cleanEmail, password);
      succeed();
    } catch (err) {
      fail(err);
      setBusy(false);
    }
  }

  async function onGuest() {
    setError(null);
    setBusy(true);
    try {
      await playAsGuest();
      setGuestOpen(false);
      succeed();
    } catch (err) {
      setGuestOpen(false);
      fail(err);
      setBusy(false);
    }
  }

  const switchMode = (m: Mode) => {
    setMode(m);
    setError(null);
  };

  return (
    <Shell nav={false} publicPage className="!px-0 !pt-0">
      {!lite && <LobbyScene className="fixed inset-0 z-0" reducedMotion={reduced} celebrateKey={celebrate} />}
      <div className="pointer-events-none fixed inset-0 z-0 bg-[radial-gradient(ellipse_at_50%_35%,transparent_30%,rgba(5,8,25,0.75)_85%)]" />

      <div className="relative z-10 flex min-h-dvh flex-col px-4 pb-8 pt-3">
        <div className="flex items-start justify-between">
          <p className="marker -rotate-6 text-left text-[0.95rem] leading-[1.05] text-cream/85">
            Same games.
            <br />
            Bigger vibes.
          </p>
          <SoundToggles />
        </div>

        <div className="relative mt-1 flex justify-center">
          <Logo size="lg" />
          <img src={characters.conductor} alt="" className="fade-left pointer-events-none absolute -right-6 top-6 hidden w-36 rounded-3xl opacity-90 min-[400px]:block" style={{ maskImage: "radial-gradient(ellipse at 60% 45%, #000 45%, transparent 72%)" }} />
        </div>

        <div ref={cardRef} className="panel anim-bounce-in mt-7 p-4">
          {hasAccount ? (
            <div className="py-2 text-center">
              <p className="heading text-xl">Welcome back, {session.player?.displayName}!</p>
              <p className="text-sm text-muted">You are signed in as @{session.player?.username}.</p>
              <button className="btn3d xl mt-4 w-full" onClick={() => router.replace(next)}>
                <Icon name="play" size={26} /> Let&apos;s play
              </button>
              <button
                className="mt-3 text-sm font-bold text-muted underline"
                onClick={() => {
                  void logout();
                  switchMode("login");
                }}
              >
                Not you? Switch account
              </button>
            </div>
          ) : (
            <>
              {suspendedNotice && (
                <p role="alert" className="mb-4 flex items-start gap-2 rounded-2xl bg-coral/15 p-3 text-sm font-bold text-coral shadow-[0_0_0_2px_rgba(240,93,78,.6)]">
                  <Icon name="lock" size={16} className="mt-0.5 shrink-0" /> <span>{suspendedNotice}</span>
                </p>
              )}
              {guest && (
                <div className="mb-4 rounded-2xl bg-ink-deep/70 p-3 text-sm shadow-[0_0_0_2px_#f6c744]">
                  <p className="flex items-center gap-2 font-black">
                    <span className="rounded-full bg-yellow px-1.5 text-[10px] uppercase tracking-wider text-ink">Guest</span>
                    <span className="truncate">You&apos;re playing as {session.player?.displayName}</span>
                  </p>
                  <p className="mt-1 text-xs font-bold text-green-glow">
                    Sign up to keep your {session.balance?.gameCoinsAvailable?.toLocaleString() ?? ""} coins. {GUEST_CARRY_OVER}
                  </p>
                </div>
              )}
              <div className="wood-tile mb-4 grid grid-cols-2 gap-1 p-1" role="tablist" aria-label="Account">
                {(["create", "login"] as const).map((m) => (
                  <button
                    key={m}
                    role="tab"
                    aria-selected={mode === m}
                    onClick={() => switchMode(m)}
                    className={`heading rounded-xl py-2.5 text-[1.05rem] transition ${mode === m ? "bg-gradient-to-b from-cream to-[#e6d6ad] text-wood-dark shadow-[0_3px_0_#8a5529]" : "text-cream/80"}`}
                  >
                    {m === "create" ? "Create account" : "Log in"}
                  </button>
                ))}
              </div>

              {mode === "create" ? (
                <form onSubmit={onCreate} className="space-y-3" noValidate>
                  <Field label="Email" hint={email && !emailValid ? "That email doesn't look right." : "You sign in with it. We never show it to other players."} hintTone={email && !emailValid ? "bad" : "muted"}>
                    <input className={`field ${email && !emailValid ? "invalid" : ""}`} type="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@email.com" autoComplete="email" autoCapitalize="none" spellCheck={false} maxLength={254} />
                  </Field>
                  <Field label="Password" hint={`At least ${MIN_PASSWORD} characters. Skip the obvious ones (password123, qwerty…).`} hintTone={password && password.length < MIN_PASSWORD ? "bad" : "muted"}>
                    <PasswordInput value={password} onChange={setPassword} show={showPw} onToggle={() => setShowPw((v) => !v)} autoComplete="new-password" />
                  </Field>
                  <Field label="Username" hint={hint.text} hintTone={hint.tone}>
                    <div className="relative">
                      <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 font-black text-muted">@</span>
                      <input className={`field !pl-9 ${username && (!userValid || hint.tone === "bad") ? "invalid" : ""}`} value={username} onChange={(e) => setUsername(e.target.value)} placeholder="tolu_eko" autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={21} />
                      {available && userValid && <Icon name="check" size={18} className="absolute right-4 top-1/2 -translate-y-1/2 text-green-glow" />}
                    </div>
                  </Field>
                  <Field label="Display name" hint={guest ? "Leave it empty to keep your guest name (a generated one becomes your username)." : "What the table calls you. You can change it later."}>
                    <input className="field" value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="e.g. Tolu Adebayo" maxLength={24} autoComplete="nickname" />
                  </Field>
                  <div>
                    <span className="mb-1.5 block text-sm font-extrabold text-cream/90">Pick your player</span>
                    <div className="scrollbar-none -mx-1 flex gap-2 overflow-x-auto px-1 py-1" role="radiogroup" aria-label="Avatar">
                      {avatars.map((a) => (
                        <button
                          key={a.id}
                          type="button"
                          role="radio"
                          aria-checked={avatarId === a.id}
                          aria-label={a.name}
                          data-sfx="select"
                          onClick={() => setAvatarId(a.id)}
                          className={`shrink-0 rounded-full transition ${avatarId === a.id ? "scale-110 shadow-[0_0_0_3px_#f6c744,0_0_18px_rgba(246,199,68,.7)]" : "opacity-70 shadow-[0_0_0_2px_rgba(255,255,255,.15)]"}`}
                        >
                          <img src={a.src} alt="" width={52} height={52} className="h-[52px] w-[52px] rounded-full" />
                        </button>
                      ))}
                    </div>
                  </div>
                  <label className="flex cursor-pointer items-start gap-3 rounded-2xl bg-ink-deep/60 p-3 text-sm">
                    <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 accent-green" />
                    <span>
                      I&apos;m <b>{MIN_AGE} or older</b> and I agree to the{" "}
                      <Link href="/terms" className="font-bold text-green-glow underline">
                        Terms
                      </Link>{" "}
                      and{" "}
                      <Link href="/privacy" className="font-bold text-green-glow underline">
                        Privacy Policy
                      </Link>
                      .
                    </span>
                  </label>
                  {error && <ErrorLine message={error.message} />}
                  {error && (error.code === "DEVICE_ACCOUNT_LIMIT" || error.code === "NETWORK_ACCOUNT_LIMIT" || error.code === "EMAIL_TAKEN") && (
                    <button type="button" className="btn3d dark w-full" onClick={() => switchMode("login")}>
                      <Icon name="user" size={20} /> Log in instead
                    </button>
                  )}
                  <button className="btn3d xl w-full" disabled={busy || !emailValid || !userValid || password.length < MIN_PASSWORD || available === false} data-sfx="none">
                    {busy ? "Setting your seat…" : guest ? "Sign up · keep my coins" : "Sign up · it's free"}
                  </button>
                </form>
              ) : (
                <form onSubmit={onLogin} className="space-y-3" noValidate>
                  <Field label="Email">
                    <input className="field" type="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@email.com" autoComplete="email" autoCapitalize="none" spellCheck={false} maxLength={254} />
                  </Field>
                  <Field label="Password">
                    <PasswordInput value={password} onChange={setPassword} show={showPw} onToggle={() => setShowPw((v) => !v)} autoComplete="current-password" />
                  </Field>
                  <div className="-mt-1 flex justify-end">
                    <Link href={`/reset-password${cleanEmail ? `?email=${encodeURIComponent(cleanEmail)}` : ""}`} className="text-xs font-black text-green-glow underline">
                      Forgot password?
                    </Link>
                  </div>
                  {guest && (
                    <p role="note" className="flex items-start gap-2 rounded-xl bg-coral/15 px-3 py-2 text-xs font-bold text-coral">
                      <Icon name="x" size={14} className="mt-0.5 shrink-0" /> Logging in to another account leaves this guest behind: its coins and progress will be lost. To keep them, create an account instead.
                    </p>
                  )}
                  {error && <ErrorLine message={wait > 0 && (error.code === "LOGIN_BACKOFF" || error.code === "INVALID_CREDENTIALS") ? `${error.code === "LOGIN_BACKOFF" ? "Too many wrong passwords." : error.message} Try again in ${mmss(wait)}, or reset your password.` : error.message} />}
                  <button className="btn3d xl w-full" disabled={busy || !cleanEmail || !password || wait > 0} data-sfx="none">
                    {busy ? "Opening the door…" : wait > 0 ? `Try again in ${mmss(wait)}` : "Log in"}
                  </button>
                </form>
              )}

              <p className="mt-4 text-center text-[11px] font-bold text-muted">
                {mode === "create" ? (
                  <>
                    Already playing?{" "}
                    <button type="button" className="font-black text-green-glow underline" onClick={() => switchMode("login")}>
                      Log in
                    </button>
                  </>
                ) : (
                  <>
                    New here?{" "}
                    <button type="button" className="font-black text-green-glow underline" onClick={() => switchMode("create")}>
                      Create an account
                    </button>{" "}
                    {guest ? "· your coins and progress come with you." : "· you start with 300 Game Coins."}
                  </>
                )}
              </p>
              {guest ? (
                <button type="button" className="mt-3 w-full text-center text-sm font-bold text-muted underline" onClick={() => router.replace(next)}>
                  Keep playing as a guest
                </button>
              ) : (
                <>
                  <div className="my-4 flex items-center gap-3 text-[11px] font-black uppercase tracking-widest text-muted" aria-hidden>
                    <span className="h-px flex-1 bg-white/15" /> or <span className="h-px flex-1 bg-white/15" />
                  </div>
                  <button type="button" className="btn3d dark w-full" data-sfx="open" disabled={busy} onClick={() => setGuestOpen(true)}>
                    <Icon name="play" size={22} /> Play as guest
                  </button>
                  <p className="mt-2 text-center text-[11px] font-bold text-muted">No account needed. Sign up any time to keep your coins.</p>
                </>
              )}
            </>
          )}
        </div>

        <Modal open={guestOpen} onClose={() => setGuestOpen(false)} title={<h2 className="title-3d text-3xl">Play as guest</h2>}>
          <div className="space-y-3 text-sm">
            <p className="flex items-start gap-3 rounded-2xl bg-ink-deep/70 p-3 font-bold text-cream/95 shadow-[0_0_0_2px_#f6c744]">
              <i className="coin mt-0.5 shrink-0" style={{ ["--s" as string]: "1.6rem" }} />
              <span>{GUEST_DISCLAIMER}</span>
            </p>
            <ul className="space-y-1.5 text-xs font-semibold text-muted">
              <li className="flex items-center gap-2">
                <Icon name="check" size={14} className="text-green-glow" /> Play computer matches, quick match, rooms, challenges and Story Mode
              </li>
              <li className="flex items-center gap-2">
                <Icon name="check" size={14} className="text-green-glow" /> Start with 300 Game Coins and win more
              </li>
              <li className="flex items-center gap-2">
                <Icon name="lock" size={14} className="text-yellow" /> Buying coins, shop items, premium names and auction bids need an account
              </li>
              <li className="flex items-center gap-2">
                <Icon name="lock" size={14} className="text-yellow" /> Guests don&apos;t appear on the public leaderboards
              </li>
            </ul>
            <p className="text-xs font-bold text-green-glow">Sign up later and {GUEST_CARRY_OVER.charAt(0).toLowerCase() + GUEST_CARRY_OVER.slice(1)}</p>
            <button className="btn3d xl w-full" data-sfx="none" disabled={busy} onClick={onGuest}>
              {busy ? "Finding you a seat…" : "Got it, let's play"}
            </button>
            <button
              className="block w-full text-center text-sm font-bold text-muted underline"
              onClick={() => {
                setGuestOpen(false);
                switchMode("create");
              }}
            >
              Create an account instead
            </button>
          </div>
        </Modal>

        <p className="mt-6 text-center text-[10px] font-black uppercase tracking-[0.35em] text-cream/60">Nigerian childhood lives on</p>
      </div>
    </Shell>
  );
}

function Field({ label, hint, hintTone = "muted", children }: { label: string; hint?: string; hintTone?: "muted" | "good" | "bad" | "gold"; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-extrabold text-cream/90">{label}</span>
      {children}
      {hint && <span className={`mt-1 block text-xs font-semibold ${hintTone === "bad" ? "text-coral" : hintTone === "good" ? "text-green-glow" : hintTone === "gold" ? "text-yellow" : "text-muted"}`}>{hint}</span>}
    </label>
  );
}

function PasswordInput({ value, onChange, show, onToggle, autoComplete }: { value: string; onChange: (v: string) => void; show: boolean; onToggle: () => void; autoComplete: string }) {
  return (
    <div className="relative">
      <input className="field !pr-12" type={show ? "text" : "password"} value={value} onChange={(e) => onChange(e.target.value)} autoComplete={autoComplete} />
      <button type="button" onClick={onToggle} className="absolute right-2 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full text-muted hover:text-soft" aria-label={show ? "Hide password" : "Show password"}>
        <Icon name={show ? "eye-off" : "eye"} size={20} />
      </button>
    </div>
  );
}

function ErrorLine({ message }: { message: string }) {
  return (
    <p role="alert" className="flex items-center gap-2 rounded-xl bg-coral/15 px-3 py-2 text-sm font-bold text-coral">
      <Icon name="x" size={14} /> {message}
    </p>
  );
}
