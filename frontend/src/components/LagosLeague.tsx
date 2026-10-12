"use client";

import Link from "next/link";
import { Fragment, useEffect, useState } from "react";
import { Avatar } from "@/components/Avatar";
import { LL, LL_PANEL, LagosLifeBand, LagosLifeMark, timeLeft } from "@/components/LagosLifeBrand";
import { gameApi, type LagosLeagueRow, type LagosLeagueView } from "@/lib/game-api";

/** Bronze, Silver, Gold, Diamond, Crown: [light, deep]. */
export const LEAGUE_COLORS: [string, string][] = [
  ["#f0b27a", "#8a4f22"],
  ["#eef2f6", "#7d8794"],
  ["#ffe08a", "#b9831a"],
  ["#a9ecff", "#2b7fb8"],
  [LL.gold, LL.goldDeep],
];
const NAMES = ["Bronze", "Silver", "Gold", "Diamond", "Crown"];

function useNow(everyMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}

/** This week's league (GET /lagos/league): loaded on mount and when the page comes back into view. */
export function useLagosLeague(enabled: boolean): LagosLeagueView | null {
  const [view, setView] = useState<LagosLeagueView | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const load = () =>
      gameApi
        .lagosLeague()
        .then((v) => live && setView(v))
        .catch(() => undefined);
    load();
    const t = setInterval(load, 60_000);
    const onVisible = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      live = false;
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [enabled]);
  return view;
}

/** A league's shield: its metal, the green-white-green band across it, and Lagos Life's crown on the Crown League. */
export function LeagueBadge({ tier, size = 48, dim = false }: { tier: number; size?: number; dim?: boolean }) {
  const [light, deep] = LEAGUE_COLORS[Math.max(0, Math.min(4, tier))];
  const id = `lg-${tier}-${size}`;
  return (
    <svg width={size} height={size * 1.1} viewBox="0 0 100 110" role="img" aria-label={`${NAMES[tier] ?? ""} League`} style={dim ? { opacity: 0.35, filter: "grayscale(.6)" } : undefined}>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={light} />
          <stop offset="1" stopColor={deep} />
        </linearGradient>
        <clipPath id={`${id}-c`}>
          <path d="M50 8 L90 22 V54 C90 78 72 94 50 104 C28 94 10 78 10 54 V22 Z" />
        </clipPath>
      </defs>
      <path d="M50 8 L90 22 V54 C90 78 72 94 50 104 C28 94 10 78 10 54 V22 Z" fill={`url(#${id})`} stroke={deep} strokeWidth="5" strokeLinejoin="round" />
      <path d="M50 18 L80 29 V54 C80 72 67 85 50 93 C33 85 20 72 20 54 V29 Z" fill="rgba(0,0,0,.18)" />
      <g clipPath={`url(#${id}-c)`}>
        <rect x="0" y="66" width="100" height="14" fill={LL.green} />
        <rect x="40" y="66" width="20" height="14" fill="#fff" />
      </g>
      {tier >= 4 ? (
        <g transform="translate(22 24) scale(.56)">
          <path d="M14 58 L18 24 L36 42 L50 16 L64 42 L82 24 L86 58 Z" fill={LL.cream} stroke={LL.goldDeep} strokeWidth="5" strokeLinejoin="round" />
          <path d="M50 30 L57 39 L50 48 L43 39 Z" fill={LL.mint} />
        </g>
      ) : (
        <g>
          {Array.from({ length: tier + 1 }, (_, i) => {
            const n = tier + 1;
            const x = 50 + (i - (n - 1) / 2) * 15;
            return <path key={i} d={`M${x} 34 l5 9 l-5 9 l-5 -9 z`} fill="#fff" stroke={deep} strokeWidth="2" />;
          })}
        </g>
      )}
    </svg>
  );
}

/** Home: your league this week in one line, linking to the league page. */
export function LagosLeagueCard({ preview }: { preview?: LagosLeagueView } = {}) {
  const loaded = useLagosLeague(!preview);
  const view = preview ?? loaded;
  const now = useNow();
  if (!view) return null;
  const me = view.me;
  const size = view.group?.length ?? 0;
  const color = LEAGUE_COLORS[view.tier][0];
  return (
    <Link href="/league" className="mt-4 block overflow-hidden rounded-3xl" style={LL_PANEL} data-sfx="open">
      <LagosLifeBand />
      <div className="flex items-center gap-3 p-3">
        <LeagueBadge tier={view.tier} size={52} />
        <div className="min-w-0 flex-1">
          <div className="eyebrow flex items-center gap-1 whitespace-nowrap" style={{ color: LL.mint }}>
            <LagosLifeMark size={13} /> <span className="truncate">Weekly league · {timeLeft(view.endsAt, now)} left</span>
          </div>
          <div className="heading truncate text-lg leading-tight" style={{ color }}>
            {view.league} League
          </div>
          <div className="truncate text-[11px] font-bold text-muted">
            {me
              ? me.zone === "up"
                ? `#${me.rank} of ${size} · in the promotion zone!`
                : me.zone === "down"
                  ? `#${me.rank} of ${size} · danger zone, climb out`
                  : `#${me.rank} of ${size} · ${me.points.toLocaleString()} RP`
              : "Play people or finish a mission to join a group of 30"}
          </div>
        </div>
        {me ? (
          <span
            className="heading flex h-11 min-w-11 items-center justify-center rounded-2xl px-2 text-xl tabular-nums"
            style={{ background: me.zone === "up" ? "rgba(47,194,138,.2)" : me.zone === "down" ? "rgba(255,90,90,.18)" : "rgba(0,0,0,.35)", color: me.zone === "up" ? LL.mint : me.zone === "down" ? "#ff7b7b" : LL.gold }}
          >
            #{me.rank}
          </span>
        ) : (
          <span className="heading text-2xl" style={{ color: LL.gold }} aria-hidden>
            ›
          </span>
        )}
      </div>
    </Link>
  );
}

function Row({ r, tier }: { r: LagosLeagueRow; tier: number }) {
  const prize = r.rank <= 3;
  return (
    <li
      className={`flex items-center gap-2 rounded-2xl px-2 py-1.5 ${r.isMe ? "anim-pop" : ""}`}
      style={{
        background: r.isMe ? "rgba(245,196,67,.18)" : r.zone === "up" ? "rgba(47,194,138,.1)" : r.zone === "down" ? "rgba(255,90,90,.09)" : "rgba(0,0,0,.25)",
        boxShadow: r.isMe ? `inset 0 0 0 2px ${LL.gold}` : undefined,
      }}
    >
      <span className="heading w-7 text-center text-base tabular-nums" style={{ color: prize ? LEAGUE_COLORS[tier][0] : "rgba(253,243,220,.75)" }}>
        {r.rank}
      </span>
      <Avatar id={r.avatarId} name={r.displayName} size={30} />
      <span className="min-w-0 flex-1 truncate text-[13px] font-black">{r.isMe ? "You" : r.displayName}</span>
      {r.zone === "up" && (
        <span className="text-xs font-black" style={{ color: LL.mint }} aria-label="moves up">
          ▲
        </span>
      )}
      {r.zone === "down" && (
        <span className="text-xs font-black text-[#ff7b7b]" aria-label="drops down">
          ▼
        </span>
      )}
      <span className="w-16 text-right text-[12px] font-black tabular-nums" style={{ color: LL.gold }}>
        {r.points.toLocaleString()}
      </span>
    </li>
  );
}

/** The league page: the ladder, the clock, your group of 30 with its promotion and drop zones, the prizes, and how last week went. */
export function LagosLeagueBoard({ view }: { view: LagosLeagueView | null }) {
  const now = useNow();
  if (!view) return <div className="mt-6 text-center text-sm text-muted">Loading your league…</div>;
  const tierPrizes = view.tiers[view.tier]?.prizes ?? [];
  const group = view.group ?? [];
  const lastUp = group.filter((r) => r.zone === "up").at(-1)?.rank ?? 0;
  const firstDown = group.find((r) => r.zone === "down")?.rank ?? Infinity;
  return (
    <>
      {view.last && (
        <section
          className="anim-bounce-in mt-1 flex items-center gap-3 rounded-3xl p-3"
          style={{ background: view.last.outcome === "up" ? `linear-gradient(90deg, ${LL.green}, #0b6e42)` : view.last.outcome === "down" ? "linear-gradient(90deg,#7a2a2a,#4a1c1c)" : "rgba(0,0,0,.35)" }}
        >
          <LeagueBadge tier={view.last.newTier} size={40} />
          <div className="min-w-0 flex-1 text-[12px] font-bold leading-snug text-cream">
            <div className="heading text-base leading-tight text-white">
              {view.last.outcome === "up" ? `Promoted to ${view.last.newLeague}!` : view.last.outcome === "down" ? `Down to ${view.last.newLeague}` : `You stayed in ${view.last.league}`}
            </div>
            Last week: #{view.last.rank} of {view.last.size} in {view.last.league}
            {view.last.prizeCoins > 0 ? ` · +${view.last.prizeCoins.toLocaleString()} coins` : ""}
          </div>
        </section>
      )}

      <section className="mt-3 overflow-hidden rounded-3xl" style={LL_PANEL} aria-label="Your league">
        <LagosLifeBand />
        <div className="p-3">
          <div className="flex items-center justify-between gap-1 px-1" aria-label="The leagues">
            {view.tiers.map((t) => (
              <div key={t.tier} className="flex flex-col items-center">
                <div className={t.tier === view.tier ? "anim-float" : ""}>
                  <LeagueBadge tier={t.tier} size={t.tier === view.tier ? 50 : 34} dim={t.tier > view.tier} />
                </div>
                <span className="mt-0.5 text-[9px] font-black uppercase tracking-wider" style={{ color: t.tier === view.tier ? LEAGUE_COLORS[t.tier][0] : "rgba(253,243,220,.5)" }}>
                  {t.name}
                </span>
              </div>
            ))}
          </div>

          <div className="mt-3 text-center">
            <div className="title-3d text-[1.7rem] leading-none" style={{ color: LEAGUE_COLORS[view.tier][0] }}>
              {view.league} League
            </div>
            <div className="mt-1 text-[11px] font-bold text-muted">Ends Sunday midnight, Lagos time</div>
          </div>

          <div className="mt-3 grid grid-cols-3 gap-2 text-center">
            <div className="rounded-2xl p-2" style={{ background: "rgba(0,0,0,.35)" }}>
              <div className="heading text-lg" style={{ color: LL.gold }}>{timeLeft(view.endsAt, now)}</div>
              <div className="text-[9px] font-bold uppercase tracking-wider text-muted">left</div>
            </div>
            <div className="rounded-2xl p-2" style={{ background: "rgba(0,0,0,.35)" }}>
              <div className="heading text-lg" style={{ color: view.me?.zone === "up" ? LL.mint : view.me?.zone === "down" ? "#ff7b7b" : LL.cream }}>
                {view.me ? `#${view.me.rank}` : "—"}
              </div>
              <div className="text-[9px] font-bold uppercase tracking-wider text-muted">{view.me ? `of ${group.length}` : "not in yet"}</div>
            </div>
            <div className="rounded-2xl p-2" style={{ background: "rgba(0,0,0,.35)" }}>
              <div className="heading text-lg" style={{ color: LL.mint }}>{(view.me?.points ?? 0).toLocaleString()}</div>
              <div className="text-[9px] font-bold uppercase tracking-wider text-muted">RP this week</div>
            </div>
          </div>

          <div className="mt-3 flex items-center justify-center gap-2" aria-label="Prizes">
            {tierPrizes.map((coins, i) => (
              <span key={i} className="flex items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-black" style={{ background: "rgba(245,196,67,.14)", color: LL.gold }}>
                <span aria-hidden>{["🥇", "🥈", "🥉"][i]}</span>
                <i className="coin" style={{ ["--s" as string]: "0.9rem" }} aria-hidden />
                {coins.toLocaleString()}
              </span>
            ))}
          </div>
        </div>
      </section>

      <section className="mt-3 overflow-hidden rounded-3xl p-2" style={LL_PANEL} aria-label="Your group">
        {group.length === 0 ? (
          <div className="p-4 text-center">
            <LeagueBadge tier={view.tier} size={56} />
            <div className="heading mt-2 text-lg text-cream">Join this week&apos;s {view.league} group</div>
            <p className="mx-auto mt-1 max-w-[17rem] text-[12px] font-bold leading-snug text-cream/75">
              Your first Round Points this week (a match against people or a daily mission) put you in a group of {view.groupSize}.
            </p>
            <Link href="/play?people=1" className="btn3d yellow mt-3 w-full !h-11 text-base" data-sfx="open">
              Play people now
            </Link>
          </div>
        ) : (
          <ol className="space-y-1">
            {group.map((r) => (
              <Fragment key={r.playerId}>
                {r.rank === lastUp + 1 && lastUp > 0 && view.tier < 4 && (
                  <li aria-hidden className="my-1 flex items-center gap-2 px-2 text-[9px] font-black uppercase tracking-wider" style={{ color: LL.mint }}>
                    <span className="h-px flex-1" style={{ background: LL.mint }} /> ▲ move up to {NAMES[view.tier + 1]} <span className="h-px flex-1" style={{ background: LL.mint }} />
                  </li>
                )}
                {r.rank === firstDown && (
                  <li aria-hidden className="my-1 flex items-center gap-2 px-2 text-[9px] font-black uppercase tracking-wider text-[#ff7b7b]">
                    <span className="h-px flex-1 bg-[#ff7b7b]" /> ▼ drop to {NAMES[view.tier - 1]} <span className="h-px flex-1 bg-[#ff7b7b]" />
                  </li>
                )}
                <Row r={r} tier={view.tier} />
              </Fragment>
            ))}
          </ol>
        )}
      </section>

      <p className="mt-3 px-2 text-center text-[11px] font-bold leading-snug text-muted">
        Groups of {view.groupSize}, ranked by Round Points from matches against people and daily missions. On Sunday night the top{" "}
        {view.promoteTop} move up and the bottom {view.relegateBottom} drop down; the top 3 win coins. Skip a week and you keep your league.
      </p>
    </>
  );
}
