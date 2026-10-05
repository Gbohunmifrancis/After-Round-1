"use client";

/* eslint-disable @next/next/no-img-element */
import { useEffect, useState, type ReactNode } from "react";
import { Icon, type IconName } from "@/components/Icon";
import { ApiError, TIER_COLOR, assetSrc, type ItemTier } from "@/lib/admin";

/* ---------- Small icons the game's Icon set doesn't have ---------- */

export type AdminGlyph = "upload" | "trash" | "copy" | "at" | "coin-stack" | "edit" | "list" | "chart" | "download";
const glyphs: Record<AdminGlyph, ReactNode> = {
  upload: <path d="M12 3 6.5 8.5h3.6V15h3.8V8.5h3.6zM4 17h16v4H4z" />,
  trash: <path d="M9 3h6l1 2h4v2.5H4V5h4zM5.5 9h13l-1 12h-11zM9.5 11.5v7M14.5 11.5v7" stroke="#0a0e22" strokeWidth="1.6" />,
  copy: <path d="M8 3h11a1 1 0 0 1 1 1v12h-3V6H8zM4 8h11a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z" />,
  at: <path d="M12 2.5a9.5 9.5 0 1 0 5 17.6l-1.2-2.1A7 7 0 1 1 19 12v1a1.8 1.8 0 0 1-3.6 0V7.5h-2.3v.8A4.6 4.6 0 1 0 14.6 16 4.2 4.2 0 0 0 21.5 13v-1A9.5 9.5 0 0 0 12 2.5zm0 7a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5z" />,
  "coin-stack": <path d="M12 3c4.4 0 8 1.3 8 3s-3.6 3-8 3-8-1.3-8-3 3.6-3 8-3zM4 9c0 1.7 3.6 3 8 3s8-1.3 8-3v3c0 1.7-3.6 3-8 3s-8-1.3-8-3zm0 6c0 1.7 3.6 3 8 3s8-1.3 8-3v3c0 1.7-3.6 3-8 3s-8-1.3-8-3z" />,
  edit: <path d="M15.5 3.5 20.5 8.5 9 20H4v-5zM13.5 5.5l5 5" stroke="#0a0e22" strokeWidth="1.4" />,
  list: <path d="M3 5h3v3H3zM8 5.5h13v2H8zM3 10.5h3v3H3zM8 11h13v2H8zM3 16h3v3H3zM8 16.5h13v2H8z" />,
  chart: <path d="M3 3h2.4v15.6H21V21H3zM7.5 13.2l3.6-4.4 3 2.6 4.8-6.2 1.9 1.5-6.3 8.1-3-2.6-2.1 2.6z" />,
  download: <path d="M10.2 3h3.6v7.6h3.7L12 16.3l-5.5-5.7h3.7zM4 18h16v3H4z" />,
};

export function Glyph({ name, size = 18, className = "" }: { name: AdminGlyph; size?: number; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden className={className}>
      {glyphs[name]}
    </svg>
  );
}

export type AnyIcon = { icon: IconName } | { glyph: AdminGlyph } | { coin: true };
export function AnyIconView({ i, size = 20 }: { i: AnyIcon; size?: number }) {
  if ("coin" in i) return <i className="coin" style={{ ["--s" as string]: `${size}px` }} />;
  if ("glyph" in i) return <Glyph name={i.glyph} size={size} />;
  return <Icon name={i.icon} size={size} />;
}

/* ---------- Layout bits ---------- */

export function PageHeader({ eyebrow, title, sub, right }: { eyebrow?: string; title: string; sub?: ReactNode; right?: ReactNode }) {
  return (
    <header className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h1 className="title-3d text-[2rem] leading-tight sm:text-[2.4rem]">{title}</h1>
        {sub && <p className="mt-1 max-w-2xl text-sm font-semibold text-muted">{sub}</p>}
      </div>
      {right && <div className="flex flex-wrap items-center gap-2">{right}</div>}
    </header>
  );
}

export function Spinner({ label = "Loading" }: { label?: string }) {
  return (
    <div className="flex items-center justify-center py-10" role="status">
      <div className="h-10 w-10 animate-spin rounded-full border-4 border-white/10 border-t-yellow" aria-label={label} />
    </div>
  );
}

export function EmptyState({ icon = "sparkle", title, children }: { icon?: IconName; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center rounded-2xl bg-ink-deep/50 px-4 py-10 text-center">
      <span className="mb-2 flex h-14 w-14 items-center justify-center rounded-full bg-ink-soft text-muted shadow-[inset_0_2px_6px_rgba(0,0,0,.5)]">
        <Icon name={icon} size={28} />
      </span>
      <p className="heading text-xl">{title}</p>
      {children && <div className="mt-1 max-w-md text-sm text-muted">{children}</div>}
    </div>
  );
}

/** Error banner with the server's code. 401/403/404 on a whole screen read as "not available" rather than as a crash. */
export function ErrorNote({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const e = error instanceof ApiError ? error : null;
  return (
    <div className="anim-pop flex flex-wrap items-start gap-2 rounded-xl bg-coral/15 px-3 py-2 text-sm font-bold text-coral" role="alert">
      <Icon name="x" size={16} className="mt-0.5 shrink-0" />
      <span className="min-w-0 flex-1">
        {e && <code className="mr-1.5 rounded bg-coral/20 px-1.5 py-0.5 text-[11px] font-black">{e.code}</code>}
        {error instanceof Error ? error.message : "Something went wrong."}
      </span>
      {onRetry && (
        <button className="btn btn-ghost !min-h-8 !rounded-lg !px-2 text-xs" onClick={onRetry}>
          <Icon name="refresh" size={14} /> Retry
        </button>
      )}
    </div>
  );
}

export function Unavailable({ error, what, onRetry }: { error: unknown; what: string; onRetry?: () => void }) {
  const status = error instanceof ApiError ? error.status : -1;
  if (status === 401 || status === 403 || status === 404) {
    return (
      <EmptyState icon="lock" title={`${what} not available here`}>
        {status === 404
          ? "This server doesn't have that admin route yet. Nothing is broken; it will show up once the backend ships it."
          : "This account can't open it: your session may have expired or your admin role was removed. Sign out and sign in again."}
        <div className="mt-2">
          <code className="rounded bg-white/10 px-1.5 py-0.5 text-[11px] font-black">{(error as ApiError).code}</code>
        </div>
      </EmptyState>
    );
  }
  return <ErrorNote error={error} onRetry={onRetry} />;
}

/* ---------- Controls ---------- */

export function Toggle({ on, onChange, label, disabled, size = "md" }: { on: boolean; onChange: (next: boolean) => void; label: string; disabled?: boolean; size?: "sm" | "md" }) {
  const w = size === "sm" ? "h-6 w-10" : "h-7 w-12";
  const knob = size === "sm" ? "h-4 w-4" : "h-5 w-5";
  const left = size === "sm" ? (on ? "left-5" : "left-1") : on ? "left-6" : "left-1";
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={`relative inline-block shrink-0 rounded-full transition disabled:opacity-40 ${w} ${on ? "bg-green shadow-[0_0_12px_rgba(46,211,143,.45)]" : "bg-white/15"}`}
    >
      <span className={`absolute top-1 rounded-full bg-white shadow transition-all ${knob} ${left}`} />
    </button>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label, color }: { value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void; label: string; color?: (v: T) => string }) {
  return (
    <div className="flex flex-wrap gap-1 rounded-2xl bg-ink-deep/70 p-1 shadow-[inset_0_2px_6px_rgba(0,0,0,.5)]" role="radiogroup" aria-label={label}>
      {options.map((o) => {
        const active = o.value === value;
        const c = color?.(o.value);
        return (
          <button
            type="button"
            key={o.value}
            role="radio"
            aria-checked={active}
            onClick={() => onChange(o.value)}
            className={`min-h-9 flex-1 rounded-xl px-2.5 text-xs font-black transition ${active ? "text-ink shadow-[0_3px_0_rgba(0,0,0,.35)]" : "text-muted hover:text-soft"}`}
            style={active ? { background: c ? `linear-gradient(180deg, ${c}, ${c}cc)` : "linear-gradient(180deg,#2ed38f,#0e9f6e)" } : undefined}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function Label({ children, hint, htmlFor }: { children: ReactNode; hint?: ReactNode; htmlFor?: string }) {
  return (
    <label htmlFor={htmlFor} className="mb-1 flex items-baseline justify-between gap-2 text-xs font-black uppercase tracking-wider text-cream/90">
      <span>{children}</span>
      {hint && <span className="text-[10px] font-bold normal-case tracking-normal text-muted">{hint}</span>}
    </label>
  );
}

export function SearchField({ value, onChange, placeholder = "Search" }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <div className="relative min-w-0 flex-1">
      <Icon name="search" size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
      <input className="field !h-11 !pl-10" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} type="search" />
    </div>
  );
}

/* ---------- Game bits ---------- */

export function TierBadge({ tier, className = "" }: { tier: ItemTier; className?: string }) {
  const c = TIER_COLOR[tier] ?? "#b8c0dc";
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-ink ${className}`} style={{ background: c, boxShadow: `0 2px 0 rgba(0,0,0,.35), 0 0 10px ${c}66` }}>
      {tier}
    </span>
  );
}

export function DiabolicalBadge({ className = "", compact = false }: { className?: string; compact?: boolean }) {
  if (compact) {
    return (
      <span title="Diabolical: carries powers" aria-label="Diabolical" className={`inline-flex h-6 w-6 items-center justify-center rounded-full bg-gradient-to-b from-[#ff8f80] to-coral text-[#3a0c07] shadow-[0_2px_0_#9c3329,0_0_12px_rgba(240,93,78,.55)] ${className}`}>
        <Icon name="bolt" size={13} />
      </span>
    );
  }
  return (
    <span className={`inline-flex items-center gap-1 rounded-full bg-gradient-to-b from-[#ff8f80] to-coral px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-[#3a0c07] shadow-[0_2px_0_#9c3329,0_0_12px_rgba(240,93,78,.55)] ${className}`}>
      <Icon name="bolt" size={11} /> Diabolical
    </span>
  );
}

export const DIFFICULTY_COLOR: Record<string, string> = { Chill: "#2ed38f", Sharp: "#f6c744", Oga: "#f05d4e" };

export function BotBadge({ difficulty, className = "" }: { difficulty: string; className?: string }) {
  const c = DIFFICULTY_COLOR[difficulty] ?? "#9aa3c7";
  return (
    <span className={`inline-flex items-center gap-1 rounded-full bg-ink-deep/85 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider ${className}`} style={{ color: c, boxShadow: `inset 0 0 0 1.5px ${c}88` }}>
      <Icon name="robot" size={12} /> Bot · {difficulty}
    </span>
  );
}

export function Coins({ value, size = 16, className = "" }: { value: number; size?: number; className?: string }) {
  return (
    <span className={`digits inline-flex items-center gap-1 ${className}`}>
      <i className="coin" style={{ ["--s" as string]: `${size}px` }} />
      {value.toLocaleString()}
    </span>
  );
}

/** Art thumbnail: uploads come from the API host, built-in art from this app. */
export function Art({ url, fallback, alt = "", className = "", fit = "cover" }: { url?: string | null; fallback?: string; alt?: string; className?: string; fit?: "cover" | "contain" }) {
  const src = assetSrc(url) ?? fallback;
  const [broken, setBroken] = useState<string | null>(null);
  if (!src || broken === src) {
    return (
      <span className={`flex items-center justify-center bg-ink-soft/70 text-muted ${className}`} aria-label={alt || "No art"}>
        <Icon name="sparkle" size={26} />
      </span>
    );
  }
  return <img src={src} alt={alt} className={`${fit === "cover" ? "object-cover" : "object-contain"} ${className}`} onError={() => setBroken(src)} draggable={false} />;
}

export function fmtBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function fmtTime(iso?: string | null) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function timeAgo(iso?: string | null) {
  if (!iso) return "—";
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return `${Math.round(s)}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

/* ---------- Data loading ---------- */

/**
 * Loads data for a screen. Re-runs when `key` changes or on reload(). No synchronous setState inside the effect:
 * "loading" is derived from whether the settled result belongs to the current key.
 */
export function useAdminData<T>(load: () => Promise<T>, key: string) {
  const [nonce, setNonce] = useState(0);
  const tag = `${key}#${nonce}`;
  const [state, setState] = useState<{ tag: string; data?: T; error?: unknown }>({ tag: "" });
  useEffect(() => {
    let live = true;
    load().then(
      (data) => live && setState({ tag, data }),
      (error) => live && setState((s) => ({ tag, data: s.data, error })),
    );
    return () => {
      live = false;
    };
    // `load` is re-created every render; `tag` captures what it depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tag]);
  return {
    data: state.data,
    error: state.tag === tag ? state.error : undefined,
    loading: state.tag !== tag,
    reload: () => setNonce((n) => n + 1),
    /** Replace the data locally (after a write), keeping the current key. Accepts an updater. */
    setData: (next: T | ((prev: T | undefined) => T)) =>
      setState((s) => ({ tag: s.tag, error: s.error, data: typeof next === "function" ? (next as (p: T | undefined) => T)(s.data) : next })),
  };
}

/** Debounced copy of a value (for search boxes). */
export function useDebounced<T>(value: T, ms = 250): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
