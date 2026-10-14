"use client";

/* eslint-disable @next/next/no-img-element */
import { GetTheApp } from "@/components/GetTheApp";
import { OrynthBadge } from "@/components/OrynthBadge";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, createContext, useContext, useEffect, useId, useRef, useState } from "react";
import { inVatar } from "@/lib/vatar";
import { useCountdown } from "@/components/AccountBits";
import { GUEST_CARRY_OVER, GUEST_DISCLAIMER } from "@/components/Guest";
import { Icon } from "@/components/Icon";
import { Logo } from "@/components/Logo";
import { Modal } from "@/components/Modal";
import { Shell, SoundToggles } from "@/components/Shell";
import { ApiError, googleSignIn, identityCheck, login, logout, playAsGuest, register } from "@/lib/api";
import { GoogleButton } from "@/components/GoogleButton";
import { mmss } from "@/lib/account-api";
import { SUSPENDED_NOTICE_KEY } from "@/lib/http";
import { useUsernameCheck, usernameHint } from "@/components/Username";
import { characters, starterAvatars } from "@/lib/assets";
import { CharacterTeaser, StarterPicker } from "@/components/AvatarPicker";
import { sfx } from "@/lib/sound";
import { useLite } from "@/lib/lite";
import { useAfterIdle } from "@/lib/idle";
import { isGuestSession, usePrefs, useSession } from "@/lib/session";

const LobbyScene = dynamic(() => import("@/three/LobbyScene"), { ssr: false });

/** Minimum age shown at sign-up. Business decision per the BRD (age policy); change here. */
const MIN_AGE = 13;
const MIN_PASSWORD = 8;
/** Event-time clock (handlers only; the Google button calls them from its own callback). */
const clock = () => Date.now();
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s.]{2,}$/;

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <Login />
    </Suspense>
  );
}

type Mode = "create" | "login";

/**
 * Where to go after signing in: only a page on this site. The value is resolved like the browser will resolve it ("/\t/evil.com"
 * and "//evil.com" leave the site once tabs and newlines are dropped), and anything that lands on another origin is refused, so a
 * phishing link can't use the real sign-in page to send people elsewhere.
 */
function safeNext(raw: string | null): string {
  if (!raw || !raw.startsWith("/") || /[\u0000-\u001f\u007f\\]/.test(raw)) return "/";
  const base = "https://after-round-1.invalid";
  let url: URL;
  try {
    url = new URL(raw, base);
  } catch {
    return "/";
  }
  if (url.origin !== base || url.pathname.startsWith("/login")) return "/";
  return url.pathname + url.search + url.hash;
}

function Login() {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get("next"));
  const session = useSession();
  // No sign-in screens inside Lagos Life (Vatar's rule): its own sign-in takes over.
  useEffect(() => {
    if (inVatar()) router.replace("/");
  }, [router]);
  const lite = useLite();
  const idle = useAfterIdle();
  const reduced = usePrefs((s) => s.reducedMotion) || lite;
  const [mode, setMode] = useState<Mode>(params.get("mode") === "login" ? "login" : "create");
  const [celebrate, setCelebrate] = useState<number | null>(null);
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const [idCheck, setIdCheck] = useState<{ question: string | null; method: string; message: string } | null>(null);
  const [idAnswer, setIdAnswer] = useState("");
  const [idError, setIdError] = useState<string | null>(null);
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
    if (e instanceof ApiError && e.retryAfterSeconds) setWaitUntil(clock() + e.retryAfterSeconds * 1000);
    setError(err);
    cardRef.current?.classList.remove("anim-shake");
    void cardRef.current?.offsetWidth;
    cardRef.current?.classList.add("anim-shake");
  }

  function succeed() {
    sfx("levelUp");
    setCelebrate(clock());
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
      if (err instanceof ApiError && err.code === "IDENTITY_CHECK") {
        // Unusual activity on the account: the right password isn't enough, the owner answers their secret question.
        setBusy(false);
        setIdCheck({ question: (err.extra.question as string | null) ?? null, method: (err.extra.method as string) ?? "question", message: err.message });
        return;
      }
      fail(err);
      setBusy(false);
    }
  }

  async function onIdentityAnswer(e: React.FormEvent) {
    e.preventDefault();
    setIdError(null);
    setBusy(true);
    try {
      await identityCheck(cleanEmail, password, idAnswer);
      setIdCheck(null);
      succeed();
    } catch (err) {
      sfx("error");
      setIdError(err instanceof Error ? err.message : "That didn't work. Try again.");
      setBusy(false);
    }
  }

  // Google: an existing account signs straight in; a new one picks a username and accepts the terms first.
  const [googleSignup, setGoogleSignup] = useState<{ credential: string; email: string } | null>(null);
  const [gUser, setGUser] = useState("");
  const [gAgree, setGAgree] = useState(false);
  const [gError, setGError] = useState<string | null>(null);
  const gCheck = useUsernameCheck(gUser, !!googleSignup);
  const gClean = gUser.trim().replace(/^@/, "").toLowerCase();
  const gHint = usernameHint(gUser, gCheck, { signup: true });

  async function onGoogle(credential: string) {
    setError(null);
    setBusy(true);
    try {
      await googleSignIn({ credential });
      succeed();
    } catch (err) {
      setBusy(false);
      if (err instanceof ApiError && err.code === "GOOGLE_DETAILS_REQUIRED") {
        setGUser((err.extra.suggestedUsername as string) ?? "");
        setGAgree(false);
        setGError(null);
        setGoogleSignup({ credential, email: (err.extra.email as string) ?? "" });
        return;
      }
      if (err instanceof ApiError && err.code === "IDENTITY_CHECK") {
        setIdCheck({ question: null, method: "email", message: err.message });
        return;
      }
      fail(err);
    }
  }

  async function onGoogleFinish(e: React.FormEvent) {
    e.preventDefault();
    if (!googleSignup) return;
    setGError(null);
    setBusy(true);
    try {
      await googleSignIn({ credential: googleSignup.credential, username: gClean, avatarId: guest && !avatarPick ? undefined : avatarId, acceptTerms: gAgree });
      setGoogleSignup(null);
      succeed();
    } catch (err) {
      sfx("error");
      setBusy(false);
      if (err instanceof ApiError && err.code === "GOOGLE_TOKEN_INVALID") {
        setGoogleSignup(null);
        return fail(new ApiError(err.code, "That Google sign-in expired. Tap the Google button again.", 401));
      }
      setGError(err instanceof Error ? err.message : "That didn't work. Try again.");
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
      <h1 className="sr-only">Sign in to After Round 1</h1>
      {!lite && idle && <LobbyScene className="fixed inset-0 z-0" reducedMotion={reduced} celebrateKey={celebrate} />}
      <div className="pointer-events-none fixed inset-0 z-0 bg-[radial-gradient(ellipse_at_50%_35%,transparent_30%,rgba(5,8,25,0.75)_85%)]" />

      <div className="relative z-10 flex min-h-dvh flex-col px-4 pb-8 pt-3">
        <div className="flex items-start justify-between">
          <span />
          <SoundToggles />
        </div>

        <div className="relative mt-1 flex justify-center">
          <Logo size="lg" />
          <img src={characters.conductor} alt="" className="fade-left pointer-events-none absolute -right-6 top-6 hidden w-36 rounded-3xl opacity-90 min-[400px]:block" style={{ maskImage: "radial-gradient(ellipse at 60% 45%, #000 45%, transparent 72%)" }} />
        </div>

        <div ref={cardRef} className="panel anim-bounce-in mt-7 p-4">
          {hasAccount ? (
            <div className="py-2 text-center">
              <p className="heading text-xl [overflow-wrap:anywhere]">Welcome back, {session.player?.displayName}!</p>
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
                    Sign up to keep your {session.balance?.gameCoinsAvailable?.toLocaleString("en-NG") ?? ""} coins. {GUEST_CARRY_OVER}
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

              <GoogleButton mode={mode} onCredential={(c) => void onGoogle(c)} disabled={busy} />

              {mode === "create" ? (
                <form onSubmit={onCreate} className="space-y-3" noValidate>
                  <Field label="Email" hint={email && !emailValid ? "That email doesn't look right." : "You sign in with it. We never show it to other players."} hintTone={email && !emailValid ? "bad" : "muted"}>
                    <FieldInput className={`field ${email && !emailValid ? "invalid" : ""}`} type="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@email.com" autoComplete="email" autoCapitalize="none" spellCheck={false} maxLength={254} />
                  </Field>
                  <Field label="Password" hint={`At least ${MIN_PASSWORD} characters. Skip the obvious ones (password123, qwerty…).`} hintTone={password && password.length < MIN_PASSWORD ? "bad" : "muted"}>
                    <PasswordInput value={password} onChange={setPassword} show={showPw} onToggle={() => setShowPw((v) => !v)} autoComplete="new-password" />
                  </Field>
                  <Field label="Username" hint={hint.text} hintTone={hint.tone}>
                    <div className="relative">
                      <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 font-black text-muted">@</span>
                      <FieldInput className={`field !pl-9 ${username && (!userValid || hint.tone === "bad") ? "invalid" : ""}`} value={username} onChange={(e) => setUsername(e.target.value)} placeholder="tolu_eko" autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={21} />
                      {available && userValid && <Icon name="check" size={18} className="absolute right-4 top-1/2 -translate-y-1/2 text-green-glow" />}
                    </div>
                  </Field>
                  <Field label="Display name" hint={guest ? "Leave it empty to keep your guest name (a generated one becomes your username)." : "What the table calls you. You can change it later."}>
                    <FieldInput className="field" value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="e.g. Tolu Adebayo" maxLength={24} autoComplete="nickname" />
                  </Field>
                  <div className="space-y-3">
                    <div>
                      <span className="block text-sm font-extrabold text-cream/90">Pick your look</span>
                      <span className="block text-[11px] text-muted">{starterAvatars.length} free starter faces. You can change it any time in your profile.</span>
                    </div>
                    <StarterPicker value={avatarId} onChange={setAvatarId} />
                    <CharacterTeaser />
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
                    <FieldInput className="field" type="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@email.com" autoComplete="email" autoCapitalize="none" spellCheck={false} maxLength={254} />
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

        <Modal open={!!googleSignup} onClose={() => setGoogleSignup(null)} title={<h2 className="title-3d text-3xl">Almost in</h2>}>
          {googleSignup && (
            <form onSubmit={onGoogleFinish} className="space-y-3">
              <p className="text-sm font-bold text-cream/90">
                Signing up as <b className="text-yellow">{googleSignup.email}</b>. Pick the username other players will see.
              </p>
              <Field label="Username" hint={gHint.text} hintTone={gHint.tone}>
                <div className="relative">
                  <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 font-black text-muted">@</span>
                  <FieldInput className={`field !pl-9 ${gUser && gHint.tone === "bad" ? "invalid" : ""}`} value={gUser} onChange={(e) => setGUser(e.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={21} autoFocus />
                  {gCheck?.available && <Icon name="check" size={18} className="absolute right-4 top-1/2 -translate-y-1/2 text-green-glow" />}
                </div>
              </Field>
              <label className="flex cursor-pointer items-start gap-3 rounded-2xl bg-ink-deep/60 p-3 text-sm">
                <input type="checkbox" checked={gAgree} onChange={(e) => setGAgree(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 accent-green" />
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
              {gError && <ErrorLine message={gError} />}
              <button className="btn3d xl w-full" disabled={busy || !/^[a-z0-9_]{3,20}$/.test(gClean) || gCheck?.available === false || !gAgree} data-sfx="none">
                {busy ? "Setting your seat…" : guest ? "Sign up · keep my coins" : "Sign up · it's free"}
              </button>
            </form>
          )}
        </Modal>

        <Modal open={!!idCheck} onClose={() => setIdCheck(null)} title={<h2 className="title-3d text-3xl">Is it really you?</h2>}>
          {idCheck && (
            <div>
              <p className="text-sm font-bold text-cream/90">{idCheck.message}</p>
              {idCheck.method === "question" && idCheck.question ? (
                <form onSubmit={onIdentityAnswer} className="mt-3 space-y-3">
                  <p className="wood-tile px-3 py-2 text-center font-black text-yellow">{idCheck.question}</p>
                  <input className="field" value={idAnswer} onChange={(e) => setIdAnswer(e.target.value)} placeholder="Your answer" autoComplete="off" autoCapitalize="none" maxLength={80} aria-label="Your answer" autoFocus />
                  <p className="text-[11px] font-bold text-muted">Capitals, spaces and punctuation don&apos;t matter.</p>
                  {idError && <ErrorLine message={idError} />}
                  <button className="btn3d w-full" disabled={busy || idAnswer.trim().length < 2}>
                    {busy ? "Checking…" : "Confirm it's me"}
                  </button>
                  <Link href={`/reset-password?email=${encodeURIComponent(cleanEmail)}`} className="block text-center text-xs font-black text-green-glow underline">
                    Forgot the answer? Reset your password by email instead
                  </Link>
                </form>
              ) : (
                <div className="mt-3 space-y-3">
                  <p className="text-sm font-bold text-cream/80">This account has no secret question yet, so we&apos;ll confirm it&apos;s you through your email.</p>
                  <Link href={`/reset-password?email=${encodeURIComponent(cleanEmail)}`} className="btn3d w-full">
                    Send me a code by email
                  </Link>
                </div>
              )}
            </div>
          )}
        </Modal>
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

        <nav className="mt-6 flex justify-center gap-4 text-xs font-black text-green-glow" aria-label="About the game">
          <Link href="/rules" className="underline">
            How to play
          </Link>
          <Link href="/about" className="underline">
            About
          </Link>
          <Link href="/privacy" className="underline">
            Privacy
          </Link>
          <Link href="/terms" className="underline">
            Terms
          </Link>
        </nav>
        <GetTheApp compact className="mx-auto mt-4 max-w-md" />
        <p className="mt-3 text-center text-[10px] font-black uppercase tracking-[0.35em] text-cream/60">Nigerian childhood lives on</p>
        <div className="mt-4 flex justify-center">
          <OrynthBadge />
        </div>
      </div>
    </Shell>
  );
}

/** Which input a Field's label and hint belong to (FieldInput / PasswordInput pick it up). */
const FieldCtx = createContext<{ id: string; hintId?: string; invalid: boolean } | null>(null);

/** id, aria-describedby (the hint) and aria-invalid for the input inside a Field. */
function useField() {
  const f = useContext(FieldCtx);
  return f ? { id: f.id, "aria-describedby": f.hintId, "aria-invalid": f.invalid || undefined } : {};
}

/**
 * A labelled field: the label names the input, the hint is linked to it (read with it, and announced when it turns into an error),
 * and a field in error is marked invalid, not only drawn red (WCAG 1.3.1, 3.3.1, 4.1.3).
 */
function Field({ label, hint, hintTone = "muted", children }: { label: string; hint?: string; hintTone?: "muted" | "good" | "bad" | "gold"; children: React.ReactNode }) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  return (
    <div className="block">
      <label htmlFor={id} className="mb-1.5 block text-sm font-extrabold text-cream/90">
        {label}
      </label>
      <FieldCtx.Provider value={{ id, hintId, invalid: hintTone === "bad" }}>{children}</FieldCtx.Provider>
      {hint && (
        <span
          id={hintId}
          aria-live="polite"
          className={`mt-1 block text-xs font-semibold ${hintTone === "bad" ? "text-[#ff8a7d]" : hintTone === "good" ? "text-green-glow" : hintTone === "gold" ? "text-yellow" : "text-muted"}`}
        >
          {hint}
        </span>
      )}
    </div>
  );
}

function FieldInput(props: React.InputHTMLAttributes<HTMLInputElement>) {
  const field = useField();
  return <input {...field} {...props} />;
}

function PasswordInput({ value, onChange, show, onToggle, autoComplete }: { value: string; onChange: (v: string) => void; show: boolean; onToggle: () => void; autoComplete: string }) {
  return (
    <div className="relative">
      <input {...useField()} className="field !pr-12" type={show ? "text" : "password"} value={value} onChange={(e) => onChange(e.target.value)} autoComplete={autoComplete} />
      <button type="button" onClick={onToggle} className="absolute right-2 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full text-muted hover:text-soft" aria-label={show ? "Hide password" : "Show password"}>
        <Icon name={show ? "eye-off" : "eye"} size={20} />
      </button>
    </div>
  );
}

function ErrorLine({ message }: { message: string }) {
  return (
    <p role="alert" className="flex items-center gap-2 rounded-xl bg-coral/15 px-3 py-2 text-sm font-bold text-[#ff8a7d]">
      <Icon name="x" size={14} /> {message}
    </p>
  );
}
