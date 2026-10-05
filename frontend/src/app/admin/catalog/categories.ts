import { itemArt } from "@/lib/assets";
import type { CatalogCategory, CatalogItemView } from "@/lib/admin";
import type { AnyIcon } from "../_components/ui";

export interface CategoryTab {
  key: CatalogCategory;
  label: string;
  /** Singular, for "New …" buttons. */
  one: string;
  icon: AnyIcon;
  tagline: string;
  /** Server id prefix when the id is left blank (ContentService.Prefix). */
  prefix: string;
  /** Suggested keys for the extra assets map. */
  assetKeys?: { key: string; hint: string }[];
  /** Main art is a sound file. */
  audio?: boolean;
}

export const CATEGORY_TABS: CategoryTab[] = [
  {
    key: "HandSkin",
    label: "Hands",
    one: "hand",
    icon: { icon: "sparkle" },
    tagline: "Heritage hands: card art, duel sprites, Power and Guard.",
    prefix: "hand",
    assetKeys: [
      { key: "card", hint: "Shop card" },
      { key: "guardTwo", hint: "Duel: two-hand guard" },
      { key: "guardOne", hint: "Duel: one-hand guard" },
      { key: "slapSide", hint: "Duel: slap from the side" },
      { key: "fingers", hint: "Finger poses; use {n} for 0–5" },
    ],
  },
  {
    key: "Character",
    label: "Characters",
    one: "character",
    icon: { icon: "user" },
    tagline: "Personas players equip, and the faces of the bots.",
    prefix: "char",
    assetKeys: [{ key: "portrait", hint: "Large portrait" }],
  },
  { key: "Outfit", label: "Outfits", one: "outfit", icon: { icon: "bag" }, tagline: "Wardrobe skins.", prefix: "outfit" },
  { key: "RoomTheme", label: "Rooms", one: "room", icon: { icon: "home" }, tagline: "Table and room themes.", prefix: "room" },
  { key: "ChantPack", label: "Chants", one: "chant pack", icon: { icon: "music" }, tagline: "Chant packs.", prefix: "chant" },
  { key: "Sound", label: "Sounds", one: "sound", icon: { icon: "sound" }, tagline: "Uploaded sounds replace the built-in ones, one per game event.", prefix: "sound", audio: true },
  { key: "CoinPack", label: "Coin packs", one: "coin pack", icon: { coin: true }, tagline: "Paid packs sold through Bachs checkout.", prefix: "coins" },
];

export const tabFor = (c: CatalogCategory) => CATEGORY_TABS.find((t) => t.key === c) ?? CATEGORY_TABS[0];

export const THEMES = ["lagos-night", "yard-game-day", "owambe-gold", "shop"];

/** Card art: the item's own art, else the shop thumbnail the game already uses for seeded items. */
export function artFor(item: Pick<CatalogItemView, "id" | "assetUrl" | "assets" | "category">): string | undefined {
  if (item.category === "Sound") return undefined;
  return item.assetUrl ?? item.assets?.card ?? item.assets?.portrait ?? itemArt[item.id];
}

export function slug(name: string) {
  const s = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return s.length > 40 ? s.slice(0, 40) : s.length < 2 ? "item" : s;
}

export const ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,63}$/;
