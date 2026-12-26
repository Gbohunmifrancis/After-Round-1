/**
 * Who may show the game in a frame: the header in next.config.ts and lib/host.ts share this list.
 *
 * - Vatar's worlds, in their Games app (lib/vatar.ts). These are the addresses in their documentation ("Let the world frame your
 *   game", https://vatarverse.com/developers/docs). They have added some over time, and a missing one means that browsers show nothing
 *   there, so compare the two lists when the game doesn't open in one of the worlds.
 * - Playgama, in its catalog (public/playgama/index.html, lib/playgama.ts). The game frame inside that page has Playgama around it too.
 */
export const VATAR_WORLDS = [
  "https://vatarverse.com",
  "https://www.vatarverse.com",
  "https://lagoslife.app",
  "https://www.lagoslife.app",
  "https://naijalife.app",
  "https://www.naijalife.app",
  "https://lagoslife.eliysites.com",
];

const PLAYGAMA = ["https://playgama.com", "https://*.playgama.com"];

/** The value of the frame-ancestors header: our own pages, Vatar's worlds and Playgama. */
export const frameAncestors = () => ["'self'", ...VATAR_WORLDS, ...PLAYGAMA].join(" ");
