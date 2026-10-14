import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { router, useLocalSearchParams } from "expo-router";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Animated, BackHandler, Easing, Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { sfx, sound as engine } from "@/lib/sound";
import { confirm } from "@/ui/overlays";
import { Avatar, Body, Btn, Heading, IconBtn, Img, Panel, Title } from "@/ui/kit";
import { hands } from "@/ui/hands";
import { LOCATIONS } from "@/constants/locations";
import { C, F } from "@/ui/theme";
import { available, callNumber, layHand, legalForMe, newMatch, nextDrop, type MatchState } from "@/game/match";
import { accuracy, botDuelAccuracy, DUEL, gaugePosition, rate, resolveDuel, seeded, zoneCenter, type Difficulty, type DuelOutcome, type Rating } from "@/game/rules";
import { sound, success, tap, thud } from "@/lib/feedback";
import { saveMatch, useSync } from "@/lib/offline";
import { DuelRings, GUARD_ASPECT, sprite } from "@/components/match/SlapDuel";
import { ASSETS } from "@/shared/asset-index";
import { useFrameCallback, useSharedValue } from "react-native-reanimated";
import { useLocal } from "@/lib/session";
import { usePrefs, useSession } from "@/shared/session";
import type { TargetAvailability } from "@/shared/types";
import type { TableReveal, TableSeat } from "@/three/TableScene";

// The same 3D table as online play (loaded on first use; the flat board below stands in if 3D can't run on this phone).
const TableScene = lazy(() => import("@/three/TableScene").then((x) => ({ default: x.TableScene })));
const NO_AUCTION = new Set<number>();

export default function Match() {
  const params = useLocalSearchParams<{ difficulty?: string; to?: string }>();
  const difficulty = (["chill", "sharp", "oga"].includes(params.difficulty ?? "") ? params.difficulty : "sharp") as Difficulty;
  const to = [3, 5, 7].includes(Number(params.to)) ? Number(params.to) : 3;
  const [m, setM] = useState<MatchState>(() => newMatch(difficulty, to));
  const { name, avatarId, room } = useLocal();
  const mySkin = useSession((x) => x.player?.equippedHandSkin) ?? "hand-classic";

  // Reveal → next drop (or a fresh pick) once the fingers have been seen.
  useEffect(() => {
    if (m.phase !== "reveal") return;
    // long enough for the hands to slam on the table and the count to land
    const t = setTimeout(() => setM((s) => nextDrop(s)), 2600);
    return () => clearTimeout(t);
  }, [m.phase, m.drops.length]);

  // The room's music while you play, the finale when it ends.
  useEffect(() => {
    engine.setTrack(m.phase === "done" ? "finale" : "room");
  }, [m.phase]);
  useEffect(() => () => engine.setTrack("lobby"), []);

  async function leave() {
    if (m.phase === "done" || (m.me === 0 && m.bot === 0 && m.drops.length === 0)) return router.back();
    const ok = await confirm({ title: "Leave the match?", message: "This computer match won't count. Your score so far is lost.", confirm: "Leave", cancel: "Keep playing", emoji: "🏃🏾" });
    if (ok) router.back();
  }

  // Android back: the same confirm as the Leave button.
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      void leave();
      return true;
    });
    return () => sub.remove();
  });

  // Saved the moment it ends, before the slap duel, so leaving early never loses the match.
  useEffect(() => {
    if (m.phase === "done") saveMatch(m);
  }, [m]);

  return (
    <View style={{ flex: 1, backgroundColor: C.ink }}>
      <Image source={LOCATIONS[room].full} style={StyleSheet.absoluteFill} contentFit="cover" />
      <LinearGradient colors={["rgba(10,14,34,0.75)", "rgba(10,14,34,0.15)", "rgba(10,14,34,0.85)"]} locations={[0, 0.4, 0.75]} style={StyleSheet.absoluteFill} />
      <SafeAreaView style={{ flex: 1, paddingHorizontal: 14 }}>
        <View style={s.top}>
          <IconBtn name="back" label="Leave the match" onPress={() => void leave()} />
          <Text style={s.place}>{LOCATIONS[room].name}</Text>
          <Text style={s.firstTo}>First to {m.scoreTarget}</Text>
        </View>

        {m.phase === "done" ? (
          <View style={{ flex: 1, justifyContent: "center" }}>
            <Finish m={m} name={name ?? "You"} avatarId={avatarId} skin={mySkin} />
          </View>
        ) : (
          <View style={{ flex: 1, justifyContent: "center", gap: 10, paddingBottom: 8 }}>
            <Seat name="Computer" avatar="avatar-bot" score={m.bot} ring={C.bot} called={m.botTarget} difficulty={m.difficulty} />
            <Board m={m} name={name ?? "You"} avatarId={avatarId} skin={mySkin} onPick={(n) => setM((s) => callNumber(s, n))} />
            <Seat name={name ?? "You"} avatar={avatarId} score={m.me} ring={C.greenGlow} called={m.myTarget} />
            <View>
              {m.phase === "pick" && <PickNumber m={m} onPick={(n) => setM((s) => callNumber(s, n))} />}
              {m.phase === "drop" && (
                <LayHand
                  m={m}
                  onLay={(f) => {
                    thud(true);
                    setM((s) => layHand(s, f));
                  }}
                />
              )}
              {m.phase === "reveal" && <RevealLine m={m} />}
            </View>
          </View>
        )}
      </SafeAreaView>
    </View>
  );
}

function Seat({ name, avatar, score, ring, called, difficulty }: { name: string; avatar?: string | null; score: number; ring: string; called: number | null; difficulty?: string }) {
  return (
    <View style={s.seat}>
      <Avatar id={avatar} size={42} ring={ring} />
      <View style={{ flex: 1 }}>
        <Text style={s.seatName} numberOfLines={1}>
          {name}
        </Text>
        {difficulty && <Body muted style={{ fontSize: 11 }}>{difficulty}</Body>}
      </View>
      {called !== null && (
        <View style={[s.called, { borderColor: ring }]}>
          <Text style={s.calledText}>{called}</Text>
        </View>
      )}
      <Text style={s.seatScore}>{score}</Text>
    </View>
  );
}

/** The 3D table, fed from the offline match: you and the computer as two seats, the numbers you can call, the drop and the count. */
function Board({ m, name, avatarId, skin, onPick }: { m: MatchState; name: string; avatarId?: string | null; skin: string; onPick: (n: number) => void }) {
  const reducedMotion = usePrefs((p) => p.reducedMotion);
  const can = available(m);
  const targets: TargetAvailability[] = Array.from({ length: 11 }, (_, n) => ({
    target: n,
    status: n === m.myTarget || n === m.botTarget ? "Selected" : can.includes(n) ? "Reachable" : "DisabledByRule",
    heldBy: n === m.myTarget ? "me" : n === m.botTarget ? "bot" : null,
  }));
  const seats: TableSeat[] = [
    { playerId: "me", name, avatarId: avatarId ?? "avatar-1", isBot: false, isMe: true, skin, locked: m.phase === "drop" ? false : m.myTarget !== null, color: C.greenGlow, score: m.me, target: m.myTarget },
    { playerId: "bot", name: "Computer", avatarId: "avatar-bot", isBot: true, isMe: false, skin: "hand-classic", locked: m.botTarget !== null, color: C.bot, score: m.bot, target: m.botTarget },
  ];
  const r = m.phase === "reveal" ? m.reveal : null;
  const key = `${m.id}:${m.drops.length}`;
  const reveal: TableReveal | null = useMemo(
    () => (r ? { key, fingers: { me: r.fingers, bot: r.botFingers }, winners: r.winner ? [r.winner] : [], rawTotal: r.total, transformedTotal: r.total } : null),
    [r, key],
  );
  useEffect(() => {
    if (r?.winner === "me") success();
  }, [r]);
  const phase = m.phase === "pick" ? "targets" : m.phase === "drop" ? "fingers" : "reveal";
  const flat = <Table m={m} />;
  return (
    <Suspense fallback={flat}>
      <TableScene
        phase={phase}
        targets={targets}
        range={{ min: 0, max: 10 }}
        me="me"
        selected={m.myTarget}
        interactive={m.phase === "pick"}
        inAuction={NO_AUCTION}
        seats={seats}
        reveal={reveal}
        reducedMotion={reducedMotion}
        onPick={(n) => {
          if (m.phase !== "pick" || !can.includes(n) || n === m.botTarget) return;
          tap();
          sfx("lock");
          onPick(n);
        }}
        fallback={flat}
        bleed={14}
      />
    </Suspense>
  );
}

/** The flat board (when 3D can't run): a tilted wooden board with a kente rim; the hands land on it and the total shows in the middle. */
function Table({ m }: { m: MatchState }) {
  const r = m.phase === "reveal" ? m.reveal : null;
  const [slam] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!r) return;
    slam.setValue(0);
    Animated.spring(slam, { toValue: 1, useNativeDriver: true, friction: 5, tension: 140 }).start();
    if (r.winner === "me") success();
  }, [r, slam]);
  const drop = (from: number) => ({
    opacity: slam,
    transform: [{ translateY: slam.interpolate({ inputRange: [0, 1], outputRange: [from, 0] }) }, { scale: slam.interpolate({ inputRange: [0, 1], outputRange: [1.5, 1] }) }],
  });

  return (
    <View style={s.tableWrap}>
      <View style={s.tableTilt}>
        <View style={s.rim}>
          {Array.from({ length: 28 }, (_, i) => (
            <View key={i} style={{ flex: 1, backgroundColor: [C.green, C.yellow, C.coral, C.woodDark][i % 4] }} />
          ))}
        </View>
        <LinearGradient colors={["#b5793c", C.woodLight, C.wood, "#5e3618"]} locations={[0, 0.3, 0.75, 1]} style={s.board}>
          {Array.from({ length: 5 }, (_, i) => (
            <View key={i} style={[s.grain, { top: `${14 + i * 18}%` }]} />
          ))}
          {r ? (
            <>
              <Animated.View style={[s.handTop, drop(-90)]}>
                <Image source={hands[r.botFingers]} style={[s.handImg, { transform: [{ rotate: "180deg" }] }]} contentFit="contain" />
              </Animated.View>
              <Animated.View style={[s.total, { opacity: slam }]}>
                <Text style={s.totalText}>{r.total}</Text>
              </Animated.View>
              <Animated.View style={[s.handBottom, drop(90)]}>
                <Image source={hands[r.fingers]} style={s.handImg} contentFit="contain" />
              </Animated.View>
            </>
          ) : (
            <Text style={s.tablePrompt}>{m.phase === "pick" ? "Call your number" : "gbede ooh…"}</Text>
          )}
        </LinearGradient>
      </View>
    </View>
  );
}

function PickNumber({ m, onPick }: { m: MatchState; onPick: (n: number) => void }) {
  const can = available(m);
  return (
    <Panel style={{ gap: 10, padding: 12 }}>
      <Body style={{ textAlign: "center" }}>
        {m.botCallsFirst && m.botTarget !== null ? `The computer called ${m.botTarget}. ` : ""}What will all the fingers add up to?
      </Body>
      <View style={s.grid}>
        {Array.from({ length: 11 }, (_, n) => {
          const taken = n === m.botTarget;
          const ok = can.includes(n) && !taken;
          return (
            <Pressable
              key={n}
              disabled={!ok}
              accessibilityLabel={taken ? `${n}, taken by the computer` : `Call ${n}`}
              onPress={() => {
                tap();
                sfx("lock");
                onPick(n);
              }}
              style={({ pressed }) => [s.num, !ok && s.numOff, taken && s.numBot, pressed && { transform: [{ scale: 0.9 }] }]}
            >
              {taken ? <Avatar id="avatar-bot" size={30} ring={C.bot} /> : <Text style={[s.numText, !ok && { color: C.muted }]}>{n}</Text>}
            </Pressable>
          );
        })}
      </View>
    </Panel>
  );
}

function LayHand({ m, onLay }: { m: MatchState; onLay: (f: number) => void }) {
  const legal = legalForMe(m);
  const redrop = m.drops.length > 0 && m.misses > 0;
  return (
    <Panel style={{ gap: 8, padding: 12 }}>
      <Text style={s.chant}>{redrop ? "Nobody hit. Same numbers, drop again!" : "Lay your hand on the gbede ooh!"}</Text>
      <View style={s.handGrid}>
        {hands.map((src, f) => {
          const ok = legal.includes(f);
          return (
            <Pressable key={f} disabled={!ok} accessibilityLabel={ok ? `Lay ${f}` : `${f}: you showed it last time`} onPress={() => onLay(f)} style={({ pressed }) => [s.hand, !ok && { opacity: 0.25 }, pressed && { transform: [{ scale: 0.88 }] }]}>
              <Image source={src} style={{ width: 52, height: 52 }} contentFit="contain" />
              <Text style={s.handNum}>{f}</Text>
            </Pressable>
          );
        })}
      </View>
      {m.myLast !== null && (
        <Body muted style={{ textAlign: "center", fontSize: 11 }}>
          You showed {m.myLast} last time, so {m.myLast} is out. The computer can&apos;t show {m.botLast}.
        </Body>
      )}
    </Panel>
  );
}

function RevealLine({ m }: { m: MatchState }) {
  const r = m.reveal!;
  return (
    <Panel style={{ alignItems: "center", padding: 14 }}>
      <Heading style={{ color: r.winner === "me" ? C.greenGlow : r.winner === "bot" ? C.coral : C.cream, textAlign: "center" }}>
        {r.winner === "me" ? `You hit ${r.target}!` : r.winner === "bot" ? `The computer hit ${r.botTarget}.` : "Nobody hit. Keep your numbers!"}
      </Heading>
      <Body muted>
        You {r.fingers} + computer {r.botFingers} = {r.total}
      </Body>
    </Panel>
  );
}

/** End of the match: the slap duel, then the result. */
function Finish({ m, name, avatarId, skin }: { m: MatchState; name: string; avatarId?: string | null; skin: string }) {
  const won = m.me > m.bot;
  const [duel, setDuel] = useState<{ outcome: DuelOutcome; mine: Rating } | null>(null);
  const { pending } = useSync();
  if (!duel) return <SlapDuel won={won} difficulty={m.difficulty} seed={m.seed} skin={skin} name={name} avatarId={avatarId} onDone={setDuel} />;
  const line =
    duel.outcome === "Hit"
      ? won
        ? "Your slap landed clean!"
        : "Ouch. The slap landed."
      : duel.outcome === "Glancing"
        ? "A glancing slap."
        : duel.outcome === "Dodged"
          ? won
            ? "They dodged it!"
            : "You dodged it!"
          : "No slap this time.";
  return (
    <Panel style={{ alignItems: "center", gap: 12 }}>
      <Title size={48} tone={won ? "gold" : "coral"}>
        {won ? "You win!" : "You lose"}
      </Title>
      <Heading>
        {m.me} – {m.bot}
      </Heading>
      <Body>{line}</Body>
      <Body muted style={{ textAlign: "center" }}>
        {pending > 0 ? "Saved on this phone. It syncs to your account next time the game is open online." : "Saved and synced."}
      </Body>
      <Btn label="Play again" size="xl" style={{ alignSelf: "stretch" }} onPress={() => router.replace(`/computer/match?difficulty=${m.difficulty}&to=${m.scoreTarget}&n=${m.seed}`)} />
      <Btn label="Back home" tone="dark" style={{ alignSelf: "stretch" }} onPress={() => router.dismissTo("/")} />
    </Panel>
  );
}

/**
 * The slap duel (practice offline: no coins move), drawn like the online one: the table from above, your hand and the computer's in
 * their skins, and the gold ring closing on the green; press once as it sits on the green. The winner's precision is the slap, the
 * loser's the dodge, exactly as online; a slapper who never presses still lands a weak slap.
 */
function SlapDuel({ won, difficulty, seed, skin, name, avatarId, onDone }: { won: boolean; difficulty: Difficulty; seed: number; skin: string; name: string; avatarId?: string | null; onDone: (r: { outcome: DuelOutcome; mine: Rating }) => void }) {
  const [{ rng, zone }] = useState(() => {
    const r = seeded(seed ^ 0x5eed);
    return { rng: r, zone: zoneCenter(r) };
  });
  const period = DUEL.periodMs;
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [started, setStarted] = useState<number | null>(null);
  const [mine, setMine] = useState<Rating | null>(null);
  const [outcome, setOutcome] = useState<DuelOutcome | null>(null);
  const [swing] = useState(() => new Animated.Value(0));
  const [shake] = useState(() => new Animated.Value(0));
  const needle = useSharedValue(0);
  const clock = useSharedValue({ start: 0, live: false });
  const ticker = useFrameCallback(() => {
    const c = clock.value;
    if (!c.live) return;
    const ph = (Math.max(0, Date.now() - c.start) / period) % 2;
    needle.value = ph < 1 ? ph : 2 - ph;
  }, false);
  const done = useRef(false);

  function finish(myAcc: number, myRating: Rating) {
    if (done.current) return;
    done.current = true;
    clock.set({ start: clock.value.start, live: false });
    ticker.setActive(false);
    const botAcc = botDuelAccuracy(difficulty, rng);
    const r = won ? resolveDuel(myAcc, botAcc) : resolveDuel(botAcc, myAcc);
    setMine(myRating);
    setOutcome(r.outcome);
    Animated.timing(swing, { toValue: 1, duration: 160, easing: Easing.in(Easing.quad), useNativeDriver: true }).start();
    setTimeout(() => {
      if (r.outcome === "Hit" || r.outcome === "Glancing") {
        sound("slap", 0.5 + 0.4 * r.intensity);
        thud(true);
        if (!usePrefs.getState().reducedMotion) shake.setValue(1); // no screen shake with reduce motion
        Animated.timing(shake, { toValue: 0, duration: 380, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
      } else sound("dodge", 0.5);
    }, 160);
    setTimeout(() => onDone({ outcome: r.outcome, mine: myRating }), 1900);
  }

  useEffect(() => {
    const go = setTimeout(() => {
      const now = Date.now();
      setStarted(now);
      clock.set({ start: now, live: true });
      ticker.setActive(true);
    }, 900);
    return () => {
      clearTimeout(go);
      ticker.setActive(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Nobody pressed within the window: the slapper still slaps (weakly); a defender who never moves can't dodge.
  useEffect(() => {
    if (started === null) return;
    const t = setTimeout(() => (won ? finish(0.2, "Weak") : finish(0, "Frozen")), DUEL.windowMs);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [started]);

  function press() {
    if (started === null || done.current) return;
    const pos = gaugePosition(Date.now() - started, period);
    finish(accuracy(pos, zone), rate(pos, zone));
  }

  const landed = outcome === "Hit" || outcome === "Glancing";
  const meSide = { name, avatarId: avatarId ?? "avatar-1", skin, isBot: false };
  const botSide = { name: "Computer", avatarId: "avatar-bot", skin: "hand-classic", isBot: true };
  const slapper = won ? meSide : botSide;
  const defender = won ? botSide : meSide;
  const shakeX = shake.interpolate({ inputRange: [0, 0.25, 0.5, 0.75, 1], outputRange: [0, -8, 8, -6, 0] });
  const swingDown = swing.interpolate({ inputRange: [0, 1], outputRange: [0, outcome === "Dodged" ? 1.16 : 0.84] });
  const gH = box.h * 0.58;
  return (
    <Panel style={{ gap: 12 }}>
      <View style={{ alignItems: "center" }}>
        <Title size={30} tone={won ? "gold" : "coral"}>
          SLAP TIME!
        </Title>
        <Body muted style={{ textAlign: "center" }}>
          {won ? "You won: you slap the computer." : "You lost: the computer slaps you."} Practice, no coins move.
        </Body>
      </View>
      <Animated.View style={[s.duelScene, { transform: [{ translateX: shakeX }] }]} onLayout={(e) => setBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
        <LinearGradient colors={["#8a5529", "#5a3416", "#2a1608"]} start={{ x: 0.5, y: 0.3 }} end={{ x: 0.5, y: 1.1 }} style={StyleSheet.absoluteFill} />
        {box.w > 0 && (
          <>
            <View style={[s.duelGuard, { width: gH * GUARD_ASPECT, height: gH, left: box.w / 2 - (gH * GUARD_ASPECT) / 2, top: box.h * 0.66 - gH / 2 }]}>
              {[0, 1].map((side) => (
                <View key={side} style={[s.duelHalf, outcome === "Dodged" ? { transform: [{ translateX: side === 0 ? -box.h * 0.12 : box.h * 0.12 }, { rotate: side === 0 ? "-12deg" : "12deg" }] } : null]}>
                  <Img source={sprite(defender.skin, "guard")} style={[s.duelHalfImg, { left: side === 0 ? 0 : "-100%" }]} contentFit="contain" />
                </View>
              ))}
            </View>
            <DuelRings w={box.w} h={box.h} duel={{ zoneCenter: zone, goodBand: DUEL.good }} mine={needle} show={!outcome} intro={started === null} locked={!!mine} />
            <Animated.View style={[s.duelSlap, { height: box.h * 0.4, top: box.h * 0.02, transform: [{ translateY: Animated.multiply(swingDown, box.h * 0.4) }, { rotate: "180deg" }] }]}>
              <Img source={sprite(slapper.skin, outcome ? "swing" : "slap")} style={StyleSheet.absoluteFill} contentFit="contain" />
            </Animated.View>
          </>
        )}
        {landed && <Img source={ASSETS["/assets/armory/fx/impact-pah.webp"]} style={s.duelPah} contentFit="contain" />}
        {outcome === "Dodged" && <Img source={ASSETS["/assets/armory/fx/dodge-whiff.webp"]} style={s.duelWhiff} contentFit="contain" />}
        <View style={[s.duelTag, { top: 8 }]}>
          <Avatar id={slapper.avatarId} size={22} ring={C.yellow} isBot={slapper.isBot} />
          <Text style={s.duelTagText} numberOfLines={1}>
            {won ? "You" : "Computer"}
          </Text>
        </View>
        <View style={[s.duelTag, { bottom: 8 }]}>
          <Avatar id={defender.avatarId} size={22} ring={C.coral} isBot={defender.isBot} />
          <Text style={s.duelTagText} numberOfLines={1}>
            {won ? "Computer" : "You"}
          </Text>
        </View>
      </Animated.View>
      {mine ? (
        <Heading style={{ color: C.yellow, textAlign: "center" }}>{mine}!</Heading>
      ) : (
        <>
          <Text style={s.duelHint}>{started === null ? "Get ready…" : `Tap ${won ? "SLAP" : "DODGE"} as the gold ring closes on the green one`}</Text>
          <Btn label={started === null ? "Get ready…" : won ? "SLAP!" : "DODGE!"} size="xl" tone={won ? "yellow" : "coral"} disabled={started === null} style={{ alignSelf: "stretch" }} onPress={press} />
        </>
      )}
    </Panel>
  );
}

const s = StyleSheet.create({
  top: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingVertical: 8 },
  place: { fontFamily: F.marker, fontSize: 13, color: "rgba(244,235,208,0.85)" },
  firstTo: { fontFamily: F.bodyBlack, fontSize: 12, color: C.yellow },
  seat: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: "rgba(10,14,34,0.7)", borderRadius: 20, padding: 8, borderWidth: 1.5, borderColor: "rgba(255,255,255,0.12)" },
  seatName: { fontFamily: F.heading, fontSize: 16, color: C.cream },
  seatScore: { fontFamily: F.title, fontSize: 30, color: C.yellow, minWidth: 32, textAlign: "center" },
  called: { width: 38, height: 38, borderRadius: 12, borderWidth: 2, backgroundColor: C.cream, alignItems: "center", justifyContent: "center" },
  calledText: { fontFamily: F.title, fontSize: 20, color: C.woodDark },
  tableWrap: { height: 230, justifyContent: "center", marginVertical: 8 },
  tableTilt: { flex: 1, transform: [{ perspective: 700 }, { rotateX: "28deg" }], borderRadius: 120, overflow: "hidden", borderWidth: 4, borderColor: "#3b210c", shadowColor: "#000", shadowOpacity: 0.6, shadowRadius: 20, elevation: 14 },
  rim: { position: "absolute", top: 0, bottom: 0, left: 0, right: 0, flexDirection: "row" },
  board: { position: "absolute", top: 9, bottom: 9, left: 9, right: 9, borderRadius: 112, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  grain: { position: "absolute", left: "8%", right: "8%", height: 2, borderRadius: 2, backgroundColor: "rgba(60,30,8,0.25)" },
  tablePrompt: { fontFamily: F.marker, fontSize: 22, color: "rgba(255,249,238,0.85)", transform: [{ rotate: "-4deg" }] },
  handTop: { position: "absolute", top: 4 },
  handBottom: { position: "absolute", bottom: 4 },
  handImg: { width: 92, height: 92 },
  total: { width: 64, height: 64, borderRadius: 32, backgroundColor: "rgba(10,14,34,0.8)", alignItems: "center", justifyContent: "center", borderWidth: 3, borderColor: C.yellow },
  totalText: { fontFamily: F.title, fontSize: 34, color: C.yellow },
  grid: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 8 },
  num: { width: 54, height: 54, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: C.cream, borderBottomWidth: 4, borderBottomColor: C.woodLight },
  numOff: { backgroundColor: "rgba(255,255,255,0.08)", borderBottomColor: "transparent" },
  numBot: { backgroundColor: "rgba(199,155,255,0.25)" },
  numText: { fontFamily: F.title, fontSize: 26, color: C.woodDark },
  chant: { fontFamily: F.marker, fontSize: 16, color: C.greenGlow, textAlign: "center" },
  handGrid: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 6 },
  hand: { width: 72, alignItems: "center", padding: 4, borderRadius: 16, backgroundColor: "rgba(10,14,34,0.6)", borderWidth: 2, borderColor: "rgba(255,255,255,0.12)" },
  handNum: { fontFamily: F.heading, fontSize: 15, color: C.cream },
  duelScene: { width: "100%", maxWidth: 420, aspectRatio: 3 / 4, alignSelf: "center", borderRadius: 24, overflow: "hidden", borderWidth: 3, borderColor: "#3b210c" },
  duelGuard: { position: "absolute", flexDirection: "row", zIndex: 2 },
  duelHalf: { flex: 1, overflow: "hidden" },
  duelHalfImg: { position: "absolute", top: 0, bottom: 0, width: "200%" },
  duelSlap: { position: "absolute", left: 0, right: 0, zIndex: 3 },
  duelPah: { position: "absolute", left: "21%", top: "36%", width: "58%", aspectRatio: 1, zIndex: 5 },
  duelWhiff: { position: "absolute", left: "15%", top: "62%", width: "70%", height: 110, zIndex: 5 },
  duelTag: { position: "absolute", left: 8, maxWidth: "94%", flexDirection: "row", alignItems: "center", gap: 6, borderRadius: 999, backgroundColor: "rgba(10,14,34,0.78)", paddingVertical: 3, paddingLeft: 3, paddingRight: 10, zIndex: 6 },
  duelTagText: { fontFamily: F.bodyBlack, fontSize: 12, color: C.cream },
  duelHint: { fontFamily: F.bodyBlack, fontSize: 14, color: C.cream, textAlign: "center" },
});
