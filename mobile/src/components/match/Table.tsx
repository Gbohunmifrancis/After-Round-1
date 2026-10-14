import { LinearGradient } from "expo-linear-gradient";
import { useEffect, useRef, useState } from "react";
import { Animated, Easing, StyleSheet, Text, Vibration, View } from "react-native";
import { sfx, sound } from "@/lib/sound";
import { API_URL, authFetch } from "@/shared/http";
import type { MatchPlayerView, MatchView, PowerStateView } from "@/shared/types";
import { Avatar, Btn, Heading, Panel, Title, WoodTile } from "@/ui/kit";
import { C, F } from "@/ui/theme";
import { usePrefs } from "@/shared/session";

/** The web's TurnPrompt, LoopOffer, Chant and Powers components for React Native. */

export const CHANT_LINES = ["After round one", "original Panadol Extra", "otungbede ooh", "gbede ooh", "gbede ooh", "gbede ooh"];

function useSecondsLeft(deadline: string | null | undefined, serverOffset: number) {
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    if (!deadline) return;
    const tick = () => setLeft(Math.max(0, Math.ceil((Date.parse(deadline) - (Date.now() + serverOffset)) / 1000)));
    tick();
    const id = setInterval(tick, 250);
    return () => clearInterval(id);
  }, [deadline, serverOffset]);
  return deadline ? left : null;
}

function Pulse({ children }: { children: React.ReactNode }) {
  const [v] = useState(() => new Animated.Value(1));
  const reduced = usePrefs((p) => p.reducedMotion);
  useEffect(() => {
    if (reduced) return; // reduce motion: no endless pulsing
    const a = Animated.loop(Animated.sequence([Animated.timing(v, { toValue: 1.05, duration: 520, easing: Easing.inOut(Easing.quad), useNativeDriver: true }), Animated.timing(v, { toValue: 1, duration: 520, easing: Easing.inOut(Easing.quad), useNativeDriver: true })]));
    a.start();
    return () => a.stop();
  }, [v, reduced]);
  return <Animated.View style={{ transform: [{ scale: v }] }}>{children}</Animated.View>;
}

/** What the table is waiting for, spelled out large (with a buzz when it's your turn). Nobody is ever played for. */
export function TurnPrompt({ match, me, myTurn, watching, serverOffset }: { match: MatchView; me: string; myTurn: boolean; watching: boolean; serverOffset: number }) {
  const phase = match.phase;
  const waiting = (match.waitingFor ?? []).filter((id) => id !== me);
  const iAmLate = !!match.overtime && (match.waitingFor ?? []).includes(me);
  const left = useSecondsLeft(match.phaseDeadline, serverOffset);
  const buzzed = useRef<string | null>(null);
  const key = `${match.roundIndex}:${phase}`;
  useEffect(() => {
    if (!myTurn || watching || buzzed.current === key) return;
    buzzed.current = key;
    Vibration.vibrate([0, 60, 40, 60]);
  }, [myTurn, watching, key]);

  const people = (ids: string[]) => ids.map((id) => match.players.find((p) => p.playerId === id)).filter((p): p is MatchPlayerView => !!p);
  const names = (ids: string[]) => {
    const list = people(ids).map((p) => p.displayName);
    return list.length <= 2 ? list.join(" and ") : `${list.slice(0, 2).join(", ")} and ${list.length - 2} more`;
  };

  if (phase === "Lobby") {
    if (!waiting.length) return null;
    return (
      <WoodTile style={s.row}>
        <View style={{ flexDirection: "row" }}>
          {people(waiting).map((p, i) => (
            <View key={p.playerId} style={{ marginLeft: i ? -8 : 0 }}>
              <Avatar id={p.avatarId} size={30} isBot={p.isBot} />
            </View>
          ))}
        </View>
        <View style={{ flex: 1 }}>
          <Text style={s.strong}>Waiting for {names(waiting)} to join the table…</Text>
          <Text style={s.small}>The game starts when everybody is in.</Text>
        </View>
      </WoodTile>
    );
  }
  if ((phase !== "TargetSelection" && phase !== "FingerSelection") || watching) return null;
  if (iAmLate) {
    return (
      <LinearGradient colors={[C.coral, "#a3291d"]} style={s.late} accessibilityRole="alert">
        <Title size={22}>{phase === "TargetSelection" ? "PICK YOUR NUMBER NOW!" : "LAY YOUR HAND NOW!"}</Title>
        <Text style={[s.strong, { textAlign: "center" }]}>Everybody is waiting for you. Move in {left ?? "…"}s or you forfeit this match.</Text>
      </LinearGradient>
    );
  }
  if (myTurn) {
    return (
      <View style={{ alignItems: "center" }}>
        <Pulse>
          <LinearGradient colors={["#ffe27a", C.yellowDeep]} style={s.turn}>
            <Text style={s.turnTitle}>{phase === "TargetSelection" ? "👇 PICK YOUR NUMBER" : "✋ LAY YOUR FINGERS"}</Text>
            <Text style={s.turnSub}>{phase === "TargetSelection" ? "Tap the total you think all hands will make." : `Tap how many fingers you'll show for your ${match.selectedTargets[me] ?? ""}.`}</Text>
          </LinearGradient>
        </Pulse>
      </View>
    );
  }
  if (!waiting.length) return null;
  return (
    <View style={s.waiting}>
      <View style={s.dot} />
      <View style={{ flexDirection: "row" }}>
        {people(waiting)
          .slice(0, 4)
          .map((p, i) => (
            <View key={p.playerId} style={{ marginLeft: i ? -8 : 0 }}>
              <Avatar id={p.avatarId} size={26} isBot={p.isBot} />
            </View>
          ))}
      </View>
      <Text style={[s.strong, { flex: 1 }]}>
        Locked in ✓ Waiting for {names(waiting)} to {phase === "TargetSelection" ? "pick a number" : "lay a hand"}…
      </Text>
    </View>
  );
}

const OFFER_AT = 3;
const BREAK_AT = 8;

/** After a run of misses: which fingers can still make your number, and an offer to pick fresh numbers (everyone must agree). */
export function LoopOffer({ match, me, myTarget }: { match: MatchView; me: string; myTarget: number | null | undefined }) {
  const [busy, setBusy] = useState(false);
  const misses = match.missStreak ?? 0;
  if (match.phase !== "FingerSelection" || misses < OFFER_AT) return null;
  const votes = match.freshNumberVotes ?? [];
  const iVoted = votes.includes(me);
  const others = match.players.filter((p) => p.active && !p.escaped && p.playerId !== me);
  const otherVoted = others.filter((p) => !p.isBot && votes.includes(p.playerId));
  const fingers = match.snapshot?.playerFingers ?? {};
  const mine = fingers[me]?.legalValues ?? [];
  let reach = new Set<number>([0]);
  for (const o of others) {
    const legal = fingers[o.playerId]?.legalValues ?? [0, 1, 2, 3, 4, 5];
    const next = new Set<number>();
    for (const sum of reach) for (const f of legal) next.add(sum + f);
    reach = next;
  }
  const good = myTarget == null ? [] : mine.filter((f) => reach.has(myTarget - f));
  async function accept() {
    setBusy(true);
    try {
      await authFetch(`${API_URL}/api/v1/matches/${match.matchId}/fresh-numbers`, { method: "POST" });
      sfx("lock");
    } catch {
      /* the next refresh shows the state */
    } finally {
      setBusy(false);
    }
  }
  return (
    <LinearGradient colors={["#2a0b5c", C.inkDeep]} style={s.loop}>
      <Text style={s.strong}>🔁 {misses} misses in a row: you&apos;re going round in circles.</Text>
      {good.length > 0 && myTarget != null && (
        <Text style={s.small}>
          <Text style={{ color: C.yellow }}>Suggestion:</Text> for your {myTarget}, lay {good.join(" or ")}. Those can still make it with what {others.length === 1 ? others[0].displayName : "the others"} can show.
        </Text>
      )}
      <Btn label={iVoted ? "Waiting for the others…" : otherVoted.length > 0 ? `${otherVoted[0].displayName} offered: accept new numbers` : "Offer: pick new numbers"} tone="yellow" size="sm" busy={busy} disabled={iVoted} onPress={() => void accept()} />
      <Text style={[s.small, { color: C.muted, fontSize: 10 }]}>Everyone must agree. After {BREAK_AT} misses the table picks fresh numbers by itself.</Text>
    </LinearGradient>
  );
}

/** The table's song: the call at each new round, "gbede ooh" (with its drum hit) on every drop, at the table's tempo. */
export function useChant(match: MatchView | null, enabled: boolean) {
  const [line, setLine] = useState<number | null>(null);
  const [gbede, setGbede] = useState<string | null>(null);
  const roundSung = useRef<string | null>(null);
  const dropSung = useRef<string | null>(null);
  const bpm = match?.bpm ?? 96;
  const beatMs = 60000 / bpm;
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  const later = (fn: () => void, ms: number) => timers.current.push(setTimeout(fn, ms));

  useEffect(() => {
    sound.setChantTempo(bpm);
  }, [bpm]);

  const roundKey = match && match.phase === "TargetSelection" ? `${match.matchId}:${match.roundIndex}` : null;
  useEffect(() => {
    if (!enabled || !roundKey || roundSung.current === roundKey) return;
    roundSung.current = roundKey;
    [0, 1, 2].forEach((i) => later(() => setLine(i), i * beatMs * 2));
    later(() => setLine(null), 3 * beatMs * 2 + beatMs);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, roundKey, beatMs]);

  const dropKey = match && match.phase === "Reveal" ? (match.lastResult?.resultHash ?? null) : null;
  useEffect(() => {
    if (!enabled || !dropKey || dropSung.current === dropKey) return;
    dropSung.current = dropKey;
    sound.sing("gbede");
    later(() => setGbede(dropKey), Math.max(0, beatMs * 0.75));
    later(() => setGbede((cur) => (cur === dropKey ? null : cur)), beatMs * 0.75 + 1400);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, dropKey, beatMs]);

  return { line, gbede, beatMs };
}

export function ChantStrip({ line }: { line: number | null }) {
  if (line === null) return null;
  return (
    <View style={s.chant} pointerEvents="none">
      {CHANT_LINES.slice(0, 3).map((l, i) => (
        <Text key={l} style={[s.chantLine, i === line ? { color: C.yellow, transform: [{ scale: 1.1 }] } : { color: i < line ? "rgba(244,235,208,0.6)" : "rgba(244,235,208,0.3)" }]}>
          {l}
          {i < 2 ? "…" : "!"}
        </Text>
      ))}
    </View>
  );
}

export function GbedeBurst({ show }: { show: string | null }) {
  const [v] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!show) return;
    v.setValue(0);
    Animated.spring(v, { toValue: 1, friction: 4, tension: 120, useNativeDriver: true }).start();
  }, [show, v]);
  if (!show) return null;
  return (
    <Animated.View pointerEvents="none" style={[s.gbede, { opacity: v, transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [1.8, 1] }) }] }]}>
      <Title size={40} tone="gold">
        GBEDE OOH!
      </Title>
    </Animated.View>
  );
}

export const POWER_LOOK: Record<string, { icon: string; short: string; tone: [string, string] }> = {
  ThirdEye: { icon: "👁️", short: "Third Eye", tone: ["#7b2ff7", "#3a0f7a"] },
  Shapeshift: { icon: "🌀", short: "Shapeshift", tone: ["#2fb3f7", "#0f3f7a"] },
  IronPalm: { icon: "🛡️", short: "Iron Palm", tone: ["#8a9bb5", "#2f3b52"] },
  DoubleSlap: { icon: "👋", short: "Double Slap", tone: ["#ff7a6b", "#8f2f26"] },
  CoinLeech: { icon: "🪙", short: "Coin Leech", tone: ["#ffd34d", "#8a5a06"] },
  SlowNeedle: { icon: "🐢", short: "Slow Needle", tone: ["#2ed38f", "#075c40"] },
  SteadyBreath: { icon: "🫁", short: "Steady Breath", tone: ["#7fd8c0", "#1f6b4f"] },
  CarriedAway: { icon: "😵‍💫", short: "Carried Away", tone: ["#f6c744", "#7a3d0f"] },
};

export function powerLook(kind: string) {
  return POWER_LOOK[kind] ?? { icon: "⚡", short: kind, tone: ["#c264ff", "#4a1060"] as [string, string] };
}

export function PowerBadges({ powers, compact = false }: { powers: PowerStateView[]; compact?: boolean }) {
  if (!powers.length) return null;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }} accessibilityLabel="Diabolical powers">
      {powers.map((p) => {
        const look = powerLook(p.kind);
        const passive = p.kind === "SteadyBreath";
        const out = !passive && p.usesLeft <= 0;
        return (
          <LinearGradient key={p.kind} colors={look.tone} style={[s.badge, out && { opacity: 0.4 }]}>
            <Text style={{ fontSize: 11 }}>{look.icon}</Text>
            {!compact && <Text style={s.badgeText}>{look.short}</Text>}
            <Text style={s.badgeCount}>{passive ? "∞" : out ? "0" : `×${p.usesLeft}`}</Text>
          </LinearGradient>
        );
      })}
    </View>
  );
}

/** Third Eye: peek at one locked finger (the table is told a peek happened, not what was seen). */
export function ThirdEyePanel({ usesLeft, opponents, locked, peeks, busy, onPeek }: { usesLeft: number; opponents: MatchPlayerView[]; locked: string[]; peeks: Record<string, number>; busy: boolean; onPeek: (playerId: string) => void }) {
  if (usesLeft <= 0 && Object.keys(peeks).length === 0) return null;
  return (
    <Panel flat style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <LinearGradient colors={["#7b2ff7", "#3a0f7a"]} style={s.eye}>
          <Text style={{ fontSize: 18 }}>👁️</Text>
        </LinearGradient>
        <View style={{ flex: 1 }}>
          <Heading style={{ fontSize: 16 }}>Third Eye</Heading>
          <Text style={[s.small, { color: C.muted }]}>{usesLeft > 0 ? `Peek at one locked finger · ${usesLeft} left. The table will know.` : "Used up for this match."}</Text>
        </View>
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {opponents.map((o) => {
          const value = peeks[o.playerId];
          const isLocked = locked.includes(o.playerId);
          return (
            <View key={o.playerId} style={s.peekRow}>
              <Avatar id={o.avatarId} size={28} isBot={o.isBot} />
              <Text style={[s.strong, { flex: 1, fontSize: 12 }]} numberOfLines={1}>
                {o.displayName}
              </Text>
              {value !== undefined ? (
                <View style={s.peekValue}>
                  <Text style={{ fontFamily: F.heading, fontSize: 15, color: C.ink }}>{value}</Text>
                </View>
              ) : usesLeft > 0 ? (
                <Btn label={isLocked ? "Peek" : "Not locked"} tone="blue" size="sm" disabled={!isLocked || busy} onPress={() => onPeek(o.playerId)} />
              ) : (
                <Text style={[s.small, { color: C.muted }]}>—</Text>
              )}
            </View>
          );
        })}
      </View>
    </Panel>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 8, padding: 8 },
  strong: { fontFamily: F.bodyBlack, fontSize: 13, color: C.cream },
  small: { fontFamily: F.body, fontSize: 11, color: "rgba(244,235,208,0.85)" },
  late: { borderRadius: 18, padding: 12, alignItems: "center", gap: 4, borderWidth: 3, borderColor: "#ffe27a" },
  turn: { borderRadius: 18, paddingHorizontal: 18, paddingVertical: 8, alignItems: "center", borderBottomWidth: 6, borderBottomColor: "#7a5208" },
  turnTitle: { fontFamily: F.title, fontSize: 24, color: C.ink },
  turnSub: { fontFamily: F.bodyBlack, fontSize: 12, color: "rgba(17,22,46,0.8)", textAlign: "center" },
  waiting: { flexDirection: "row", alignItems: "center", gap: 8, borderRadius: 16, backgroundColor: "rgba(10,14,34,0.8)", paddingHorizontal: 12, paddingVertical: 8, borderWidth: 1.5, borderColor: "rgba(46,211,143,0.6)" },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: C.greenGlow },
  loop: { borderRadius: 18, padding: 12, gap: 8, borderWidth: 1.5, borderColor: C.bot },
  chant: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 8, marginTop: 4 },
  chantLine: { fontFamily: F.marker, fontSize: 14 },
  gbede: { position: "absolute", left: 0, right: 0, top: 0, alignItems: "center", zIndex: 20 },
  badge: { flexDirection: "row", alignItems: "center", gap: 4, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  badgeText: { fontFamily: F.bodyBlack, fontSize: 11, color: C.soft },
  badgeCount: { fontFamily: F.bodyBlack, fontSize: 10, color: C.soft, backgroundColor: "rgba(0,0,0,0.35)", borderRadius: 999, paddingHorizontal: 4 },
  eye: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
  peekRow: { width: "48%", flexDirection: "row", alignItems: "center", gap: 6, borderRadius: 12, backgroundColor: "rgba(10,14,34,0.6)", padding: 6 },
  peekValue: { minWidth: 28, height: 28, borderRadius: 14, backgroundColor: C.bot, alignItems: "center", justifyContent: "center", paddingHorizontal: 6 },
});
