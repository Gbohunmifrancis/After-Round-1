// What goes out with the pages (next.config.ts and proxy.ts), asked the way Next.js answers a request.
import assert from "node:assert/strict";
import { test } from "node:test";
import { unstable_doesMiddlewareMatch, unstable_getResponseFromNextConfig } from "next/experimental/testing/server.js";
import { NextRequest } from "next/server.js";
import { load } from "./browser.mjs";

const { default: nextConfig } = await import("../next.config.ts");
/** The headers next.config.ts gives a page. */
const sent = async (path, headers = {}) => (await unstable_getResponseFromNextConfig({ url: `https://afterround1.tech${path}`, headers, nextConfig })).headers;

test("admin pages take their policy from proxy.ts alone", async () => {
  // When both set the same header, Next.js' own server keeps the proxy's and OpenNext on Cloudflare the one from next.config.ts, which
  // would let any script run there. So next.config.ts must not have a say.
  const { proxy, config } = await load("proxy.ts");
  for (const path of ["/admin", "/admin/errors", "/admin/players/1"]) {
    assert.equal((await sent(path)).get("content-security-policy"), null, path);
    assert.equal((await sent(path)).get("x-frame-options"), "DENY", path);
    assert.ok(unstable_doesMiddlewareMatch({ config, nextConfig, url: path }), path);
  }
  process.env.NODE_ENV = "production"; // The development server needs looser rules for its hot reload.
  const policy = proxy(new NextRequest("https://afterround1.tech/admin")).headers.get("content-security-policy");
  assert.match(policy, /script-src 'self' 'nonce-[^']+' 'strict-dynamic';/);
  assert.match(policy, /frame-ancestors 'none'/);
});

test("every other page says who may frame it", async () => {
  const { frameAncestors } = await load("lib/vatar-worlds.ts");
  for (const path of ["/", "/lagos", "/shop", "/play/game/1", "/administrator"]) {
    const headers = await sent(path);
    assert.equal(headers.get("content-security-policy"), `frame-ancestors ${frameAncestors()}; base-uri 'self'; object-src 'none'; form-action 'self'`, path);
    assert.equal(headers.get("x-frame-options"), null, path);
    assert.equal(headers.get("x-content-type-options"), "nosniff", path);
  }
});

test("inside another site's frame no page gets Cloudflare's visitor counter; our own site keeps it", async () => {
  // Web Analytics is on for afterround1.tech: Cloudflare adds its script to every page on the way out, unless the page says no-transform.
  for (const path of ["/", "/lagos", "/shop"]) assert.match((await sent(path, { "sec-fetch-dest": "iframe" })).get("cache-control") ?? "", /^public, .*no-transform$/, path);
  // Browsers that don't say what they fetch a page for: at least the address the worlds open.
  assert.match((await sent("/lagos")).get("cache-control") ?? "", /no-transform$/);
  for (const path of ["/", "/shop"]) assert.equal((await sent(path, { "sec-fetch-dest": "document" })).get("cache-control"), null, path);
});
