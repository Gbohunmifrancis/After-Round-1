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
