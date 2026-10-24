"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "@/components/Icon";
import { Logo } from "@/components/Logo";
import { Modal } from "@/components/Modal";
import { ApiError, admin } from "@/lib/admin";
import { login, logout } from "@/lib/api";
import { startSessionKeeper } from "@/lib/http";
import { useSession } from "@/lib/session";
import { AnyIconView, ErrorNote, type AnyIcon } from "./ui";

/* ---------- Context ---------- */

export interface ConfirmOptions {
  title: string;
  body?: ReactNode;
  confirmLabel?: string;
  tone?: "coral" | "yellow" | "green";
  /** Ask for a free-text reason (required). The promise resolves to it. */
  reason?: { label: string; placeholder?: string };
}

interface AdminCtx {
  actor: string;
  /** The signed-in admin's player id (an admin can't demote themself). */
  playerId: string;
  signOut: () => void;
  toast: (text: string, ok?: boolean) => void;
  /** Resolves to the reason (or "" when no reason was asked), or null when cancelled. */
  confirm: (o: ConfirmOptions) => Promise<string | null>;
}

const Ctx = createContext<AdminCtx | null>(null);
export function useAdmin() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useAdmin outside AdminShell");
  return c;
}

/* ---------- Navigation ---------- */

const NAV: { href: string; label: string; icon: AnyIcon }[] = [
  { href: "/admin", label: "Overview", icon: { icon: "home" } },
  { href: "/admin/analytics", label: "Analytics", icon: { glyph: "chart" } },
  { href: "/admin/catalog", label: "Catalog", icon: { icon: "bag" } },
  { href: "/admin/uploads", label: "Uploads", icon: { glyph: "upload" } },
  { href: "/admin/bots", label: "Bots", icon: { icon: "robot" } },
  { href: "/admin/story", label: "Story", icon: { icon: "sparkle" } },
  { href: "/admin/tournaments", label: "Tournaments", icon: { icon: "trophy" } },
  { href: "/admin/usernames", label: "Usernames", icon: { glyph: "at" } },
  { href: "/admin/players", label: "Players", icon: { icon: "users" } },
  { href: "/admin/moderation", label: "Moderation", icon: { icon: "shield" } },
  { href: "/admin/emails", label: "Emails", icon: { icon: "send" } },
  { href: "/admin/notifications", label: "Notifications", icon: { icon: "bolt" } },
  { href: "/admin/flags", label: "Flags", icon: { icon: "settings" } },
  { href: "/admin/orders", label: "Orders", icon: { coin: true } },
  { href: "/admin/errors", label: "Errors", icon: { glyph: "alert" } },
  { href: "/admin/feedback", label: "Feedback", icon: { icon: "send" } },
  { href: "/admin/audit", label: "Audit log", icon: { glyph: "list" } },
];

function isActive(pathname: string, href: string) {
  return href === "/admin" ? pathname === "/admin" : pathname.startsWith(href);
}

/* ---------- Session hydration (the player store skips auto-hydration) ---------- */

function useSessionHydrated() {
  const [hydrated, setHydrated] = useState(() => !!useSession.persist?.hasHydrated());
  useEffect(() => {
    if (hydrated) return;
    let live = true;
    Promise.resolve(useSession.persist?.rehydrate()).then(() => live && setHydrated(true));
    return () => {
      live = false;
    };
  }, [hydrated]);
  return hydrated;
}

type Auth = { status: "checking" } | { status: "out"; error?: unknown } | { status: "in"; actor: string; playerId: string; email?: string | null };

export function AdminShell({ children }: { children: ReactNode }) {
  const hydrated = useSessionHydrated();
  const [auth, setAuth] = useState<Auth>({ status: "checking" });
  const pathname = usePathname();

  // Keep the access token fresh while the back room is open.
  useEffect(() => (hydrated ? startSessionKeeper() : undefined), [hydrated]);

  // Admins sign in like every player; an existing session is checked against the server (role=admin) once it is hydrated.
  useEffect(() => {
    if (!hydrated) return;
    let live = true;
    // Only an admin account asks the server: a player who opens /admin just gets the sign-in form.
    const { refreshToken, account } = useSession.getState();
    const check: Promise<Auth> = refreshToken && account?.isAdmin
      ? admin.whoami().then(
          (r) => ({ status: "in", actor: r.actor, playerId: r.player.id, email: r.account.email }),
          (error) => ({ status: "out", error: error instanceof ApiError && error.status === 401 ? undefined : error }),
        )
      : Promise.resolve({ status: "out" });
    check.then((next) => live && setAuth(next));
    return () => {
      live = false;
    };
  }, [hydrated]);

  const signIn = useCallback(async (email: string, password: string) => {
    try {
      await login(email, password);
      // The server decides (role=admin on the account); a non-admin is only told this area isn't for them.
      const r = await admin.whoami();
      setAuth({ status: "in", actor: r.actor, playerId: r.player.id, email: r.account.email });
    } catch (error) {
      setAuth({ status: "out", error });
    }
  }, []);

  const signOut = useCallback(() => {
    void logout();
    setAuth({ status: "out" });
  }, []);

  /* toasts */
  const [toasts, setToasts] = useState<{ id: number; text: string; ok: boolean }[]>([]);
  const seq = useRef(0);
  const toast = useCallback((text: string, ok = true) => {
    const id = ++seq.current;
    setToasts((t) => [...t.slice(-2), { id, text, ok }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), ok ? 3200 : 6000);
  }, []);

  /* confirm */
  const [pending, setPending] = useState<(ConfirmOptions & { resolve: (v: string | null) => void }) | null>(null);
  const confirm = useCallback((o: ConfirmOptions) => new Promise<string | null>((resolve) => setPending({ ...o, resolve })), []);

  const nav = (
    <nav aria-label="Admin" className="contents">
      {NAV.map((n) => {
        const active = isActive(pathname, n.href);
        return (
          <Link
            key={n.href}
            href={n.href}
            aria-current={active ? "page" : undefined}
            className={`flex shrink-0 items-center gap-2 rounded-2xl px-3 py-2 text-[13px] font-black transition lg:py-2.5 ${
              active ? "bg-gradient-to-b from-green-glow to-green text-ink shadow-[0_4px_0_#075c40,0_8px_18px_rgba(46,211,143,.35)]" : "text-muted hover:bg-white/5 hover:text-soft"
            }`}
          >
            <AnyIconView i={n.icon} size={18} />
            {n.label}
          </Link>
        );
      })}
    </nav>
  );

  if (auth.status !== "in") {
    return (
      <div className="adire min-h-dvh w-full overflow-x-clip">
        {auth.status === "checking" ? (
          <div className="flex min-h-dvh items-center justify-center">
            <div className="h-12 w-12 animate-spin rounded-full border-4 border-white/10 border-t-yellow" aria-label="Loading" />
          </div>
        ) : (
          <SignInGate onSignIn={signIn} error={auth.error} />
        )}
      </div>
    );
  }

  const ctx: AdminCtx = { actor: auth.actor, playerId: auth.playerId, signOut, toast, confirm };

  return (
    <Ctx.Provider value={ctx}>
      <div className="adire min-h-dvh w-full overflow-x-clip">
        {/* Desktop sidebar */}
        <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r border-white/10 bg-gradient-to-b from-[#161c44] to-ink-deep lg:flex">
          <div className="kente-strip" />
          <div className="flex flex-col items-center px-4 pb-3 pt-5">
            <Logo size="sm" tagline={false} />
            <span className="plank mt-4 !px-6 !py-1">
              <span className="heading text-sm tracking-[0.2em] text-cream">BACK ROOM</span>
            </span>
          </div>
          <div className="scrollbar-none flex flex-1 flex-col gap-1 overflow-y-auto px-3 py-2">{nav}</div>
          <ActorCard actor={auth.actor} email={auth.email} onSignOut={signOut} />
        </aside>

        {/* Mobile / tablet header */}
        <header className="sticky top-0 z-30 lg:hidden">
          <div className="kente-strip" />
          <div className="bg-gradient-to-b from-[#161c44] to-ink-deep/95 shadow-[0_10px_30px_rgba(0,0,0,.45)] backdrop-blur">
            <div className="flex items-center justify-between gap-2 px-4 pt-2">
              <div className="flex min-w-0 items-center gap-2">
                <span className="title-3d gold text-xl leading-none">AR1</span>
                <span className="heading truncate text-sm tracking-[0.18em] text-cream">BACK ROOM</span>
              </div>
              <div className="flex min-w-0 items-center gap-2">
                <span className="chip max-w-[9.5rem] truncate !py-1" title={auth.actor}>
                  <Icon name="shield" size={12} className="shrink-0 text-green-glow" />
                  <span className="truncate">{auth.actor}</span>
                </span>
                <button className="icon-btn !h-9 !w-9" onClick={signOut} aria-label="Sign out" title="Sign out">
                  <Icon name="logout" size={16} />
                </button>
              </div>
            </div>
            <div className="scrollbar-none flex gap-1 overflow-x-auto px-3 pb-2.5 pt-2">{nav}</div>
          </div>
        </header>

        <main className="relative mx-auto w-full max-w-6xl px-4 pb-24 pt-4 lg:pl-[17rem] lg:pr-8 lg:pt-8 xl:max-w-none xl:pr-12">
          {children}
        </main>

        <div className="pointer-events-none fixed inset-x-0 top-3 z-(--z-toast) flex flex-col items-center gap-2 px-4" aria-live="polite">
          {toasts.map((t) => (
            <p
              key={t.id}
              className={`anim-pop pointer-events-auto max-w-md rounded-2xl px-4 py-2.5 text-sm font-bold shadow-[0_10px_24px_rgba(0,0,0,.5)] backdrop-blur ${t.ok ? "bg-[#0b3d2c]/95 text-green-glow ring-1 ring-green/50" : "bg-[#3d1410]/95 text-[#ff8f80] ring-1 ring-coral/60"}`}
            >
              {t.text}
            </p>
          ))}
        </div>

        <ConfirmDialog pending={pending} onDone={() => setPending(null)} />
      </div>
    </Ctx.Provider>
  );
}

function ActorCard({ actor, email, onSignOut }: { actor: string; email?: string | null; onSignOut: () => void }) {
  return (
    <div className="m-3 rounded-2xl bg-ink-deep/80 p-3 shadow-[inset_0_2px_6px_rgba(0,0,0,.5)]">
      <div className="eyebrow !text-[0.6rem]">Signed in as</div>
      <div className="heading mt-0.5 truncate text-lg text-green-glow" title={actor}>
        {actor}
      </div>
      <div className="truncate text-[11px] font-bold text-muted" title={email ?? undefined}>
        {email ?? "Admin account"}
      </div>
      <button className="btn3d dark sm mt-2 w-full" onClick={onSignOut}>
        <Icon name="logout" size={16} /> Sign out
      </button>
    </div>
  );
}

function ConfirmDialog({ pending, onDone }: { pending: (ConfirmOptions & { resolve: (v: string | null) => void }) | null; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const close = (value: string | null) => {
    pending?.resolve(value);
    setReason("");
    onDone();
  };
  const tone = pending?.tone ?? "coral";
  const needsReason = !!pending?.reason;
  return (
    <Modal open={!!pending} onClose={() => close(null)} title={<h2 className="title-3d text-2xl leading-tight">{pending?.title}</h2>}>
      {pending?.body && <div className="text-sm font-semibold text-cream/90">{pending.body}</div>}
      {pending?.reason && (
        <div className="mt-3">
          <label className="mb-1 block text-xs font-black uppercase tracking-wider text-cream/90" htmlFor="confirm-reason">
            {pending.reason.label}
          </label>
          <input
            id="confirm-reason"
            className="field !h-11"
            autoFocus
            value={reason}
            maxLength={200}
            placeholder={pending.reason.placeholder}
            onChange={(e) => setReason(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && reason.trim() && close(reason.trim())}
          />
        </div>
      )}
      <div className="mt-5 grid grid-cols-2 gap-3">
        <button className="btn3d dark" onClick={() => close(null)}>
          Cancel
        </button>
        <button className={`btn3d ${tone === "green" ? "" : tone}`} disabled={needsReason && !reason.trim()} onClick={() => close(needsReason ? reason.trim() : "")}>
          {pending?.confirmLabel ?? "Confirm"}
        </button>
      </div>
    </Modal>
  );
}

/* ---------- Sign-in gate ---------- */

function SignInGate({ onSignIn, error }: { onSignIn: (email: string, password: string) => Promise<void>; error?: unknown }) {
  const player = useSession((s) => s.player);
  const signedIn = useSession((s) => !!s.refreshToken);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);

  async function go(e: React.FormEvent) {
    e.preventDefault();
    if (!email.trim() || !password) return;
    setBusy(true);
    await onSignIn(email.trim(), password);
    setBusy(false);
  }

  const notAdmin = error instanceof ApiError && (error.status === 403 || error.code === "ADMIN_REQUIRED");

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-4 py-10">
      <div className="mb-6 flex flex-col items-center">
        <Logo size="md" tagline={false} />
        <span className="plank mt-6">
          <span className="heading text-lg tracking-[0.22em] text-cream">BACK ROOM</span>
        </span>
        <p className="mt-3 text-center text-sm font-bold text-muted">Staff only. Characters, hands, sounds, bots, names and coins live here.</p>
      </div>

      <section className="panel anim-bounce-in p-5">
        {error !== undefined && (
          <div className="mb-4">
            {notAdmin ? (
              <p className="rounded-xl bg-coral/15 px-3 py-2 text-sm font-bold text-coral" role="alert">
                Oga, that account no be admin. {error instanceof ApiError && error.message.startsWith("You're") ? error.message : "Ask an admin to promote you from Players."}
              </p>
            ) : (
              <ErrorNote error={error} />
            )}
          </div>
        )}

        <form onSubmit={go} noValidate>
          <label className="mb-1 block text-xs font-black uppercase tracking-wider text-cream/90" htmlFor="admin-email">
            Email
          </label>
          <input
            id="admin-email"
            className="field"
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder={signedIn && player?.username ? `Signed in as @${player.username}` : "you@email.com"}
          />
          <label className="mb-1 mt-3 block text-xs font-black uppercase tracking-wider text-cream/90" htmlFor="admin-password">
            Password
          </label>
          <div className="relative">
            <input
              id="admin-password"
              className="field !pr-12"
              type={show ? "text" : "password"}
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <button type="button" className="absolute right-2 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full text-muted hover:text-soft" onClick={() => setShow((s) => !s)} aria-label={show ? "Hide password" : "Show password"}>
              <Icon name={show ? "eye-off" : "eye"} size={18} />
            </button>
          </div>
          <button className="btn3d yellow mt-4 w-full" type="submit" disabled={!email.trim() || !password || busy}>
            <Icon name="lock" size={18} /> {busy ? "Checking…" : "Open the back room"}
          </button>
          <p className="mt-2 text-[11px] text-muted">Same email and password as the game. Only accounts with the admin role get in; every change you make is written to the audit log under your @username.</p>
        </form>
      </section>

      <Link href="/" className="mx-auto mt-6 flex items-center gap-1 text-sm font-black text-muted hover:text-soft">
        <Icon name="back" size={14} /> Back to the game
      </Link>
    </div>
  );
}
