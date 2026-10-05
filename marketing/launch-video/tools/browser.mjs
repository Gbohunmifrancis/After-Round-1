// A phone-sized Chromium on virtual time (see timeshim.js), with helpers to drive the real app and record frames.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const here = path.dirname(fileURLToPath(import.meta.url));
export const WEB = process.env.AR1_WEB ?? "http://127.0.0.1:3098";
export const API = process.env.AR1_API ?? "http://127.0.0.1:5098";
export const FPS = 30;
export const FRAME = 1000 / FPS;

const CHROME = ["/opt/pw-browsers/chromium-1194/chrome-linux/chrome", "/opt/pw-browsers/chromium/chrome-linux/chrome"].find((p) => fs.existsSync(p));

let browser = null;
export async function launch() {
  browser ??= await chromium.launch({
    executablePath: CHROME,
    args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--autoplay-policy=no-user-gesture-required", "--hide-scrollbars", "--disable-background-timer-throttling", "--disable-renderer-backgrounding"],
  });
  return browser;
}
export async function closeBrowser() {
  await browser?.close();
  browser = null;
}

/**
 * A new phone (390×844 CSS px, DPR 3) signed in as `auth` (an AuthResult from the API), with the cookie choice made, sound off
 * (the trailer has its own soundtrack) and the splash marked as already seen unless `splash` is true.
 */
export async function phone(auth, { splash = false, dpr = 3, w = 390, h = 844 } = {}) {
  const b = await launch();
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, isMobile: true, hasTouch: true, locale: "en-NG", timezoneId: "Africa/Lagos" });
  await ctx.addInitScript({ path: path.join(here, "timeshim.js") });
  const session = auth
    ? {
        state: {
          token: auth.accessToken,
          accessTokenExpiresAt: auth.accessTokenExpiresAt,
          refreshToken: auth.refreshToken,
          player: auth.player,
          balance: auth.balance,
          account: auth.account ?? null,
        },
        version: 2,
      }
    : null;
  await ctx.addInitScript(
    ({ session, splash }) => {
      try {
        if (!sessionStorage.getItem("__ar1_seeded")) {
          sessionStorage.setItem("__ar1_seeded", "1");
          localStorage.setItem("ar1-consent", JSON.stringify({ v: 1, analytics: false, decidedAt: "2026-10-01T09:00:00.000Z" }));
          localStorage.setItem("ar1-prefs", JSON.stringify({ state: { reducedMotion: false, muted: true, music: false, volume: 0 }, version: 0 }));
          if (session) localStorage.setItem("ar1-session", JSON.stringify(session));
          if (!splash) sessionStorage.setItem("ar1-splash", "1");
        }
      } catch {}
    },
    { session, splash },
  );
  const page = await ctx.newPage();
  const logs = [];
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text().slice(0, 300)}`));
  const cdp = await ctx.newCDPSession(page);
  return new Phone(ctx, page, cdp, logs);
}

export class Phone {
  constructor(ctx, page, cdp, logs) {
    this.ctx = ctx;
    this.page = page;
    this.cdp = cdp;
    this.logs = logs;
    this.rec = null;
  }
  get vt() {
    return this.page.evaluate(() => window.__vt.now());
  }
  async goto(route) {
    await this.page.goto(WEB + route, { waitUntil: "commit" });
    await this.page.waitForFunction(() => !!window.__vt, null, { timeout: 30000 });
  }
  /** Advance virtual time by ms; records a frame per 1/30 s while a recording is open. */
  async advance(ms) {
    if (this.rec) {
      const n = Math.round(ms / FRAME);
      for (let i = 0; i < n; i++) {
        await this.page.evaluate((f) => window.__vt.advance(f), FRAME);
        await this.shot();
      }
      return;
    }
    await this.page.evaluate((m) => window.__vt.advance(m), ms);
  }
  /** Let time pass without recording: virtual steps of `step` ms with a little real time for the network. */
  async idle(ms, step = 100, realPause = 15) {
    for (let t = 0; t < ms; t += step) {
      await this.page.evaluate((m) => window.__vt.advance(m), Math.min(step, ms - t));
      if (realPause) await new Promise((r) => setTimeout(r, realPause));
    }
  }
  /** Idle until fn() (evaluated in the page) is truthy. Returns its value. */
  async until(fn, { max = 30000, step = 100, arg, label = "" } = {}) {
    const start = await this.vt;
    for (;;) {
      const r = await this.page.evaluate(fn, arg);
      if (r) return r;
      if ((await this.vt) - start > max) throw new Error(`timed out (${max} virtual ms) waiting for ${label || fn.toString().slice(0, 120)}`);
      if (this.rec) await this.advance(FRAME);
      else await this.idle(step, step, 25);
    }
  }
  async startRecording(dir) {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    this.rec = { dir, n: 0, t0: Date.now() };
  }
  async stopRecording() {
    const r = this.rec;
    this.rec = null;
    if (r) console.log(`  ${path.basename(r.dir)}: ${r.n} frames (${(r.n / FPS).toFixed(2)} s) in ${((Date.now() - r.t0) / 1000).toFixed(0)} s real`);
    return r?.n ?? 0;
  }
  async shot() {
    // Playwright's screenshot keeps the device scale (a raw CDP capture with a clip resets the emulated DPR to 1).
    const buf = await this.page.screenshot({ type: "jpeg", quality: 93, animations: "allow", caret: "initial", scale: "device" });
    const name = path.join(this.rec.dir, String(this.rec.n++).padStart(5, "0") + ".jpg");
    fs.writeFileSync(name, buf);
  }
  async still(file) {
    const { data } = await this.cdp.send("Page.captureScreenshot", { format: "png" });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.from(data, "base64"));
  }
  async close() {
    await this.ctx.close();
  }
}
