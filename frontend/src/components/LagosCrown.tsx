"use client";

/* eslint-disable @next/next/no-img-element */
import Link from "next/link";
import { useEffect, useState } from "react";
import { Avatar } from "@/components/Avatar";
import { contentUrl, gameApi, type LagosCrownView } from "@/lib/game-api";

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
      className="relative flex shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-gradient-to-b from-[#3a2a08] to-[#120c02] shadow-[0_0_0_2px_#f6c744,0_0_22px_rgba(246,199,68,.45)]"
      style={{ width: size, height: size }}
    >
      {art ? <img src={art} alt="" className="h-full w-full object-cover" /> : <span style={{ fontSize: size * 0.5 }} aria-hidden>👑</span>}
      <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent py-0.5 text-center text-[9px] font-black uppercase tracking-wider text-yellow">
        Mythic
      </span>
    </span>
  );
}

/** Home screen: this week's crown race in one card (Lagos Life players only). */
export function LagosCrownCard({ preview }: { preview?: LagosCrownView } = {}) {
  const loaded = useLagosCrown(!preview);
  const crown = preview ?? loaded;
  const now = useNow();
  if (!crown?.prize) return null;
  const me = crown.me;
  return (
    <Link href="/leaderboard?tab=lagos" className="panel mt-4 flex items-center gap-3 p-3 !shadow-[0_0_0_2px_#f6c744,0_8px_0_rgba(0,0,0,.35)]" data-sfx="open">
      <PrizeArt crown={crown} size={64} />
      <div className="min-w-0 flex-1">
        <div className="eyebrow !text-yellow">Crown of Lagos · ends in {left(crown.endsAt, now)}</div>
        <div className="heading truncate text-lg leading-tight">{crown.prize.owned ? `Defend your crown` : `Win ${crown.prize.name} free`}</div>
        <div className="truncate text-[11px] font-bold text-muted">
          {me ? `You're #${me.rank} with ${me.roundPoints.toLocaleString()} RP` : "Beat real players to get on the board"}
          {crown.top[0] && crown.top[0].playerId !== me?.playerId ? ` · #1 has ${crown.top[0].roundPoints.toLocaleString()}` : ""}
        </div>
      </div>
      <span className="heading text-2xl text-yellow" aria-hidden>
        ›
      </span>
    </Link>
  );
}

/** Leaderboard, Lagos Life tab: the prize, the clock, your standing, the rules and past winners. */
export function LagosCrownBanner({ crown }: { crown: LagosCrownView | null }) {
  const now = useNow();
  if (!crown?.prize) return null;
  const { prize, me } = crown;
  return (
    <section className="panel mt-4 overflow-hidden p-4 !shadow-[0_0_0_2px_#f6c744,0_8px_0_rgba(0,0,0,.35)]" aria-label="The Crown of Lagos">
      <div className="flex items-center gap-3">
        <PrizeArt crown={crown} size={84} />
        <div className="min-w-0 flex-1">
          <div className="eyebrow !text-yellow">This week&apos;s prize</div>
          <div className="title-3d gold truncate text-2xl leading-none">{prize.name}</div>
          <div className="mt-1 text-[11px] font-bold text-cream/80">
            Lagos Life exclusive · <i className="coin" style={{ ["--s" as string]: "0.85rem" }} aria-hidden /> {prize.priceGameCoins.toLocaleString()} in the shop
          </div>
          <div className="mt-1 flex flex-wrap gap-1">
            {prize.powers.map((p) => (
              <span key={p.kind} className="rounded-full bg-white/10 px-1.5 py-0.5 text-[10px] font-black text-cream/85">
                {p.name}
                {p.usesPerMatch > 1 ? ` ×${p.usesPerMatch}` : ""}
              </span>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2 text-center">
        <div className="rounded-2xl bg-ink-deep/70 p-2">
          <div className="heading text-xl text-yellow">{left(crown.endsAt, now)}</div>
          <div className="text-[10px] font-bold uppercase tracking-wider text-muted">left this week</div>
        </div>
        <div className="rounded-2xl bg-ink-deep/70 p-2">
          <div className="heading text-xl text-green-glow">{me ? `#${me.rank}` : "—"}</div>
          <div className="text-[10px] font-bold uppercase tracking-wider text-muted">{me ? `${me.roundPoints.toLocaleString()} RP` : "not on the board yet"}</div>
        </div>
      </div>

      <p className="mt-3 text-[11px] font-bold leading-snug text-cream/80">
        Be number one on the Lagos Life board when the week ends and {prize.name} is yours free
        {prize.owned ? ` (you have them already, so the crown pays ${crown.repeatWinnerCoins.toLocaleString()} coins)` : ""}. Only Round Points from matches
        against real players count, at least {crown.minScore.toLocaleString()} to win. Bots don&apos;t count.
      </p>

      {crown.winners.length > 0 && (
        <div className="mt-3">
          <div className="eyebrow">Past crowns</div>
          <ul className="mt-1 space-y-1">
            {crown.winners.slice(0, 3).map((w) => (
              <li key={w.week} className="flex items-center gap-2 text-xs">
                <span aria-hidden>👑</span>
                <Avatar id={w.avatarId} name={w.displayName} size={22} />
                <span className="min-w-0 flex-1 truncate font-black">{w.displayName}</span>
                <span className="text-muted">
                  {w.week} · {w.score.toLocaleString()} RP
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
