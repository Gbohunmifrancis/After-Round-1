import { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { sfx } from "@/lib/sound";
import type { ActionOutcome, AuctionView, PrivateSelectionView } from "@/shared/types";
import { Btn, Coin, ErrorLine, Title, WoodTile } from "@/ui/kit";
import { Icon } from "@/ui/Icon";
import { Sheet } from "@/ui/overlays";
import { C, F } from "@/ui/theme";
import { Hand } from "./Parts";

function TargetHands({ n, size }: { n: number; size: number }) {
  if (n <= 5) return <Hand fingers={n} size={size} />;
  return (
    <View style={{ flexDirection: "row" }}>
      <Hand fingers={5} size={size} />
      <View style={{ marginLeft: -size * 0.3 }}>
        <Hand fingers={n - 5} size={size} />
      </View>
    </View>
  );
}

/** The web's AuctionSheet: reserve a number for this round; losing bids are refunded. */
export function AuctionSheet({ onClose, auctions, mine, me, available, initialTarget, onBid, serverOffset }: { onClose: () => void; auctions: AuctionView[]; mine: PrivateSelectionView | null; me: string; available: number; initialTarget?: number | null; onBid: (auctionId: string, amount: number) => Promise<ActionOutcome>; serverOffset: number }) {
  const openAuctions = useMemo(() => auctions.filter((a) => a.status === "Open"), [auctions]);
  const [userTarget, setUserTarget] = useState<number | null>(null);
  const target = userTarget ?? initialTarget ?? openAuctions[0]?.target ?? null;
  const current = openAuctions.find((a) => a.target === target) ?? openAuctions[0] ?? null;
  const [userAmount, setUserAmount] = useState<number | null>(null);
  const amount = Math.max(userAmount ?? 0, current?.minNextBid ?? 0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [now, setNow] = useState(() => Date.now() + serverOffset);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now() + serverOffset), 500);
    return () => clearInterval(id);
  }, [serverOffset]);
  const secondsLeft = current ? Math.max(0, Math.ceil((Date.parse(current.closesAt) - now) / 1000)) : 0;
  const myBid = mine?.myBids.find((b) => b.auctionId === current?.auctionId);
  const step = current?.minNextBid && current.currentBid ? current.minNextBid - current.currentBid : 10;
  const projected = available - Math.max(0, amount - (myBid?.amount ?? 0));

  async function place() {
    if (!current) return;
    setBusy(true);
    setMessage(null);
    const r = await onBid(current.auctionId, amount);
    setBusy(false);
    if (r.ok) {
      sfx("purchase");
      const leading = r.mine?.myBids.find((b) => b.auctionId === current.auctionId)?.leading;
      setMessage({ ok: true, text: `Bid placed. You are ${leading ? "leading" : "in"} on ${current.target}.` });
    } else {
      sfx("error");
      setMessage({ ok: false, text: r.message ?? "Bid rejected." });
    }
  }

  return (
    <Sheet open onClose={onClose} title={<Title size={24} tone="gold">Reserve a Target</Title>}>
      <Text style={s.small}>Win the auction to hold a number for this round. Losing bids are refunded.</Text>
      <View style={s.bar}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Icon name="clock" size={24} />
          <View>
            <Text style={s.eyebrow}>AUCTION ENDS IN</Text>
            <Title size={22} tone="gold">
              00:{String(secondsLeft).padStart(2, "0")}
            </Title>
          </View>
        </View>
        <View style={{ alignItems: "flex-end" }}>
          <Text style={s.eyebrow}>SPENDABLE COINS</Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <Coin size={18} />
            <Text style={s.big}>{available}</Text>
          </View>
          {mine?.heldCredits ? <Text style={s.small}>+{mine.heldCredits} held in bids</Text> : null}
        </View>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 4 }}>
        {openAuctions.map((a) => {
          const selected = a.target === current?.target;
          return (
            <Pressable
              key={a.auctionId}
              onPress={() => {
                setUserTarget(a.target);
                setUserAmount(null);
                setMessage(null);
              }}
              style={[s.card, selected ? s.cardOn : null]}
            >
              <Text style={[s.cardNum, { color: selected ? C.yellow : a.reasonCode === "RARE_TOTAL" ? C.coralDeep : C.greenDeep }]}>{a.target}</Text>
              <TargetHands n={a.target} size={40} />
              <Text style={[s.demand, { backgroundColor: a.reasonCode === "RARE_TOTAL" ? C.coral : a.reasonCode === "HIGH_DEMAND" || a.reasonCode === "POPULAR" ? C.yellow : C.greenDeep }]}>{a.demandLabel}</Text>
              <Text style={[s.cardLine, selected && { color: "rgba(244,235,208,0.8)" }]}>Bid 🪙 {a.currentBid || "—"}</Text>
              <Text style={[s.cardLine, selected && { color: "rgba(244,235,208,0.8)" }]}>Next 🪙 {a.minNextBid}</Text>
              {a.leadingPlayerId === me && <Text style={s.lead}>YOU LEAD</Text>}
            </Pressable>
          );
        })}
        {openAuctions.length === 0 && <Text style={s.small}>No numbers are open for reservation right now.</Text>}
      </ScrollView>
      {current && (
        <WoodTile style={{ padding: 12, gap: 8 }}>
          <Title size={22}>Bid on Target {current.target}</Title>
          <Text style={s.small}>{current.explanation}</Text>
          <View style={s.box}>
            <View style={s.row}>
              <Text style={s.label}>Current bid</Text>
              <Text style={s.value}>🪙 {current.currentBid || "—"}</Text>
            </View>
            <View style={s.row}>
              <Text style={s.label}>Minimum next bid</Text>
              <Text style={s.value}>🪙 {current.minNextBid}</Text>
            </View>
            <View style={[s.row, { borderTopWidth: 1, borderTopColor: "rgba(255,255,255,0.1)", paddingTop: 8 }]}>
              <Text style={s.label}>Your bid</Text>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Btn label="−" size="sm" onPress={() => setUserAmount(Math.max(current.minNextBid, amount - step))} accessibilityLabel="Decrease bid" />
                <Text style={[s.big, { width: 56, textAlign: "center" }]}>{amount}</Text>
                <Btn label="+" size="sm" onPress={() => setUserAmount(amount + step)} accessibilityLabel="Increase bid" />
              </View>
            </View>
          </View>
          <Text style={[s.small, projected < 0 && { color: C.coral }]}>Projected balance after bid: 🪙 {projected}</Text>
          {message && (message.ok ? <Text style={[s.small, { color: C.greenGlow }]}>{message.text}</Text> : <ErrorLine message={message.text} />)}
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Btn label={`Place Bid · ${amount}`} icon={<Coin size={16} />} style={{ flex: 1 }} busy={busy} disabled={projected < 0 || secondsLeft === 0} onPress={() => void place()} />
            <Btn label="Skip" tone="dark" onPress={onClose} />
          </View>
          <Text style={[s.small, { textAlign: "center" }]}>↻ Lost bids refunded.</Text>
        </WoodTile>
      )}
      <View style={s.ranked}>
        <Icon name="shield" size={20} color={C.yellow} />
        <Text style={[s.small, { flex: 1 }]}>
          <Text style={{ color: C.yellow, fontFamily: F.bodyBlack }}>Auction disabled in ranked matches.</Text> Ensures a fair, skill-based experience for all players.
        </Text>
      </View>
    </Sheet>
  );
}

const s = StyleSheet.create({
  small: { fontFamily: F.body, fontSize: 12, color: "rgba(244,235,208,0.8)" },
  eyebrow: { fontFamily: F.bodyBlack, fontSize: 9, letterSpacing: 1.5, color: C.muted },
  big: { fontFamily: F.heading, fontSize: 22, color: C.yellow },
  bar: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", borderRadius: 16, backgroundColor: "rgba(10,14,34,0.6)", padding: 10 },
  card: { width: 100, alignItems: "center", borderRadius: 14, padding: 6, backgroundColor: "#efe1bd", borderWidth: 2, borderColor: "#8a5529" },
  cardOn: { backgroundColor: "#1b1408", borderColor: C.yellow, borderWidth: 3 },
  cardNum: { fontFamily: F.heading, fontSize: 32 },
  demand: { fontFamily: F.bodyBlack, fontSize: 9, color: C.ink, borderRadius: 4, paddingHorizontal: 4, marginTop: 2, overflow: "hidden" },
  cardLine: { fontFamily: F.bodyBlack, fontSize: 10, color: C.woodDark, marginTop: 2 },
  lead: { position: "absolute", right: -4, top: -6, fontFamily: F.bodyBlack, fontSize: 9, color: C.ink, backgroundColor: C.green, borderRadius: 999, paddingHorizontal: 5, overflow: "hidden" },
  box: { borderRadius: 12, backgroundColor: "rgba(10,14,34,0.8)", padding: 10, gap: 6 },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  label: { fontFamily: F.body, fontSize: 13, color: C.cream },
  value: { fontFamily: F.bodyBlack, fontSize: 13, color: C.cream },
  ranked: { flexDirection: "row", alignItems: "center", gap: 8, borderRadius: 12, backgroundColor: "rgba(61,139,138,0.25)", padding: 10 },
});
