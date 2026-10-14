import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { PlayerRow, PresenceAvatar, STATUS_LOOK, mergePresence, useChallenge } from "@/components/Players";
import { useLiveLoad } from "@/lib/net";
import { sfx } from "@/lib/sound";
import { ApiError } from "@/shared/http";
import { gameApi, type FriendsView, type PlayerSearchHit } from "@/shared/game-api";
import { useLobbyEvents, type LobbyTopic, type PresenceBatch } from "@/shared/realtime";
import { isGuestSession, useSession } from "@/shared/session";
import type { PresenceView } from "@/shared/types";
import { Hud, TopBar } from "@/ui/chrome";
import { Body, Btn, Chip, Eyebrow, Field, Panel, WoodTile } from "@/ui/kit";
import { Icon } from "@/ui/Icon";
import { Page } from "@/ui/Page";
import { confirm, toast } from "@/ui/overlays";
import { C, F } from "@/ui/theme";

type Tab = "online" | "friends" | "find";
const TABS: { id: Tab; label: string }[] = [
  { id: "online", label: "Online" },
  { id: "friends", label: "Friends" },
  { id: "find", label: "Find" },
];
const ONLINE_TAKE = 20;
const LOBBY_TOPICS: LobbyTopic[] = ["presence"];

/** People to play with (the web's app/players/page.tsx): online now, friends and requests, and search. */
export default function Players() {
  const params = useLocalSearchParams<{ tab?: string }>();
  const me = useSession((x) => x.player);
  const guest = useSession(isGuestSession);
  const [tab, setTab] = useState<Tab>((["online", "friends", "find"].includes(params.tab ?? "") ? params.tab : "online") as Tab);
  const [online, setOnline] = useState<{ players: PresenceView[]; online: number } | null>(null);
  const [friends, setFriends] = useState<FriendsView | null>(null);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<{ q: string; list: PlayerSearchHit[] } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const { challenge, sent, busy } = useChallenge();

  const loadOnline = useCallback(() => {
    gameApi
      .directory({ take: ONLINE_TAKE })
      .then((d) => setOnline({ players: d.players.filter((p) => !p.isBot), online: d.online }))
      .catch(() => setOnline((cur) => cur ?? { players: [], online: 0 }));
  }, []);
  const loadFriends = useCallback(() => {
    gameApi
      .friends()
      .then(setFriends)
      .catch(() => setFriends((cur) => cur ?? { friends: [], incoming: [], outgoing: [] }));
  }, []);

  useLiveLoad(
    () => {
      if (!me) return;
      loadOnline();
      loadFriends();
    },
    [me?.id],
  );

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

  useLobbyEvents((type, payload) => {
    if (type === "PresenceBatch") {
      const batch = payload as PresenceBatch;
      setOnline((cur) => {
        if (!cur) return cur;
        let players = cur.players;
        for (const p of [...batch.players].reverse()) {
          if (p.playerId === me?.id || p.isBot) continue;
          const had = players.some((x) => x.playerId === p.playerId);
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
    if (guest) {
      toast("Sign up to add friends: your coins come with you.");
      router.push("/login?mode=create");
      return;
    }
    setBusyId(playerId);
    try {
      const next = await run();
      setFriends(next);
      sfx("notify");
      toast(done, "good");
      setHits((cur) =>
        cur
          ? {
              ...cur,
              list: cur.list.map((h) =>
                h.player.playerId !== playerId
                  ? h
                  : { ...h, relation: next.friends.some((f) => f.playerId === playerId) ? "friend" : next.outgoing.some((o) => o.player.playerId === playerId) ? "outgoing" : next.incoming.some((i) => i.player.playerId === playerId) ? "incoming" : "none" },
              ),
            }
          : cur,
      );
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "That didn't work. Try again.", "bad");
    } finally {
      setBusyId(null);
    }
  }

  const add = (p: PresenceView) => act(p.playerId, () => gameApi.addFriend(p.playerId), `Friend request sent to ${p.displayName}`);
  const accept = (id: string, p: PresenceView) => act(p.playerId, () => gameApi.acceptFriend(id), `You and ${p.displayName} are friends`);
  const decline = (id: string, p: PresenceView) => act(p.playerId, () => gameApi.declineFriend(id), "Request declined");
  const remove = async (p: PresenceView, cancel = false) => {
    if (!cancel && !(await confirm({ title: `Remove ${p.displayName}?`, message: "You can add each other again any time.", confirm: "Remove friend", emoji: "🤝" }))) return;
    await act(p.playerId, () => gameApi.removeFriend(p.playerId), cancel ? "Request cancelled" : `${p.displayName} removed from friends`);
  };

  const friendIds = new Set(friends?.friends.map((f) => f.playerId) ?? []);
  const onlineFriends = friends?.friends.filter((f) => f.status !== "Offline") ?? [];
  const term = q.trim();
  const shownHits = hits && hits.q === term ? hits.list : null;

  return (
    <Page onRefresh={() => (loadOnline(), loadFriends())}>
      <Hud back />
      <TopBar back={false} menu={false} eyebrow="Your people" title="Players" />
      <WoodTile style={s.tabs}>
        {TABS.map((t) => (
          <Pressable key={t.id} onPress={() => setTab(t.id)} style={[s.tab, tab === t.id && s.tabOn]} accessibilityRole="tab" accessibilityState={{ selected: tab === t.id }}>
            <Text style={[s.tabText, tab === t.id && { color: C.woodDark }]}>{t.label}</Text>
            {t.id === "friends" && (friends?.incoming.length ?? 0) > 0 && (
              <View style={s.badge}>
                <Text style={s.badgeText}>{friends!.incoming.length}</Text>
              </View>
            )}
          </Pressable>
        ))}
      </WoodTile>

      {tab === "online" && (
        <View style={{ gap: 8 }}>
          <Text style={s.count}>● {online ? `${online.online} online now` : "Looking around…"}</Text>
          {onlineFriends.length > 0 && (
            <>
              <Eyebrow>Friends online</Eyebrow>
              {onlineFriends.map((p) => (
                <PlayerRow key={p.playerId} p={p} me={me?.id} onChallenge={challenge} note={sent[p.playerId]} busy={busy === p.playerId} />
              ))}
            </>
          )}
          <Eyebrow>Playing now</Eyebrow>
          {online?.players
            .filter((p) => !friendIds.has(p.playerId))
            .map((p) => (
              <PlayerRow key={p.playerId} p={p} me={me?.id} onChallenge={challenge} note={sent[p.playerId]} busy={busy === p.playerId} />
            ))}
          {online && online.players.filter((p) => !friendIds.has(p.playerId)).length === 0 && (
            <Panel style={{ alignItems: "center", gap: 4 }}>
              <Text style={{ fontSize: 36 }}>👀</Text>
              <Text style={s.strong}>Nobody else online right now</Text>
              <Body muted style={{ textAlign: "center" }}>
                Add friends under Find, or play the computer from Play.
              </Body>
            </Panel>
          )}
        </View>
      )}

      {tab === "friends" && (
        <View style={{ gap: 8 }}>
          {(friends?.incoming.length ?? 0) > 0 && (
            <>
              <Eyebrow>Friend requests</Eyebrow>
              {friends!.incoming.map((r) => (
                <Panel flat key={r.id} style={s.row}>
                  <PresenceAvatar p={r.player} />
                  <View style={{ flex: 1 }}>
                    <Text style={s.strong} numberOfLines={1}>
                      {r.player.displayName}
                    </Text>
                    <Text style={s.meta}>{r.player.username ? `@${r.player.username} · ` : ""}wants to be friends</Text>
                  </View>
                  <Btn label="Accept" size="sm" disabled={busyId === r.player.playerId} onPress={() => void accept(r.id, r.player)} />
                  <Pressable onPress={() => void decline(r.id, r.player)} accessibilityRole="button" accessibilityLabel="Decline friend request" hitSlop={8} style={s.x}>
                    <Icon name="x" size={12} />
                  </Pressable>
                </Panel>
              ))}
            </>
          )}
          <Eyebrow>Friends{friends ? ` · ${friends.friends.length}` : ""}</Eyebrow>
          {friends?.friends.map((p) => {
            const look = STATUS_LOOK[p.status] ?? STATUS_LOOK.Offline;
            return (
              <Panel flat key={p.playerId} style={s.row}>
                <PresenceAvatar p={p} />
                <View style={{ flex: 1 }}>
                  <Text style={s.strong} numberOfLines={1}>
                    {p.displayName}
                  </Text>
                  <Text style={s.meta} numberOfLines={1}>
                    <Text style={{ color: look.dot }}>{look.label}</Text>
                    {p.username ? ` · @${p.username}` : ""} · Lv {p.level}
                  </Text>
                  {sent[p.playerId] && <Text style={[s.meta, { color: C.greenGlow }]}>{sent[p.playerId]}</Text>}
                </View>
                {p.status === "Online" && <Btn label={busy === p.playerId ? "…" : "Challenge"} tone="yellow" size="sm" disabled={busy === p.playerId} onPress={() => void challenge(p)} />}
                <Pressable onPress={() => void remove(p)} accessibilityRole="button" accessibilityLabel={`Remove ${p.displayName}`} hitSlop={8} style={s.x}>
                  <Icon name="x" size={12} />
                </Pressable>
              </Panel>
            );
          })}
          {friends && friends.friends.length === 0 && (
            <Panel style={{ alignItems: "center", gap: 6 }}>
              <Text style={{ fontSize: 36 }}>🤝</Text>
              <Text style={s.strong}>No friends yet</Text>
              <Body muted style={{ textAlign: "center" }}>
                Find people by name or @username and add them. You&apos;ll see when they come online.
              </Body>
              <Btn label="Find players" style={{ alignSelf: "stretch" }} onPress={() => setTab("find")} />
            </Panel>
          )}
          {(friends?.outgoing.length ?? 0) > 0 && (
            <>
              <Eyebrow style={{ marginTop: 10 }}>Requests you sent</Eyebrow>
              {friends!.outgoing.map((r) => (
                <Panel flat key={r.id} style={s.row}>
                  <PresenceAvatar p={r.player} size={36} />
                  <View style={{ flex: 1 }}>
                    <Text style={s.strong} numberOfLines={1}>
                      {r.player.displayName}
                    </Text>
                    <Text style={s.meta}>Waiting for them to accept</Text>
                  </View>
                  <Btn label="Cancel" tone="dark" size="sm" disabled={busyId === r.player.playerId} onPress={() => void remove(r.player, true)} />
                </Panel>
              ))}
            </>
          )}
        </View>
      )}

      {tab === "find" && (
        <View style={{ gap: 8 }}>
          <Field value={q} onChangeText={setQ} placeholder="Search a name or @username" accessibilityLabel="Search players" autoCapitalize="none" autoFocus right={<Icon name="search" size={18} color={C.muted} />} />
          {term.replace(/^@/, "").length < 2 ? (
            <Body muted style={{ textAlign: "center" }}>
              Type at least 2 letters to find someone.
            </Body>
          ) : !shownHits ? (
            <Body muted style={{ textAlign: "center" }}>
              Searching…
            </Body>
          ) : shownHits.length === 0 ? (
            <Body muted style={{ textAlign: "center" }}>
              Nobody by that name.
            </Body>
          ) : (
            shownHits.map((h) => {
              const look = STATUS_LOOK[h.player.status] ?? STATUS_LOOK.Offline;
              return (
                <Panel flat key={h.player.playerId} style={s.row}>
                  <PresenceAvatar p={h.player} />
                  <View style={{ flex: 1 }}>
                    <Text style={s.strong} numberOfLines={1}>
                      {h.player.displayName}
                    </Text>
                    <Text style={s.meta} numberOfLines={1}>
                      <Text style={{ color: look.dot }}>{look.label}</Text>
                      {h.player.username ? ` · @${h.player.username}` : ""} · Lv {h.player.level}
                    </Text>
                  </View>
                  {h.relation === "friend" ? (
                    <Chip>
                      <Text style={{ fontFamily: F.bodyBlack, fontSize: 12, color: C.greenGlow }}>✓ Friends</Text>
                    </Chip>
                  ) : h.relation === "outgoing" ? (
                    <Chip>Requested</Chip>
                  ) : h.relation === "incoming" && h.requestId ? (
                    <Btn label="Accept" size="sm" disabled={busyId === h.player.playerId} onPress={() => void accept(h.requestId!, h.player)} />
                  ) : (
                    <Btn label="Add" icon="plus" tone="yellow" size="sm" disabled={busyId === h.player.playerId} onPress={() => void add(h.player)} />
                  )}
                </Panel>
              );
            })
          )}
        </View>
      )}
    </Page>
  );
}

const s = StyleSheet.create({
  tabs: { flexDirection: "row", gap: 4 },
  tab: { flex: 1, alignItems: "center", paddingVertical: 9, borderRadius: 11 },
  tabOn: { backgroundColor: C.cream, borderBottomWidth: 3, borderBottomColor: "#8a5529" },
  tabText: { fontFamily: F.heading, fontSize: 15, color: "rgba(244,235,208,0.8)" },
  badge: { position: "absolute", right: 4, top: -6, minWidth: 20, height: 20, borderRadius: 10, backgroundColor: C.coral, alignItems: "center", justifyContent: "center", paddingHorizontal: 4 },
  badgeText: { fontFamily: F.bodyBlack, fontSize: 11, color: C.ink },
  count: { fontFamily: F.bodyBlack, fontSize: 12, color: C.greenGlow, textAlign: "center" },
  row: { flexDirection: "row", alignItems: "center", gap: 10, padding: 10 },
  strong: { fontFamily: F.bodyBlack, fontSize: 14, color: C.cream },
  meta: { fontFamily: F.body, fontSize: 11, color: C.muted },
  x: { width: 34, height: 34, borderRadius: 17, backgroundColor: "rgba(255,255,255,0.1)", alignItems: "center", justifyContent: "center" },
});
