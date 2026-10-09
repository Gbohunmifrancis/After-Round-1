// Renders the coin pack art and tiles. From the repo root, after `npm install` in frontend/ (three) and marketing/brand/ (playwright):
//   node marketing/play-store/in-app-products/tools/render.mjs
// 1. coins3d.html?tier=1..6 → .work/art/t<n>.png (1024², transparent), trimmed by trim.py to .work/art/trim-<n>.png
// 2. iap-tile.html?tier=1..6 → play-icons-512/ and icons-1024/; trim.py also writes the shop art → shop-art/
// Set AR1_CHROME to a Chromium binary if Playwright's own download is not installed.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const KIT = path.resolve(HERE, "..");
const REPO = path.resolve(KIT, "../../..");
const { chromium } = createRequire(path.join(REPO, "marketing/brand/package.json"))("playwright");
const WORK = path.join(KIT, ".work/art");
fs.mkdirSync(WORK, { recursive: true });
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".webp": "image/webp", ".woff2": "font/woff2", ".png": "image/png" };
const NAMES = ["coins_500", "coins_1200", "coins_3000", "coins_6500", "coins_14000", "coins_30000"];

const browser = await chromium.launch({
  executablePath: process.env.AR1_CHROME,
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--font-render-hinting=none"],
});
async function shot(url, size, dpr, transparent, file) {
  const ctx = await browser.newContext({ viewport: { width: size, height: size }, deviceScaleFactor: dpr });
  await ctx.route("http://iap.local/**", (route) => {
    const p = decodeURIComponent(new URL(route.request().url()).pathname);
    const f = p.startsWith("/repo/") ? path.join(REPO, p.slice(6)) : p.startsWith("/out/") ? path.join(KIT, ".work", p.slice(5)) : path.join(HERE, p);
    if (!fs.existsSync(f)) return route.fulfill({ status: 404, body: "not found" });
    return route.fulfill({ status: 200, body: fs.readFileSync(f), headers: { "content-type": TYPES[path.extname(f)] ?? "application/octet-stream" } });
  });
  const page = await ctx.newPage();
  await page.goto("http://iap.local/" + url);
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 180000 });
  await page.screenshot({ path: file, omitBackground: transparent });
  await ctx.close();
  console.log("rendered", path.relative(REPO, file));
}

for (let t = 1; t <= 6; t++) await shot(`coins3d.html?tier=${t}`, 512, 2, true, path.join(WORK, `t${t}.png`));
execFileSync("python3", [path.join(HERE, "trim.py"), WORK, path.join(KIT, "shop-art"), ...NAMES], { stdio: "inherit" });
for (const [i, n] of NAMES.entries()) {
  await shot(`iap-tile.html?tier=${i + 1}`, 512, 1, false, path.join(KIT, "play-icons-512", `${n}.png`));
  await shot(`iap-tile.html?tier=${i + 1}`, 512, 2, false, path.join(KIT, "icons-1024", `${n}.png`));
}
await browser.close();
