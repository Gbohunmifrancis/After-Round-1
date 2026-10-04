// node tools/rules.test.mjs — checks src/rules.js against the worked examples in BUILD.md §4.3.
import assert from "node:assert/strict";
import { applyCaps, accuracyAt, gaugePosition, mulberry32, pressTimeForAccuracy, ratingFor, resolveDuel, sampleBotPress, scorePress } from "../src/rules.js";

const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) < e, `${a} != ${b}`);
near(gaugePosition(0, 0), 0);
near(gaugePosition(450, 0), 0.5);
near(gaugePosition(900, 0), 1);
near(gaugePosition(1350, 0), 0.5);
near(gaugePosition(1800, 0), 0);
near(accuracyAt(0.5, 0.5), 1);
near(accuracyAt(0, 0.5), 0);
near(accuracyAt(1, 0.3), 0);
assert.equal(ratingFor(0.54, 0.5), "Perfect");
assert.equal(ratingFor(0.6, 0.5), "Great");
assert.equal(ratingFor(0.75, 0.5), "Good");
assert.equal(ratingFor(0.9, 0.5), "Weak");
assert.equal(ratingFor(null, 0.5), "Frozen");

// Worked examples (debit = round(20 × I × P ÷ G))
const ex = (I, P, G) => applyCaps(20 * I * P / G, { balance: 10000 }).debit;
assert.equal(ex(0.96, 1.42, 1.12), 24);
assert.equal(ex(0.55, 1.0, 1.5), 7);
assert.equal(ex(1.0, 1.55, 1.0), 31);
assert.equal(ex(0.35, 1.12, 1.12), 7);
assert.equal(applyCaps(80, { balance: 10000 }).debit, 60);
assert.equal(applyCaps(80, { balance: 10000 }).limitedBy, "perDuelCap");
assert.equal(applyCaps(30, { balance: 60 }).debit, 10);
assert.equal(applyCaps(30, { balance: 60 }).limitedBy, "protectedFloor");
assert.equal(applyCaps(30, { balance: 1000, lostToday: 290 }).debit, 10);
assert.equal(applyCaps(30, { balance: 1000, stakes: false }).debit, 0);
assert.equal(applyCaps(30, { balance: 1000, stakes: false }).wouldDebit, 30);

// pressTimeForAccuracy lands on the requested accuracy
const rng = mulberry32(7);
for (let i = 0; i < 500; i++) {
  const spec = { startsAt: 1000, periodMs: 900, windowMs: 2500, zoneCenter: 0.3 + rng() * 0.4, slapper: { power: 1 }, defender: { guard: 1 } };
  const target = rng();
  const nb = spec.startsAt + 250 + rng() * 500;
  const t = pressTimeForAccuracy(spec, target, nb, rng);
  assert.ok(t !== null && t >= nb && t <= spec.startsAt + spec.windowMs, `no time for ${target}`);
  near(scorePress(t, spec).accuracy, target, 1e-6);
}
// outcomes
const spec = { startsAt: 0, periodMs: 900, windowMs: 2500, zoneCenter: 0.5, slapper: { power: 1.42 }, defender: { guard: 1.12 } };
const at = (a) => pressTimeForAccuracy(spec, a, 250, () => 0.1);
assert.equal(resolveDuel(spec, at(0.96), at(0.71)).outcome, "Hit");
assert.equal(resolveDuel(spec, at(0.64), at(0.88)).outcome, "Dodged");
assert.equal(resolveDuel(spec, at(0.7), at(0.705)).outcome, "Glancing");
assert.equal(resolveDuel(spec, null, at(0.5)).outcome, "NoSlap");
assert.equal(resolveDuel(spec, at(0.5), null).outcome, "Hit");
const bot = sampleBotPress(spec, "oga", mulberry32(3));
assert.ok(bot.at >= 250);
console.log("rules: all checks passed");
