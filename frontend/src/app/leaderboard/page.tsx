"use client";

import { useEffect, useState } from "react";
import { Avatar } from "@/components/Avatar";
import { Shell, TopBar } from "@/components/Shell";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import type { LeaderboardRow, LeaderboardView } from "@/lib/types";

export default function LeaderboardPage() {
  const player = useSession((s) => s.player);
  const [scope, setScope] = useState("weekly");
  const [board, setBoard] = useState<LeaderboardView | null>(null);

  useEffect(() => {
    if (!player) return;
    api.leaderboard(scope).then(setBoard).catch(() => undefined);
  }, [scope, player]);

  const top = board?.rows.slice(0, 3) ?? [];
  const rest = board?.rows.slice(3) ?? [];

  return (
    <Shell hud>
      <TopBar eyebrow="Our people play further" title="Leaderboard" />
      <div className="wood-tile grid grid-cols-3 gap-1 p-1" role="tablist">
        {[
          ["weekly", "This week"],
          ["season", "Season"],
          ["alltime", "All-time"],
        ].map(([k, l]) => (
          <button key={k} role="tab" aria-selected={scope === k} onClick={() => setScope(k)} className={`heading rounded-xl py-2 text-sm transition ${scope === k ? "bg-gradient-to-b from-cream to-[#e6d6ad] text-wood-dark shadow-[0_3px_0_#8a5529]" : "text-cream/80"}`}>
            {l}
          </button>
        ))}
      </div>
      <p className="mt-2 text-center text-xs text-muted">
        Ranked by <b className="text-soft">Round Points</b> earned in play · {board?.period ?? "…"}. Game Coins never count.
      </p>

      {top.length > 0 && (
        <section className="mt-6 flex items-end justify-center gap-2" aria-label="Top three">
          {[top[1], top[0], top[2]].map((r, i) => (r ? <Podium key={r.playerId} row={r} place={[2, 1, 3][i]} me={r.playerId === player?.id} /> : <div key={i} className="w-24" />))}
        </section>
      )}

      {board?.me && board.me.rank > (board?.rows.length ?? 0) && (
        <div className="panel flat mt-4 flex items-center gap-3 p-3 !shadow-[0_0_0_2px_#2ed38f]">
          <span className="heading w-10 text-center text-xl text-yellow">#{board.me.rank}</span>
          <Avatar id={board.me.avatarId} name={board.me.displayName} size={38} />
          <div className="heading flex-1">You</div>
          <div className="heading text-lg text-yellow">{board.me.roundPoints} RP</div>
        </div>
      )}

      <ol className="stagger mt-3 space-y-2">
        {rest.map((r) => (
          <li key={r.playerId} className={`panel flat flex items-center gap-3 p-3 ${r.playerId === player?.id ? "!shadow-[0_0_0_2px_#2ed38f]" : ""}`}>
            <span className="heading w-10 text-center text-lg text-cream/70">#{r.rank}</span>
            <Avatar id={r.avatarId} name={r.displayName} size={38} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-black">{r.displayName}</div>
              <div className="text-[11px] text-muted">
                {r.wins} wins · 🔥 {r.winStreak}
              </div>
            </div>
            <div className="heading flex items-center gap-1 text-lg text-yellow">
              <i className="star" style={{ ["--s" as string]: "1rem" }} /> {r.roundPoints}
            </div>
          </li>
        ))}
      </ol>
      {board && board.rows.length === 0 && (
        <div className="panel mt-6 p-6 text-center">
          <div className="text-5xl">🏆</div>
          <p className="heading mt-2 text-lg">The board is empty</p>
          <p className="text-sm text-muted">Win a round to claim the crown this period.</p>
        </div>
      )}
      <p className="marker mt-6 text-center text-sm text-cream/60">Good game, bigger stories</p>
    </Shell>
  );
}

function Podium({ row, place, me }: { row: LeaderboardRow; place: number; me: boolean }) {
  const h = place === 1 ? "h-36" : place === 2 ? "h-28" : "h-24";
  const tone = place === 1 ? "from-[#ffe27a] to-[#b07f12]" : place === 2 ? "from-[#dfe6f5] to-[#7a8aa8]" : "from-[#e8a26a] to-[#8a4f20]";
  return (
    <div className="anim-bounce-in flex w-[6.4rem] flex-col items-center" style={{ animationDelay: `${(3 - place) * 120}ms` }}>
      {place === 1 && <span className="anim-float text-3xl">👑</span>}
      <Avatar id={row.avatarId} name={row.displayName} size={place === 1 ? 70 : 56} ring={me ? "#2ed38f" : place === 1 ? "#f6c744" : "#fff9ee"} />
      <span className="mt-1 w-full truncate text-center text-xs font-black">{me ? "You" : row.displayName}</span>
      <span className="heading text-sm text-yellow">{row.roundPoints} RP</span>
      <div className={`relative mt-1 flex w-full ${h} items-start justify-center rounded-t-2xl bg-gradient-to-b ${tone} pt-2 shadow-[inset_0_2px_0_rgba(255,255,255,.5),0_8px_20px_rgba(0,0,0,.5)]`} style={{ transform: "perspective(400px) rotateX(8deg)" }}>
        <span className="title-3d digits text-5xl">{place}</span>
      </div>
    </div>
  );
}
