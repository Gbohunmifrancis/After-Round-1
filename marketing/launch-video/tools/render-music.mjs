// Renders the soundtrack WAV from the edit's cue sheet (timeline.mjs) in headless Chromium (OfflineAudioContext).
//   node tools/render-music.mjs [--out .work/soundtrack.wav]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { serve } from "./serve.mjs";
import { soundtrack } from "./timeline.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");
const args = process.argv.slice(2);
const out = args[args.indexOf("--out") + 1] && args.includes("--out") ? args[args.indexOf("--out") + 1] : path.join(here, "..", ".work", "soundtrack.wav");

export async function renderMusic(outFile = out) {
  const s = await serve({ "/frontend/": path.join(root, "frontend") + "/", "/tools/": here + "/" });
  const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium-1194/chrome-linux/chrome", args: ["--autoplay-policy=no-user-gesture-required"] });
  const page = await browser.newPage();
  const logs = [];
  page.on("console", (m) => logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.setContent(`<!doctype html><script type="module" src="http://127.0.0.1:${s.port}/tools/music.js"></script>`);
  await page.waitForFunction(() => window.__musicReady === true, null, { timeout: 30000 }).catch(() => {
    throw new Error("music.js did not load: " + logs.join("\n"));
  });
  const b64 = await page.evaluate((spec) => window.renderSoundtrack(spec), soundtrack());
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, Buffer.from(b64, "base64"));
  await browser.close();
  s.close();
  if (logs.some((l) => /error|warn/i.test(l))) console.log(logs.join("\n"));
  console.log(`soundtrack: ${outFile}`);
  return outFile;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await renderMusic();
