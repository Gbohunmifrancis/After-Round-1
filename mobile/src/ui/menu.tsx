import { LinearGradient } from "expo-linear-gradient";
import { router, type Href } from "expo-router";
import { useEffect, useState, type ReactNode } from "react";
import { Animated, BackHandler, Easing, Linking, Modal, Pressable, ScrollView, StyleSheet, Switch, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle as SvgCircle, Path } from "react-native-svg";
import { create } from "zustand";
import { tap } from "@/lib/feedback";
import { notificationsAllowed } from "@/lib/push";
import { logout } from "@/shared/http";
import { isGuestSession, usePrefs, useSession, type GameSpeed } from "@/shared/session";
import { Avatar, Body, Btn, Coin, Eyebrow, Heading, KenteStrip } from "./kit";
import { Icon, type IconName } from "./Icon";
import { Sheet, confirm } from "./overlays";
import { C, F } from "./theme";

const useMenu = create<{ open: boolean; settings: boolean }>(() => ({ open: false, settings: false }));
export const openMenu = () => useMenu.setState({ open: true });
export const openSettings = () => useMenu.setState({ open: false, settings: true });

type Tile = { label: string; href: Href; icon: ReactNode; tone: string };

/** Line glyphs the shared icon set doesn't have (the story globe, the hand). */
function Glyph({ name, size = 19, color }: { name: "globe" | "hand"; size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
      {name === "globe" ? (
        <>
          <SvgCircle cx="12" cy="12" r="9" />
          <Path d="M3 12h18M12 3c2.6 2.6 3.8 5.7 3.8 9s-1.2 6.4-3.8 9c-2.6-2.6-3.8-5.7-3.8-9S9.4 5.6 12 3z" />
        </>
      ) : (
        <Path d="M8 13V5.5a1.5 1.5 0 013 0V12M11 11.5V4.5a1.5 1.5 0 013 0v7M14 11.5V6a1.5 1.5 0 013 0v8a7 7 0 01-7 7h-.5a6 6 0 01-4.6-2.2L3.6 15a1.5 1.5 0 012.3-1.9L8 15" />
      )}
    </Svg>
  );
}

/** The four places only the menu leads to (Home, Play, Ranks, Shop and Profile are in the bottom tabs). */
const TILES: Tile[] = [
  { href: "/room/new", label: "Create a room", icon: <Icon name="users" size={19} color={C.yellow} />, tone: "rgba(246,199,68,0.16)" },
  { href: "/?join=1", label: "Join with a code", icon: <Icon name="grid" size={19} color="#38bdf8" />, tone: "rgba(56,189,248,0.16)" },
  { href: "/story", label: "Count of the Gods", icon: <Glyph name="globe" color={C.coral} />, tone: "rgba(240,93,78,0.16)" },
  { href: "/players", label: "Friends & players", icon: <Icon name="user" size={19} color={C.greenGlow} />, tone: "rgba(46,211,143,0.16)" },
];

const ROWS: { label: string; href: Href; icon: IconName }[] = [
  { href: "/leaderboard", label: "Leaderboard", icon: "trophy" },
  { href: "/league", label: "Weekly league", icon: "trophy" },
  { href: "/shop", label: "Shop · hands & characters", icon: "bag" },
];

/**
 * The side menu, as on the web (SideMenu.tsx): who you are and your coins, one big Play now, the four places only the menu leads to as
 * tiles, Leaderboard and Shop as plain rows, and help at the foot (how to play, settings, log out).
 */
export function SideMenu() {
  const open = useMenu((m) => m.open);
  const insets = useSafeAreaInsets();
  const guest = useSession(isGuestSession);
  const signedIn = useSession((x) => !!x.refreshToken);
  const player = useSession((x) => x.player);
  const coins = useSession((x) => x.balance?.gameCoinsAvailable ?? 0);
  const [x] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (open) Animated.timing(x, { toValue: 1, duration: 200, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
    else x.setValue(0);
  }, [open, x]);
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (!useMenu.getState().open) return false;
      useMenu.setState({ open: false });
      return true;
    });
    return () => sub.remove();
  }, []);
  const close = () => useMenu.setState({ open: false });
  const go = (href: Href) => {
    tap();
    close();
    router.navigate(href);
  };
  const logOut = async () => {
    close();
    const ok = await confirm({ title: "Log out?", message: guest ? "You're a guest: logging out loses this guest's coins and progress unless you sign up first." : "You can log back in any time.", confirm: "Log out", emoji: "👋" });
    if (!ok) return;
    await logout();
    router.replace("/login");
  };
  const foot: { label: string; icon: ReactNode; run: () => void; tone?: string }[] = [
    { label: "How to play", icon: <Glyph name="hand" color={C.cream} />, run: () => go("/rules") },
    {
      label: "Settings",
      icon: <Icon name="settings" size={19} color={C.cream} />,
      run: () => {
        tap();
        openSettings();
      },
    },
    ...(signedIn ? [{ label: "Log out", icon: <Icon name="logout" size={19} color={C.coral} />, run: () => void logOut(), tone: C.coral }] : []),
  ];
  return (
    <Modal visible={open} transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={close}>
      <Pressable style={StyleSheet.absoluteFill} onPress={close}>
        <View style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.6)" }} />
      </Pressable>
      <Animated.View style={[s.drawer, { paddingBottom: insets.bottom + 12, transform: [{ translateX: x.interpolate({ inputRange: [0, 1], outputRange: [-330, 0] }) }] }]}>
        <LinearGradient colors={["#141a3d", C.inkDeep]} style={StyleSheet.absoluteFill} />
        <KenteStrip height={6} />
        <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingTop: insets.top + 14, paddingBottom: 16, flexGrow: 1 }}>
          <View style={s.me}>
            <View style={s.meRing}>
              <Avatar id={player?.avatarId} size={50} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={s.meName} numberOfLines={1}>
                {player?.displayName ?? "…"}
              </Text>
              <Text style={s.meSub} numberOfLines={1}>
                {guest ? "Playing as guest" : player?.username ? `@${player.username}` : ""}
                {player?.level ? ` · Level ${player.level}` : ""}
              </Text>
            </View>
            <Pressable onPress={close} accessibilityLabel="Close menu" style={s.close} hitSlop={8}>
              <Icon name="x" size={14} color={C.cream} />
            </Pressable>
          </View>

          <View style={s.wallet}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Coin size={24} />
              <Text style={s.walletCoins} accessibilityLabel={`${coins} Game Coins`}>
                {coins.toLocaleString()}
              </Text>
            </View>
            <Pressable onPress={() => go("/shop?tab=CoinPack")} style={({ pressed }) => [s.buy, pressed && { transform: [{ translateY: 1 }] }]} accessibilityRole="button">
              <Text style={s.buyText}>+ Buy coins</Text>
            </Pressable>
          </View>
          {guest && (
            <Pressable onPress={() => go("/login?mode=create")} style={s.signup} accessibilityRole="button">
              <Text style={s.signupText}>✨ Sign up · keep your coins</Text>
            </Pressable>
          )}

          <Btn label="Play now" icon={<Svg width={18} height={18} viewBox="0 0 24 24"><Path d="M7 4.5v15l13-7.5z" fill="#06281c" /></Svg>} tone="green" size="md" onPress={() => go("/play")} style={{ marginTop: 16 }} />

          <View style={s.tiles}>
            {TILES.map((t) => (
              <Pressable key={t.label} onPress={() => go(t.href)} style={({ pressed }) => [s.tile, pressed && { backgroundColor: "rgba(255,255,255,0.1)" }]} accessibilityRole="button">
                <View style={[s.tileIcon, { backgroundColor: t.tone }]}>{t.icon}</View>
                <Text style={s.tileLabel}>{t.label}</Text>
              </Pressable>
            ))}
          </View>

          <Eyebrow style={{ marginTop: 18, marginBottom: 4 }}>More</Eyebrow>
          {ROWS.map((r) => (
            <Pressable key={r.label} onPress={() => go(r.href)} style={({ pressed }) => [s.row, pressed && { backgroundColor: "rgba(255,255,255,0.08)" }]} accessibilityRole="button">
              <View style={s.rowIcon}>
                <Icon name={r.icon} size={17} color={C.cream} />
              </View>
              <Text style={s.rowLabel}>{r.label}</Text>
              <Text style={s.chev}>›</Text>
            </Pressable>
          ))}

          <View style={s.foot}>
            {foot.map((f) => (
              <Pressable key={f.label} onPress={f.run} style={({ pressed }) => [s.footBtn, pressed && { opacity: 0.7 }]} accessibilityRole="button">
                <View style={s.footIcon}>{f.icon}</View>
                <Text style={[s.footLabel, f.tone ? { color: f.tone } : null]}>{f.label}</Text>
              </Pressable>
            ))}
          </View>
        </ScrollView>
      </Animated.View>
      <SettingsSheet />
    </Modal>
  );
}

const SPEEDS: { id: GameSpeed; label: string }[] = [
  { id: "Relaxed", label: "Relaxed" },
  { id: "Normal", label: "Normal" },
  { id: "Quick", label: "Quick" },
];

/** The web's settings sheet, plus vibration and notification choices. */
export function SettingsSheet() {
  const open = useMenu((m) => m.settings);
  const p = usePrefs();
  // Switched off in the phone's settings, nothing can arrive whatever the switches below say: say so, with a way to turn them on.
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    if (!open) return;
    void notificationsAllowed().then((ok) => setBlocked(!ok));
  }, [open]);
  const row = (label: ReactNode, on: boolean, toggle: () => void, a11y: string) => (
    <View style={s.setRow}>
      <Text style={s.setLabel}>{label}</Text>
      <Switch value={on} onValueChange={toggle} trackColor={{ true: C.green, false: "rgba(255,255,255,0.15)" }} thumbColor="#fff" accessibilityLabel={a11y} />
    </View>
  );
  return (
    <Sheet open={open} onClose={() => useMenu.setState({ settings: false })} title="Settings">
      <View style={[s.setRow, { flexDirection: "column", alignItems: "stretch", gap: 8 }]}>
        <Text style={s.setLabel}>🥁 Game speed</Text>
        <View style={{ flexDirection: "row", gap: 6 }}>
          {SPEEDS.map((sp) => (
            <Pressable key={sp.id} onPress={() => p.setSpeed(sp.id)} style={[s.speed, (p.speed ?? "Normal") === sp.id && s.speedOn]} accessibilityRole="radio" accessibilityState={{ selected: (p.speed ?? "Normal") === sp.id }}>
              <Text style={[s.speedText, (p.speed ?? "Normal") === sp.id && { color: C.ink }]}>{sp.label}</Text>
            </Pressable>
          ))}
        </View>
        <Body muted style={{ fontSize: 11 }}>
          Nobody is ever played for: if time runs out you get a reminder first. A table plays at the slowest pace of its players.
        </Body>
      </View>
      {row("🎵 Music", p.music, p.toggleMusic, "Music")}
      {row("🔊 Sound effects", !p.muted, p.toggleMuted, "Sound effects")}
      {row("📳 Vibration", p.haptics, p.toggleHaptics, "Vibration")}
      {row("✨ Reduce motion", p.reducedMotion, p.toggleReducedMotion, "Reduce motion")}
      {row('👋 "Someone is online" popups', p.arrivals, p.toggleArrivals, "Someone is online popups")}
      <Heading style={{ marginTop: 4 }}>Notifications</Heading>
      {blocked && (
        <Pressable onPress={() => void Linking.openSettings()} style={s.blocked} accessibilityRole="button">
          <Text style={s.blockedText}>🔕 Notifications are off for After Round 1 on this phone, so challenges and invites can&apos;t reach you.</Text>
          <Text style={s.blockedLink}>Turn them on ›</Text>
        </Pressable>
      )}
      {row("⚔️ Challenges and invites", p.notify.challenges, () => p.setNotify({ challenges: !p.notify.challenges }), "Challenge notifications")}
      {row("🤝 Friends coming online", p.notify.friends, () => p.setNotify({ friends: !p.notify.friends }), "Friend online notifications")}
      {row("📣 News and events", p.notify.news !== false, () => p.setNotify({ news: p.notify.news === false }), "News and event notifications")}
      {row("🎁 Daily chest reminder", p.notify.reminders, () => p.setNotify({ reminders: !p.notify.reminders }), "Daily reminders")}
      <Body muted style={{ fontSize: 11 }}>
        We keep it light: at most a few a day, never at night.
      </Body>
    </Sheet>
  );
}

const s = StyleSheet.create({
  drawer: { position: "absolute", top: 0, bottom: 0, left: 0, width: 316, overflow: "hidden", borderTopRightRadius: 24, borderBottomRightRadius: 24 },
  me: { flexDirection: "row", alignItems: "center", gap: 12 },
  meRing: { borderRadius: 30, borderWidth: 3, borderColor: C.yellow },
  meName: { fontFamily: F.heading, fontSize: 21, color: C.soft },
  meSub: { fontFamily: F.body, fontSize: 12, color: C.muted, marginTop: 2 },
  close: { alignSelf: "flex-start", width: 36, height: 36, borderRadius: 18, backgroundColor: "rgba(255,255,255,0.1)", alignItems: "center", justifyContent: "center" },
  wallet: { marginTop: 16, flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderRadius: 16, paddingVertical: 8, paddingLeft: 12, paddingRight: 8, backgroundColor: "rgba(246,199,68,0.1)", borderWidth: 1.5, borderColor: "rgba(246,199,68,0.35)" },
  walletCoins: { fontFamily: F.heading, fontSize: 21, color: C.yellow },
  buy: { borderRadius: 12, backgroundColor: C.yellow, paddingHorizontal: 12, paddingVertical: 7, borderBottomWidth: 3, borderBottomColor: "#7a5208" },
  buyText: { fontFamily: F.bodyBlack, fontSize: 12, color: C.ink },
  signup: { marginTop: 8, borderRadius: 12, paddingVertical: 8, alignItems: "center", backgroundColor: "rgba(46,211,143,0.14)" },
  signupText: { fontFamily: F.bodyBlack, fontSize: 13, color: C.greenGlow },
  tiles: { marginTop: 16, flexDirection: "row", flexWrap: "wrap", gap: 10 },
  tile: { width: "47.5%", minHeight: 88, borderRadius: 18, padding: 12, justifyContent: "space-between", gap: 8, backgroundColor: "rgba(255,255,255,0.05)", borderWidth: 1, borderColor: "rgba(255,255,255,0.07)" },
  tileIcon: { width: 36, height: 36, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  tileLabel: { fontFamily: F.bodyBlack, fontSize: 13.5, color: C.cream, lineHeight: 17 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 8, paddingHorizontal: 6, borderRadius: 14 },
  rowIcon: { width: 32, height: 32, borderRadius: 11, backgroundColor: "rgba(255,255,255,0.06)", alignItems: "center", justifyContent: "center" },
  rowLabel: { flex: 1, fontFamily: F.bodyBlack, fontSize: 14, color: C.cream },
  chev: { fontFamily: F.bodyBlack, fontSize: 18, color: C.muted },
  foot: { marginTop: "auto", paddingTop: 16, flexDirection: "row", gap: 8, borderTopWidth: 1, borderTopColor: "rgba(255,255,255,0.08)" },
  footBtn: { flex: 1, alignItems: "center", gap: 6, paddingVertical: 4 },
  footIcon: { width: 42, height: 42, borderRadius: 13, backgroundColor: "rgba(255,255,255,0.06)", alignItems: "center", justifyContent: "center" },
  footLabel: { fontFamily: F.body, fontSize: 11, color: C.cream },
  blocked: { borderRadius: 16, padding: 12, gap: 6, backgroundColor: "rgba(240,93,78,0.14)", borderWidth: 1.5, borderColor: "rgba(240,93,78,0.45)" },
  blockedText: { fontFamily: F.body, fontSize: 13, color: C.cream },
  blockedLink: { fontFamily: F.bodyBlack, fontSize: 14, color: C.yellow },
  setRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderRadius: 16, backgroundColor: "rgba(10,14,34,0.6)", paddingHorizontal: 14, paddingVertical: 10 },
  setLabel: { fontFamily: F.bodyBlack, fontSize: 15, color: C.cream, flexShrink: 1 },
  speed: { flex: 1, alignItems: "center", paddingVertical: 8, borderRadius: 12, backgroundColor: "rgba(0,0,0,0.3)" },
  speedOn: { backgroundColor: C.green },
  speedText: { fontFamily: F.bodyBlack, fontSize: 13, color: C.cream },
});
