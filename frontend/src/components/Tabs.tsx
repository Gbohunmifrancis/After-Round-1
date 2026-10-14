"use client";

import { useRef, type KeyboardEvent, type ReactNode } from "react";

export interface TabItem<T extends string> {
  id: T;
  label: ReactNode;
  /** A count on the tab's corner (incoming friend requests…); hidden at 0. */
  badge?: number;
}

const LOOK = {
  // Page sections (Players, Leaderboard, Account, Story): the wooden strip with a cream tab pressed in.
  wood: {
    list: "wood-tile grid gap-1 p-1",
    tab: "heading relative min-h-10 rounded-xl px-1 py-2 text-sm transition",
    on: "bg-gradient-to-b from-cream to-[#e6d6ad] text-wood-dark shadow-[0_3px_0_#8a5529]",
    off: "text-cream/80 hover:text-cream",
  },
  // A filter inside a card (a period, a kind): a dark track with a green pill.
  pill: {
    list: "flex gap-1 rounded-2xl bg-ink-deep/70 p-1 shadow-[inset_0_2px_6px_rgba(0,0,0,.5)]",
    tab: "relative min-h-9 flex-1 rounded-xl px-1 text-xs font-black transition",
    on: "bg-gradient-to-b from-green-glow to-green text-ink shadow-[0_3px_0_#075c40]",
    off: "text-muted hover:text-cream",
  },
};

/**
 * The one tab strip (WAI-ARIA tabs): the selected tab is the only one in the Tab order, and the arrow keys, Home and End move between
 * tabs. `wood` for a page's sections, `pill` for a filter inside a card.
 */
export function Tabs<T extends string>({
  items,
  value,
  onChange,
  label,
  variant = "wood",
  className = "",
}: {
  items: TabItem<T>[];
  value: T;
  onChange: (id: T) => void;
  label: string;
  variant?: keyof typeof LOOK;
  className?: string;
}) {
  const look = LOOK[variant];
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: KeyboardEvent, i: number) => {
    const n = items.length;
    const to = e.key === "ArrowRight" ? (i + 1) % n : e.key === "ArrowLeft" ? (i - 1 + n) % n : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : -1;
    if (to < 0) return;
    e.preventDefault();
    onChange(items[to].id);
    refs.current[to]?.focus();
  };
  return (
    <div
      className={`${look.list} ${className}`}
      style={variant === "wood" ? { gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` } : undefined}
      role="tablist"
      aria-label={label}
    >
      {items.map((t, i) => {
        const on = t.id === value;
        return (
          <button
            key={t.id}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="tab"
            aria-selected={on}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(t.id)}
            onKeyDown={(e) => onKey(e, i)}
            className={`${look.tab} ${on ? look.on : look.off}`}
          >
            {t.label}
            {!!t.badge && (
              <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-coral px-1 text-[11px] font-black text-ink">{t.badge}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
