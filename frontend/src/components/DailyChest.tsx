"use client";

/* eslint-disable @next/next/no-img-element */
import { useEffect, useState } from "react";
import { Modal } from "./Modal";
import { announceUnlock } from "./UnlockGuide";
import { Confetti } from "./Confetti";
import { StreakRewardCard } from "./StreakReward";
import { api } from "@/lib/api";
import { contentUrl } from "@/lib/game-api";
import { sfx } from "@/lib/sound";
import { useSession } from "@/lib/session";
import type { DailyClaimResult, DailyRewardStatus } from "@/lib/types";
import { useBusy } from "@/lib/busy";

import { Coin } from "@/components/Coin";
/** Daily check-in: banner on Home + modal with the 7-day streak track. */
export function DailyChest() {
  const player = useSession((s) => s.player);
  const setBalance = useSession((s) => s.setBalance);
  const [status, setStatus] = useState<DailyRewardStatus | null>(null);
  const [open, setOpen] = useState(false);
  const [claimed, setClaimed] = useState<number | null>(null);
  const [burst, setBurst] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [unlocked, setUnlocked] = useState<NonNullable<DailyClaimResult["unlocked"]> | null>(null);
  const [equipped, setEquipped] = useState(false);

  useEffect(() => {
    if (!player) return;
    api.daily().then(setStatus).catch(() => undefined);
  }, [player]);

  const [claiming, runClaim] = useBusy();
  const claim = () =>
    runClaim(async () => {
    setError(null);
    try {
      const r = await api.claimDaily();
      setStatus(r.status);
      setBalance(r.balance);
      setClaimed(r.coins);
      setBurst(Date.now());
      sfx("chest");
      if (r.unlocked) {
        // Day 7: the streak character joins the player's crew.
        setUnlocked(r.unlocked);
        setTimeout(() => {
          setBurst(Date.now() + 1);
          sfx("levelUp");
        }, 900);
      }
    } catch (e) {
      sfx("error");
      setError(e instanceof Error ? e.message : "Could not claim.");
    }
    });

  if (!status) return null;
  const today = status.track[status.todayIndex];
  // The chest pays no coins when the server has them off: it is a streak check-in then (day 7 still unlocks the streak character).
  const coinless = status.track.every((d) => d.coins === 0);

  return (
    <>
      {/* The home card is only there while today's chest is waiting; once claimed it goes until tomorrow (the sheet stays open to show
          the coins landing). */}
      {status.canClaim && (
      <button
        data-sfx="open"
        onClick={() => setOpen(true)}
        className={`wood-panel relative mt-4 flex w-full items-center gap-3 overflow-hidden px-4 py-3 text-left ${status.canClaim ? "anim-glow" : ""}`}
      >
        <span className={`text-4xl ${status.canClaim ? "anim-float" : "opacity-70"}`} aria-hidden>
          🎁
        </span>
        <span className="flex-1">
          <span className="heading block text-lg text-yellow">{status.canClaim ? "Daily reward ready!" : `Day ${status.streak} streak`}</span>
          <span className="block text-xs font-bold text-cream/80">{status.canClaim ? (coinless ? "Check in to keep your streak going 🔥" : `Open your chest for ${today.coins} Game Coins`) : "Come back tomorrow to keep the fire burning 🔥"}</span>
          {status.reward && !status.reward.unlocked && (
            <span className="mt-0.5 block text-[11px] font-black text-green-glow">
              Day {Math.min(status.reward.progress, status.reward.goal)} of {status.reward.goal} to unlock {status.reward.name}
            </span>
          )}
        </span>
        <span className={`btn3d sm ${status.canClaim ? "yellow" : "dark"}`}>{status.canClaim ? "Open" : "View"}</span>
      </button>
      )}

      <Modal
        open={open}
        onClose={() => {
          setOpen(false);
          setClaimed(null);
          // The streak character's walkthrough comes once this sheet is closed (not on top of it).
          if (unlocked) announceUnlock();
          setUnlocked(null);
        }}
        tone="wood"
        title={
          <div>
            <span className="eyebrow !text-cream/70">Daily check-in</span>
            <h2 className="title-3d gold text-3xl">Daily Reward</h2>
          </div>
        }
      >
        <p className="mb-3 text-sm font-bold text-cream/85">Play every day to grow your streak. Miss a day and it starts again.</p>
        {status.reward && !unlocked && (
          <div className="mb-3">
            <StreakRewardCard reward={status.reward} />
          </div>
        )}
        <ol className="grid grid-cols-4 gap-2">
          {status.track.map((d) => (
            <li
              key={d.day}
              className={`wood-tile relative flex flex-col items-center py-2 ${d.day === 7 ? "col-span-2" : ""} ${d.today && status.canClaim ? "!shadow-[0_0_0_3px_var(--color-yellow),0_0_22px_rgba(246,199,68,.7)]" : ""}`}
            >
              <span className="text-[10px] font-black uppercase tracking-widest text-cream/70">Day {d.day}</span>
              <span className={`my-1 flex h-8 items-center ${d.claimed ? "opacity-50 grayscale" : ""}`}>{coinless ? <span className="text-2xl">{d.day === 7 ? "🎁" : "🔥"}</span> : d.day === 7 ? <span className="text-2xl">💰</span> : <Coin size="xl" />}</span>
              {!coinless && <span className="heading text-yellow">{d.coins}</span>}
              {d.claimed && <span className="absolute right-1 top-1 rounded-full bg-green px-1 text-[10px] font-black">✓</span>}
            </li>
          ))}
        </ol>
        {claimed !== null ? (
          <div className="anim-pop mt-4 text-center">
            {claimed > 0 && <p className="title-3d digits gold text-4xl">+{claimed}</p>}
            <p className="heading text-cream">{claimed > 0 ? "Game Coins collected!" : "Checked in!"} Streak: {status.streak} 🔥</p>
          </div>
        ) : null}
        {unlocked && (
          <div className="anim-bounce-in mt-4 overflow-hidden rounded-3xl bg-gradient-to-b from-[#1f6b4f] to-[#0b2a20] p-3 text-center shadow-[0_0_0_3px_var(--color-yellow),0_0_30px_rgba(246,199,68,.55)]">
            <p className="eyebrow !text-cream/80">7 days in a row!</p>
            {unlocked.assetUrl && <img src={contentUrl(unlocked.assetUrl) ?? undefined} alt={unlocked.name} className="anim-float mx-auto -mb-2 h-40 w-40 object-contain" />}
            <p className="title-3d gold text-3xl leading-tight">{unlocked.name} unlocked</p>
            <p className="mt-1 text-xs font-bold text-cream/85">{unlocked.description}</p>
            <button
              className="btn3d sm mt-3 w-full"
              disabled={equipped}
              onClick={async () => {
                try {
                  await api.equip(unlocked.id);
                  setEquipped(true);
                  sfx("levelUp");
                } catch {
                  sfx("error");
                }
              }}
            >
              {equipped ? "Equipped" : `Play as ${unlocked.name}`}
            </button>
          </div>
        )}
        {error && <p className="mt-3 text-sm font-bold text-coral">{error}</p>}
        <button className="btn3d yellow mt-4 w-full" disabled={!status.canClaim || claiming} aria-busy={claiming} data-sfx="none" onClick={claim}>
          {status.canClaim ? (coinless ? "Check in" : `Collect ${today.coins} coins`) : coinless ? "Checked in today" : "Collected today"}
        </button>
      </Modal>
      <Confetti fireKey={burst} />
    </>
  );
}
