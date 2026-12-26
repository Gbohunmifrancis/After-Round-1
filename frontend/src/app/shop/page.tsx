"use client";

/* eslint-disable @next/next/no-img-element */
import { announceUnlock } from "@/components/UnlockGuide";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { CharacterSheet, PowerMeter, perkChips, powerLevel } from "@/components/CharacterSheet";
import { Confetti } from "@/components/Confetti";
import { handleAccountRequired, promptSignUp } from "@/components/Guest";
import { NeedleSpeed } from "@/components/NeedleSpeed";
import { Hand } from "@/components/Hand";
import { Icon, type IconName } from "@/components/Icon";
import { Modal } from "@/components/Modal";
import { Shell } from "@/components/Shell";
import { useInApp } from "@/lib/app-bridge";
import { Tilt } from "@/components/Tilt";
import { api, refreshBalance, type PlaygamaProduct, type VatarProduct } from "@/lib/api";
import { characters, itemArt } from "@/lib/assets";
import { useCharacter } from "@/lib/catalog";
import { contentUrl } from "@/lib/game-api";
import { sfx } from "@/lib/sound";
import { useIsGuest, useSession } from "@/lib/session";
import type { ShopItemView } from "@/lib/types";
import { buyVatarPack, useInVatar } from "@/lib/vatar";
import { buyPlaygamaPack, playgamaPaymentsSupported, playgamaPrices, useInPlaygama } from "@/lib/playgama";
import { LoadError } from "@/components/LoadError";
import { fmtMoney } from "@/lib/format";

import { Coin } from "@/components/Coin";
const tabs: { key: ShopItemView["category"]; label: string; icon: IconName | "coin"; title: string; tagline: string }[] = [
  { key: "CoinPack", label: "Coins", icon: "coin", title: "Game Coins", tagline: "Top up through secure hosted checkout." },
  { key: "HandSkin", label: "Hands", icon: "sparkle", title: "Hand Skins", tagline: "Different hands. Same energy." },
  { key: "Character", label: "Characters", icon: "users", title: "Characters", tagline: "Play as someone with a story. Some can't be bought, only earned." },
  { key: "Outfit", label: "Wardrobe", icon: "user", title: "Outfits", tagline: "Show your style. Rep your roots." },
  { key: "RoomTheme", label: "Rooms", icon: "home", title: "Room Themes", tagline: "Set the table your way." },
];

export default function ShopPage() {
  return (
    <Suspense fallback={null}>
      <Shop />
    </Suspense>
  );
}

function Shop() {
  const params = useSearchParams();
  const kechi = useCharacter("char-kechi", { name: "Kechi", art: characters.kechi });
  const router = useRouter();
  const player = useSession((s) => s.player);
  const setPlayer = useSession((s) => s.setPlayer);
  const guest = useIsGuest();
  const [items, setItems] = useState<ShopItemView[]>([]);
  // In the Android app coin packs aren't sold (Play Store rules for digital goods): no Coins tab there.
  const app = useInApp();
  // Inside Playgama coin packs are sold through Playgama only (lib/playgama.ts); none where Playgama has payments off.
  const pg = useInPlaygama();
  const noCoins = app || (pg && !playgamaPaymentsSupported());
  const shownTabs = noCoins ? tabs.filter((t) => t.key !== "CoinPack") : tabs;
  // Inside Lagos Life coin packs are Lagos Life's own list, paid through its pay sheet (lib/vatar.ts).
  const vatar = useInVatar();
  const initialTab = (tabs.find((t) => t.key === params.get("tab"))?.key ?? "Outfit") as ShopItemView["category"];
  const [pickedTab, setTab] = useState<ShopItemView["category"]>(initialTab);
  const tab = noCoins && pickedTab === "CoinPack" ? "Outfit" : pickedTab;
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [burst, setBurst] = useState<number | null>(null);
  const [short, setShort] = useState<{ item: ShopItemView; need: number } | null>(null);
  const [sheet, setSheet] = useState<ShopItemView | null>(null);
  const coins = useSession((s) => s.balance?.gameCoinsAvailable ?? null);

  // Messages pop up at the bottom of the screen (an inline one at the top was off screen when you tapped an item further down).
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), 3200);
    return () => clearTimeout(t);
  }, [msg]);

  const [loadFailed, setLoadFailed] = useState(false);
  const load = () =>
    (pg
      ? noCoins
        ? api.catalog().then((list) => list.filter((i) => i.category !== "CoinPack"))
        : Promise.all([api.catalog(), api.playgamaProducts(), playgamaPrices()]).then(([catalog, packs, prices]) => playgamaPacks(catalog, packs, prices))
      : vatar
        ? Promise.all([api.catalog(), api.vatarProducts()]).then(([catalog, packs]) => lagosPacks(catalog, packs))
        : api.catalog())
      .then((list) => {
        setLoadFailed(false);
        setItems(list);
      })
      .catch(() => setLoadFailed(true));
  useEffect(() => {
    if (player) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [player, vatar, pg]);

  async function buy(item: ShopItemView) {
    const reason = item.category === "CoinPack" ? "buy coins" : `buy ${item.name}`;
    // Guests can't buy: a friendly sign-up prompt instead of an error (the server answers ACCOUNT_REQUIRED anyway).
    if (guest) return promptSignUp(reason);
    // Not enough coins: say so right away, with the ways to get more (instead of a server error you might not see).
    if (item.category !== "CoinPack" && coins !== null && coins < item.priceGameCoins) {
      sfx("error");
      setShort({ item, need: item.priceGameCoins - coins });
      return;
    }
    setBusy(item.id);
    setMsg(null);
    try {
      if (item.category === "CoinPack" && (vatar || pg)) {
        const got = pg ? await buyPlaygamaPack(item.id) : await buyVatarPack(item.id);
        if (got === null) return;
        sfx("purchase");
        setBurst((b) => (b ?? 0) + 1);
        setMsg({ ok: true, text: `${got.toLocaleString("en-NG")} Game Coins added. Enjoy!` });
        return;
      }
      if (item.category === "CoinPack") {
        const order = await api.createOrder(item.id);
        sfx("whoosh");
        if (order.checkoutUrl) window.location.assign(order.checkoutUrl);
        return;
      }
      await api.purchase(item.id);
      // A new character or hand gets its walkthrough (what it does, how to use it).
      announceUnlock();
      await refreshBalance();
      await load();
      sfx("purchase");
      setBurst((b) => (b ?? 0) + 1);
      setMsg({ ok: true, text: `${item.name} is yours! Equip it to show it off.` });
    } catch (e) {
      if (handleAccountRequired(e, reason)) return;
      sfx("error");
      const code = (e as { code?: string }).code;
      if (code === "INSUFFICIENT_CREDITS") {
        await refreshBalance().catch(() => undefined);
        setShort({ item, need: Math.max(1, item.priceGameCoins - (useSession.getState().balance?.gameCoinsAvailable ?? 0)) });
        return;
      }
      // EMAIL_NOT_VERIFIED opens the verify-email sheet by itself (lib/http.ts); still say why nothing was bought.
      setMsg({ ok: false, text: code === "EMAIL_NOT_VERIFIED" ? "Verify your email first: enter the 6-digit code we sent you." : e instanceof Error ? e.message : "Purchase failed." });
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
      sfx("levelUp");
      setMsg({ ok: true, text: `${item.name} equipped.` });
    } catch (e) {
      sfx("error");
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Could not equip." });
    } finally {
      setBusy(null);
    }
  }

  const current = tabs.find((t) => t.key === tab)!;
  const list = items.filter((i) => i.category === tab);
  // Coins per naira for each pack: the best one gets a badge.
  const rate = (i: ShopItemView) => (i.priceMoney ? i.grantsGameCoins / Number(i.priceMoney) : 0);
  const bestPack = items.filter((i) => i.category === "CoinPack").sort((a, b) => rate(b) - rate(a))[0]?.id;

  const actionFor = (item: ShopItemView) =>
    item.equipped ? (
      <span className="btn3d sm dark w-full !cursor-default opacity-80">Equipped</span>
    ) : item.owned ? (
      <button className="btn3d sm blue w-full" data-sfx="none" disabled={busy === item.id} aria-label={`Equip ${item.name}`} onClick={() => equip(item)}>
        Equip
      </button>
    ) : item.unlock ? (
      <p className="rounded-xl bg-ink-soft px-2 py-1.5 text-center text-[10px] font-black leading-tight text-yellow">{item.unlockHint ?? "Earn it in the game"}</p>
    ) : (
      <button
        className={`btn3d sm w-full ${coins !== null && !guest && coins < item.priceGameCoins ? "dark" : ""}`}
        data-sfx="none"
        disabled={busy === item.id}
        aria-label={`Buy ${item.name} for ${item.priceGameCoins.toLocaleString("en-NG")} coins`}
        onClick={() => buy(item)}
      >
        <Coin size="sm" /> {busy === item.id ? "Buying…" : item.priceGameCoins.toLocaleString("en-NG")}
      </button>
    );

  return (
    <Shell hud>
      <h1 className="sr-only">Shop</h1>
      <Confetti fireKey={burst} count={90} />
      {/* The art is skipped inside Lagos Life's short frame (the items come first there) and kept small on short screens. */}
      <section className={`relative -mx-4 overflow-hidden ${vatar ? "hidden" : "h-[min(11rem,22dvh)]"}`}>
        {/* Feathered all round, so the art never shows as a box behind the words. */}
        <img
          src={kechi.art}
          alt=""
          className="absolute left-1/2 top-0 h-[120%] -translate-x-1/2 object-contain"
          style={{ maskImage: "radial-gradient(ellipse 46% 78% at 50% 38%, #000 62%, transparent 100%)", WebkitMaskImage: "radial-gradient(ellipse 46% 78% at 50% 38%, #000 62%, transparent 100%)" }}
        />
        <p className="marker absolute left-4 top-4 -rotate-6 text-xl leading-[0.95] text-green-glow/80">
          Good
          <br />
          people
          <br />
          great
          <br />
          games
        </p>
        <p className="marker absolute right-4 top-11 rotate-6 text-right text-base leading-[0.95] text-cream/70">
          Same culture
          <br />
          more wins
        </p>
      </section>

      {/* Your coins, up front, with the way to top up. */}
      <div className="mb-3 flex items-center gap-2.5 rounded-2xl bg-gradient-to-r from-yellow/20 to-yellow/5 py-2.5 pl-3.5 pr-2.5 shadow-[inset_0_0_0_1.5px_rgba(246,199,68,.45)]">
        <Coin size="xl" className="shrink-0" />
        <div className="min-w-0">
          <div className="font-[family-name:var(--font-heading)] text-2xl leading-none text-yellow">{(coins ?? 0).toLocaleString("en-NG")}</div>
          <div className="text-[11px] font-bold text-cream/80">Game Coins</div>
        </div>
        {!app && (
          <button
            className="btn3d yellow sm ml-auto"
            data-sfx="open"
            onClick={() => {
              setTab("CoinPack");
              setMsg(null);
            }}
          >
            + Buy coins
          </button>
        )}
      </div>

      <div className="flex gap-1" role="tablist">
        {shownTabs.map((t) => {
          const on = tab === t.key;
          const gold = t.key === "CoinPack" && !on;
          return (
            <button
              key={t.key}
              role="tab"
              aria-selected={on}
              onClick={() => {
                setTab(t.key);
                setMsg(null);
              }}
              className={`flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-t-2xl px-1 pb-2 pt-2.5 text-[11px] font-black transition ${on ? "bg-gradient-to-b from-green to-green-deep text-soft shadow-[inset_0_-3px_0_var(--color-yellow)]" : gold ? "bg-gradient-to-b from-[#ffe27a] to-yellow-deep text-ink" : "bg-ink-soft text-muted"}`}
            >
              {t.icon === "coin" ? <Coin size="md" /> : <Icon name={t.icon} size={22} />}
              <span className="w-full truncate text-center">{t.label}</span>
            </button>
          );
        })}
      </div>
      <section className="panel flat -mx-1 rounded-t-none p-4">
        <h2 className="title-3d text-2xl">{current.title}</h2>
        {!((vatar || pg) && tab === "CoinPack") && <p className="text-xs font-bold text-muted">{current.tagline}</p>}
        {guest && (
          <p className="mt-2 flex items-center gap-2 rounded-xl bg-yellow/15 px-3 py-2 text-xs font-bold text-yellow">
            <Icon name="lock" size={14} className="shrink-0" /> Guests can look around and equip what they own. Sign up to buy; your coins come with you.
          </p>
        )}

        {loadFailed && items.length === 0 && <LoadError what="the shop" onRetry={load} className="mt-3" />}

        {/* Coin packs: single-column horizontal cards for clear price/value visibility on all screen sizes */}
        {tab === "CoinPack" ? (
          <ul className="stagger mt-3 grid grid-cols-1 gap-3">
            {list.map((item) => (
              <li key={`${tab}-${item.id}`}>
                <div
                  className={`relative flex flex-row items-center gap-3 overflow-hidden rounded-2xl bg-ink-deep/70 p-3 ${
                    item.id === bestPack
                      ? "shadow-[0_0_0_2px_var(--color-yellow),0_6px_0_rgba(0,0,0,.35)]"
                      : "shadow-[0_0_0_1.5px_rgba(255,255,255,.12),0_6px_0_rgba(0,0,0,.35)]"
                  }`}
                >
                  {/* Coin stack graphic */}
                  <div className="flex shrink-0 flex-col items-center">
                    <div className="flex -space-x-7">
                      {Array.from({ length: Math.min(4, Math.ceil(item.grantsGameCoins / 800)) }).map((_, i) => (
                        <Coin key={i} size="hero" style={{ animationDelay: `${i * 0.2}s` }} />
                      ))}
                    </div>
                    <span className="title-3d gold mt-1 text-xl">{item.grantsGameCoins.toLocaleString("en-NG")}</span>
                  </div>
                  {/* Info */}
                  <div className="min-w-0 flex-1">
                    {/* The whole name and what it gives: nobody buys "3,50…". */}
                    <div className="heading text-[1.05rem] leading-tight">{item.name}</div>
                    <div className="line-clamp-2 text-[11px] text-muted">{item.description}</div>
                    {item.priceMoney && item.moneyCurrency !== PLAYGAMA_PRICE && (
                      <div className="mt-1 flex flex-wrap items-center gap-1">
                        <span className="rounded-full bg-white/10 px-1.5 py-0.5 text-[10px] font-black text-cream/80">
                          {rate(item).toFixed(1)} coins per ₦
                        </span>
                        {item.id === bestPack && (
                          <span className="rounded-full bg-yellow px-1.5 py-0.5 text-[10px] font-black text-ink">BEST VALUE</span>
                        )}
                      </div>
                    )}
                  </div>
                  {/* Buy button */}
                  <button className="btn3d sm yellow shrink-0" data-sfx="none" disabled={busy === item.id} onClick={() => buy(item)}>
                    {busy === item.id
                      ? "Opening…"
                      : item.moneyCurrency === PLAYGAMA_PRICE
                        ? item.priceMoney || "Buy"
                        : fmtMoney(item.priceMoney, item.moneyCurrency)}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          /* All other tabs: 2-column vertical cards */
          <ul className="stagger mt-3 grid grid-cols-2 gap-3">
            {list.map((item) => (
              <li key={`${tab}-${item.id}`}>
                <Tilt>
                  <div className={`relative flex flex-col overflow-hidden rounded-2xl bg-ink-deep/70 shadow-[0_6px_0_rgba(0,0,0,.35)] ${item.equipped ? "shadow-[0_0_0_3px_var(--color-green-glow),0_0_20px_rgba(46,211,143,.45)]" : "shadow-[0_0_0_1.5px_rgba(255,255,255,.12)]"}`}>
                    <div className="relative flex h-32 items-center justify-center overflow-hidden">
                      {item.id === "hand-classic" ? (
                        <Hand fingers={5} size={110} />
                      ) : itemArt[item.id] ?? contentUrl(item.assets?.portrait ?? item.assetUrl) ? (
                        <img
                          src={(itemArt[item.id] ?? contentUrl(item.assets?.portrait ?? item.assetUrl))!}
                          alt=""
                          className={`h-full w-full ${(item.assetUrl ?? "").includes("/generated/") && item.category !== "RoomTheme" ? "object-contain p-1" : "object-cover"}`}
                          style={{ objectPosition: "50% 25%" }}
                        />
                      ) : (
                        <span className="text-5xl">🎁</span>
                      )}
                      {item.equipped && (
                        <span className="absolute left-2 top-2 flex items-center gap-1 rounded-full bg-green px-2 py-0.5 text-[10px] font-black text-ink">
                          <Icon name="check" size={10} /> Equipped
                        </span>
                      )}
                      {!item.owned && item.unlock && (
                        <span className="absolute inset-0 flex items-end justify-center bg-gradient-to-t from-ink-deep/90 via-ink-deep/30 to-transparent pb-2" aria-label="Locked">
                          <span className="rounded-full bg-ink-deep/90 px-2 py-0.5 text-[10px] font-black text-yellow">🔒 Earn it</span>
                        </span>
                      )}
                      {!item.owned && !item.unlock && <span className="absolute right-2 top-2 rounded-full bg-ink-deep/80 px-1.5 py-0.5 text-[10px] font-black text-yellow">NEW</span>}
                    </div>
                    <div className="p-2.5">
                      <div className="heading truncate text-[1.05rem] leading-tight">{item.name}</div>
                      <div className="mb-2 line-clamp-2 min-h-8 text-[11px] text-muted">{item.description}</div>
                      {item.category === "HandSkin" && (
                        <div className="mb-2 flex flex-wrap items-center gap-1">
                          <NeedleSpeed speed={item.needleSpeed} ms={item.needleMs} />
                          {item.power != null && (
                            <span className="rounded-full bg-white/10 px-1.5 py-0.5 text-[10px] font-black text-cream/80">
                              P {Number(item.power).toFixed(2)} · G {Number(item.guard ?? 1).toFixed(2)}
                            </span>
                          )}
                        </div>
                      )}
                      {item.category === "Character" && (
                        <button className="mb-2 block w-full text-left" onClick={() => setSheet(item)} aria-label={`What ${item.name} can do`}>
                          <div className="flex items-center justify-between gap-1">
                            <PowerMeter level={powerLevel(item)} small />
                            <span className="text-[10px] font-black text-green-glow underline">Powers ›</span>
                          </div>
                          <div className="mt-1 flex flex-wrap gap-1">
                            {(item.powers ?? []).map((pw) => (
                              <span key={pw.kind} title={pw.description} className="rounded-full bg-[#2a0b5c] px-1.5 py-0.5 text-[10px] font-black text-[#e7b6ff]">
                                {pw.name}
                              </span>
                            ))}
                            {perkChips(item.kit).map((c) => (
                              <span key={c} className="rounded-full bg-green/20 px-1.5 py-0.5 text-[10px] font-black text-green-glow">
                                {c}
                              </span>
                            ))}
                          </div>
                        </button>
                      )}
                      {actionFor(item)}
                    </div>
                  </div>
                </Tilt>
              </li>
            ))}
          </ul>
        )}

        {tab === "Character" && (
          <p className="mt-4 rounded-xl bg-ink-deep/60 px-3 py-2 text-[11px] font-bold text-cream/80">
            Every character brings a slap-duel power (casual rooms only, announced to the table) and perks that work everywhere: more coins per win, a fatter daily chest, a streak shield or extra Story whispers. Tap a character to see exactly what they do.
          </p>
        )}
        <p className="mt-4 text-[11px] text-muted">Game Coins buy cosmetics and optional reservations only. They never buy leaderboard rank or extra fingers. Pricier hands hit harder, guard better and slow the slap-duel needle, which makes the green easier to time. Prices and stats are shown up front; no paid randomness.</p>
      </section>
      <CharacterSheet item={sheet} open={!!sheet} onClose={() => setSheet(null)} action={sheet ? actionFor(items.find((i) => i.id === sheet.id) ?? sheet) : null} />
      <Modal open={!!short} onClose={() => setShort(null)} title={<h2 className="title-3d text-3xl">Not enough coins</h2>}>
        {short && (
          <div className="text-center">
            <div className="flex justify-center -space-x-3" aria-hidden>
              <Coin size="hero" />
              <Coin size="hero" />
            </div>
            <p className="heading mt-2 text-lg">
              {short.item.name} costs {short.item.priceGameCoins.toLocaleString("en-NG")} coins
            </p>
            <p className="text-sm font-bold text-cream/80">
              You have {(coins ?? 0).toLocaleString("en-NG")}. You need <span className="text-yellow">{short.need.toLocaleString("en-NG")} more</span>.
            </p>
            <div className="mt-4 grid gap-2">
              <button
                className={`btn3d yellow w-full ${app ? "hidden" : ""}`}
                onClick={() => {
                  setShort(null);
                  setTab("CoinPack");
                  window.scrollTo({ top: 0 });
                }}
              >
                <Coin size="sm" /> Buy coins
              </button>
              <button
                className="btn3d dark w-full"
                onClick={() => {
                  setShort(null);
                  router.push("/play");
                }}
              >
                Earn coins by playing
              </button>
            </div>
            <p className="mt-2 text-[11px] text-muted">Every match pays coins: +5 to play, +10 a round, +50 for a win, plus the daily chest and the hidden cowries.</p>
          </div>
        )}
      </Modal>
      {msg && (
        <div role="status" className={`anim-pop fixed inset-x-0 bottom-28 z-50 mx-auto w-fit max-w-[90%] rounded-xl px-4 py-2 text-center text-sm font-black shadow-lg ${msg.ok ? "bg-green text-ink" : "bg-coral text-ink"}`}>
          {msg.text}
        </div>
      )}
    </Shell>
  );
}

/** The shop's items with the coin packs swapped for Lagos Life's (same look; descriptions borrowed from the web pack with the same coins). */
function lagosPacks(catalog: ShopItemView[], packs: VatarProduct[]): ShopItemView[] {
  const web = catalog.filter((i) => i.category === "CoinPack");
  return [
    ...catalog.filter((i) => i.category !== "CoinPack"),
    ...packs.map((p) => ({
      id: p.productId,
      category: "CoinPack" as const,
      name: p.name,
      description: web.find((w) => w.grantsGameCoins === p.coins)?.description ?? "",
      priceGameCoins: 0,
      priceMoney: String(p.priceNaira),
      moneyCurrency: "NGN",
      grantsGameCoins: p.coins,
      theme: "shop",
      owned: false,
      equipped: false,
    })),
  ];
}

/** Marks a pack whose price is Playgama's own label (already in the player's currency). */
const PLAYGAMA_PRICE = "PLAYGAMA";

/** Inside Playgama: the server's packs (what each gives) priced from Playgama's catalog; packs Playgama doesn't list aren't shown. */
function playgamaPacks(catalog: ShopItemView[], packs: PlaygamaProduct[], prices: Record<string, string>): ShopItemView[] {
  const web = catalog.filter((i) => i.category === "CoinPack");
  return [
    ...catalog.filter((i) => i.category !== "CoinPack"),
    ...packs
      .filter((p) => p.productId in prices)
      .map((p) => ({
        id: p.productId,
        category: "CoinPack" as const,
        name: p.name,
        description: web.find((w) => w.grantsGameCoins === p.coins)?.description ?? "",
        priceGameCoins: 0,
        priceMoney: prices[p.productId],
        moneyCurrency: PLAYGAMA_PRICE,
        grantsGameCoins: p.coins,
        theme: "shop",
        owned: false,
        equipped: false,
      })),
  ];
}
