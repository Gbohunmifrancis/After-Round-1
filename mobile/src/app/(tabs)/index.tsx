import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { DailyChest, HeroFade, Spotlight } from "@/components/HomeBits";
import { LeagueCard } from "@/components/League";
import { askForPushOnce } from "@/lib/push";
import { PlayerRow, mergePresence, useChallenge } from "@/components/Players";
import { useCached } from "@/lib/cache";
import { useNet } from "@/lib/net";
import { api } from "@/shared/api";
import { img } from "@/shared/assets";
import { gameApi, type FriendsView } from "@/shared/game-api";
import { useLobbyEvents, type LobbyTopic, type PresenceBatch } from "@/shared/realtime";
import { useSession } from "@/shared/session";
import type { ChallengeView, PresenceView } from "@/shared/types";
import { Hud } from "@/ui/chrome";
import { Body, Btn, Chip, ErrorLine, Heading, Img, Logo, Marker, Panel } from "@/ui/kit";
import { Icon } from "@/ui/Icon";
import { Page } from "@/ui/Page";
import { Sheet, toast } from "@/ui/overlays";
import { C, F } from "@/ui/theme";
import { useBusy } from "@/lib/busy";

const LOBBY_TOPICS: LobbyTopic[] = ["presence"];

/** Home (the web's app/page.tsx): hero, Play Now, rooms, daily chest, challenges, friends online and everyone online. */
export default function Home() {
  const player = useSession((x) => x.player);
  const me = player?.id;
  const online = useNet((n) => n.online);
  const params = useLocalSearchParams<{ join?: string }>();
  const [joinOpen, setJoinOpen] = useState(false);
  const [code, setCode] = useState("");
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [roomInvite, setRoomInvite] = useState<{ fromName: string; roomCode: string; roomName: string } | null>(null);
  const [onlinePage, setOnlinePage] = useState(1);
  const { challenge, sent, busy } = useChallenge();

  const challenges = useCached<ChallengeView[]>(me ? `${me}:challenges` : null, () => api.incomingChallenges(), [me]);
  const friends = useCached<FriendsView>(me ? `${me}:friends` : null, () => gameApi.friends(), [me], 30_000);
  const everyone = useCached<{ players: PresenceView[]; online: number }>(me ? `${me}:online:${onlinePage}` : null, () => gameApi.directory({ status: "online", take: 24 * onlinePage }), [me, onlinePage], 30_000);

  // Expired challenges leave the list on their own (checked every 15 seconds).
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);
  const liveChallenges = (challenges.data ?? []).filter((c) => c.status === "Pending" && Date.parse(c.expiresAt) > now);

  const friendsOnline = friends.data?.friends.filter((p) => p.status !== "Offline") ?? null;
  const people = everyone.data?.players.filter((p) => !p.isBot && p.playerId !== me) ?? null;

  // Once settled in on the home screen, offer notifications (once, with our own explainer first).
  useEffect(() => {
    if (!me) return;
    const t = setTimeout(() => void askForPushOnce(), 6000);
    return () => clearTimeout(t);
  }, [me]);

  // The side menu's "Join with code" opens the sheet here.
  useEffect(() => {
    if (params.join !== "1") return;
    const t = setTimeout(() => setJoinOpen(true), 0);
    router.setParams({ join: undefined });
    return () => clearTimeout(t);
  }, [params.join]);

  useLobbyEvents((type, payload) => {
    if (type === "ChallengeReceived") {
      const c = payload as ChallengeView;
      // A new challenge from someone replaces their last one (the server cancels it too): one card per rival, never a pile.
      challenges.setData((list) => [c, ...(list ?? []).filter((x) => x.id !== c.id && x.challengerId !== c.challengerId)]);
      toast(`${c.challengerName} challenged you!`, "good");
    }
    if (type === "ChallengeWithdrawn") {
      const { challengeId } = payload as { challengeId: string };
      challenges.setData((list) => (list ?? []).filter((x) => x.id !== challengeId));
    }
    if (type === "ChallengeAccepted" || type === "MatchFound") router.push(`/match/${(payload as { matchId: string }).matchId}`);
    if (type === "PresenceBatch") {
      const batch = payload as PresenceBatch;
      everyone.setData((cur) => {
        if (!cur) return cur;
        let list = cur.players;
        for (const p of batch.players) {
          if (p.isBot || p.playerId === me) continue;
          list = p.status === "Offline" ? list.filter((x) => x.playerId !== p.playerId) : mergePresence(list, p, true);
        }
        return { players: list, online: batch.online };
      });
      friends.setData((cur) => {
        if (!cur) return cur;
        let list = cur.friends;
        for (const p of batch.players) if (list.some((f) => f.playerId === p.playerId)) list = mergePresence(list, p, true);
        return { ...cur, friends: list };
      });
    }
    if (type === "FriendOnline" || type === "FriendAccepted" || type === "FriendRequest") friends.reload();
    if (type === "RoomInvite") setRoomInvite(payload as { fromName: string; roomCode: string; roomName: string });
  }, LOBBY_TOPICS);

  async function join() {
    if (code.trim().length < 4) return;
    setJoining(true);
    setError(null);
    try {
      const room = await api.joinRoom(code.trim().toUpperCase());
      setJoinOpen(false);
      router.push(room.matchId ? `/match/${room.matchId}` : `/room/${room.code}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not join.");
    } finally {
      setJoining(false);
    }
  }

  // One accept at a time: a double tap must not send two accepts and open two match screens.
  const [accepting, runAccept] = useBusy();
  const accept = (c: ChallengeView) =>
    runAccept(async () => {
      try {
        const env = await api.acceptChallenge(c.id);
        router.push(`/match/${env.match.matchId}`);
      } catch (e) {
        toast(e instanceof Error ? e.message : "Could not accept.", "bad");
      }
    });

  return (
    <Page tabs onRefresh={() => [challenges, friends, everyone].forEach((x) => x.reload())} refreshing={friends.loading}>
      <Hud />

      <View style={s.hero}>
        <Img source={img("/assets/bg/lagos-bridge.webp")} style={StyleSheet.absoluteFill} contentFit="cover" />
        <View style={[StyleSheet.absoluteFill, { backgroundColor: "rgba(16,22,58,0.35)" }]} />
        <Spotlight />
        <View style={{ position: "absolute", left: 8, top: 12 }}>
          <Logo width={190} />
        </View>
        <HeroFade />
      </View>

      <View style={{ marginTop: -30 }}>
        <Btn
          label="Play Now"
          sub="Jump into a game"
          size="xl"
          align="left"
          onPress={() => router.navigate("/play")}
          icon={
            <View style={s.playIcon}>
              <Icon name="play" size={26} color="#fff" />
            </View>
          }
          right={<Text style={{ fontSize: 30 }}>✋</Text>}
        />
      </View>

      <View style={{ flexDirection: "row", gap: 12 }}>
        <Btn label="Create Room" sub="Host a game" tone="yellow" icon="users" style={{ flex: 1 }} align="left" onPress={() => router.push("/room/new")} />
        <Btn label="Join Code" sub="Enter a room code" tone="blue" icon="grid" style={{ flex: 1 }} align="left" onPress={() => setJoinOpen(true)} />
      </View>

      <LeagueCard />

      <DailyChest />

      {liveChallenges.length > 0 && (
        <View style={{ gap: 8 }}>
          <Text style={s.eyebrow}>Challenges for you</Text>
          {liveChallenges.map((c) => (
            <Panel flat key={c.id} style={s.rowCard}>
              <Text style={{ fontSize: 30 }}>⚔️</Text>
              <View style={{ flex: 1 }}>
                <Heading numberOfLines={1}>{c.challengerName} challenged you</Heading>
                <Body muted style={{ fontSize: 12 }}>
                  First to {c.scoreTarget} · {c.useAuction ? "auction on" : "no auction"}
                </Body>
              </View>
              <Btn label="Accept" size="sm" busy={accepting} onPress={() => void accept(c)} />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Decline ${c.challengerName}'s challenge`}
                hitSlop={8}
                onPress={() => {
                  // Off the screen straight away (with anything else this rival sent); the server is told in the background.
                  const theirs = (challenges.data ?? []).filter((x) => x.challengerId === c.challengerId);
                  challenges.setData((l) => (l ?? []).filter((x) => x.challengerId !== c.challengerId));
                  for (const x of theirs) void api.declineChallenge(x.id).catch(() => undefined);
                }}
                style={s.x}
              >
                <Icon name="x" size={12} />
              </Pressable>
            </Panel>
          ))}
        </View>
      )}

      {roomInvite && (
        <Panel flat style={s.rowCard}>
          <Text style={{ fontSize: 30 }}>📨</Text>
          <View style={{ flex: 1 }}>
            <Heading numberOfLines={1}>{roomInvite.fromName} invited you</Heading>
            <Body muted style={{ fontSize: 12 }}>
              {roomInvite.roomName} · {roomInvite.roomCode}
            </Body>
          </View>
          <Btn label="Join" size="sm" onPress={() => router.push(`/room/${roomInvite.roomCode}`)} />
          <Pressable accessibilityLabel="Dismiss" onPress={() => setRoomInvite(null)} style={s.x}>
            <Icon name="x" size={12} />
          </Pressable>
        </Panel>
      )}

      <Section title="FRIENDS ONLINE" count={friendsOnline?.length} right={
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          {(friends.data?.incoming.length ?? 0) > 0 && <Chip tone={C.coral}>{`${friends.data!.incoming.length} request${friends.data!.incoming.length === 1 ? "" : "s"}`}</Chip>}
          <Pressable onPress={() => router.push("/players")}>
            <Text style={s.link}>All players ›</Text>
          </Pressable>
        </View>
      }>
        {friendsOnline && friendsOnline.length > 0 ? (
          friendsOnline.slice(0, 4).map((p) => <PlayerRow key={p.playerId} p={p} me={me} onChallenge={challenge} note={sent[p.playerId]} busy={busy === p.playerId} />)
        ) : friendsOnline ? (
          <Pressable onPress={() => router.push("/players?tab=find")}>
            <Panel flat style={s.rowCard}>
              <Text style={{ fontSize: 24 }}>🤝</Text>
              <View style={{ flex: 1 }}>
                <Text style={s.strong}>No friends online</Text>
                <Body muted style={{ fontSize: 12 }}>
                  Find people by @username and add them
                </Body>
              </View>
              <Icon name="plus" size={18} color={C.greenGlow} />
            </Panel>
          </Pressable>
        ) : null}
      </Section>

      <Section title="ONLINE NOW" count={people ? Math.max((everyone.data?.online ?? 1) - 1, people.length) : undefined} right={
        <Pressable onPress={() => router.push("/players")}>
          <Text style={s.link}>Find players ›</Text>
        </Pressable>
      }>
        {!online ? (
          <Panel flat>
            <Body style={{ color: "rgba(244,235,208,0.7)" }}>You&apos;re offline. You can still play the computer.</Body>
          </Panel>
        ) : people && people.length > 0 ? (
          <>
            {people.map((p) => (
              <PlayerRow key={p.playerId} p={p} me={me} onChallenge={challenge} note={sent[p.playerId]} busy={busy === p.playerId} />
            ))}
            {people.length >= 24 * onlinePage && <Btn label="Show more players" tone="dark" size="sm" onPress={() => setOnlinePage((n) => n + 1)} />}
          </>
        ) : people ? (
          <Panel flat>
            <Body style={{ color: "rgba(244,235,208,0.7)" }}>Nobody else is online right now. Play the computer, or invite a friend with a room code.</Body>
          </Panel>
        ) : null}
      </Section>

      <Marker style={{ textAlign: "center", marginTop: 6 }}>Nigerian childhood lives on</Marker>

      <Sheet open={joinOpen} onClose={() => setJoinOpen(false)} title="Join with Code">
        <Body muted>Abeg enter the 6-letter room code your friend shared.</Body>
        <TextInput
          autoFocus
          value={code}
          onChangeText={(t) => setCode(t.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6))}
          placeholder="ABC123"
          placeholderTextColor="#5d6699"
          autoCapitalize="characters"
          autoCorrect={false}
          maxLength={6}
          accessibilityLabel="Room code"
          style={s.code}
          onSubmitEditing={() => void join()}
        />
        {error && <ErrorLine message={error} />}
        <Btn label={joining ? "Joining…" : "Abeg join room"} busy={joining} disabled={code.length < 4} onPress={() => void join()} />
      </Sheet>
    </Page>
  );
}

function Section({ title, count, right, children }: { title: string; count?: number; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text style={s.section}>{title}</Text>
          <Chip>
            <View style={s.liveDot} />
            <Text style={{ fontFamily: F.bodyBlack, fontSize: 12, color: C.greenGlow }}>{count ?? "…"}</Text>
          </Chip>
        </View>
        {right}
      </View>
      {children}
    </View>
  );
}

const s = StyleSheet.create({
  hero: { height: 330, marginHorizontal: -16, overflow: "hidden" },
  playIcon: { width: 48, height: 48, borderRadius: 24, backgroundColor: "rgba(255,255,255,0.25)", alignItems: "center", justifyContent: "center" },
  eyebrow: { fontFamily: F.bodyBlack, fontSize: 11, letterSpacing: 3, color: C.muted, textTransform: "uppercase" },
  rowCard: { flexDirection: "row", alignItems: "center", gap: 10, padding: 12 },
  x: { width: 34, height: 34, borderRadius: 17, backgroundColor: "rgba(255,255,255,0.1)", alignItems: "center", justifyContent: "center" },
  section: { fontFamily: F.heading, fontSize: 18, letterSpacing: 1, color: C.cream },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: C.greenGlow },
  link: { fontFamily: F.bodyBlack, fontSize: 12, color: C.greenGlow },
  strong: { fontFamily: F.bodyBlack, fontSize: 14, color: C.cream },
  code: { minHeight: 64, borderRadius: 16, backgroundColor: C.inkDeep, borderWidth: 1.5, borderColor: "rgba(255,255,255,0.1)", textAlign: "center", fontFamily: F.heading, fontSize: 30, letterSpacing: 10, color: C.soft },
});
