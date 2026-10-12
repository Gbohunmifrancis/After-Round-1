import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { Animated, Pressable, StyleSheet, Text, View } from "react-native";
import { useCached } from "@/lib/cache";
import { sound, success } from "@/lib/feedback";
import { api } from "@/shared/api";
import { img } from "@/shared/assets";
import { contentUrl } from "@/shared/game-api";
import { usePrefs, useSession } from "@/shared/session";
import type { DailyRewardStatus, ShopItemView } from "@/shared/types";
import { Body, Btn, Coin, Eyebrow, ErrorLine, Heading, Img, Title, WoodTile } from "@/ui/kit";
import { Sheet } from "@/ui/overlays";
import { C, F } from "@/ui/theme";

const TIER_COLOR: Record<string, string> = { Common: "#b8c0dc", Rare: "#2ed38f", Epic: "#e0479e", Legendary: "#f6c744", Mythic: "#ff8a3d" };

/** The home hero's character carousel (Spotlight): the portrait plus a slim name tag that opens the character in the shop. */
export function Spotlight() {
  const reduced = usePrefs((p) => p.reducedMotion);
  const { data } = useCached<ShopItemView[]>("catalog", () => api.catalog());
  const chars = useMemo(() => (data ?? []).filter((c) => c.category === "Character" && !!c.kit), [data]);
  const [i, setI] = useState(0);
  const [pop] = useState(() => new Animated.Value(1));

  useEffect(() => {
    if (reduced || chars.length < 2) return;
    const t = setInterval(() => {
      setI((n) => (n + 1) % chars.length);
      pop.setValue(0.9);
      Animated.spring(pop, { toValue: 1, friction: 5, useNativeDriver: true }).start();
    }, 7000);
    return () => clearInterval(t);
  }, [reduced, chars.length, pop]);

  const c = chars[i % Math.max(1, chars.length)];
  if (!c) return null;
  const art = contentUrl(c.assets?.portrait ?? c.assetUrl);
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      {art && (
        <Animated.View style={[s.portraitWrap, { transform: [{ scale: pop }] }]} pointerEvents="none">
          <Img source={img(art)} style={s.portrait} contentFit="contain" contentPosition="bottom" />
        </Animated.View>
      )}
      <Pressable onPress={() => router.push("/shop?tab=Character")} style={s.tag} accessibilityRole="button" accessibilityLabel={`${c.name}: see powers`}>
        <View style={[s.tierDot, { backgroundColor: TIER_COLOR[c.tier ?? "Common"] }]} />
        <View style={{ flexShrink: 1 }}>
          <Text style={s.tagName} numberOfLines={1}>
            {c.name}
          </Text>
          <Text style={s.tagTitle} numberOfLines={1}>
            {c.kit?.title}
          </Text>
        </View>
        <View style={s.powers}>
          <Text style={s.powersText}>Powers</Text>
        </View>
      </Pressable>
    </View>
  );
}

/** Daily check-in: the home card while today's chest is waiting, and the sheet with the 7-day track (DailyChest). */
export function DailyChest() {
  const playerId = useSession((x) => x.player?.id);
  const setBalance = useSession((x) => x.setBalance);
  const { data: status, setData } = useCached<DailyRewardStatus>(playerId ? `${playerId}:daily` : null, () => api.daily(), [playerId]);
  const [open, setOpen] = useState(false);
  const [claimed, setClaimed] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function claim() {
    setError(null);
    setBusy(true);
    try {
      const r = await api.claimDaily();
      setData(r.status);
      setBalance(r.balance);
      setClaimed(r.coins);
      success();
      sound("intro", 0.4);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not claim.");
    } finally {
      setBusy(false);
    }
  }

  if (!status) return null;
  const today = status.track[status.todayIndex];
  // No coins when the server has the chest's coins off: a streak check-in (day 7 still unlocks the streak character).
  const coinless = status.track.every((d) => d.coins === 0);
  return (
    <>
      {status.canClaim && (
        <Pressable onPress={() => setOpen(true)} accessibilityRole="button" accessibilityLabel="Open your daily reward">
          <WoodTile style={s.chest}>
            <Text style={{ fontSize: 38 }}>🎁</Text>
            <View style={{ flex: 1 }}>
              <Heading style={{ color: C.yellow }}>Daily reward ready!</Heading>
              <Body style={{ fontSize: 12, color: "rgba(244,235,208,0.8)" }}>{coinless ? "Check in to keep your streak going 🔥" : `Open your chest for ${today.coins} Game Coins`}</Body>
              {status.reward && !status.reward.unlocked && (
                <Text style={s.streak}>
                  Day {Math.min(status.reward.progress, status.reward.goal)} of {status.reward.goal} to unlock {status.reward.name}
                </Text>
              )}
            </View>
            <View style={s.openBtn}>
              <Text style={s.openText}>Open</Text>
            </View>
          </WoodTile>
        </Pressable>
      )}
      <Sheet
        open={open}
        onClose={() => {
          setOpen(false);
          setClaimed(null);
        }}
        title={
          <View>
            <Eyebrow>Daily check-in</Eyebrow>
            <Title size={28} tone="gold">
              Daily Reward
            </Title>
          </View>
        }
      >
        <Body>Play every day to grow your streak. Miss a day and it starts again.</Body>
        <View style={s.track}>
          {status.track.map((d) => (
            <View key={d.day} style={[s.day, d.day === 7 && { width: "48%" }, d.today && status.canClaim && s.dayToday]}>
              <Text style={s.dayLabel}>DAY {d.day}</Text>
              <View style={{ opacity: d.claimed ? 0.45 : 1, height: 32, justifyContent: "center" }}>{coinless ? <Text style={{ fontSize: 24 }}>{d.day === 7 ? "🎁" : "🔥"}</Text> : d.day === 7 ? <Text style={{ fontSize: 24 }}>💰</Text> : <Coin size={28} />}</View>
              {!coinless && <Text style={s.dayCoins}>{d.coins}</Text>}
              {d.claimed && (
                <View style={s.tick}>
                  <Text style={{ fontFamily: F.bodyBlack, fontSize: 10, color: "#fff" }}>✓</Text>
                </View>
              )}
            </View>
          ))}
        </View>
        {claimed !== null && (
          <View style={{ alignItems: "center" }}>
            {claimed > 0 && (
              <Title size={38} tone="gold">
                +{claimed}
              </Title>
            )}
            <Heading>{claimed > 0 ? "Game Coins collected!" : "Checked in!"} Streak: {status.streak} 🔥</Heading>
          </View>
        )}
        {error && <ErrorLine message={error} />}
        <Btn label={status.canClaim ? (coinless ? "Check in" : `Collect ${today.coins} coins`) : coinless ? "Checked in today" : "Collected today"} tone="yellow" busy={busy} disabled={!status.canClaim} onPress={() => void claim()} />
      </Sheet>
    </>
  );
}

export function HeroFade() {
  return <LinearGradient colors={["transparent", "#10163a"]} style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 64 }} pointerEvents="none" />;
}

const s = StyleSheet.create({
  portraitWrap: { position: "absolute", right: -18, bottom: 0, width: "64%", height: 300 },
  portrait: { width: "100%", height: "100%" },
  tag: { position: "absolute", right: 12, bottom: 36, maxWidth: "62%", flexDirection: "row", alignItems: "center", gap: 8, borderRadius: 999, backgroundColor: "rgba(10,14,34,0.85)", paddingVertical: 6, paddingLeft: 12, paddingRight: 6, borderWidth: 1.5, borderColor: "rgba(246,199,68,0.55)" },
  tierDot: { width: 8, height: 8, borderRadius: 4 },
  tagName: { fontFamily: F.heading, fontSize: 14, color: C.cream },
  tagTitle: { fontFamily: F.body, fontSize: 10, color: "rgba(244,235,208,0.65)" },
  powers: { borderRadius: 999, backgroundColor: C.yellow, paddingHorizontal: 8, paddingVertical: 2 },
  powersText: { fontFamily: F.bodyBlack, fontSize: 10, color: C.ink },
  chest: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 14, paddingVertical: 12 },
  streak: { fontFamily: F.bodyBlack, fontSize: 11, color: C.greenGlow, marginTop: 2 },
  openBtn: { backgroundColor: C.yellow, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 8, borderBottomWidth: 3, borderBottomColor: "#b07f12" },
  openText: { fontFamily: F.heading, fontSize: 15, color: "#3a2a00" },
  track: { flexDirection: "row", flexWrap: "wrap", gap: 8, justifyContent: "space-between" },
  day: { width: "23%", alignItems: "center", paddingVertical: 8, borderRadius: 14, backgroundColor: "#5e3519", borderWidth: 2, borderColor: "#8a5529" },
  dayToday: { borderColor: C.yellow, shadowColor: C.yellow, shadowOpacity: 0.7, shadowRadius: 10, elevation: 6 },
  dayLabel: { fontFamily: F.bodyBlack, fontSize: 10, letterSpacing: 1.5, color: "rgba(244,235,208,0.7)" },
  dayCoins: { fontFamily: F.heading, fontSize: 15, color: C.yellow },
  tick: { position: "absolute", top: 4, right: 4, backgroundColor: C.green, borderRadius: 999, paddingHorizontal: 4 },
});
