import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, Share, StyleSheet, Switch, Text, View } from "react-native";
import { useLiveLoad } from "@/lib/net";
import { sfx } from "@/lib/sound";
import { api } from "@/shared/api";
import { WEB_BASE } from "@/shared/assets";
import { useLobbyEvents } from "@/shared/realtime";
import { useSession } from "@/shared/session";
import type { ChallengeView, PlayerView } from "@/shared/types";
import { TopBar } from "@/ui/chrome";
import { Avatar, Body, Btn, ErrorLine, Eyebrow, Heading, KenteStrip, Marker, Panel, Title } from "@/ui/kit";
import { Icon } from "@/ui/Icon";
import { Page } from "@/ui/Page";
import { C, F } from "@/ui/theme";

/** Challenge a player (the web's app/challenge/page.tsx): pick a rival who is online, set the rules, send it or share a link. */
export default function ChallengeScreen() {
  const me = useSession((s) => s.player);
  const [players, setPlayers] = useState<PlayerView[]>([]);
  const [rival, setRival] = useState<PlayerView | null>(null);
  const [scoreTarget, setScoreTarget] = useState(3);
  const [useAuction, setUseAuction] = useState(true);
  const [ranked, setRanked] = useState(false);
  const [challenge, setChallenge] = useState<ChallengeView | null>(null);
  const [shared, setShared] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useLiveLoad(
    () => {
      if (!me) return;
      api
        .onlinePlayers()
        .then((list) => setPlayers(list.filter((p) => p.id !== me.id)))
        .catch(() => undefined);
    },
    [me?.id],
    10000,
  );

  useLobbyEvents((type, payload) => {
    if (type === "ChallengeAccepted") {
      sfx("notify");
      router.push(`/match/${(payload as { matchId: string }).matchId}`);
    }
    if (type === "ChallengeDeclined") {
      sfx("error");
      setError("Your rival declined. Try someone else or share the link.");
    }
  });

  // Also check by polling, in case the socket missed it.
  useEffect(() => {
    if (!challenge?.token) return;
    const id = setInterval(async () => {
      try {
        const c = await api.challengeByToken(challenge.token!);
        if (c.status === "Accepted" && c.matchId) router.push(`/match/${c.matchId}`);
        if (c.status === "Expired") setError("Challenge expired.");
      } catch {
        /* keep waiting */
      }
    }, 2500);
    return () => clearInterval(id);
  }, [challenge]);

  async function send(linkOnly = false) {
    setError(null);
    try {
      const c = await api.createChallenge({ challengedPlayerId: linkOnly ? undefined : rival?.id, scoreTarget, ranked, useAuction: ranked ? false : useAuction });
      setChallenge(c);
      sfx("whoosh");
      if (linkOnly) await share(c);
    } catch (e) {
      sfx("error");
      setError(e instanceof Error ? e.message : "Could not send challenge.");
    }
  }

  async function share(c: ChallengeView) {
    const url = `${WEB_BASE}/challenge/${c.token}`;
    try {
      await Share.share({ title: "After Round 1 challenge", message: `${me?.displayName} dey challenge you. First to ${c.scoreTarget}! ${url}` });
      setShared(true);
    } catch {
      /* cancelled */
    }
  }

  return (
    <Page>
      <TopBar right={<Marker style={{ fontSize: 12, textAlign: "right", transform: [{ rotate: "-6deg" }] }}>{"Same hands\nbigger vibes"}</Marker>} />
      <View style={{ alignItems: "center", gap: 6, marginTop: -6 }}>
        <Title size={38}>
          Challenge <Text style={{ color: C.yellow }}>Player</Text>
        </Title>
        <View style={{ width: 160, borderRadius: 4, overflow: "hidden" }}>
          <KenteStrip height={6} />
        </View>
        <Eyebrow>Pick a rival. Set the rules. Let&apos;s play!</Eyebrow>
      </View>

      <View style={{ gap: 6 }}>
        <Eyebrow>Online now</Eyebrow>
        {players.length === 0 ? (
          <Panel flat>
            <Body muted style={{ fontSize: 13 }}>
              Nobody else is online right now. Share a challenge link instead, or play the computer.
            </Body>
          </Panel>
        ) : (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10, paddingVertical: 4 }}>
            {players.map((p) => (
              <Pressable
                key={p.id}
                onPress={() => {
                  sfx("select");
                  setRival(p);
                }}
                style={[s.rival, rival?.id === p.id && s.rivalOn]}
                accessibilityRole="radio"
                accessibilityState={{ selected: rival?.id === p.id }}
                accessibilityLabel={p.displayName}
              >
                <Avatar id={p.avatarId} size={52} ring={p.online ? C.greenGlow : undefined} />
                <Text style={s.rivalName} numberOfLines={1}>
                  {p.displayName}
                </Text>
                <Text style={s.small}>Lvl {p.level}</Text>
              </Pressable>
            ))}
          </ScrollView>
        )}
      </View>

      {rival && (
        <Panel style={{ flexDirection: "row", gap: 12, padding: 12 }}>
          <LinearGradient colors={[C.green, C.greenDeep]} style={s.rivalPhoto}>
            <Avatar id={rival.avatarId} size={84} />
            <View style={s.onlineTag}>
              <View style={s.dot} />
              <Text style={s.onlineText}>Online</Text>
            </View>
          </LinearGradient>
          <View style={{ flex: 1, gap: 3 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Heading style={{ flex: 1 }} numberOfLines={1}>
                {rival.displayName}
              </Heading>
              <Text style={s.level}>👑 Lvl {rival.level}</Text>
            </View>
            <Text style={s.small}>🇳🇬 {rival.city ?? "Nigeria"}</Text>
            {rival.tagline ? <Text style={[s.small, { color: "rgba(244,235,208,0.8)" }]}>{rival.tagline}</Text> : null}
            <View style={{ flexDirection: "row", gap: 6, marginTop: 4 }}>
              <Stat label="Wins" value={rival.wins} tone={[C.green, C.greenDeep]} />
              <Stat label="Losses" value={rival.losses} tone={["#2b3366", C.inkSoft]} />
              <Stat label="Streak" value={rival.winStreak} tone={["#8a5a16", "#4d2c12"]} />
            </View>
          </View>
        </Panel>
      )}

      <Heading style={{ textAlign: "center" }}>
        🎮 Select Game <Text style={{ color: C.yellow }}>Mode</Text>
      </Heading>
      <View style={{ flexDirection: "row", gap: 8 }}>
        {(
          [
            [3, "Quick game", "🥉"],
            [5, "Classic mode", "🥈"],
            [10, "For real ones", "🏆"],
          ] as const
        ).map(([n, sub, icon]) => {
          const on = scoreTarget === n;
          const inner = (
            <>
              <Text style={{ fontSize: 28 }}>{icon}</Text>
              <Text style={s.modeName}>First to {n}</Text>
              <Text style={s.small}>{sub}</Text>
            </>
          );
          return (
            <Pressable
              key={n}
              onPress={() => {
                sfx("select");
                setScoreTarget(n);
              }}
              style={{ flex: 1 }}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
            >
              {on ? (
                <LinearGradient colors={[C.green, C.greenDeep]} style={[s.mode, s.modeOn]}>
                  {inner}
                </LinearGradient>
              ) : (
                <View style={[s.mode, s.modeOff]}>{inner}</View>
              )}
            </Pressable>
          );
        })}
      </View>

      <Panel style={{ gap: 8 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Icon name="shield" size={40} color={C.greenGlow} />
          <View style={{ flex: 1 }}>
            <Heading>Fair Play Rules</Heading>
            <Text style={s.small}>Let&apos;s keep it real.</Text>
          </View>
          <View style={{ gap: 3 }}>
            {["Zero allowed", "No repeat fingers", "Unique targets"].map((r) => (
              <View key={r} style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                <View style={s.tick}>
                  <Icon name="check" size={10} color={C.ink} />
                </View>
                <Text style={s.rule}>{r}</Text>
              </View>
            ))}
          </View>
        </View>
        <Marker style={{ color: C.yellow, textAlign: "right" }}>Skill, not luck</Marker>
        <Toggle label="Ranked match" sub="Auction is always off in ranked." value={ranked} onChange={setRanked} />
        <Toggle
          label="Number reservation auction"
          sub={ranked ? "Auction disabled in ranked matches." : "Optional. Bids use Game Coins; lost bids are refunded."}
          value={!ranked && useAuction}
          disabled={ranked}
          onChange={setUseAuction}
        />
      </Panel>

      {challenge && (
        <Panel flat style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Text style={{ fontSize: 24 }}>📨</Text>
          <Body style={{ flex: 1, fontSize: 13 }}>
            <Text style={{ fontFamily: F.bodyBlack }}>Challenge sent.</Text> Waiting for {challenge.challengedName ?? "someone with your link"} to accept…
          </Body>
        </Panel>
      )}
      {error && <ErrorLine message={error} />}

      <Btn label="Send Challenge" icon="send" size="xl" right={<Text style={s.chev}>›</Text>} disabled={!rival} onPress={() => void send(false)} />
      <Btn label={shared ? "Link shared!" : "Share Challenge Link"} icon="link" tone="dark" onPress={() => void (challenge ? share(challenge) : send(true))} />
      <Text style={s.footer}>NIGERIAN GAMES · BRIGHTER TOGETHER</Text>
    </Page>
  );
}

function Stat({ label, value, tone }: { label: string; value: number; tone: readonly [string, string] }) {
  return (
    <LinearGradient colors={tone} style={s.stat}>
      <Text style={s.statValue}>{value}</Text>
      <Text style={s.statLabel}>{label}</Text>
    </LinearGradient>
  );
}

function Toggle({ label, sub, value, onChange, disabled = false }: { label: string; sub?: string; value: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <View style={[s.toggle, disabled && { opacity: 0.5 }]}>
      <View style={{ flex: 1 }}>
        <Text style={s.toggleLabel}>{label}</Text>
        {sub && <Text style={s.small}>{sub}</Text>}
      </View>
      <Switch value={value} disabled={disabled} onValueChange={onChange} trackColor={{ true: C.green, false: "rgba(255,255,255,0.15)" }} thumbColor="#fff" accessibilityLabel={label} />
    </View>
  );
}

const s = StyleSheet.create({
  small: { fontFamily: F.body, fontSize: 11, color: C.muted },
  rival: { width: 84, alignItems: "center", padding: 8, borderRadius: 18, backgroundColor: "rgba(10,14,34,0.5)", borderWidth: 2, borderColor: "transparent" },
  rivalOn: { backgroundColor: "rgba(31,169,113,0.3)", borderColor: C.yellow, transform: [{ translateY: -3 }] },
  rivalName: { fontFamily: F.bodyBlack, fontSize: 12, color: C.cream, marginTop: 4 },
  rivalPhoto: { width: 110, borderRadius: 16, alignItems: "center", justifyContent: "center", paddingVertical: 10 },
  onlineTag: { position: "absolute", left: 6, bottom: 6, flexDirection: "row", alignItems: "center", gap: 4, borderRadius: 999, backgroundColor: "rgba(10,14,34,0.8)", paddingHorizontal: 7, paddingVertical: 2 },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: C.greenGlow },
  onlineText: { fontFamily: F.bodyBlack, fontSize: 10, color: C.cream },
  level: { fontFamily: F.bodyBlack, fontSize: 10, color: C.yellow, borderWidth: 1, borderColor: C.gold, borderRadius: 7, paddingHorizontal: 5 },
  stat: { flex: 1, alignItems: "center", borderRadius: 10, paddingVertical: 4 },
  statValue: { fontFamily: F.heading, fontSize: 18, color: C.cream },
  statLabel: { fontFamily: F.body, fontSize: 10, color: "rgba(244,235,208,0.8)" },
  mode: { alignItems: "center", paddingVertical: 12, borderRadius: 18 },
  modeOn: { borderWidth: 3, borderColor: C.yellow, transform: [{ translateY: -3 }] },
  modeOff: { backgroundColor: "rgba(10,14,34,0.6)", borderWidth: 1.5, borderColor: "rgba(255,255,255,0.12)" },
  modeName: { fontFamily: F.heading, fontSize: 16, color: C.cream },
  tick: { width: 16, height: 16, borderRadius: 8, backgroundColor: C.green, alignItems: "center", justifyContent: "center" },
  rule: { fontFamily: F.bodyBlack, fontSize: 11, color: C.cream },
  toggle: { flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 14, backgroundColor: "rgba(10,14,34,0.6)", paddingHorizontal: 12, paddingVertical: 8 },
  toggleLabel: { fontFamily: F.bodyBlack, fontSize: 14, color: C.cream },
  chev: { fontFamily: F.heading, fontSize: 26, color: C.ink },
  footer: { fontFamily: F.bodyBlack, fontSize: 10, letterSpacing: 3, color: "rgba(244,235,208,0.5)", textAlign: "center", marginTop: 8 },
});
