"use client";

/* eslint-disable @next/next/no-img-element */
import Link from "next/link";
import { Fragment, useEffect, useRef, useState } from "react";
import { Avatar } from "@/components/Avatar";
import { Coin } from "@/components/Coin";
import { CROWN, CrownMark, timeLeft } from "@/components/CrownBrand";
import { gbeduAt, gbeduHours, useGbedu } from "@/components/GbeduHour";
import { LagosMissionsCard, useLagosMissions } from "@/components/LagosMissions";
import { LeagueBadge, useLagosLeague } from "@/components/LagosLeague";
import { useLagosCrown } from "@/components/LagosCrown";
import { Modal } from "@/components/Modal";
import { STATUS_LOOK } from "@/components/Players";
import { contentUrl, gameApi } from "@/lib/game-api";
import { fmtInt } from "@/lib/format";
import { sfx } from "@/lib/sound";
import type { PresenceView, TournamentView } from "@/lib/types";

function useNow(everyMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}

const clock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}:${String(s % 60).padStart(2, "0")}`;
};

/** One tile of the home's "today" row: a fixed-size card that snaps into place as the row is swiped. */
function Tile({ children, onClick, href, accent = CROWN.gold, label }: { children: React.ReactNode; onClick?: () => void; href?: string; accent?: string; label: string }) {
  const cls = "relative flex h-[132px] w-[74%] max-w-[290px] shrink-0 snap-start flex-col overflow-hidden rounded-3xl p-3 text-left transition active:scale-[.97]";
  const style = { background: `linear-gradient(160deg, ${CROWN.inkSoft}, ${CROWN.ink})`, boxShadow: `0 0 0 2px ${accent}, 0 6px 0 rgba(0,0,0,.35)` };
  return href ? (
    <Link href={href} className={cls} style={style} aria-label={label} data-sfx="open">
      {children}
    </Link>
  ) : (
    <button type="button" className={cls} style={style} aria-label={label} onClick={onClick} data-sfx="open">
      {children}
    </button>
  );
}

/** A small progress ring (0..1). */
function Ring({ value, done, size = 34 }: { value: number; done: boolean; size?: number }) {
  const r = size / 2 - 3;
  const c = 2 * Math.PI * r;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(255,255,255,.12)" strokeWidth="4" />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={done ? CROWN.mint : CROWN.gold} strokeWidth="4" strokeLinecap="round" strokeDasharray={`${c * Math.min(1, value)} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} className="transition-[stroke-dasharray] duration-700" />
      {done && (
        <path d={`M${size * 0.32} ${size * 0.52} l${size * 0.12} ${size * 0.12} l${size * 0.24} -${size * 0.26}`} fill="none" stroke={CROWN.mint} strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
      )}
    </svg>
  );
}

/**
 * Lagos Life's home "today" row: the tournament, today's missions, the weekly league and the Crown of Lagos as one swipeable row of
 * small tiles (they used to be four tall cards in a stack). Each opens its detail: missions in a sheet, the rest on their pages.
 */
export function LagosToday() {
  const now = useNow(1000);
  const missions = useLagosMissions(true);
  const league = useLagosLeague(true);
  const crown = useLagosCrown(true);
  const [tournament, setTournament] = useState<TournamentView | null>(null);
  const gbedu = useGbedu(true);
  const [missionsOpen, setMissionsOpen] = useState(false);
  const row = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);

  useEffect(() => {
    let live = true;
    const load = () =>
      gameApi
        .tournament()
        // Only one that's coming up or on: a finished (or called-off) one leaves the row until the next is set; its results stay on /tournament.
        .then((v) => live && setTournament(v && !["cancelled", "finished", "finishing"].includes(v.phase) ? v : null))
        .catch(() => undefined);
    load();
    const t = setInterval(load, 60_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, []);

  const tiles: { key: string; node: React.ReactNode }[] = [];

  // Gbedu Hour: first while it's on (with a way straight to a real player), after the tournament while it's coming.
  const gbeduTile = (() => {
    if (!gbedu) return null;
    const g = gbeduAt(gbedu, now);
    return {
      key: "gbedu",
      node: (
        <Tile href="/play?people=1" label={g.on ? "Gbedu Hour is on: play a person" : `Gbedu Hour ${gbeduHours(gbedu)}`} accent={g.on ? CROWN.mint : "#ff8a5c"}>
          <div className="flex items-center gap-1.5 text-[11px] font-black uppercase tracking-[0.14em]" style={{ color: g.on ? CROWN.mint : "#ff8a5c" }}>
            {g.on && <span className="h-2 w-2 animate-pulse rounded-full" style={{ background: CROWN.mint }} aria-hidden />}
            Gbedu Hour {g.on ? "· live" : ""}
          </div>
          <div className="mt-1 flex items-center gap-2">
            <span className="text-3xl" aria-hidden>
              🥁
            </span>
            <div className="min-w-0">
              <div className="text-[15px] font-black text-cream">×{gbedu.view.multiplier} Round Points</div>
              <div className="text-[12px] font-bold text-cream/80">Games against people</div>
            </div>
          </div>
          <div className="mt-auto flex items-center justify-between">
            <span className="text-[12px] font-bold text-cream/80" role="timer">
              {g.on ? `${clock(g.ms)} left` : `${gbeduHours(gbedu)} · in ${clock(g.ms)}`}
            </span>
            {g.on && (
              <span className="rounded-full px-3 py-1 text-[12px] font-black text-ink" style={{ background: CROWN.mint }}>
                Play
              </span>
            )}
          </div>
        </Tile>
      ),
    };
  })();
  if (gbeduTile && gbeduAt(gbedu!, now).on) tiles.push(gbeduTile);

  if (tournament) {
    const t = tournament;
    const line = t.phase === "running" ? `Live · ${clock(Date.parse(t.endsAt) - now)} left` : t.phase === "finished" || t.phase === "finishing" ? "Finished · see who won" : `Starts in ${clock(Date.parse(t.startsAt) - now)}`;
    tiles.push({
      key: "tournament",
      node: (
        <Tile href="/tournament" label={`Tournament: ${t.name}`} accent={t.phase === "running" ? CROWN.mint : CROWN.gold}>
          <div className="flex items-center gap-1.5 text-[11px] font-black uppercase tracking-[0.14em]" style={{ color: t.phase === "running" ? CROWN.mint : CROWN.gold }}>
            {t.phase === "running" && <span className="h-2 w-2 animate-pulse rounded-full" style={{ background: CROWN.mint }} aria-hidden />}
            Tournament
          </div>
          <div className="mt-1 line-clamp-1 text-[15px] font-black text-cream">{t.name}</div>
          <div className="text-[12px] font-bold text-cream/80" role="timer">
            {line}
          </div>
          <div className="mt-auto flex items-center justify-between">
            <span className="flex items-center gap-1 text-[13px] font-black" style={{ color: CROWN.gold }}>
              <Coin size="sm" /> {fmtInt(t.pot)} in prizes
            </span>
            <span className="rounded-full px-3 py-1 text-[12px] font-black text-ink" style={{ background: CROWN.gold }}>
              {t.me?.entered ? "Open" : t.phase === "finished" ? "View" : "Enter"}
            </span>
          </div>
        </Tile>
      ),
    });
  }

  if (gbeduTile && !gbeduAt(gbedu!, now).on) tiles.push(gbeduTile);

  if (missions && !missions.allDone) {
    const done = missions.missions.filter((m) => m.done).length;
    tiles.push({
      key: "missions",
      node: (
        <Tile onClick={() => setMissionsOpen(true)} label={`Daily missions: ${done} of 3 done`} accent={CROWN.mint}>
          <div className="text-[11px] font-black uppercase tracking-[0.14em]" style={{ color: CROWN.mint }}>
            Daily missions
          </div>
          <div className="mt-2 flex items-center gap-2">
            {missions.missions.map((m) => (
              <Ring key={m.id} value={m.progress / Math.max(1, m.target)} done={m.done} />
            ))}
            <span className="heading ml-auto text-2xl tabular-nums" style={{ color: CROWN.gold }}>
              {done}/3
            </span>
          </div>
          <div className="mt-auto flex items-center justify-between text-[12px] font-bold text-cream/80">
            <span className="flex items-center gap-1">
              All 3: <Coin size="sm" /> +{missions.allDoneCoins}
            </span>
            <span>New in {timeLeft(missions.resetsAt, now)}</span>
          </div>
        </Tile>
      ),
    });
  }

  if (league?.me) {
    const me = league.me;
    tiles.push({
      key: "league",
      node: (
        <Tile href="/league" label={`${league.league} League, rank ${me.rank}`}>
          <div className="text-[11px] font-black uppercase tracking-[0.14em]" style={{ color: CROWN.gold }}>
            Weekly league
          </div>
          <div className="mt-1 flex items-center gap-2">
            <LeagueBadge tier={league.tier} size={40} />
            <div className="min-w-0">
              <div className="truncate text-[15px] font-black text-cream">{league.league} League</div>
              <div className="text-[12px] font-bold text-cream/80">{fmtInt(me.points)} points</div>
            </div>
            <span className="heading ml-auto text-3xl" style={{ color: me.zone === "up" ? CROWN.mint : me.zone === "down" ? "#ff8a5c" : CROWN.gold }}>
              #{me.rank}
            </span>
          </div>
          <div className="mt-auto text-[12px] font-bold text-cream/70">
            {me.zone === "up" ? "Going up on Sunday!" : me.zone === "down" ? "In the drop zone: play to climb" : `Top ${league.promoteTop} go up`} · {timeLeft(league.endsAt, now)} left
          </div>
        </Tile>
      ),
    });
  }

  if (crown?.prize) {
    const art = contentUrl(crown.prize.art);
    tiles.push({
      key: "crown",
      node: (
        <Tile href="/leaderboard?tab=lagos" label={`Crown of Lagos: win ${crown.prize.name}`}>
          <div className="text-[11px] font-black uppercase tracking-[0.14em]" style={{ color: CROWN.gold }}>
            Crown of Lagos
          </div>
          <div className="mt-1 flex items-center gap-2">
            {art ? <img src={art} alt="" className="h-11 w-11 rounded-xl object-cover" /> : <CrownMark size={34} />}
            <div className="min-w-0">
              <div className="truncate text-[15px] font-black text-cream">Win {crown.prize.name}</div>
              <div className="text-[12px] font-bold text-cream/80">{crown.me ? `You're #${crown.me.rank}` : "Play people to enter"}</div>
            </div>
          </div>
          <div className="mt-auto text-[12px] font-bold text-cream/70">#1 this week takes it · {timeLeft(crown.endsAt, now)} left</div>
        </Tile>
      ),
    });
  }

  if (tiles.length === 0) return null;

  const onScroll = () => {
    const el = row.current;
    if (!el) return;
    const w = (el.firstElementChild as HTMLElement | null)?.offsetWidth ?? el.clientWidth;
    setActive(Math.round(el.scrollLeft / (w + 10)));
  };

  return (
    <section className="mt-4" aria-label="Today">
      <div ref={row} onScroll={onScroll} className="scrollbar-none -mx-4 flex snap-x snap-mandatory scroll-px-4 gap-2.5 overflow-x-auto px-4 pb-2">
        {tiles.map((t) => (
          <Fragment key={t.key}>{t.node}</Fragment>
        ))}
      </div>
      {tiles.length > 1 && (
        <div className="mt-1 flex justify-center gap-1.5" aria-hidden>
          {tiles.map((t, i) => (
            <span key={t.key} className={`h-1.5 rounded-full transition-all ${i === Math.min(active, tiles.length - 1) ? "w-5" : "w-1.5"}`} style={{ background: i === Math.min(active, tiles.length - 1) ? CROWN.gold : "rgba(255,255,255,.2)" }} />
          ))}
        </div>
      )}
      <Modal open={missionsOpen} onClose={() => setMissionsOpen(false)} title={<h2 className="title-3d text-2xl">Today&apos;s missions</h2>}>
        <div className="-mt-4">
          <LagosMissionsCard />
        </div>
      </Modal>
    </section>
  );
}

/**
 * Who's online, as a row of faces (friends first): tap one for their card and a Challenge (or Watch, when they're in a game). Replaces
 * the two long lists of full-width rows on Lagos Life's home.
 */
export function LagosOnline({
  online,
  friends,
  total,
  me,
  onChallenge,
  sent,
  busy,
}: {
  online: PresenceView[] | null;
  friends: PresenceView[] | null;
  total: number;
  me?: string;
  onChallenge: (p: PresenceView) => void;
  sent: Record<string, string>;
  busy: string | null;
}) {
  const [picked, setPicked] = useState<PresenceView | null>(null);
  const friendIds = new Set((friends ?? []).map((f) => f.playerId));
  const people = [...(friends ?? []), ...(online ?? []).filter((p) => !friendIds.has(p.playerId))].filter((p) => p.playerId !== me && p.status !== "Offline");
  const live = picked ? (people.find((p) => p.playerId === picked.playerId) ?? picked) : null;
  if (!online) return null;

  return (
    <section className="mt-5" aria-label="Online now">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="heading flex items-center gap-2 text-lg tracking-wide">
          ONLINE NOW
          <span className="chip !py-0.5 !text-green-glow">
            <span className="h-2 w-2 rounded-full bg-green-glow shadow-[0_0_6px_var(--color-green-glow)]" aria-hidden /> {Math.max(total - 1, people.length)}
          </span>
        </h2>
        <Link href="/players" className="text-xs font-black text-green-glow">
          See all ›
        </Link>
      </div>
      {people.length === 0 ? (
        <p className="panel flat p-3 text-sm font-bold text-cream/70">Nobody else is online right now. Play the computer, or share a room code with a friend.</p>
      ) : (
        <ul className="scrollbar-none -mx-4 flex gap-3 overflow-x-auto px-4 pb-1 pt-2">
          {people.slice(0, 24).map((p) => {
            const playing = p.status === "InMatch" || p.status === "Spectating";
            return (
              <li key={p.playerId} className="shrink-0">
                <button
                  type="button"
                  className="flex w-16 flex-col items-center gap-1 transition active:scale-95"
                  onClick={() => {
                    sfx("select");
                    setPicked(p);
                  }}
                  aria-label={`${p.displayName}, ${playing ? "in a game" : "online"}`}
                >
                  <span className="relative">
                    <span className={`block rounded-full p-[2px] ${friendIds.has(p.playerId) ? "bg-gradient-to-b from-yellow to-yellow-deep" : playing ? "bg-yellow/40" : "bg-white/10"}`}>
                      <Avatar id={p.avatarId} name={p.displayName} size={54} />
                    </span>
                    <span className={`absolute bottom-0.5 right-0.5 h-3.5 w-3.5 rounded-full border-2 border-ink-deep ${(STATUS_LOOK[p.status] ?? STATUS_LOOK.Online).dot}`} aria-hidden />
                    {playing && <span className="absolute -top-1 left-1/2 -translate-x-1/2 rounded-full bg-yellow px-1.5 text-[9px] font-black text-ink">LIVE</span>}
                  </span>
                  <span className="w-full truncate text-center text-[11px] font-black text-cream/90">{p.displayName}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <Modal open={!!live} onClose={() => setPicked(null)} title={live ? <h2 className="title-3d text-2xl">{live.displayName}</h2> : null}>
        {live && (
          <div className="text-center">
            <div className="flex justify-center">
              <Avatar id={live.avatarId} name={live.displayName} size={84} />
            </div>
            <p className="mt-2 text-sm font-bold text-cream/85">
              Level {live.level} · {live.wins}W {live.losses}L{live.username ? ` · @${live.username}` : ""}
            </p>
            {live.status === "InMatch" || live.status === "Spectating" ? (
              <>
                <p className="mt-2 text-sm font-black text-yellow">
                  In a game{live.playingWith?.length ? ` with ${live.playingWith.map((x) => x.displayName).join(", ")}` : ""}
                </p>
                {live.matchId && (
                  <Link href={`/match/${live.matchId}`} className="btn3d dark mt-4 w-full" data-sfx="open">
                    👀 Watch the game
                  </Link>
                )}
              </>
            ) : (
              <button className="btn3d yellow mt-4 w-full" disabled={busy === live.playerId || !!sent[live.playerId]} aria-busy={busy === live.playerId} onClick={() => onChallenge(live)} data-sfx="none">
                {busy === live.playerId ? "Sending…" : sent[live.playerId] ? sent[live.playerId] : "⚔️ Challenge to a 1v1"}
              </button>
            )}
            <Link href="/players" className="mt-3 block text-xs font-black text-green-glow">
              See everyone online ›
            </Link>
          </div>
        )}
      </Modal>
    </section>
  );
}
