"use client";

/* eslint-disable @next/next/no-img-element */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Avatar } from "@/components/Avatar";
import { Coin } from "@/components/Coin";
import { useConfirm } from "@/components/ConfirmSheet";
import { LL, LL_PANEL, LagosLifeBand, LagosLifeMark } from "@/components/LagosLifeBrand";
import { Shell, TopBar } from "@/components/Shell";
import { contentUrl, gameApi } from "@/lib/game-api";
import { fmtInt } from "@/lib/format";
import { ApiError } from "@/lib/http";
import { useLobbyEvents, type LobbyTopic } from "@/lib/realtime";
import { useSession } from "@/lib/session";
import { sfx } from "@/lib/sound";
import type { TournamentChatMessage, TournamentView } from "@/lib/types";
import { useInVatar } from "@/lib/vatar";

const TOPIC: LobbyTopic[] = ["tournament"];
/** The page also reloads now and then, in case a push was missed (and to tell the server this player is still waiting for a game). */
const RELOAD_MS = 8_000;

const clock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}:${String(s % 60).padStart(2, "0")}`;
};
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;

/**
 * The Lagos Life tournament: an arena of quick random 1v1s for its minutes. Enter for Game Coins, tap "Find my next game" to be paired,
 * a win is 3 points and a draw 1; the top three share the pot, the winner also takes the prize character, and the top three get Round
 * Points for the league. Its chat is small on purpose: entrants only, one message every 30 seconds, and messages fade after two minutes.
 */
export default function TournamentPage() {
  const router = useRouter();
  const vatar = useInVatar();
  const me = useSession((s) => s.player);
  const [view, setView] = useState<TournamentView | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [offset, setOffset] = useState(0);
  const [confirmSheet, askConfirm] = useConfirm();

  const load = useCallback(async () => {
    try {
      const v = await gameApi.tournament();
      setView(v ?? null);
      if (v) setOffset(Date.parse(v.serverTime) - Date.now());
    } catch {
      setView((cur) => cur ?? null);
    }
  }, []);

  useEffect(() => {
    if (!me) return;
    queueMicrotask(() => void load());
    const t = setInterval(() => void load(), RELOAD_MS);
    return () => clearInterval(t);
  }, [me, load]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  useLobbyEvents((type, payload) => {
    if (type === "TournamentUpdated") void load();
    if (type === "TournamentChat") {
      const { tournamentId, message } = payload as { tournamentId: string; message: TournamentChatMessage };
      setView((cur) => (cur && cur.id === tournamentId && !cur.chat.some((m) => m.id === message.id) ? { ...cur, chat: [...cur.chat, message] } : cur));
    }
  }, TOPIC);

  // Paired while waiting on this page: straight to the table.
  const opened = useRef<string | null>(null);
  useEffect(() => {
    const id = view?.me?.matchId;
    if (id && view?.phase === "running" && opened.current !== id && view.me?.entered) {
      opened.current = id;
      sfx("open");
      router.push(`/match/${id}`);
    }
  }, [view, router]);

  const serverNow = now + offset;

  async function run(fn: () => Promise<TournamentView>) {
    setBusy(true);
    setError(null);
    try {
      setView(await fn());
    } catch (e) {
      sfx("error");
      setError(e instanceof ApiError && e.code === "INSUFFICIENT_CREDITS" ? "You don't have enough coins to enter. Top up in the shop." : e instanceof Error ? e.message : "That didn't work.");
    } finally {
      setBusy(false);
    }
  }

  async function enter(t: TournamentView) {
    const ok =
      t.entryFee === 0 ||
      (await askConfirm({ title: `Enter ${t.name}?`, message: `${fmtInt(t.entryFee)} Game Coins go into the pot. The top three share it.`, confirm: `Enter for ${fmtInt(t.entryFee)}`, cancel: "Not now" }));
    if (!ok) return;
    await run(() => gameApi.joinTournament(t.id));
    sfx("coin");
  }

  if (!vatar)
    return (
      <Shell hud>
        <TopBar title="Tournament" back="/" />
        <p className="panel mt-4 p-5 text-center text-sm font-bold text-cream/85">Tournaments are played in Lagos Life. Open After Round 1 from Lagos Life to join one.</p>
      </Shell>
    );

  if (view === undefined)
    return (
      <Shell hud>
        <TopBar title="Tournament" back="/" />
        <div className="mt-4 h-48 animate-pulse rounded-3xl bg-white/5" aria-hidden />
      </Shell>
    );

  if (view === null)
    return (
      <Shell hud>
        <TopBar title="Tournament" back="/" />
        <p className="panel mt-4 p-5 text-center text-sm font-bold text-cream/85">No tournament right now. The next one is announced here.</p>
      </Shell>
    );

  const t = view;
  const mine = t.me;
  const phaseLine =
    t.phase === "upcoming"
      ? `Entries open in ${clock(Date.parse(t.opensAt) - serverNow)}`
      : t.phase === "registration"
        ? `Starts in ${clock(Date.parse(t.startsAt) - serverNow)}`
        : t.phase === "running"
          ? `Live · ends in ${clock(Date.parse(t.endsAt) - serverNow)}`
          : t.phase === "finishing"
            ? "Time's up · last games finishing"
            : t.phase === "finished"
              ? "Finished"
              : "Called off";

  return (
    <Shell hud>
      <TopBar title="Tournament" back="/" />
      {confirmSheet}

      <section className="relative mt-3 overflow-hidden rounded-3xl" style={LL_PANEL} aria-label={t.name}>
        <LagosLifeBand />
        <div className="p-4">
          <div className="flex items-center gap-2">
            <LagosLifeMark size={20} />
            <div className="min-w-0 flex-1">
              <h1 className="heading truncate text-xl" style={{ color: LL.gold }}>
                {t.name}
              </h1>
              <p className={`text-xs font-black ${t.phase === "running" ? "text-green-glow" : "text-cream/80"}`} role="timer">
                {phaseLine}
              </p>
            </div>
            <span className="chip !py-0.5">{t.entrants} in</span>
          </div>

          <div className="mt-3 grid grid-cols-3 gap-2 text-center">
            {t.prizes.slice(0, 3).map((p, i) => (
              <div key={i} className="rounded-2xl bg-black/30 px-2 py-2">
                <div className="text-lg" aria-hidden>
                  {["🥇", "🥈", "🥉"][i]}
                </div>
                <div className="flex items-center justify-center gap-1 text-sm font-black text-cream">
                  <Coin size="sm" /> {fmtInt(p)}
                </div>
                {t.leaderboardBonus[i] ? <div className="text-[10px] font-black text-muted">+{fmtInt(t.leaderboardBonus[i])} RP</div> : null}
              </div>
            ))}
          </div>

          {t.prizeCharacter && (
            <div className="mt-2 flex items-center gap-3 rounded-2xl bg-gradient-to-r from-[#3a2a06] to-black/30 p-2">
              {t.prizeCharacter.assetUrl ? <img src={contentUrl(t.prizeCharacter.assetUrl) ?? undefined} alt="" className="h-14 w-14 shrink-0 object-contain" /> : <span className="text-3xl">🎁</span>}
              <div className="min-w-0">
                <div className="text-[11px] font-black uppercase tracking-wider" style={{ color: LL.gold }}>
                  Winner also gets
                </div>
                <div className="truncate text-sm font-black text-cream">{t.prizeCharacter.name}</div>
                <div className="line-clamp-2 text-[11px] text-muted">{t.prizeCharacter.description}</div>
              </div>
            </div>
          )}

          <p className="mt-2 text-center text-[11px] font-bold text-muted">
            Entry {t.entryFee > 0 ? `${fmtInt(t.entryFee)} coins` : "free"} · pot {fmtInt(t.pot)}
            {t.bonusPrize ? ` (incl. ${fmtInt(t.bonusPrize)} bonus)` : ""} · random 1v1s, first to {t.scoreTarget}, {t.matchMinutes}-min clock · win {t.winPoints} pts, draw {t.drawPoints}
          </p>

          <div className="mt-3">
            {t.phase === "cancelled" ? (
              <p className="rounded-2xl bg-coral/15 px-3 py-2 text-center text-sm font-bold text-coral">{t.cancelReason ?? "This tournament was called off. Entry fees were refunded."}</p>
            ) : t.phase === "finished" ? (
              mine?.place ? (
                <p className="rounded-2xl bg-green/25 px-3 py-2 text-center text-sm font-black text-green-glow">
                  You finished {ordinal(mine.place)}
                  {mine.prize > 0 ? ` and won ${fmtInt(mine.prize)} coins` : ""}!
                </p>
              ) : (
                <p className="text-center text-sm font-bold text-cream/80">That&apos;s a wrap. See the final standings below.</p>
              )
            ) : !mine?.entered ? (
              mine?.canJoin ? (
                <button className="btn3d yellow w-full" disabled={busy} aria-busy={busy} onClick={() => void enter(t)}>
                  {t.entryFee > 0 ? <>Enter for <Coin size="sm" /> {fmtInt(t.entryFee)}</> : "Enter for free"}
                </button>
              ) : (
                <p className="text-center text-sm font-bold text-cream/80">{mine?.cannotJoinReason ?? "Entries are closed."}</p>
              )
            ) : t.phase === "running" ? (
              mine.matchId ? (
                <Link href={`/match/${mine.matchId}`} className="btn3d yellow w-full">
                  Back to your game
                </Link>
              ) : mine.ready ? (
                <div className="space-y-2 text-center">
                  <p className="anim-pulse text-sm font-black text-green-glow" role="status">
                    Finding you an opponent… keep this page open
                  </p>
                  <button className="btn btn-ghost w-full" disabled={busy} onClick={() => void run(() => gameApi.tournamentReady(t.id, false))}>
                    Take a break
                  </button>
                </div>
              ) : (
                <button className="btn3d yellow w-full" disabled={busy} aria-busy={busy} onClick={() => void run(() => gameApi.tournamentReady(t.id, true))}>
                  ⚔️ Find my next game
                </button>
              )
            ) : t.phase === "finishing" ? (
              <p className="text-center text-sm font-bold text-cream/80">Time&apos;s up. The last games are finishing; results in a moment.</p>
            ) : (
              <p className="rounded-2xl bg-green/20 px-3 py-2 text-center text-sm font-black text-green-glow">
                You&apos;re in! Come back when it starts{t.entrants < t.minPlayers ? ` (it needs ${t.minPlayers} players)` : ""}.
              </p>
            )}
            {error && (
              <p className="mt-2 rounded-xl bg-coral/15 px-3 py-2 text-center text-sm font-bold text-coral" role="alert">
                {error}
              </p>
            )}
          </div>
        </div>
      </section>

      <LiveGames view={t} me={me?.id} />

      {t.standings.length > 0 && (
        <section className="panel flat mt-3 p-3" aria-label="Standings">
          <h2 className="eyebrow mb-2">Standings</h2>
          <ol className="space-y-1">
            {t.standings.map((s) => (
              <li key={s.playerId} className={`flex items-center gap-2 rounded-xl px-2 py-1.5 ${s.playerId === me?.id ? "bg-yellow/15" : ""}`}>
                <span className="w-6 text-center text-sm font-black text-cream/80">{s.place ? ["🥇", "🥈", "🥉"][s.place - 1] ?? s.place : s.played > 0 ? s.rank : "–"}</span>
                <Avatar id={s.avatarId} name={s.displayName} size={28} />
                <span className="min-w-0 flex-1 truncate text-sm font-bold">
                  {s.playerId === me?.id ? "You" : s.displayName}
                  {s.inMatch && <span className="ml-1 text-[10px] font-black text-yellow">· playing</span>}
                </span>
                <span className="text-[11px] font-bold text-muted">
                  {s.wins}W {s.draws}D {s.losses}L
                </span>
                <span className="w-10 text-right text-sm font-black" style={{ color: LL.gold }}>
                  {s.points}
                </span>
              </li>
            ))}
          </ol>
        </section>
      )}

      <TournamentChatPanel view={t} serverNow={serverNow} onSent={(m) => setView((cur) => (cur && !cur.chat.some((x) => x.id === m.id) ? { ...cur, chat: [...cur.chat, m] } : cur))} />
    </Shell>
  );
}

/** The tournament's chat: newest at the bottom, messages fade out when they expire, and the box counts down to the next allowed message. */
function TournamentChatPanel({ view, serverNow, onSent }: { view: TournamentView; serverNow: number; onSent: (m: TournamentChatMessage) => void }) {
  const me = useSession((s) => s.player);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nextAt, setNextAt] = useState<number | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const live = view.chat.filter((m) => Date.parse(m.expiresAt) > serverNow);
  const serverNext = view.me?.chatAvailableAt ? Date.parse(view.me.chatAvailableAt) : null;
  const wait = Math.max(0, Math.max(nextAt ?? 0, serverNext ?? 0) - serverNow);

  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight, behavior: "smooth" });
  }, [live.length]);

  if (!view.me?.canChat && live.length === 0) return null;

  async function send() {
    const body = text.trim();
    if (!body || sending || wait > 0) return;
    setSending(true);
    setError(null);
    try {
      const m = await gameApi.tournamentChat(view.id, body);
      onSent(m);
      setText("");
      setNextAt(serverNow + view.chatCooldownSeconds * 1000);
    } catch (e) {
      sfx("error");
      const retry = e instanceof ApiError ? Number(e.retryAfterSeconds ?? e.extra?.retryAfterSeconds) : NaN;
      if (Number.isFinite(retry)) setNextAt(serverNow + retry * 1000);
      setError(e instanceof Error ? e.message : "Couldn't send that.");
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="panel flat mt-3 p-3" aria-label="Tournament chat">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="eyebrow">Chat</h2>
        <span className="text-[10px] font-bold text-muted">
          1 message every {view.chatCooldownSeconds}s · fades after {Math.round(view.chatTtlSeconds / 60)} min
        </span>
      </div>
      <ul ref={list} className="max-h-64 space-y-1.5 overflow-y-auto pr-1" aria-live="polite">
        {live.length === 0 && <li className="py-3 text-center text-xs text-muted">Quiet in here. Say hi!</li>}
        {live.map((m) => {
          const left = Date.parse(m.expiresAt) - serverNow;
          const fading = left < 20_000;
          return m.kind === "system" ? (
            <li key={m.id} className={`text-center text-[11px] font-black text-sky transition-opacity duration-1000 ${fading ? "opacity-40" : ""}`}>
              {m.text}
            </li>
          ) : (
            <li key={m.id} className={`flex items-start gap-2 transition-opacity duration-1000 ${fading ? "opacity-40" : ""}`}>
              <Avatar id={m.avatarId ?? "avatar-1"} name={m.displayName ?? "Player"} size={24} />
              <p className="min-w-0 flex-1 rounded-2xl bg-black/30 px-2.5 py-1.5 text-sm">
                <span className={`mr-1 text-[11px] font-black ${m.playerId === me?.id ? "text-yellow" : "text-green-glow"}`}>{m.playerId === me?.id ? "You" : m.displayName}</span>
                <span className="break-words text-cream">{m.text}</span>
              </p>
            </li>
          );
        })}
      </ul>
      {view.me?.canChat ? (
        <form
          className="mt-2 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <label className="sr-only" htmlFor="tournament-chat">
            Message
          </label>
          <input
            id="tournament-chat"
            value={text}
            onChange={(e) => setText(e.target.value.slice(0, view.chatMaxLength))}
            maxLength={view.chatMaxLength}
            placeholder={wait > 0 ? `Next message in ${Math.ceil(wait / 1000)}s` : "Say something (no links)"}
            disabled={wait > 0}
            className="min-h-11 min-w-0 flex-1 rounded-xl bg-ink-deep px-3 text-sm text-soft outline-none ring-green focus:ring-2"
          />
          <button type="submit" className="btn3d sm blue" disabled={sending || wait > 0 || !text.trim()}>
            {wait > 0 ? `${Math.ceil(wait / 1000)}s` : "Send"}
          </button>
        </form>
      ) : (
        <p className="mt-2 text-center text-[11px] text-muted">Enter the tournament to chat.</p>
      )}
      {error && <p className="mt-1 text-center text-xs font-bold text-coral">{error}</p>}
    </section>
  );
}

/**
 * The tournament games being played right now, one row each, with Watch. Watching is only watching: a watcher has no seat at the
 * table and scores nothing.
 */
function LiveGames({ view, me }: { view: TournamentView; me?: string }) {
  const games = new Map<string, TournamentView["standings"]>();
  for (const s of view.standings) {
    if (!s.matchId) continue;
    games.set(s.matchId, [...(games.get(s.matchId) ?? []), s]);
  }
  if (games.size === 0) return null;
  return (
    <section className="panel flat mt-3 p-3" aria-label="Live games">
      <h2 className="eyebrow mb-2 flex items-center gap-1.5">
        <span className="h-2 w-2 animate-pulse rounded-full bg-green-glow" aria-hidden /> Live games
      </h2>
      <ul className="space-y-1.5">
        {[...games.entries()].map(([matchId, players]) => {
          const mine = players.some((p) => p.playerId === me);
          return (
            <li key={matchId} className="flex items-center gap-2 rounded-xl bg-black/25 px-2 py-1.5">
              <span className="flex -space-x-2">
                {players.slice(0, 2).map((p) => (
                  <span key={p.playerId} className="rounded-full ring-2 ring-ink-deep">
                    <Avatar id={p.avatarId} name={p.displayName} size={26} />
                  </span>
                ))}
              </span>
              <span className="min-w-0 flex-1 truncate text-sm font-bold">{players.map((p) => (p.playerId === me ? "You" : p.displayName)).join(" vs ")}</span>
              <Link href={`/match/${matchId}`} className="btn3d dark sm !min-h-8 !px-3 !text-xs" data-sfx="open">
                {mine ? "Back to it" : "👀 Watch"}
              </Link>
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-center text-[10px] font-bold text-muted">Watching is just watching: no points for watchers.</p>
    </section>
  );
}
