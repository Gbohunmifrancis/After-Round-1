// Image URLs. In dev they are served from /assets; tools/build.mjs rewrites every "assets/…" literal
// in this file into a data: URI so the published page is self-contained.
const A = (p) => (p.startsWith("data:") ? p : "/" + p);

export const IMG = {
  avatarYou: A("assets/img/avatar-you.webp"),
  avatarOpp: A("assets/img/avatar-opp.webp"),
  avatarBot: A("assets/img/avatar-bot.webp"),
  impactPah: A("assets/img/impact-pah.webp"), // 520×520 starburst "PAH!"
  dodgeWhiff: A("assets/img/dodge-whiff.webp"), // 640×320 blue swoosh arcs "WHIFF!"
  coinLoss: A("assets/img/coin-loss.webp"), // 300×110 coral chip with a coin and "−24" baked in (reference only)
  lagosBridge: A("assets/img/lagos-bridge.webp"), // 1400×371 night skyline strip
  rating: {
    Perfect: A("assets/img/rating-perfect.webp"),
    Great: A("assets/img/rating-great.webp"),
    Good: A("assets/img/rating-good.webp"),
    Weak: A("assets/img/rating-weak.webp"),
  },
};

export const CARDS = {
  classic: A("assets/img/card-classic.webp"),
  "nok-terracotta": A("assets/img/card-nok-terracotta.webp"),
  "danfo-night": A("assets/img/card-danfo-night.webp"),
  "adire-indigo": A("assets/img/card-adire-indigo.webp"),
  "sukur-iron": A("assets/img/card-sukur-iron.webp"),
  "owambe-gold": A("assets/img/card-owambe-gold.webp"),
  "durbar-royal": A("assets/img/card-durbar-royal.webp"),
  "benin-bronze": A("assets/img/card-benin-bronze.webp"),
};

/** The 8 hands in the preview (stats from frontend/public/assets/armory/manifest.json). */
export const HANDS = {
  classic: { name: "Classic Palm", region: "Lagos", zone: "South-West", tier: "Common", power: 1.0, guard: 1.0 },
  "danfo-night": { name: "Danfo Night", region: "Lagos", zone: "South-West", tier: "Rare", power: 1.15, guard: 1.08 },
  "adire-indigo": { name: "Adire Indigo", region: "Abeokuta, Ogun", zone: "South-West", tier: "Epic", power: 1.25, guard: 1.18 },
  "sukur-iron": { name: "Sukur Iron", region: "Adamawa", zone: "North-East", tier: "Epic", power: 1.18, guard: 1.3 },
  "owambe-gold": { name: "Owambe Gold", region: "Lagos parties", zone: "South-West", tier: "Legendary", power: 1.32, guard: 1.3 },
  "nok-terracotta": { name: "Nok Terracotta", region: "Plateau & Kaduna", zone: "North-Central", tier: "Legendary", power: 1.28, guard: 1.42 },
  "durbar-royal": { name: "Durbar Royal", region: "Kano & Katsina", zone: "North-West", tier: "Legendary", power: 1.42, guard: 1.28 },
  "benin-bronze": { name: "Benin Bronze", region: "Edo", zone: "South-South", tier: "Mythic", power: 1.5, guard: 1.5 },
};

export const TIER_COLORS = { Common: "#9aa3c7", Rare: "#2ed38f", Epic: "#c264ff", Legendary: "#f6c744", Mythic: "#ff8a3d" };

/** Slap Duel sprites (see SPEC.md §1): the app's clay hands re-posed into the owner's guard pose. */
export const DUEL = {
  "classic": {
    guardTwo: A("assets/img/duel/classic/guard-two.webp"),
    guardOne: A("assets/img/duel/classic/guard-one.webp"),
    slapSide: A("assets/img/duel/classic/slap-side.webp"),
  },
  "danfo-night": {
    guardTwo: A("assets/img/duel/danfo-night/guard-two.webp"),
    guardOne: A("assets/img/duel/danfo-night/guard-one.webp"),
    slapSide: A("assets/img/duel/danfo-night/slap-side.webp"),
  },
  "adire-indigo": {
    guardTwo: A("assets/img/duel/adire-indigo/guard-two.webp"),
    guardOne: A("assets/img/duel/adire-indigo/guard-one.webp"),
    slapSide: A("assets/img/duel/adire-indigo/slap-side.webp"),
  },
  "sukur-iron": {
    guardTwo: A("assets/img/duel/sukur-iron/guard-two.webp"),
    guardOne: A("assets/img/duel/sukur-iron/guard-one.webp"),
    slapSide: A("assets/img/duel/sukur-iron/slap-side.webp"),
  },
  "owambe-gold": {
    guardTwo: A("assets/img/duel/owambe-gold/guard-two.webp"),
    guardOne: A("assets/img/duel/owambe-gold/guard-one.webp"),
    slapSide: A("assets/img/duel/owambe-gold/slap-side.webp"),
  },
  "nok-terracotta": {
    guardTwo: A("assets/img/duel/nok-terracotta/guard-two.webp"),
    guardOne: A("assets/img/duel/nok-terracotta/guard-one.webp"),
    slapSide: A("assets/img/duel/nok-terracotta/slap-side.webp"),
  },
  "durbar-royal": {
    guardTwo: A("assets/img/duel/durbar-royal/guard-two.webp"),
    guardOne: A("assets/img/duel/durbar-royal/guard-one.webp"),
    slapSide: A("assets/img/duel/durbar-royal/slap-side.webp"),
  },
  "benin-bronze": {
    guardTwo: A("assets/img/duel/benin-bronze/guard-two.webp"),
    guardOne: A("assets/img/duel/benin-bronze/guard-one.webp"),
    slapSide: A("assets/img/duel/benin-bronze/slap-side.webp"),
  },
};

export { DUEL_ANCHORS } from "./duel-anchors.js";
