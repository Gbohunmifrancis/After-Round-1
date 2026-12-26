// The slap duel's own clock (src/duel/clock.js) while a Vatar world has paused the game.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createClock } from "../src/duel/clock.js";

test("a held duel stands still, and everything planned comes that much later", (t) => {
  let real = 1000;
  let frames = [];
  t.mock.method(performance, "now", () => real);
  globalThis.requestAnimationFrame = (fn) => frames.push(fn);
  globalThis.cancelAnimationFrame = () => (frames = []);
  const frame = (ms) => {
    real += ms;
    for (const fn of frames.splice(0)) fn(real);
  };

  const clock = createClock();
  const beats = [];
  const drawn = [];
  clock.onRender((now) => drawn.push(now));
  clock.after(300, () => beats.push(clock.now()));
  clock.start();
  frame(200);
  const stopped = clock.now();
  clock.hold(true);
  frame(5000);
  assert.equal(clock.now(), stopped);
  assert.deepEqual([beats, drawn], [[], [stopped]]);

  clock.hold(false);
  frame(50);
  assert.deepEqual([beats, drawn.at(-1)], [[], stopped + 50]);
  frame(60);
  assert.deepEqual(beats, [stopped + 110]);
});
