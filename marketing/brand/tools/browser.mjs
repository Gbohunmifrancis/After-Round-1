// Headless Chromium for the brand kit, with no web server: every request to http://kit.local/ is answered from disk.
//   http://kit.local/<path>        → marketing/brand/<path>   (tools, templates, .build, node_modules)
//   http://kit.local/repo/<path>   → <repo root>/<path>       (the game's fonts, art and screens)
// WebGL runs on SwiftShader (software), which is slow but deterministic and needs no GPU.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const here = path.dirname(fileURLToPath(import.meta.url));
export const KIT = path.resolve(here, "..");
export const REPO = path.resolve(KIT, "../..");
export const ORIGIN = "http://kit.local";

const CANDIDATES = [
  process.env.AR1_CHROME,
  "/opt/pw-browsers/chromium-1243/chrome-linux64/chrome",
  "/opt/pw-browsers/chromium-1194/chrome-linux/chrome",
].filter(Boolean);
const CHROME = CANDIDATES.find((p) => fs.existsSync(p));

const TYPES = {
  ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".css": "text/css",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml",
  ".woff2": "font/woff2", ".ttf": "font/ttf",
};

let browser = null;
export async function launch() {
  browser ??= await chromium.launch({
    executablePath: CHROME, // undefined → Playwright's own download
    args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--hide-scrollbars", "--font-render-hinting=none"],
  });
  return browser;
}

export async function closeBrowser() {
  await browser?.close();
  browser = null;
}

function resolve(urlPath) {
  const p = decodeURIComponent(urlPath.split("?")[0]);
  const file = p.startsWith("/repo/") ? path.join(REPO, p.slice(6)) : path.join(KIT, p);
  if (!file.startsWith(REPO)) throw new Error(`outside the repo: ${p}`);
  return file;
}

/** A page at the given CSS size and device scale factor, with kit.local served from disk. */
export async function newPage({ width, height, dpr = 1 }) {
  const b = await launch();
  const ctx = await b.newContext({ viewport: { width, height }, deviceScaleFactor: dpr });
  await ctx.route(`${ORIGIN}/**`, async (route) => {
    const url = new URL(route.request().url());
    const file = resolve(url.pathname);
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) return route.fulfill({ status: 404, body: `not found: ${url.pathname}` });
    return route.fulfill({ status: 200, body: fs.readFileSync(file), headers: { "content-type": TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream" } });
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(`[pageerror] ${e.message}`));
  page.on("console", (m) => m.type() === "error" && errors.push(`[console] ${m.text().slice(0, 300)}`));
  page.on("requestfailed", (r) => errors.push(`[requestfailed] ${r.url()}`));
  page.on("response", (r) => r.status() >= 400 && errors.push(`[${r.status()}] ${r.url()}`));
  page.errors = errors;
  return page;
}
