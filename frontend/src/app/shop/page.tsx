"use client";

import { useEffect, useState } from "react";
import { Avatar } from "@/components/Avatar";
import { Hand } from "@/components/Hand";
import { CoinPill, Shell, TopBar } from "@/components/Shell";
import { api, refreshBalance } from "@/lib/api";
import { useSession } from "@/lib/session";
import type { ShopItemView } from "@/lib/types";

const tabs: { key: ShopItemView["category"]; label: string; icon: string; tagline: string }[] = [
  { key: "Outfit", label: "Wardrobe", icon: "👗", tagline: "Show your style. Rep your roots." },
  { key: "HandSkin", label: "Hand Skins", icon: "✋", tagline: "Different hands. Same energy." },
  { key: "RoomTheme", label: "Room Themes", icon: "🛋️", tagline: "Set the table your way." },
  { key: "ChantPack", label: "Chant Packs", icon: "🥁", tagline: "Original beats, no borrowed music." },
  { key: "CoinPack", label: "Coins", icon: "🪙", tagline: "Top up through secure hosted checkout." },
];

export default function ShopPage() {
  const player = useSession((s) => s.player);
  const setPlayer = useSession((s) => s.setPlayer);
  const [items, setItems] = useState<ShopItemView[]>([]);
  const [tab, setTab] = useState<ShopItemView["category"]>("HandSkin");
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const load = () => api.catalog().then(setItems).catch(() => undefined);
  useEffect(() => {
    if (player) load();
  }, [player]);

  async function buy(item: ShopItemView) {
    setBusy(item.id);
    setMsg(null);
    try {
      if (item.category === "CoinPack") {
        const order = await api.createOrder(item.id);
        if (order.checkoutUrl) window.location.assign(order.checkoutUrl);
        return;
      }
      await api.purchase(item.id);
      await refreshBalance();
      await load();
      setMsg(`${item.name} is yours. Equip it!`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Purchase failed.");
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
      await load();
      setMsg(`${item.name} equipped.`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Could not equip.");
    } finally {
      setBusy(null);
    }
  }

  const current = tabs.find((t) => t.key === tab)!;
  const list = items.filter((i) => i.category === tab);

  return (
    <Shell>
      <TopBar
        title="Shop"
        right={
          <>
            <span className="chip !text-soft" title="Round Points are earned, never sold">
              ⭐ {useSession.getState().balance?.roundPoints ?? 0} RP
            </span>
            <CoinPill />
          </>
        }
      />
      <section className="card flex items-center gap-3 p-4">
        <Avatar id={player?.avatarId ?? "avatar-1"} name={player?.displayName ?? ""} size={56} ring="#d9a441" />
        <div className="flex-1">
          <div className="font-extrabold">{player?.displayName}</div>
          <div className="text-xs text-muted">Level {player?.level} · {player?.wins} wins</div>
        </div>
        <Hand fingers={5} skin={player?.equippedHandSkin} size={44} />
      </section>

      <div className="scrollbar-none -mx-4 mt-3 flex gap-2 overflow-x-auto px-4" role="tablist">
        {tabs.map((t) => (
          <button key={t.key} role="tab" aria-selected={tab === t.key} className={`chip shrink-0 ${tab === t.key ? "!bg-green !text-ink" : ""}`} onClick={() => setTab(t.key)}>
            {t.icon} {t.label}
          </button>
        ))}
      </div>
      <h2 className="display mt-3 text-2xl">{current.label}</h2>
      <p className="text-xs text-muted">{current.tagline}</p>
      {msg && <p className="mt-2 rounded-xl bg-ink-soft px-3 py-2 text-sm">{msg}</p>}

      <ul className="mt-3 grid grid-cols-2 gap-3">
        {list.map((item) => (
          <li key={item.id} className={`card flex flex-col p-3 ${item.equipped ? "!border-green-glow shadow-glow-green" : ""}`}>
            <div className="flex h-24 items-center justify-center">
              {item.category === "HandSkin" ? <Hand fingers={5} skin={item.id} size={64} /> : <span className="text-5xl" aria-hidden>{item.category === "Outfit" ? "👘" : item.category === "RoomTheme" ? "🪵" : item.category === "ChantPack" ? "🥁" : "🪙"}</span>}
            </div>
            <div className="font-extrabold">{item.name}</div>
            <div className="mb-2 min-h-8 text-[11px] text-muted">{item.description}</div>
            {item.equipped ? (
              <span className="chip self-start !bg-green/30 !text-green-glow">✓ Equipped</span>
            ) : item.owned ? (
              <button className="btn btn-ghost !min-h-9 text-sm" disabled={busy === item.id} onClick={() => equip(item)}>
                Equip
              </button>
            ) : item.category === "CoinPack" ? (
              <button className="btn btn-yellow !min-h-9 text-sm" disabled={busy === item.id} onClick={() => buy(item)}>
                {item.moneyCurrency === "NGN" ? "₦" : item.moneyCurrency} {item.priceMoney}
              </button>
            ) : (
              <button className="btn btn-primary !min-h-9 text-sm" disabled={busy === item.id} onClick={() => buy(item)}>
                🪙 {item.priceGameCoins.toLocaleString()}
              </button>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-4 text-[11px] text-muted">Game Coins buy cosmetics and optional reservations only. They never buy leaderboard rank, extra fingers, or wins. Prices shown directly; no paid randomness.</p>
    </Shell>
  );
}
