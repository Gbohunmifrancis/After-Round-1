"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Coin } from "@/components/Coin";
import { LL, LL_PANEL, LagosLifeBand, LagosLifeMark, timeLeft } from "@/components/LagosLifeBrand";
import { gameApi } from "@/lib/game-api";
import { fmtInt } from "@/lib/format";
import type { TournamentView } from "@/lib/types";

/** Home (Lagos Life): the tournament that's on or coming up, and a way in. Hidden when there's none (or it was called off). */
export function TournamentCard() {
  const [t, setT] = useState<TournamentView | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let live = true;
    const load = () =>
      gameApi
        .tournament()
        .then((v) => live && setT(v ?? null))
        .catch(() => undefined);
    load();
    const a = setInterval(load, 60_000);
    const b = setInterval(() => setNow(Date.now()), 30_000);
    return () => {
      live = false;
      clearInterval(a);
      clearInterval(b);
    };
  }, []);
  if (!t || t.phase === "cancelled") return null;
  const line =
    t.phase === "running"
      ? `Live now · ends in ${timeLeft(t.endsAt, now)}`
      : t.phase === "finishing" || t.phase === "finished"
        ? "Finished · see who won"
        : `Starts in ${timeLeft(t.startsAt, now)}`;
  return (
    <Link href="/tournament" className="relative mt-4 block overflow-hidden rounded-3xl" style={LL_PANEL} data-sfx="open">
      <LagosLifeBand />
      <div className="flex items-center gap-3 p-3">
        <span className="text-3xl" aria-hidden>
          🏆
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <LagosLifeMark size={14} />
            <span className="truncate text-[13px] font-black" style={{ color: LL.gold }}>
              {t.name}
            </span>
          </div>
          <div className={`text-[11px] font-black ${t.phase === "running" ? "text-green-glow" : "text-cream/80"}`}>{line}</div>
          <div className="flex items-center gap-1 text-[11px] font-bold text-muted">
            {t.entrants} in · pot <Coin size="sm" /> {fmtInt(t.pot)}
            {t.prizeCharacter ? ` · winner gets ${t.prizeCharacter.name}` : ""}
          </div>
        </div>
        <span className="btn3d yellow sm">{t.me?.entered ? "Open" : t.phase === "finished" ? "View" : "Enter"}</span>
      </div>
    </Link>
  );
}
