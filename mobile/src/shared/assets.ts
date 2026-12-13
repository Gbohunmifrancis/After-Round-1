/** Art pipeline: every image here was cut from the generated concept art in docs/concepts and the hand renders. */

export const handSrc = (fingers: number) => `/assets/hands/hand-${Math.max(0, Math.min(5, Math.round(fingers)))}.webp`;

export interface AvatarDef {
  id: string;
  name: string;
  src: string;
}

export const avatars: AvatarDef[] = [
  { id: "avatar-1", name: "Korede", src: "/assets/avatars/avatar-1.webp" },
  { id: "avatar-2", name: "Tunde", src: "/assets/avatars/avatar-2.webp" },
  { id: "avatar-3", name: "Amina", src: "/assets/avatars/avatar-3.webp" },
  { id: "avatar-4", name: "Kemi", src: "/assets/avatars/avatar-4.webp" },
  { id: "avatar-5", name: "Chidi", src: "/assets/avatars/avatar-5.webp" },
  { id: "avatar-6", name: "TundeRockz", src: "/assets/avatars/avatar-6.webp" },
  { id: "avatar-7", name: "Kechi", src: "/assets/avatars/avatar-7.webp" },
  { id: "avatar-8", name: "Sharp Fingers", src: "/assets/avatars/avatar-8.webp" },
  { id: "avatar-9", name: "Emeka", src: "/assets/avatars/avatar-9.webp" },
  { id: "avatar-10", name: "Ngozi", src: "/assets/avatars/avatar-10.webp" },
  { id: "avatar-11", name: "Chike", src: "/assets/avatars/avatar-11.webp" },
  { id: "avatar-12", name: "Zara", src: "/assets/avatars/avatar-12.webp" },
  { id: "avatar-13", name: "Sade", src: "/assets/avatars/avatar-13.webp" },
  { id: "avatar-14", name: "Chidi Varsity", src: "/assets/avatars/avatar-14.webp" },
  { id: "avatar-15", name: "Zainab", src: "/assets/avatars/avatar-15.webp" },
  { id: "avatar-16", name: "Tomi", src: "/assets/avatars/avatar-16.webp" },
  { id: "avatar-17", name: "Emeka Senior", src: "/assets/avatars/avatar-17.webp" },
];

export const botAvatar = "/assets/avatars/avatar-bot.webp";

import { ASSETS } from "./asset-index";

const API_BASE = (process.env.EXPO_PUBLIC_API_URL ?? "https://afterround1-api.francisgbohunmi.workers.dev").replace(/\/$/, "");
export const WEB_BASE = (process.env.EXPO_PUBLIC_WEB_URL ?? "https://afterround1.tech").replace(/\/$/, "");

/** Admin uploads ("/uploads/…") are served by the API host; bundled art ("/assets/…") by this app. */
export function mediaUrl(url: string): string {
  return url.startsWith("/uploads/") ? `${API_BASE}${url}` : url;
}

/**
 * An image source for expo-image from a web path: art bundled in the app (works offline), else the file on the web or API host
 * (cached on the phone after the first load). Null for nothing to show.
 */
export function img(path: string | null | undefined): number | { uri: string } | null {
  if (!path) return null;
  if (/^https?:\/\//.test(path)) return { uri: path };
  const clean = path.split("?")[0];
  if (ASSETS[clean]) return ASSETS[clean];
  return { uri: clean.startsWith("/uploads/") ? `${API_BASE}${clean}` : `${WEB_BASE}${clean}` };
}

/** Avatar ids are preset keys ("avatar-3") or, for characters and uploads, URLs starting with "/". */
/** The free starter faces offered at sign-up and in the profile (the server's AvatarService.Starters). The rest of `avatars` stays for
 * players who picked them before, but isn't offered any more. */
export const STARTER_IDS = ["avatar-1", "avatar-2", "avatar-3", "avatar-4", "avatar-5", "avatar-9", "avatar-10", "avatar-12"];
export const starterAvatars: AvatarDef[] = STARTER_IDS.map((id) => avatars.find((a) => a.id === id)!).filter(Boolean);

export function avatarSrc(id: string | null | undefined, isBot = false): string {
  if (id && id.startsWith("/")) return mediaUrl(id);
  if (isBot || id === "avatar-bot") return botAvatar;
  return avatars.find((a) => a.id === id)?.src ?? avatars[0].src;
}

export const characters = {
  conductor: "/assets/characters/conductor.webp",
  babaByte: "/assets/characters/baba-byte.webp",
  tundeRockz: "/assets/characters/tunde-rockz.webp",
  kechi: "/assets/characters/kechi.webp",
  winner: "/assets/characters/winner.webp",
  winCard: "/assets/characters/win-card.webp",
  loseCard: "/assets/characters/lose-card.webp",
};

export const backgrounds = {
  lagosBridge: "/assets/bg/lagos-bridge.webp",
};

export const games = [
  { id: "after-round-1", name: "After Round 1", src: "/assets/hands/hand-5.webp", live: true },
  { id: "ludo", name: "Ludo", src: "/assets/games/ludo.webp", live: false },
  { id: "ayo", name: "Ayo", src: "/assets/games/ayo.webp", live: false },
  { id: "skipping", name: "Skipping", src: "/assets/games/skipping.webp", live: false },
  { id: "five-stones", name: "Five Stones", src: "/assets/games/five-stones.webp", live: false },
  { id: "hopscotch", name: "Hopscotch", src: "/assets/games/hopscotch.webp", live: false },
];

export const featuredRoomArt = "/assets/games/featured-ludo.webp";

/** Shop thumbnails keyed by catalog item id. */
export const itemArt: Record<string, string> = {
  "hand-classic": "/assets/hands/hand-5.webp",
  "hand-gold-palm": "/assets/shop/hand-gold-palm.webp",
  "hand-ankara-palm": "/assets/shop/hand-ankara-palm.webp",
  "hand-chalk-dust": "/assets/shop/hand-chalk-dust.webp",
  "hand-danfo-night": "/assets/shop/hand-danfo-night.webp",
  "outfit-lagos-vibes": "/assets/shop/outfit-lagos-vibes.webp",
  "outfit-market-queen": "/assets/shop/outfit-market-queen.webp",
  "outfit-festival-flow": "/assets/shop/outfit-festival-flow.webp",
  "outfit-yoruba-royal": "/assets/shop/outfit-yoruba-royal.webp",
  "chant-classic": "/assets/shop/chant-classic.webp",
  "chant-talking-drum": "/assets/shop/chant-talking-drum.webp",
};

/**
 * Hand skins tint the shared hand renders. CSS filter for the DOM, and an RGB multiply + emissive for three.js.
 */
export const handSkins: Record<string, { name: string; css: string; tint: [number, number, number]; glow: string }> = {
  "hand-classic": { name: "Classic Palm", css: "none", tint: [1, 1, 1], glow: "#f6c744" },
  "hand-gold-palm": { name: "Gold Palm", css: "sepia(1) saturate(3.2) hue-rotate(5deg) brightness(1.35) contrast(1.05)", tint: [1.0, 0.82, 0.38], glow: "#ffd34d" },
  "hand-ankara-palm": { name: "Ankara Palm", css: "saturate(1.6) hue-rotate(-12deg) contrast(1.1)", tint: [1.0, 0.72, 0.55], glow: "#f05d4e" },
  "hand-chalk-dust": { name: "Chalk Dust", css: "grayscale(0.85) brightness(1.55) contrast(0.9)", tint: [0.95, 0.95, 0.98], glow: "#f4ebd0" },
  "hand-danfo-night": { name: "Danfo Night", css: "brightness(0.55) contrast(1.35) saturate(1.4)", tint: [0.45, 0.4, 0.38], glow: "#f6c744" },
};

export const skinOf = (id?: string | null) => handSkins[id ?? ""] ?? handSkins["hand-classic"];

/** Catalog hand ids whose armory folder isn't the id without "hand-" (backend Economy/CatalogSeed.cs). */
const ARMORY_KEYS: Record<string, string> = { "hand-gold-palm": "owambe-gold", "hand-ankara-palm": "ankara" };

/** The armory folder of a hand skin ("hand-benin-bronze" → "benin-bronze"): its fingers-0..5 renders show the cuff and bracelets. */
export const armoryKey = (id?: string | null) => (id ? ARMORY_KEYS[id] ?? id.replace(/^hand-/, "") : "classic");

export const playerColors = ["#2ed38f", "#f6c744", "#f05d4e", "#38bdf8", "#c084fc", "#fb923c", "#f472b6", "#a3e635"];
