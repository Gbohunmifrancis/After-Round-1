// Cloudflare build (npm run cf:build), between `next build` and the OpenNext bundling: the proxy's trace
// (.next/server/middleware.js.nft.json) lists only @opentelemetry/api's CommonJS build, but OpenNext bundles the proxy with
// esbuild, which picks the package's ES module build ("module" field) and fails when it isn't there. Sentry installs the package,
// so OpenNext's own fallback (alias to Next's compiled copy) doesn't apply. Adds the ES module build's files to the trace, and to
// the standalone output OpenNext copies them from.
import { cpSync, existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
const trace = path.join(root, ".next/server/middleware.js.nft.json");
const esm = path.join(root, "node_modules/@opentelemetry/api/build/esm");
if (!existsSync(trace) || !existsSync(esm)) {
  console.log("cf-middleware-trace: nothing to do");
  process.exit(0);
}

const files = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else files.push(p);
  }
};
walk(esm);

const nft = JSON.parse(readFileSync(trace, "utf8"));
const base = path.dirname(trace);
const listed = new Set(nft.files);
let added = 0;
for (const f of files) {
  const rel = path.relative(base, f).split(path.sep).join("/");
  if (!listed.has(rel)) {
    nft.files.push(rel);
    added++;
  }
}
writeFileSync(trace, JSON.stringify(nft));
const standalone = path.join(root, ".next/standalone/node_modules/@opentelemetry/api/build/esm");
if (existsSync(path.dirname(standalone))) cpSync(esm, standalone, { recursive: true });
console.log(`cf-middleware-trace: added ${added} @opentelemetry/api ES module files to the proxy's trace`);
