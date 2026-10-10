import { useCached } from "@/lib/cache";
import { api } from "@/shared/api";
import { mediaUrl } from "@/shared/assets";
import { contentUrl } from "@/shared/game-api";
import type { ShopItemView } from "@/shared/types";

/**
 * A character's live name and art from the catalog (its portrait, else its main art), so an admin rename or re-art shows here too. Uses
 * the same cached catalog as the home spotlight; until it loads (or offline with nothing cached) the built-in fallback is used.
 */
export function useCharacter(id: string, fallback: { name: string; art: string }): { name: string; art: string } {
  const { data } = useCached<ShopItemView[]>("catalog", () => api.catalog());
  const c = data?.find((i) => i.id === id);
  if (!c) return fallback;
  const art = c.assets?.portrait ?? c.assetUrl;
  return { name: c.name, art: (art && (contentUrl(art) ?? mediaUrl(art))) || fallback.art };
}
