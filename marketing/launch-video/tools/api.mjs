// Thin client for the After Round 1 REST API (used to seed believable data and to play the parts of matches that are not filmed).
export const API = process.env.AR1_API ?? "http://127.0.0.1:5098";
const V1 = `${API}/api/v1`;
export const ADMIN = { email: process.env.AR1_ADMIN_EMAIL ?? "admin@afterround1.local", password: process.env.AR1_ADMIN_PASSWORD ?? "change-me-dev-admin" };
export const PASSWORD = "LaunchVideo#2026";

export class ApiError extends Error {
  constructor(status, body, path) {
    super(`${status} ${path}: ${typeof body === "string" ? body : JSON.stringify(body).slice(0, 300)}`);
    this.status = status;
    this.body = body;
  }
}

export async function call(method, path, body, token) {
  const res = await fetch(V1 + path, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = text;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {}
  if (!res.ok) throw new ApiError(res.status, data, path);
  return data;
}

export const login = (email, password = PASSWORD) => call("POST", "/auth/login", { email, password });

/** Sign in, or create the account first. */
export async function account({ email, username, displayName, avatarId }) {
  try {
    return await login(email);
  } catch (e) {
    if (e.status !== 401 && e.status !== 400 && e.status !== 404) throw e;
  }
  return call("POST", "/auth/register", { email, password: PASSWORD, username, displayName, avatarId, acceptTerms: true });
}

export const admin = () => login(ADMIN.email, ADMIN.password);

/** Admin gifts (they arrive as in-app notices, like a real gift). */
export const giftCoins = (adminToken, playerId, amount, reason) => call("POST", `/admin/players/${playerId}/coins`, { amount, reason, idempotencyKey: `lv:${playerId}:${reason}:${amount}` }, adminToken);
export const giftItem = (adminToken, playerId, itemId, reason = "Launch crew") => call("POST", `/admin/players/${playerId}/items`, { itemId, reason, idempotencyKey: `lv:${playerId}:${itemId}` }, adminToken);
export const ackNotices = async (token) => {
  const list = await call("GET", "/me/notices", undefined, token);
  const ids = (list ?? []).map((n) => n.id).filter(Boolean);
  if (ids.length) await call("POST", "/me/notices/ack", { ids }, token).catch(() => undefined);
  return ids.length;
};

export const me = (token) => call("GET", "/me", undefined, token);
export const equip = (token, itemId) => call("POST", "/shop/equip", { itemId }, token);
export const catalog = (token) => call("GET", "/shop/catalog", undefined, token);
export const story = (token) => call("GET", "/story", undefined, token);
export const chooseClan = (token, clanId) => call("POST", "/story/clan", { clanId }, token);
export const prologueSeen = (token) => call("POST", "/story/prologue-seen", undefined, token);
export const startLevel = (token, levelId) => call("POST", `/story/levels/${levelId}/start`, undefined, token);
export const computerMatch = (token, difficulty = "Chill", scoreTarget = 3) => call("POST", "/matches/computer", { difficulty, scoreTarget, auction: false }, token);
export const envelope = (token, matchId) => call("GET", `/matches/${matchId}`, undefined, token);
export const selectTarget = (token, roundId, target) => call("POST", `/rounds/${roundId}/target`, { target, clientActionId: `lv-t-${Date.now()}` }, token);
export const selectFinger = (token, roundId, value) => call("POST", `/rounds/${roundId}/finger`, { value, clientActionId: `lv-f-${Date.now()}` }, token);
export const lockRound = (token, roundId) => call("POST", `/rounds/${roundId}/lock`, { clientActionId: `lv-l-${Date.now()}` }, token);
export const pressDuel = (token, matchId, duelId) => call("POST", `/matches/${matchId}/duel/press`, { duelId, clientActionId: `lv-p-${Date.now()}` }, token);
export const daily = (token) => call("GET", "/rewards/daily", undefined, token);
export const claimDaily = (token) => call("POST", "/rewards/daily/claim", undefined, token);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Same triangle wave as the server (Rules/SlapDuel.cs). */
export function gaugePosition(t, startsAt, period) {
  const phase = (Math.max(0, t - startsAt) / period) % 2;
  return phase < 1 ? phase : 2 - phase;
}

/** Server ms at which my needle crosses the centre of the green zone, at least `minMs` into the live window. */
export function perfectAt(duel, role, minMs = 700) {
  const period = role === "slapper" ? duel.slapperPeriodMs : duel.defenderPeriodMs;
  const z = duel.zoneCenter;
  const hits = [];
  for (let k = 0; k < 8; k++) hits.push((2 * k + z) * period, (2 * k + 2 - z) * period);
  const e = hits.sort((a, b) => a - b).find((x) => x >= minMs && x <= duel.windowMs - 120) ?? hits.find((x) => x <= duel.windowMs - 50);
  return duel.startsAtMs + e;
}

/** Busy-waits the last few ms so a press lands on the exact server millisecond (same host, same clock). */
export async function at(epochMs) {
  const wait = epochMs - Date.now() - 25;
  if (wait > 0) await sleep(wait);
  while (Date.now() < epochMs) {}
}

/**
 * Plays a computer/story match through the REST API until it completes (or `until(env)` says stop). Picks a target its finger can make
 * with one of the opponent's legal fingers; in a duel it presses at the centre of the green (Perfect) when it is the slapper and also
 * tries its best as the defender. Returns the final envelope.
 */
export async function autoplay(token, matchId, { until, log = () => {}, aim = "smart", fingerFor } = {}) {
  let acted = new Set();
  for (;;) {
    const env = await envelope(token, matchId);
    const m = env.match;
    if (until?.(env)) return env;
    if (m.phase === "Completed" || m.phase === "Abandoned") return env;
    const meId = m.players.find((p) => !p.isBot && env.mine)?.playerId ?? m.players.find((p) => !p.isBot)?.playerId;
    const key = `${m.roundIndex}:${m.phase}`;
    if (m.phase === "TargetSelection" && !acted.has(key) && m.roundId && m.snapshot && !m.targetLocked.includes(meId)) {
      acted.add(key);
      const myLegal = m.snapshot.playerFingers[meId]?.legalValues ?? [0, 1, 2, 3, 4, 5];
      const opp = m.players.find((p) => p.playerId !== meId && p.active);
      const oppLegal = (opp && m.snapshot.playerFingers[opp.playerId]?.legalValues) ?? [0, 1, 2, 3, 4, 5];
      const free = m.snapshot.targets.filter((t) => t.status === "Reachable").map((t) => t.target);
      let best = null;
      for (const T of free) {
        let ways = 0;
        for (const f of myLegal) if (oppLegal.includes(T - f)) ways++;
        const score = ways + Math.random() * 0.5;
        if (!best || score > best.score) best = { T, score };
      }
      if (best) {
        await selectTarget(token, m.roundId, best.T).catch((e) => log(`target: ${e.message}`));
        await lockRound(token, m.roundId).catch((e) => log(`lock: ${e.message}`));
        log(`round ${m.roundIndex}: target ${best.T}`);
      }
    } else if (m.phase === "FingerSelection" && !acted.has(key) && m.roundId && !m.fingerLocked.includes(meId)) {
      acted.add(key);
      const T = env.mine?.target ?? m.selectedTargets[meId];
      const myLegal = m.snapshot?.playerFingers[meId]?.legalValues ?? [0, 1, 2, 3, 4, 5];
      const opp = m.players.find((p) => p.playerId !== meId && p.active);
      const oppLegal = (opp && m.snapshot?.playerFingers[opp.playerId]?.legalValues) ?? [0, 1, 2, 3, 4, 5];
      const U = opp ? m.selectedTargets[opp.playerId] : null;
      let f = fingerFor?.(env);
      if (f == null) {
        const opts = myLegal.map((g) => ({ g, mine: oppLegal.includes(T - g) ? 1 : 0, theirs: U != null && oppLegal.includes(U - g) ? 1 : 0, r: Math.random() }));
        opts.sort((a, b) => b.mine - b.theirs - (a.mine - a.theirs) || a.r - b.r);
        f = opts[0].g;
      }
      await selectFinger(token, m.roundId, f).catch((e) => log(`finger: ${e.message}`));
      await lockRound(token, m.roundId).catch((e) => log(`lock: ${e.message}`));
    } else if (m.phase === "SlapDuel" && m.duel && !acted.has(`duel:${m.duel.duelId}`)) {
      const d = m.duel;
      const role = d.slapperId === meId ? "slapper" : d.defenderId === meId ? "defender" : null;
      if (role && d.status !== "Resolved") {
        acted.add(`duel:${d.duelId}`);
        // Server time ≈ local time here (same host); correct by the reported serverNowMs anyway.
        const skew = d.serverNowMs - Date.now();
        const t = perfectAt(d, role, 400) - skew;
        await at(t);
        await pressDuel(token, matchId, d.duelId).catch((e) => log(`press: ${e.message}`));
      }
    }
    await sleep(120);
  }
}
