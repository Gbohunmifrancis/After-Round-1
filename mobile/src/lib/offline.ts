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
  db.runSync("INSERT OR IGNORE INTO pending_matches (id, payload, won, ended_at) VALUES (?, ?, ?, ?)", s.id, JSON.stringify(payload), won, s.endedAt);
  db.runSync("INSERT OR IGNORE INTO match_history (id, won, me, bot, difficulty, ended_at, status) VALUES (?, ?, ?, ?, ?, ?, 'pending')", s.id, won, s.me, s.bot, s.difficulty, s.endedAt);
  useSync.setState({ pending: countPending() });
  void syncNow();
}

let running: Promise<void> | null = null;

/** Sends the queue (50 at a time). Does nothing offline or signed out; safe to call any time. */
export function syncNow(): Promise<void> {
  running ??= (async () => {
    try {
      while (useSession.getState().refreshToken && useNet.getState().online) {
        const matches = pendingPayloads();
        if (!matches.length) break;
        const r = await gameApi.syncOfflineMatches(matches);
        applyResults(r.results);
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
  return db.getAllSync<{ payload: string }>("SELECT payload FROM pending_matches ORDER BY ended_at LIMIT 50").map((r) => JSON.parse(r.payload));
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
