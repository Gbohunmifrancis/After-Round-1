// One clock for the whole preview.
// - Normal mode: driven by requestAnimationFrame, now() = performance.now().
// - Capture mode (URL hash contains "capture"): real time is frozen. window.__advance(ms) steps the
//   simulation in fixed 1000/60 ms ticks, then renders once. CSS/Web Animations are paused and stepped
//   with the same virtual time, so screenshots and video frames are exactly reproducible.
//
// API
//   clock.now()                 current time in ms
//   clock.onTick(fn)            fn(now, dt) every simulation step (update state/animations here). Returns unsubscribe.
//   clock.onRender(fn)          fn(now) once per displayed frame (draw here). Returns unsubscribe.
//   clock.after(ms, fn)         run fn once at now()+ms (inside the tick loop). Returns cancel().
//   clock.capture               true in capture mode
//   clock.reducedMotion         true if the OS asks for reduced motion (UI may override via setReducedMotion)
const capture = typeof location !== "undefined" && /capture/.test(location.hash);
const ticks = new Set();
const renders = new Set();
let timers = [];
let virtual = 0;
let last = 0;
let running = false;
const TICK = 1000 / 60;

function runTimers(now) {
  if (!timers.length) return;
  const due = timers.filter((t) => t.at <= now && !t.cancelled);
  if (!due.length) return;
  timers = timers.filter((t) => t.at > now && !t.cancelled);
  due.sort((a, b) => a.at - b.at || a.seq - b.seq);
  for (const t of due) t.fn(now);
}

function step(now, dt) {
  runTimers(now);
  for (const fn of [...ticks]) fn(now, dt);
}

function render(now) {
  for (const fn of [...renders]) fn(now);
}

let seq = 0;
export const clock = {
  capture,
  reducedMotion: typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches,
  now: () => (capture ? virtual : performance.now()),
  onTick(fn) {
    ticks.add(fn);
    return () => ticks.delete(fn);
  },
  onRender(fn) {
    renders.add(fn);
    return () => renders.delete(fn);
  },
  after(ms, fn) {
    const t = { at: clock.now() + Math.max(0, ms), fn, seq: seq++, cancelled: false };
    timers.push(t);
    return () => (t.cancelled = true);
  },
  /** Cancel every pending timer (used when a duel is restarted). */
  clearTimers() {
    timers.forEach((t) => (t.cancelled = true));
    timers = [];
  },
  setReducedMotion(on) {
    clock.reducedMotion = !!on;
  },
  start() {
    if (running) return;
    running = true;
    if (capture) {
      render(virtual);
      return;
    }
    last = performance.now();
    const loop = (t) => {
      const dt = Math.min(100, t - last);
      last = t;
      step(t, dt);
      render(t);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  },
};

if (capture && typeof window !== "undefined") {
  const seen = new WeakSet();
  const stepAnimations = (dt) => {
    if (!document.getAnimations) return;
    for (const a of document.getAnimations()) {
      if (!seen.has(a)) {
        seen.add(a);
        a.pause();
        a.currentTime = 0;
      } else {
        a.currentTime = (a.currentTime || 0) + dt;
      }
    }
  };
  /** Advance virtual time by ms (fixed 60 Hz ticks), then render one frame. */
  window.__advance = (ms) => {
    let left = ms;
    while (left > 1e-6) {
      const dt = Math.min(TICK, left);
      virtual += dt;
      left -= dt;
      step(virtual, dt);
      stepAnimations(dt);
    }
    render(virtual);
    return virtual;
  };
  window.__now = () => virtual;
}
