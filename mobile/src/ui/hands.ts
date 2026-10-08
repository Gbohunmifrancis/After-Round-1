import { ASSETS } from "@/shared/asset-index";

/** The six bundled hand renders (0–5 fingers), as used across the game. */
export const hands = [0, 1, 2, 3, 4, 5].map((n) => ASSETS[`/assets/hands/hand-${n}.webp`]);
