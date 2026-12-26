// What the page says before somebody leaves a match (src/lib/leave.ts): the truth about the result and about a stake.
import assert from "node:assert/strict";
import { test } from "node:test";
import { leaveMessage } from "../src/lib/leave.ts";

const staked = { stake: 500, pot: 1000, winnerTakes: 950, mode: "live" };

test("before the first round is decided a 1 v 1 is called off, and stakes go back", () => {
  assert.equal(leaveMessage({ history: [] }), "No round is decided yet, so the match is called off: nobody wins or loses anything.");
  assert.equal(
    leaveMessage({ history: [], lagosStake: staked }),
    "No round is decided yet, so the match is called off: nobody wins or loses anything. Every stake goes back.",
  );
});

test("after that leaving is losing, and the stake with it", () => {
  assert.equal(leaveMessage({ history: [{}] }), "You'll forfeit it: it counts as a loss.");
  assert.equal(leaveMessage({ history: [{}], lagosStake: staked }), "You'll forfeit it: it counts as a loss, and your stake goes to the winner.");
  assert.equal(leaveMessage({ history: [{}], lagosStake: { ...staked, stake: 0 } }), "You'll forfeit it: it counts as a loss.");
});

test("a table of three or four plays on without whoever leaves", () => {
  assert.equal(leaveMessage({ history: [], format: "FixedRounds", lagosStake: staked }), "You'll forfeit it: it counts as a loss, and your stake goes to the winner.");
});
