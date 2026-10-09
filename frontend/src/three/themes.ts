/**
 * How the match table looks, from the game's brand art.
 *
 * Every room theme in the shop is a painted location plate with its own table in the foreground (a carved round table on a woven rug at
 * Lagos Night, the gold-and-purple stage at the Owambe hall, chalk circles in the yard...). The 3D table takes that room's look: a
 * per-room kit below, matched to the plate, over the room's brand theme (docs/design-system.md, "Three visual themes": lights and
 * accent). Admins can replace a room's table-top and edge-band art from the catalog (assets "table" and "band").
 * Pure data: the web and the phone build the same scene from it.
 */
export type BrandThemeId = "lagos-night" | "yard-game-day" | "owambe-gold";

export interface BrandTheme {
  id: BrandThemeId;
  /** Accent for the medallion and band highlights (design tokens). */
  accent: string;
  lights: {
    hemi: { sky: number; ground: number; intensity: number };
    key: { color: number; intensity: number };
    /** Coloured rim lights left and right of the table. */
    rims: { color: number; intensity: number }[];
  };
}

export const BRAND_THEMES: Record<BrandThemeId, BrandTheme> = {
  "lagos-night": {
    id: "lagos-night",
    accent: "#F6C744",
    lights: {
      hemi: { sky: 0xa8b8ff, ground: 0x3b2410, intensity: 0.75 },
      key: { color: 0xffe2b0, intensity: 2.1 },
      rims: [
        { color: 0x2ed38f, intensity: 18 },
        { color: 0xf05d4e, intensity: 14 },
      ],
    },
  },
  "yard-game-day": {
    id: "yard-game-day",
    accent: "#3D8B8A",
    lights: {
      hemi: { sky: 0xfff1d6, ground: 0xb08a5a, intensity: 1.15 },
      key: { color: 0xfff0d0, intensity: 2.9 },
      rims: [
        { color: 0x3d8b8a, intensity: 8 },
        { color: 0xff8a3d, intensity: 8 },
      ],
    },
  },
  "owambe-gold": {
    id: "owambe-gold",
    accent: "#D9A441",
    lights: {
      hemi: { sky: 0xffd9a8, ground: 0x3a1630, intensity: 0.8 },
      key: { color: 0xffd79a, intensity: 2.3 },
      rims: [
        { color: 0xff4fa3, intensity: 14 },
        { color: 0xd9a441, intensity: 16 },
      ],
    },
  },
};

/** The wood (or velvet) of a table top: centre, mid and edge of the radial base, grain/carving ink and highlight ("r,g,b"). */
export interface Wood {
  centre: string;
  mid: string;
  edge: string;
  ink: string;
  light: string;
}

export interface RoomTable {
  /** Carved wood, painted chalk circles (the yard), or stage velvet (the owambe hall). */
  top: "wood" | "chalk" | "velvet";
  wood: Wood;
  /** The table's edge: a carved geometric band, a bright Ankara zigzag, or plain wood. Colours are the band's palette. */
  band: { style: "carved" | "zigzag" | "plain"; colors: string[] };
  rim: { color: number; metalness: number; roughness: number };
  legs: { color: number; metalness: number; roughness: number; foot?: number };
  /** The woven rug under the table, or none (stone, stage or chalked ground). */
  rug: string[] | null;
}

const DARK: Wood = { centre: "#9a5e2c", mid: "#7c4620", edge: "#552c10", ink: "36,16,4", light: "255,210,150" };
const WARM: Wood = { centre: "#b8773a", mid: "#9a5c2a", edge: "#6e3c18", ink: "40,18,4", light: "255,210,150" };
const RUSTIC: Wood = { centre: "#a77a52", mid: "#8a6240", edge: "#5e4128", ink: "44,28,14", light: "255,232,196" };
const legs = (color: number) => ({ color, metalness: 0.1, roughness: 0.6 });
const rim = (color: number) => ({ color, metalness: 0.1, roughness: 0.45 });

/** Each room's table, matched to the one painted in its plate (catalog ids from backend Economy/CatalogSeed.cs). */
export const ROOM_TABLES: Record<string, RoomTable> = {
  "room-lagos-night": {
    top: "wood",
    wood: WARM,
    band: { style: "carved", colors: ["#2a1608", "#c08a4a"] },
    rim: rim(0x4a2a12),
    legs: legs(0x2a170a),
    rug: null,
  },
  "room-lagos-lagoon": {
    top: "wood",
    wood: DARK,
    band: { style: "plain", colors: ["#3a1e0c"] },
    rim: rim(0x3a1e0c),
    legs: legs(0x24130a),
    rug: null,
  },
  "room-yard-game-day": {
    top: "chalk",
    wood: RUSTIC,
    band: { style: "plain", colors: ["#6a4a2c"] },
    rim: rim(0x6a4a2c),
    legs: legs(0x5a3a1c),
    rug: ["#c9a46a", "#e54834", "#3d8b8a", "#f4ebd0"],
  },
  "room-owambe-gold": {
    top: "velvet",
    wood: { centre: "#6a2a6e", mid: "#4e1d52", edge: "#2f0f33", ink: "20,4,22", light: "255,214,240" },
    band: { style: "zigzag", colors: ["#0e9f6e", "#d9a441", "#2a0c2c", "#d9a441"] },
    rim: { color: 0xd9a441, metalness: 0.85, roughness: 0.3 },
    legs: { color: 0x2a0c2c, metalness: 0.2, roughness: 0.45, foot: 0xd9a441 },
    rug: null,
  },
  "room-calabar-carnival": {
    top: "wood",
    wood: WARM,
    band: { style: "zigzag", colors: ["#0e9f6e", "#f6c744", "#e54834", "#2b5cff"] },
    rim: { color: 0xd9a441, metalness: 0.8, roughness: 0.3 },
    legs: legs(0x3b210c),
    rug: null,
  },
  "room-benin-bronze-court": {
    top: "wood",
    wood: WARM,
    band: { style: "carved", colors: ["#3a1e0c", "#c9874a"] },
    rim: rim(0x5a3416),
    legs: legs(0x3b210c),
    rug: ["#d8c39a", "#a8603a", "#3b210c", "#f4ebd0"],
  },
  "room-ibadan-cocoa-hill": {
    top: "wood",
    wood: WARM,
    band: { style: "carved", colors: ["#3a1e0c", "#c9874a"] },
    rim: rim(0x5a3416),
    legs: legs(0x3b210c),
    rug: ["#c9a46a", "#2b3f8a", "#c96a2a", "#f4ebd0"],
  },
  "room-enugu-udi-hills": {
    top: "wood",
    wood: RUSTIC,
    band: { style: "plain", colors: ["#4a3420"] },
    rim: rim(0x4a3420),
    legs: legs(0x3a2816),
    rug: null,
  },
  "room-abeokuta-olumo": {
    top: "wood",
    wood: RUSTIC,
    band: { style: "carved", colors: ["#3a2412", "#c99a62"] },
    rim: rim(0x5a3a1c),
    legs: legs(0x4a3018),
    rug: ["#c9a46a", "#e05a2a", "#2a8a8a", "#f4ebd0"],
  },
  "room-port-harcourt-riverside": {
    top: "wood",
    wood: DARK,
    band: { style: "carved", colors: ["#24130a", "#b07a44"] },
    rim: rim(0x3a1e0c),
    legs: legs(0x24130a),
    rug: null,
  },
  "room-jos-plateau": {
    top: "wood",
    wood: DARK,
    band: { style: "carved", colors: ["#24130a", "#b07a44"] },
    rim: rim(0x3a1e0c),
    legs: legs(0x24130a),
    rug: ["#7a4a2a", "#c9a46a", "#2b3f8a", "#e8d6b0"],
  },
  "room-kano-city-gate": {
    top: "wood",
    wood: RUSTIC,
    band: { style: "carved", colors: ["#3a2412", "#d0a36a"] },
    rim: rim(0x6a4a2c),
    legs: legs(0x4a3018),
    rug: ["#2b3f8a", "#d0a36a", "#1f2e66", "#f4ebd0"],
  },
  "room-abuja-zuma-rock": {
    top: "wood",
    wood: WARM,
    band: { style: "plain", colors: ["#3a1e0c"] },
    rim: rim(0x4a2a12),
    legs: legs(0x2a170a),
    rug: null,
  },
};

/** A brand theme's fallback table, for rooms without their own kit (new rooms added from the admin). */
const BRAND_TABLES: Record<BrandThemeId, RoomTable> = {
  "lagos-night": ROOM_TABLES["room-lagos-night"],
  "yard-game-day": ROOM_TABLES["room-yard-game-day"],
  "owambe-gold": ROOM_TABLES["room-owambe-gold"],
};

/** Everything the scene needs: the room's table, its brand theme, and any table art the admin has set on the room. */
export interface TableKit extends RoomTable {
  key: string;
  brand: BrandTheme;
  art: { table?: string; band?: string };
}

/**
 * The kit for an equipped room: its own table if it has one, else its brand theme's; `art` is the room's catalog assets (an admin's
 * "table" art replaces the drawn top, "band" the edge band).
 */
export function tableKit(roomId: string | null | undefined, brandId: string | null | undefined, art: { table?: string; band?: string } = {}): TableKit {
  const brand = BRAND_THEMES[(brandId ?? "") as BrandThemeId] ?? BRAND_THEMES["lagos-night"];
  const table = ROOM_TABLES[roomId ?? ""] ?? BRAND_TABLES[brand.id];
  return { ...table, brand, art, key: `${roomId ?? brand.id}|${brand.id}|${art.table ?? ""}|${art.band ?? ""}` };
}
