import type { MetadataRoute } from "next";

/** Crawlers (Google, and AdSense's Mediapartners-Google) may read the public pages; game, account and admin screens are private. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: ["/", "/rules", "/about", "/privacy", "/terms", "/login"], disallow: ["/admin", "/match", "/room", "/checkout", "/banned", "/unsubscribe", "/reset-password"] }],
    sitemap: "https://afterround1.tech/sitemap.xml",
    host: "https://afterround1.tech",
  };
}
