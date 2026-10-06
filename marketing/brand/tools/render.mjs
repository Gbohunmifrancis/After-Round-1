// Renders the HTML templates (templates/**) to the kit's PNG/JPEG/PDF files.
//   node tools/render.mjs              # everything in tools/jobs.mjs
//   node tools/render.mjs social/story # only jobs whose output path contains one of the filters
// Each raster is captured at 2× (print: 2× of 300 dpi) and downsampled with Lanczos by tools/finish.py.
// Text that leaves the canvas or a declared safe zone is reported (and fails the run with --strict).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { closeBrowser, KIT, newPage, ORIGIN } from "./browser.mjs";
import { JOBS } from "./jobs.mjs";

const args = process.argv.slice(2);
const strict = args.includes("--strict");
const filters = args.filter((a) => !a.startsWith("--"));
const jobs = JOBS.filter((j) => !filters.length || filters.some((f) => j.out.includes(f) || (j.pdf ?? "").includes(f)));
const RAW = path.join(KIT, ".build/raw");
fs.mkdirSync(RAW, { recursive: true });

const MM = 96 / 25.4;
const finish = [];
let problems = 0;
for (const j of jobs) {
  const t0 = Date.now();
  // Size: CSS px (w, h) or millimetres for print (mm: [w, h] incl. bleed).
  const cssW = j.mm ? j.mm[0] * MM : j.cssW ?? j.w, cssH = j.mm ? j.mm[1] * MM : j.cssH ?? j.h;
  const dpr = j.mm ? (2 * j.dpi) / 96 : j.scale ?? 2;
  const page = await newPage({ width: Math.ceil(cssW), height: Math.ceil(cssH), dpr });
  const url = `${ORIGIN}/templates/${j.template}${j.query ? "?" + j.query : ""}`;
  await page.goto(url);
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 120000 });
  const issues = await page.evaluate(() => window.__issues);
  const errs = page.errors;
  if (issues.length || errs.length) {
    problems += issues.length + errs.length;
    console.warn(`!! ${j.out}\n   ${[...issues, ...errs].join("\n   ")}`);
  }
  if (j.out && !j.out.endsWith(".pdf")) {
    const raw = path.join(RAW, j.out.replaceAll("/", "__") + ".png");
    await page.screenshot({ path: raw, clip: { x: 0, y: 0, width: cssW, height: cssH }, omitBackground: !!j.transparent, animations: "disabled", timeout: 0 });
    finish.push({ raw, out: path.join(KIT, j.out), w: j.outW ?? j.w, h: j.outH ?? j.h, fmt: j.fmt ?? "png", quality: j.quality ?? 92, dpi: j.dpi ?? 72,
      alpha: !!j.transparent, trim: j.trim ?? null, mm: j.mm ?? null, quantize: !!j.quantize });
  }
  if (j.pdf) {
    const pdf = path.join(KIT, j.pdf);
    fs.mkdirSync(path.dirname(pdf), { recursive: true });
    const size = j.pdfMm ?? j.mm;
    await page.pdf({ path: pdf, width: `${size[0]}mm`, height: `${size[1]}mm`, printBackground: true, pageRanges: "1", preferCSSPageSize: false,
      scale: j.pdfScale ?? 1, margin: { top: 0, right: 0, bottom: 0, left: 0 } });
    finish.push({ pdf, bleedMm: j.bleed ?? 0, mm: size, title: j.title ?? "After Round 1", maxImagePx: j.maxImagePx ?? 900 });
  }
  await page.context().close();
  // finish now: later templates may embed this output (the brand sheet shows the badge and lockups)
  const list = path.join(KIT, ".build/finish.json");
  fs.writeFileSync(list, JSON.stringify(finish.splice(0), null, 1));
  execFileSync("python3", [path.join(KIT, "tools/finish.py"), list], { stdio: "inherit" });
  console.log(`rendered ${j.out ?? j.pdf} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
}
await closeBrowser();
if (problems) console.warn(`${problems} layout warning(s): see above`);
if (strict && problems) process.exit(1);
