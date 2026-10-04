// Records the preview as an MP4: deterministic frames (capture mode, window.__advance) piped to ffmpeg,
// plus the soundtrack rendered offline by sound.renderOffline() and muxed in.
//
//   node tools/capture.mjs                       # dist/slap-duel-preview.mp4 + dist/slap-duel-poster.jpg
//   node tools/capture.mjs --w 390 --h 844 --dpr 2 --fps 30 --out dist/x.mp4 --page /dist/standalone.html
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { chromium } from "playwright";
import { startServer } from "./serve.mjs";

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, arr) => {
    if (a.startsWith("--")) acc.push([a.slice(2), arr[i + 1] && !arr[i + 1].startsWith("--") ? arr[i + 1] : true]);
    return acc;
  }, []),
);
const W = Number(args.w || 390), H = Number(args.h || 844), DPR = Number(args.dpr || 2), FPS = Number(args.fps || 30);
const OUT = args.out || "dist/slap-duel-preview.mp4";
const PAGE = args.page || "/src/index.html";
const FFMPEG = "/usr/bin/ffmpeg";
fs.mkdirSync(path.dirname(OUT), { recursive: true });
const tmpVideo = OUT.replace(/\.mp4$/, ".video.mp4");
const tmpWav = OUT.replace(/\.mp4$/, ".wav");
const poster = OUT.replace(/preview\.mp4$/, "poster.jpg").replace(/\.mp4$/, ".poster.jpg");

// The script: [holdMs before, action]. Times are virtual ms.
const SCRIPT = [
  { hold: 2600, note: "setup: the guard pose idles" },
  { eval: "window.__bus.emit('ui:config', { camera: 'table' })" },
  { eval: "window.__director.runDemo({ holdMs: 2400 })", note: "four scripted duels: Perfect hit, dodge, glancing, great hit" },
  { untilEvent: "duel:demoDone", max: 60000 },
  { hold: 1800, note: "back to setup" },
];

const port = 4800 + Math.floor(Math.random() * 300);
const srv = await startServer(port);
const browser = await chromium.launch({
  executablePath: "/opt/pw-browsers/chromium-1194/chrome-linux/chrome",
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--autoplay-policy=no-user-gesture-required"],
});
const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: DPR, isMobile: W < 700, hasTouch: W < 700 });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(`http://127.0.0.1:${port}${PAGE}#capture`, { waitUntil: "load" });
await page.waitForFunction(() => window.__previewReady === true, null, { timeout: 60000 });
await page.evaluate(() => document.fonts && document.fonts.ready);
await page.evaluate(() => {
  window.__events = [];
  window.__bus.on("*", ({ type }) => window.__events.push(type));
  window.__bus.on("duel:beat", (b) => {
    if (b.name === "impact" && b.kind === "hit" && window.__posterAt == null) window.__posterAt = window.__now() + 60;
  });
});

const ff = spawn(FFMPEG, ["-y", "-loglevel", "error", "-f", "image2pipe", "-c:v", "mjpeg", "-framerate", String(FPS), "-i", "-",
  "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "medium", "-crf", "18", "-movflags", "+faststart", tmpVideo], { stdio: ["pipe", "inherit", "inherit"] });
const frameMs = 1000 / FPS;
let frames = 0;
let posterSaved = false;
async function frame() {
  await page.evaluate((ms) => window.__advance(ms), frameMs);
  const buf = await page.screenshot({ type: "jpeg", quality: 92 });
  if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once("drain", r));
  frames++;
  if (!posterSaved) {
    const p = await page.evaluate(() => (window.__posterAt != null && window.__now() >= window.__posterAt ? 1 : 0));
    if (p) {
      fs.writeFileSync(poster, buf);
      posterSaved = true;
    }
  }
  if (frames % 60 === 0) process.stdout.write(`  ${frames} frames (${(frames / FPS).toFixed(1)} s)\n`);
}
for (const step of SCRIPT) {
  if (step.note) console.log("▶", step.note);
  if (step.eval) await page.evaluate(step.eval);
  if (step.hold) for (let t = 0; t < step.hold; t += frameMs) await frame();
  if (step.untilEvent) {
    const start = frames;
    while ((frames - start) * frameMs < step.max) {
      await frame();
      if (await page.evaluate((e) => window.__events.includes(e), step.untilEvent)) break;
    }
  }
}
ff.stdin.end();
await new Promise((r) => ff.on("close", r));
const durationMs = Math.round(frames * frameMs);
console.log(`video: ${frames} frames, ${(durationMs / 1000).toFixed(1)} s`);

// Soundtrack: rebuild everything that played, offline, for exactly the video's duration.
const wavB64 = await page.evaluate(async ({ ms, from }) => {
  const s = window.__sound;
  if (!s?.renderOffline) return null;
  const buf = await s.renderOffline(ms, { from }); // video frame k shows virtual time (k+1) × frame
  if (!buf) return null;
  const bytes = new Uint8Array(s.toWav(buf));
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}, { ms: durationMs, from: frameMs });
if (wavB64) {
  fs.writeFileSync(tmpWav, Buffer.from(wavB64, "base64"));
  await new Promise((resolve, reject) => {
    const p = spawn(FFMPEG, ["-y", "-loglevel", "error", "-i", tmpVideo, "-i", tmpWav, "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-shortest", OUT], { stdio: "inherit" });
    p.on("close", (c) => (c === 0 ? resolve() : reject(new Error("mux failed"))));
  });
  fs.rmSync(tmpVideo);
  fs.rmSync(tmpWav);
} else {
  console.warn("no soundtrack (sound.renderOffline returned nothing); writing a silent video");
  fs.renameSync(tmpVideo, OUT);
}
console.log(JSON.stringify({ out: OUT, poster: posterSaved ? poster : null, durationMs, errors: errors.slice(0, 10) }, null, 2));
await browser.close();
srv.close();
