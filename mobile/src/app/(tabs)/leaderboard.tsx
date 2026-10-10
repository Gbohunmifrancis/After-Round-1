import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useCached } from "@/lib/cache";
import { gameApi } from "@/shared/game-api";
import { useLobbyEvents, type LobbyTopic } from "@/shared/realtime";
import { isGuestSession, useSession } from "@/shared/session";
import type { LeaderboardRow, LeaderboardView } from "@/shared/types";
import { Hud, TopBar } from "@/ui/chrome";
import { Avatar, Body, Btn, Chip, ErrorLine, Marker, Panel, Star, Title, WoodTile } from "@/ui/kit";
import { Icon } from "@/ui/Icon";
import { PageList } from "@/ui/Page";
import { C, F } from "@/ui/theme";

const SCOPES = [
  ["weekly", "This week"],
  ["season", "Season"],
  ["all-time", "All-time"],
] as const;

/** Leaderboard (the web's app/leaderboard/page.tsx): podium, ranks 4+, 50 at a time, live while open; the last board is kept offline. */
export default function Leaderboard() {
  const player = useSession((x) => x.player);
  const balance = useSession((x) => x.balance);
  const guest = useSession(isGuestSession);
  const [scope, setScope] = useState<string>("weekly");
  const [more, setMore] = useState(false);
  const board = useCached<LeaderboardView>(player ? `board:${scope}` : null, () => gameApi.leaderboard(scope), [scope]);

  const topics = useMemo<LobbyTopic[]>(() => [`leaderboard:${scope as "weekly" | "season" | "all-time"}`], [scope]);
  useLobbyEvents((type, payload) => {
    if (type !== "LeaderboardUpdated") return;
    const b = payload as LeaderboardView;
    if (b.scope !== scope) return;
    board.setData((prev) => {
      const me = b.rows.find((r) => r.playerId === player?.id) ?? prev?.me ?? null;
      const seen = new Set(b.rows.map((r) => r.playerId));
      const last = b.rows.at(-1)?.rank ?? 0;
      const extra = (prev?.rows ?? []).filter((r) => r.rank > last && !seen.has(r.playerId));
      return { ...b, rows: [...b.rows, ...extra], hasMore: extra.length ? prev?.hasMore : b.hasMore, me };
    });
  }, topics);

  async function loadMore() {
    const b = board.data;
    if (!b || more) return;
    setMore(true);
    try {
      const next = await gameApi.leaderboard(scope, b.rows.at(-1)?.rank ?? 0);
      board.setData((prev) => {
        if (!prev) return prev;
        const seen = new Set(prev.rows.map((r) => r.playerId));
        return { ...prev, rows: [...prev.rows, ...next.rows.filter((r) => !seen.has(r.playerId))], hasMore: next.hasMore };
      });
    } catch {
      /* the button stays; try again */
    } finally {
      setMore(false);
    }
  }

  const rows = board.data?.rows ?? [];
  const top = rows.slice(0, 3);
  const rest = rows.slice(3);
  const meRow = board.data?.me;

  const header = (
    <View style={{ gap: 14 }}>
      <Hud />
      <TopBar back={false} menu={false} eyebrow="Our people play further" title="Leaderboard" />
      <WoodTile style={s.tabs}>
        {SCOPES.map(([k, l]) => (
          <Pressable key={k} onPress={() => setScope(k)} style={[s.tab, scope === k && s.tabOn]} accessibilityRole="tab" accessibilityState={{ selected: scope === k }}>
            <Text style={[s.tabText, scope === k && { color: C.woodDark }]}>{l}</Text>
          </Pressable>
        ))}
      </WoodTile>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, flexWrap: "wrap" }}>
        <Chip>
          <View style={s.liveDot} />
          <Text style={{ fontFamily: F.bodyBlack, fontSize: 12, color: C.greenGlow }}>Live</Text>
        </Chip>
        <Body muted style={{ fontSize: 12, textAlign: "center", flexShrink: 1 }}>
          Ranked by Round Points earned in play · {board.data?.period ?? "…"}. Bots rank too. Game Coins never count.
        </Body>
      </View>
      {board.error && !board.data && <ErrorLine message={board.error} />}

      {top.length > 0 && (
        <View style={s.podium}>
          {[top[1], top[0], top[2]].map((r, i) => (r ? <Podium key={r.playerId} row={r} place={[2, 1, 3][i]} me={r.playerId === player?.id} /> : <View key={i} style={{ width: 100 }} />))}
        </View>
      )}

      {guest && (
        <Panel flat style={{ borderColor: C.yellow, borderWidth: 2, gap: 8 }}>
          <View style={s.row}>
            <Text style={s.rankBig}>{meRow ? `#${meRow.rank}` : "—"}</Text>
            <Avatar id={player?.avatarId} size={38} />
            <View style={{ flex: 1 }}>
              <Text style={s.name}>You · guest</Text>
              <Body muted style={{ fontSize: 11 }}>
                {meRow ? `You'd be #${meRow.rank} this period. Sign up and your points come with you.` : "Win rounds to earn Round Points. Guests aren't on the board."}
              </Body>
            </View>
            <Text style={s.rp}>{meRow?.roundPoints ?? balance?.roundPoints ?? 0} RP</Text>
          </View>
          <Btn label="Sign up to claim your spot" size="sm" onPress={() => router.push("/login?mode=create")} />
        </Panel>
      )}

      {!guest && meRow && meRow.rank > rows.length && (
        <Panel flat style={[s.row, { borderColor: C.greenGlow, borderWidth: 2 }]}>
          <Text style={s.rankBig}>#{meRow.rank}</Text>
          <Avatar id={meRow.avatarId} size={38} isBot={meRow.isBot} />
          <Text style={[s.name, { flex: 1 }]}>You</Text>
          <Text style={s.rp}>{meRow.roundPoints} RP</Text>
        </Panel>
      )}

    </View>
  );

  const footer = (
    <View style={{ gap: 14 }}>
      {board.data?.hasMore && <Btn label={more ? "Loading…" : "Show more"} tone="dark" size="sm" busy={more} onPress={() => void loadMore()} />}
      {board.data && rows.length === 0 && (
        <Panel style={{ alignItems: "center", gap: 6 }}>
          <Text style={{ fontSize: 46 }}>🏆</Text>
          <Text style={[s.name, { fontSize: 18 }]}>The board is empty</Text>
          <Body muted>Win a round to claim the crown this period.</Body>
        </Panel>
      )}
      <Marker style={{ textAlign: "center" }}>Good game, bigger stories</Marker>
    </View>
  );

  // Ranks 4+ are virtualized: "Show more" keeps adding 50, and only the rows on screen are drawn.
  return (
    <PageList
      tabs
      onRefresh={board.reload}
      refreshing={board.loading}
      data={rest}
      keyExtractor={(r) => r.playerId}
      renderItem={({ item }) => <BoardRow row={item} me={item.playerId === player?.id} />}
      header={header}
      footer={footer}
    />
  );
}

function BoardRow({ row: r, me }: { row: LeaderboardRow; me: boolean }) {
  return (
    <Panel flat style={[s.row, me && { borderColor: C.greenGlow, borderWidth: 2 }]}>
      <Text style={s.rank}>#{r.rank}</Text>
      <Avatar id={r.avatarId} size={38} isBot={r.isBot} ring={r.isBot ? C.bot : undefined} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Text style={s.name} numberOfLines={1}>
            {me ? "You" : r.displayName}
          </Text>
          {r.isBot && <BotChip />}
        </View>
        <Text style={s.meta} numberOfLines={1}>
          {r.username ? `@${r.username} · ` : ""}
          {r.wins}W {r.losses ?? 0}L · 🔥 {r.winStreak}
          {(r.slapsLanded ?? 0) > 0 ? ` · 👋 ${r.slapsLanded}` : ""}
        </Text>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        <Star size={16} />
        <Text style={s.rp}>{r.roundPoints}</Text>
      </View>
    </Panel>
  );
}

function Podium({ row, place, me }: { row: LeaderboardRow; place: number; me: boolean }) {
  const h = place === 1 ? 140 : place === 2 ? 110 : 94;
  const tone: [string, string] = place === 1 ? ["#ffe27a", "#b07f12"] : place === 2 ? ["#dfe6f5", "#7a8aa8"] : ["#e8a26a", "#8a4f20"];
  return (
    <View style={{ width: 102, alignItems: "center" }}>
      {place === 1 && <Text style={{ fontSize: 28 }}>👑</Text>}
      <Avatar id={row.avatarId} size={place === 1 ? 68 : 54} isBot={row.isBot} ring={me ? C.greenGlow : row.isBot ? C.bot : place === 1 ? C.yellow : C.soft} />
      <Text style={[s.name, { fontSize: 12, marginTop: 4, textAlign: "center" }]} numberOfLines={1}>
        {me ? "You" : row.displayName}
      </Text>
      {row.isBot && <BotChip />}
      <Text style={[s.rp, { fontSize: 13 }]}>{row.roundPoints} RP</Text>
      <LinearGradient colors={tone} style={[s.step, { height: h }]}>
        <Title size={44}>{place}</Title>
      </LinearGradient>
    </View>
  );
}

function BotChip() {
  return (
    <View style={s.botChip}>
      <Icon name="robot" size={10} color="#e7b6ff" />
      <Text style={s.botText}>BOT</Text>
    </View>
  );
}

const s = StyleSheet.create({
  tabs: { flexDirection: "row", gap: 4 },
  tab: { flex: 1, alignItems: "center", paddingVertical: 9, borderRadius: 11 },
  tabOn: { backgroundColor: C.cream, borderBottomWidth: 3, borderBottomColor: "#8a5529" },
  tabText: { fontFamily: F.heading, fontSize: 15, color: "rgba(244,235,208,0.8)" },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: C.greenGlow },
  podium: { flexDirection: "row", justifyContent: "center", alignItems: "flex-end", gap: 6, marginTop: 10 },
  step: { width: "100%", borderTopLeftRadius: 18, borderTopRightRadius: 18, alignItems: "center", paddingTop: 8, marginTop: 4 },
  row: { flexDirection: "row", alignItems: "center", gap: 10, padding: 10 },
  rank: { fontFamily: F.heading, fontSize: 17, color: "rgba(244,235,208,0.7)", width: 42, textAlign: "center" },
  rankBig: { fontFamily: F.heading, fontSize: 20, color: C.yellow, width: 46, textAlign: "center" },
  name: { fontFamily: F.bodyBlack, fontSize: 14, color: C.cream, flexShrink: 1 },
  meta: { fontFamily: F.body, fontSize: 11, color: C.muted },
  rp: { fontFamily: F.heading, fontSize: 17, color: C.yellow },
  botChip: { flexDirection: "row", alignItems: "center", gap: 2, borderRadius: 999, backgroundColor: "#2a0b5c", paddingHorizontal: 6, borderWidth: 1, borderColor: C.bot },
  botText: { fontFamily: F.bodyBlack, fontSize: 9, color: "#e7b6ff", letterSpacing: 1 },
});
