// One clock per duel screen, driven by requestAnimationFrame: now() = performance.now(), less the time it was held.
//   clock.onTick(fn)   fn(now, dt) every frame (update state). Returns unsubscribe.
//   clock.onRender(fn) fn(now) every frame, after the ticks (draw). Returns unsubscribe.
//   clock.after(ms, fn) run fn once at now()+ms (inside the loop). Returns cancel().
//   clock.hold(on)     stand still / go on from there: nothing planned is skipped or comes all at once.
export function createClock({ reducedMotion = false } = {}) {
  const ticks = new Set();
  const renders = new Set();
  let timers = [];
  let seq = 0;
  let raf = 0;
  let last = 0;
  let running = false;
  let heldAt = null;
  let lost = 0; // ms spent held

  function runTimers(now) {
    if (!timers.length) return;
    const due = timers.filter((t) => t.at <= now && !t.cancelled);
    if (!due.length) return;
    timers = timers.filter((t) => t.at > now && !t.cancelled);
    due.sort((a, b) => a.at - b.at || a.seq - b.seq);
    for (const t of due) t.fn(now);
  }

  const clock = {
    capture: false,
    reducedMotion,
    now: () => (heldAt ?? performance.now()) - lost,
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
    clearTimers() {
      timers.forEach((t) => (t.cancelled = true));
      timers = [];
    },
    setReducedMotion(on) {
      clock.reducedMotion = !!on;
    },
    hold(on) {
      if (on === (heldAt !== null)) return;
      if (on) heldAt = performance.now();
      else {
        lost += performance.now() - heldAt;
        heldAt = null;
      }
    },
    start() {
      if (running) return;
      running = true;
      last = clock.now();
      const loop = (frame) => {
        if (!running) return;
        if (heldAt !== null) {
          raf = requestAnimationFrame(loop);
          return;
        }
        const t = frame - lost;
        const dt = Math.min(100, t - last);
        last = t;
        runTimers(t);
        for (const fn of [...ticks]) fn(t, dt);
        for (const fn of [...renders]) fn(t);
        raf = requestAnimationFrame(loop);
      };
      raf = requestAnimationFrame(loop);
    },
    stop() {
      running = false;
      cancelAnimationFrame(raf);
      clock.clearTimers();
      ticks.clear();
      renders.clear();
    },
  };
  return clock;
}
