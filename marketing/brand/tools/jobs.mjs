// Every file tools/render.mjs makes: template (under templates/), query (?cta=soon|now, ?v-…), size, output.
// w/h are CSS px of the final image (captured at 2×); print jobs give mm (incl. bleed) and dpi instead.
export const JOBS = [
  // ---- Logo ----
  { template: "logo/on-navy.html", w: 2048, h: 1024, fmt: "jpg", quality: 92, out: "logo/ar1-3d-on-navy-2048.jpg" },
  ...["h", "s"].flatMap((l) => ["dark", "light", "navy"].map((bg) => ({
    template: "logo/lockup.html", query: `v-layout=${l}&v-bg=${bg}`, w: l === "h" ? 3000 : 2000, h: l === "h" ? 1000 : 2000,
    transparent: bg !== "navy", ...(bg === "navy" ? { fmt: "jpg", quality: 92 } : {}),
    out: `logo/lockup/ar1-lockup-${l === "h" ? "horizontal" : "stacked"}-${bg === "navy" ? "on-navy.jpg" : `for-${bg}-bg.png`}`,
  }))),
  { template: "logo/badge.html", query: "v-kind=badge", w: 1024, h: 1024, transparent: true, out: "logo/app-icon/ar1-badge-1024.png" },
  { template: "logo/badge.html", query: "v-kind=badge", w: 512, h: 512, transparent: true, out: "logo/app-icon/ar1-badge-512.png" },
  { template: "logo/badge.html", query: "v-kind=ios", w: 1024, h: 1024, out: "logo/app-icon/ar1-ios-1024.png" },
  { template: "logo/badge.html", query: "v-kind=android-fg", w: 432, h: 432, transparent: true, out: "logo/app-icon/ar1-android-foreground-432.png" },
  { template: "logo/badge.html", query: "v-kind=android-bg", w: 432, h: 432, out: "logo/app-icon/ar1-android-background-432.png" },
  // ---- Social: feed squares 1080×1080 ----
  ...["soon", "now"].map((c) => ({ template: "social/post-hero.html", query: `cta=${c}`, w: 1080, h: 1080, fmt: "jpg", quality: 90, out: `social/feed-1080x1080/01-hero-${c === "soon" ? "launching-soon" : "play-free-now"}.jpg` })),
  { template: "social/post-duel.html", w: 1080, h: 1080, fmt: "jpg", quality: 90, out: "social/feed-1080x1080/02-duel-lose-take-the-slap.jpg" },
  { template: "social/post-story.html", w: 1080, h: 1080, fmt: "jpg", quality: 90, out: "social/feed-1080x1080/03-story-face-the-gods.jpg" },
  { template: "social/post-hands.html", w: 1080, h: 1080, fmt: "jpg", quality: 90, out: "social/feed-1080x1080/04-hands-collect-heritage-hands.jpg" },
  // ---- Social: portrait feed 1080×1350 ----
  { template: "social/portrait-how.html", w: 1080, h: 1350, fmt: "jpg", quality: 90, out: "social/feed-1080x1350/01-how-to-play.jpg" },
  { template: "social/portrait-daily.html", w: 1080, h: 1350, fmt: "jpg", quality: 90, out: "social/feed-1080x1350/02-daily-chest-mai-gadi-sule.jpg" },
  // ---- Social: stories / status / TikTok covers 1080×1920 ----
  ...["soon", "now"].map((c) => ({ template: "social/story-launch.html", query: `cta=${c}`, w: 1080, h: 1920, fmt: "jpg", quality: 90, out: `social/story-1080x1920/01-launch-${c === "soon" ? "launching-soon" : "play-free-now"}.jpg` })),
  { template: "social/story-duel.html", w: 1080, h: 1920, fmt: "jpg", quality: 90, out: "social/story-1080x1920/02-duel-lose-take-the-slap.jpg" },
  { template: "social/story-gods.html", w: 1080, h: 1920, fmt: "jpg", quality: 90, out: "social/story-1080x1920/03-gods-face-the-gods.jpg" },
  // ---- Social: profile banners and the link preview ----
  { template: "social/banner.html", query: "v-kind=x", w: 1500, h: 500, fmt: "jpg", quality: 90, out: "social/banners/x-twitter-header-1500x500.jpg" },
  { template: "social/banner.html", query: "v-kind=fb", w: 1640, h: 624, fmt: "jpg", quality: 90, out: "social/banners/facebook-cover-1640x624.jpg" },
  { template: "social/banner.html", query: "v-kind=yt", w: 2560, h: 1440, out: "social/banners/youtube-banner-2560x1440.jpg", fmt: "jpg", quality: 90 },
  { template: "social/banner.html", query: "v-kind=li", w: 1584, h: 396, fmt: "jpg", quality: 90, out: "social/banners/linkedin-banner-1584x396.jpg" },
  ...["soon", "now"].map((c) => ({ template: "social/banner.html", query: `v-kind=og&cta=${c}`, w: 1200, h: 630, fmt: "jpg", quality: 90, out: `social/og-image-1200x630-${c === "soon" ? "launching-soon" : "play-free-now"}.jpg` })),
  { template: "social/whatsapp.html", w: 1080, h: 1080, fmt: "jpg", quality: 90, out: "social/whatsapp-1080x1080-launching-soon-qr.jpg" },
  // ---- Flyers: A4 and A5 print (PDF with 3 mm bleed + trimmed 300 dpi PNG) and a 1080×1350 digital flyer ----
  ...["a4", "a5"].flatMap((k) => ["soon", "now"].map((c) => {
    const name = `flyers/after-round-1-flyer-${k}-${c === "soon" ? "launching-soon" : "play-free-now"}`;
    return { template: "flyers/flyer.html", query: `v-kind=${k}&cta=${c}`, mm: k === "a4" ? [216, 303] : [154, 216], dpi: 300, bleed: 3, trim: 3,
      out: `${name}-300dpi.png`, quantize: true, pdf: `${name}.pdf`, maxImagePx: 600, title: `After Round 1 flyer (${k.toUpperCase()})` };
  })),
  ...["soon", "now"].map((c) => ({ template: "flyers/flyer.html", query: `v-kind=digital&cta=${c}`, w: 1080, h: 1350, fmt: "jpg", quality: 90,
    out: `flyers/after-round-1-flyer-digital-1080x1350-${c === "soon" ? "launching-soon" : "play-free-now"}.jpg` })),
  // ---- Google Play store listing (→ marketing/play-store): icon, feature graphic, 8 panoramic phone screenshots ----
  { template: "logo/badge.html", query: "v-kind=play", w: 512, h: 512, transparent: true, out: "../play-store/icon/after-round-1-play-icon-512.png" },
  { template: "logo/badge.html", query: "v-kind=clean", w: 512, h: 512, transparent: true, out: "../play-store/icon/after-round-1-icon-clean-512.png" },
  { template: "logo/badge.html", query: "v-kind=clean", w: 1024, h: 1024, transparent: true, out: "../play-store/icon/after-round-1-icon-clean-1024.png" },
  { template: "logo/badge.html", query: "v-kind=mark", w: 512, h: 512, transparent: true, out: "../play-store/icon/after-round-1-mark-transparent-512.png" },
  { template: "playstore/feature.html", w: 1024, h: 500, out: "../play-store/feature-graphic/after-round-1-feature-graphic-1024x500.png" },
  { template: "playstore/feature-clean.html", w: 1024, h: 500, out: "../play-store/feature-graphic/after-round-1-feature-graphic-clean-1024x500.png" },
  ...["home", "call-your-number", "count-what-they-cant-play", "take-the-slap", "face-the-gods", "heritage-hands", "seven-day-streak", "leaderboard"]
    .map((name, i) => ({ template: "playstore/panorama.html", query: `v-panel=${i}`, w: 1080, h: 1920, fmt: "jpg", quality: 95,
      out: `../play-store/screenshots/phone/0${i + 1}-${name}.jpg` })),
  ...["home", "call-your-number", "count-what-they-cant-play", "take-the-slap", "face-the-gods", "heritage-hands", "seven-day-streak", "leaderboard"]
    .map((name, i) => ({ template: "playstore/panorama.html", query: `v-panel=${i}&v-layout=overlap`, w: 1080, h: 1920, fmt: "jpg", quality: 95,
      out: `../play-store/screenshots/phone-overlap/0${i + 1}-${name}.jpg` })),
  // Preview of the four flat vectors for the contact sheet (not a deliverable)
  { template: "logo/vectors.html", w: 2000, h: 560, out: ".build/vectors-preview.png" },
  // One-page brand sheet: PNG (3200×2262) and an A3 landscape PDF.
  { template: "brand-sheet.html", cssW: 1600, cssH: 1131, scale: 4, w: 3200, h: 2262, out: "logo/brand-sheet.png", quantize: true,
    pdf: "logo/brand-sheet.pdf", pdfMm: [420, 297], pdfScale: 0.9921, maxImagePx: 600, title: "After Round 1 brand sheet" },
];
