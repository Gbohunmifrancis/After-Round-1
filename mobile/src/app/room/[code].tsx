import { LinearGradient } from "expo-linear-gradient";
import { Redirect, router, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { BackHandler, Pressable, ScrollView, Share, StyleSheet, Switch, Text, View } from "react-native";
import { powerLook } from "@/components/match/Table";
import { useLiveLoad } from "@/lib/net";
import { sound } from "@/lib/sound";
import { api } from "@/shared/api";
import { gameApi, loadCharacters } from "@/shared/game-api";
import { useSession } from "@/shared/session";
import type { CatalogItemView, PresenceView, RoomView } from "@/shared/types";
import { Hud, TopBar } from "@/ui/chrome";
import { Avatar, Body, Btn, Chip, ErrorLine, Eyebrow, Field, Panel, Title, WoodTile } from "@/ui/kit";
import { Page } from "@/ui/Page";
import { confirm, toast } from "@/ui/overlays";
import { C, F } from "@/ui/theme";

type SlapMode = "Off" | "Practice" | "Stakes";

/** Rooms (the web's app/room/[code]/page.tsx): /room/new creates one; any other code is that room's lobby. */
function RoomScreen() {
  const { code } = useLocalSearchParams<{ code: string }>();
  useEffect(() => {
    sound.setTrack("room");
    return () => sound.setTrack("lobby");
  }, []);
  return code === "new" ? <CreateRoom /> : <RoomLobby code={(code ?? "").toUpperCase()} />;
}

function CreateRoom() {
  const [name, setName] = useState("");
  const [mode, setMode] = useState<"group" | "1v1">("group");
  const [maxPlayers, setMaxPlayers] = useState(6);
  const [rounds, setRounds] = useState(5);
  const [scoreTarget, setScoreTarget] = useState(5);
  const [auction, setAuction] = useState(true);
  const [isPublic, setIsPublic] = useState(true);
  const [format, setFormat] = useState<"elimination" | "rounds">("elimination");
  const [slapDuel, setSlapDuel] = useState<SlapMode>("Stakes");
  const [powers, setPowers] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create() {
    setBusy(true);
    setError(null);
    try {
      const room = await gameApi.createRoom({ name: name || undefined, mode, maxPlayers, rounds: mode === "group" && format === "rounds" ? rounds : undefined, scoreTarget, auction, isPublic, format: mode === "group" ? format : undefined, slapDuel, powers });
      router.replace(`/room/${room.code}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create the room.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Page>
      <Hud back />
      <TopBar back={false} menu={false} title="Create Room" />
      <Panel style={{ gap: 12 }}>
        <Field label="Room name" value={name} onChangeText={setName} placeholder="Ludo Evening Vibes" maxLength={40} />
        <View style={{ flexDirection: "row", gap: 8 }}>
          {(["group", "1v1"] as const).map((m) => (
            <Pressable key={m} onPress={() => setMode(m)} style={[s.modeCard, mode === m && s.modeOn]} accessibilityRole="radio" accessibilityState={{ selected: mode === m }}>
              <Text style={s.modeTitle}>{m === "group" ? "Group table" : "1v1 table"}</Text>
              <Text style={s.modeSub}>{m === "group" ? "2–8 players at one table" : "Score to win"}</Text>
            </Pressable>
          ))}
        </View>
        {mode === "group" ? (
          <>
            <Eyebrow>Format</Eyebrow>
            <Segmented value={format} onChange={setFormat} options={[["elimination", "Elimination", "Hit your number, leave the table"], ["rounds", "Fixed rounds", "Top score after the rounds"]]} />
            <View style={{ flexDirection: "row", gap: 10 }}>
              <Stepper label="Max players" value={maxPlayers} min={2} max={8} onChange={setMaxPlayers} />
              {format === "rounds" ? (
                <Stepper label="Rounds" value={rounds} min={1} max={10} onChange={setRounds} />
              ) : (
                <View style={s.stepper}>
                  <Text style={s.stepLabel}>Board</Text>
                  <Text style={s.modeTitle}>0–{maxPlayers * 5}</Text>
                  <Text style={s.stepLabel}>shrinks as players escape</Text>
                </View>
              )}
            </View>
          </>
        ) : (
          <View style={{ flexDirection: "row" }}>
            <Stepper label="First to" value={scoreTarget} min={1} max={10} onChange={setScoreTarget} />
          </View>
        )}
        <Eyebrow>Slap duel at the end</Eyebrow>
        <Segmented value={slapDuel} onChange={setSlapDuel} options={[["Off", "Off", "No slaps"], ["Practice", "Practice", "Slaps, no coins"], ["Stakes", "Stakes", "Loser pays the slapper"]]} />
        <Body muted style={{ fontSize: 11 }}>
          The champion slaps every loser, last place first. Coins only move between two people, never with bots.
        </Body>
        <Toggle label="Diabolical powers" sub="Casual only. Characters and hands bring them; every use is announced." value={powers} onChange={setPowers} />
        <Toggle label="Number reservation auction" value={auction} onChange={setAuction} />
        <Toggle label="Public room (shows on home)" value={isPublic} onChange={setIsPublic} />
        {error && <ErrorLine message={error} />}
        <Btn label="Create room" tone="yellow" busy={busy} onPress={() => void create()} />
      </Panel>
    </Page>
  );
}

function Segmented<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: [T, string, string][] }) {
  return (
    <View style={s.seg} accessibilityRole="radiogroup">
      {options.map(([v, label, sub]) => {
        const on = value === v;
        return (
          <Pressable key={v} onPress={() => onChange(v)} style={{ flex: 1 }} accessibilityRole="radio" accessibilityState={{ selected: on }}>
            <LinearGradient colors={on ? [C.greenGlow, C.green] : ["transparent", "transparent"]} style={s.segItem}>
              <Text style={[s.segLabel, on && { color: C.ink }]}>{label}</Text>
              <Text style={[s.segSub, on && { color: "rgba(17,22,46,0.75)" }]}>{sub}</Text>
            </LinearGradient>
          </Pressable>
        );
      })}
    </View>
  );
}

function Stepper({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (v: number) => void }) {
  return (
    <View style={s.stepper}>
      <Text style={s.stepLabel}>{label}</Text>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <Btn label="−" tone="dark" size="sm" onPress={() => onChange(Math.max(min, value - 1))} accessibilityLabel={`Decrease ${label}`} />
        <Title size={22}>{value}</Title>
        <Btn label="+" tone="dark" size="sm" onPress={() => onChange(Math.min(max, value + 1))} accessibilityLabel={`Increase ${label}`} />
      </View>
    </View>
  );
}

function Toggle({ label, sub, value, onChange }: { label: string; sub?: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={s.toggle}>
      <View style={{ flex: 1 }}>
        <Text style={s.toggleLabel}>{label}</Text>
        {sub && <Text style={s.stepLabel}>{sub}</Text>}
      </View>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: C.green, false: "rgba(255,255,255,0.15)" }} thumbColor="#fff" accessibilityLabel={label} />
    </View>
  );
}

function RoomLobby({ code }: { code: string }) {
  const me = useSession((x) => x.player);
  const [room, setRoom] = useState<RoomView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [characters, setCharacters] = useState<CatalogItemView[]>([]);
  const [people, setPeople] = useState<PresenceView[]>([]);
  const [seating, setSeating] = useState<string | null>(null);
  const [invited, setInvited] = useState<Set<string>>(new Set());
  const [starting, setStarting] = useState(false);
  // A room this player isn't in yet (opened from a link or a notification): shown first and joined only with an explicit tap, so
  // a link someone sends can't seat them at a stakes table. The poll never joins, stops while leaving, and never overlaps.
  const [preview, setPreview] = useState<RoomView | null>(null);
  const [joining, setJoining] = useState(false);
  const leaving = useRef(false);
  const loading = useRef(false);

  useLiveLoad(
    () => {
      if (!me || leaving.current || loading.current) return;
      loading.current = true;
      void (async () => {
        try {
          const r = await api.room(code);
          if (leaving.current) return;
          if (!r.players.some((p) => p.playerId === me.id)) {
            setRoom(null);
            setPreview(r);
            return;
          }
          setPreview(null);
          setRoom(r);
          setError(null);
          if (r.matchId && r.status === "InMatch") router.replace(`/match/${r.matchId}`);
        } catch (e) {
          setError(e instanceof Error ? e.message : "Room not found.");
        } finally {
          loading.current = false;
        }
      })();
    },
    [code, me?.id],
    2000,
  );

  async function join() {
    if (joining) return;
    setJoining(true);
    try {
      setRoom(await api.joinRoom(code));
      setPreview(null);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not join the room.", "bad");
    } finally {
      setJoining(false);
    }
  }

  useEffect(() => {
    if (!me) return;
    loadCharacters()
      .then((list) => setCharacters(list.filter((c) => c.botDifficulty)))
      .catch(() => undefined);
    gameApi
      .directory({ take: 20 })
      .then((d) => setPeople(d.players))
      .catch(() => undefined);
  }, [me]);

  const isHost = room?.hostId === me?.id;

  const [leavingNow, setLeavingNow] = useState(false);
  async function leave() {
    const ok = await confirm({
      title: "Leave the room?",
      message: "You can join again with the room code while it's open. The room closes when the last player leaves.",
      confirm: "Leave room",
      cancel: "Stay",
      emoji: "🚪",
    });
    if (!ok) return;
    if (!room) {
      router.dismissTo("/"); // only looking at it: nothing to leave
      return;
    }
    if (leaving.current) return;
    leaving.current = true; // stops the poll, so a late reply can't seat them again
    setLeavingNow(true);
    await api.leaveRoom(code).catch(() => undefined);
    router.dismissTo("/");
  }

  // Android back: the same confirm as the Leave button.
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      void leave();
      return true;
    });
    return () => sub.remove();
  });

  const seated = new Set(room?.players.map((p) => p.characterId).filter(Boolean) ?? []);
  const humansOnline = people.filter((p) => !p.isBot && p.status !== "Offline" && !room?.players.some((x) => x.playerId === p.playerId)).slice(0, 6);
  const elimination = room?.format === "Elimination";

  async function seat(c: CatalogItemView) {
    if (!room) return;
    setSeating(c.id);
    try {
      setRoom(await gameApi.addBot(room.code, { characterId: c.id, difficulty: c.botDifficulty ?? undefined }));
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not seat that character.", "bad");
    } finally {
      setSeating(null);
    }
  }

  return (
    <Page>
      <Hud back />
      <TopBar onBack={() => void leave()} menu={false} title={room?.name ?? "Room"} />
      {room ? (
        <>
          <Panel style={{ alignItems: "center", gap: 6 }}>
            <Eyebrow>Room code</Eyebrow>
            <Title size={36} tone="gold" style={{ letterSpacing: 8 }}>
              {room.code}
            </Title>
            <Body muted style={{ fontSize: 12, textAlign: "center" }}>
              {room.mode === "Group" ? (elimination ? `Elimination · board ${room.targetMin ?? 0}–${room.targetMax ?? room.players.length * 5}` : `Group · ${room.rounds} rounds`) : `1v1 · first to ${room.scoreTarget}`} · {room.auctionEnabled ? "auction on" : "no auction"} · {room.players.length}/{room.maxPlayers}
              {room.slapDuel && room.slapDuel !== "Off" ? ` · slap duel ${room.slapDuel.toLowerCase()}` : ""}
              {room.powers ? " · powers on" : ""}
            </Body>
            <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 4 }}>
              {room.ruleChips.map((c) => (
                <Chip key={c}>{c}</Chip>
              ))}
            </View>
            <Btn label="Abeg join room · share link" icon="share" tone="dark" size="sm" style={{ alignSelf: "stretch" }} onPress={() => void Share.share({ message: `Join my After Round 1 room: ${code} https://afterround1.tech/room/${code}` }).catch(() => undefined)} />
          </Panel>
          <View style={s.players}>
            {room.players.map((p) => (
              <Panel flat key={p.playerId} style={s.player}>
                <Avatar id={p.avatarId} size={36} isBot={p.isBot} />
                <View style={{ flex: 1 }}>
                  <Text style={s.toggleLabel} numberOfLines={1}>
                    {p.displayName} {p.playerId === me?.id ? "(you)" : ""}
                  </Text>
                  <Text style={s.stepLabel}>
                    {p.isHost ? "Host" : p.isBot ? `Character · ${p.difficulty ?? "bot"}` : "Player"}
                    {!p.isBot && <Text style={{ color: p.online === false ? C.coral : C.greenGlow }}>{p.online === false ? " · away" : " · online"}</Text>}
                  </Text>
                </View>
              </Panel>
            ))}
            {Array.from({ length: Math.max(0, room.maxPlayers - room.players.length) }, (_, i) => (
              <View key={`empty-${i}`} style={[s.player, s.empty]}>
                <Text style={s.stepLabel}>Waiting for a player…</Text>
              </View>
            ))}
          </View>
          {isHost && room.status === "Open" && (
            <Panel style={{ gap: 8 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                <Eyebrow>Seat a character</Eyebrow>
                <Text style={s.stepLabel}>Bots play as these characters</Text>
              </View>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                {characters.map((c) => {
                  const taken = seated.has(c.id);
                  return (
                    <Pressable key={c.id} disabled={taken || seating !== null || room.players.length >= room.maxPlayers} onPress={() => void seat(c)} accessibilityLabel={`Seat ${c.name}, ${c.botDifficulty}`}>
                      <WoodTile style={[s.char, taken && { backgroundColor: "rgba(14,159,110,0.25)" }]}>
                        <Avatar id={c.assetUrl ?? "avatar-bot"} size={52} isBot />
                        <Text style={s.charName} numberOfLines={1}>
                          {c.name}
                        </Text>
                        <Text style={s.charDiff}>{c.botDifficulty?.toUpperCase()}</Text>
                        {c.powers.length > 0 && <Text style={s.charPowers}>{c.powers.map((p) => powerLook(p.kind).icon).join("")}</Text>}
                        <Text style={s.charSeat}>{taken ? "Seated" : seating === c.id ? "…" : "+ Seat"}</Text>
                      </WoodTile>
                    </Pressable>
                  );
                })}
                {characters.length === 0 &&
                  ["Chill", "Sharp", "Oga"].map((d) => (
                    <Btn key={d} label={`+ 🤖 ${d}`} tone="dark" size="sm" disabled={room.players.length >= room.maxPlayers} onPress={() => gameApi.addBot(code, { difficulty: d }).then(setRoom).catch((e: Error) => toast(e.message, "bad"))} />
                  ))}
              </ScrollView>
            </Panel>
          )}
          {room.status === "Open" && humansOnline.length > 0 && (
            <Panel flat style={{ gap: 8 }}>
              <Eyebrow>Invite people online</Eyebrow>
              {humansOnline.map((p) => (
                <View key={p.playerId} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <Avatar id={p.avatarId} size={30} />
                  <Text style={[s.toggleLabel, { flex: 1 }]} numberOfLines={1}>
                    {p.displayName}
                  </Text>
                  <Btn
                    label={invited.has(p.playerId) ? "Invited" : "Invite"}
                    tone="blue"
                    size="sm"
                    disabled={invited.has(p.playerId)}
                    onPress={() =>
                      gameApi
                        .invite({ toPlayerId: p.playerId, kind: "room", roomCode: room.code })
                        .then(() => setInvited((x) => new Set(x).add(p.playerId)))
                        .catch((e: Error) => toast(e.message, "bad"))
                    }
                  />
                </View>
              ))}
            </Panel>
          )}
          {error && <ErrorLine message={error} />}
          {isHost && (
            <Btn
              label={starting ? "Starting…" : `▶ Start match${room.players.length < 2 ? " (need 2+ players)" : ""}`}
              busy={starting}
              disabled={room.players.length < 2}
              onPress={() => {
                setStarting(true);
                api
                  .startRoom(code)
                  .then((env) => router.replace(`/match/${env.match.matchId}`))
                  .catch((e: Error) => toast(e.message, "bad"))
                  .finally(() => setStarting(false));
              }}
            />
          )}
          {isHost && room.players.some((p) => !p.isBot && p.online === false) && <Text style={[s.stepLabel, { color: C.coral, textAlign: "center" }]}>Players marked away aren&apos;t in the game right now. They&apos;ll be taken off the table when you start.</Text>}
          {!isHost && <Body muted style={{ textAlign: "center" }}>Waiting for the host to start… Keep this screen open: players who are away when the match starts are left out.</Body>}
          <Btn label={leavingNow ? "Leaving…" : "Leave room"} tone="dark" busy={leavingNow} onPress={() => void leave()} />
        </>
      ) : (
        preview ? (
          <Panel>
            <Title>{preview.name}</Title>
            <Body muted>
              {preview.mode === "OneVsOne" ? "1 v 1" : `Up to ${preview.maxPlayers} players`} · {preview.players.length} seated
              {preview.slapDuel === "Stakes" ? " · Slap duel for coins" : ""}
            </Body>
            {preview.ruleChips.length > 0 && <Body muted>{preview.ruleChips.join(" · ")}</Body>}
            {preview.status === "Open" ? (
              <Btn label={joining ? "Joining…" : "Join room"} tone="yellow" busy={joining} onPress={() => void join()} />
            ) : (
              <Body muted>This room isn&apos;t taking players right now.</Body>
            )}
            <Btn label="Not now" tone="dark" onPress={() => router.dismissTo("/")} />
          </Panel>
        ) : (
          <Body muted>{error ?? "Loading room…"}</Body>
        )
      )}
    </Page>
  );
}

const s = StyleSheet.create({
  modeCard: { flex: 1, borderRadius: 18, padding: 12, backgroundColor: "rgba(10,14,34,0.6)", borderWidth: 2, borderColor: "rgba(255,255,255,0.1)" },
  modeOn: { borderColor: C.yellow, backgroundColor: "rgba(14,159,110,0.3)" },
  modeTitle: { fontFamily: F.title, fontSize: 17, color: C.cream },
  modeSub: { fontFamily: F.body, fontSize: 11, color: C.muted },
  seg: { flexDirection: "row", gap: 6, borderRadius: 18, backgroundColor: "rgba(10,14,34,0.7)", padding: 6 },
  segItem: { borderRadius: 12, paddingHorizontal: 4, paddingVertical: 8, alignItems: "center" },
  segLabel: { fontFamily: F.heading, fontSize: 15, color: "rgba(244,235,208,0.8)" },
  segSub: { fontFamily: F.bodyBlack, fontSize: 10, color: C.muted, textAlign: "center" },
  stepper: { flex: 1, borderRadius: 14, backgroundColor: C.inkSoft, padding: 8, gap: 4 },
  stepLabel: { fontFamily: F.body, fontSize: 11, color: C.muted },
  toggle: { flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 14, backgroundColor: C.inkSoft, paddingHorizontal: 12, paddingVertical: 8 },
  toggleLabel: { fontFamily: F.bodyBlack, fontSize: 14, color: C.cream },
  players: { flexDirection: "row", flexWrap: "wrap", gap: 8, justifyContent: "space-between" },
  player: { width: "48.5%", flexDirection: "row", alignItems: "center", gap: 8, padding: 8 },
  empty: { borderRadius: 22, borderWidth: 1.5, borderStyle: "dashed", borderColor: "rgba(255,255,255,0.2)", justifyContent: "center", minHeight: 54 },
  char: { width: 92, alignItems: "center", paddingVertical: 6, gap: 2 },
  charName: { fontFamily: F.bodyBlack, fontSize: 11, color: C.cream },
  charDiff: { fontFamily: F.bodyBlack, fontSize: 9, letterSpacing: 1, color: C.yellow },
  charPowers: { position: "absolute", right: 4, top: 4, fontSize: 10, backgroundColor: "#2a0b5c", borderRadius: 999, paddingHorizontal: 3 },
  charSeat: { fontFamily: F.bodyBlack, fontSize: 10, color: C.greenGlow },
});

/** Opened from a link or a notification while signed out: the sign-in screen, not a spinner that never ends. */
export default function RoomScreenRoute() {
  const signedIn = useSession((x) => !!x.refreshToken);
  if (!signedIn) return <Redirect href="/login" />;
  return <RoomScreen />;
}
