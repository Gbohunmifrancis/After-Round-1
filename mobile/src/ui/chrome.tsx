import { LinearGradient } from "expo-linear-gradient";
import { router, usePathname, type Tabs } from "expo-router";
import type { ComponentProps, ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle, Defs, LinearGradient as SvgLinear, Stop } from "react-native-svg";
import { tap } from "@/lib/feedback";
import { useNet } from "@/lib/net";
import { useSession } from "@/shared/session";
import { openMenu } from "./menu";
import { Avatar, Coin, IconBtn, KenteStrip, Pill, Star, Title, Eyebrow, XpBar } from "./kit";
import { Icon, type IconName } from "./Icon";
import { C, F } from "./theme";

type BottomTabBarProps = Parameters<NonNullable<ComponentProps<typeof Tabs>["tabBar"]>>[0];

/** The web's bottom navigation (Shell tabs): kente strip, dark bar, the active tab raised in green. */
const TABS: Record<string, { label: string; icon: IconName }> = {
  index: { label: "Home", icon: "home" },
  play: { label: "Play", icon: "play" },
  leaderboard: { label: "Ranks", icon: "trophy" },
  shop: { label: "Shop", icon: "bag" },
  profile: { label: "Profile", icon: "user" },
};

export function TabBar({ state, navigation }: BottomTabBarProps) {
  const insets = useSafeAreaInsets();
  return (
    <View style={s.tabWrap}>
      <KenteStrip />
      <LinearGradient colors={["#161c44", C.inkDeep]} style={[s.tabBar, { paddingBottom: insets.bottom + 8 }]}>
        {state.routes.map((route, i) => {
          const t = TABS[route.name];
          if (!t) return null;
          const active = state.index === i;
          return (
            <Pressable
              key={route.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              accessibilityLabel={t.label}
              onPress={() => {
                tap();
                const e = navigation.emit({ type: "tabPress", target: route.key, canPreventDefault: true });
                if (!active && !e.defaultPrevented) navigation.navigate(route.name);
              }}
              style={{ flex: 1, alignItems: "center" }}
            >
              {active ? (
                <View style={s.activeEdge}>
                  <LinearGradient colors={[C.greenGlow, C.green]} style={s.activeTab}>
                    <Icon name={t.icon} size={24} color={C.ink} />
                    <Text style={[s.tabLabel, { color: C.ink }]}>{t.label}</Text>
                  </LinearGradient>
                </View>
              ) : (
                <View style={s.tab}>
                  <Icon name={t.icon} size={24} color={C.muted} />
                  <Text style={s.tabLabel}>{t.label}</Text>
                </View>
              )}
            </Pressable>
          );
        })}
      </LinearGradient>
    </View>
  );
}

/** The avatar with the XP ring and level badge (LevelRing). */
export function LevelRing({ size = 52, progress, level, avatarId }: { size?: number; progress: number; level: number; avatarId?: string | null }) {
  const stroke = 4;
  const r = size / 2 - stroke / 2;
  const c = 2 * Math.PI * r;
  return (
    <View style={{ width: size, height: size }}>
      <View style={{ position: "absolute", left: 4, top: 4 }}>
        <Avatar id={avatarId} size={size - 8} />
      </View>
      <Svg width={size} height={size} style={{ position: "absolute", transform: [{ rotate: "-90deg" }] }}>
        <Defs>
          <SvgLinear id="lvl" x1="0" y1="0" x2="1" y2="0">
            <Stop offset="0" stopColor="#ffe27a" />
            <Stop offset="1" stopColor="#2ed38f" />
          </SvgLinear>
        </Defs>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke="#0a0e22" strokeWidth={stroke} fill="none" />
        <Circle cx={size / 2} cy={size / 2} r={r} stroke="url(#lvl)" strokeWidth={stroke} fill="none" strokeDasharray={`${c}`} strokeDashoffset={c * (1 - Math.min(1, Math.max(0, progress)))} strokeLinecap="round" />
      </Svg>
      <View style={s.levelBadge}>
        <Text style={s.levelText}>{level}</Text>
      </View>
    </View>
  );
}

/** The web's HUD: menu (or back), avatar with level ring and XP, Round Points and Game Coins. */
export function Hud({ back = false }: { back?: boolean }) {
  const player = useSession((x) => x.player);
  const balance = useSession((x) => x.balance);
  const progress = player && player.xpForNextLevel > 0 ? player.xpIntoLevel / player.xpForNextLevel : 0;
  return (
    <View style={s.hud}>
      {back ? <IconBtn name="back" label="Back" onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} /> : <IconBtn label="Open menu" onPress={openMenu}><MenuGlyph /></IconBtn>}
      <Pressable style={s.hudPlayer} onPress={() => router.push("/profile")} accessibilityRole="button" accessibilityLabel="Your profile">
        <LevelRing size={50} progress={progress} level={player?.level ?? 1} avatarId={player?.avatarId} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={s.hudName} numberOfLines={1}>
            {player?.displayName ?? "…"}
          </Text>
          <XpBar progress={progress} width={92} />
          <Text style={s.hudXp}>{player ? `${player.xpIntoLevel}/${player.xpForNextLevel} XP` : ""}</Text>
        </View>
      </Pressable>
      <Pill label={`${balance?.roundPoints ?? 0} Round Points`}>
        <Star size={20} />
        <Text style={s.pillText}>{balance?.roundPoints ?? 0}</Text>
      </Pill>
      <Pill label={`${balance?.gameCoinsAvailable ?? 0} Game Coins, buy more`} onPress={() => router.push("/shop?tab=CoinPack")}>
        <Coin size={24} />
        <Text style={s.pillText}>{balance?.gameCoinsAvailable ?? 0}</Text>
        <View style={s.plus}>
          <Text style={s.plusText}>+</Text>
        </View>
      </Pill>
    </View>
  );
}

export function MenuGlyph() {
  return (
    <View style={{ gap: 4 }}>
      {[0, 1, 2].map((i) => (
        <View key={i} style={{ width: 18, height: 2.6, borderRadius: 2, backgroundColor: C.cream }} />
      ))}
    </View>
  );
}

/** Back (or home) and the menu on screens without the HUD (PageControls), plus an optional title (TopBar). */
/**
 * A page header: back and menu buttons, then the eyebrow and title. Pass `menu={false}` under the <Hud />, which already has the menu
 * button; the button row is left out when it would be empty.
 */
export function TopBar({ title, eyebrow, right, back = true, onBack, menu = true }: { title?: string; eyebrow?: string; right?: ReactNode; back?: boolean; onBack?: () => void; menu?: boolean }) {
  const showBack = back || !!onBack;
  return (
    <View style={{ gap: 10, marginBottom: 6 }}>
      {(showBack || menu || right) && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          {showBack && <IconBtn name="back" label="Back" onPress={onBack ?? (() => (router.canGoBack() ? router.back() : router.replace("/")))} />}
          {menu && (
            <IconBtn label="Open menu" onPress={openMenu}>
              <MenuGlyph />
            </IconBtn>
          )}
          <View style={{ flex: 1 }} />
          {right}
        </View>
      )}
      {(title || eyebrow) && (
        <View>
          {eyebrow && <Eyebrow>{eyebrow}</Eyebrow>}
          {title && <Title size={32}>{title}</Title>}
        </View>
      )}
    </View>
  );
}

/** A thin bar under the status bar while the phone is offline. */
export function OfflineBar() {
  const online = useNet((n) => n.online);
  const insets = useSafeAreaInsets();
  const path = usePathname();
  if (online) return null;
  return (
    <View style={[s.offline, { paddingTop: insets.top + 4 }]} pointerEvents="box-none">
      <Icon name="refresh" size={14} color={C.ink} />
      <Text style={s.offlineText}>{path.startsWith("/computer") ? "Offline · this match syncs when you're back" : "You're offline · showing what was saved. Play the computer offline."}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  tabWrap: { position: "absolute", left: 0, right: 0, bottom: 0 },
  tabBar: { flexDirection: "row", justifyContent: "space-around", paddingHorizontal: 4, paddingTop: 6 },
  tab: { alignItems: "center", gap: 2, paddingVertical: 6, minWidth: 58 },
  activeEdge: { borderRadius: 18, backgroundColor: "#075c40", paddingBottom: 4, marginTop: -10, shadowColor: C.greenGlow, shadowOpacity: 0.45, shadowRadius: 12, elevation: 8 },
  activeTab: { alignItems: "center", gap: 2, paddingVertical: 6, paddingHorizontal: 10, borderRadius: 18, minWidth: 62 },
  tabLabel: { fontFamily: F.bodyBlack, fontSize: 11, letterSpacing: 0.5, textTransform: "uppercase", color: C.muted },
  hud: { flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 6, paddingBottom: 10 },
  hudPlayer: { flex: 1, flexDirection: "row", alignItems: "center", gap: 8, minWidth: 0 },
  hudName: { fontFamily: F.heading, fontSize: 17, color: C.cream, marginBottom: 3 },
  hudXp: { fontFamily: F.bodyBlack, fontSize: 10, color: C.muted, marginTop: 2 },
  pillText: { fontFamily: F.heading, fontSize: 16, color: C.cream, minWidth: 18 },
  plus: { width: 24, height: 24, borderRadius: 12, backgroundColor: C.green, alignItems: "center", justifyContent: "center", borderBottomWidth: 2, borderBottomColor: "#075c40" },
  plusText: { color: "#fff", fontFamily: F.bodyBlack, fontSize: 16, lineHeight: 18 },
  levelBadge: { position: "absolute", bottom: -4, alignSelf: "center", backgroundColor: C.yellow, borderRadius: 999, paddingHorizontal: 6, borderBottomWidth: 2, borderBottomColor: "#7a5208" },
  levelText: { fontFamily: F.heading, fontSize: 11, color: C.ink },
  offline: { position: "absolute", top: 0, left: 0, right: 0, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingBottom: 5, backgroundColor: C.yellow, zIndex: 40 },
  offlineText: { fontFamily: F.bodyBlack, fontSize: 12, color: C.ink },
});
