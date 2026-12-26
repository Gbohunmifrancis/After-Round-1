// What Vatar's worlds ask of this side of the game (docs/vatar.md): who may frame it, no device data, their look, and their pause.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { load, openPage } from "./browser.mjs";

/** The addresses in Vatar's documentation ("Let the world frame your game"), as of December 2026. */
const DOCS = [
  "https://vatarverse.com",
  "https://www.vatarverse.com",
  "https://lagoslife.app",
  "https://www.lagoslife.app",
  "https://naijalife.app",
  "https://www.naijalife.app",
  "https://lagoslife.eliysites.com",
];
const WORLD = ["https://lagoslife.app"];

test("every address Vatar shows games from may frame this one", async () => {
  const { VATAR_WORLDS, frameAncestors } = await load("lib/vatar-worlds.ts");
  assert.deepEqual([...VATAR_WORLDS].sort(), [...DOCS].sort());
  for (const world of DOCS) assert.ok(frameAncestors().split(" ").includes(world), world);
  assert.ok(frameAncestors().startsWith("'self' "));
});

test("inside another site's frame no page gets Cloudflare's visitor counter; our own site keeps it", async () => {
  // Web Analytics is on for afterround1.tech: Cloudflare adds its script to every page on the way out, unless the page says no-transform.
  const { default: config } = await import("../next.config.ts");
  const rules = (await config.headers()).filter((r) => r.headers.some((h) => /no-transform/.test(h.value)));
  const says = (r) => r.headers.map((h) => `${h.key}: ${h.value}`);
  const framed = rules.find((r) => r.has?.some((h) => h.type === "header" && h.key === "sec-fetch-dest" && h.value === "iframe"));
  assert.equal(framed?.source, "/:path*");
  assert.match(says(framed).join(), /^Cache-Control: public, .*no-transform$/);
  // Browsers that don't say what a page is for: at least the address the worlds open.
  const entry = rules.find((r) => !r.has);
  assert.equal(entry?.source, "/lagos");
  assert.deepEqual(says(entry), says(framed));
  assert.equal(rules.length, 2);
});

test("the hosting keeps no record of single requests, which would hold players' addresses, browsers and towns", () => {
  for (const file of ["../wrangler.jsonc", "../../backend/cloudflare/wrangler.jsonc"]) {
    const text = readFileSync(new URL(file, import.meta.url), "utf8");
    const { observability } = JSON.parse(text.replace(/^\s*\/\/.*$/gm, "").replace(/,(\s*[}\]])/g, "$1"));
    assert.equal(observability.enabled, true, `${file}: the server's own notes about faults stay`);
    assert.equal(observability.logs?.invocation_logs, false, file);
    assert.notEqual(observability.traces?.enabled, true, file);
  }
});

test("the game knows it is in a Vatar world, whichever of its addresses is around it", async () => {
  for (const world of DOCS) {
    openPage({ framedBy: [world] });
    assert.equal((await load("lib/host.ts")).inVatar(), true, world);
  }
  openPage({ framedBy: ["https://example.com"], path: "/lagos" });
  assert.equal((await load("lib/host.ts")).inVatar(), false);
  openPage({ path: "/lagos" });
  assert.equal((await load("lib/host.ts")).inVatar(), false);
});

test("where the browser doesn't say who frames the page, the game's address for Vatar does", async () => {
  const page = openPage({ framedBy: WORLD, lists: false, path: "/lagos" });
  const host = await load("lib/host.ts");
  assert.equal(host.inVatar(), true);
  page.location.pathname = "/shop";
  assert.equal(host.inVatar(), true);
  // A reload on another page of the same visit.
  openPage({ framedBy: WORLD, lists: false, path: "/shop", after: page });
  assert.equal((await load("lib/host.ts")).inVatar(), true);

  const blocked = openPage({ framedBy: WORLD, lists: false, path: "/lagos", storage: false });
  const other = await load("lib/host.ts");
  assert.equal(other.inVatar(), true);
  blocked.location.pathname = "/shop";
  assert.equal(other.inVatar(), true);
});

test("no device id, cookie or fingerprint in a Vatar world; as before on our own site", async () => {
  let page = openPage({ framedBy: WORLD });
  let device = await load("lib/device.ts");
  assert.equal(device.deviceId(), null);
  assert.equal(device.fingerprint(), null);
  assert.deepEqual(await device.deviceHeaders(), {});
  assert.equal(page.localStorage.length, 0);
  assert.deepEqual(page.cookies, []);

  page = openPage();
  device = await load("lib/device.ts");
  const headers = await device.deviceHeaders();
  assert.match(headers["x-device-id"], /^d_[0-9a-f]{32}$/);
  assert.match(headers["x-device-fp"], /^[0-9a-f]{64}$/);
  assert.equal(page.localStorage.getItem("ar1-device-id"), headers["x-device-id"]);
});

/** The game in a world's frame, with a stand-in for Vatar's SDK; `world` calls what the SDK would call. */
async function openInWorld({ theme = "dark" } = {}) {
  const page = openPage({ framedBy: WORLD, path: "/lagos" });
  const calls = {};
  const keep = (name) => (fn) => {
    calls[name] = fn;
    return () => undefined;
  };
  page.window.Vatar = {
    init: async () => ({ player: { id: "t_1", name: "Ada", avatar: null }, session: "signed", mode: "test", theme }),
    purchases: async () => [],
    submitScore: async (n) => ({ best: n, accepted: true }),
    onPurchase: keep("purchase"),
    onPause: keep("pause"),
    onResume: keep("resume"),
    onTheme: keep("theme"),
  };
  page.answers["/auth/vatar"] = {
    accessToken: "access",
    accessTokenExpiresAt: new Date(Date.now() + 1_800_000).toISOString(),
    refreshToken: "refresh",
    player: { id: "p1", displayName: "Ada" },
    balance: { roundPoints: 0 },
    account: { role: "player", lagosLife: true, lagosLifeId: "test:t_1" },
  };
  page.answers["/me/anything"] = {};
  const game = await load("lib/vatar.ts", "lib/http.ts", "lib/sound.ts");
  await game.startVatar();
  return { page, game, world: calls };
}

test("signing in there sends Vatar's session and nothing about the device, and neither does any later call", async () => {
  const { page, game } = await openInWorld();
  const [signIn] = page.requests;
  assert.equal(signIn.path, "/api/v1/auth/vatar");
  assert.deepEqual(signIn.body, { session: "signed" });
  await game.authFetch(`${game.API_URL}/api/v1/me/anything`);
  assert.equal(page.requests.length, 2);
  for (const r of page.requests) assert.deepEqual(Object.keys(r.headers).filter((h) => h.startsWith("x-device")), [], r.path);
});

test("after a reload there, a call that comes before the sign-in waits for it instead of failing", async () => {
  const page = openPage({ framedBy: WORLD, path: "/shop" });
  page.answers["/me/anything"] = { mine: true };
  const game = await load("lib/http.ts", "lib/session.ts");
  const answer = game.authFetch(`${game.API_URL}/api/v1/me/anything`);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(page.requests.length, 0);
  game.useSession.setState({ token: "access", accessTokenExpiresAt: new Date(Date.now() + 1_800_000).toISOString(), refreshToken: "refresh" });
  assert.deepEqual(await (await answer).json(), { mine: true });
  assert.deepEqual(page.requests.map((r) => r.headers.authorization), ["Bearer access"]);

  // On our own site nobody signs in by themselves: a signed-out call goes out as it is.
  const site = openPage({ path: "/shop" });
  const own = await load("lib/http.ts");
  assert.equal((await own.authFetch(`${own.API_URL}/api/v1/me/anything`)).status, 404);
  assert.equal(site.requests[0].headers.authorization, undefined);
});

test("the game takes the world's look, dark or light, and follows a change", async () => {
  const { page, world } = await openInWorld({ theme: "light" });
  assert.equal(page.root.dataset.world, "light");
  world.theme("dark");
  assert.equal(page.root.dataset.world, "dark");
});

test("a pause of the world stops the sound and everything that moves, until it goes on", async () => {
  const { page, game, world } = await openInWorld();
  const held = [];
  game.sound.hold = (on) => held.push(on);
  world.pause();
  assert.equal(game.useVatar.getState().paused, true);
  assert.ok("paused" in page.root.dataset);
  world.resume();
  assert.equal(game.useVatar.getState().paused, false);
  assert.ok(!("paused" in page.root.dataset));
  assert.deepEqual(held, [true, false]);
});

/** An error of Vatar's own script: its message is only "Vatar: " and the code, and a code it doesn't know comes as "error". */
const refusal = (code) => Object.assign(new Error(`Vatar: ${code}`), { code });

test("a player never reads the raw words of Vatar's script, whatever goes wrong there", async () => {
  const codes = ["timeout", "rate_limited", "busy", "payment_failed", "not_for_sale", "owned", "off", "signed_out", "too_soon", "bad_request", "error", "friendly_only", "limit", "not_found", "not_open", "not_multiplayer", "not_available", "not_framed"];
  for (const code of codes) {
    const page = openPage({ framedBy: WORLD, path: "/lagos" });
    const no = async () => {
      throw refusal(code);
    };
    page.window.Vatar = { init: no, purchase: no };
    const game = await load("lib/vatar.ts");
    await assert.rejects(game.startVatar());
    const told = [game.useVatar.getState().error, game.matchErrorMessage(refusal(code)), await game.buyVatarPack("coins_600").catch((e) => e.message)];
    for (const text of told) {
      assert.match(text, /^[A-Z].{12,}\.$/, `${code}: ${text}`);
      assert.doesNotMatch(text, /vatar|_/i, `${code}: ${text}`);
    }
  }
  // Closing a sheet is no error; the words of our own server stay as they are.
  const { ApiError, matchErrorMessage } = await load("lib/vatar.ts", "lib/http.ts");
  assert.equal(matchErrorMessage(refusal("cancelled")), null);
  assert.equal(matchErrorMessage(new ApiError("FORBIDDEN", "You're not seated in this match.", 403)), "You're not seated in this match.");
});

test("a world that is slow to answer can be asked again; only outside of one does the game say where to open it", async () => {
  // The script says "not_framed" for both: nobody around us, and nobody answered within ten seconds.
  const start = async (page) => {
    page.window.Vatar = {
      init: async () => {
        throw refusal("not_framed");
      },
    };
    const game = await load("lib/vatar.ts");
    await assert.rejects(game.startVatar());
    return [game.useVatar.getState().error, game.OPEN_THERE];
  };
  const [slow, there] = await start(openPage({ framedBy: WORLD, path: "/lagos" }));
  assert.notEqual(slow, there);
  assert.match(slow, /try again/i);
  const [outside, open] = await start(openPage({ path: "/lagos" }));
  assert.equal(outside, open);
});

test("matches that the world hasn't switched on for this game aren't offered; a hiccup doesn't hide them", async () => {
  openPage({ framedBy: WORLD });
  const { matchesClosed } = await load("lib/vatar.ts");
  // Until they are allowed the world says not_available, which its script passes on as "error".
  for (const code of ["not_available", "error", "not_multiplayer", "off"]) assert.equal(matchesClosed(refusal(code)), true, code);
  for (const code of ["timeout", "rate_limited", "busy", "not_framed"]) assert.equal(matchesClosed(refusal(code)), false, code);
  assert.equal(matchesClosed(new Error("Couldn't connect.")), false);
});

test("a match whose other player isn't there yet is asked for again, however often the world tells about it", async () => {
  openPage({ framedBy: WORLD });
  const { worldTable } = await load("lib/world-table.ts");
  const asked = [];
  const told = [];
  const table = worldTable(
    {
      play: async (id) => {
        asked.push(id);
        if (asked.length < 3) throw Object.assign(new Error("Waiting for Bayo to open the game."), { code: "LAGOS_PLAYER_NOT_READY" });
        return { matchId: "ours" };
      },
      starting: (on) => told.push(`starting ${on}`),
      seated: (id) => told.push(`seated ${id}`),
      failed: (why) => told.push(`failed ${why}`),
    },
    20,
  );
  table.tell({ id: "m_1", status: "open" });
  assert.deepEqual(asked, []);
  // onUpdate comes with a new object each time, also when nothing changed.
  for (let i = 0; i < 12; i++) {
    table.tell({ id: "m_1", status: "playing" });
    await new Promise((r) => setTimeout(r, 8));
  }
  assert.deepEqual(asked, ["m_1", "m_1", "m_1"]);
  assert.deepEqual(told, ["starting true", "seated ours"]);
});

test("a match that can't be played is told once, and nothing is asked after the page is left", async () => {
  openPage({ framedBy: WORLD });
  const { worldTable } = await load("lib/world-table.ts");
  const told = [];
  let answer = { code: "FORBIDDEN", message: "You're not seated in this match." };
  let asked = 0;
  const on = {
    play: async () => {
      asked++;
      throw Object.assign(new Error(answer.message), { code: answer.code });
    },
    starting: (yes) => told.push(yes),
    seated: () => assert.fail("nobody was seated"),
    failed: (why) => told.push(why),
  };
  const table = worldTable(on, 10);
  for (let i = 0; i < 4; i++) {
    table.tell({ id: "m_2", status: "playing" });
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.equal(asked, 1);
  assert.deepEqual(told, [true, false, "You're not seated in this match."]);

  answer = { code: "NETWORK", message: "Offline" };
  asked = 0;
  const left = worldTable(on, 10);
  left.tell({ id: "m_3", status: "playing" });
  await new Promise((r) => setTimeout(r, 5));
  left.stop();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(asked, 1);
});
