// Art for the slap duel. Hand sprites and their anchors come from the armory (tools/armory), per hand skin; the
// FX images are shared. Anchors are fractions of each sprite (x from left, y from top), see SPEC.md §1.

export const IMG = {
  impactPah: "/assets/armory/fx/impact-pah.webp", // 520×520 starburst "PAH!"
  dodgeWhiff: "/assets/armory/fx/dodge-whiff.webp", // 640×320 blue swoosh arcs "WHIFF!"
  rating: {
    Perfect: "/assets/armory/fx/rating-perfect.webp",
    Great: "/assets/armory/fx/rating-great.webp",
    Good: "/assets/armory/fx/rating-good.webp",
    Weak: "/assets/armory/fx/rating-weak.webp",
  },
};

export const TIER_COLORS = { Common: "#9aa3c7", Rare: "#2ed38f", Epic: "#c264ff", Legendary: "#f6c744", Mythic: "#ff8a3d" };

/** The Classic Palm's anchors: the fallback for a hand without duel art. */
export const CLASSIC_ANCHORS = {"guardOne": {"aspect": 1.9516, "wrist": [0.7468, 0.499], "strike": [0.4687, 0.469], "top": [0.4174, 0.0691], "tips": [0.0149, 0.499]}, "guardTwo": {"aspect": 1.7793, "wrist": [0.749, 0.5473], "strike": [0.4734, 0.5202], "top": [0.4226, 0.1587], "tips": [0.0236, 0.5473]}, "slapSide": {"aspect": 1.9516, "wrist": [0.2532, 0.499], "top": [0.5826, 0.0691], "tips": [0.9851, 0.499], "palm": [0.5313, 0.469]}};

/** Duel art of the Classic Palm (every hand falls back to it). */
export const CLASSIC_HAND = {
  key: "classic",
  name: "Classic Palm",
  tier: "Common",
  power: 1,
  guard: 1,
  guardOne: "/assets/armory/classic/guard-one.webp",
  guardTwo: "/assets/armory/classic/guard-two.webp",
  slapSide: "/assets/armory/classic/slap-side.webp",
  anchors: CLASSIC_ANCHORS,
};
