"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { LagosCrownBanner, useLagosCrown } from "@/components/LagosCrown";
import { LagosLifeTag } from "@/components/LagosLifeBrand";
import { Avatar } from "@/components/Avatar";
import { Icon } from "@/components/Icon";
import { Shell, TopBar } from "@/components/Shell";
import { gameApi } from "@/lib/game-api";
import { useLobbyEvents, type LobbyTopic } from "@/lib/realtime";
import { useIsGuest, useSession } from "@/lib/session";
import type { LeaderboardRow, LeaderboardView } from "@/lib/types";
import { useInVatar } from "@/lib/vatar";
import { LoadError } from "@/components/LoadError";
import { fmtInt } from "@/lib/format";

/** Scopes as the server names them (the "leaderboard:{scope}" topics push "weekly", "season" and "all-time"). */
const SCOPES = [
  ["weekly", "This week"],
  ["season", "Season"],
  ["all-time", "All-time"],
] as const;

/** Inside Lagos Life: its own weekly board (the Crown of Lagos race) comes first. */
const LAGOS = "lagos";

export default function LeaderboardPage() {
  return (
    <Suspense fallback={null}>
      <Leaderboard />
    </Suspense>
  );
}

function Leaderboard() {
  const player = useSession((s) => s.player);
  const balance = useSession((s) => s.balance);
  const guest = useIsGuest();
  const vatar = useInVatar();
  const params = useSearchParams();
  const [picked, setScope] = useState<string | null>(null);
  const scope = picked ?? (vatar && params.get("tab") !== "weekly" ? LAGOS : "weekly");
  const tabs = vatar ? ([[LAGOS, "Lagos Life"], ...SCOPES] as const) : SCOPES;
  const crown = useLagosCrown(vatar);
  const [boards, setBoards] = useState<Record<string, LeaderboardView>>({});
  const [pulse, setPulse] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const board = boards[scope] ?? null;

  // The board comes 50 at a time; ranks are global, so the next page starts after the last rank shown.
  const loadMore = () => {
    if (!board || loadingMore) return;
    const at = board.rows.at(-1)?.rank ?? 0;
    setLoadingMore(true);
    const key = scope;
    (scope === LAGOS ? gameApi.leaderboard("weekly", at, LAGOS) : gameApi.leaderboard(scope, at))
      .then((b) =>
        setBoards((all) => {
          const prev = all[key];
          if (!prev) return all;
          const seen = new Set(prev.rows.map((r) => r.playerId));
          return { ...all, [key]: { ...prev, rows: [...prev.rows, ...b.rows.filter((r) => !seen.has(r.playerId))], hasMore: b.hasMore } };
        }),
      )
      .catch(() => undefined)
      .finally(() => setLoadingMore(false));
  };

  useEffect(() => {
    if (!player) return;
    (scope === LAGOS ? gameApi.leaderboard("weekly", 0, LAGOS) : gameApi.leaderboard(scope))
      .then((b) => {
        setFailed(null);
        setBoards((all) => ({ ...all, [scope]: b }));
      })
      .catch(() => setFailed(scope));
  }, [scope, player, attempt]);

  // Live: while a tab is open the server pushes that board when it changes after matches (bots included). Pushed boards carry no "me" row.
  const topics = useMemo<LobbyTopic[]>(() => (scope === LAGOS ? [] : [`leaderboard:${scope as "weekly" | "season" | "all-time"}`]), [scope]);
  useLobbyEvents((type, payload) => {
    if (type !== "LeaderboardUpdated") return;
    const b = payload as LeaderboardView;
    setBoards((all) => {
      const prev = all[b.scope];
      const me = b.rows.find((r) => r.playerId === player?.id) ?? (prev?.me && !b.rows.some((r) => r.playerId === prev.me!.playerId) ? prev.me : null);
      // A push carries only the first page: keep the extra pages already loaded below it.
      const seen = new Set(b.rows.map((r) => r.playerId));
      const lastRank = b.rows.at(-1)?.rank ?? 0;
      const extra = (prev?.rows ?? []).filter((r) => r.rank > lastRank && !seen.has(r.playerId));
      return { ...all, [b.scope]: { ...b, rows: [...b.rows, ...extra], hasMore: extra.length ? prev?.hasMore : b.hasMore, me } };
    });
    if (b.scope === scope) setPulse((n) => n + 1);
  }, topics);

  const top = board?.rows.slice(0, 3) ?? [];
  const rest = board?.rows.slice(3) ?? [];

  return (
    <Shell hud>
      <TopBar eyebrow="Our people play further" title="Leaderboard" />
      <div className={`wood-tile grid ${tabs.length === 4 ? "grid-cols-4" : "grid-cols-3"} gap-1 p-1`} role="tablist">
        {tabs.map(([k, l]) => (
          <button key={k} role="tab" aria-selected={scope === k} onClick={() => setScope(k)} className={`heading rounded-xl py-2 text-sm transition ${scope === k ? "bg-gradient-to-b from-cream to-[#e6d6ad] text-wood-dark shadow-[0_3px_0_#8a5529]" : "text-cream/80"}`}>
            {k === LAGOS ? <LagosLifeTag label="Lagos" size={14} className="justify-center" /> : l}
          </button>
        ))}
      </div>
      {scope === LAGOS && <LagosCrownBanner crown={crown} />}
      {scope === LAGOS ? (
        <p className="mt-2 text-center text-xs text-muted">
          Lagos Life players only · Round Points from matches against real players · {board?.period ?? "…"}
        </p>
      ) : (
      <p className="mt-2 flex flex-wrap items-center justify-center gap-x-2 text-center text-xs text-muted">
        <span key={pulse} className={`chip !py-0.5 !text-green-glow ${pulse ? "anim-pop" : ""}`}>
          <span className="h-2 w-2 animate-pulse rounded-full bg-green-glow shadow-[0_0_6px_#2ed38f]" aria-hidden /> Live
        </span>
        <span>
          Ranked by <b className="text-soft">Round Points</b> earned in play · {board?.period ?? "…"}. Bots rank too. Game Coins never count.
        </span>
      </p>
      )}

      {!board && failed === scope && <LoadError what="the leaderboard" onRetry={() => setAttempt((n) => n + 1)} className="mt-6" />}

      {top.length > 0 && (
        <section className="mt-6 flex items-end justify-center gap-2" aria-label="Top three">
          {[top[1], top[0], top[2]].map((r, i) => (r ? <Podium key={r.playerId} row={r} place={[2, 1, 3][i]} me={r.playerId === player?.id} /> : <div key={i} className="w-24" />))}
        </section>
      )}

      {guest && (
        <div className="panel flat mt-4 p-3 !shadow-[0_0_0_2px_#f6c744]">
          <div className="flex items-center gap-3">
            <span className="heading w-12 text-center text-xl text-yellow">{board?.me ? `#${board.me.rank}` : "—"}</span>
            <Avatar id={player?.avatarId ?? "avatar-1"} name={player?.displayName ?? "You"} size={38} />
            <div className="min-w-0 flex-1">
              <div className="heading truncate">You · guest</div>
              <div className="text-[11px] font-bold text-muted">{board?.me ? `You'd be #${board.me.rank} this period. Sign up and your points come with you.` : "Win rounds to earn Round Points. Guests aren't on the board."}</div>
            </div>
            <div className="heading text-lg text-yellow">{fmtInt(board?.me?.roundPoints ?? balance?.roundPoints)} RP</div>
          </div>
          <Link href="/login?mode=create&next=/leaderboard" className="btn3d sm mt-2 w-full" data-sfx="none">
            Sign up to claim your spot
          </Link>
        </div>
      )}

      {!guest && board?.me && board.me.rank > (board?.rows.length ?? 0) && (
        <div className="panel flat mt-4 flex items-center gap-3 p-3 !shadow-[0_0_0_2px_#2ed38f]">
          <span className="heading min-w-10 text-center text-xl tabular-nums text-yellow">#{fmtInt(board.me.rank)}</span>
          <Avatar id={board.me.avatarId} name={board.me.displayName} size={38} bot={board.me.isBot} />
          <div className="heading flex-1">You</div>
          <div className="heading text-lg text-yellow">{fmtInt(board.me.roundPoints)} RP</div>
        </div>
      )}

      <ol className="stagger mt-3 space-y-2">
        {rest.map((r) => (
          <li key={r.playerId} className={`panel flat flex items-center gap-3 p-3 ${r.playerId === player?.id ? "!shadow-[0_0_0_2px_#2ed38f]" : ""}`}>
            <span className="heading min-w-10 text-center text-lg tabular-nums text-cream/70">#{fmtInt(r.rank)}</span>
            <Avatar id={r.avatarId} name={r.displayName} size={38} bot={r.isBot} ring={r.isBot ? "#c79bff" : undefined} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-sm font-black">{r.playerId === player?.id ? "You" : r.displayName}</span>
                {r.isBot && <BotChip />}
              </div>
              <div className="truncate text-[11px] text-muted">
                {r.username ? `@${r.username} · ` : ""}
                {r.wins}W {r.losses ?? 0}L · 🔥 {r.winStreak}
                {(r.slapsLanded ?? 0) > 0 ? ` · 👋 ${r.slapsLanded}` : ""}
                {(r.slapCoinsWon ?? 0) > 0 ? ` · 🪙 +${r.slapCoinsWon}` : ""}
              </div>
            </div>
            <div className="heading flex items-center gap-1 text-lg text-yellow">
              <i className="star" style={{ ["--s" as string]: "1rem" }} /> {fmtInt(r.roundPoints)}
            </div>
          </li>
        ))}
      </ol>
      {board?.hasMore && (
        <button onClick={loadMore} disabled={loadingMore} className="btn3d dark sm mx-auto mt-4 flex">
          {loadingMore ? "Loading…" : "Show more"}
        </button>
      )}
      {board && board.rows.length === 0 && (
        <div className="panel mt-6 p-6 text-center">
          <div className="text-5xl">🏆</div>
          <p className="heading mt-2 text-lg">The board is empty</p>
          <p className="text-sm text-muted">{scope === LAGOS ? "Win a round against a real player to start the race for the crown." : "Win a round to claim the crown this period."}</p>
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
      <Avatar id={row.avatarId} name={row.displayName} size={place === 1 ? 70 : 56} bot={row.isBot} ring={me ? "#2ed38f" : row.isBot ? "#c79bff" : place === 1 ? "#f6c744" : "#fff9ee"} />
      <span className="mt-1 w-full truncate text-center text-xs font-black">{me ? "You" : row.displayName}</span>
      {row.isBot && <BotChip />}
      <span className="heading text-sm text-yellow">{fmtInt(row.roundPoints)} RP</span>
      <div className={`relative mt-1 flex w-full ${h} items-start justify-center rounded-t-2xl bg-gradient-to-b ${tone} pt-2 shadow-[inset_0_2px_0_rgba(255,255,255,.5),0_8px_20px_rgba(0,0,0,.5)]`} style={{ transform: "perspective(400px) rotateX(8deg)" }}>
        <span className="title-3d digits text-5xl">{place}</span>
      </div>
    </div>
  );
}

function BotChip() {
  return (
    <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-[#2a0b5c] px-1.5 text-[9px] font-black uppercase tracking-wider text-[#e7b6ff] shadow-[0_0_0_1px_#c79bff]">
      <Icon name="robot" size={10} /> Bot
    </span>
  );
}
