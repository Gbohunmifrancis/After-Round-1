import * as SQLite from "expo-sqlite";
import { create } from "zustand";
import type { MatchState } from "@/game/match";
import { gameApi } from "@/shared/game-api";
import { useSession } from "@/shared/session";
import { useNet } from "./net";

/**
 * Matches against the computer played with no connection. Each finished match is saved here first, then synced whenever the phone is
 * online and signed in (POST /me/offline-matches: the server replays every drop and pays the usual computer-match rewards, daily caps
 * apply). Synced, duplicate and rejected matches leave the queue; a failed send stays for next time.
 */

const db = SQLite.openDatabaseSync("ar1.db");
db.execSync(`
  CREATE TABLE IF NOT EXISTS pending_matches (
    id TEXT PRIMARY KEY NOT NULL,
    payload TEXT NOT NULL,
    won INTEGER NOT NULL,
    ended_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS match_history (
    id TEXT PRIMARY KEY NOT NULL,
    won INTEGER NOT NULL,
    me INTEGER NOT NULL,
    bot INTEGER NOT NULL,
    difficulty TEXT NOT NULL,
    ended_at TEXT NOT NULL,
    status TEXT NOT NULL,
    rewards TEXT
  );
`);

// Whose match it is: matches played while signed in only ever sync to that account (null: played signed out, synced by whoever
// signs in next, as before). Added to older installs' tables here.
try {
  db.execSync("ALTER TABLE pending_matches ADD COLUMN owner TEXT");
} catch {
  /* already there */
}

function countPending(): number {
  return db.getFirstSync<{ n: number }>("SELECT COUNT(*) AS n FROM pending_matches")?.n ?? 0;
}

type SyncState = { pending: number; lastResult: string | null };
export const useSync = create<SyncState>(() => ({ pending: countPending(), lastResult: null }));

/** Saves a finished match (and its history row) to the queue. */
export function saveMatch(s: MatchState): void {
  if (s.phase !== "done" || !s.endedAt) return;
  const payload = { clientMatchId: s.id, scoreTarget: s.scoreTarget, difficulty: s.difficulty, startedAt: s.startedAt, endedAt: s.endedAt, drops: s.drops };
  const won = s.me > s.bot ? 1 : 0;
  db.runSync("INSERT OR IGNORE INTO pending_matches (id, payload, won, ended_at, owner) VALUES (?, ?, ?, ?, ?)", s.id, JSON.stringify(payload), won, s.endedAt, useSession.getState().player?.id ?? null);
  db.runSync("INSERT OR IGNORE INTO match_history (id, won, me, bot, difficulty, ended_at, status) VALUES (?, ?, ?, ?, ?, ?, 'pending')", s.id, won, s.me, s.bot, s.difficulty, s.endedAt);
  useSync.setState({ pending: countPending() });
  void syncNow();
}

let running: Promise<void> | null = null;

/** Sends the queue (50 at a time). Does nothing offline or signed out; safe to call any time. */
export function syncNow(): Promise<void> {
  running ??= (async () => {
    try {
      // At most a few batches per run, so an answer that leaves rows behind can never spin in a tight loop.
      for (let batch = 0; batch < 10 && useSession.getState().refreshToken && useNet.getState().online; batch++) {
        const me = useSession.getState().player?.id ?? null;
        const rows = pendingRows(me);
        if (!rows.length) break;
        let r;
        try {
          r = await gameApi.syncOfflineMatches(rows.map((x) => x.payload));
        } catch (e) {
          const status = (e as { status?: number } | null)?.status ?? 0;
          // The server refused the batch itself (not offline, not busy): set it aside so newer matches still sync.
          if (status >= 400 && status < 500 && status !== 401 && status !== 408 && status !== 429) {
            setAside(rows.map((x) => x.id));
            continue;
          }
          throw e;
        }
        applyResults(r.results);
        // Anything sent that came back without a result is set aside too (it would otherwise be sent again and again).
        const answered = new Set(r.results.map((x) => x.clientMatchId));
        setAside(rows.map((x) => x.id).filter((id) => !answered.has(id)));
        useSession.getState().setBalance(r.balance);
        useSession.getState().setPlayer(r.player);
      }
    } catch {
      /* offline or the server is busy: the queue stays and is retried */
    } finally {
      running = null;
    }
  })();
  return running;
}

/** Syncs whenever the connection comes back, the app returns to the front, or someone signs in. */
export function startOfflineSync(): () => void {
  const a = useNet.subscribe((n, prev) => {
    if (n.epoch !== prev.epoch || (n.online && !prev.online)) void syncNow();
  });
  const b = useSession.subscribe((x, prev) => {
    if (x.refreshToken && !prev.refreshToken) void syncNow();
  });
  void syncNow();
  return () => {
    a();
    b();
  };
}

/** Up to 50 queued matches, oldest first, as the API expects them. */
export function pendingPayloads(): unknown[] {
  return pendingRows(useSession.getState().player?.id ?? null).map((r) => r.payload);
}

/** This account's queued matches (and ones played signed out), oldest first; unreadable rows are set aside. */
function pendingRows(playerId: string | null): { id: string; payload: unknown }[] {
  const rows = db.getAllSync<{ id: string; payload: string }>(
    "SELECT id, payload FROM pending_matches WHERE owner IS NULL OR owner = ? ORDER BY ended_at LIMIT 50",
    playerId ?? "",
  );
  const out: { id: string; payload: unknown }[] = [];
  for (const r of rows) {
    try {
      out.push({ id: r.id, payload: JSON.parse(r.payload) });
    } catch {
      setAside([r.id]);
    }
  }
  return out;
}

/** Takes matches the server won't take out of the queue (marked rejected in the history). */
function setAside(ids: string[]): void {
  for (const id of ids) {
    db.runSync("DELETE FROM pending_matches WHERE id = ?", id);
    db.runSync("UPDATE match_history SET status = 'rejected' WHERE id = ? AND status = 'pending'", id);
  }
  if (ids.length) useSync.setState({ pending: countPending() });
}

type Result = { clientMatchId: string; status: string; rewards: { currency: string; amount: number }[] };

/** The page's sync results: synced, duplicate and rejected matches all leave the queue. */
export function applyResults(results: Result[]): void {
  let coins = 0;
  for (const r of results) {
    db.runSync("DELETE FROM pending_matches WHERE id = ?", r.clientMatchId);
    db.runSync("UPDATE match_history SET status = ?, rewards = ? WHERE id = ?", r.status, JSON.stringify(r.rewards), r.clientMatchId);
    coins += r.rewards.filter((x) => x.currency === "GameCoins").reduce((a, x) => a + x.amount, 0);
  }
  useSync.setState({
    pending: countPending(),
    lastResult: `${results.length} offline match${results.length === 1 ? "" : "es"} synced${coins ? ` · +${coins} coins` : ""}`,
  });
}

export type HistoryRow = { id: string; won: number; me: number; bot: number; difficulty: string; ended_at: string; status: string; rewards: string | null };

export function history(limit = 30): HistoryRow[] {
  return db.getAllSync<HistoryRow>("SELECT * FROM match_history ORDER BY ended_at DESC LIMIT ?", limit);
}
