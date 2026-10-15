import { LinearGradient } from "expo-linear-gradient";
import { useCharacter } from "@/lib/character";
import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Switch, Text, View, Platform } from "react-native";
import { useNet } from "@/lib/net";
import { useLocal } from "@/lib/session";
import { api } from "@/shared/api";
import { characters, img } from "@/shared/assets";
import { useLobbyEvents } from "@/shared/realtime";
import { Hud, TopBar } from "@/ui/chrome";
import { Body, Btn, Chip, ErrorLine, Eyebrow, Heading, Img, Marker, Panel, Title } from "@/ui/kit";
import { Icon } from "@/ui/Icon";
import { Page } from "@/ui/Page";
import { C, F } from "@/ui/theme";

const difficulties = [
  { id: "Chill", local: "chill" as const, face: "🙂", title: "Chill", sub: "A relaxed game", colors: ["#1fa874", "#0b5b3f"] as const, border: C.greenGlow },
  { id: "Sharp", local: "sharp" as const, face: "😐", title: "Sharp", sub: "A good challenge", colors: ["#b88a1c", "#6b4a0c"] as const, border: C.yellow },
  { id: "Oga", local: "oga" as const, face: "😎", title: "Oga", sub: "For real finger masters", colors: ["#a83a2f", "#5c1a14"] as const, border: C.coral },
];

const modes = [
  { n: 3, title: "First to 3", sub: "Quick game", trophy: "🥉" },
  { n: 5, title: "First to 5", sub: "Classic mode", trophy: "🥈" },
  { n: 10, title: "First to 10", sub: "For real ones", trophy: "🏆" },
];

/** Play (the web's app/play/page.tsx): quick match, or the computer (offline on the phone when there's no connection). */
export default function Play() {
  const baba = useCharacter("char-baba-byte", { name: "Baba Byte", art: characters.babaByte });
  const online = useNet((n) => n.online);
  const [scoreTarget, setScoreTarget] = useState(5);
  const [searching, setSearching] = useState(false);
  const [waited, setWaited] = useState(0);
  const [suggest, setSuggest] = useState(false);
  const [difficulty, setDifficulty] = useState("Sharp");
  const [auction, setAuction] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const announced = useRef(false);
  // The match is opened once, whichever arrives first (the lobby event or the status poll), and the search stops there.
  const opened = useRef<string | null>(null);
  const openMatch = (matchId: string) => {
    if (opened.current === matchId) return;
    opened.current = matchId;
    setSearching(false);
    router.push(`/match/${matchId}`);
  };

  useLobbyEvents((type, payload) => {
    if (type === "MatchFound") openMatch((payload as { matchId: string }).matchId);
  });

  useEffect(() => {
    if (!searching) return;
    let polling = false;
    const id = setInterval(async () => {
      if (polling) return; // a slow reply must not overlap the next poll
      polling = true;
      try {
        const st = await api.queueStatus();
        setWaited(st.waitingSeconds);
        setSuggest(st.suggestComputer);
        if (st.suggestComputer) announced.current = true;
        if (st.status === "matched" && st.matchId) openMatch(st.matchId);
        else if (st.status === "idle") setSearching(false); // dropped from the queue (e.g. the app was away too long)
      } catch {
        /* keep polling */
      } finally {
        polling = false;
      }
    }, 1500);
    return () => clearInterval(id);
  }, [searching]);

  useEffect(() => () => void api.leaveQueue().catch(() => undefined), []);

  async function start() {
    setError(null);
    announced.current = false;
    try {
      opened.current = null;
      const st = await api.queue(scoreTarget);
      if (st.status === "matched" && st.matchId) openMatch(st.matchId);
      else setSearching(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start matchmaking.");
    }
  }

  async function playComputer() {
    setError(null);
    const d = difficulties.find((x) => x.id === difficulty)!;
    // No connection: the same game, played on the phone, synced later.
    if (!online) {
      useLocal.getState().set({ difficulty: d.local, scoreTarget: Math.min(scoreTarget, 7) });
      router.push(`/computer/match?difficulty=${d.local}&to=${scoreTarget === 10 ? 7 : scoreTarget}`);
      return;
    }
    setBusy(true);
    try {
      const env = await api.computerMatch(difficulty, scoreTarget, auction);
      router.push(`/match/${env.match.matchId}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start a computer match.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Page tabs>
      <Hud />
      <TopBar back={false} menu={false} eyebrow="Count · Guess · Outsmart" title={searching ? (suggest ? "No player found" : "Searching…") : "Play"} />

      {!searching ? (
        <Panel>
          <Heading style={{ textAlign: "center", fontSize: 20 }}>
            🎮 Select Game <Text style={{ color: C.yellow }}>Mode</Text>
          </Heading>
          <Body muted style={{ textAlign: "center", fontSize: 12 }}>
            How many rounds to win?
          </Body>
          <View style={s.modes}>
            {modes.map((m) => {
              const on = scoreTarget === m.n;
              return (
                <Pressable key={m.n} onPress={() => setScoreTarget(m.n)} accessibilityRole="radio" accessibilityState={{ selected: on }} style={{ flex: 1 }}>
                  <LinearGradient colors={on ? [C.green, C.greenDeep] : ["rgba(10,14,34,0.7)", "rgba(10,14,34,0.7)"]} style={[s.mode, on && s.modeOn]}>
                    <Text style={{ fontSize: 30 }}>{m.trophy}</Text>
                    <Text style={s.modeTitle}>{m.title}</Text>
                    <Text style={s.modeSub}>{m.sub}</Text>
                  </LinearGradient>
                </Pressable>
              );
            })}
          </View>
          <Btn label={online ? "Find a player" : "Find a player (online)"} icon="search" size="xl" disabled={!online} onPress={() => void start()} style={{ marginTop: 14 }} />
          {!online && (
            <Body muted style={{ textAlign: "center", fontSize: 12, marginTop: 8 }}>
              You&apos;re offline. Play the computer below; it syncs when you&apos;re back.
            </Body>
          )}
        </Panel>
      ) : (
        <Panel style={{ alignItems: "center", gap: 10 }}>
          <ActivityIndicator size="large" color={C.greenGlow} />
          <Body style={{ textAlign: "center" }}>{suggest ? "No worries! Play against our computer opponent while we keep searching for a human player." : `First to ${scoreTarget}. Searching for ${waited}s…`}</Body>
          <Btn
            label="Cancel search"
            tone="dark"
            onPress={() => {
              api.leaveQueue().catch(() => undefined);
              setSearching(false);
            }}
          />
        </Panel>
      )}

      <Panel tone="green" style={{ padding: 0, overflow: "hidden" }}>
        <View style={s.babaWrap}>
          <Img source={img(baba.art)} style={s.baba} contentFit="contain" contentPosition="bottom" accessibilityLabel={`${baba.name}, the computer opponent`} />
          <View style={s.babaSide}>
            <View style={s.bubble}>
              <Text style={s.bubbleText}>I&apos;m your computer opponent!</Text>
              <Text style={[s.bubbleText, { fontSize: 19 }]}>Let&apos;s play!</Text>
            </View>
            <Title size={28}>{baba.name}</Title>
            <Text style={s.always}>ALWAYS FAIR · ALWAYS A GOOD GAME</Text>
            <Chip style={{ borderColor: C.greenGlow, backgroundColor: "rgba(10,14,34,0.5)" }}>
              <Icon name="robot" size={14} color={C.greenGlow} />
              <Text style={{ fontFamily: F.bodyBlack, fontSize: 11, color: C.greenGlow }}>Computer opponent</Text>
            </Chip>
          </View>
        </View>
        <View style={s.babaBottom}>
          <Eyebrow style={{ textAlign: "center", color: "rgba(244,235,208,0.8)" }}>Choose difficulty</Eyebrow>
          <View style={s.diffs}>
            {difficulties.map((d) => {
              const on = difficulty === d.id;
              return (
                <Pressable key={d.id} onPress={() => setDifficulty(d.id)} accessibilityRole="radio" accessibilityState={{ selected: on }} style={{ flex: 1 }}>
                  <LinearGradient colors={d.colors} style={[s.diff, { borderColor: d.border, opacity: on ? 1 : 0.6 }, on && { transform: [{ translateY: -4 }] }]}>
                    <Text style={{ fontSize: 28 }}>{d.face}</Text>
                    <Text style={s.modeTitle}>{d.title}</Text>
                    <Text style={s.modeSub}>{d.sub}</Text>
                  </LinearGradient>
                </Pressable>
              );
            })}
          </View>
          <Eyebrow style={{ textAlign: "center", color: "rgba(244,235,208,0.8)", marginTop: 12 }}>Game rules (same for both players)</Eyebrow>
          <View style={s.rules}>
            <Rule icon={<Icon name="check" size={20} color={C.greenGlow} />} text="Zero allowed" />
            <Rule icon={<Text style={{ fontSize: 16 }}>🚫</Text>} text="No repeat fingers" />
            <Rule icon={<Icon name="target" size={20} color={C.yellow} />} text="Feasible targets only" />
          </View>
          {online && (
            <View style={s.auction}>
              <View style={{ flex: 1 }}>
                <Text style={s.auctionTitle}>Number reservation auction</Text>
                <Body muted style={{ fontSize: 11 }}>
                  Optional, casual only. Costs Game Coins; lost bids refunded.
                </Body>
              </View>
              <Switch value={auction} onValueChange={setAuction} trackColor={{ true: C.green, false: "rgba(255,255,255,0.15)" }} thumbColor="#fff" accessibilityLabel="Number reservation auction" />
            </View>
          )}
          <Btn label="Play Computer" sub={online ? `Start a game with ${baba.name}` : "Offline · on this phone"} tone="yellow" size="xl" align="left" busy={busy} icon="play" onPress={() => void playComputer()} style={{ marginTop: 14 }} />
        </View>
      </Panel>
      {Platform.OS === "android" && (
        <Btn label="Play nearby" sub="Challenge a friend next to you · no internet" icon="users" tone="blue" size="xl" align="left" onPress={() => router.push("/nearby")} />
      )}
      {error && <ErrorLine message={error} />}
      <Marker style={{ textAlign: "center" }}>Naija plays together</Marker>
    </Page>
  );
}

function Rule({ icon, text }: { icon: React.ReactNode; text: string }) {
  return (
    <View style={s.rule}>
      {icon}
      <Text style={s.ruleText}>{text}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  modes: { flexDirection: "row", gap: 8, marginTop: 12 },
  mode: { alignItems: "center", borderRadius: 18, paddingVertical: 12, paddingHorizontal: 4, borderWidth: 1.5, borderColor: "rgba(255,255,255,0.12)" },
  modeOn: { borderColor: C.yellow, borderWidth: 3, transform: [{ translateY: -4 }] },
  modeTitle: { fontFamily: F.heading, fontSize: 15, color: C.cream, marginTop: 4, textAlign: "center" },
  modeSub: { fontFamily: F.body, fontSize: 10, color: "rgba(244,235,208,0.75)", textAlign: "center" },
  babaWrap: { height: 224, flexDirection: "row" },
  baba: { position: "absolute", left: -6, bottom: 0, width: "46%", height: 224 },
  babaSide: { position: "absolute", left: "44%", right: 12, top: 12, gap: 6 },
  bubble: { backgroundColor: C.cream, borderRadius: 16, paddingHorizontal: 10, paddingVertical: 8 },
  bubbleText: { fontFamily: F.heading, fontSize: 14, color: C.woodDark, textAlign: "center" },
  always: { fontFamily: F.bodyBlack, fontSize: 8, letterSpacing: 2, color: "rgba(244,235,208,0.8)" },
  babaBottom: { backgroundColor: "rgba(10,14,34,0.4)", padding: 16 },
  diffs: { flexDirection: "row", gap: 8, marginTop: 8 },
  diff: { alignItems: "center", borderRadius: 18, borderWidth: 2, padding: 8 },
  rules: { flexDirection: "row", gap: 8, marginTop: 8 },
  rule: { flex: 1, alignItems: "center", gap: 4, borderRadius: 14, backgroundColor: "rgba(10,14,34,0.6)", padding: 8 },
  ruleText: { fontFamily: F.bodyBlack, fontSize: 11, color: C.cream, textAlign: "center" },
  auction: { flexDirection: "row", alignItems: "center", gap: 12, borderRadius: 14, backgroundColor: "rgba(10,14,34,0.6)", paddingHorizontal: 12, paddingVertical: 8, marginTop: 12 },
  auctionTitle: { fontFamily: F.bodyBlack, fontSize: 13, color: C.cream },
});
