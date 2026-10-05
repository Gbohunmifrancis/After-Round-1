"use client";

import { useEffect, useState } from "react";
import { Icon } from "@/components/Icon";
import { PlayerRow, mergePresence, useChallenge } from "@/components/Players";
import { Shell, TopBar } from "@/components/Shell";
import { gameApi, type DirectoryStatus } from "@/lib/game-api";
import { useLobbyEvents, type LobbyTopic, type PresenceBatch } from "@/lib/realtime";
import { useSession } from "@/lib/session";
import type { PresenceView } from "@/lib/types";

const FILTERS: { id: DirectoryStatus; label: string }[] = [
  { id: "online", label: "Online" },
  { id: "InMatch", label: "In a match" },
  { id: "all", label: "Everyone" },
];
const PAGE = 30;
/** The list follows presence live while this page is open. */
const LOBBY_TOPICS: LobbyTopic[] = ["presence"];

/** Everyone who plays (people and the bot characters), with live presence. Challenge anyone; watch live matches. */
export default function PlayersPage() {
  const me = useSession((s) => s.player);
  const [filter, setFilter] = useState<DirectoryStatus>("online");
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [list, setList] = useState<{ key: string; players: PresenceView[]; total: number; online: number } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const { challenge, sent, busy } = useChallenge();
  const key = `${filter}|${query}`;

  useEffect(() => {
    const id = setTimeout(() => setQuery(q.trim()), 300);
    return () => clearTimeout(id);
  }, [q]);

  useEffect(() => {
    if (!me) return;
    let alive = true;
    gameApi
      .directory({ q: query || undefined, status: filter, take: PAGE })
      .then((d) => alive && setList({ key, players: d.players, total: d.total, online: d.online }))
      .catch(() => alive && setList({ key, players: [], total: 0, online: 0 }));
    return () => {
      alive = false;
    };
  }, [me, filter, query, key]);

  useLobbyEvents(
    (type, payload) => {
      if (type !== "PresenceBatch") return;
      const batch = payload as PresenceBatch;
      setList((cur) => {
        if (!cur) return cur;
        let next = cur;
        // Oldest change first, so the most recent ends up on top (as single updates used to).
        for (const p of [...batch.players].reverse()) {
          if (p.playerId === me?.id) continue;
          const matches = !query || p.displayName.toLowerCase().includes(query.toLowerCase()) || (p.username ?? "").toLowerCase().includes(query.toLowerCase().replace(/^@/, ""));
          const fits = filter === "all" || (filter === "online" ? p.status !== "Offline" : p.status === filter);
          const had = next.players.some((x) => x.playerId === p.playerId);
          if (!matches || (!fits && !had)) continue;
          const players = fits ? mergePresence(next.players, p) : next.players.filter((x) => x.playerId !== p.playerId);
          const wasOnline = next.players.find((x) => x.playerId === p.playerId)?.status;
          const online = next.online + (p.status !== "Offline" && (!wasOnline || wasOnline === "Offline") ? 1 : 0) - (p.status === "Offline" && wasOnline && wasOnline !== "Offline" ? 1 : 0);
          next = { ...next, players, online: Math.max(0, online) };
        }
        // Unfiltered, the server's count is exact (it includes this player; the directory leaves them out).
        if (!query && filter !== "InMatch") next = { ...next, online: Math.max(0, batch.online - 1) };
        return next;
      });
    },
    LOBBY_TOPICS,
  );

  async function more() {
    if (!list) return;
    setLoadingMore(true);
    try {
      const d = await gameApi.directory({ q: query || undefined, status: filter, skip: list.players.length, take: PAGE });
      setList((cur) => (cur ? { ...cur, players: [...cur.players, ...d.players.filter((p) => !cur.players.some((x) => x.playerId === p.playerId))], total: d.total } : cur));
    } finally {
      setLoadingMore(false);
    }
  }

  const current = list && list.key === key ? list : null;
  const people = current?.players.filter((p) => !p.isBot) ?? [];
  const bots = current?.players.filter((p) => p.isBot) ?? [];

  return (
    <Shell hud>
      <TopBar eyebrow="Who's around" title="Players" back="/" />
      <div className="relative">
        <Icon name="search" size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted" />
        <input className="field !pl-11" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a name or @username" aria-label="Search players" autoCapitalize="none" spellCheck={false} />
      </div>
      <div className="wood-tile mt-3 grid grid-cols-3 gap-1 p-1" role="tablist" aria-label="Filter">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            role="tab"
            aria-selected={filter === f.id}
            onClick={() => setFilter(f.id)}
            className={`heading rounded-xl py-2 text-sm transition ${filter === f.id ? "bg-gradient-to-b from-cream to-[#e6d6ad] text-wood-dark shadow-[0_3px_0_#8a5529]" : "text-cream/80"}`}
          >
            {f.label}
          </button>
        ))}
      </div>
      <p className="mt-2 flex items-center justify-center gap-2 text-xs font-bold text-muted">
        <span className="h-2.5 w-2.5 rounded-full bg-green-glow shadow-[0_0_8px_#2ed38f]" aria-hidden /> {current ? `${current.online} online · ${current.total} ${filter === "all" ? "players" : "shown"}` : "Looking around…"}
      </p>

      {people.length > 0 && (
        <section className="mt-4">
          <h2 className="eyebrow mb-2">People</h2>
          <ul className="stagger space-y-2">
            {people.map((p) => (
              <PlayerRow key={p.playerId} p={p} me={me?.id} onChallenge={challenge} note={sent[p.playerId]} busy={busy === p.playerId} />
            ))}
          </ul>
        </section>
      )}
      {bots.length > 0 && (
        <section className="mt-5">
          <h2 className="eyebrow mb-2">Characters · always ready</h2>
          <ul className="stagger space-y-2">
            {bots.map((p) => (
              <PlayerRow key={p.playerId} p={p} me={me?.id} onChallenge={challenge} note={sent[p.playerId]} busy={busy === p.playerId} />
            ))}
          </ul>
        </section>
      )}
      {current && people.length === 0 && bots.length === 0 && (
        <div className="panel mt-6 p-6 text-center">
          <div className="text-5xl" aria-hidden>
            👀
          </div>
          <p className="heading mt-2 text-lg">{query ? "Nobody by that name" : filter === "InMatch" ? "No matches running" : "Nobody here yet"}</p>
          <p className="text-sm text-muted">{filter === "online" ? "Try Everyone, or start a room and share the code." : "Try another filter."}</p>
        </div>
      )}
      {current && current.players.length < current.total && (
        <button className="btn3d dark mt-4 w-full" onClick={more} disabled={loadingMore}>
          {loadingMore ? "Loading…" : `Show more (${current.total - current.players.length})`}
        </button>
      )}
      <p className="marker mt-6 text-center text-sm text-cream/60">Everybody gathers</p>
    </Shell>
  );
}
