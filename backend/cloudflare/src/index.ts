import { Container, ContainerProxy, getContainer, type OutboundHandlerContext } from "@cloudflare/containers";

/**
 * The After Round 1 API (backend/src/AfterRound1.Api) on Cloudflare Containers. README.md in this folder explains the setup.
 *
 * One instance on purpose: SignalR connections, rooms, matchmaking and the server-owned game timers live in that process's
 * memory, so every request has to reach the same container. PostgreSQL and Redis run inside it (container/start.sh); the
 * database lives on in R2 (the BACKUPS bucket), saved through this Worker every couple of minutes and on shutdown.
 */

// The container's own address for backups (container/start.sh). Its requests never leave Cloudflare: the outbound handler
// below answers them from the Worker, which holds the R2 binding, so the container needs no R2 keys.
const BACKUP_HOST = "r2-backup.internal";
const BACKUP_NAMES = new Set(["db", "uploads"]);
const OWNER_KEY = "owner";

interface Env {
  API: DurableObjectNamespace<ApiContainer>;
  BACKUPS: R2Bucket;
  [setting: string]: unknown;
}

// Every string binding (wrangler vars and secrets) reaches the container as an environment variable, so any API setting is
// `wrangler secret put <Name>` (or a var in wrangler.jsonc) and a deploy.
function containerEnvironment(env: Env): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    if (typeof value === "string") vars[name] = value;
  }
  vars.BACKUP_URL = `http://${BACKUP_HOST}`;
  return vars;
}

/**
 * Backups, from the container:
 *   GET /db, GET /uploads    the latest copy (404 when there is none yet). Makes the calling instance the owner.
 *   PUT /db, PUT /uploads    saves a new copy; only the owner may (409 otherwise). The first database copy of each day is
 *                            also kept as db/daily/YYYY-MM-DD.dump.
 * `?instance=` is the id container/start.sh draws at each start.
 */
async function backupStore(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const name = url.pathname.replace(/^\/+/, "");
  const instance = url.searchParams.get("instance") ?? "";
  if (!BACKUP_NAMES.has(name) || !/^[0-9a-f-]{36}$/.test(instance)) return new Response("not found", { status: 404 });
  const key = name === "db" ? "db/latest.dump" : "uploads/latest.tar.gz";

  if (request.method === "GET") {
    await env.BACKUPS.put(OWNER_KEY, instance);
    const object = await env.BACKUPS.get(key);
    if (object === null) return new Response("no backup yet", { status: 404 });
    return new Response(object.body, { headers: { "Content-Length": String(object.size) } });
  }

  if (request.method === "PUT") {
    const owner = await (await env.BACKUPS.get(OWNER_KEY))?.text();
    if (owner !== instance) {
      console.warn(`backup of ${name} from instance ${instance} refused: ${owner ?? "nobody"} restored last`);
      return new Response("another instance owns the backup", { status: 409 });
    }
    const length = Number(request.headers.get("Content-Length"));
    if (!request.body || !Number.isFinite(length) || length <= 0) return new Response("empty body", { status: 400 });

    const meta = { customMetadata: { instance, savedAt: new Date().toISOString() } };
    const daily = name === "db" ? `db/daily/${new Date().toISOString().slice(0, 10)}.dump` : null;
    const needDaily = daily !== null && (await env.BACKUPS.head(daily)) === null;
    if (needDaily) {
      const [a, b] = request.body.tee();
      await Promise.all([
        env.BACKUPS.put(key, fixed(a, length), meta),
        env.BACKUPS.put(daily, fixed(b, length), meta),
      ]);
    } else {
      await env.BACKUPS.put(key, fixed(request.body, length), meta);
    }
    return new Response("saved");
  }

  return new Response("method not allowed", { status: 405 });
}

function fixed(body: ReadableStream, length: number): ReadableStream {
  const stream = new FixedLengthStream(length);
  void body.pipeTo(stream.writable);
  return stream.readable;
}

export class ApiContainer extends Container<Env> {
  defaultPort = 8080;
  // The cron below calls every few minutes, so this only matters if the cron stops.
  sleepAfter = "2h";

  constructor(ctx: DurableObjectState<{}>, env: Env) {
    super(ctx, env);
    this.envVars = containerEnvironment(env);
  }

  // A start restores the database from R2 and runs migrations before the API listens, which takes longer than the
  // library's 20 s default, so wait up to STARTUP_TIMEOUT_MS for the port. Once it answers, requests go straight through.
  private ready = false;

  override async fetch(request: Request): Promise<Response> {
    if (!this.ready) {
      await this.startAndWaitForPorts(this.defaultPort, { portReadyTimeoutMS: STARTUP_TIMEOUT_MS, instanceGetTimeoutMS: 60_000 });
      this.ready = true;
    }
    return super.fetch(request);
  }

  override onStop(): void {
    this.ready = false;
  }

  override onError(error: unknown): unknown {
    console.error("API container error", error);
    throw error;
  }
}

// Assigned, not declared as a static class field: a field definition bypasses the library's static setter, which is what
// registers the handler for ContainerProxy (requests would then go to the internet and fail).
ApiContainer.outboundByHost = {
  [BACKUP_HOST]: (request: Request, env: unknown, _ctx: OutboundHandlerContext) => backupStore(request, env as Env),
};

const STARTUP_TIMEOUT_MS = 10 * 60_000;

function api(env: Env) {
  return getContainer(env.API);
}

export { ContainerProxy };

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    // The API believes exactly one X-Forwarded-For hop (ForwardLimit = 1): set it from Cloudflare's view of the caller and
    // drop whatever the client sent, since rate limits, sign-in back-off and bans key on it.
    const headers = new Headers(request.headers);
    headers.set("X-Forwarded-For", request.headers.get("CF-Connecting-IP") ?? "");
    headers.set("X-Forwarded-Proto", "https");
    return api(env).fetch(new Request(request, { headers }));
  },

  // Keeps the single instance running (and starts it again after a deploy or a crash), so game timers, background jobs and
  // backups keep going when nobody is playing.
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      api(env)
        .fetch(new Request("https://api.internal/health"))
        .then((response) => {
          if (!response.ok) console.error(`API health check answered ${response.status}`);
        }),
    );
  },
} satisfies ExportedHandler<Env>;
