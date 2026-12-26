"use client";

/* eslint-disable @next/next/no-img-element */
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Confetti } from "./Confetti";
import { Modal } from "./Modal";
import { PracticeNote } from "./Powers";
import { api } from "@/lib/api";
import { contentUrl } from "@/lib/game-api";
import { useLobbyEvents } from "@/lib/realtime";
import { sfx } from "@/lib/sound";
import { useSession } from "@/lib/session";
import type { ShopItemView } from "@/lib/types";
import { kv } from "@/lib/kv";

/** Tell the guide something may have been unlocked (a purchase, the streak chest, a story reward) so it checks now. */
export const announceUnlock = () => {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("ar1:owned-changed"));
};

const SEEN = (playerId: string) => `ar1-owned-seen:${playerId}`;
/** The categories that get a walkthrough: they change how you play. */
const GUIDED = new Set(["Character", "HandSkin"]);

/** How each power is actually used at the table: by a tap, or by itself. */
const HOW: Record<string, { icon: string; when: string; how: string }> = {
  ThirdEye: { icon: "👁", when: "While you pick your fingers", how: "Tap the eye on an opponent to see the finger they locked, then pick yours." },
  Shapeshift: { icon: "🖐", when: "After the hands are shown", how: "Automatic: if one finger more or less makes your number hit, your hand changes by itself." },
  IronPalm: { icon: "🛡", when: "In the slap duel, when you're being slapped", how: "Automatic: the first slap that would land on you becomes a dodge." },
  DoubleSlap: { icon: "💥", when: "In the slap duel, when you're slapping", how: "Automatic: your slaps that land hit one and a half times harder." },
  CoinLeech: { icon: "🪙", when: "In the slap duel, when you're slapping", how: "Automatic: a slap that lands takes one and a half times the coins." },
  CarriedAway: { icon: "🌀", when: "In the slap duel, when you're slapping", how: "Automatic: your opponent looks away for one slap, so it can't be dodged." },
  SlowNeedle: { icon: "🐢", when: "In every slap duel", how: "Automatic: your gauge needle moves slower, so it's easier to stop it on green." },
  SteadyBreath: { icon: "🌬", when: "In every slap duel, always on", how: "Automatic: your gauge needle moves a little slower. It never runs out." },
};

function readSeen(playerId: string): Set<string> | null {
  try {
    const raw = kv.getItem(SEEN(playerId));
    return raw ? new Set(JSON.parse(raw) as string[]) : null;
  } catch {
    return null;
  }
}

function writeSeen(playerId: string, ids: Iterable<string>) {
  try {
    kv.setItem(SEEN(playerId), JSON.stringify([...new Set(ids)].slice(-400)));
  } catch {
    // Storage blocked (Lagos Life's frame can be strict): the guide may show again next time, nothing else breaks.
  }
}

type Step = { key: string; title: string; body: React.ReactNode };

/**
 * A walkthrough for anything new that changes how you play: a character or a hand skin, however it arrived (bought, gifted, the
 * streak chest, a story or tournament prize). It explains what it is, what each of its powers does and exactly how to use it, what a
 * hand's slap stats mean, and offers to equip it. Never over a live match; never for things owned before this guide existed.
 */
export function UnlockGuide() {
  const playerId = useSession((s) => (s.account?.isGuest ? null : (s.player?.id ?? null)));
  const pathname = usePathname();
  const [queue, setQueue] = useState<ShopItemView[]>([]);
  const [step, setStep] = useState(0);
  const [equipped, setEquipped] = useState(false);
  const [busy, setBusy] = useState(false);
  const [burst, setBurst] = useState<number | null>(null);
  const lastCheck = useRef(0);

  const check = useCallback(async () => {
    if (!playerId) return;
    lastCheck.current = Date.now();
    let items: ShopItemView[];
    try {
      items = await api.catalog();
    } catch {
      return;
    }
    const owned = items.filter((i) => i.owned);
    const seen = readSeen(playerId);
    if (!seen) {
      // First time this guide runs for this player: what they already own is not news.
      writeSeen(playerId, owned.map((i) => i.id));
      return;
    }
    const fresh = owned.filter((i) => !seen.has(i.id));
    if (fresh.length === 0) return;
    writeSeen(playerId, [...seen, ...fresh.map((i) => i.id)]);
    const guided = fresh.filter((i) => GUIDED.has(i.category) || (i.powers?.length ?? 0) > 0);
    if (guided.length) setQueue((q) => [...q, ...guided.filter((g) => !q.some((x) => x.id === g.id))]);
  }, [playerId]);

  useEffect(() => {
    if (!playerId) return;
    queueMicrotask(() => void check());
    const onChange = () => setTimeout(() => void check(), 800);
    window.addEventListener("ar1:owned-changed", onChange);
    return () => window.removeEventListener("ar1:owned-changed", onChange);
  }, [playerId, check]);

  // Back from a match (prizes, story rewards) or any page change: look again, at most every 20 seconds.
  useEffect(() => {
    if (!playerId || pathname.startsWith("/match") || Date.now() - lastCheck.current < 20_000) return;
    queueMicrotask(() => void check());
  }, [pathname, playerId, check]);

  // A gift or a prize arrives while the app is open (the server pushes a notice).
  useLobbyEvents((type) => {
    if (type === "Notice") setTimeout(() => void check(), 2500);
  });

  const item = queue[0];
  const blocked = pathname.startsWith("/match");
  const open = !!item && !blocked;
  useEffect(() => {
    if (!open) return;
    queueMicrotask(() => {
      setStep(0);
      setEquipped(item.equipped);
      setBurst(Date.now());
    });
    sfx("levelUp");
  }, [open, item?.id, item?.equipped]);

  if (!item) return null;

  const art = contentUrl(item.assetUrl);
  const isHand = item.category === "HandSkin";
  const steps: Step[] = [
    {
      key: "meet",
      title: `${item.name} unlocked!`,
      body: (
        <div className="text-center">
          <div className="mx-auto flex h-40 w-40 items-center justify-center">
            {art ? <img src={art} alt="" className="anim-float max-h-40 max-w-40 object-contain" /> : <span className="text-7xl">{isHand ? "✋" : "🎭"}</span>}
          </div>
          <p className="mt-1 text-[11px] font-black uppercase tracking-[0.18em] text-yellow">
            {item.tier ? `${item.tier} ` : ""}
            {isHand ? "hand" : "character"}
          </p>
          <p className="mt-1 text-sm font-bold text-cream/90">{item.description}</p>
          {item.kit?.title && <p className="mt-1 text-xs font-black text-green-glow">“{item.kit.title}”</p>}
        </div>
      ),
    },
  ];

  if (item.powers?.length) {
    steps.push({
      key: "powers",
      title: item.powers.length === 1 ? "Its power" : "Its powers",
      body: (
        <div className="space-y-2">
          {item.powers.map((p) => {
            const how = HOW[p.kind];
            return (
              <div key={p.kind} className="rounded-2xl bg-ink-deep/60 p-3">
                <div className="flex items-center gap-2">
                  <span className="text-2xl" aria-hidden>
                    {how?.icon ?? "✨"}
                  </span>
                  <span className="min-w-0 flex-1 font-black">{p.name}</span>
                  <span className="chip !py-0.5 text-[11px]">{p.usesPerMatch > 0 ? `${p.usesPerMatch}× a match` : "always on"}</span>
                </div>
                <p className="mt-1 text-sm text-cream/90">{p.description}</p>
                <PracticeNote kind={p.kind} />
                {how && (
                  <p className="mt-1.5 text-xs font-bold text-green-glow">
                    {how.when}: <span className="text-cream/90">{how.how}</span>
                  </p>
                )}
              </div>
            );
          })}
          <p className="text-center text-[11px] font-bold text-muted">Powers work in casual games (rooms, quick matches, the computer), never in ranked games or tournaments. Every use is announced to the table.</p>
        </div>
      ),
    });
  }

  if (isHand) {
    steps.push({
      key: "hand",
      title: "In the slap duel",
      body: (
        <div className="space-y-2 text-sm">
          <p className="text-center text-cream/90">At the end of a match the winner slaps the losers. Your hand decides how that goes:</p>
          <Stat label="Power" value={item.power ? item.power.toFixed(2) : "1.00"} text="How hard your slaps land." />
          <Stat label="Guard" value={item.guard ? item.guard.toFixed(2) : "1.00"} text="How well you take a slap." />
          {item.needleSpeed && <Stat label="Needle" value={item.needleSpeed} text="How fast your gauge sweeps. Slower is easier to stop on green." />}
        </div>
      ),
    });
  }

  if (item.kit?.perks?.length) {
    steps.push({
      key: "perks",
      title: "Perks",
      body: (
        <div className="space-y-2">
          {item.kit.perks.map((k) => (
            <div key={k.kind} className="rounded-2xl bg-ink-deep/60 p-3">
              <div className="font-black">{k.name}</div>
              <p className="text-sm text-cream/90">{k.description}</p>
            </div>
          ))}
        </div>
      ),
    });
  }

  steps.push({
    key: "use",
    title: equipped ? "It's on!" : "Use it now?",
    body: (
      <div className="text-center">
        <p className="text-sm font-bold text-cream/90">
          {equipped
            ? `${item.name} is ${isHand ? "your hand" : "who you play as"} now. Change it any time in the shop.`
            : `Equip ${item.name} to ${isHand ? "slap with it" : "play as them"} in your next match. You can switch back any time in the shop.`}
        </p>
        {!equipped && (
          <button
            className="btn3d yellow mt-4 w-full"
            disabled={busy}
            aria-busy={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await api.equip(item.id);
                const me = await api.me().catch(() => null);
                if (me) useSession.getState().setPlayer(me.player);
                setEquipped(true);
                sfx("coin");
              } catch {
                sfx("error");
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? "Equipping…" : `Equip ${item.name}`}
          </button>
        )}
      </div>
    ),
  });

  const last = step >= steps.length - 1;
  const current = steps[Math.min(step, steps.length - 1)];
  const close = () => setQueue((q) => q.slice(1));

  return (
    <Modal open={open} onClose={close} title={<h2 className="title-3d gold text-3xl leading-tight">{current.title}</h2>}>
      <Confetti fireKey={burst} count={90} />
      <div key={current.key} className="anim-pop min-h-[14rem]">
        {current.body}
      </div>
      <div className="mt-4 flex justify-center gap-1.5" aria-hidden>
        {steps.map((s, i) => (
          <span key={s.key} className={`h-1.5 rounded-full transition-all ${i === step ? "w-5 bg-yellow" : "w-1.5 bg-white/20"}`} />
        ))}
      </div>
      <div className="mt-3 flex gap-2">
        {step > 0 ? (
          <button className="btn3d dark flex-1" onClick={() => setStep((n) => n - 1)} data-sfx="close">
            Back
          </button>
        ) : (
          <button className="btn3d dark flex-1" onClick={close} data-sfx="close">
            Later
          </button>
        )}
        <button className="btn3d flex-[2]" onClick={() => (last ? close() : setStep((n) => n + 1))} data-sfx="open">
          {last ? (queue.length > 1 ? `Next unlock (${queue.length - 1})` : "Let's play") : "Next"}
        </button>
      </div>
    </Modal>
  );
}

function Stat({ label, value, text }: { label: string; value: string; text: string }) {
  return (
    <div className="flex items-center gap-3 rounded-2xl bg-ink-deep/60 px-3 py-2">
      <span className="w-16 text-[11px] font-black uppercase tracking-wider text-muted">{label}</span>
      <span className="heading w-16 text-xl text-yellow">{value}</span>
      <span className="min-w-0 flex-1 text-xs text-cream/90">{text}</span>
    </div>
  );
}
