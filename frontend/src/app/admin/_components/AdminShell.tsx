"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "@/components/Icon";
import { Logo } from "@/components/Logo";
import { Modal } from "@/components/Modal";
import { ApiError, admin, loadCredential, setCredential, type AdminCredential } from "@/lib/admin";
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
  credential: AdminCredential;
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
  { href: "/admin/catalog", label: "Catalog", icon: { icon: "bag" } },
  { href: "/admin/uploads", label: "Uploads", icon: { glyph: "upload" } },
  { href: "/admin/bots", label: "Bots", icon: { icon: "robot" } },
  { href: "/admin/usernames", label: "Usernames", icon: { glyph: "at" } },
  { href: "/admin/players", label: "Players", icon: { icon: "users" } },
  { href: "/admin/flags", label: "Flags", icon: { icon: "settings" } },
  { href: "/admin/orders", label: "Orders", icon: { coin: true } },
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

type Auth = { status: "checking" } | { status: "out"; error?: unknown } | { status: "in"; actor: string; credential: AdminCredential };

export function AdminShell({ children }: { children: ReactNode }) {
  const hydrated = useSessionHydrated();
  const [auth, setAuth] = useState<Auth>({ status: "checking" });
  const pathname = usePathname();

  // Restore a credential saved for this tab and verify it once the player session is available.
  useEffect(() => {
    if (!hydrated) return;
    const saved = loadCredential();
    let live = true;
    const check = saved
      ? admin.whoami().then(
          (r) => ({ status: "in" as const, actor: r.actor, credential: saved }),
          (error) => {
            setCredential(null);
            return { status: "out" as const, error };
          },
        )
      : Promise.resolve({ status: "out" as const });
    check.then((next) => live && setAuth(next));
    return () => {
      live = false;
    };
  }, [hydrated]);

  const signIn = useCallback(async (c: AdminCredential) => {
    setCredential(c);
    try {
      const r = await admin.whoami();
      setAuth({ status: "in", actor: r.actor, credential: c });
    } catch (error) {
      setCredential(null);
      setAuth({ status: "out", error });
    }
  }, []);

  const signOut = useCallback(() => {
    setCredential(null);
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

  const ctx: AdminCtx = { actor: auth.actor, credential: auth.credential, signOut, toast, confirm };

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
          <ActorCard actor={auth.actor} credential={auth.credential} onSignOut={signOut} />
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

        <div className="pointer-events-none fixed inset-x-0 top-3 z-[60] flex flex-col items-center gap-2 px-4" aria-live="polite">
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

function ActorCard({ actor, credential, onSignOut }: { actor: string; credential: AdminCredential; onSignOut: () => void }) {
  return (
    <div className="m-3 rounded-2xl bg-ink-deep/80 p-3 shadow-[inset_0_2px_6px_rgba(0,0,0,.5)]">
      <div className="eyebrow !text-[0.6rem]">Signed in as</div>
      <div className="heading mt-0.5 truncate text-lg text-green-glow" title={actor}>
        {actor}
      </div>
      <div className="text-[11px] font-bold text-muted">{credential.kind === "key" ? "Admin key (this tab only)" : "Your player account"}</div>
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

function SignInGate({ onSignIn, error }: { onSignIn: (c: AdminCredential) => Promise<void>; error?: unknown }) {
  const player = useSession((s) => s.player);
  const token = useSession((s) => s.token);
  const [key, setKey] = useState("");
  const [name, setName] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState<"key" | "account" | null>(null);

  async function go(c: AdminCredential, which: "key" | "account") {
    setBusy(which);
    await onSignIn(c);
    setBusy(null);
  }

  const notAdmin = error instanceof ApiError && error.status === 401;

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
                Oga, that sign-in no be admin. Check the key, or use an account listed in Admin:AdminUsernames.
              </p>
            ) : (
              <ErrorNote error={error} />
            )}
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (key.trim()) go({ kind: "key", key: key.trim(), name: name.trim() || undefined }, "key");
          }}
        >
          <label className="mb-1 block text-xs font-black uppercase tracking-wider text-cream/90" htmlFor="admin-key">
            Admin key
          </label>
          <div className="relative">
            <input
              id="admin-key"
              className="field !pr-12"
              type={show ? "text" : "password"}
              autoComplete="off"
              spellCheck={false}
              value={key}
              onChange={(e) => setKey(e.target.value)}
              placeholder="Paste the X-Admin-Key"
            />
            <button type="button" className="absolute right-2 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full text-muted hover:text-soft" onClick={() => setShow((s) => !s)} aria-label={show ? "Hide key" : "Show key"}>
              <Icon name={show ? "eye-off" : "eye"} size={18} />
            </button>
          </div>
          <label className="mb-1 mt-3 block text-xs font-black uppercase tracking-wider text-cream/90" htmlFor="admin-name">
            Your name <span className="font-bold normal-case tracking-normal text-muted">(for the audit log)</span>
          </label>
          <input id="admin-name" className="field" value={name} maxLength={32} onChange={(e) => setName(e.target.value)} placeholder="e.g. Ada" />
          <button className="btn3d yellow mt-4 w-full" type="submit" disabled={!key.trim() || busy !== null}>
            <Icon name="lock" size={18} /> {busy === "key" ? "Checking…" : "Open the back room"}
          </button>
          <p className="mt-2 text-[11px] text-muted">The key stays in this tab only (session storage) and is cleared when you sign out or close the tab.</p>
        </form>

        <div className="my-5 flex items-center gap-3 text-[11px] font-black uppercase tracking-[0.3em] text-muted">
          <span className="h-px flex-1 bg-white/15" /> or <span className="h-px flex-1 bg-white/15" />
        </div>

        {token && player ? (
          <button className="btn3d blue w-full" onClick={() => go({ kind: "account" }, "account")} disabled={busy !== null}>
            <Icon name="user" size={18} />
            <span className="flex flex-col items-start leading-tight">
              {busy === "account" ? "Checking…" : "Use my account"}
              <span className="sub">{player.isGuest ? `${player.displayName} (guest)` : `@${player.username}`}</span>
            </span>
          </button>
        ) : (
          <Link href="/login?next=/admin" className="btn3d blue w-full">
            <Icon name="user" size={18} /> Sign in to the game first
          </Link>
        )}
        <p className="mt-2 text-[11px] text-muted">Accounts work when their username is on the server&apos;s admin list.</p>
      </section>

      <Link href="/" className="mx-auto mt-6 flex items-center gap-1 text-sm font-black text-muted hover:text-soft">
        <Icon name="back" size={14} /> Back to the game
      </Link>
    </div>
  );
}
