"use client";

import { useEffect, useState } from "react";
import { Avatar } from "@/components/Avatar";
import { Shell, TopBar } from "@/components/Shell";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import type { LeaderboardView } from "@/lib/types";

export default function LeaderboardPage() {
  const player = useSession((s) => s.player);
  const [scope, setScope] = useState("weekly");
  const [board, setBoard] = useState<LeaderboardView | null>(null);

  useEffect(() => {
    if (!player) return;
    api.leaderboard(scope).then(setBoard).catch(() => undefined);
  }, [scope, player]);

  return (
    <Shell>
      <TopBar title="Leaderboard" />
      <div className="flex gap-2" role="tablist">
        {["weekly", "season", "alltime"].map((s) => (
          <button key={s} role="tab" aria-selected={scope === s} className={`chip ${scope === s ? "!bg-green !text-ink" : ""}`} onClick={() => setScope(s)}>
            {s === "alltime" ? "All-time" : s[0].toUpperCase() + s.slice(1)}
          </button>
        ))}
      </div>
      <p className="mt-2 text-xs text-muted">
        Ranked by <b className="text-soft">Round Points</b> earned in play ({board?.period ?? "…"}). Game Coins never count.
      </p>
      {board?.me && (
        <div className="card mt-3 flex items-center gap-3 p-3 !border-green-glow/60">
          <span className="display w-8 text-center text-xl text-yellow">#{board.me.rank}</span>
          <Avatar id={board.me.avatarId} name={board.me.displayName} size={36} />
          <div className="flex-1 text-sm font-bold">You</div>
          <div className="display text-lg text-yellow">{board.me.roundPoints} RP</div>
        </div>
      )}
      <ol className="mt-3 space-y-2">
        {board?.rows.map((r) => (
          <li key={r.playerId} className={`card flex items-center gap-3 p-3 ${r.rank <= 3 ? "!border-yellow/50" : ""}`}>
            <span className="display w-8 text-center text-xl">{r.rank === 1 ? "👑" : r.rank <= 3 ? "🏅" : `#${r.rank}`}</span>
            <Avatar id={r.avatarId} name={r.displayName} size={36} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-bold">{r.displayName}</div>
              <div className="text-[11px] text-muted">
                {r.wins} wins · 🔥 {r.winStreak}
              </div>
            </div>
            <div className="display text-lg text-yellow">{r.roundPoints}</div>
          </li>
        ))}
        {board && board.rows.length === 0 && <li className="card p-4 text-sm text-muted">No points yet this period. Win a round to get on the board.</li>}
      </ol>
    </Shell>
  );
}
