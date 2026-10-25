"use client";

/* eslint-disable @next/next/no-img-element */
import Link from "next/link";
import { useEffect, useState } from "react";
import { Avatar } from "@/components/Avatar";
import { LL, LagosLifeBand, LagosLifeMark } from "@/components/LagosLifeBrand";
import { contentUrl, gameApi, type LagosCrownView } from "@/lib/game-api";

import { Coin } from "@/components/Coin";
/** "2d 4h", "5h 12m", "9m": time left in the week. */
function left(endsAt: string, now: number): string {
  const ms = Math.max(0, new Date(endsAt).getTime() - now);
  const m = Math.floor(ms / 60_000);
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  return d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m % 60}m` : `${m % 60}m`;
}

function useNow(everyMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}

/** The weekly crown's data (GET /lagos/crown), loaded once per mount. */
export function useLagosCrown(enabled: boolean): LagosCrownView | null {
  const [crown, setCrown] = useState<LagosCrownView | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    gameApi
      .lagosCrown()
      .then((c) => live && setCrown(c))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [enabled]);
  return crown;
}

function PrizeArt({ crown, size }: { crown: LagosCrownView; size: number }) {
  const art = contentUrl(crown.prize?.art);
  return (
    <span
      className="relative flex shrink-0 items-center justify-center overflow-hidden rounded-2xl"
      style={{ width: size, height: size, background: `radial-gradient(circle at 50% 35%, ${LL.inkSoft}, ${LL.ink})`, boxShadow: `0 0 0 2px ${LL.gold}, 0 0 22px rgba(245,196,67,.4)` }}
    >
      {art ? <img src={art} alt="" className="h-full w-full object-cover" /> : <LagosLifeMark size={size * 0.62} className="-mt-2" />}
      <span className="absolute inset-x-0 bottom-0 py-0.5 text-center text-[10px] font-black uppercase tracking-wider" style={{ background: "linear-gradient(to top, rgba(0,0,0,.85), transparent)", color: LL.gold }}>
        Mythic
      </span>
    </span>
  );
}

/** A Lagos Life panel: its near-black, a gold edge and the green-white-green band on top. */
const panelStyle = { background: `linear-gradient(180deg, ${LL.inkSoft}, ${LL.ink})`, boxShadow: `0 0 0 2px ${LL.gold}, 0 8px 0 rgba(0,0,0,.35)` };

/** Home screen: this week's crown race in one card (Lagos Life players only). */
export function LagosCrownCard({ preview }: { preview?: LagosCrownView } = {}) {
  const loaded = useLagosCrown(!preview);
  const crown = preview ?? loaded;
  const now = useNow();
  if (!crown?.prize) return null;
  const me = crown.me;
  return (
    <Link href="/leaderboard?tab=lagos" className="mt-4 block overflow-hidden rounded-3xl" style={panelStyle} data-sfx="open">
      <LagosLifeBand />
      <div className="flex items-center gap-3 p-3">
      <PrizeArt crown={crown} size={64} />
      <div className="min-w-0 flex-1">
        <div className="eyebrow flex items-center gap-1 whitespace-nowrap" style={{ color: LL.mint }}>
          <LagosLifeMark size={13} /> <span className="truncate">Crown of Lagos · {left(crown.endsAt, now)}</span>
        </div>
        <div className="heading truncate text-lg leading-tight">{crown.prize.owned ? `Defend your crown` : `Win ${crown.prize.name} free`}</div>
        <div className="truncate text-[11px] font-bold text-muted">
          {me ? `You're #${me.rank} with ${me.roundPoints.toLocaleString("en-NG")} RP` : "Beat real players to get on the board"}
          {crown.top[0] && crown.top[0].playerId !== me?.playerId ? ` · #1 has ${crown.top[0].roundPoints.toLocaleString("en-NG")}` : ""}
        </div>
      </div>
      <span className="heading text-2xl" style={{ color: LL.gold }} aria-hidden>
        ›
      </span>
      </div>
    </Link>
  );
}

/** Leaderboard, Lagos Life tab: the prize, the clock, your standing, the rules and past winners. */
export function LagosCrownBanner({ crown }: { crown: LagosCrownView | null }) {
  const now = useNow();
  if (!crown?.prize) return null;
  const { prize, me } = crown;
  return (
    <section className="mt-4 overflow-hidden rounded-3xl" style={panelStyle} aria-label="The Crown of Lagos">
      <LagosLifeBand />
      <div className="p-4">
      <div className="mb-3 flex items-center gap-1.5 text-[11px] font-black uppercase tracking-[0.18em]" style={{ color: LL.mint }}>
        <LagosLifeMark size={18} /> Lagos Life · Crown of Lagos
      </div>
      <div className="flex items-center gap-3">
        <PrizeArt crown={crown} size={84} />
        <div className="min-w-0 flex-1">
          <div className="eyebrow" style={{ color: LL.gold }}>This week&apos;s prize</div>
          <div className="title-3d gold truncate text-2xl leading-none">{prize.name}</div>
          <div className="mt-1 text-[11px] font-bold text-cream/80">
            Lagos Life exclusive · <Coin size="xs" /> {prize.priceGameCoins.toLocaleString("en-NG")} in the shop
          </div>
          <div className="mt-1 flex flex-wrap gap-1">
            {prize.powers.map((p) => (
              <span key={p.kind} className="rounded-full px-1.5 py-0.5 text-[10px] font-black" style={{ background: "rgba(47,194,138,.16)", color: LL.mint }}>
                {p.name}
                {p.usesPerMatch > 1 ? ` ×${p.usesPerMatch}` : ""}
              </span>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2 text-center">
        <div className="rounded-2xl p-2" style={{ background: "rgba(0,0,0,.35)" }}>
          <div className="heading text-xl" style={{ color: LL.gold }}>{left(crown.endsAt, now)}</div>
          <div className="text-[10px] font-bold uppercase tracking-wider text-muted">left this week</div>
        </div>
        <div className="rounded-2xl p-2" style={{ background: "rgba(0,0,0,.35)" }}>
          <div className="heading text-xl" style={{ color: LL.mint }}>{me ? `#${me.rank}` : "—"}</div>
          <div className="text-[10px] font-bold uppercase tracking-wider text-muted">{me ? `${me.roundPoints.toLocaleString("en-NG")} RP` : "not on the board yet"}</div>
        </div>
      </div>

      <p className="mt-3 text-[11px] font-bold leading-snug text-cream/80">
        Be number one on the Lagos Life board when the week ends and {prize.name} is yours free
        {prize.owned ? ` (you have them already, so the crown pays ${crown.repeatWinnerCoins.toLocaleString("en-NG")} coins)` : ""}. Only Round Points from matches
        against real players count, at least {crown.minScore.toLocaleString("en-NG")} to win. Bots don&apos;t count.
        {crown.secondCoins ? ` Finish 2nd for ${crown.secondCoins.toLocaleString("en-NG")} coins${crown.thirdCoins ? `, 3rd for ${crown.thirdCoins.toLocaleString("en-NG")}` : ""}.` : ""}
      </p>

      {crown.winners.length > 0 && (
        <div className="mt-3">
          <div className="eyebrow">Past crowns</div>
          <ul className="mt-1 space-y-1">
            {crown.winners.slice(0, 3).map((w) => (
              <li key={w.week} className="flex items-center gap-2 text-xs">
                <LagosLifeMark size={16} />
                <Avatar id={w.avatarId} name={w.displayName} size={22} />
                <span className="min-w-0 flex-1 truncate font-black">{w.displayName}</span>
                <span className="text-muted">
                  {w.week} · {w.score.toLocaleString("en-NG")} RP
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      </div>
    </section>
  );
}
