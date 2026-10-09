import MaskedView from "@react-native-masked-view/masked-view";
import * as Device from "expo-device";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { useEffect, useState } from "react";
import { Animated, Easing, StyleSheet, Text, View } from "react-native";
import { sound, thud } from "@/lib/feedback";
import { usePrefs } from "@/shared/session";
import { C, F } from "@/ui/theme";

const LETTERS = require("@/assets/brand/ar1-letters.png");

/** Phones with little memory (or reduced motion) get the simple version: no masked glint, a shorter fade. */
const lowEnd = (Device.totalMemory ?? 4e9) <= 3.2e9;

/**
 * The logo intro after the native splash: the gold AR1 drops in on two drum beats, a glint crosses the letters, the tagline and a
 * kente strip appear, then it fades into the app. Everything runs on the native animation thread and only starts once the logo is
 * decoded, so it doesn't stutter. `withSound` plays the talking-drum sting (first launch, first sign-in). Tapping skips it.
 */
export function Intro({ withSound, onDone }: { withSound: boolean; onDone: () => void }) {
  const reduced = usePrefs((p) => p.reducedMotion);
  const simple = lowEnd || reduced;
  const [ready, setReady] = useState(false);
  const [v] = useState(() => ({ drop: new Animated.Value(0), glint: new Animated.Value(0), tag: new Animated.Value(0), out: new Animated.Value(1) }));

  useEffect(() => {
    if (!ready) return;
    if (withSound) sound("intro", 0.55);
    thud(false);
    const beat2 = setTimeout(() => thud(true), 240);
    const anim = Animated.sequence([
      simple
        ? Animated.timing(v.drop, { toValue: 1, duration: 380, easing: Easing.out(Easing.back(1.4)), useNativeDriver: true })
        : Animated.spring(v.drop, { toValue: 1, friction: 5, tension: 80, useNativeDriver: true }),
      Animated.parallel([
        Animated.timing(v.glint, { toValue: 1, duration: simple ? 1 : 600, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(v.tag, { toValue: 1, duration: 380, delay: 100, useNativeDriver: true }),
      ]),
      Animated.delay(simple ? 350 : 450),
      Animated.timing(v.out, { toValue: 0, duration: 280, useNativeDriver: true }),
    ]);
    anim.start(({ finished }) => finished && onDone());
    // Never stuck: whatever happens, the intro is gone after 4 s.
    const failsafe = setTimeout(onDone, 4000);
    return () => {
      clearTimeout(beat2);
      clearTimeout(failsafe);
      anim.stop();
    };
  }, [ready, v, withSound, simple, onDone]);

  // If the logo somehow never loads, don't hold the app.
  useEffect(() => {
    const t = setTimeout(() => setReady(true), 700);
    return () => clearTimeout(t);
  }, []);

  const scale = v.drop.interpolate({ inputRange: [0, 1], outputRange: [simple ? 0.8 : 0.45, 1] });
  const rotate = v.drop.interpolate({ inputRange: [0, 0.5, 1], outputRange: [simple ? "0deg" : "-12deg", simple ? "0deg" : "4deg", "0deg"] });
  const glintX = v.glint.interpolate({ inputRange: [0, 1], outputRange: [-200, 220] });

  return (
    <Animated.View style={[StyleSheet.absoluteFill, s.root, { opacity: v.out }]} onTouchEnd={onDone} renderToHardwareTextureAndroid>
      <LinearGradient colors={["#1c2a5e", C.ink, C.inkDeep]} style={StyleSheet.absoluteFill} />
      <Animated.View style={{ transform: [{ scale }, { rotate }], opacity: v.drop }}>
        <View style={s.box}>
          <Image source={LETTERS} style={s.letters} contentFit="contain" onLoad={() => setReady(true)} />
          {!simple && (
            <MaskedView style={StyleSheet.absoluteFill} maskElement={<Image source={LETTERS} style={s.letters} contentFit="contain" />}>
              <Animated.View style={[s.glint, { transform: [{ translateX: glintX }, { rotate: "20deg" }] }]}>
                <LinearGradient colors={["transparent", "rgba(255,255,255,0.6)", "transparent"]} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={StyleSheet.absoluteFill} />
              </Animated.View>
            </MaskedView>
          )}
        </View>
      </Animated.View>
      <Animated.View style={{ opacity: v.tag, transform: [{ translateY: v.tag.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) }], alignItems: "center", marginTop: 14 }}>
        <Text style={s.name}>
          AFTER <Text style={{ color: C.yellow }}>ROUND 1</Text>
        </Text>
        <Text style={s.tagline}>— SAME GAMES. BIGGER VIBES. —</Text>
      </Animated.View>
      <Animated.View style={[s.kente, { opacity: v.tag }]}>
        {Array.from({ length: 24 }, (_, i) => (
          <View key={i} style={{ flex: 1, backgroundColor: [C.green, C.yellow, C.coral, C.inkDeep][i % 4] }} />
        ))}
      </Animated.View>
    </Animated.View>
  );
}

const s = StyleSheet.create({
  root: { alignItems: "center", justifyContent: "center", zIndex: 100, elevation: 100 },
  box: { width: 280, height: 124 },
  letters: { width: 280, height: 124 },
  glint: { position: "absolute", top: -60, bottom: -60, left: 105, width: 70 },
  name: { fontFamily: F.title, fontSize: 34, color: C.cream, textShadowColor: "#000a", textShadowOffset: { width: 0, height: 3 }, textShadowRadius: 0 },
  tagline: { fontFamily: F.bodyBlack, fontSize: 12, letterSpacing: 3, color: C.cream, marginTop: 6 },
  kente: { position: "absolute", bottom: 0, left: 0, right: 0, height: 8, flexDirection: "row" },
});
