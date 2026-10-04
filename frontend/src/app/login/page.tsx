"use client";

/* eslint-disable @next/next/no-img-element */
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { Logo } from "@/components/Logo";
import { Shell, SoundToggles } from "@/components/Shell";
import { ApiError, api, login, playAsGuest, register } from "@/lib/api";
import { avatars, characters } from "@/lib/assets";
import { sfx } from "@/lib/sound";
import { usePrefs, useSession } from "@/lib/session";

const LobbyScene = dynamic(() => import("@/three/LobbyScene"), { ssr: false });

/** Minimum age shown at sign-up. Business decision per the BRD (age policy); change here. */
const MIN_AGE = 13;
const MIN_PASSWORD = 8;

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
  const next = params.get("next") && params.get("next")!.startsWith("/") && !params.get("next")!.startsWith("/login") ? params.get("next")! : "/";
  const session = useSession();
  const reduced = usePrefs((s) => s.reducedMotion);
  const [mode, setMode] = useState<Mode>("create");
  const [celebrate, setCelebrate] = useState<number | null>(null);
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);

  // form
  const [displayName, setDisplayName] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [email, setEmail] = useState("");
  const [avatarId, setAvatarId] = useState("avatar-1");
  const [agree, setAgree] = useState(false);
  const [showPw, setShowPw] = useState(false);
  const [availability, setAvailability] = useState<{ name: string; ok: boolean } | null>(null);

  const isGuestSession = !!session.token && !!session.player?.isGuest;
  const hasAccount = !!session.token && session.player && !session.player.isGuest;

  // Live username check (debounced). The setState happens in the timer callback, not the effect body.
  const cleanUser = username.trim().replace(/^@/, "").toLowerCase();
  const userValid = /^[a-z0-9_]{3,20}$/.test(cleanUser);
  useEffect(() => {
    if (mode !== "create" || !userValid) return;
    const id = setTimeout(() => {
      api
        .usernameAvailable(cleanUser)
        .then((r) => setAvailability({ name: cleanUser, ok: r.available }))
        .catch(() => undefined);
    }, 350);
    return () => clearTimeout(id);
  }, [cleanUser, userValid, mode]);
  const available = availability && availability.name === cleanUser ? availability.ok : null;

  function fail(e: unknown) {
    sfx("error");
    const err = e instanceof ApiError ? { code: e.code, message: e.message } : { code: "ERROR", message: "Something went wrong. Try again." };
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
      await register({ displayName: displayName || undefined, username: cleanUser, password, email: email || undefined, avatarId, acceptTerms: agree });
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
      await login(cleanUser, password);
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
      if (!session.token) await playAsGuest(displayName || undefined);
      succeed();
    } catch (err) {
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
      <LobbyScene className="fixed inset-0 z-0" reducedMotion={reduced} celebrateKey={celebrate} />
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
                  session.clear();
                  switchMode("login");
                }}
              >
                Not you? Switch account
              </button>
            </div>
          ) : (
            <>
              <div className="wood-tile mb-4 grid grid-cols-2 gap-1 p-1" role="tablist" aria-label="Account">
                {(["create", "login"] as const).map((m) => (
                  <button
                    key={m}
                    role="tab"
                    aria-selected={mode === m}
                    onClick={() => switchMode(m)}
                    className={`heading rounded-xl py-2.5 text-[1.05rem] transition ${mode === m ? "bg-gradient-to-b from-cream to-[#e6d6ad] text-wood-dark shadow-[0_3px_0_#8a5529]" : "text-cream/80"}`}
                  >
                    {m === "create" ? (isGuestSession ? "Save progress" : "Create account") : "Log in"}
                  </button>
                ))}
              </div>

              {mode === "create" ? (
                <form onSubmit={onCreate} className="space-y-3" noValidate>
                  {isGuestSession && <p className="rounded-xl bg-green/20 px-3 py-2 text-xs font-bold text-green-glow">You&apos;re playing as a guest. Create an account to keep your coins, wins and cosmetics.</p>}
                  <Field label="Your name">
                    <input className="field" value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="e.g. Tolu Adebayo" maxLength={24} autoComplete="name" />
                  </Field>
                  <Field label="Username" hint={!username ? "Your player tag on leaderboards and challenges." : !userValid ? "3–20 letters, numbers or underscores." : available === false ? "That one's taken. Try another." : available ? "Nice! It's yours if you want it." : "Checking…"} hintTone={!username ? "muted" : !userValid || available === false ? "bad" : available ? "good" : "muted"}>
                    <div className="relative">
                      <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 font-black text-muted">@</span>
                      <input className={`field !pl-9 ${username && (!userValid || available === false) ? "invalid" : ""}`} value={username} onChange={(e) => setUsername(e.target.value)} placeholder="tolu_eko" autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={21} />
                      {available && userValid && <Icon name="check" size={18} className="absolute right-4 top-1/2 -translate-y-1/2 text-green-glow" />}
                    </div>
                  </Field>
                  <Field label="Password" hint={`At least ${MIN_PASSWORD} characters.`} hintTone={password && password.length < MIN_PASSWORD ? "bad" : "muted"}>
                    <PasswordInput value={password} onChange={setPassword} show={showPw} onToggle={() => setShowPw((v) => !v)} autoComplete="new-password" />
                  </Field>
                  <Field label="Email (optional)" hint="Only used to reset your password. Without one, a lost password can't be recovered.">
                    <input className="field" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@email.com" autoComplete="email" />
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
                  <button className="btn3d xl w-full" disabled={busy || !userValid || password.length < MIN_PASSWORD || available === false} data-sfx="none">
                    {busy ? "Setting your seat…" : "Sign up · it's free"}
                  </button>
                </form>
              ) : (
                <form onSubmit={onLogin} className="space-y-3" noValidate>
                  <Field label="Username">
                    <div className="relative">
                      <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 font-black text-muted">@</span>
                      <input className="field !pl-9" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="tolu_eko" autoComplete="username" autoCapitalize="none" spellCheck={false} />
                    </div>
                  </Field>
                  <Field label="Password">
                    <PasswordInput value={password} onChange={setPassword} show={showPw} onToggle={() => setShowPw((v) => !v)} autoComplete="current-password" />
                  </Field>
                  {error && <ErrorLine message={error.message} />}
                  <button className="btn3d xl w-full" disabled={busy || !cleanUser || !password} data-sfx="none">
                    {busy ? "Opening the door…" : "Log in"}
                  </button>
                </form>
              )}

              <div className="my-4 flex items-center gap-3 text-xs font-black uppercase tracking-[0.25em] text-muted">
                <span className="h-px flex-1 bg-white/15" /> or <span className="h-px flex-1 bg-white/15" />
              </div>
              <button className="btn3d dark w-full" onClick={onGuest} disabled={busy}>
                <Icon name="bolt" size={20} className="text-yellow" />
                {isGuestSession ? "Continue as guest" : "Jump in as guest"}
              </button>
              <p className="mt-2 text-center text-[11px] text-muted">Guests can save their progress to an account any time from Profile.</p>
            </>
          )}
        </div>

        <p className="mt-6 text-center text-[10px] font-black uppercase tracking-[0.35em] text-cream/60">Nigerian childhood lives on</p>
      </div>
    </Shell>
  );
}

function Field({ label, hint, hintTone = "muted", children }: { label: string; hint?: string; hintTone?: "muted" | "good" | "bad"; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-extrabold text-cream/90">{label}</span>
      {children}
      {hint && <span className={`mt-1 block text-xs font-semibold ${hintTone === "bad" ? "text-coral" : hintTone === "good" ? "text-green-glow" : "text-muted"}`}>{hint}</span>}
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
