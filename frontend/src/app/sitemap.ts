import type { MetadataRoute } from "next";

/** The public pages: what the game is, how it's played, and the policies. */
export default function sitemap(): MetadataRoute.Sitemap {
  const base = "https://afterround1.tech";
  return ["/rules", "/about", "/login", "/privacy", "/terms"].map((p) => ({ url: `${base}${p}`, changeFrequency: "monthly", priority: p === "/rules" ? 1 : 0.6 }));
}
