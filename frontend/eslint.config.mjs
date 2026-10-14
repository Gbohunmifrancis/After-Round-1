import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Theme colours come from the tokens (class names: text-yellow, var(--color-yellow)) or lib/palette.ts (values), never a copy of
  // the hex: a copy drifts the day the theme changes. The 3D table and the duel draw on canvases with their own palettes.
  {
    files: ["src/app/**/*.tsx", "src/components/**/*.tsx"],
    rules: {
      "no-restricted-syntax": [
        "warn",
        { selector: "Literal[value=/#(0a0e22|0b7d57|0e9f6e|11162e|161c3a|1a2142|2ed38f|38bdf8|3d8b8a|4d2c12|7a4a22|9aa3c7|a3692f|c9463a|d9a441|d9a92a|f05d4e|f4ebd0|f6c744|fff9ee)\\b/i]", message: "Use the theme token (text-yellow, var(--color-yellow)) or palette from @/lib/palette instead of the hex." },
        { selector: "TemplateElement[value.raw=/#(0a0e22|0b7d57|0e9f6e|11162e|161c3a|1a2142|2ed38f|38bdf8|3d8b8a|4d2c12|7a4a22|9aa3c7|a3692f|c9463a|d9a441|d9a92a|f05d4e|f4ebd0|f6c744|fff9ee)\\b/i]", message: "Use the theme token (var(--color-…)) or palette from @/lib/palette instead of the hex." },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
