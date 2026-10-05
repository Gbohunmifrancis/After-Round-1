import type { MetadataRoute } from "next";

/** Installable web app: "Add to Home Screen" opens the game full screen with the fist icon. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "After Round 1",
    short_name: "After Round 1",
    description: "Same games. Bigger vibes. A Nigerian-inspired finger-count game you play with your people.",
    start_url: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#0a0e22",
    theme_color: "#0a0e22",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/icon-maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
