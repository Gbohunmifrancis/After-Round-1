// Virtual time for recording the real app frame by frame (injected with page.addInitScript before any app code runs).
//
// The page never sees real time: Date, performance.now, setTimeout/setInterval and requestAnimationFrame all run on a virtual
// clock that only moves when the recorder calls `await window.__vt.advance(ms)`. CSS animations and transitions (and
// element.animate) are paused and stepped to the same clock. So every captured frame is exactly 1/30 s after the previous one,
// however long the software-WebGL render and the screenshot take in real time.
//
// The server still runs in real time. Messages from its WebSockets (SignalR) are held and handed to the app on the virtual clock:
//   net "asap"   - at the next virtual tick (the app reacts to the server as fast as it can);
//   net "mapped" - at the virtual time that matches their real arrival, measured from the last __vt.rebase(), so server-timed
//                  sequences (a slap duel's gauge window, its presses and verdict) play out at their true pace in the video.
// In "mapped" mode the page is a delayed replay of the live server session: the recorder's own actor (record.mjs) plays the
// real moves through the REST API at the real moments, the page's matching taps are made on the same virtual beat, and the
// page's duplicate hub calls for those moves are dropped (__vt.drop) so the server only ever sees each move once. API responses
// are held like socket messages; GET /matches/{id} is answered from snapshots the actor recorded at the matching real moment.
(() => {
  if (window.__vt) return;
  const RDate = Date;
  const rNow = RDate.now.bind(RDate);
  const rPerf = performance.now.bind(performance);
  const rSetTimeout = window.setTimeout.bind(window);
  const D0 = rNow();
  const P0 = rPerf();
  let v = 0; // virtual ms since the page started

  // ---- clocks ----
  function VDate(...a) {
    if (!new.target) return new RDate(D0 + v).toString();
    return a.length ? new RDate(...a) : new RDate(D0 + v);
  }
  VDate.prototype = RDate.prototype;
  VDate.now = () => Math.floor(D0 + v);
  VDate.parse = RDate.parse;
  VDate.UTC = RDate.UTC;
  window.Date = VDate;
  performance.now = () => P0 + v;

  // ---- timers ----
  let seq = 1;
  const timers = new Map(); // id -> { at, fn, args, every }
  const add = (fn, ms, args, every) => {
    const id = seq++;
    const d = Math.max(0, Number(ms) || 0);
    timers.set(id, { at: v + d, fn, args, every: every ? Math.max(1, d) : 0, order: id });
    return id;
  };
  window.setTimeout = (fn, ms, ...args) => add(fn, ms, args, false);
  window.setInterval = (fn, ms, ...args) => add(fn, ms, args, true);
  window.clearTimeout = window.clearInterval = (id) => void timers.delete(id);
  let rafSeq = 1;
  let rafs = new Map();
  window.requestAnimationFrame = (fn) => {
    const id = rafSeq++;
    rafs.set(id, fn);
    return id;
  };
  window.cancelAnimationFrame = (id) => void rafs.delete(id);

  function runTimers(limit = 2000) {
    for (let n = 0; n < limit; n++) {
      let next = null;
      for (const [id, t] of timers) if (t.at <= v && (!next || t.at < next[1].at || (t.at === next[1].at && t.order < next[1].order))) next = [id, t];
      if (!next) return;
      const [id, t] = next;
      if (t.every) {
        t.at += t.every;
        t.order = seq++;
      } else timers.delete(id);
      try {
        if (typeof t.fn === "function") t.fn(...(t.args || []));
        else (0, eval)(String(t.fn));
      } catch (e) {
        console.error(e);
      }
    }
  }

  // ---- WebSockets: hold incoming messages for the virtual clock ----
  const RWS = window.WebSocket;
  const net = { mode: "asap", baseReal: rPerf(), baseEpoch: rNow(), baseV: 0, last: 0 };
  const dropTargets = new Set();
  const dropped = [];
  const events = []; // { v, type, phase, round } of delivered match events
  const slotFor = () => {
    let at = net.mode === "mapped" ? net.baseV + (rPerf() - net.baseReal) : v;
    at = Math.max(at, net.last);
    net.last = at;
    return at;
  };
  const queue = []; // { at, ws, ev }
  const sockets = new Set();
  const rawLog = [];
  class VWS extends RWS {
    constructor(...a) {
      super(...a);
      this.__onmessage = null;
      this.__listeners = new Set();
      sockets.add(this);
      RWS.prototype.addEventListener.call(this, "message", (ev) => {
        queue.push({ at: slotFor(), ws: this, ev });
        if (rawLog.length < 4000) rawLog.push({ real: rNow(), data: typeof ev.data === "string" ? ev.data.slice(0, 4000) : "" });
      });
      RWS.prototype.addEventListener.call(this, "close", () => sockets.delete(this));
    }
    send(data) {
      if (dropTargets.size && typeof data === "string") {
        const parts = data.split("\x1e").filter(Boolean);
        const keep = parts.filter((p) => {
          try {
            const m = JSON.parse(p);
            if (m.type === 1 && dropTargets.has(m.target)) {
              dropped.push({ v, target: m.target, args: m.arguments });
              return false;
            }
          } catch {}
          return true;
        });
        if (keep.length !== parts.length) {
          if (!keep.length) return;
          return super.send(keep.map((p) => p + "\x1e").join(""));
        }
      }
      return super.send(data);
    }
    get onmessage() {
      return this.__onmessage;
    }
    set onmessage(fn) {
      this.__onmessage = fn;
    }
    addEventListener(type, fn, opts) {
      if (type === "message") this.__listeners.add(fn);
      else super.addEventListener(type, fn, opts);
    }
    removeEventListener(type, fn, opts) {
      if (type === "message") this.__listeners.delete(fn);
      else super.removeEventListener(type, fn, opts);
    }
  }
  window.WebSocket = VWS;
  function track(data) {
    if (typeof data !== "string" || !data.includes("GameEvent")) return;
    for (const p of data.split("\x1e")) {
      if (!p.includes("GameEvent")) continue;
      try {
        const m = JSON.parse(p);
        const e = m.type === 1 && m.target === "GameEvent" ? m.arguments?.[0] : null;
        if (!e) continue;
        const pl = e.payload ?? {};
        events.push({ v, type: e.type, phase: e.type === "StateChanged" ? pl.phase : undefined, round: e.roundIndex, seq: e.sequence });
        if (events.length > 3000) events.splice(0, 1000);
      } catch {}
    }
  }
  function deliver() {
    while (held.length && held[0].at <= v) held.shift().resolve();
    while (queue.length && queue[0].at <= v) {
      const { ws, ev } = queue.shift();
      track(ev.data);
      try {
        ws.__onmessage?.call(ws, ev);
        for (const fn of ws.__listeners) typeof fn === "function" ? fn.call(ws, ev) : fn.handleEvent?.(ev);
      } catch (e) {
        console.error(e);
      }
    }
  }

  // ---- fetch: responses wait for the virtual clock too ----
  const held = []; // { at, resolve }, kept sorted by at
  const hold = (at) =>
    new Promise((resolve) => {
      const i = held.findIndex((h) => h.at > at);
      held.splice(i < 0 ? held.length : i, 0, { at, resolve });
    });
  const rFetch = window.fetch.bind(window);
  const intercept = []; // RegExp on the URL: answered by window.__vtFetch(url, method, v) when it returns a body
  window.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input?.url ?? String(input);
    const method = String(init?.method || (typeof input === "object" && input?.method) || "GET").toUpperCase();
    const v0 = v;
    if (net.mode === "mapped" && method === "GET" && typeof window.__vtFetch === "function" && intercept.some((re) => re.test(url))) {
      const r = await window.__vtFetch(url, method, v0).catch(() => null);
      if (r && typeof r.body === "string") {
        await hold(Math.max(typeof r.at === "number" ? r.at : v0 + 40, v0 + 5, v));
        return new Response(r.body, { status: r.status ?? 200, headers: { "content-type": "application/json" } });
      }
    }
    const res = await rFetch(input, init);
    await hold(slotFor());
    return res;
  };

  // ---- CSS animations / transitions / WAAPI ----
  const born = new WeakMap();
  const done = new WeakSet();
  function stepAnimations() {
    if (!document.getAnimations) return;
    for (const a of document.getAnimations()) {
      if (done.has(a)) continue;
      let b = born.get(a);
      if (b === undefined) {
        b = v;
        born.set(a, b);
        try {
          a.pause();
        } catch {
          continue;
        }
      }
      const t = v - b;
      const timing = a.effect?.getComputedTiming?.();
      const end = timing ? timing.endTime : Infinity;
      try {
        if (Number.isFinite(end) && t >= end) {
          done.add(a);
          a.finish();
        } else a.currentTime = t;
      } catch {
        done.add(a);
      }
    }
  }

  const yieldReal = () => new Promise((r) => rSetTimeout(r, 0));
  const TICK = 1000 / 60;

  window.__vt = {
    now: () => v,
    realNow: () => rNow(),
    /** Advance the virtual clock by ms: timers and held messages in 60 Hz ticks, then one animation frame. */
    async advance(ms) {
      let left = ms;
      while (left > 1e-6) {
        const dt = Math.min(TICK, left);
        v += dt;
        left -= dt;
        runTimers();
        deliver();
        await yieldReal();
        runTimers();
      }
      const cbs = rafs;
      rafs = new Map();
      for (const fn of cbs.values()) {
        try {
          fn(P0 + v);
        } catch (e) {
          console.error(e);
        }
      }
      await yieldReal();
      stepAnimations();
      return v;
    },
    setNet(mode) {
      net.mode = mode;
      this.rebase();
    },
    /** Map real arrival times to virtual time starting from now (messages already held keep their slot). */
    rebase() {
      net.baseReal = rPerf();
      net.baseEpoch = rNow();
      net.baseV = Math.max(v, net.last);
    },
    /** Real epoch ms that virtual time `x` stands for in mapped mode, and the inverse. */
    realAt: (x) => net.baseEpoch + (x - net.baseV),
    vAt: (epochMs) => net.baseV + (epochMs - net.baseEpoch),
    mode: () => net.mode,
    drop(targets) {
      dropTargets.clear();
      for (const t of targets ?? []) dropTargets.add(t);
    },
    dropped: () => dropped.slice(),
    intercept(patterns) {
      intercept.length = 0;
      for (const p of patterns ?? []) intercept.push(new RegExp(p));
    },
    events: (sinceV = 0) => events.filter((e) => e.v >= sinceV),
    /** Deliver everything held right now (on the next tick). */
    flush() {
      for (const q of queue) q.at = v;
      net.last = v;
    },
    pending: () => queue.length,
    pendingSpan: () => (queue.length ? queue[queue.length - 1].at - v : 0),
    rawSince(realMs) {
      return rawLog.filter((m) => m.real >= realMs);
    },
    stepAnimations,
  };
})();
