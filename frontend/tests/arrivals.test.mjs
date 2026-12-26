// Who gets into the "just came online" popup (src/lib/arrivals.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { toAnnounce } from "../src/lib/arrivals.ts";

const people = (...names) => ({ players: names.map((n) => ({ playerId: `plr_${n}`, displayName: n, username: n, avatarId: "a" })), more: 0 });
const names = (list) => list.map((p) => p.displayName);
const nobody = () => false;

test("nobody is told that they themselves just came online", () => {
  assert.deepEqual(names(toAnnounce(people("tolu"), "plr_tolu", nobody)), []);
});

test("who came online in the same moment is still announced", () => {
  assert.deepEqual(names(toAnnounce(people("ada", "tolu", "ben"), "plr_tolu", nobody)), ["ada", "ben"]);
});

test("a friend whose own popup is up isn't announced a second time", () => {
  assert.deepEqual(names(toAnnounce(people("ada", "ben"), "plr_tolu", (id) => id === "plr_ada")), ["ben"]);
});

test("before the player is known everybody is announced", () => {
  assert.deepEqual(names(toAnnounce(people("ada"), undefined, nobody)), ["ada"]);
});
