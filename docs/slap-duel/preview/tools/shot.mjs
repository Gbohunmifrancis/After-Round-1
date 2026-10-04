// Deterministic screenshots of a preview page.
//
//   node tools/shot.mjs --page /src/index.html --plan plans/flow.json --out shots/flow
//   node tools/shot.mjs --page /lab/hand.html --at 0 --out shots/hand          (single shot)
//
// The page must call window.__previewReady = true when it is ready. If the URL hash contains "capture",
// pages using src/clock.js freeze real time and expose window.__advance(ms), so screenshots are exact.
// Plan file: JSON array of steps, each one of
//   {"at": 1200, "shot": "name"}             advance virtual time to 1200 ms, then screenshot
//   {"at": 0, "eval": "window.foo()"}        evaluate JS (awaited)
//   {"at": 0, "click": "#slap"}              click a selector
//   {"at": 0, "size": [390, 844]}            resize the viewport
//   {"after": 400, "shot": "x"}              advance 400 ms from the current virtual time
//   {"until": "resolve", "plus": 220, "shot": "impact"}
//                                            advance until window.__director.phase === "resolve" (max 15 s), then 220 ms more
// Steps run in order; "at" is absolute virtual time since load (never goes backwards).
// Options: --w 390 --h 844 --dpr 2 --hash capture --full (full-page shots) --keep (keep server running)
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { startServer } from "./serve.mjs";

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, arr) => {
    if (a.startsWith("--")) acc.push([a.slice(2), arr[i + 1] && !arr[i + 1].startsWith("--") ? arr[i + 1] : true]);
    return acc;
  }, []),
);
const PORT = Number(args.port || 4400 + Math.floor(Math.random() * 400));
const W = Number(args.w || 390), H = Number(args.h || 844), DPR = Number(args.dpr || 2);
const hash = args.hash === undefined ? "capture" : args.hash;
const out = args.out || "shots/shot";
fs.mkdirSync(path.dirname(out), { recursive: true });

let plan;
if (args.plan) plan = JSON.parse(fs.readFileSync(args.plan, "utf8"));
else plan = String(args.at ?? "0").split(",").map((t, i) => ({ at: Number(t), shot: args.at && String(args.at).includes(",") ? `t${t}` : "" }));

const srv = await startServer(PORT);
const browser = await chromium.launch({
  executablePath: "/opt/pw-browsers/chromium-1194/chrome-linux/chrome",
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--autoplay-policy=no-user-gesture-required"],
});
const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: DPR, isMobile: W < 700, hasTouch: W < 700 });
const page = await ctx.newPage();
const logs = [];
page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
const url = `http://127.0.0.1:${PORT}${args.page || "/src/index.html"}${hash ? "#" + hash : ""}`;
await page.goto(url, { waitUntil: "load" });
await page.waitForFunction(() => window.__previewReady === true, null, { timeout: 60000 }).catch(() => logs.push("[shot] window.__previewReady never became true"));
await page.evaluate(() => document.fonts && document.fonts.ready);

const saved = [];
const hasAdvance = await page.evaluate(() => typeof window.__advance === "function");
const nowT = async () => (hasAdvance ? await page.evaluate(() => window.__now()) : 0);
const advance = async (ms) => {
  if (ms <= 0) return;
  if (hasAdvance) await page.evaluate((m) => window.__advance(m), ms);
  else await page.waitForTimeout(ms);
};
for (const step of plan) {
  if (step.size) await page.setViewportSize({ width: step.size[0], height: step.size[1] });
  if (typeof step.at === "number") await advance(step.at - (await nowT()));
  if (typeof step.after === "number") await advance(step.after);
  if (step.until) {
    const ok = await page.evaluate((phase) => {
      for (let i = 0; i < 900; i++) {
        if (window.__director?.phase === phase) return true;
        window.__advance(1000 / 60);
      }
      return false;
    }, step.until);
    if (!ok) logs.push(`[shot] phase ${step.until} never reached`);
    if (step.plus) await advance(step.plus);
  }
  if (step.eval) await page.evaluate(step.eval);
  if (step.click) await page.click(step.click, { timeout: 5000 }).catch((e) => logs.push(`[shot] click ${step.click} failed: ${e.message.split("\n")[0]}`));
  if (step.shot !== undefined) {
    const name = step.shot ? `${out}-${step.shot}.png` : `${out}.png`;
    await page.screenshot({ path: name, fullPage: !!args.full });
    saved.push(name);
  }
}
console.log(JSON.stringify({ url, saved, logs, virtualMs: Math.round(await nowT()) }, null, 2));
await browser.close();
srv.close();
