import { Image, type ImageProps } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { useEffect, useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  Animated,
  Easing,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from "react-native";
import Svg, { Circle, Defs, G, Path, Pattern, Polygon, RadialGradient, Rect, Stop, LinearGradient as SvgLinear } from "react-native-svg";
import { avatarSrc, img } from "@/shared/assets";
import { usePrefs } from "@/shared/session";
import { tap } from "@/lib/feedback";
import { C, F } from "./theme";
import { Icon, type IconName } from "./Icon";

/*
 * The web's design system (frontend/src/app/globals.css) for React Native: the same colours, fonts, bevels and button faces, so a
 * screen here looks like the same screen on the web.
 */

// ---------- Backgrounds ----------

/** The adire pattern on deep indigo with the blue, green and gold glows (.adire). Static, drawn once. */
export function Adire({ style }: { style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: C.indigoBg }, style]} pointerEvents="none">
      <Svg width="100%" height="100%">
        <Defs>
          <RadialGradient id="g1" cx="50%" cy="-10%" rx="120%" ry="60%">
            <Stop offset="0" stopColor="#3878ff" stopOpacity="0.25" />
            <Stop offset="0.6" stopColor="#3878ff" stopOpacity="0" />
          </RadialGradient>
          <RadialGradient id="g2" cx="12%" cy="85%" r="40%">
            <Stop offset="0" stopColor="#0e9f6e" stopOpacity="0.18" />
            <Stop offset="1" stopColor="#0e9f6e" stopOpacity="0" />
          </RadialGradient>
          <RadialGradient id="g3" cx="90%" cy="70%" r="40%">
            <Stop offset="0" stopColor="#f6c744" stopOpacity="0.1" />
            <Stop offset="1" stopColor="#f6c744" stopOpacity="0" />
          </RadialGradient>
          <Pattern id="adire" patternUnits="userSpaceOnUse" width="72" height="72">
            <G fill="none" stroke="#a8c4ff" strokeOpacity={0.075} strokeWidth={2}>
              <Path d="M36 4 68 36 36 68 4 36z" />
              <Path d="M36 18 54 36 36 54 18 36z" />
              <Circle cx="36" cy="36" r="4" />
              <Path d="M0 0l10 10M72 0 62 10M0 72l10-10M72 72 62 62" />
            </G>
            <G fill="#a8c4ff" fillOpacity={0.06}>
              <Circle cx="36" cy="8" r="2" />
              <Circle cx="36" cy="64" r="2" />
              <Circle cx="8" cy="36" r="2" />
              <Circle cx="64" cy="36" r="2" />
            </G>
          </Pattern>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#adire)" />
        <Rect width="100%" height="100%" fill="url(#g1)" />
        <Rect width="100%" height="100%" fill="url(#g2)" />
        <Rect width="100%" height="100%" fill="url(#g3)" />
      </Svg>
    </View>
  );
}

/** A full-screen place behind a screen (the player's room), dimmed so the game stays readable (Shell backdrop). */
export function Backdrop({ source }: { source: ImageProps["source"] | null }) {
  if (!source) return <Adire />;
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <Img source={source} style={StyleSheet.absoluteFill} contentFit="cover" />
      <LinearGradient colors={["rgba(10,14,34,0.8)", "rgba(10,14,34,0.55)", "rgba(10,14,34,0.9)"]} style={StyleSheet.absoluteFill} />
    </View>
  );
}

export function KenteStrip({ height = 10 }: { height?: number }) {
  // repeating 18 green, 8 yellow, 8 coral, 6 ink, 8 yellow (48px)
  return (
    <View style={{ height, flexDirection: "row", overflow: "hidden", shadowColor: "#000", elevation: 2 }}>
      {Array.from({ length: 14 }, (_, i) => (
        <View key={i} style={{ flexDirection: "row" }}>
          <View style={{ width: 18, backgroundColor: C.green }} />
          <View style={{ width: 8, backgroundColor: C.yellow }} />
          <View style={{ width: 8, backgroundColor: C.coral }} />
          <View style={{ width: 6, backgroundColor: C.ink }} />
          <View style={{ width: 8, backgroundColor: C.yellow }} />
        </View>
      ))}
    </View>
  );
}

// ---------- Images ----------

/**
 * expo-image with the app's rules: bundled art first (works offline), remote files cached on disk, a soft placeholder while loading,
 * and a quiet fallback instead of a broken image when a file can't be loaded.
 */
export function Img({ source, fallback, ...rest }: ImageProps & { fallback?: ImageProps["source"] }) {
  const [failed, setFailed] = useState(false);
  return (
    <Image
      {...rest}
      source={failed ? (fallback ?? null) : source}
      cachePolicy="memory-disk"
      transition={120}
      onError={() => setFailed(true)}
      placeholder={rest.placeholder ?? null}
    />
  );
}

export function Avatar({ id, size = 44, ring, isBot = false }: { id?: string | null; size?: number; ring?: string; isBot?: boolean }) {
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, borderWidth: ring ? 2.5 : 0, borderColor: ring, backgroundColor: C.inkSoft, overflow: "hidden" }}>
      <Img source={img(avatarSrc(id, isBot))} fallback={img("/assets/avatars/avatar-1.webp")} style={{ width: "100%", height: "100%" }} contentFit="cover" />
    </View>
  );
}

// ---------- Type ----------

type TitleTone = "cream" | "gold" | "green" | "coral";
const titleTones: Record<TitleTone, { face: string; side: string; deep: string }> = {
  cream: { face: "#fff7e0", side: "#a07e45", deep: "#7d5f30" },
  gold: { face: "#ffd34d", side: "#0b7d57", deep: "#054330" },
  green: { face: "#4cf0a8", side: "#0b7d57", deep: "#075c40" },
  coral: { face: "#ff8a7a", side: "#c9463a", deep: "#8f2f26" },
};

/** The chunky extruded game title (.title-3d): a deep side under the face. */
export function Title({ children, size = 30, tone = "cream", style, numberOfLines }: { children: ReactNode; size?: number; tone?: TitleTone; style?: StyleProp<TextStyle>; numberOfLines?: number }) {
  const t = titleTones[tone];
  const base: TextStyle = { fontFamily: F.title, fontSize: size, lineHeight: size * 1.12 };
  return (
    <View>
      <Text numberOfLines={numberOfLines} style={[base, { color: t.deep, position: "absolute", top: Math.max(3, size * 0.14), left: 0, right: 0 }, style, { color: t.deep }]} aria-hidden>
        {children}
      </Text>
      <Text numberOfLines={numberOfLines} maxFontSizeMultiplier={1.4} style={[base, { color: t.face, textShadowColor: t.side, textShadowOffset: { width: 0, height: Math.max(2, size * 0.07) }, textShadowRadius: 0 }, style]}>
        {children}
      </Text>
    </View>
  );
}

export function Eyebrow({ children, style }: { children: ReactNode; style?: StyleProp<TextStyle> }) {
  return <Text style={[{ fontFamily: F.bodyBlack, fontSize: 11, letterSpacing: 3, textTransform: "uppercase", color: C.muted }, style]}>{children}</Text>;
}

export function Heading({ children, style, numberOfLines }: { children: ReactNode; style?: StyleProp<TextStyle>; numberOfLines?: number }) {
  return (
    <Text numberOfLines={numberOfLines} style={[{ fontFamily: F.heading, fontSize: 18, color: C.cream }, style]}>
      {children}
    </Text>
  );
}

export function Body({ children, style, muted = false, numberOfLines }: { children: ReactNode; style?: StyleProp<TextStyle>; muted?: boolean; numberOfLines?: number }) {
  return (
    <Text numberOfLines={numberOfLines} style={[{ fontFamily: F.body, fontSize: 14, color: muted ? C.muted : C.cream }, style]}>
      {children}
    </Text>
  );
}

export function Marker({ children, style }: { children: ReactNode; style?: StyleProp<TextStyle> }) {
  return <Text style={[{ fontFamily: F.marker, fontSize: 14, color: "rgba(244,235,208,0.6)" }, style]}>{children}</Text>;
}

// ---------- Surfaces ----------

/** The indigo game panel with the gold bevel (.panel); `flat` is the lighter list-row version (.panel.flat). */
export function Panel({ children, style, flat = false, tone = "indigo" }: { children: ReactNode; style?: StyleProp<ViewStyle>; flat?: boolean; tone?: "indigo" | "green" }) {
  const face: [string, string] = tone === "green" ? ["rgba(18,120,82,0.95)", "rgba(9,70,50,0.96)"] : ["rgba(40,54,120,0.92)", "rgba(17,22,50,0.96)"];
  if (flat) {
    return (
      <LinearGradient colors={face} style={[s.panelFlat, style]}>
        {children}
      </LinearGradient>
    );
  }
  return (
    <View style={[s.bevelOuter]}>
      <View style={s.bevelGold}>
        <LinearGradient colors={face} style={[s.panelFace, style]}>
          {children}
        </LinearGradient>
      </View>
    </View>
  );
}

export function WoodTile({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={s.woodOuter}>
      <LinearGradient colors={["#6c3f1f", "#5e3519", "#5a3218"]} style={[s.woodFace, style]}>
        {children}
      </LinearGradient>
    </View>
  );
}

// ---------- Buttons ----------

export type BtnTone = "green" | "yellow" | "coral" | "blue" | "wood" | "dark";
const faces: Record<BtnTone, { face: string; face2: string; edge: string; ink: string }> = {
  green: { face: "#2ed38f", face2: "#0e9f6e", edge: "#075c40", ink: "#06281c" },
  yellow: { face: "#ffe27a", face2: "#f6c744", edge: "#b07f12", ink: "#3a2a00" },
  coral: { face: "#ff8f80", face2: "#f05d4e", edge: "#9c3329", ink: "#3a0c07" },
  blue: { face: "#4c6fe0", face2: "#2a3f9e", edge: "#16205a", ink: "#fff9ee" },
  wood: { face: "#a3692f", face2: "#7a4a22", edge: "#3b2210", ink: "#fff3d6" },
  dark: { face: "#2b3366", face2: "#1a2142", edge: "#0a0e22", ink: "#fff9ee" },
};

/**
 * The chunky 3D game button (.btn3d): gloss on top, a coloured edge underneath that shrinks when pressed, and a slow shine sweep on
 * the bright faces (off with reduced motion).
 */
export function Btn({
  label,
  sub,
  onPress,
  tone = "green",
  size = "md",
  icon,
  right,
  disabled = false,
  busy = false,
  align = "center",
  style,
  accessibilityLabel,
}: {
  label: string;
  sub?: string;
  onPress: () => void;
  tone?: BtnTone;
  size?: "sm" | "md" | "xl";
  icon?: IconName | ReactNode;
  right?: ReactNode;
  disabled?: boolean;
  busy?: boolean;
  align?: "center" | "left";
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}) {
  const f = faces[tone];
  const h = size === "xl" ? 70 : size === "sm" ? 42 : 54;
  const radius = size === "xl" ? 22 : size === "sm" ? 14 : 18;
  const fontSize = size === "xl" ? 25 : size === "sm" ? 15 : 18;
  const edge = size === "sm" ? 4 : 6;
  const iconEl = typeof icon === "string" ? <Icon name={icon as IconName} size={size === "sm" ? 18 : 24} color={f.ink} /> : icon;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: disabled || busy }}
      disabled={disabled || busy}
      onPress={() => {
        tap();
        onPress();
      }}
      style={[{ opacity: disabled ? 0.55 : 1 }, style]}
    >
      {({ pressed }) => (
        <View style={{ borderRadius: radius, backgroundColor: f.edge, paddingBottom: pressed ? 1 : edge, marginTop: pressed ? edge - 1 : 0, shadowColor: "#000", shadowOpacity: 0.45, shadowRadius: 10, shadowOffset: { width: 0, height: 8 }, elevation: pressed ? 2 : 6 }}>
          <LinearGradient colors={[f.face, f.face2]} style={{ minHeight: h, borderRadius: radius, paddingHorizontal: size === "sm" ? 14 : 20, flexDirection: "row", alignItems: "center", justifyContent: align === "left" ? "flex-start" : "center", gap: 10, overflow: "hidden" }}>
            <LinearGradient colors={["rgba(255,255,255,0.42)", "rgba(255,255,255,0.04)"]} style={[s.gloss, { borderTopLeftRadius: radius - 4, borderTopRightRadius: radius - 4 }]} pointerEvents="none" />
            {(tone === "green" || tone === "yellow" || tone === "coral") && !disabled && <Shine height={h} />}
            {busy ? <ActivityIndicator color={f.ink} /> : iconEl}
            <View style={{ flexShrink: 1 }}>
              <Text numberOfLines={1} maxFontSizeMultiplier={1.4} style={{ fontFamily: F.heading, fontSize, color: f.ink, letterSpacing: 0.3, textShadowColor: "rgba(255,255,255,0.35)", textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 0 }}>
                {label}
              </Text>
              {sub && <Text style={{ fontFamily: F.bodyBlack, fontSize: 11, color: f.ink, opacity: 0.8 }}>{sub}</Text>}
            </View>
            {right && <View style={{ marginLeft: "auto" }}>{right}</View>}
          </LinearGradient>
        </View>
      )}
    </Pressable>
  );
}

/** The .btn3d::after shine: a soft light bar crossing the button every few seconds (native driver, no JS per frame). */
function Shine({ height }: { height: number }) {
  const reduced = usePrefs((p) => p.reducedMotion);
  const [x] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (reduced) return;
    const loop = Animated.loop(Animated.sequence([Animated.delay(1800), Animated.timing(x, { toValue: 1, duration: 1800, easing: Easing.inOut(Easing.quad), useNativeDriver: true })]));
    loop.start();
    return () => loop.stop();
  }, [reduced, x]);
  if (reduced) return null;
  return (
    <Animated.View pointerEvents="none" style={{ position: "absolute", top: -height / 2, width: 60, height: height * 2, transform: [{ translateX: x.interpolate({ inputRange: [0, 1], outputRange: [-120, 520] }) }, { rotate: "18deg" }] }}>
      <LinearGradient colors={["transparent", "rgba(255,255,255,0.4)", "transparent"]} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={StyleSheet.absoluteFill} />
    </Animated.View>
  );
}

/** Round HUD button (.icon-btn). */
export function IconBtn({ name, onPress, label, size = 44, children, badge }: { name?: IconName; onPress: () => void; label: string; size?: number; children?: ReactNode; badge?: number }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() => {
        tap();
        onPress();
      }}
      hitSlop={6}
    >
      {({ pressed }) => (
        <View style={{ width: size, height: size + 3, borderRadius: size / 2, backgroundColor: "#0a0e22", paddingBottom: pressed ? 1 : 3 }}>
          <LinearGradient colors={["#2b3366", "#1a2142"]} style={{ flex: 1, borderRadius: size / 2, alignItems: "center", justifyContent: "center", borderTopWidth: 1, borderTopColor: "rgba(255,255,255,0.2)" }}>
            {children ?? (name && <Icon name={name} size={size * 0.48} />)}
          </LinearGradient>
          {!!badge && (
            <View style={s.badge}>
              <Text style={s.badgeText}>{badge > 9 ? "9+" : badge}</Text>
            </View>
          )}
        </View>
      )}
    </Pressable>
  );
}

export function Chip({ children, style, tone }: { children: ReactNode; style?: StyleProp<ViewStyle>; tone?: string }) {
  return (
    <View style={[s.chip, tone ? { backgroundColor: tone, borderColor: tone } : null, style]}>
      {typeof children === "string" || typeof children === "number" ? <Text style={[s.chipText, tone ? { color: C.ink } : null]}>{children}</Text> : children}
    </View>
  );
}

export function Pill({ children, onPress, label }: { children: ReactNode; onPress?: () => void; label: string }) {
  const body = <View style={s.pill}>{children}</View>;
  if (!onPress) return <View accessibilityLabel={label}>{body}</View>;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} hitSlop={4}>
      {body}
    </Pressable>
  );
}

// ---------- Game icons ----------

export function Coin({ size = 24 }: { size?: number }) {
  return (
    <View style={{ width: size, height: size }}>
      <Svg width={size} height={size} viewBox="0 0 24 24">
        <Defs>
          <RadialGradient id="cg" cx="35%" cy="30%" r="75%">
            <Stop offset="0" stopColor="#fff3b0" />
            <Stop offset="0.35" stopColor="#f6c744" />
            <Stop offset="0.7" stopColor="#d99a1b" />
            <Stop offset="1" stopColor="#9a6a0c" />
          </RadialGradient>
        </Defs>
        <Circle cx="12" cy="12.6" r="11" fill="#7a5208" />
        <Circle cx="12" cy="12" r="11" fill="url(#cg)" stroke="#b07f12" strokeWidth={1.4} />
        <Circle cx="12" cy="12" r="8.6" fill="none" stroke="#ffe27a" strokeWidth={1.2} />
      </Svg>
      <Text style={{ position: "absolute", inset: 0, textAlign: "center", textAlignVertical: "center", fontFamily: F.heading, fontSize: size * 0.52, lineHeight: size, color: "#8a5a06" }}>₦</Text>
    </View>
  );
}

export function Star({ size = 22 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100">
      <Defs>
        <SvgLinear id="sg" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#fff1a0" />
          <Stop offset="0.45" stopColor="#f6c744" />
          <Stop offset="1" stopColor="#d9921b" />
        </SvgLinear>
      </Defs>
      <Polygon points="50,6 61,41 98,41 68,63 79,98 50,77 21,98 32,63 2,41 39,41" fill="#9a6a0c" />
      <Polygon points="50,0 61,35 98,35 68,57 79,92 50,71 21,92 32,57 2,35 39,35" fill="url(#sg)" />
    </Svg>
  );
}

export function XpBar({ progress, width = 96 }: { progress: number; width?: number | "100%" }) {
  return (
    <View style={{ width, height: 9, borderRadius: 999, backgroundColor: C.inkDeep, overflow: "hidden", borderWidth: 1, borderColor: "rgba(255,255,255,0.1)" }}>
      <LinearGradient colors={["#6bf5bb", "#0e9f6e"]} style={{ width: `${Math.round(Math.min(1, Math.max(0, progress)) * 100)}%`, height: "100%", borderRadius: 999 }} />
    </View>
  );
}

// ---------- Inputs ----------

export function Field({ label, hint, hintTone = "muted", invalid, right, style, ...input }: TextInputProps & { label?: string; hint?: string | null; hintTone?: "muted" | "bad" | "good"; invalid?: boolean; right?: ReactNode }) {
  const [focus, setFocus] = useState(false);
  return (
    <View style={{ gap: 6 }}>
      {label && <Text style={s.fieldLabel}>{label}</Text>}
      <View style={[s.field, focus && s.fieldFocus, invalid && s.fieldBad]}>
        <TextInput
          placeholderTextColor="#5d6699"
          autoCorrect={false}
          {...input}
          onFocus={(e) => {
            setFocus(true);
            input.onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocus(false);
            input.onBlur?.(e);
          }}
          style={[s.fieldInput, style]}
        />
        {right}
      </View>
      {hint ? <Text style={[s.hint, { color: hintTone === "bad" ? C.coral : hintTone === "good" ? C.greenGlow : C.muted }]}>{hint}</Text> : null}
    </View>
  );
}

export function ErrorLine({ message }: { message: string }) {
  return (
    <View style={s.error} accessibilityRole="alert">
      <Icon name="x" size={14} color={C.coral} />
      <Text style={{ flex: 1, fontFamily: F.bodyBlack, fontSize: 13, color: C.coral }}>{message}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  bevelOuter: { borderRadius: 27, padding: 2, backgroundColor: "#3a2a12", shadowColor: "#000", shadowOpacity: 0.55, shadowRadius: 15, shadowOffset: { width: 0, height: 12 }, elevation: 8 },
  bevelGold: { borderRadius: 25, padding: 2, backgroundColor: "#d9a441", borderBottomColor: "#6b4a17" },
  panelFace: { borderRadius: 22, padding: 16, borderTopWidth: 1, borderTopColor: "rgba(255,255,255,0.18)" },
  panelFlat: { borderRadius: 22, padding: 12, borderWidth: 1.5, borderColor: "rgba(217,164,65,0.55)", shadowColor: "#000", shadowOpacity: 0.45, shadowRadius: 12, shadowOffset: { width: 0, height: 8 }, elevation: 5 },
  woodOuter: { borderRadius: 16, padding: 2, backgroundColor: "#8a5529", shadowColor: "#000", shadowOpacity: 0.5, shadowRadius: 8, elevation: 5 },
  woodFace: { borderRadius: 14, padding: 4, borderTopWidth: 2, borderTopColor: "rgba(255,220,170,0.22)", borderWidth: 2, borderColor: "#2c180a" },
  gloss: { position: "absolute", top: 3, left: 6, right: 6, height: "46%", borderBottomLeftRadius: 24, borderBottomRightRadius: 24 },
  chip: { flexDirection: "row", alignItems: "center", gap: 5, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, backgroundColor: "rgba(255,255,255,0.08)", borderWidth: 1, borderColor: "rgba(255,255,255,0.13)", alignSelf: "flex-start" },
  chipText: { fontFamily: F.bodyBlack, fontSize: 12, color: C.cream },
  pill: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 38, paddingLeft: 4, paddingRight: 8, borderRadius: 999, backgroundColor: "#0b1030", borderWidth: 1.5, borderColor: "rgba(255,255,255,0.12)" },
  badge: { position: "absolute", top: -4, right: -4, minWidth: 18, height: 18, borderRadius: 9, backgroundColor: C.coral, alignItems: "center", justifyContent: "center", paddingHorizontal: 4 },
  badgeText: { fontFamily: F.bodyBlack, fontSize: 10, color: C.ink },
  fieldLabel: { fontFamily: F.bodyBlack, fontSize: 14, color: "rgba(244,235,208,0.9)" },
  field: { flexDirection: "row", alignItems: "center", minHeight: 52, borderRadius: 16, backgroundColor: C.inkDeep, borderWidth: 1.5, borderColor: "rgba(255,255,255,0.1)", paddingHorizontal: 14 },
  fieldFocus: { borderColor: C.greenGlow, borderWidth: 2 },
  fieldBad: { borderColor: C.coral, borderWidth: 2 },
  fieldInput: { flex: 1, fontFamily: F.body, fontSize: 16, color: C.soft, paddingVertical: 12 },
  hint: { fontFamily: F.body, fontSize: 12 },
  error: { flexDirection: "row", alignItems: "flex-start", gap: 8, borderRadius: 14, padding: 10, backgroundColor: "rgba(240,93,78,0.15)", borderWidth: 1.5, borderColor: "rgba(240,93,78,0.6)" },
});

/** The AR1 lockup (logo, name and "Same games. Bigger vibes."). */
export function Logo({ width = 220 }: { width?: number }) {
  return <Image source={require("@/assets/brand/ar1-lockup.webp")} style={{ width, height: (width * 496) / 720 }} contentFit="contain" accessibilityLabel="AR1: After Round 1. Same games, bigger vibes." />;
}
