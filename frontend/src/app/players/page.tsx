"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { Icon } from "@/components/Icon";
import { PlayerRow, PresenceAvatar, STATUS_LOOK, mergePresence, useChallenge } from "@/components/Players";
import { Shell, TopBar } from "@/components/Shell";
import { promptSignUp } from "@/components/Guest";
import { ApiError } from "@/lib/api";
import { gameApi, type FriendsView, type PlayerSearchHit } from "@/lib/game-api";
import { useLobbyEvents, type LobbyTopic, type PresenceBatch } from "@/lib/realtime";
import { sfx } from "@/lib/sound";
import { useIsGuest, useSession } from "@/lib/session";
import type { PresenceView } from "@/lib/types";
import { LoadError } from "@/components/LoadError";

type Tab = "online" | "friends" | "find";
const TABS: { id: Tab; label: string }[] = [
  { id: "online", label: "Online" },
  { id: "friends", label: "Friends" },
  { id: "find", label: "Find" },
];
/** A handful to choose from, never everyone. */
const ONLINE_TAKE = 20;
const LOBBY_TOPICS: LobbyTopic[] = ["presence"];

export default function PlayersPage() {
  return (
    <Suspense>
      <Players />
    </Suspense>
  );
}

/**
 * People to play with. Online: a few players who are online right now (people only; computer players are under Play). Friends: your
 * friends (online first) and friend requests. Find: search anyone by name or @username and add them.
 */
function Players() {
  const params = useSearchParams();
  const me = useSession((s) => s.player);
  const guest = useIsGuest();
  const [tab, setTab] = useState<Tab>(() => (params.get("tab") as Tab) ?? "online");
  const [online, setOnline] = useState<{ players: PresenceView[]; online: number } | null>(null);
  const [friends, setFriends] = useState<FriendsView | null>(null);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<{ q: string; list: PlayerSearchHit[] } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const { challenge, sent, busy } = useChallenge();

  // A failed load is said as such (not "nobody online"), with a retry.
  const [onlineFailed, setOnlineFailed] = useState(false);
  const loadOnline = useCallback(() => {
    gameApi
      .directory({ take: ONLINE_TAKE })
      .then((d) => {
        setOnlineFailed(false);
        setOnline({ players: d.players.filter((p) => !p.isBot), online: d.online });
      })
      .catch(() => setOnlineFailed(true));
  }, []);
  const loadFriends = useCallback(() => {
    gameApi.friends().then(setFriends).catch(() => setFriends({ friends: [], incoming: [], outgoing: [] }));
  }, []);

  useEffect(() => {
    if (!me) return;
    loadOnline();
    loadFriends();
  }, [me, loadOnline, loadFriends]);

  useEffect(() => {
    const term = q.trim();
    if (term.replace(/^@/, "").length < 2) return;
    let alive = true;
    const id = setTimeout(() => {
      gameApi
        .searchPlayers(term)
        .then((list) => alive && setHits({ q: term, list }))
        .catch(() => alive && setHits({ q: term, list: [] }));
    }, 300);
    return () => {
      alive = false;
      clearTimeout(id);
    };
  }, [q]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(t);
  }, [toast]);

  useLobbyEvents((type, payload) => {
    if (type === "PresenceBatch") {
      const batch = payload as PresenceBatch;
      setOnline((cur) => {
        if (!cur) return cur;
        let players = cur.players;
        for (const p of [...batch.players].reverse()) {
          if (p.playerId === me?.id || p.isBot) continue;
          const had = players.some((x) => x.playerId === p.playerId);
          // Keep the list short: new arrivals only join while there's room.
          if (!had && (p.status === "Offline" || players.length >= ONLINE_TAKE)) continue;
          players = mergePresence(players, p, false);
        }
        return { players, online: Math.max(0, batch.online - 1) };
      });
      setFriends((cur) => {
        if (!cur) return cur;
        let list = cur.friends;
        for (const p of batch.players) if (list.some((f) => f.playerId === p.playerId)) list = list.map((f) => (f.playerId === p.playerId ? p : f));
        return { ...cur, friends: list };
      });
    }
    if (type === "FriendRequest" || type === "FriendAccepted") loadFriends();
  }, LOBBY_TOPICS);

  async function act(playerId: string, run: () => Promise<FriendsView>, done: string) {
    if (guest) return promptSignUp("add friends");
    setBusyId(playerId);
    try {
      const next = await run();
      setFriends(next);
      sfx("notify");
      setToast(done);
      // Refresh relations in the search results.
      setHits((cur) =>
        cur
          ? {
              ...cur,
              list: cur.list.map((h) =>
                h.player.playerId !== playerId
                  ? h
                  : {
                      ...h,
                      relation: next.friends.some((f) => f.playerId === playerId) ? "friend" : next.outgoing.some((o) => o.player.playerId === playerId) ? "outgoing" : next.incoming.some((i) => i.player.playerId === playerId) ? "incoming" : "none",
                    },
              ),
            }
          : cur,
      );
    } catch (e) {
      sfx("error");
      setToast(e instanceof ApiError ? e.message : "That didn't work. Try again.");
    } finally {
      setBusyId(null);
    }
  }

  const add = (p: PresenceView) => act(p.playerId, () => gameApi.addFriend(p.playerId), `Friend request sent to ${p.displayName}`);
  const accept = (id: string, p: PresenceView) => act(p.playerId, () => gameApi.acceptFriend(id), `You and ${p.displayName} are friends`);
  const decline = (id: string, p: PresenceView) => act(p.playerId, () => gameApi.declineFriend(id), "Request declined");
  const remove = (p: PresenceView, cancel = false) => act(p.playerId, () => gameApi.removeFriend(p.playerId), cancel ? "Request cancelled" : `${p.displayName} removed from friends`);

  const friendIds = new Set(friends?.friends.map((f) => f.playerId) ?? []);
  const onlineFriends = friends?.friends.filter((f) => f.status !== "Offline") ?? [];
  const term = q.trim();
  const shownHits = hits && hits.q === term ? hits.list : null;

  return (
    <Shell hud>
      <TopBar eyebrow="Your people" title="Players" />
      <div className="wood-tile grid grid-cols-3 gap-1 p-1" role="tablist" aria-label="Players">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`heading relative rounded-xl py-2 text-sm transition ${tab === t.id ? "bg-gradient-to-b from-cream to-[#e6d6ad] text-wood-dark shadow-[0_3px_0_#8a5529]" : "text-cream/80"}`}
          >
            {t.label}
            {t.id === "friends" && (friends?.incoming.length ?? 0) > 0 && (
              <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-coral px-1 text-[11px] font-black text-ink">{friends!.incoming.length}</span>
            )}
          </button>
        ))}
      </div>

      {tab === "online" && (
        <section className="mt-3">
          <p className="mb-2 flex items-center justify-center gap-2 text-xs font-bold text-muted">
            <span className="h-2.5 w-2.5 rounded-full bg-green-glow shadow-[0_0_8px_#2ed38f]" aria-hidden /> {online ? `${online.online} online now` : "Looking around…"}
          </p>
          {/* Both lists appear together once the friends are known, so "Playing now" doesn't jump down when they arrive. */}
          {friends === null && !onlineFailed && (
            <div aria-hidden className="space-y-2">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-16 animate-pulse rounded-2xl bg-white/5" />
              ))}
            </div>
          )}
          {friends !== null && onlineFriends.length > 0 && (
            <>
              <h2 className="eyebrow mb-2">Friends online</h2>
              <ul className="stagger mb-4 space-y-2">
                {onlineFriends.map((p) => (
                  <PlayerRow key={p.playerId} p={p} me={me?.id} onChallenge={challenge} note={sent[p.playerId]} busy={busy === p.playerId} />
                ))}
              </ul>
            </>
          )}
          {friends !== null && (
            <>
              <h2 className="eyebrow mb-2">Playing now</h2>
              <ul className="stagger space-y-2">
                {online?.players
                  .filter((p) => !friendIds.has(p.playerId))
                  .map((p) => (
                    <PlayerRow key={p.playerId} p={p} me={me?.id} onChallenge={challenge} note={sent[p.playerId]} busy={busy === p.playerId} />
                  ))}
              </ul>
            </>
          )}
          {onlineFailed && !online && <LoadError what="who's online" onRetry={loadOnline} className="mt-3" />}
          {online && online.players.filter((p) => !friendIds.has(p.playerId)).length === 0 && (
            <div className="panel mt-2 p-5 text-center">
              <div className="text-4xl" aria-hidden>
                👀
              </div>
              <p className="heading mt-1">Nobody else online right now</p>
              <p className="text-sm text-muted">Add friends under Find, or play the computer from Play.</p>
            </div>
          )}
        </section>
      )}

      {tab === "friends" && (
        <section className="mt-3">
          {(friends?.incoming.length ?? 0) > 0 && (
            <>
              <h2 className="eyebrow mb-2">Friend requests</h2>
              <ul className="mb-4 space-y-2">
                {friends!.incoming.map((r) => (
                  <li key={r.id} className="panel flat anim-bounce-in flex items-center gap-3 p-2.5">
                    <PresenceAvatar p={r.player} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-black">{r.player.displayName}</div>
                      <div className="truncate text-[11px] font-bold text-muted">{r.player.username ? `@${r.player.username} · ` : ""}wants to be friends</div>
                    </div>
                    <button className="btn3d sm !min-h-9 !px-3 !text-sm" disabled={busyId === r.player.playerId} onClick={() => accept(r.id, r.player)}>
                      Accept
                    </button>
                    <button className="icon-btn !h-9 !w-9" aria-label="Decline" disabled={busyId === r.player.playerId} onClick={() => decline(r.id, r.player)}>
                      <Icon name="x" size={14} />
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
          <h2 className="eyebrow mb-2">Friends{friends ? ` · ${friends.friends.length}` : ""}</h2>
          <ul className="space-y-2">
            {friends?.friends.map((p) => (
              <FriendRow key={p.playerId} p={p} onChallenge={() => challenge(p)} note={sent[p.playerId]} busy={busy === p.playerId || busyId === p.playerId} onRemove={() => remove(p)} />
            ))}
          </ul>
          {friends && friends.friends.length === 0 && (
            <div className="panel mt-2 p-5 text-center">
              <div className="text-4xl" aria-hidden>
                🤝
              </div>
              <p className="heading mt-1">No friends yet</p>
              <p className="text-sm text-muted">Find people by name or @username and add them. You&apos;ll see when they come online.</p>
              <button className="btn3d mt-3 w-full" onClick={() => setTab("find")}>
                Find players
              </button>
            </div>
          )}
          {(friends?.outgoing.length ?? 0) > 0 && (
            <>
              <h2 className="eyebrow mb-2 mt-5">Requests you sent</h2>
              <ul className="space-y-2">
                {friends!.outgoing.map((r) => (
                  <li key={r.id} className="panel flat flex items-center gap-3 p-2.5 opacity-90">
                    <PresenceAvatar p={r.player} size={36} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-black">{r.player.displayName}</div>
                      <div className="truncate text-[11px] font-bold text-muted">Waiting for them to accept</div>
                    </div>
                    <button className="btn3d dark sm !min-h-9 !px-3 !text-sm" disabled={busyId === r.player.playerId} onClick={() => remove(r.player, true)}>
                      Cancel
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}

      {tab === "find" && (
        <section className="mt-3">
          <div className="relative">
            <Icon name="search" size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted" />
            <input
              className="field !pl-11"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search a name or @username"
              aria-label="Search players"
              autoCapitalize="none"
              spellCheck={false}
              autoFocus
            />
          </div>
          {term.replace(/^@/, "").length < 2 ? (
            <p className="mt-4 text-center text-sm text-muted">Type at least 2 letters to find someone.</p>
          ) : !shownHits ? (
            <p className="mt-4 text-center text-sm text-muted">Searching…</p>
          ) : shownHits.length === 0 ? (
            <p className="mt-4 text-center text-sm text-muted">Nobody by that name.</p>
          ) : (
            <ul className="stagger mt-3 space-y-2">
              {shownHits.map((h) => (
                <li key={h.player.playerId} className="panel flat flex items-center gap-3 p-2.5">
                  <PresenceAvatar p={h.player} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-black">{h.player.displayName}</div>
                    <div className="truncate text-[11px] font-bold text-muted">
                      <span className={(STATUS_LOOK[h.player.status] ?? STATUS_LOOK.Offline).text}>{(STATUS_LOOK[h.player.status] ?? STATUS_LOOK.Offline).label}</span>
                      {h.player.username ? ` · @${h.player.username}` : ""} · Lv {h.player.level}
                    </div>
                  </div>
                  {h.relation === "friend" ? (
                    <span className="chip !text-green-glow">
                      <Icon name="check" size={12} /> Friends
                    </span>
                  ) : h.relation === "outgoing" ? (
                    <span className="chip">Requested</span>
                  ) : h.relation === "incoming" && h.requestId ? (
                    <button className="btn3d sm !min-h-9 !px-3 !text-sm" disabled={busyId === h.player.playerId} onClick={() => accept(h.requestId!, h.player)}>
                      Accept
                    </button>
                  ) : (
                    <button className="btn3d yellow sm !min-h-9 !px-3 !text-sm" disabled={busyId === h.player.playerId} onClick={() => add(h.player)}>
                      <Icon name="plus" size={14} /> Add
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {toast && (
        <div role="status" className="anim-pop fixed inset-x-0 bottom-28 z-50 mx-auto w-fit max-w-[90%] rounded-xl bg-yellow px-4 py-2 text-center text-sm font-black text-ink shadow-lg">
          {toast}
        </div>
      )}
    </Shell>
  );
}

function FriendRow({ p, onChallenge, onRemove, note, busy }: { p: PresenceView; onChallenge: () => void; onRemove: () => void; note?: string; busy?: boolean }) {
  const look = STATUS_LOOK[p.status] ?? STATUS_LOOK.Offline;
  const [confirm, setConfirm] = useState(false);
  return (
    <li className="panel flat flex items-center gap-3 p-2.5">
      <PresenceAvatar p={p} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-black">{p.displayName}</div>
        <div className="truncate text-[11px] font-bold text-muted">
          <span className={look.text}>{look.label}</span>
          {p.username ? ` · @${p.username}` : ""} · Lv {p.level}
        </div>
        {note && <div className="truncate text-[11px] font-black text-green-glow">{note}</div>}
      </div>
      {confirm ? (
        <>
          <button className="btn3d coral sm !min-h-9 !px-3 !text-sm" disabled={busy} onClick={onRemove}>
            Remove
          </button>
          <button className="icon-btn !h-9 !w-9" aria-label="Keep friend" onClick={() => setConfirm(false)}>
            <Icon name="x" size={14} />
          </button>
        </>
      ) : (
        <>
          {p.status === "Online" && (
            <button className="btn3d yellow sm !min-h-9 !px-3 !text-sm" disabled={busy} onClick={onChallenge} data-sfx="none">
              {busy ? "Sending…" : "Challenge"}
            </button>
          )}
          <button className="icon-btn !h-9 !w-9" aria-label={`Remove ${p.displayName}`} onClick={() => setConfirm(true)}>
            <Icon name="x" size={14} />
          </button>
        </>
      )}
    </li>
  );
}
