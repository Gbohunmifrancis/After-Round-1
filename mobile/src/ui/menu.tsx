import { LinearGradient } from "expo-linear-gradient";
import { router, type Href } from "expo-router";
import { useEffect, useState, type ReactNode } from "react";
import { Animated, BackHandler, Easing, Linking, Modal, Pressable, ScrollView, StyleSheet, Switch, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { create } from "zustand";
import { tap } from "@/lib/feedback";
import { logout } from "@/shared/http";
import { isGuestSession, usePrefs, useSession, type GameSpeed } from "@/shared/session";
import { Body, Eyebrow, Heading, KenteStrip, Logo } from "./kit";
import { Icon, type IconName } from "./Icon";
import { Sheet, confirm } from "./overlays";
import { C, F } from "./theme";

const useMenu = create<{ open: boolean; settings: boolean }>(() => ({ open: false, settings: false }));
export const openMenu = () => useMenu.setState({ open: true });
export const openSettings = () => useMenu.setState({ open: false, settings: true });

type Item = { label: string; sub?: string; href?: Href; action?: () => void; icon?: IconName; emoji?: string };

/** The web's side menu (SideMenu.tsx): the same groups and items. */
function groups(guest: boolean): { title: string; items: Item[] }[] {
  return [
    {
      title: "Play",
      items: [
        { href: "/", label: "Home", icon: "home" },
        { href: "/play", label: "Play now", sub: "Quick match or computer", icon: "play" },
        { href: "/room/new", label: "Create a room", sub: "Host a game for your people", icon: "users" },
        { href: "/?join=1", label: "Join with code", icon: "grid" },
        { href: "/story", label: "Count of the Gods", sub: "Story mode", emoji: "🌍" },
      ],
    },
    {
      title: "People",
      items: [
        { href: "/players", label: "Friends & players", sub: "Who's online, search, add friends", icon: "user" },
        { href: "/leaderboard", label: "Leaderboard", icon: "trophy" },
      ],
    },
    {
      title: "You",
      items: [
        { href: "/profile", label: "Profile", icon: "user" },
        { href: "/shop", label: "Shop", sub: "Hands, characters, coins", icon: "bag" },
        { href: "/shop?tab=CoinPack", label: "Buy coins", emoji: "🪙" },
        ...(guest ? [{ href: "/login?mode=create" as Href, label: "Sign up · keep your coins", emoji: "✨" }] : []),
      ],
    },
    {
      title: "More",
      items: [
        { href: "/rules", label: "How to play", emoji: "✋" },
        { label: "Settings", action: openSettings, icon: "settings" },
        { label: "Privacy & terms", action: () => void Linking.openURL("https://afterround1.tech/privacy"), icon: "shield" },
      ],
    },
  ];
}

export function SideMenu() {
  const open = useMenu((m) => m.open);
  const insets = useSafeAreaInsets();
  const guest = useSession(isGuestSession);
  const signedIn = useSession((x) => !!x.refreshToken);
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
  const go = (it: Item) => {
    tap();
    close();
    if (it.action) it.action();
    else if (it.href) router.navigate(it.href);
  };
  return (
    <Modal visible={open} transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={close}>
      <Pressable style={StyleSheet.absoluteFill} onPress={close}>
        <View style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.6)" }} />
      </Pressable>
      <Animated.View style={[s.drawer, { paddingTop: insets.top + 10, paddingBottom: insets.bottom + 10, transform: [{ translateX: x.interpolate({ inputRange: [0, 1], outputRange: [-320, 0] }) }] }]}>
        <LinearGradient colors={["#1c2552", C.inkDeep]} style={StyleSheet.absoluteFill} />
        <View style={s.drawerHead}>
          <Logo width={150} />
          <Pressable onPress={close} accessibilityLabel="Close menu" style={s.close} hitSlop={8}>
            <Icon name="x" size={14} />
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={{ paddingHorizontal: 14, gap: 14, paddingBottom: 20 }}>
          {groups(guest).map((g) => (
            <View key={g.title} style={{ gap: 4 }}>
              <Eyebrow>{g.title}</Eyebrow>
              {g.items.map((it) => (
                <Pressable key={it.label} onPress={() => go(it)} style={({ pressed }) => [s.item, pressed && { backgroundColor: "rgba(255,255,255,0.08)" }]} accessibilityRole="button">
                  <View style={s.itemIcon}>{it.emoji ? <Text style={{ fontSize: 18 }}>{it.emoji}</Text> : it.icon && <Icon name={it.icon} size={20} color={C.yellow} />}</View>
                  <View style={{ flex: 1 }}>
                    <Text style={s.itemLabel}>{it.label}</Text>
                    {it.sub && <Text style={s.itemSub}>{it.sub}</Text>}
                  </View>
                </Pressable>
              ))}
            </View>
          ))}
          {signedIn && (
            <Pressable
              style={s.item}
              onPress={async () => {
                close();
                const ok = await confirm({ title: "Log out?", message: guest ? "You're a guest: logging out loses this guest's coins and progress unless you sign up first." : "You can log back in any time.", confirm: "Log out", emoji: "👋" });
                if (!ok) return;
                await logout();
                router.replace("/login");
              }}
            >
              <View style={s.itemIcon}>
                <Icon name="logout" size={20} color={C.coral} />
              </View>
              <Text style={[s.itemLabel, { color: C.coral }]}>Log out</Text>
            </Pressable>
          )}
        </ScrollView>
        <KenteStrip />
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
  drawer: { position: "absolute", top: 0, bottom: 0, left: 0, width: 300, overflow: "hidden", borderTopRightRadius: 24, borderBottomRightRadius: 24 },
  drawerHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 14, marginBottom: 10 },
  close: { width: 34, height: 34, borderRadius: 17, backgroundColor: "rgba(255,255,255,0.1)", alignItems: "center", justifyContent: "center" },
  item: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 9, paddingHorizontal: 8, borderRadius: 14 },
  itemIcon: { width: 34, height: 34, borderRadius: 12, backgroundColor: "rgba(255,255,255,0.07)", alignItems: "center", justifyContent: "center" },
  itemLabel: { fontFamily: F.bodyBlack, fontSize: 15, color: C.cream },
  itemSub: { fontFamily: F.body, fontSize: 11, color: C.muted },
  setRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderRadius: 16, backgroundColor: "rgba(10,14,34,0.6)", paddingHorizontal: 14, paddingVertical: 10 },
  setLabel: { fontFamily: F.bodyBlack, fontSize: 15, color: C.cream, flexShrink: 1 },
  speed: { flex: 1, alignItems: "center", paddingVertical: 8, borderRadius: 12, backgroundColor: "rgba(0,0,0,0.3)" },
  speedOn: { backgroundColor: C.green },
  speedText: { fontFamily: F.bodyBlack, fontSize: 13, color: C.cream },
});
