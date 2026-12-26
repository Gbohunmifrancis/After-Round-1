"use client";

/* eslint-disable @next/next/no-img-element */
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { CharacterSheet } from "./CharacterSheet";
import { api } from "@/lib/api";
import { contentUrl } from "@/lib/game-api";
import { usePrefs } from "@/lib/session";
import type { ShopItemView } from "@/lib/types";

import { palette } from "@/lib/palette";
const TIER_COLOR: Record<string, string> = { Common: "#b8c0dc", Rare: palette.greenGlow, Epic: "#e0479e", Legendary: palette.yellow, Mythic: "#ff8a3d" };

/**
 * The home banner: one character at a time, the portrait plus a slim name tag (name and title). Tapping the tag opens the character's
 * sheet with everything they can do, so the home screen stays clean while the powers are one tap away. `low`: the banner is a strip, so
 * the portrait hangs from its top, and what is cut off is the legs.
 */
export function Spotlight({ low = false }: { low?: boolean }) {
  const reduced = usePrefs((s) => s.reducedMotion);
  const [items, setItems] = useState<ShopItemView[]>([]);
  const [i, setI] = useState(0);
  const [open, setOpen] = useState<ShopItemView | null>(null);

  useEffect(() => {
    api.catalog().then(setItems).catch(() => undefined);
  }, []);

  const chars = useMemo(() => items.filter((c) => c.category === "Character" && !!c.kit), [items]);

  useEffect(() => {
    if (reduced || chars.length < 2 || open) return;
    const t = setInterval(() => setI((n) => (n + 1) % chars.length), 7000);
    return () => clearInterval(t);
  }, [reduced, chars.length, open]);

  const c = chars[i % Math.max(1, chars.length)];
  if (!c) return null;
  const art = contentUrl(c.assets?.portrait ?? c.assetUrl);
  return (
    <div className="absolute inset-0" aria-roledescription="carousel" aria-label="Characters">
      {art && (
        <img
          key={c.id}
          src={art}
          alt=""
          className={`anim-bounce-in absolute -right-6 h-[300px] w-auto max-w-[64%] object-contain ${low ? "top-0" : "bottom-0"}`}
          style={{ maskImage: "radial-gradient(ellipse 70% 75% at 60% 45%, #000 55%, transparent 80%)" }}
        />
      )}
      <button
        key={`tag-${c.id}`}
        onClick={() => setOpen(c)}
        className="anim-pop absolute bottom-9 right-3 flex max-w-[62%] items-center gap-2 rounded-full bg-ink-deep/85 py-1.5 pl-3 pr-1.5 text-left shadow-[0_0_0_1.5px_rgba(246,199,68,.55),0_6px_16px_rgba(0,0,0,.45)] backdrop-blur-sm"
        aria-label={`${c.name}: see powers`}
      >
        <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: TIER_COLOR[c.tier ?? "Common"] }} aria-hidden />
        <span className="min-w-0">
          <span className="heading block truncate text-sm leading-tight text-cream">{c.name}</span>
          <span className="block truncate text-[10px] font-bold text-cream/65">{c.kit?.title}</span>
        </span>
        <span className="shrink-0 rounded-full bg-yellow px-2 py-0.5 text-[10px] font-black text-ink">Powers</span>
      </button>
      <CharacterSheet
        item={open}
        open={!!open}
        onClose={() => setOpen(null)}
        action={
          open && (
            <Link href="/shop?tab=Character" className="btn3d w-full">
              {open.owned ? "Equip in the shop" : open.unlock ? "How to earn them" : `Get ${open.name} · ${open.priceGameCoins.toLocaleString("en-NG")} coins`}
            </Link>
          )
        }
      />
    </div>
  );
}
