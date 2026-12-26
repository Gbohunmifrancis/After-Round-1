"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Hand } from "./Hand";
import { Icon } from "./Icon";
import { useDialogFocus } from "@/lib/focus";
import { sfx } from "@/lib/sound";
import type { ActionOutcome, AuctionView, PrivateSelectionView } from "@/lib/types";

import { CloseButton } from "./CloseButton";
import { Coin } from "@/components/Coin";
interface Props {
  onClose: () => void;
  auctions: AuctionView[];
  mine: PrivateSelectionView | null;
  me: string;
  available: number;
  initialTarget?: number | null;
  onBid: (auctionId: string, amount: number) => Promise<ActionOutcome>;
  serverOffset: number;
  /** The match is paused: its clock stands still. */
  still: boolean;
}

/** Two hands for numbers above five (7 = 5 + 2), like the concept cards. */
function TargetHands({ n, size }: { n: number; size: number }) {
  if (n <= 5) return <Hand fingers={n} size={size} />;
  return (
    <span className="flex -space-x-3">
      <Hand fingers={5} size={size} />
      <Hand fingers={n - 5} size={size} />
    </span>
  );
}

/** Optional number auction: parchment cards, demand labels, refund policy and a spend-safe bid stepper. */
export function AuctionSheet({ onClose, auctions, mine, me, available, initialTarget, onBid, serverOffset, still }: Props) {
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
    if (still) return;
    const id = setInterval(() => setNow(Date.now() + serverOffset), 500);
    return () => clearInterval(id);
  }, [serverOffset, still]);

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

  const sheet = useRef<HTMLDivElement>(null);
  useDialogFocus(true, sheet);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const label = (a: AuctionView) =>
    a.reasonCode === "RARE_TOTAL" ? { bg: "bg-coral", text: "text-ink" } : a.reasonCode === "HIGH_DEMAND" || a.reasonCode === "POPULAR" ? { bg: "bg-yellow", text: "text-ink" } : { bg: "bg-green-deep", text: "text-soft" };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Reserve a target">
      <div ref={sheet} tabIndex={-1} className="anim-bounce-in max-h-[92dvh] w-full max-w-md overflow-y-auto overscroll-contain rounded-t-[1.6rem] bg-[#0f1638] p-4 shadow-[0_-10px_40px_rgba(0,0,0,.6)] outline-none">
        <div className="mb-3 flex items-start justify-between gap-2">
          <div className="plank">
            <h2 className="title-3d gold text-2xl leading-none">Reserve a Target</h2>
          </div>
          <CloseButton onClick={onClose} />
        </div>
        <p className="mb-3 text-xs font-bold text-cream/80">Win the auction to hold a number for this round. Losing bids are refunded.</p>
        <div className="panel flat mb-3 flex items-center justify-between px-4 py-2">
          <div className="flex items-center gap-2">
            <Icon name="clock" size={26} className="text-cream" />
            <div>
              <div className="text-[10px] font-black uppercase tracking-widest text-muted">Auction ends in</div>
              <div className={`title-3d digits gold text-2xl leading-none ${secondsLeft <= 5 ? "anim-pulse" : ""}`}>00:{String(secondsLeft).padStart(2, "0")}</div>
            </div>
          </div>
          <div className="text-right">
            <div className="text-[10px] font-black uppercase tracking-widest text-muted">Spendable coins</div>
            <div className="heading flex items-center justify-end gap-1 text-2xl text-yellow">
              <Coin size="md" /> {available}
            </div>
            {mine?.heldCredits ? <div className="text-[10px] text-muted">+{mine.heldCredits} held in bids</div> : null}
          </div>
        </div>

        <ul className="scrollbar-none -mx-1 mb-3 flex gap-2 overflow-x-auto px-1 pb-2 pt-1" aria-label="Targets in auction">
          {openAuctions.map((a) => {
            const selected = a.target === current?.target;
            const lc = label(a);
            return (
              <li key={a.auctionId}>
                <button
                  type="button"
                  data-sfx="select"
                  onClick={() => {
                    setUserTarget(a.target);
                    setUserAmount(null);
                    setMessage(null);
                  }}
                  className={`relative flex w-[6.2rem] shrink-0 flex-col items-center rounded-xl px-1 pb-2 pt-1 transition ${selected ? "-translate-y-1 bg-[#1b1408] shadow-[0_0_0_3px_var(--color-yellow),0_0_20px_rgba(246,199,68,.5)]" : "bg-[#efe1bd] text-wood-dark shadow-[0_0_0_2px_#8a5529,0_4px_0_var(--color-wood-dark)]"}`}
                  aria-pressed={selected}
                >
                  <span className={`heading text-4xl leading-none ${selected ? "text-yellow" : a.reasonCode === "RARE_TOTAL" ? "text-coral-deep" : "text-green-deep"}`}>{a.target}</span>
                  <TargetHands n={a.target} size={44} />
                  <span className={`mt-1 w-full rounded px-1 py-0.5 text-center text-[10px] font-black ${lc.bg} ${lc.text}`}>{a.demandLabel}</span>
                  <span className={`mt-1 text-[10px] font-bold ${selected ? "text-cream/80" : ""}`}>Bid 🪙 {a.currentBid || "—"}</span>
                  <span className={`text-[10px] font-bold ${selected ? "text-cream/80" : ""}`}>Next 🪙 {a.minNextBid}</span>
                  {a.leadingPlayerId === me && <span className="absolute -right-1 -top-2 rounded-full bg-green px-1.5 text-[10px] font-black text-ink">YOU LEAD</span>}
                </button>
              </li>
            );
          })}
          {openAuctions.length === 0 && <li className="text-sm text-muted">No numbers are open for reservation right now.</li>}
        </ul>

        {current && (
          <div className="wood-panel p-4">
            <div className="flex gap-3">
              <div className="flex-1">
                <h3 className="title-3d text-2xl leading-none">
                  Bid on Target <span className="text-yellow">{current.target}</span>
                </h3>
                <p className="mt-1 text-xs font-bold text-cream/80">{current.explanation}</p>
              </div>
              <div className="flex w-20 shrink-0 flex-col items-center rounded-xl bg-[#efe1bd] py-1 text-wood-dark shadow-[0_0_0_2px_#8a5529]">
                <span className="heading text-3xl leading-none">{current.target}</span>
                <TargetHands n={current.target} size={30} />
              </div>
            </div>
            <div className="mt-3 space-y-1.5 rounded-xl bg-ink-deep/80 p-3 text-sm">
              <div className="flex justify-between">
                <span>Current bid</span>
                <b>🪙 {current.currentBid || "—"}</b>
              </div>
              <div className="flex justify-between">
                <span>Minimum next bid</span>
                <b>🪙 {current.minNextBid}</b>
              </div>
              <div className="flex items-center justify-between border-t border-white/10 pt-2">
                <span>Your bid</span>
                <div className="flex items-center gap-2">
                  <button className="btn3d sm !h-9 !min-h-9 !w-9 !p-0" data-sfx="tap" onClick={() => setUserAmount(Math.max(current.minNextBid, amount - step))} aria-label="Decrease bid">
                    −
                  </button>
                  <span className="heading w-14 text-center text-2xl text-yellow" aria-live="polite">
                    {amount}
                  </span>
                  <button className="btn3d sm !h-9 !min-h-9 !w-9 !p-0" data-sfx="tap" onClick={() => setUserAmount(amount + step)} aria-label="Increase bid">
                    +
                  </button>
                </div>
              </div>
            </div>
            <p className={`mt-2 text-xs font-bold ${projected < 0 ? "text-coral" : "text-cream/75"}`}>Projected balance after bid: 🪙 {projected}</p>
            {message && <p className={`mt-2 rounded-lg px-3 py-2 text-sm font-bold ${message.ok ? "bg-green/25 text-green-glow" : "bg-coral/20 text-coral"}`}>{message.text}</p>}
            <div className="mt-3 flex gap-2">
              <button className="btn3d flex-1" data-sfx="none" disabled={busy || projected < 0 || secondsLeft === 0} onClick={place}>
                Place Bid <Coin size="sm" /> {amount}
              </button>
              <button className="btn3d dark" data-sfx="close" onClick={onClose}>
                Skip
              </button>
            </div>
            <p className="mt-2 flex items-center justify-center gap-1 text-xs font-bold text-cream/70">
              <Icon name="refresh" size={14} /> Lost bids refunded.
            </p>
          </div>
        )}
        <div className="mt-3 flex items-center gap-3 rounded-xl bg-teal/25 px-3 py-2 text-xs">
          <Icon name="shield" size={22} className="text-yellow" />
          <span>
            <b className="text-yellow">Auction disabled in ranked matches.</b> Ensures a fair, skill-based experience for all players.
          </span>
        </div>
      </div>
    </div>
  );
}
