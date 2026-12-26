// What the container does when it is stopped (a deploy, maintenance of the host): whatever was written before has to be in the last save.
//
// Runs the real image against a stand-in for the Worker's backup store (src/index.ts), so it needs Docker. From backend/:
//   docker build -f cloudflare/container/Dockerfile -t ar1-api .
//   IMAGE=ar1-api node --test cloudflare/container/stop.test.mjs
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";

const IMAGE = process.env.IMAGE ?? "ar1-api";
const run = promisify(execFile);
const docker = async (...args) => (await run("docker", args, { maxBuffer: 1 << 26 })).stdout.trim();

/** The backup store: hands out nothing at first, keeps every copy it gets. `slow(n)` = how long the n-th copy of the database takes. */
async function openStore(slow = () => 0) {
  const saves = [];
  let asked = 0;
  const server = http.createServer(async (request, response) => {
    const name = new URL(request.url, "http://store").pathname.slice(1);
    if (request.method !== "PUT") return response.writeHead(404).end();
    const parts = [];
    for await (const part of request) parts.push(part);
    if (name === "db") {
      await sleep(slow(asked++));
      saves.push(Buffer.concat(parts));
    }
    response.end("saved");
  });
  await new Promise((done) => server.listen(0, "0.0.0.0", done));
  return { saves, asked: () => asked, port: server.address().port, close: () => server.close() };
}

async function startServer(t, store, everySeconds) {
  const name = `ar1-stop-${randomUUID().slice(0, 8)}`;
  t.after(async () => {
    store.close();
    await docker("rm", "-f", name).catch(() => {});
  });
  await docker("run", "-d", "--name", name, "--add-host", "r2-backup.internal:host-gateway", "-e", `BACKUP_URL=http://r2-backup.internal:${store.port}`,
    "-e", `BACKUP_INTERVAL_SECONDS=${everySeconds}`, "-e", "AUTH_SECRET=only-for-this-test-0123456789abcdef0123456789abcdef", IMAGE);
  const sql = (text) => docker("exec", name, "runuser", "-u", "postgres", "--", "psql", "-h", "127.0.0.1", "-d", "afterround1", "-v", "ON_ERROR_STOP=1", "-qtAc", text);
  for (let i = 0; ; i++) {
    const answer = await docker("exec", name, "curl", "-s", "--max-time", "5", "http://127.0.0.1:8080/health").catch(() => "");
    if (answer.includes('"status":"ok"')) break;
    if (i > 120) throw new Error(`the server did not start:\n${await docker("logs", name)}`);
    await sleep(500);
  }
  await sql("CREATE TABLE last_words (word text)");
  return { name, sql };
}

/** What stands in the table last_words of a saved copy. */
async function lastWords(copy) {
  const folder = await mkdtemp(join(tmpdir(), "ar1-stop-"));
  try {
    await writeFile(join(folder, "db.dump"), copy, { mode: 0o644 });
    const text = await docker("run", "--rm", "-v", `${folder}:/copy:ro`, "--entrypoint", "pg_restore", IMAGE, "-a", "-t", "last_words", "-f", "-", "/copy/db.dump");
    return text.split("\n").filter((line) => line.startsWith("word-"));
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

async function exitCode(name) {
  return Number(await Promise.race([docker("wait", name), sleep(60_000).then(() => { throw new Error("the server did not stop within a minute"); })]));
}

test("the stop signal reaches every process, as on Cloudflare: the last save has everything", async (t) => {
  const store = await openStore();
  const { name, sql } = await startServer(t, store, 3600);
  await sql("INSERT INTO last_words VALUES ('word-just-before-the-stop')");
  await docker("exec", name, "bash", "-c", "kill -TERM 1 -1");

  assert.equal(await exitCode(name), 0);
  assert.equal(store.saves.length, 1, `one save on stopping\n${await docker("logs", "--tail", "25", name)}`);
  assert.deepEqual(await lastWords(store.saves.at(-1)), ["word-just-before-the-stop"]);
});

test("only the main process gets the stop signal: the last save has everything", async (t) => {
  const store = await openStore();
  const { name, sql } = await startServer(t, store, 3600);
  await sql("INSERT INTO last_words VALUES ('word-just-before-the-stop')");
  await docker("kill", "--signal", "TERM", name);

  assert.equal(await exitCode(name), 0);
  assert.equal(store.saves.length, 1, "one save on stopping");
  assert.deepEqual(await lastWords(store.saves.at(-1)), ["word-just-before-the-stop"]);
});

test("the API ends by itself: what it had written is saved before the container leaves", async (t) => {
  const store = await openStore();
  const { name, sql } = await startServer(t, store, 3600);
  await sql("INSERT INTO last_words VALUES ('word-just-before-the-end')");
  await docker("exec", name, "pkill", "-KILL", "-f", "^dotnet /app/AfterRound1.Api.dll");

  assert.equal(await exitCode(name), 137, "the container passes on how the API ended");
  assert.equal(store.saves.length, 1, "one save at the end");
  assert.deepEqual(await lastWords(store.saves.at(-1)), ["word-just-before-the-end"]);
});

test("a stop in the middle of a regular save: the newest copy is stored last", async (t) => {
  const store = await openStore((n) => (n === 0 ? 6_000 : 0));
  const { name, sql } = await startServer(t, store, 5);
  await sql("INSERT INTO last_words VALUES ('word-early')");
  while (store.asked() === 0) await sleep(50);
  await sql("INSERT INTO last_words VALUES ('word-just-before-the-stop')");
  await docker("kill", "--signal", "TERM", name);

  assert.equal(await exitCode(name), 0);
  await sleep(4_000); // a copy still on its way would arrive now
  assert.ok((await lastWords(store.saves.at(-1))).includes("word-just-before-the-stop"), "the copy stored last is the newest one");
});
