"use client";

import { useEffect, useState } from "react";
import { api } from "./api";
import { contentUrl } from "./game-api";
import type { ShopItemView } from "./types";

let cached: Promise<ShopItemView[]> | null = null;

/** The shop catalog, fetched once per page load and shared (backdrops, banners). */
export function loadCatalog(): Promise<ShopItemView[]> {
  cached ??= api.catalog().catch(() => {
    cached = null;
    return [] as ShopItemView[];
  });
  return cached;
}

/** The backdrop plate of a room theme (catalog Assets.background), or null when it has none. */
export function useRoomBackdrop(roomThemeId: string | null | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!roomThemeId) return;
    let alive = true;
    void loadCatalog().then((items) => {
      const bg = items.find((i) => i.id === roomThemeId)?.assets?.background;
      if (alive) setUrl(bg ? contentUrl(bg) : null);
    });
    return () => {
      alive = false;
    };
  }, [roomThemeId]);
  return roomThemeId ? url : null;
}

export interface RoomLook {
  /** The room's brand theme (catalog `theme`: "lagos-night", "yard-game-day", "owambe-gold"). */
  theme: string | null;
  /** Admin table art set on the room (catalog assets "table" and "band"), as full URLs. */
  art: { table?: string; band?: string };
}

/** What dresses the 3D table for an equipped room: its brand theme and any table art the admin has given it. */
export function useRoomLook(roomThemeId: string | null | undefined): RoomLook {
  const [look, setLook] = useState<RoomLook>({ theme: null, art: {} });
  useEffect(() => {
    if (!roomThemeId) return;
    let alive = true;
    void loadCatalog().then((items) => {
      const item = items.find((i) => i.id === roomThemeId);
      const a = item?.assets ?? {};
      if (alive) setLook({ theme: item?.theme ?? null, art: { table: (a.table && contentUrl(a.table)) || undefined, band: (a.band && contentUrl(a.band)) || undefined } });
    });
    return () => {
      alive = false;
    };
  }, [roomThemeId]);
  return look;
}

/**
 * A character's live name and art from the catalog (its portrait, else its main art), so an admin rename or re-art shows here too.
 * Until the catalog loads, or if the character is gone, the built-in fallback is used.
 */
export function useCharacter(id: string, fallback: { name: string; art: string }): { name: string; art: string } {
  const [live, setLive] = useState<{ name: string; art: string } | null>(null);
  useEffect(() => {
    let alive = true;
    void loadCatalog().then((items) => {
      const c = items.find((i) => i.id === id);
      const art = c?.assets?.portrait ?? c?.assetUrl;
      if (alive && c) setLive({ name: c.name, art: (art && contentUrl(art)) || fallback.art });
    });
    return () => {
      alive = false;
    };
    // The fallback is a constant at each call site.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  return live ?? fallback;
}
