/** After Round 1 brand tokens: the same values as the web app's globals.css (--color-*). */
export const C = {
  ink: "#11162e",
  inkDeep: "#0a0e22",
  inkSoft: "#1a2142",
  inkCard: "#161c3a",
  indigo: "#161e4a",
  /** The page background under the adire pattern (.adire). */
  indigoBg: "#10163a",
  green: "#0e9f6e",
  greenDeep: "#0b7d57",
  greenGlow: "#2ed38f",
  yellow: "#f6c744",
  yellowDeep: "#d9a92a",
  coral: "#f05d4e",
  coralDeep: "#c9463a",
  cream: "#f4ebd0",
  gold: "#d9a441",
  soft: "#fff9ee",
  muted: "#9aa3c7",
  wood: "#7a4a22",
  woodLight: "#a3692f",
  woodDark: "#4d2c12",
  bot: "#c79bff",
} as const;

/** Fonts (loaded in app/_layout.tsx): Luckiest Guy for titles, Lilita One for headings, Nunito for text, Permanent Marker for asides. */
export const F = {
  title: "LuckiestGuy_400Regular",
  heading: "LilitaOne_400Regular",
  body: "Nunito_700Bold",
  bodyBlack: "Nunito_900Black",
  marker: "PermanentMarker_400Regular",
} as const;
