// node tools/director.test.mjs — runs the scripted demo and a bot duel against a fake clock and checks the event stream.
import assert from "node:assert/strict";
import { bus } from "../src/bus.js";
import { Director, DEMO_SCRIPT } from "../src/director.js";

let now = 0;
let timers = [];
const clock = {
  reducedMotion: false,
  now: () => now,
  after(ms, fn) { const t = { at: now + ms, fn, c: false }; timers.push(t); return () => (t.c = true); },
  setReducedMotion() {},
};
function advance(ms) {
  const end = now + ms;
  for (;;) {
    const due = timers.filter((t) => !t.c && t.at <= end).sort((a, b) => a.at - b.at)[0];
    if (!due) break;
    now = due.at; due.c = true; due.fn();
  }
  now = end;
}
const log = [];
bus.on("*", ({ type, payload }) => log.push({ type, t: now, ...(payload || {}) }));
const d = new Director({ bus, clock });
d.boot();
d.runDemo({ holdMs: 1000 });
advance(60000);
const resolved = log.filter((e) => e.type === "duel:resolved").map((e) => e.result.outcome);
assert.deepEqual(resolved, ["Hit", "Dodged", "Glancing", "Hit"], "demo outcomes");
assert.ok(log.some((e) => e.type === "duel:demoDone"));
const ratings = log.filter((e) => e.type === "duel:beat" && e.name === "stamp").map((e) => e.rating);
console.log("demo outcomes", resolved.join(", "), "| stamps", ratings.join(", "));
const coins = log.filter((e) => e.type === "duel:beat" && e.name === "coins").map((e) => e.amount);
console.log("coins beats", coins.join(", "), "| balance", d.balance);
// impact lands at resolve + 220
const res = log.filter((e) => e.type === "duel:phase" && e.phase === "resolve").map((e) => e.t);
const imp = log.filter((e) => e.type === "duel:beat" && e.name === "impact").map((e) => e.t);
res.forEach((t, i) => assert.equal(imp[i] - t, 220));
// bot duel, human never presses → defender (you) frozen → Hit if bot pressed
log.length = 0;
d.setConfig({ youAre: "defender", bot: "oga" });
bus.emit("ui:start");
advance(8000);
const r = log.find((e) => e.type === "duel:resolved");
assert.equal(r.result.defender.rating, "Frozen");
console.log("bot duel:", r.result.outcome, r.result.slapper.rating, "debit", r.money.debit);
// human slapper presses at live start + 400
log.length = 0;
d.setConfig({ youAre: "slapper" });
bus.emit("ui:next");
advance(1200 + 400);
bus.emit("ui:press");
bus.emit("ui:press"); // second press ignored
advance(6000);
const presses = log.filter((e) => e.type === "duel:press" && e.who === "you");
assert.equal(presses.length, 1);
const r2 = log.find((e) => e.type === "duel:resolved");
console.log("human slap:", r2.result.outcome, r2.result.slapper.rating, r2.result.slapper.accuracy.toFixed(2));
console.log("director: all checks passed");
