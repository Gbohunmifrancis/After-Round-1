/**
 * The theme colours (app/globals.css @theme) for code that needs them as values: colours passed as props, picked from a map, or
 * mixed with an alpha suffix (`${palette.green}cc`). In class names use the tokens themselves (`text-yellow`,
 * `shadow-[0_0_0_3px_var(--color-yellow)]`). Keep the two lists the same.
 */
export const palette = {
  ink: "#11162e",
  inkDeep: "#0a0e22",
  inkSoft: "#1a2142",
  inkCard: "#161c3a",
  green: "#0e9f6e",
  greenDeep: "#0b7d57",
  greenGlow: "#2ed38f",
  yellow: "#f6c744",
  yellowDeep: "#d9a92a",
  coral: "#f05d4e",
  coralDeep: "#c9463a",
  cream: "#f4ebd0",
  gold: "#d9a441",
  teal: "#3d8b8a",
  soft: "#fff9ee",
  muted: "#9aa3c7",
  wood: "#7a4a22",
  woodLight: "#a3692f",
  woodDark: "#4d2c12",
  sky: "#38bdf8",
} as const;
