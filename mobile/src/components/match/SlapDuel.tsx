import { LinearGradient } from "expo-linear-gradient";
import { useEffect, useRef, useState } from "react";
import { Animated, Easing, StyleSheet, Text, View } from "react-native";
import Reanimated, { useAnimatedStyle, useFrameCallback, useSharedValue, type SharedValue } from "react-native-reanimated";
import { sfx, sound } from "@/lib/sound";
import { thud } from "@/lib/feedback";
import { ASSETS } from "@/shared/asset-index";
import { armoryKey } from "@/shared/assets";
import type { ActionOutcome, DuelView, GameEvent, MatchView } from "@/shared/types";
import { Avatar, Btn, Coin, Img, Title } from "@/ui/kit";
import { C, F } from "@/ui/theme";

/**
 * The end-of-match slap duel, native. The server decides every duel (Rules/SlapDuel.cs); this draws it: each side's gauge needle on
 * the server's clock (its own sweep speed from the hand), one press for the slapper and one for the defender, then the choreography
 * of the outcome on the web duel's beats (swing, impact, rating stamp, coins). Spectators watch. Same timing and art as the web.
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

function art(skin: string | undefined, kind: "guard-two" | "slap-side") {
  return ASSETS[`/assets/armory/${armoryKey(skin)}/${kind}.webp`] ?? ASSETS[`/assets/armory/classic/${kind}.webp`];
}

export function SlapDuel({ match, me, subscribe, press, onDone, onCoins }: { match: MatchView; me: string; subscribe: (fn: (evt: GameEvent) => void) => () => void; press: (duelId: string) => Promise<ActionOutcome>; onDone: () => void; onCoins?: () => void }) {
  const [duel, setDuel] = useState<DuelView | null>(match.duel ?? null);
  const [pressedAt, setPressedAt] = useState<Record<string, number | null>>({});
  const [phase, setPhase] = useState<"waiting" | "intro" | "live" | "resolve" | "result">("waiting");
  const [beat, setBeat] = useState<"none" | "swing" | "impact" | "stamp" | "coins" | "settle">("none");
  const [early, setEarly] = useState(false);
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

  const shakeX = shake.interpolate({ inputRange: [0, 0.25, 0.5, 0.75, 1], outputRange: [0, -8, 8, -6, 0] });
  const headline = you === "slapper" ? "Slap them!" : you === "defender" ? "Dodge it!" : `${slapper?.displayName ?? "Champion"} slaps ${defender?.displayName ?? "loser"}`;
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
            ? "Froze. No slap."
            : null;

  return (
    <View style={{ gap: 12 }}>
      <View style={{ alignItems: "center" }}>
        <Text style={s.count}>
          SLAP {duel.index + 1} OF {duel.count} · {duel.stakes ? "STAKES" : "PRACTICE"}
        </Text>
        <Title size={30} tone={you === "defender" ? "coral" : "gold"}>
          {headline}
        </Title>
      </View>

      <Animated.View style={[s.stage, { transform: [{ translateX: shakeX }] }]}>
        <LinearGradient colors={["#2a1a0c", "#5e3519", "#2a1a0c"]} style={StyleSheet.absoluteFill} />
        <View style={s.sideTag}>
          <Avatar id={defender?.avatarId} size={30} isBot={defender?.isBot} ring={C.coral} />
          <Text style={s.sideName} numberOfLines={1}>
            {duel.defenderId === me ? "You" : defender?.displayName}
          </Text>
        </View>
        <View style={[s.sideTag, { left: undefined, right: 8 }]}>
          <Text style={s.sideName} numberOfLines={1}>
            {duel.slapperId === me ? "You" : slapper?.displayName}
          </Text>
          <Avatar id={slapper?.avatarId} size={30} isBot={slapper?.isBot} ring={C.yellow} />
        </View>
        {/* The defender's hand on the table; it pulls away on a dodge. */}
        <Animated.View style={[s.guard, outcome === "Dodged" && beat !== "none" ? { transform: [{ translateX: -60 }] } : null]}>
          <Img source={art(defender?.handSkin, "guard-two")} style={{ width: "100%", height: "100%" }} contentFit="contain" />
        </Animated.View>
        {/* The slapper's hand swings down from the right. */}
        <Animated.View
          style={[
            s.slap,
            {
              transform: [
                { translateX: swing.interpolate({ inputRange: [0, 1], outputRange: [40, -70] }) },
                { translateY: swing.interpolate({ inputRange: [0, 1], outputRange: [-40, 30] }) },
                { rotate: swing.interpolate({ inputRange: [0, 1], outputRange: ["-14deg", "6deg"] }) },
              ],
            },
          ]}
        >
          <Img source={art(slapper?.handSkin, "slap-side")} style={{ width: "100%", height: "100%" }} contentFit="contain" />
        </Animated.View>
        {(beat === "impact" || beat === "stamp" || beat === "coins") && landed && <Img source={ASSETS["/assets/armory/fx/impact-pah.webp"]} style={s.pah} contentFit="contain" />}
        {(beat === "impact" || beat === "stamp" || beat === "coins") && outcome === "Dodged" && <Img source={ASSETS["/assets/armory/fx/dodge-whiff.webp"]} style={s.whiff} contentFit="contain" />}
        {decisive && RATING_ART[decisive.rating] && (beat === "stamp" || beat === "coins" || beat === "settle" || phase === "result") && (
          <Animated.View style={[s.stamp, { opacity: stamp, transform: [{ scale: stamp.interpolate({ inputRange: [0, 1], outputRange: [2, 1] }) }, { rotate: "-8deg" }] }]}>
            <Img source={RATING_ART[decisive.rating]} style={{ width: "100%", height: "100%" }} contentFit="contain" />
          </Animated.View>
        )}
      </Animated.View>

      {!outcome && (
        <>
          <Gauge label={duel.defenderId === me ? "Your dodge" : `${defender?.displayName ?? "Defender"}'s dodge`} value={needleDefender} zone={duel.zoneCenter} bands={duel} tone={C.coral} />
          <Gauge label={duel.slapperId === me ? "Your slap" : `${slapper?.displayName ?? "Champion"}'s slap`} value={needleSlapper} zone={duel.zoneCenter} bands={duel} tone={C.yellow} />
        </>
      )}

      {!outcome && you !== "spectator" && (
        <Btn
          label={myPressed ? "Locked in ✓" : early ? "Wait for it…" : phase === "intro" ? "Get ready…" : you === "slapper" ? "SLAP!" : "DODGE!"}
          tone={you === "slapper" ? "coral" : "yellow"}
          size="xl"
          disabled={myPressed}
          onPress={() => void onPress()}
        />
      )}
      {!outcome && you === "spectator" && <Text style={s.note}>You&apos;re watching. Stop-the-needle is theirs.</Text>}
      {!outcome && you !== "spectator" && !myPressed && <Text style={s.note}>Stop your needle as close to the centre of the green as you can. Don&apos;t chase it: wait for it to come to you.</Text>}

      {outcome && resultText && (beat === "stamp" || beat === "coins" || beat === "settle" || phase === "result") && (
        <View style={{ alignItems: "center", gap: 6 }}>
          <Title size={26} tone={landed ? (you === "defender" ? "coral" : "gold") : "green"}>
            {resultText}
          </Title>
          {landed && (duel.coins ?? 0) > 0 && duel.stakes && (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Coin size={20} />
              <Text style={s.coins}>
                {you === "defender" ? `−${duel.coins}` : you === "slapper" ? `+${duel.coins}` : duel.coins} coins
              </Text>
            </View>
          )}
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

function Gauge({ label, value, zone, bands, tone }: { label: string; value: SharedValue<number>; zone: number; bands: { goodBand: number; greatBand: number; perfectBand: number }; tone: string }) {
  const [w, setW] = useState(300);
  const width = useSharedValue(300);
  const needleStyle = useAnimatedStyle(() => ({ transform: [{ translateX: value.value * (width.value - 5) }] }));
  return (
    <View style={{ gap: 4 }}>
      <Text style={s.gaugeLabel}>{label}</Text>
      <View
        style={s.gauge}
        onLayout={(e) => {
          setW(e.nativeEvent.layout.width);
          width.set(e.nativeEvent.layout.width);
        }}
      >
        <View style={[s.band, { left: (zone - bands.goodBand) * w, width: bands.goodBand * 2 * w, backgroundColor: "rgba(46,211,143,0.25)" }]} />
        <View style={[s.band, { left: (zone - bands.greatBand) * w, width: bands.greatBand * 2 * w, backgroundColor: "rgba(46,211,143,0.5)" }]} />
        <View style={[s.band, { left: (zone - bands.perfectBand) * w, width: bands.perfectBand * 2 * w, backgroundColor: C.greenGlow }]} />
        <Reanimated.View style={[s.needle, { backgroundColor: tone }, needleStyle]} />
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  wait: { alignItems: "center", gap: 8, paddingVertical: 40 },
  note: { fontFamily: F.bodyBlack, fontSize: 12, color: "rgba(244,235,208,0.75)", textAlign: "center" },
  count: { fontFamily: F.bodyBlack, fontSize: 10, letterSpacing: 2, color: C.muted },
  stage: { height: 230, borderRadius: 24, overflow: "hidden", borderWidth: 3, borderColor: "#3b210c" },
  sideTag: { position: "absolute", top: 8, left: 8, flexDirection: "row", alignItems: "center", gap: 6, zIndex: 3 },
  sideName: { fontFamily: F.bodyBlack, fontSize: 12, color: C.cream, maxWidth: 90 },
  guard: { position: "absolute", left: 10, bottom: 18, width: "62%", height: 120 },
  slap: { position: "absolute", right: -6, top: 36, width: "60%", height: 110 },
  pah: { position: "absolute", left: "26%", top: 40, width: 150, height: 150 },
  whiff: { position: "absolute", left: "10%", top: 70, width: 200, height: 100 },
  stamp: { position: "absolute", right: 16, bottom: 16, width: 130, height: 70 },
  coins: { fontFamily: F.heading, fontSize: 18, color: C.yellow },
  gaugeLabel: { fontFamily: F.bodyBlack, fontSize: 11, color: C.muted },
  gauge: { height: 34, borderRadius: 12, backgroundColor: C.inkDeep, borderWidth: 2, borderColor: "rgba(255,255,255,0.15)", overflow: "hidden" },
  band: { position: "absolute", top: 0, bottom: 0 },
  needle: { position: "absolute", top: 0, bottom: 0, width: 5, borderRadius: 3 },
});
