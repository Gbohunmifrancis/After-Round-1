import { LinearGradient } from "expo-linear-gradient";
import { useCharacter } from "@/lib/character";
import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { CharacterSheet, NeedleSpeed, PowerMeter, perkChips, powerLevel } from "@/components/CharacterSheet";
import { useCoinStore } from "@/lib/billing";
import { useCached } from "@/lib/cache";
import { success } from "@/lib/feedback";
import { api, refreshBalance } from "@/shared/api";
import { characters, img, itemArt } from "@/shared/assets";
import { contentUrl } from "@/shared/game-api";
import { isGuestSession, useSession } from "@/shared/session";
import type { ShopItemView } from "@/shared/types";
import { Hud } from "@/ui/chrome";
import { hands } from "@/ui/hands";
import { Body, Btn, Coin, ErrorLine, Img, Marker, Panel, Title } from "@/ui/kit";
import { Icon, type IconName } from "@/ui/Icon";
import { Page } from "@/ui/Page";
import { Sheet, toast } from "@/ui/overlays";
import { C, F } from "@/ui/theme";

type Cat = ShopItemView["category"];
const tabs: { key: Cat; label: string; icon: IconName | "coin"; title: string; tagline: string }[] = [
  { key: "CoinPack", label: "Coins", icon: "coin", title: "Game Coins", tagline: "Top up through Google Play." },
  { key: "HandSkin", label: "Hands", icon: "sparkle", title: "Hand Skins", tagline: "Different hands. Same energy." },
  { key: "Character", label: "Characters", icon: "users", title: "Characters", tagline: "Play as someone with a story. Some can't be bought, only earned." },
  { key: "Outfit", label: "Wardrobe", icon: "user", title: "Outfits", tagline: "Show your style. Rep your roots." },
  { key: "RoomTheme", label: "Rooms", icon: "home", title: "Room Themes", tagline: "Set the table your way." },
];

/** Shop (the web's app/shop/page.tsx). Coin packs are bought through Google Play Billing. */
export default function Shop() {
  const kechi = useCharacter("char-kechi", { name: "Kechi", art: characters.kechi });
  const params = useLocalSearchParams<{ tab?: string }>();
  const player = useSession((x) => x.player);
  const balance = useSession((x) => x.balance);
  const setPlayer = useSession((x) => x.setPlayer);
  const guest = useSession(isGuestSession);
  const coins = balance?.gameCoinsAvailable ?? null;
  const [tab, setTab] = useState<Cat>((tabs.find((t) => t.key === params.tab)?.key ?? "Outfit") as Cat);
  const [busy, setBusy] = useState<string | null>(null);
  const [sheet, setSheet] = useState<ShopItemView | null>(null);
  const [short, setShort] = useState<{ item: ShopItemView; need: number } | null>(null);
  const catalog = useCached<ShopItemView[]>(player ? `${player.id}:catalog` : null, () => api.catalog(), [player?.id]);
  const items = catalog.data ?? [];

  useEffect(() => {
    const t = tabs.find((x) => x.key === params.tab)?.key;
    if (!t) return;
    const id = setTimeout(() => setTab(t as Cat), 0);
    return () => clearTimeout(id);
  }, [params.tab]);

  const store = useCoinStore(
    useCallback((n: number) => {
      success();
      toast(`+${n.toLocaleString()} Game Coins added!`, "good");
    }, []),
    useCallback((m: string) => toast(m, "bad"), []),
  );

  async function buy(item: ShopItemView) {
    if (guest) {
      toast(`Sign up to ${item.category === "CoinPack" ? "buy coins" : `buy ${item.name}`}: your coins come with you.`);
      router.push("/login?mode=create");
      return;
    }
    if (coins !== null && coins < item.priceGameCoins) {
      setShort({ item, need: item.priceGameCoins - coins });
      return;
    }
    setBusy(item.id);
    try {
      await api.purchase(item.id);
      await refreshBalance();
      catalog.reload();
      success();
      toast(`${item.name} is yours! Equip it to show it off.`, "good");
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === "INSUFFICIENT_CREDITS") {
        await refreshBalance().catch(() => undefined);
        setShort({ item, need: Math.max(1, item.priceGameCoins - (useSession.getState().balance?.gameCoinsAvailable ?? 0)) });
        return;
      }
      toast(code === "EMAIL_NOT_VERIFIED" ? "Verify your email first: enter the 6-digit code we sent you." : e instanceof Error ? e.message : "Purchase failed.", "bad");
    } finally {
      setBusy(null);
    }
  }

  async function equip(item: ShopItemView) {
    setBusy(item.id);
    try {
      await api.equip(item.id);
      const me = await api.me();
      setPlayer(me.player);
      catalog.reload();
      success();
      toast(`${item.name} equipped.`, "good");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not equip.", "bad");
    } finally {
      setBusy(null);
    }
  }

  const current = tabs.find((t) => t.key === tab)!;
  // On Android the coin packs are the Play Console's products (Google prices them); elsewhere the web packs.
  const playPacks: ShopItemView[] = store.products.map((p) => ({
    id: p.productId,
    category: "CoinPack",
    name: p.name,
    description: p.description,
    priceGameCoins: 0,
    priceMoney: p.amount != null ? String(p.amount) : null,
    grantsGameCoins: p.coins,
    theme: "",
    owned: false,
    equipped: false,
  }));
  const packs = playPacks.length ? playPacks : items.filter((i) => i.category === "CoinPack");
  const list = tab === "CoinPack" ? packs : items.filter((i) => i.category === tab);
  const rate = (i: ShopItemView) => (i.priceMoney ? i.grantsGameCoins / Number(i.priceMoney) : 0);
  const bestPack = packs.filter((i) => rate(i) > 0).sort((a, b) => rate(b) - rate(a))[0]?.id;

  const actionFor = (item: ShopItemView) =>
    item.equipped ? (
      <Btn label="In use" tone="dark" size="sm" disabled onPress={() => undefined} />
    ) : item.owned ? (
      <Btn label="Equip" tone="blue" size="sm" busy={busy === item.id} onPress={() => void equip(item)} />
    ) : item.unlock ? (
      <Text style={s.unlock}>{item.unlockHint ?? "Earn it in the game"}</Text>
    ) : (
      <Btn label={busy === item.id ? "Buying…" : item.priceGameCoins.toLocaleString()} icon={<Coin size={18} />} tone={coins !== null && !guest && coins < item.priceGameCoins ? "dark" : "green"} size="sm" busy={busy === item.id} onPress={() => void buy(item)} />
    );

  return (
    <Page tabs onRefresh={catalog.reload} refreshing={catalog.loading}>
      <Hud />
      <View style={s.hero}>
        <Img source={img(kechi.art)} style={s.kechi} contentFit="contain" contentPosition="bottom" />
        {/* Feathered all round, so the art never shows as a box behind the words. */}
        <LinearGradient colors={["#10163a", "transparent"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={[StyleSheet.absoluteFill, { right: "62%" }]} />
        <LinearGradient colors={["transparent", "#10163a"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={[StyleSheet.absoluteFill, { left: "62%" }]} />
        <LinearGradient colors={["transparent", "#10163a"]} style={[StyleSheet.absoluteFill, { top: "58%" }]} />
        <Text style={[s.marker, { left: 16, top: 14, color: "rgba(46,211,143,0.8)", fontSize: 20, transform: [{ rotate: "-6deg" }] }]}>Good{"\n"}people{"\n"}great{"\n"}games</Text>
        <Text style={[s.marker, { right: 16, top: 44, textAlign: "right", transform: [{ rotate: "6deg" }] }]}>Same culture{"\n"}more wins</Text>
      </View>

      {/* Your coins, up front, with the way to top up. */}
      <View style={s.wallet}>
        <Coin size={30} />
        <View>
          <Text style={s.walletCoins}>{(coins ?? 0).toLocaleString()}</Text>
          <Text style={s.walletSub}>Game Coins</Text>
        </View>
        <Pressable onPress={() => setTab("CoinPack")} style={({ pressed }) => [s.topUp, pressed && { transform: [{ translateY: 2 }] }]} accessibilityRole="button">
          <Text style={s.topUpText}>+ Top up</Text>
        </Pressable>
      </View>

      <View style={s.tabs}>
        {tabs.map((t) => {
          const on = tab === t.key;
          const gold = t.key === "CoinPack" && !on;
          return (
            <Pressable key={t.key} onPress={() => setTab(t.key)} accessibilityRole="tab" accessibilityState={{ selected: on }} style={{ flex: 1 }}>
              <LinearGradient colors={on ? [C.green, C.greenDeep] : gold ? ["#ffe27a", C.yellowDeep] : [C.inkSoft, C.inkSoft]} style={[s.tab, on && { borderBottomColor: C.yellow }]}>
                {t.icon === "coin" ? <Coin size={22} /> : <Icon name={t.icon} size={22} color={on ? C.soft : C.muted} />}
                <Text style={[s.tabText, on && { color: C.soft }, gold && { color: C.ink }]} numberOfLines={1}>
                  {t.label}
                </Text>
              </LinearGradient>
            </Pressable>
          );
        })}
      </View>

      <Panel flat style={{ marginTop: -14, borderTopLeftRadius: 0, borderTopRightRadius: 0, gap: 10 }}>
        <Title size={24}>{current.title}</Title>
        <Body muted style={{ fontSize: 12, marginTop: -6 }}>
          {current.tagline}
        </Body>
        {guest && (
          <View style={s.guest}>
            <Icon name="lock" size={14} color={C.yellow} />
            <Text style={s.guestText}>Guests can look around and equip what they own. Sign up to buy; your coins come with you.</Text>
          </View>
        )}
        {catalog.error && !catalog.data && <ErrorLine message={catalog.error} />}

        <View style={s.grid}>
          {list.map((item) => {
            const art = itemArt[item.id] ?? contentUrl(item.assets?.portrait ?? item.assetUrl);
            const pack = tab === "CoinPack" ? store.products.find((p) => p.catalogId === item.id) : null;
            return (
              <View key={`${tab}-${item.id}`} style={[s.card, item.equipped && s.cardOn]}>
                <View style={s.cardArt}>
                  {item.category === "CoinPack" ? (
                    <View style={{ alignItems: "center" }}>
                      <View style={{ flexDirection: "row" }}>
                        {Array.from({ length: Math.min(4, Math.ceil(item.grantsGameCoins / 800)) }, (_, i) => (
                          <View key={i} style={{ marginLeft: i ? -12 : 0 }}>
                            <Coin size={42} />
                          </View>
                        ))}
                      </View>
                      <Title size={22} tone="gold">
                        {item.grantsGameCoins.toLocaleString()}
                      </Title>
                    </View>
                  ) : item.id === "hand-classic" ? (
                    <Img source={hands[5]} style={{ width: 100, height: 100 }} contentFit="contain" />
                  ) : art ? (
                    <Img source={img(art)} style={StyleSheet.absoluteFill} contentFit={(item.assetUrl ?? "").includes("/generated/") && item.category !== "RoomTheme" ? "contain" : "cover"} contentPosition={{ top: "25%" }} />
                  ) : (
                    <Text style={{ fontSize: 44 }}>🎁</Text>
                  )}
                  {item.equipped && (
                    <View style={s.equipped}>
                      <Icon name="check" size={10} color={C.ink} />
                      <Text style={s.equippedText}>Equipped</Text>
                    </View>
                  )}
                  {!item.owned && item.unlock && (
                    <View style={s.lock}>
                      <Text style={s.lockText}>🔒 Earn it</Text>
                    </View>
                  )}
                </View>
                <View style={{ padding: 10, gap: 6 }}>
                  <Text style={s.name} numberOfLines={1}>
                    {item.name}
                  </Text>
                  <Text style={s.desc} numberOfLines={2}>
                    {item.description}
                  </Text>
                  {item.category === "HandSkin" && (
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
                      <NeedleSpeed speed={item.needleSpeed} />
                      {item.power != null && <Text style={s.stat}>P {Number(item.power).toFixed(2)} · G {Number(item.guard ?? 1).toFixed(2)}</Text>}
                    </View>
                  )}
                  {item.category === "Character" && (
                    <Pressable onPress={() => setSheet(item)} accessibilityLabel={`What ${item.name} can do`} style={{ gap: 4 }}>
                      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                        <PowerMeter level={powerLevel(item)} small />
                        <Text style={s.powersLink}>Powers ›</Text>
                      </View>
                      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
                        {(item.powers ?? []).map((pw) => (
                          <Text key={pw.kind} style={s.powerChip}>
                            {pw.name}
                          </Text>
                        ))}
                        {perkChips(item.kit).map((c) => (
                          <Text key={c} style={s.perkChip}>
                            {c}
                          </Text>
                        ))}
                      </View>
                    </Pressable>
                  )}
                  {item.category === "CoinPack" && item.id === bestPack && <Text style={s.best}>BEST VALUE</Text>}
                  {item.category === "CoinPack" ? (
                    <Btn
                      label={store.busy === pack?.productId ? "Opening Google Play…" : (pack?.price ?? (pack ? "Google Play" : `₦ ${Number(item.priceMoney ?? 0).toLocaleString()}`))}
                      tone="yellow"
                      size="sm"
                      busy={store.busy === pack?.productId}
                      onPress={() => (guest ? void buy(item) : void store.buy(pack?.productId ?? item.id.replace(/-/g, "_")))}
                    />
                  ) : (
                    actionFor(item)
                  )}
                </View>
              </View>
            );
          })}
        </View>
        {tab === "Character" && (
          <View style={s.note}>
            <Body style={{ fontSize: 11 }}>
              Every character brings a slap-duel power (casual rooms only, announced to the table) and perks that work everywhere: more coins per win, a fatter daily chest, a streak shield or extra Story whispers. Tap a character to see exactly what they do.
            </Body>
          </View>
        )}
        {tab === "CoinPack" && (
          <Body muted style={{ fontSize: 11 }}>
            Paid securely through Google Play. Coins are added to your account as soon as Google confirms the payment.
          </Body>
        )}
        <Body muted style={{ fontSize: 11 }}>
          Game Coins buy cosmetics and optional reservations only. They never buy leaderboard rank or extra fingers. Pricier hands hit harder, guard better and slow the slap-duel needle. Prices and stats are shown up front; no paid randomness.
        </Body>
      </Panel>
      <Marker style={{ textAlign: "center" }}>Same culture, more wins</Marker>

      <CharacterSheet item={sheet} open={!!sheet} onClose={() => setSheet(null)} action={sheet ? actionFor(items.find((i) => i.id === sheet.id) ?? sheet) : null} />
      <Sheet open={!!short} onClose={() => setShort(null)} title="Not enough coins">
        {short && (
          <View style={{ alignItems: "center", gap: 8 }}>
            <View style={{ flexDirection: "row" }}>
              <Coin size={40} />
              <View style={{ marginLeft: -12 }}>
                <Coin size={40} />
              </View>
            </View>
            <Text style={[s.name, { fontSize: 18, textAlign: "center" }]}>
              {short.item.name} costs {short.item.priceGameCoins.toLocaleString()} coins
            </Text>
            <Body style={{ textAlign: "center" }}>
              You have {(coins ?? 0).toLocaleString()}. You need <Text style={{ color: C.yellow }}>{short.need.toLocaleString()} more</Text>.
            </Body>
            <Btn
              label="Buy coins"
              tone="yellow"
              icon={<Coin size={18} />}
              style={{ alignSelf: "stretch" }}
              onPress={() => {
                setShort(null);
                setTab("CoinPack");
              }}
            />
            <Btn
              label="Earn coins by playing"
              tone="dark"
              style={{ alignSelf: "stretch" }}
              onPress={() => {
                setShort(null);
                router.navigate("/play");
              }}
            />
            <Body muted style={{ fontSize: 11, textAlign: "center" }}>
              Every match pays coins: +5 to play, +10 a round, +50 for a win, plus the daily chest and the hidden cowries.
            </Body>
          </View>
        )}
      </Sheet>
    </Page>
  );
}

const s = StyleSheet.create({
  hero: { height: 176, marginHorizontal: -16, overflow: "hidden" },
  kechi: { position: "absolute", left: "18%", right: "18%", top: 0, height: "118%" },
  wallet: { flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 12, borderRadius: 18, paddingVertical: 10, paddingLeft: 14, paddingRight: 10, backgroundColor: "rgba(246,199,68,0.13)", borderWidth: 1.5, borderColor: "rgba(246,199,68,0.45)" },
  walletCoins: { fontFamily: F.heading, fontSize: 24, color: C.yellow, lineHeight: 26 },
  walletSub: { fontFamily: F.body, fontSize: 11, color: "rgba(244,235,208,0.8)" },
  topUp: { marginLeft: "auto", borderRadius: 14, backgroundColor: C.yellow, paddingVertical: 9, paddingHorizontal: 14, borderBottomWidth: 4, borderBottomColor: "#7a5208" },
  topUpText: { fontFamily: F.bodyBlack, fontSize: 13, color: C.ink },
  tabs: { flexDirection: "row", gap: 4 },
  marker: { position: "absolute", fontFamily: F.marker, fontSize: 17, lineHeight: 18, color: "rgba(244,235,208,0.7)" },
  tab: { alignItems: "center", gap: 2, paddingTop: 10, paddingBottom: 8, paddingHorizontal: 2, borderTopLeftRadius: 16, borderTopRightRadius: 16, borderBottomWidth: 3, borderBottomColor: "transparent" },
  tabText: { fontFamily: F.bodyBlack, fontSize: 11, color: C.muted },
  guest: { flexDirection: "row", alignItems: "center", gap: 8, borderRadius: 12, backgroundColor: "rgba(246,199,68,0.15)", padding: 10 },
  guestText: { flex: 1, fontFamily: F.bodyBlack, fontSize: 12, color: C.yellow },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 10, justifyContent: "space-between" },
  card: { width: "48.5%", borderRadius: 18, overflow: "hidden", backgroundColor: "rgba(10,14,34,0.7)", borderWidth: 1.5, borderColor: "rgba(255,255,255,0.12)" },
  cardOn: { borderColor: C.greenGlow, borderWidth: 3 },
  cardArt: { height: 128, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  equipped: { position: "absolute", left: 8, top: 8, flexDirection: "row", alignItems: "center", gap: 3, backgroundColor: C.green, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  equippedText: { fontFamily: F.bodyBlack, fontSize: 10, color: C.ink },
  lock: { position: "absolute", bottom: 8, borderRadius: 999, backgroundColor: "rgba(10,14,34,0.9)", paddingHorizontal: 8, paddingVertical: 2 },
  lockText: { fontFamily: F.bodyBlack, fontSize: 10, color: C.yellow },
  name: { fontFamily: F.heading, fontSize: 16, color: C.cream },
  desc: { fontFamily: F.body, fontSize: 11, color: C.muted, minHeight: 30 },
  stat: { fontFamily: F.bodyBlack, fontSize: 10, color: "rgba(244,235,208,0.8)", backgroundColor: "rgba(255,255,255,0.1)", borderRadius: 999, paddingHorizontal: 6, paddingVertical: 1 },
  powersLink: { fontFamily: F.bodyBlack, fontSize: 10, color: C.greenGlow, textDecorationLine: "underline" },
  powerChip: { fontFamily: F.bodyBlack, fontSize: 10, color: "#e7b6ff", backgroundColor: "#2a0b5c", borderRadius: 999, paddingHorizontal: 6, paddingVertical: 1 },
  perkChip: { fontFamily: F.bodyBlack, fontSize: 10, color: C.greenGlow, backgroundColor: "rgba(14,159,110,0.2)", borderRadius: 999, paddingHorizontal: 6, paddingVertical: 1 },
  best: { alignSelf: "flex-start", fontFamily: F.bodyBlack, fontSize: 10, color: C.ink, backgroundColor: C.yellow, borderRadius: 999, paddingHorizontal: 6, paddingVertical: 1 },
  unlock: { fontFamily: F.bodyBlack, fontSize: 10, color: C.yellow, textAlign: "center", backgroundColor: C.inkSoft, borderRadius: 12, padding: 6 },
  note: { borderRadius: 12, backgroundColor: "rgba(10,14,34,0.6)", padding: 10 },
});
