"use client";

import { useEffect, useMemo, useState } from "react";
import { Hand } from "./Hand";
import type { ActionOutcome, AuctionView, PrivateSelectionView } from "@/lib/types";

interface Props {
  onClose: () => void;
  auctions: AuctionView[];
  mine: PrivateSelectionView | null;
  me: string;
  available: number;
  initialTarget?: number | null;
  onBid: (auctionId: string, amount: number) => Promise<ActionOutcome>;
  serverOffset: number;
}

/** Optional number auction: explicit prices, demand reason, refund policy, and a spend-safe bid stepper. */
export function AuctionSheet({ onClose, auctions, mine, me, available, initialTarget, onBid, serverOffset }: Props) {
  const openAuctions = useMemo(() => auctions.filter((a) => a.status === "Open"), [auctions]);
  const [userTarget, setUserTarget] = useState<number | null>(null);
  const target = userTarget ?? initialTarget ?? openAuctions[0]?.target ?? null;
  const current = openAuctions.find((a) => a.target === target) ?? openAuctions[0] ?? null;
  // The user's stepper value; the effective bid never drops below the live minimum.
  const [userAmount, setUserAmount] = useState<number | null>(null);
  const amount = Math.max(userAmount ?? 0, current?.minNextBid ?? 0);
  const setAmount = (fn: (a: number) => number) => setUserAmount(fn(amount));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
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
    setMessage(r.ok ? `Bid placed. You are ${r.mine?.myBids.find((b) => b.auctionId === current.auctionId)?.leading ? "leading" : "in"} on ${current.target}.` : r.message ?? "Bid rejected.");
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60" role="dialog" aria-modal="true" aria-label="Reserve a target">
      <div className="card max-h-[88dvh] w-full max-w-md overflow-y-auto rounded-b-none !bg-ink p-4">
        <div className="mb-2 flex items-center justify-between">
          <div>
            <h2 className="display text-xl text-yellow">Reserve a target</h2>
            <p className="text-xs text-muted">Win the auction to hold a number for this round. Losing bids are refunded.</p>
          </div>
          <button className="btn btn-ghost !min-h-9 !px-3" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        <div className="mb-3 flex items-center justify-between rounded-xl bg-ink-soft px-3 py-2 text-sm">
          <span>
            Auction ends in <b className="text-yellow">{secondsLeft}s</b>
          </span>
          <span>
            Spendable <b className="text-yellow">🪙 {available}</b>
            {mine?.heldCredits ? <span className="text-muted"> (+{mine.heldCredits} held)</span> : null}
          </span>
        </div>

        <ul className="scrollbar-none -mx-1 mb-3 flex gap-2 overflow-x-auto px-1 pb-1" aria-label="Targets in auction">
          {openAuctions.map((a) => {
            const leadingMine = a.leadingPlayerId === me;
            const selected = a.target === current?.target;
            const demandColor = a.reasonCode === "RARE_TOTAL" ? "bg-coral text-ink" : a.reasonCode === "HIGH_DEMAND" || a.reasonCode === "POPULAR" ? "bg-yellow text-ink" : "bg-teal text-soft";
            return (
              <li key={a.auctionId}>
                <button
                  type="button"
                  onClick={() => {
                    setUserTarget(a.target);
                    setUserAmount(null);
                    setMessage(null);
                  }}
                  className={`card flex w-28 shrink-0 flex-col items-center rounded-xl p-2 ${selected ? "!border-yellow shadow-glow-yellow" : ""}`}
                  aria-pressed={selected}
                >
                  <span className="display text-3xl text-soft">{a.target}</span>
                  <Hand fingers={Math.min(5, a.target)} size={36} />
                  <span className={`mt-1 rounded px-1.5 text-[10px] font-bold ${demandColor}`}>{a.demandLabel}</span>
                  <span className="mt-1 text-[11px] text-muted">Bid 🪙 {a.currentBid || "—"}</span>
                  <span className="text-[11px] text-muted">Next 🪙 {a.minNextBid}</span>
                  {leadingMine && <span className="text-[10px] text-green-glow">You lead</span>}
                </button>
              </li>
            );
          })}
          {openAuctions.length === 0 && <li className="text-sm text-muted">No numbers are open for reservation right now.</li>}
        </ul>

        {current && (
          <div className="card !bg-ink-soft p-3">
            <div className="mb-1 flex items-baseline justify-between">
              <h3 className="display text-lg">Bid on target {current.target}</h3>
              <span className="text-xs text-muted">{current.bidCount} bid{current.bidCount === 1 ? "" : "s"}</span>
            </div>
            <p className="mb-2 text-xs text-muted">
              {current.explanation} Opening price 🪙 {current.openingPrice}.
            </p>
            <div className="mb-2 flex items-center justify-between text-sm">
              <span>Current bid</span>
              <b>🪙 {current.currentBid || "—"}</b>
            </div>
            <div className="mb-3 flex items-center justify-between text-sm">
              <span>Minimum next bid</span>
              <b>🪙 {current.minNextBid}</b>
            </div>
            <div className="mb-3 flex items-center justify-between gap-3">
              <span className="text-sm">Your bid</span>
              <div className="flex items-center gap-2">
                <button className="btn btn-ghost !min-h-10 !px-4" onClick={() => setAmount((a) => Math.max(current.minNextBid, a - step))} aria-label="Decrease bid">
                  −
                </button>
                <span className="display w-16 text-center text-2xl text-yellow" aria-live="polite">
                  {amount}
                </span>
                <button className="btn btn-ghost !min-h-10 !px-4" onClick={() => setAmount((a) => a + step)} aria-label="Increase bid">
                  +
                </button>
              </div>
            </div>
            <p className={`mb-3 text-xs ${projected < 0 ? "text-coral" : "text-muted"}`}>Projected balance after bid: 🪙 {projected}. Lost bids are refunded automatically.</p>
            {message && <p className="mb-2 rounded-lg bg-ink px-3 py-2 text-sm">{message}</p>}
            <div className="flex gap-2">
              <button className="btn btn-primary flex-1" disabled={busy || projected < 0 || secondsLeft === 0} onClick={place}>
                Place bid 🪙 {amount}
              </button>
              <button className="btn btn-ghost" onClick={onClose}>
                Skip auction
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
