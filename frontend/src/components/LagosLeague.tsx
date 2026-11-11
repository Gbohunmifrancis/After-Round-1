"use client";

import Link from "next/link";
import { Fragment, useEffect, useState } from "react";
import { Avatar } from "@/components/Avatar";
import { LL, LL_PANEL, LagosLifeBand, LagosLifeMark, timeLeft } from "@/components/LagosLifeBrand";
import { gameApi, type LagosLeagueRow, type LagosLeagueView } from "@/lib/game-api";

import { palette } from "@/lib/palette";
import { Coin } from "@/components/Coin";
import { useOutsideLinks } from "@/lib/playgama";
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

/** After Round 1's own panel (players outside Lagos Life): its navy and a gold edge. */
const AR1_PANEL = { background: "linear-gradient(180deg, #232c66, #121735)", boxShadow: "0 0 0 2px var(--color-yellow), 0 8px 0 rgba(0,0,0,.35)" } as const;

/** The league's panel: Lagos Life's near-black and crown band inside Lagos Life, After Round 1's navy everywhere else. */
function Panel({ lagos, className = "", children, label }: { lagos: boolean; className?: string; children: React.ReactNode; label?: string }) {
  return (
    <section className={`overflow-hidden rounded-3xl ${className}`} style={lagos ? LL_PANEL : AR1_PANEL} aria-label={label}>
      {lagos && <LagosLifeBand />}
      {children}
    </section>
  );
}

/** This week's league (GET /leagues, everyone with an account): loaded on mount and when the page comes back into view. */
export function useLagosLeague(enabled: boolean): LagosLeagueView | null {
  return useLagosLeagueState(enabled).view;
}

/** The league with its load state: `failed` once a load failed and nothing was ever loaded (the page offers a retry). */
export function useLagosLeagueState(enabled: boolean): { view: LagosLeagueView | null; failed: boolean; retry: () => void } {
  const [view, setView] = useState<LagosLeagueView | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const load = () =>
      gameApi
        .leagues()
        .then((v) => {
          if (!live) return;
          setFailed(false);
          setView(v);
        })
        .catch(() => live && setFailed(true));
    load();
    const t = setInterval(load, 60_000);
    const onVisible = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      live = false;
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [enabled, attempt]);
  return { view, failed: failed && !view, retry: () => setAttempt((n) => n + 1) };
}

/** A league's shield: its metal, the green-white-green band across it, and Lagos Life's crown on the Crown League. */
/** The server's Lagos Life link, only if it is an https link to Lagos Life (never javascript: or another site). */
function lagosLifeHref(url: string): string {
  try {
    const u = new URL(url);
    if (u.protocol === "https:" && (u.hostname === "lagoslife.app" || u.hostname.endsWith(".lagoslife.app"))) return u.toString();
  } catch {
    /* not a link */
  }
  return "https://lagoslife.app";
}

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
  const lagos = view.prizeEligible;
  return (
    <Link href="/league" className="mt-4 block overflow-hidden rounded-3xl" style={lagos ? LL_PANEL : AR1_PANEL} data-sfx="open">
      {lagos && <LagosLifeBand />}
      <div className="flex items-center gap-3 p-3">
        <LeagueBadge tier={view.tier} size={52} />
        <div className="min-w-0 flex-1">
          <div className="eyebrow flex items-center gap-1 whitespace-nowrap" style={{ color: lagos ? LL.mint : palette.greenGlow }}>
            {lagos && <LagosLifeMark size={13} />} <span className="truncate">Weekly league · {timeLeft(view.endsAt, now)} left</span>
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
                  : `#${me.rank} of ${size} · ${me.points.toLocaleString("en-NG")} RP`
              : !view.canJoin
                ? "Create a free account to play in the leagues"
                : lagos
                  ? "Play people or finish a mission to join a group of 30"
                  : "Win prizes when you play from Lagos Life"}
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

function Row({ r, tier, lagos }: { r: LagosLeagueRow; tier: number; lagos: boolean }) {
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
      {/* Outside Lagos Life, mark who plays from it: they are the ones who win the coins. */}
      {!lagos && r.lagosLife && (
        <span title="Plays from Lagos Life: wins the prizes" aria-label="Lagos Life player">
          <LagosLifeMark size={14} />
        </span>
      )}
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
        {r.points.toLocaleString("en-NG")}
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
  const lagos = view.prizeEligible;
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
            {view.last.prizeCoins > 0 ? ` · +${view.last.prizeCoins.toLocaleString("en-NG")} coins` : ""}
            {view.last.missedPrizeCoins > 0 && (
              <span className="mt-0.5 flex items-center gap-1 text-[11px]" style={{ color: LL.gold }}>
                <LagosLifeMark size={13} /> From Lagos Life that finish wins {view.last.missedPrizeCoins.toLocaleString("en-NG")} coins
              </span>
            )}
          </div>
        </section>
      )}

      <Panel lagos={lagos} className="mt-3" label="Your league">
        <div className="p-3">
          <div className="flex items-center justify-between gap-1 px-1" aria-label="The leagues">
            {view.tiers.map((t) => (
              <div key={t.tier} className="flex flex-col items-center">
                <div className={t.tier === view.tier ? "anim-float" : ""}>
                  <LeagueBadge tier={t.tier} size={t.tier === view.tier ? 50 : 34} dim={t.tier > view.tier} />
                </div>
                <span className="mt-0.5 text-[10px] font-black uppercase tracking-wider" style={{ color: t.tier === view.tier ? LEAGUE_COLORS[t.tier][0] : "rgba(253,243,220,.5)" }}>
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
              <div className="text-[10px] font-bold uppercase tracking-wider text-muted">left</div>
            </div>
            <div className="rounded-2xl p-2" style={{ background: "rgba(0,0,0,.35)" }}>
              <div className="heading text-lg" style={{ color: view.me?.zone === "up" ? LL.mint : view.me?.zone === "down" ? "#ff7b7b" : LL.cream }}>
                {view.me ? `#${view.me.rank}` : "—"}
              </div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-muted">{view.me ? `of ${group.length}` : "not in yet"}</div>
            </div>
            <div className="rounded-2xl p-2" style={{ background: "rgba(0,0,0,.35)" }}>
              <div className="heading text-lg" style={{ color: LL.mint }}>{(view.me?.points ?? 0).toLocaleString("en-NG")}</div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-muted">RP this week</div>
            </div>
          </div>

          <div className="mt-3 flex items-center justify-center gap-2" aria-label="Prizes">
            {tierPrizes.map((coins, i) => (
              <span key={i} className="flex items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-black" style={{ background: "rgba(245,196,67,.14)", color: LL.gold }}>
                <span aria-hidden>{["🥇", "🥈", "🥉"][i]}</span>
                <Coin size="xs" />
                {coins.toLocaleString("en-NG")}
              </span>
            ))}
          </div>
          {!lagos && <p className="mt-1 text-center text-[10px] font-bold text-muted">Prizes go to players in Lagos Life</p>}
        </div>
      </Panel>

      {!lagos && view.canJoin && <LagosLifeInvite url={view.lagosLifeUrl} top={view.tiers[Math.min(4, view.tiers.length - 1)]?.prizes[0] ?? 0} />}

      <Panel lagos={lagos} className="mt-3 p-2" label="Your group">
        {group.length === 0 ? (
          <div className="p-4 text-center">
            <LeagueBadge tier={view.tier} size={56} />
            {view.canJoin ? (
              <>
                <div className="heading mt-2 text-lg text-cream">Join this week&apos;s {view.league} group</div>
                <p className="mx-auto mt-1 max-w-[17rem] text-[12px] font-bold leading-snug text-cream/75">
                  Your first Round Points this week ({lagos ? "a match against people or a daily mission" : "a match against people"}) put you in a group of{" "}
                  {view.groupSize}.
                </p>
                <Link href="/play?people=1" className="btn3d yellow mt-3 w-full !h-11 text-base" data-sfx="open">
                  Play people now
                </Link>
              </>
            ) : (
              <>
                <div className="heading mt-2 text-lg text-cream">Leagues need an account</div>
                <p className="mx-auto mt-1 max-w-[17rem] text-[12px] font-bold leading-snug text-cream/75">Create a free account and your wins against people count here.</p>
                <Link href="/login?next=/league" className="btn3d yellow mt-3 w-full !h-11 text-base" data-sfx="open">
                  Create a free account
                </Link>
              </>
            )}
          </div>
        ) : (
          <ol className="space-y-1">
            {group.map((r) => (
              <Fragment key={r.playerId}>
                {r.rank === lastUp + 1 && lastUp > 0 && view.tier < 4 && (
                  <li aria-hidden className="my-1 flex items-center gap-2 px-2 text-[10px] font-black uppercase tracking-wider" style={{ color: LL.mint }}>
                    <span className="h-px flex-1" style={{ background: LL.mint }} /> ▲ move up to {NAMES[view.tier + 1]} <span className="h-px flex-1" style={{ background: LL.mint }} />
                  </li>
                )}
                {r.rank === firstDown && (
                  <li aria-hidden className="my-1 flex items-center gap-2 px-2 text-[10px] font-black uppercase tracking-wider text-[#ff7b7b]">
                    <span className="h-px flex-1 bg-[#ff7b7b]" /> ▼ drop to {NAMES[view.tier - 1]} <span className="h-px flex-1 bg-[#ff7b7b]" />
                  </li>
                )}
                <Row r={r} tier={view.tier} lagos={view.prizeEligible} />
              </Fragment>
            ))}
          </ol>
        )}
      </Panel>

      <p className="mt-3 px-2 text-center text-[11px] font-bold leading-snug text-muted">
        Groups of {view.groupSize}, ranked by Round Points from matches against people{lagos ? " and daily missions" : ""}. Players from the web, the app and
        Lagos Life share the groups. On Sunday night the top {view.promoteTop} move up and the bottom {view.relegateBottom} drop down; the top 3 win coins
        when they play from Lagos Life. Skip a week and you keep your league.
      </p>
    </>
  );
}

/**
 * For players outside Lagos Life: the league's coins are paid to Lagos Life players, so here is where to play for them (Lagos Life's
 * Games app, which opens this same account's game in its frame).
 */
export function LagosLifeInvite({ url, top, compact = false }: { url: string; top: number; compact?: boolean }) {
  // Not inside Playgama: it sends players to another site.
  const links = useOutsideLinks();
  if (!links) return null;
  return (
    <section className={`overflow-hidden rounded-3xl ${compact ? "mt-3" : "mt-3"}`} style={LL_PANEL} aria-label="Win the prizes in Lagos Life">
      <LagosLifeBand />
      <div className="flex items-center gap-3 p-3">
        <LagosLifeMark size={compact ? 34 : 42} />
        <div className="min-w-0 flex-1">
          <div className="heading text-base leading-tight" style={{ color: LL.gold }}>
            Want the coins? Play from Lagos Life
          </div>
          <p className="mt-0.5 text-[11px] font-bold leading-snug text-cream/80">
            The top 3 of every group win up to {top.toLocaleString("en-NG")} coins when they play the league from Lagos Life&apos;s Games app.
          </p>
        </div>
      </div>
      <div className="px-3 pb-3">
        <a href={lagosLifeHref(url)} target="_blank" rel="noopener noreferrer" className="btn3d w-full !h-11 text-base" style={{ background: `linear-gradient(180deg, ${LL.mint}, ${LL.green})` }} data-sfx="open">
          Play in Lagos Life ↗
        </a>
      </div>
    </section>
  );
}
