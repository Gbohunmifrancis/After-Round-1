// Composites the trailer from the recorded footage (record.mjs), the edit (timeline.mjs) and the soundtrack (music.js), in headless
// Chromium (compose.html), and encodes the deliverables with ffmpeg.
//
//   node tools/compose.mjs                      # both MP4s + poster, thumbnail, contact sheet
//   node tools/compose.mjs --only vertical      # one format
//   node tools/compose.mjs --frames 0,90,300    # stills of chosen frames into .work/stills (quick look)
//   node tools/compose.mjs --no-music           # reuse .work/soundtrack.wav
import fs from "node:fs";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { serve } from "./serve.mjs";
import { timeline } from "./timeline.mjs";
import { renderMusic } from "./render-music.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");
const OUT = path.resolve(here, "..");
// Bitrate caps keep both MP4s together under ~30 MB (vertical ≈ 15 MB, landscape ≈ 13 MB).
const WORK = path.join(OUT, ".work");
const FOOT = path.join(WORK, "footage");
const args = process.argv.slice(2);
const opt = (k, d) => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1] : d);
const FPS = 30;
const SECONDS = 30;
const FORMATS = { vertical: { w: 1080, h: 1920, file: "after-round-1-launch-30s-vertical.mp4" }, landscape: { w: 1920, h: 1080, file: "after-round-1-launch-30s-landscape.mp4" } };

function run(cmd, a, input) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, a, { stdio: [input ? "pipe" : "ignore", "inherit", "inherit"] });
    p.on("close", (c) => (c === 0 ? resolve() : reject(new Error(`${cmd} exited ${c}`))));
    if (input) input(p.stdin);
  });
}

function footageMeta() {
  const meta = {};
  for (const f of fs.readdirSync(FOOT).filter((x) => x.endsWith(".json"))) meta[f.replace(/\.json$/, "")] = JSON.parse(fs.readFileSync(path.join(FOOT, f), "utf8"));
  return meta;
}

/** Two-pass EBU R128 normalisation to -14 LUFS integrated (linear gain when the measured range allows it), true peak under -1 dBTP. */
async function normalizedAudio() {
  const wav = path.join(WORK, "soundtrack.wav");
  if (!args.includes("--no-music") || !fs.existsSync(wav)) await renderMusic(wav);
  const out = path.join(WORK, "soundtrack-14lufs.wav");
  const probe = spawn("ffmpeg", ["-hide_banner", "-i", wav, "-af", "loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json", "-f", "null", "-"]);
  let err = "";
  probe.stderr.on("data", (d) => (err += d));
  await new Promise((r) => probe.on("close", r));
  const m = JSON.parse(err.slice(err.lastIndexOf("{"), err.lastIndexOf("}") + 1));
  const filter = `loudnorm=I=-14:TP=-1.5:LRA=11:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true,aresample=48000`;
  await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", wav, "-af", filter, "-ar", "48000", "-ac", "2", "-t", String(SECONDS), out]);
  console.log(`audio: measured ${m.input_i} LUFS / ${m.input_tp} dBTP → -14 LUFS`);
  return out;
}

async function openCompositor(format, port) {
  const f = FORMATS[format];
  const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium-1194/chrome-linux/chrome", args: ["--hide-scrollbars"] });
  const page = await browser.newPage({ viewport: { width: f.w, height: f.h }, deviceScaleFactor: 1 });
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(m.text()));
  page.on("pageerror", (e) => logs.push(e.message));
  await page.goto(`http://127.0.0.1:${port}/tools/compose.html`);
  await page.waitForFunction(() => window.__ready === true);
  await page.evaluate(({ tl, format, meta }) => window.setup(tl, format, meta), { tl: timeline(), format, meta: footageMeta() });
  const cdp = await page.context().newCDPSession(page);
  return { browser, page, cdp, logs, f };
}

async function frameJpeg(c, t, quality = 95) {
  await c.page.evaluate((tt) => window.render(tt), t);
  const { data } = await c.cdp.send("Page.captureScreenshot", { format: "jpeg", quality, optimizeForSpeed: false });
  return Buffer.from(data, "base64");
}

async function renderFormat(format, port, audio) {
  const c = await openCompositor(format, port);
  const out = path.join(OUT, c.f.file);
  const n = SECONDS * FPS;
  const t0 = Date.now();
  await run(
    "ffmpeg",
    ["-hide_banner", "-loglevel", "error", "-y", "-f", "image2pipe", "-c:v", "mjpeg", "-framerate", String(FPS), "-i", "-", "-i", audio,
      "-map", "0:v", "-map", "1:a", "-c:v", "libx264", "-preset", "slow", "-profile:v", "high", "-pix_fmt", "yuv420p", "-crf", "19", "-maxrate", format === "vertical" ? "3.9M" : "3.3M", "-bufsize", format === "vertical" ? "7.8M" : "6.6M",
      "-r", String(FPS), "-g", "60", "-c:a", "aac", "-b:a", "192k", "-ac", "2", "-ar", "48000", "-t", String(SECONDS), "-movflags", "+faststart", out],
    async (stdin) => {
      for (let i = 0; i < n; i++) {
        const buf = await frameJpeg(c, i / FPS);
        if (!stdin.write(buf)) await new Promise((r) => stdin.once("drain", r));
        if (i % 90 === 0) process.stdout.write(`  ${format}: ${i}/${n} frames (${((Date.now() - t0) / 1000).toFixed(0)} s)\n`);
      }
      stdin.end();
    },
  );
  if (c.logs.length) console.log(c.logs.slice(0, 10).join("\n"));
  await c.browser.close();
  console.log(`${format}: ${out}`);
  return out;
}

async function stills(port) {
  const tl = timeline();
  const c = await openCompositor("vertical", port);
  fs.writeFileSync(path.join(OUT, "poster.jpg"), await frameJpeg(c, tl.poster, 92));
  // Contact sheet: one frame per second
  const dir = path.join(WORK, "sheet");
  fs.mkdirSync(dir, { recursive: true });
  for (let s = 0; s < SECONDS; s++) fs.writeFileSync(path.join(dir, `${String(s).padStart(2, "0")}.jpg`), await frameJpeg(c, s + 0.5, 90));
  await c.browser.close();
  const l = await openCompositor("landscape", port);
  const thumb = await frameJpeg(l, tl.thumbnail, 95);
  fs.writeFileSync(path.join(WORK, "thumb-1920.jpg"), thumb);
  await l.browser.close();
  await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", path.join(WORK, "thumb-1920.jpg"), "-vf", "scale=1280:720:flags=lanczos", "-q:v", "2", path.join(OUT, "thumbnail.jpg")]);
  await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-framerate", "1", "-i", path.join(dir, "%02d.jpg"), "-vf", "scale=270:480,drawtext=fontfile=/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf:text='%{eif\\:n+0.5\\:d}.5s':x=8:y=8:fontsize=22:fontcolor=white:box=1:boxcolor=0x0a0e22@0.7,tile=10x3:padding=6:margin=6:color=0x0a0e22", "-frames:v", "1", "-q:v", "3", path.join(OUT, "contact-sheet.jpg")]);
  console.log("stills: poster.jpg, thumbnail.jpg, contact-sheet.jpg");
}

const s = await serve({ "/frontend/": path.join(root, "frontend") + "/", "/tools/": here + "/", "/footage/": FOOT + "/" });
try {
  const quick = opt("frames", null);
  if (quick) {
    const fmt = opt("only", "vertical");
    const c = await openCompositor(fmt, s.port);
    const dir = path.join(WORK, "stills");
    fs.mkdirSync(dir, { recursive: true });
    for (const fr of quick.split(",").map(Number)) fs.writeFileSync(path.join(dir, `${fmt}-${String(fr).padStart(3, "0")}.jpg`), await frameJpeg(c, fr / FPS, 90));
    if (c.logs.length) console.log(c.logs.join("\n"));
    await c.browser.close();
  } else {
    const audio = await normalizedAudio();
    const only = opt("only", null);
    for (const fmt of only ? [only] : Object.keys(FORMATS)) await renderFormat(fmt, s.port, audio);
    if (!only) await stills(s.port);
  }
} finally {
  s.close();
}
