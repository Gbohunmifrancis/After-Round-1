import { LinearGradient } from "expo-linear-gradient";
import { useEffect, useRef, useState } from "react";
import { Animated, Easing, StyleSheet, Text, View } from "react-native";
import Reanimated, { useAnimatedProps, useFrameCallback, useSharedValue, type SharedValue } from "react-native-reanimated";
import Svg, { Circle } from "react-native-svg";
import { sfx, sound } from "@/lib/sound";
import { thud } from "@/lib/feedback";
import { ASSETS } from "@/shared/asset-index";
import { armoryKey } from "@/shared/assets";
import type { ActionOutcome, DuelView, GameEvent, MatchView } from "@/shared/types";
import { Avatar, Btn, Coin, Img, Title } from "@/ui/kit";
import { C, F } from "@/ui/theme";

/**
 * The end-of-match slap duel, native, as on the web (src/duel/top-view.js): the table seen from above, the owner's hand photos in each
 * player's skin (the slapper's hand at the top, the defender's pressed hands below), and a gold ring closing on a green one over them,
 * on the server's clock (each side's own sweep speed from the hand). The server decides every duel (Rules/SlapDuel.cs); one press for
 * the slapper and one for the defender, then the outcome's beats (swing, PAH or the hands splitting on a dodge, rating stamp, coins).
 */

const TIMING = { introMs: 1200, resolveMs: 1800, beats: { swing: 60, impact: 220, stamp: 320, coins: 620, settle: 1050 } };
const gaugePosition = (t: number, start: number, period: number) => {
  "worklet";
  const phase = (Math.max(0, t - start) / period) % 2;
  return phase < 1 ? phase : 2 - phase;
};
const RATING_ART: Record<string, number | undefined> = {
  Perfect: ASSETS["/assets/armory/fx/rating-perfect.webp"],
  Great: ASSETS["/assets/armory/fx/rating-great.webp"],
  Good: ASSETS["/assets/armory/fx/rating-good.webp"],
  Weak: ASSETS["/assets/armory/fx/rating-weak.webp"],
};
const POWER_NAMES: Record<string, string> = { IronPalm: "Iron Palm", DoubleSlap: "Double Slap", CoinLeech: "Coin Leech", SlowNeedle: "Slow Needle", SteadyBreath: "Steady Breath", CarriedAway: "Carried Away" };


export function SlapDuel({ match, me, subscribe, press, onDone, onCoins }: { match: MatchView; me: string; subscribe: (fn: (evt: GameEvent) => void) => () => void; press: (duelId: string) => Promise<ActionOutcome>; onDone: () => void; onCoins?: () => void }) {
  const [duel, setDuel] = useState<DuelView | null>(match.duel ?? null);
  const [pressedAt, setPressedAt] = useState<Record<string, number | null>>({});
  const [phase, setPhase] = useState<"waiting" | "intro" | "live" | "resolve" | "result">("waiting");
  const [beat, setBeat] = useState<"none" | "swing" | "impact" | "stamp" | "coins" | "settle">("none");
  const [early, setEarly] = useState(false);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const offset = useRef<number | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  // The needles run on the UI thread (Reanimated), so a busy JS thread can't make them stutter in a timing game.
  const needleSlapper = useSharedValue(0);
  const needleDefender = useSharedValue(0);
  const clock = useSharedValue({ live: false, offset: 0, startsAt: 0, slapperPeriod: 1000, defenderPeriod: 1000, slapperAt: -1, defenderAt: -1 });
  const [swing] = useState(() => new Animated.Value(0));
  const [shake] = useState(() => new Animated.Value(0));
  const [stamp] = useState(() => new Animated.Value(0));
  const done = useRef(false);

  const sample = (serverNowMs: number) => {
    const s = serverNowMs - Date.now();
    if (offset.current === null || s > offset.current || offset.current - s > 3000) offset.current = s;
  };
  const serverNow = () => Date.now() + (offset.current ?? 0);
  const later = (ms: number, fn: () => void) => timers.current.push(setTimeout(fn, ms));
  const clear = () => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
  };

  // The music gives way to the duel.
  useEffect(() => {
    sound.setTrack(null);
    return () => {
      clear();
      sound.setTrack("chant");
    };
  }, []);

  // Follow the server: the current duel from the view, plus the duel events from the socket.
  useEffect(() => {
    const d = match.duel;
    if (d) {
      sample(d.serverNowMs);
      setDuel((cur) => (!cur || cur.duelId !== d.duelId || d.status === "Resolved" ? d : { ...d, outcome: cur.outcome ?? d.outcome }));
    }
    // The last duel resolves as the match completes: its verdict is in result.duels.
    if (match.phase !== "SlapDuel" && duel && !duel.outcome) {
      const final = match.result?.duels?.find((x) => x.duelId === duel.duelId);
      if (final?.outcome) setDuel(final);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [match]);

  useEffect(
    () =>
      subscribe((evt) => {
        if (evt.type === "SlapDuelStarted" || evt.type === "SlapDuelResolved") {
          const d = evt.payload as DuelView;
          sample(d.serverNowMs);
          setDuel(d);
        } else if (evt.type === "SlapDuelPress") {
          const p = evt.payload as { duelId: string; role: string; serverMs: number };
          setPressedAt((x) => ({ ...x, [`${p.duelId}:${p.role}`]: x[`${p.duelId}:${p.role}`] ?? p.serverMs }));
        }
      }),
    [subscribe],
  );

  // A new duel: intro, then live at startsAtMs.
  const duelId = duel?.duelId;
  useEffect(() => {
    if (!duel) return;
    clear();
    setBeat("none");
    swing.setValue(0);
    stamp.setValue(0);
    if (duel.outcome) return;
    const wait = duel.startsAtMs - serverNow();
    setPhase(wait > 0 ? "intro" : "live");
    if (wait > 0) {
      sfx("ready");
      later(wait, () => {
        setPhase("live");
        sfx("set");
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [duelId]);

  // The needles: each side's triangle wave on the server clock, computed per frame on the UI thread.
  const needles = useFrameCallback(() => {
    const c = clock.value;
    if (!c.live) return;
    const t = Date.now() + c.offset;
    needleSlapper.value = gaugePosition(c.slapperAt >= 0 ? c.slapperAt : t, c.startsAt, c.slapperPeriod);
    needleDefender.value = gaugePosition(c.defenderAt >= 0 ? c.defenderAt : t, c.startsAt, c.defenderPeriod);
  }, false);
  useEffect(() => {
    const live = !!duel && (phase === "live" || phase === "intro");
    if (duel) {
      clock.set({
        live,
        offset: offset.current ?? 0,
        startsAt: duel.startsAtMs,
        slapperPeriod: duel.slapperPeriodMs,
        defenderPeriod: duel.defenderPeriodMs,
        slapperAt: pressedAt[`${duel.duelId}:slapper`] ?? -1,
        defenderAt: pressedAt[`${duel.duelId}:defender`] ?? -1,
      });
    }
    needles.setActive(live);
    return () => needles.setActive(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [duel, phase, pressedAt]);

  // The outcome's choreography, on the web duel's beats.
  const outcome = duel?.outcome;
  useEffect(() => {
    if (!duel || !outcome) return;
    clear();
    setPhase("resolve");
    const B = TIMING.beats;
    const landed = outcome === "Hit" || outcome === "Glancing";
    later(B.swing, () => {
      setBeat("swing");
      if (outcome !== "NoSlap") Animated.timing(swing, { toValue: 1, duration: 160, easing: Easing.in(Easing.quad), useNativeDriver: true }).start();
    });
    later(B.impact, () => {
      setBeat("impact");
      if (landed) {
        sfx("slam");
        thud(true);
        shake.setValue(1);
        Animated.timing(shake, { toValue: 0, duration: 380, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
      } else if (outcome === "Dodged") sfx("whoosh");
    });
    later(B.stamp, () => {
      setBeat("stamp");
      Animated.spring(stamp, { toValue: 1, friction: 5, tension: 140, useNativeDriver: true }).start();
    });
    later(B.coins, () => {
      setBeat("coins");
      if (landed && duel.stakes && (duel.coins ?? 0) > 0) {
        sfx("coins");
        onCoins?.();
      }
    });
    later(B.settle, () => setBeat("settle"));
    const last = duel.index + 1 >= duel.count;
    later(last ? TIMING.resolveMs + 2600 : B.settle + 900, () => {
      setPhase("result");
      if (last && !done.current) {
        done.current = true;
        later(2400, onDone);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [duel?.duelId, outcome]);

  if (!duel) {
    return (
      <View style={s.wait}>
        <Title size={28}>Slap time!</Title>
        <Text style={s.note}>The champion is rolling up their sleeves…</Text>
      </View>
    );
  }

  const player = (id: string) => match.players.find((p) => p.playerId === id);
  const slapper = player(duel.slapperId);
  const defender = player(duel.defenderId);
  const you: "slapper" | "defender" | "spectator" = duel.slapperId === me ? "slapper" : duel.defenderId === me ? "defender" : "spectator";
  const myPressed = you !== "spectator" && (pressedAt[`${duel.duelId}:${you}`] != null || (you === "slapper" ? duel.slapperPressed : duel.defenderPressed));
  const decisive = outcome === "Dodged" ? duel.defender : duel.slapper;
  const landed = outcome === "Hit" || outcome === "Glancing";

  async function onPress() {
    if (!duel || you === "spectator" || myPressed) return;
    if (serverNow() < duel.startsAtMs) {
      setEarly(true);
      setTimeout(() => setEarly(false), 900);
      return;
    }
    const at = serverNow();
    setPressedAt((x) => ({ ...x, [`${duel.duelId}:${you}`]: at }));
    sfx("lock");
    const o = await press(duel.duelId);
    if (!o.ok && o.code === "DUEL_TOO_EARLY") {
      setPressedAt((x) => ({ ...x, [`${duel.duelId}:${you}`]: null }));
      setEarly(true);
      setTimeout(() => setEarly(false), 900);
    }
  }

  const carried = duel.slapperPowers?.includes("CarriedAway") ?? false;
  const myLocked = myPressed || (you === "defender" && carried);
  const shakeX = shake.interpolate({ inputRange: [0, 0.25, 0.5, 0.75, 1], outputRange: [0, -8, 8, -6, 0] });
  const nameOf = (id: string) => (id === me ? "You" : (player(id)?.displayName ?? "Someone"));
  const headline =
    you === "slapper" ? `You slap ${nameOf(duel.defenderId)}` : you === "defender" ? `${nameOf(duel.slapperId)} slaps you` : `${nameOf(duel.slapperId)} slaps ${nameOf(duel.defenderId)}`;
  const resultText =
    outcome === "Hit"
      ? you === "defender"
        ? "Ouch! The slap landed."
        : "PAH! Clean slap!"
      : outcome === "Glancing"
        ? "A glancing slap."
        : outcome === "Dodged"
          ? you === "defender"
            ? "You dodged it!"
            : "They dodged it!"
          : outcome === "NoSlap"
            ? "No slap this time."
            : null;
  const hint =
    you === "defender" && carried
      ? `${nameOf(duel.slapperId)} carried you away: you're looking elsewhere and can't dodge this one.`
      : myPressed
        ? "Locked in. Watch it land…"
        : phase === "intro"
          ? "Get ready…"
          : you === "slapper"
            ? "Tap SLAP as the gold ring closes on the green one"
            : you === "defender"
              ? "Tap DODGE as the gold ring closes on the green one"
              : `${nameOf(duel.slapperId)} slaps · ${nameOf(duel.defenderId)} dodges`;
  const swingDown = swing.interpolate({ inputRange: [0, 1], outputRange: [0, outcome === "Dodged" ? 1.16 : 0.84] });
  const split = outcome === "Dodged" && beat !== "none";
  const swinging = beat === "swing" || beat === "impact" || beat === "stamp" || beat === "coins";

  return (
    <View style={{ gap: 10 }}>
      <View style={s.head}>
        <Title size={28} tone="gold">
          SLAP TIME!
        </Title>
        <Text style={s.headSub}>
          {headline} · {duel.stakes ? "stakes" : "practice"}
        </Text>
        <Text style={s.count}>
          SLAP {duel.index + 1} OF {duel.count}
        </Text>
      </View>

      {/* The table seen from above: the slapper's hand at the top, the defender's pressed hands below, the ring over them. */}
      <Animated.View
        style={[s.scene, { transform: [{ translateX: shakeX }] }]}
        onLayout={(e) => {
          const { width, height } = e.nativeEvent.layout;
          setBox({ w: width, h: height });
        }}
      >
        <LinearGradient colors={["#8a5529", "#5a3416", "#2a1608"]} start={{ x: 0.5, y: 0.3 }} end={{ x: 0.5, y: 1.1 }} style={StyleSheet.absoluteFill} />
        {box.w > 0 && (
          <>
            {/* the defender's two hands, pressed together; they split apart on a dodge */}
            <View style={[s.guard, { width: box.h * 0.58 * GUARD_ASPECT, height: box.h * 0.58, left: box.w / 2 - (box.h * 0.58 * GUARD_ASPECT) / 2, top: box.h * 0.66 - box.h * 0.29 }, carried && !outcome ? s.carried : null]}>
              {[0, 1].map((side) => (
                <Animated.View
                  key={side}
                  style={[
                    s.half,
                    {
                      transform: split
                        ? [{ translateX: side === 0 ? -box.h * 0.12 : box.h * 0.12 }, { rotate: side === 0 ? "-12deg" : "12deg" }]
                        : [],
                    },
                  ]}
                >
                  <Img source={sprite(defender?.handSkin, "guard")} style={[s.halfImg, { left: side === 0 ? 0 : "-100%" }]} contentFit="contain" />
                </Animated.View>
              ))}
            </View>
            <DuelRings w={box.w} h={box.h} duel={duel} mine={you === "defender" ? needleDefender : needleSlapper} theirs={you === "defender" ? needleSlapper : needleDefender} show={!outcome && !(you === "defender" && carried)} intro={phase === "intro"} locked={myPressed} />
            {/* the slapper's hand, coming down from the top of the table */}
            <Animated.View style={[s.slap, { height: box.h * 0.4, top: box.h * 0.02, transform: [{ translateY: Animated.multiply(swingDown, box.h * 0.4) }, { rotate: "180deg" }] }]}>
              <Img source={sprite(slapper?.handSkin, swinging ? "swing" : "slap")} style={StyleSheet.absoluteFill} contentFit="contain" />
            </Animated.View>
            {carried && !outcome && <Swirl size={box.w * 0.34} />}
          </>
        )}
        {(beat === "impact" || beat === "stamp" || beat === "coins") && landed && <Img source={ASSETS["/assets/armory/fx/impact-pah.webp"]} style={s.pah} contentFit="contain" />}
        {(beat === "impact" || beat === "stamp" || beat === "coins") && outcome === "Dodged" && <Img source={ASSETS["/assets/armory/fx/dodge-whiff.webp"]} style={s.whiff} contentFit="contain" />}
        {decisive && RATING_ART[decisive.rating] && (beat === "stamp" || beat === "coins" || beat === "settle" || phase === "result") && (
          <Animated.View style={[s.stamp, { opacity: stamp, transform: [{ scale: stamp.interpolate({ inputRange: [0, 1], outputRange: [2, 1] }) }, { rotate: "-8deg" }] }]}>
            <Img source={RATING_ART[decisive.rating]} style={{ width: "100%", height: "100%" }} contentFit="contain" />
          </Animated.View>
        )}
        <View style={[s.tag, { top: 8 }]}>
          <Avatar id={slapper?.avatarId} size={22} isBot={slapper?.isBot} ring={C.yellow} />
          <Text style={s.tagText} numberOfLines={1}>
            {nameOf(duel.slapperId)}
            {duel.slapperPowers?.length ? ` · ${duel.slapperPowers.map((p) => POWER_NAMES[p] ?? p).join(", ")}` : ""}
          </Text>
        </View>
        {!(beat === "coins" || beat === "settle") && (
          <View style={[s.tag, { bottom: 8 }]}>
            <Avatar id={defender?.avatarId} size={22} isBot={defender?.isBot} ring={C.coral} />
            <Text style={s.tagText} numberOfLines={1}>
              {nameOf(duel.defenderId)}
              {carried ? " · carried away" : ""}
            </Text>
          </View>
        )}
        {landed && (beat === "coins" || beat === "settle" || phase === "result") && (duel.coins ?? 0) > 0 && duel.stakes && (
          <View style={s.coinTag}>
            <Coin size={20} />
            <Text style={[s.coins, you === "defender" && { color: C.coral }]}>
              {you === "defender" ? `−${duel.coins}` : you === "slapper" ? `+${duel.coins}` : duel.coins} coins
            </Text>
          </View>
        )}
        {early && (
          <View style={s.toast}>
            <Text style={s.toastText}>Too early! Wait for the ring.</Text>
          </View>
        )}
      </Animated.View>

      {!outcome && <Text style={s.hint}>{hint}</Text>}
      {!outcome && you !== "spectator" && (
        <Btn
          label={you === "defender" && carried ? "CARRIED AWAY" : myPressed ? "Locked ✓" : early ? "Wait for it…" : phase === "intro" ? "Get ready…" : you === "slapper" ? "SLAP!" : "DODGE!"}
          tone={you === "slapper" ? "yellow" : "coral"}
          size="xl"
          disabled={myLocked || phase === "intro"}
          onPress={() => void onPress()}
        />
      )}

      {outcome && resultText && (beat === "stamp" || beat === "coins" || beat === "settle" || phase === "result") && (
        <View style={{ alignItems: "center", gap: 6 }}>
          <Title size={26} tone={landed ? (you === "defender" ? "coral" : "gold") : "green"}>
            {resultText}
          </Title>
          {!duel.stakes && (duel.wouldCoins ?? 0) > 0 && landed && <Text style={s.note}>Practice: nobody pays. Would have been {duel.wouldCoins} coins.</Text>}
          {(duel.powersUsed ?? []).length > 0 && (
            <Text style={s.note}>
              {duel.powersUsed
                .map((x) => {
                  const [pid, power] = x.split(":");
                  return `${pid === me ? "You" : (player(pid)?.displayName ?? "Someone")}: ${POWER_NAMES[power] ?? power}`;
                })
                .join(" · ")}
            </Text>
          )}
        </View>
      )}
    </View>
  );
}

/** The defender's two hands, pressed together (the duel-guard photo's width over its height). */
export const GUARD_ASPECT = 415 / 640;

/** A player's duel photo in their hand skin (bundled for every skin; the classic hand for one the app doesn't have). */
export function sprite(skin: string | undefined, pose: "guard" | "slap" | "swing") {
  return ASSETS[`/assets/armory/${armoryKey(skin)}/duel-${pose}.webp`] ?? ASSETS[`/assets/armory/classic/duel-${pose}.webp`];
}

const AnimatedCircle = Reanimated.createAnimatedComponent(Circle);

/**
 * The timing ring: a gold ring breathes in and out over the defender's hands on the server's clock (the same gauge the server scores,
 * drawn as a ring: wide at 0, tight at 1); tap when it sits on the green one. The other player's ring is a faint dashed line.
 */
export function DuelRings({ w, h, duel, mine, theirs, show, intro, locked }: { w: number; h: number; duel: Pick<DuelView, "zoneCenter" | "goodBand">; mine: SharedValue<number>; theirs?: SharedValue<number>; show: boolean; intro: boolean; locked: boolean }) {
  const cx = w / 2;
  const cy = h * 0.66;
  const rMax = w * 0.44;
  const rMin = w * 0.1;
  const R = (p: number) => rMax - p * (rMax - rMin);
  const myRing = useAnimatedProps(() => ({ r: Math.max(4, rMax - mine.value * (rMax - rMin)) }));
  const myHalo = useAnimatedProps(() => ({ r: Math.max(4, rMax - mine.value * (rMax - rMin)) + 8 }));
  const theirRing = useAnimatedProps(() => ({ r: Math.max(4, rMax - (theirs ? theirs.value : 0) * (rMax - rMin)) }));
  const outer = R(Math.max(0, duel.zoneCenter - duel.goodBand));
  const inner = R(Math.min(1, duel.zoneCenter + duel.goodBand));
  return (
    <Svg width={w} height={h} style={StyleSheet.absoluteFill} pointerEvents="none">
      <Circle cx={cx} cy={cy} r={(outer + inner) / 2} stroke="rgba(46,211,143,0.16)" strokeWidth={Math.max(2, outer - inner)} fill="none" />
      <Circle cx={cx} cy={cy} r={R(duel.zoneCenter)} stroke={C.greenGlow} strokeWidth={4} fill="none" />
      {intro && <Circle cx={cx} cy={cy} r={rMax} stroke="rgba(246,199,68,0.55)" strokeWidth={5} strokeDasharray="10 8" fill="none" />}
      {show && !intro && (
        <>
          {theirs && <AnimatedCircle cx={cx} cy={cy} animatedProps={theirRing} stroke="rgba(255,249,238,0.55)" strokeWidth={2} strokeDasharray="6 6" fill="none" />}
          <AnimatedCircle cx={cx} cy={cy} animatedProps={myHalo} stroke="rgba(246,199,68,0.35)" strokeWidth={3} fill="none" />
          <AnimatedCircle cx={cx} cy={cy} animatedProps={myRing} stroke={locked ? C.greenGlow : C.yellow} strokeWidth={6} fill="none" />
        </>
      )}
    </Svg>
  );
}

/** Carried Away: a dizzy swirl over the defender, who is looking elsewhere. */
function Swirl({ size }: { size: number }) {
  const [spin] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const a = Animated.loop(Animated.timing(spin, { toValue: 1, duration: 1800, easing: Easing.linear, useNativeDriver: true }));
    a.start();
    return () => a.stop();
  }, [spin]);
  const rotate = spin.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] });
  return (
    <Animated.View pointerEvents="none" style={[s.swirl, { width: size, height: size, marginLeft: -size / 2, marginTop: -size / 2, transform: [{ rotate }] }]}>
      <View style={[s.swirlRing, { borderRadius: size / 2 }]} />
      <View style={[s.swirlRing, s.swirlInner, { borderRadius: size / 2 }]} />
    </Animated.View>
  );
}

const s = StyleSheet.create({
  wait: { alignItems: "center", gap: 8, paddingVertical: 40 },
  note: { fontFamily: F.bodyBlack, fontSize: 12, color: "rgba(244,235,208,0.75)", textAlign: "center" },
  head: { alignItems: "center", borderRadius: 20, borderWidth: 3, borderColor: C.yellow, backgroundColor: "rgba(10,14,34,0.9)", paddingVertical: 8, paddingHorizontal: 12 },
  headSub: { fontFamily: F.bodyBlack, fontSize: 14, color: C.soft, marginTop: 2, textAlign: "center" },
  count: { fontFamily: F.bodyBlack, fontSize: 10, letterSpacing: 2, color: C.muted, marginTop: 2 },
  scene: { width: "100%", maxWidth: 420, aspectRatio: 3 / 4, alignSelf: "center", borderRadius: 24, overflow: "hidden", borderWidth: 3, borderColor: "#3b210c" },
  guard: { position: "absolute", flexDirection: "row", zIndex: 2 },
  carried: { transform: [{ translateX: 10 }, { rotate: "-9deg" }], opacity: 0.9 },
  half: { flex: 1, overflow: "hidden" },
  halfImg: { position: "absolute", top: 0, bottom: 0, width: "200%" },
  slap: { position: "absolute", left: 0, right: 0, zIndex: 3 },
  swirl: { position: "absolute", left: "52%", top: "46%", zIndex: 4 },
  swirlRing: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, borderWidth: 5, borderStyle: "dashed", borderColor: C.yellow },
  swirlInner: { top: "22%", left: "22%", right: "22%", bottom: "22%", borderWidth: 4, borderColor: "rgba(246,199,68,0.7)" },
  pah: { position: "absolute", left: "21%", top: "36%", width: "58%", aspectRatio: 1, zIndex: 5 },
  whiff: { position: "absolute", left: "15%", top: "62%", width: "70%", height: 110, zIndex: 5 },
  stamp: { position: "absolute", right: "4%", top: "7%", width: "42%", height: 64, zIndex: 6 },
  tag: { position: "absolute", left: 8, maxWidth: "94%", flexDirection: "row", alignItems: "center", gap: 6, borderRadius: 999, backgroundColor: "rgba(10,14,34,0.78)", paddingVertical: 3, paddingLeft: 3, paddingRight: 10, zIndex: 6 },
  tagText: { fontFamily: F.bodyBlack, fontSize: 12, color: C.cream, flexShrink: 1 },
  coinTag: { position: "absolute", bottom: 10, alignSelf: "center", flexDirection: "row", alignItems: "center", gap: 6, borderRadius: 999, backgroundColor: "rgba(10,14,34,0.88)", paddingVertical: 4, paddingHorizontal: 14, zIndex: 6 },
  coins: { fontFamily: F.title, fontSize: 20, color: C.yellow },
  toast: { position: "absolute", top: "40%", alignSelf: "center", borderRadius: 14, backgroundColor: "rgba(10,14,34,0.92)", paddingVertical: 8, paddingHorizontal: 14, zIndex: 7 },
  toastText: { fontFamily: F.bodyBlack, fontSize: 14, color: C.yellow },
  hint: { fontFamily: F.bodyBlack, fontSize: 14, color: C.cream, textAlign: "center", minHeight: 38 },
});
