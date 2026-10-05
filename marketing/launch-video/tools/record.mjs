// Records the trailer's footage from the real app: phone-sized (390×844 CSS px, DPR 3), 30 fps on virtual time (timeshim.js).
// Every shot is the production web build talking to the real API with the seeded data (seed.mjs).
//
//   node tools/record.mjs splash story clans shop streak players leaderboard match
//
// Output: .work/footage/<shot>/00000.jpg … and .work/footage/<shot>.json ({ frames, fps, events: [{ f, name, x, y, … }] }).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as signalR from "@microsoft/signalr";
import * as A from "./api.mjs";
import { phone, closeBrowser, FRAME, FPS } from "./browser.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const WORK = path.join(here, "..", ".work");
const FOOT = path.join(WORK, "footage");
const CAST = JSON.parse(fs.readFileSync(path.join(WORK, "cast.json"), "utf8"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const ease = (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);

/** A recording session on one phone: frames + an event log for the editor (taps, beats). */
class Take {
  constructor(p, name) {
    this.p = p;
    this.name = name;
    this.dir = path.join(FOOT, name);
    this.events = [];
  }
  async start() {
    await this.p.startRecording(this.dir);
  }
  get f() {
    return this.p.rec?.n ?? 0;
  }
  mark(name, extra = {}) {
    this.events.push({ f: this.f, name, ...extra });
  }
  async frames(n) {
    for (let i = 0; i < n; i++) await this.p.advance(FRAME);
  }
  async seconds(s) {
    await this.frames(Math.round(s * FPS));
  }
  /** A real touch: down, hold a few frames (the pressed state shows), up. */
  async tap(x, y, { hold = 3, name = "tap" } = {}) {
    const cdp = this.p.cdp;
    this.mark(name, { x, y });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y, radiusX: 8, radiusY: 8, force: 1 }] });
    await this.frames(hold);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await this.frames(1);
  }
  async center(selector, { text, index = 0 } = {}) {
    const r = await this.p.page.evaluate(
      ({ selector, text, index }) => {
        let els = [...document.querySelectorAll(selector)];
        if (text) els = els.filter((e) => e.textContent.includes(text));
        const el = els[index];
        if (!el) return null;
        const b = el.getBoundingClientRect();
        return { x: b.left + b.width / 2, y: b.top + b.height / 2, top: b.top, bottom: b.bottom };
      },
      { selector, text, index },
    );
    if (!r) throw new Error(`${this.name}: no element ${selector} ${text ?? ""}`);
    return r;
  }
  async tapOn(selector, opts = {}) {
    const c = await this.center(selector, opts);
    await this.tap(c.x, c.y, opts);
    return c;
  }
  /** Smooth scroll of the page (or a scroller) to y over `s` seconds, recorded. */
  async scrollTo(y, s = 0.6, scroller = null) {
    const from = await this.p.page.evaluate((sel) => (sel ? document.querySelector(sel).scrollTop : window.scrollY), scroller);
    const n = Math.max(1, Math.round(s * FPS));
    this.mark("scroll", { from, to: y });
    for (let i = 1; i <= n; i++) {
      const yy = from + (y - from) * ease(i / n);
      await this.p.page.evaluate(({ yy, sel }) => (sel ? (document.querySelector(sel).scrollTop = yy) : window.scrollTo(0, yy)), { yy, sel: scroller });
      await this.p.advance(FRAME);
    }
  }
  /** Scroll (recorded) so the element is comfortably in view (the page, or the dialog it sits in). Returns its centre. */
  async ensureVisible(selector, opts = {}, { top = 90, bottom = 790, s = 0.45 } = {}) {
    const c = await this.center(selector, opts);
    if (c.top >= top && c.bottom <= bottom) return c;
    const sc = await this.p.page.evaluate(({ selector, text, index }) => {
      let els = [...document.querySelectorAll(selector)];
      if (text) els = els.filter((e) => e.textContent.includes(text));
      let el = els[index ?? 0]?.parentElement;
      document.querySelectorAll("[data-scroller]").forEach((x) => x.removeAttribute("data-scroller"));
      while (el && el !== document.body) {
        const st = getComputedStyle(el);
        if (/(auto|scroll)/.test(st.overflowY) && el.scrollHeight > el.clientHeight + 4) {
          el.setAttribute("data-scroller", "1");
          return el.scrollTop;
        }
        el = el.parentElement;
      }
      return null;
    }, { selector, ...opts });
    const dy = c.bottom > bottom ? c.bottom - bottom : c.top - top;
    if (sc != null) await this.scrollTo(Math.max(0, sc + dy), s, "[data-scroller]");
    else await this.scrollTo(Math.max(0, (await this.p.page.evaluate(() => window.scrollY)) + dy), s);
    return this.center(selector, opts);
  }
  async end() {
    const n = await this.p.stopRecording();
    fs.writeFileSync(path.join(FOOT, `${this.name}.json`), JSON.stringify({ frames: n, fps: FPS, events: this.events }, null, 1));
    return n;
  }
}

async function auth(who) {
  const a = await A.login(who.email);
  // Gifts and unlocks show as a "News for you" sheet on the next page: read them first, as the player already has.
  await A.ackNotices(a.accessToken).catch(() => undefined);
  return a;
}
async function waitText(p, text, max = 20000) {
  await p.until((t) => document.body?.innerText?.includes(t), { arg: text, max, label: text });
}
/** Fonts and images in view decoded, so no frame shows a fallback font or a half-loaded picture. */
async function settle(p, ms = 600) {
  await p.until(() => !document.querySelector(".splash-overlay"), { max: 15000, label: "splash gone" });
  await p.page.evaluate(() => document.fonts.ready);
  await p.page.evaluate(() => Promise.all([...document.images].filter((i) => !i.complete).map((i) => new Promise((r) => ((i.onload = i.onerror = r), setTimeout(r, 4000))))));
  await p.idle(ms, 100, 20);
}

/** Players who look online: SignalR lobby connections (the same hub the web app opens). */
async function goOnline(list) {
  const conns = [];
  for (const who of list) {
    const a = await auth(who);
    const c = new signalR.HubConnectionBuilder().withUrl(`${A.API}/hubs/lobby`, { accessTokenFactory: () => a.accessToken }).configureLogging(signalR.LogLevel.None).build();
    await c.start();
    await c.invoke("Heartbeat").catch(() => undefined);
    conns.push(c);
  }
  return { stop: () => Promise.all(conns.map((c) => c.stop().catch(() => undefined))) };
}

// ---------------------------------------------------------------------------------------------------------------------------
const SHOTS = {
  /** First open: the loading screen (fists slam, Ready·Set·Drop!) fading into Home. */
  async splash() {
    const p = await phone(await auth(CAST.hero), { splash: true });
    await p.goto("/");
    await p.page.waitForSelector(".splash-overlay", { timeout: 30000 });
    await p.page.evaluate(() => document.fonts.ready);
    await p.page.evaluate(() => Promise.all([...document.images].map((i) => (i.complete ? 0 : new Promise((r) => ((i.onload = i.onerror = r), setTimeout(r, 4000)))))));
    const t = new Take(p, "splash");
    await t.start();
    await t.seconds(4.2);
    await t.end();
    await p.close();
  },

  /** Story hub → journey map → tap the god's level → his intro scene. */
  async story() {
    const p = await phone(await auth(CAST.hero));
    await p.goto("/story");
    await waitText(p, "Journey");
    await settle(p, 1500);
    const t = new Take(p, "story");
    await t.start();
    await t.seconds(0.5);
    // Down the journey to the next level's node (the map scrolls itself to it on open).
    const node = await t.center('button[aria-label^="Level 3:"]').catch(() => null);
    const y = await p.page.evaluate(() => window.scrollY);
    if (node) await t.scrollTo(Math.max(0, y + node.y - 470), 0.9);
    await t.seconds(0.6);
    await t.tapOn('button[aria-label^="Level 3:"]');
    t.mark("open-level");
    await p.until(() => location.pathname.startsWith("/story/level"), { max: 15000 });
    await settle(p, 0);
    await t.seconds(4.5);
    t.mark("dialogue-advance");
    // Tap through to the god's line
    const stage = await t.center('[role="button"][tabindex="0"]').catch(() => null);
    if (stage) {
      await t.tap(stage.x, Math.min(stage.y, 600));
      await t.seconds(2.0);
      await t.tap(stage.x, Math.min(stage.y, 600));
      await t.seconds(2.5);
    }
    await t.end();
    console.log(p.logs.slice(0, 10).join("\n"));
    await p.close();
  },

  /** A new player chooses a clan: the six banners. */
  async clans() {
    const a = await auth(CAST.rookie);
    await A.prologueSeen(a.accessToken).catch(() => undefined);
    const p = await phone(a);
    await p.goto("/story");
    await waitText(p, "Choose your clan");
    await settle(p, 900);
    const t = new Take(p, "clans");
    await t.start();
    await t.seconds(0.4);
    await t.tapOn('[role="radio"]', { index: 1 });
    await t.seconds(0.7);
    await t.tapOn('[role="radio"]', { index: 4 });
    await t.seconds(0.7);
    await t.tapOn('[role="radio"]', { index: 2 });
    await t.seconds(0.9);
    await t.end();
    await p.close();
  },

  /** Shop → Hands: heritage hands with their needle-speed chips. */
  async shop() {
    const p = await phone(await auth(CAST.hero));
    await p.goto("/shop");
    await waitText(p, "Show your style");
    await settle(p, 800);
    const t = new Take(p, "shop");
    await t.start();
    await t.seconds(0.3);
    await t.tapOn("[role=tab]", { text: "Hand Skins" });
    await waitText(p, "Different hands");
    await settle(p, 0);
    await t.seconds(0.5);
    await t.scrollTo(330, 0.9);
    await t.seconds(0.4);
    await t.scrollTo(1500, 1.3);
    await t.seconds(0.3);
    // Down to the heritage hands at the top of the range (their slower, Calm needles)
    const last = await p.page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
    await t.scrollTo(Math.max(1600, last - 380), 1.3);
    await t.seconds(0.8);
    await t.end();
    await p.close();
  },

  /** Day 7 of the daily streak: the chest unlocks Mai Gadi Sule. (Needs the streak primed: prime-streak.sh.) */
  async streak() {
    const p = await phone(await auth(CAST.hero));
    await p.goto("/");
    await waitText(p, "Daily reward ready");
    await settle(p, 1200);
    const t = new Take(p, "streak");
    await t.start();
    await t.seconds(0.4);
    await t.ensureVisible("button", { text: "Daily reward ready" }, { bottom: 720, s: 0.6 });
    await t.seconds(0.2);
    await t.tapOn("button", { text: "Daily reward ready" });
    await t.seconds(0.7);
    await t.ensureVisible("button", { text: "Collect" }, { bottom: 800, s: 0.5 });
    await t.tapOn("button", { text: "Collect" });
    t.mark("claim");
    await p.until(() => document.body.innerText.includes("unlocked"), { max: 15000 });
    t.mark("unlocked");
    await t.seconds(0.35);
    await t.ensureVisible("p", { text: "unlocked" }, { top: 200, bottom: 520, s: 0.6 }).catch(() => null);
    await t.seconds(3.2);
    await t.end();
    await p.close();
  },

  /** Who's around: people online (some in matches) and the characters. */
  async players() {
    const online = await goOnline(CAST.cast.slice(0, 7));
    const busy = [];
    for (const who of CAST.cast.slice(7, 9)) {
      const a = await auth(who);
      const env = await A.computerMatch(a.accessToken, "Chill", 5);
      busy.push(A.autoplay(a.accessToken, env.match.matchId).catch(() => undefined));
    }
    await sleep(1500);
    const p = await phone(await auth(CAST.hero));
    await p.goto("/players");
    await waitText(p, "online");
    await settle(p, 300);
    const t = new Take(p, "players");
    await t.start();
    await t.seconds(1.4);
    await t.scrollTo(380, 1.4);
    await t.seconds(0.8);
    await t.end();
    await p.close();
    await online.stop();
  },

  /** The live leaderboard (this week). */
  async leaderboard() {
    const online = await goOnline(CAST.cast.slice(0, 4));
    const p = await phone(await auth(CAST.hero));
    await p.goto("/leaderboard");
    await waitText(p, "Ranked by");
    await p.until(() => document.querySelectorAll("ol li").length > 3, { max: 15000 });
    // Re-open so the podium and the list play their entrance on camera.
    await settle(p, 300);
    await p.page.evaluate(() => window.scrollTo(0, 0));
    const t = new Take(p, "leaderboard");
    await t.start();
    await t.tapOn("[role=tab]", { text: "Season" });
    await t.seconds(0.7);
    await t.tapOn("[role=tab]", { text: "This week" });
    await t.seconds(1.4);
    await t.scrollTo(420, 1.2);
    await t.seconds(0.8);
    await t.end();
    await p.close();
    await online.stop();
  },

  match: recordMatch,
};

// ---------------------------------------------------------------------------------------------------------------------------
// The story match and the slap duel.
//
// The page is a delayed replay of the live server session. 1) The match page opens and the time shim switches to "mapped":
// from then on everything the server sends is stamped with its real arrival time. 2) The page is frozen while the actor below
// plays the whole match through the REST API in real time (target, lock, fingers, lock, and the duel press at the exact
// millisecond the needle crosses the green), logging each move and snapshotting the match envelope every 50 ms. 3) Knowing
// how every round ended, the director replays the session on the page: it idles through the rounds it does not need, and on
// the chosen round it makes each of the actor's moves as a real tap at the same virtual moment, while the server's replies
// arrive at their true offsets. The page's own duplicate hub calls for those moves are dropped (the server already has them).
// ---------------------------------------------------------------------------------------------------------------------------

/** Plays one match for real (REST), logging every move with its real time, and snapshotting the envelope. */
class Actor {
  constructor(token, matchId, script = {}) {
    this.token = token;
    this.matchId = matchId;
    this.script = { targetSelect: 1.0, targetLock: 2.5, fingerSelect: 1.1, fingerLock: 2.5, ...script };
    this.snaps = []; // { real, text }
    this.moves = []; // { real, kind, round, value }
    this.rounds = new Map(); // round → { target, finger, won, phaseStart: {TargetSelection, FingerSelection, Reveal}, whisper }
    this.duel = null;
    this.done = false;
  }
  async poll() {
    const res = await fetch(`${A.API}/api/v1/matches/${this.matchId}`, { headers: { authorization: `Bearer ${this.token}` } });
    const text = await res.text();
    const real = Date.now();
    this.snaps.push({ real, text });
    return JSON.parse(text);
  }
  snapshotAt(real) {
    // The first snapshot taken at or after `real` (as if the request had been made then).
    let lo = 0,
      hi = this.snaps.length - 1,
      ans = this.snaps.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (this.snaps[mid].real >= real) {
        ans = mid;
        hi = mid - 1;
      } else lo = mid + 1;
    }
    return this.snaps[ans];
  }
  async run() {
    let lastKey = "";
    const timers = [];
    for (;;) {
      const env = await this.poll().catch(() => null);
      if (!env) {
        await sleep(50);
        continue;
      }
      const m = env.match;
      const me = m.players.find((x) => !x.isBot)?.playerId;
      const key = `${m.roundIndex}:${m.phase}`;
      if (key !== lastKey) {
        lastKey = key;
        const r = this.rounds.get(m.roundIndex) ?? { phaseStart: {} };
        this.rounds.set(m.roundIndex, r);
        // Phase start in server time: deadline minus the phase length (the level's timers).
        const len = m.phase === "TargetSelection" ? this.targetSeconds : m.phase === "FingerSelection" ? this.fingerSeconds : null;
        const start = len && m.phaseDeadline ? Date.parse(m.phaseDeadline) - len * 1000 : Date.now();
        r.phaseStart[m.phase] = start;
        log(`actor: round ${m.roundIndex} ${m.phase}`);
        if (m.phase === "TargetSelection" && m.roundId) {
          const plan = this.planTarget(m, me);
          r.target = plan;
          r.whisperTarget = env.mine?.whisper ?? null;
          timers.push(this.at(start + this.script.targetSelect * 1000, "selectTarget", m.roundIndex, plan, () => A.selectTarget(this.token, m.roundId, plan)));
          timers.push(this.at(start + this.script.targetLock * 1000, "lockTarget", m.roundIndex, plan, () => A.lockRound(this.token, m.roundId)));
        } else if (m.phase === "FingerSelection" && m.roundId) {
          const f = this.planFinger(m, me, env);
          r.finger = f;
          r.whisper = env.mine?.whisper ?? null;
          timers.push(this.at(start + this.script.fingerSelect * 1000, "selectFinger", m.roundIndex, f, () => A.selectFinger(this.token, m.roundId, f)));
          timers.push(this.at(start + this.script.fingerLock * 1000, "lockFinger", m.roundIndex, f, () => A.lockRound(this.token, m.roundId)));
        } else if (m.phase === "Reveal" && m.lastResult) {
          r.won = m.lastResult.winners.includes(me);
          r.lost = m.lastResult.winners.length > 0 && !r.won;
          r.result = { total: m.lastResult.rawTotal, winners: m.lastResult.winners };
          log(`actor: round ${m.roundIndex} total ${m.lastResult.rawTotal} ${r.won ? "WON" : r.lost ? "lost" : "nobody"}`);
        }
      }
      if (m.phase === "SlapDuel" && m.duel && !this.duel) {
        const d = m.duel;
        const role = d.slapperId === me ? "slapper" : d.defenderId === me ? "defender" : null;
        this.duel = { role, duel: d, pressAt: null };
        if (role === "slapper") {
          const at = A.perfectAt(d, role, 650);
          this.duel.pressAt = at;
          timers.push(
            (async () => {
              await A.at(at - this.pressLead);
              const sent = Date.now();
              this.moves.push({ real: at, sent, kind: "press", round: "duel" });
              await A.pressDuel(this.token, this.matchId, d.duelId).catch((e) => log("press failed", e.message));
            })(),
          );
        }
        log(`actor: duel as ${role}, zone ${d.zoneCenter.toFixed(3)}, period ${d.slapperPeriodMs} ms, live at ${d.startsAtMs}`);
      }
      if (m.phase === "Completed" || m.phase === "Abandoned") {
        this.final = env;
        await Promise.all(timers);
        // A few more snapshots so late page refreshes find one.
        for (let i = 0; i < 20; i++) {
          await this.poll().catch(() => undefined);
          await sleep(100);
        }
        this.done = true;
        return env;
      }
      await sleep(this.duel && !this.duel.done ? 25 : 50);
    }
  }
  at(real, kind, round, value, fn) {
    return (async () => {
      const wait = real - Date.now();
      if (wait > 0) await sleep(wait);
      this.moves.push({ real: Date.now(), kind, round, value });
      await fn().catch((e) => log(`actor ${kind} failed: ${e.message}`));
    })();
  }
  /** Kpàtá loves the closed fist and the open hand: aim our number at our finger plus 0 or 5. */
  planTarget(m, me) {
    const opp = m.players.find((x) => x.playerId !== me);
    const mine = m.snapshot.playerFingers[me]?.legalValues ?? [0, 1, 2, 3, 4, 5];
    const theirs = m.snapshot.playerFingers[opp.playerId]?.legalValues ?? [0, 1, 2, 3, 4, 5];
    const free = m.snapshot.targets.filter((t) => t.status === "Reachable").map((t) => t.target);
    const w = (g) => (theirs.includes(g) ? (g === 0 || g === 5 ? 4 : 1) : 0);
    let best = null;
    for (const T of free) {
      let score = 0;
      for (const f of mine) score = Math.max(score, w(T - f));
      score += Math.random() * 0.6;
      if (T >= 3 && T <= 8) score += 0.3; // a number that reads well on the table
      if (!best || score > best.score) best = { T, score };
    }
    return best.T;
  }
  planFinger(m, me, env) {
    const opp = m.players.find((x) => x.playerId !== me);
    const T = env.mine?.target ?? m.selectedTargets[me];
    const U = m.selectedTargets[opp.playerId];
    const mine = m.snapshot.playerFingers[me]?.legalValues ?? [0, 1, 2, 3, 4, 5];
    const theirs = m.snapshot.playerFingers[opp.playerId]?.legalValues ?? [0, 1, 2, 3, 4, 5];
    const w = (g) => (theirs.includes(g) ? (g === 0 || g === 5 ? 4 : 1) : 0);
    const opts = mine.map((f) => ({ f, s: w(T - f) - 0.8 * (U != null ? w(U - f) : 0) + (f > 0 ? 0.2 : 0) + Math.random() * 0.3 }));
    opts.sort((a, b) => b.s - a.s);
    return opts[0].f;
  }
}

async function recordMatch() {
  const heroAuth = await auth(CAST.hero);
  const T = heroAuth.accessToken;
  const pick = process.env.ROUND ? Number(process.env.ROUND) : null;
  for (let attempt = 1; attempt <= 8; attempt++) {
    log(`match attempt ${attempt}`);
    const env = await A.startLevel(T, "L03");
    const matchId = env.match.matchId;
    const p = await phone(heroAuth);
    await p.goto(`/match/${matchId}`);
    await p.until(() => !!document.querySelector("canvas") && /Get Ready|Choose Your Number/.test(document.body.innerText), { max: 30000, label: "table" });
    await settle(p, 400);
    // Freeze the page and let the real match happen.
    let actor = null;
    await p.page.exposeBinding("__vtFetch", async (_src, url, method, v) => {
      if (!actor?.snaps.length) return null;
      const real = await p.page.evaluate((x) => window.__vt.realAt(x), v);
      const s = actor.snapshotAt(real + 30);
      if (!s) return null;
      const at = await p.page.evaluate((r) => window.__vt.vAt(r), s.real);
      return { status: 200, body: s.text, at };
    });
    await p.page.evaluate(() => {
      window.__vt.drop(["SelectTarget", "SelectFingerValue", "LockSelections", "PressGauge"]);
      window.__vt.intercept(["/api/v1/matches/[^/?]+$"]);
      window.__vt.setNet("mapped");
    });
    actor = new Actor(T, matchId);
    actor.targetSeconds = 15;
    actor.fingerSeconds = 10;
    actor.pressLead = Number(process.env.PRESS_LEAD ?? 2);
    const fin = await actor.run();
    const meId = fin.match.players.find((x) => !x.isBot).playerId;
    const iWon = fin.match.result?.winners?.includes?.(meId) ?? fin.match.players.find((x) => x.playerId === meId)?.placement === 1;
    const duel = fin.match.result?.duels?.[0];
    log(`match over: ${iWon ? "WON" : "lost"}; duel ${duel?.outcome} slapper ${duel?.slapper?.rating} (${duel?.slapper?.position?.toFixed(4)}) defender ${duel?.defender?.rating}, coins ${duel?.coins}`);
    const wonRounds = [...actor.rounds.entries()].filter(([, r]) => r.won).map(([k]) => k);
    log(`rounds won: ${wonRounds.join(", ")}; whisper rounds: ${[...actor.rounds.entries()].filter(([, r]) => r.whisper?.forbidden != null || r.whisper?.cannotPlay != null).map(([k]) => k)}`);
    const perfect = duel && duel.slapperId === meId && duel.slapper?.rating === "Perfect" && duel.outcome === "Hit";
    if (!iWon || !perfect || !wonRounds.length) {
      log("not the take we need (need: match won, a round won, Perfect hit); again");
      fs.writeFileSync(path.join(WORK, `actor-${attempt}.json`), JSON.stringify({ moves: actor.moves, rounds: [...actor.rounds], duel: duel ?? null }, null, 1));
      await p.close();
      continue;
    }
    // The round to film: a won round after the first (the Oracle then knows a forbidden finger), else any won round.
    const round = pick ?? wonRounds.find((r) => r > 1) ?? wonRounds[0];
    fs.writeFileSync(path.join(WORK, "actor.json"), JSON.stringify({ round, moves: actor.moves, rounds: [...actor.rounds], duel }, null, 1));
    await replay(p, actor, round, meId);
    await p.close();
    return;
  }
  throw new Error("no usable match after 8 attempts");
}

/** Idles the page (big steps, not recorded) up to virtual time `v`. */
async function idleTo(p, v, step = 500) {
  for (;;) {
    const now = await p.vt;
    if (now >= v - 0.5) return;
    await p.page.evaluate((m) => window.__vt.advance(m), Math.min(step, v - now));
  }
}

/** Screen position of number token `n` on the 3D table (from the live TableWorld instance). */
async function tokenXY(p, n) {
  return p.page.evaluate((n) => {
    const canvas = [...document.querySelectorAll("canvas")].find((c) => c.getBoundingClientRect().width > 300);
    let el = canvas?.parentElement;
    const key = el && Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
    let f = key ? el[key] : null;
    let world = null;
    while (f && !world) {
      let h = f.memoizedState;
      while (h && !world) {
        const c = h.memoizedState?.current;
        if (c && c.tokens instanceof Map && c.camera) world = c;
        h = h.next;
      }
      f = f.return;
    }
    const tok = world?.tokens.get(n);
    if (!tok) return null;
    const pos = tok.group.position.clone();
    const q = world.project(pos);
    const r = el.getBoundingClientRect();
    return { x: r.left + q.x, y: r.top + q.y };
  }, n);
}

async function replay(p, actor, round, meId) {
  const vAt = (real) => p.page.evaluate((r) => window.__vt.vAt(r), real);
  const R = actor.rounds.get(round);
  const moves = actor.moves.filter((m) => m.round === round);
  const mv = (k) => moves.find((m) => m.kind === k);
  const tStart = await vAt(R.phaseStart.TargetSelection);
  log(`replay: round ${round} target ${R.target} finger ${R.finger}; idling to v=${tStart.toFixed(0)}`);
  await idleTo(p, tStart - 1200);
  await p.page.evaluate(() => window.scrollTo(0, 0));
  await p.idle(1200 - 300, 300, 0);

  // Shot: choose and lock the number.
  const take = new Take(p, "match-target");
  await take.start();
  take.mark("phase", { phase: "TargetSelection", round });
  const until = async (v) => {
    const n = Math.round((v - (await p.vt)) / FRAME);
    if (n > 0) await take.frames(n);
  };
  const vSel = await vAt(mv("selectTarget").real);
  await until(vSel - 4 * FRAME);
  const tok = await tokenXY(p, R.target);
  if (!tok) throw new Error("token not found");
  await take.tap(tok.x, tok.y, { name: "tap-number" });
  await take.seconds(0.35);
  take.mark("scroll-to-lock");
  await take.ensureVisible("button", { text: "Lock" }, { bottom: 800, s: 0.55 });
  const vLock = await vAt(mv("lockTarget").real);
  await until(vLock - 3 * FRAME);
  const lockBtn = await take.center("button", { text: "Lock" });
  await take.tap(lockBtn.x, lockBtn.y, { name: "tap-lock" });
  await take.seconds(1.0);
  await take.end();

  // Shot: fingers (the Oracle's Whisper above the picker), lock, then the reveal.
  const fStart = await vAt(R.phaseStart.FingerSelection);
  await idleTo(p, fStart - 900, 200);
  const take2 = new Take(p, "match-fingers");
  await take2.start();
  const until2 = async (v) => {
    const n = Math.round((v - (await p.vt)) / FRAME);
    if (n > 0) await take2.frames(n);
  };
  await until2(fStart + 100);
  take2.mark("phase", { phase: "FingerSelection", round });
  // Scroll so the Oracle's Whisper and the finger picker are in view.
  const whisperTop = await p.page.evaluate(() => {
    const el = [...document.querySelectorAll("*")].find((e) => e.children.length < 6 && /Oracle.s Whisper/.test(e.textContent ?? "") && e.getBoundingClientRect().height < 80);
    return el ? el.getBoundingClientRect().top + window.scrollY : null;
  });
  if (whisperTop != null) await take2.scrollTo(Math.max(0, whisperTop - 90), 0.5);
  const vF = await vAt(mv("selectFinger").real);
  await until2(vF - 4 * FRAME);
  const fingerBtn = await p.page.evaluate((f) => {
    const b = document.querySelectorAll('[role="radiogroup"][aria-label="Finger value"] button')[f];
    if (!b) return null;
    const r = b.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, R.finger);
  if (fingerBtn) await take2.tap(fingerBtn.x, fingerBtn.y, { name: "tap-finger" });
  else log("finger button not found");
  await take2.seconds(0.3);
  await take2.ensureVisible("button", { text: "Lock Fingers" }, { bottom: 800, s: 0.5 }).catch(() => null);
  const vFL = await vAt(mv("lockFinger").real);
  await until2(vFL - 3 * FRAME);
  const lock2 = await take2.center("button", { text: "Lock" }).catch(() => null);
  if (lock2) await take2.tap(lock2.x, lock2.y, { name: "tap-lock" });
  // Up to the table for the drop.
  await p.until(() => /Otungbede|All hands down/.test(document.body.innerText), { max: 20000, label: "reveal" });
  take2.mark("reveal");
  await take2.scrollTo(0, 0.35);
  await p.until(() => /Round is yours|called it|Nobody hit/.test(document.body.innerText), { max: 20000, label: "reveal done" });
  take2.mark("win");
  await take2.seconds(2.2);
  await take2.end();

  // Shot: the slap duel (we won the match, so we slap Kpàtá).
  const d = actor.duel.duel;
  const vLive = await vAt(d.startsAtMs);
  await idleTo(p, vLive - 2600, 400);
  const take3 = new Take(p, "duel");
  const v3 = await p.vt;
  await take3.start();
  const until3 = async (v) => {
    const n = Math.floor((v - (await p.vt)) / FRAME);
    if (n > 0) await take3.frames(n);
  };
  take3.mark("intro");
  await until3(vLive);
  take3.mark("live");
  // Land the tap on the exact virtual millisecond of the server's press (a partial frame step, then the touch).
  const vPress = await vAt(actor.duel.pressAt);
  await until3(vPress - FRAME);
  const rest = vPress - (await p.vt);
  if (rest > 0) await p.page.evaluate((m) => window.__vt.advance(m), rest);
  const action = await take3.center(".ui-action");
  take3.mark("press", { x: action.x, y: action.y });
  await p.cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: action.x, y: action.y, radiusX: 8, radiusY: 8, force: 1 }] });
  await take3.frames(3);
  await p.cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await take3.seconds(4.5);
  // The slap lands 220 ms into the resolve animation (duel/rules.js TIMING.beats.impact).
  const resolved = (await p.page.evaluate((v) => window.__vt.events(v), v3)).find((e) => e.type === "SlapDuelResolved");
  if (resolved) take3.events.push({ f: Math.round((resolved.v - v3) / FRAME + 0.22 * FPS), name: "impact" });
  await take3.end();
  log("dropped hub calls:", JSON.stringify((await p.page.evaluate(() => window.__vt.dropped())).map((x) => x.target)));
  if (p.logs.length) console.log(p.logs.slice(0, 15).join("\n"));
}

// ---------------------------------------------------------------------------------------------------------------------------
const wanted = process.argv.slice(2);
fs.mkdirSync(FOOT, { recursive: true });
for (const name of wanted.length ? wanted : Object.keys(SHOTS)) {
  if (!SHOTS[name]) throw new Error(`unknown shot ${name}`);
  log(`▶ ${name}`);
  await SHOTS[name]();
}
await closeBrowser();
log("done");
