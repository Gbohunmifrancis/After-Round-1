// Renders the 3D AR1 monogram (tools/logo3d.html) into tiles of a large frame; tools/logo.py stitches and finishes them.
//   node tools/render-logo.mjs --w 8192 --h 4608 --out .build/ar1-master [--opts '{"tilt":14}'] [--tile 2048]
import fs from "node:fs";
import path from "node:path";
import { closeBrowser, newPage, ORIGIN } from "./browser.mjs";

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith("--") ? [...acc, [a.slice(2), all[i + 1]]] : acc), []));
const W = Number(args.w ?? 2048), H = Number(args.h ?? 1152), T = Number(args.tile ?? 2048);
const out = path.resolve(args.out ?? ".build/ar1");
const opts = JSON.parse(args.opts ?? "{}");

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const page = await newPage({ width: 64, height: 64 });
await page.goto(`${ORIGIN}/tools/logo3d.html`);
await page.waitForFunction(() => window.ready === true, null, { timeout: 60000 });
const size = await page.evaluate((o) => window.setup(o), opts);
const tiles = [];
const t0 = Date.now();
for (let y = 0; y < H; y += T) {
  for (let x = 0; x < W; x += T) {
    const w = Math.min(T, W - x), h = Math.min(T, H - y);
    const url = await page.evaluate(([W, H, x, y, w, h]) => window.tile(W, H, x, y, w, h), [W, H, x, y, w, h]);
    const file = path.join(out, `tile_${y}_${x}.png`);
    fs.writeFileSync(file, Buffer.from(url.split(",")[1], "base64"));
    tiles.push({ x, y, w, h, file: path.basename(file) });
  }
}
fs.writeFileSync(path.join(out, "tiles.json"), JSON.stringify({ W, H, size, opts, tiles }, null, 1));
if (page.errors.length) console.error(page.errors.join("\n"));
console.log(`rendered ${tiles.length} tiles ${W}x${H} in ${((Date.now() - t0) / 1000).toFixed(1)} s → ${out}`);
await closeBrowser();
