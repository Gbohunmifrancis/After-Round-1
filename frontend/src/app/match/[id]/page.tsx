"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { use, useEffect, useMemo, useRef, useState } from "react";
import { AuctionSheet } from "@/components/AuctionSheet";
import { promptSignUp } from "@/components/Guest";
import { Avatar } from "@/components/Avatar";
import { Countdown } from "@/components/Countdown";
import { FingerPicker } from "@/components/FingerPicker";
import { Icon } from "@/components/Icon";
import { NumberWheel } from "@/components/NumberWheel";
import { PowerBadges, ThirdEyePanel, powerLook } from "@/components/Powers";
import { ResultScreen } from "@/components/ResultScreen";
import { RevealBoard } from "@/components/RevealBoard";
import { Shell, SoundToggles } from "@/components/Shell";
import { SlapDuel, preloadDuelArt } from "@/components/SlapDuel";
import { OracleToggle, StoryMatchHeader, tauntFor, useOracle, useStoryContext } from "@/components/story/MatchStory";
import { OracleWhisper, whisperNotes } from "@/components/story/OracleWhisper";
import { SpeechBubble } from "@/components/story/SpeechBubble";
import { StoryResult } from "@/components/story/StoryResult";
import { refreshBalance } from "@/lib/api";
import { playerColors } from "@/lib/assets";
import { copy } from "@/lib/copy";
import { useMatch, type PlayerEscapedPayload, type PowerUsedPayload } from "@/lib/realtime";
import { sfx } from "@/lib/sound";
import { useIsGuest, usePrefs, useSession } from "@/lib/session";
import type { GameEvent, MatchPlayerView, MatchView, PowerUseView } from "@/lib/types";
import type { TableReveal, TableSeat } from "@/three/TableScene";
import type { RevealStage, TablePhase } from "@/three/TableWorld";

const TableScene = dynamic(() => import("@/three/TableScene").then((m) => m.TableScene), {
  ssr: false,
  loading: () => <div className="mx-auto aspect-[1/1.02] w-full max-w-[460px] animate-pulse rounded-full bg-wood/20" />,
});

const phaseSeconds: Record<string, number> = { Lobby: 4, TargetSelection: 20, FingerSelection: 15, Reveal: 7, SlapDuel: 4 };

interface TableNote {
  id: number;
  tone: "power" | "escape";
  icon: string;
  text: string;
}

const powerKey = (p: { round: number; playerId: string; power: string; detail: string }) => `${p.round}|${p.playerId}|${p.power}|${p.detail}`;

/**
 * Table announcements: every diabolical power used (powers are never secret) and every escape. Socket events toast at
 * once; the shared view's powerLog / escapeOrder backfill anything missed (polling, reconnects), deduplicated.
 */
function useTableNotes(match: MatchView | null, me: string, subscribe: (fn: (evt: GameEvent) => void) => () => void) {
  const [notes, setNotes] = useState<TableNote[]>([]);
  const seen = useRef<{ matchId: string | null; powers: Map<string, number>; escapes: Set<string>; primed: boolean }>({ matchId: null, powers: new Map(), escapes: new Set(), primed: false });
  const counter = useRef(0);
  const matchRef = useRef(match);
  useEffect(() => {
    matchRef.current = match;
  });

  const name = (id: string) => (id === me ? "You" : (matchRef.current?.players.find((p) => p.playerId === id)?.displayName ?? "Someone"));
  const push = useRef<(n: Omit<TableNote, "id">) => void>(() => undefined);
  useEffect(() => {
    push.current = (n) => {
      const id = ++counter.current;
      setNotes((list) => [...list.slice(-3), { ...n, id }]);
      setTimeout(() => setNotes((list) => list.filter((x) => x.id !== id)), 4200);
    };
  });
  const sayPower = useRef<(p: { playerId: string; power: string; name: string; detail: string }) => void>(() => undefined);
  useEffect(() => {
    sayPower.current = (p) => {
      sfx("power");
      const mine = p.playerId === me;
      // "peeked at <your name>'s finger" reads "peeked at your finger" on your screen.
      const myName = matchRef.current?.players.find((x) => x.playerId === me)?.displayName;
      const detail = myName ? p.detail.split(`${myName}'s`).join("your") : p.detail;
      push.current({ tone: "power", icon: powerLook(p.power).icon, text: `${name(p.playerId)} used ${p.name}: ${mine ? detail.replace(/\btheir\b/g, "your") : detail}` });
    };
  });
  const sayEscape = useRef<(id: string, placement?: number) => void>(() => undefined);
  useEffect(() => {
    sayEscape.current = (id, placement) => {
      push.current({ tone: "escape", icon: "🏃🏾", text: id === me ? `You escaped${placement ? ` in place ${placement}` : ""}! Watch the rest.` : `${name(id)} escaped${placement ? ` · place ${placement}` : ""}!` });
    };
  });

  useEffect(
    () =>
      subscribe((evt) => {
        const st = seen.current;
        if (evt.type === "PowerUsed") {
          const p = evt.payload as PowerUsedPayload;
          const key = powerKey({ round: evt.roundIndex, playerId: p.playerId, power: p.power, detail: p.detail });
          st.powers.set(key, (st.powers.get(key) ?? 0) + 1);
          sayPower.current(p);
        } else if (evt.type === "PlayerEscaped") {
          const p = evt.payload as PlayerEscapedPayload;
          if (st.escapes.has(p.playerId)) return;
          st.escapes.add(p.playerId);
          sayEscape.current(p.playerId, p.placement);
        }
      }),
    [subscribe],
  );

  useEffect(() => {
    if (!match) return;
    const st = seen.current;
    if (st.matchId !== match.matchId) seen.current = { matchId: match.matchId, powers: new Map(), escapes: new Set(), primed: false };
    const s = seen.current;
    const counts = new Map<string, { n: number; use: PowerUseView }>();
    for (const u of match.powerLog ?? []) {
      const key = powerKey(u);
      counts.set(key, { n: (counts.get(key)?.n ?? 0) + 1, use: u });
    }
    for (const [key, { n, use }] of counts) {
      const had = s.powers.get(key) ?? 0;
      if (n > had) {
        s.powers.set(key, n);
        if (s.primed) for (let i = had; i < n; i++) sayPower.current(use);
      }
    }
    (match.escapeOrder ?? []).forEach((id, i) => {
      if (s.escapes.has(id)) return;
      s.escapes.add(id);
      if (s.primed) sayEscape.current(id, i + 1);
    });
    s.primed = true;
  }, [match]);

  return notes;
}

/** Plays a tick each second in the last five seconds of a selection phase. */
function useCountdownTicks(deadline: string | null | undefined, serverOffset: number, active: boolean) {
  const last = useRef<number | null>(null);
  useEffect(() => {
    if (!deadline || !active) return;
    const id = setInterval(() => {
      const left = Math.ceil((Date.parse(deadline) - (Date.now() + serverOffset)) / 1000);
      if (left !== last.current && left > 0 && left <= 5) sfx(left <= 3 ? "tickUrgent" : "tick");
      last.current = left;
    }, 200);
    return () => clearInterval(id);
  }, [deadline, serverOffset, active]);
}

export default function MatchPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const me = useSession((s) => s.player);
  const balance = useSession((s) => s.balance);
  const guest = useIsGuest();
  const reducedMotion = usePrefs((s) => s.reducedMotion);
  const ctl = useMatch(me ? id : null);
  const { match, mine } = ctl;
  const [toast, setToast] = useState<string | null>(null);
  const [pending, setPending] = useState<{ key: string; target?: number | null; finger?: number | null; auctionOpen?: boolean; auctionTarget?: number | null }>({ key: "" });
  const [revealUi, setRevealUi] = useState<{ key: string | null; stage: RevealStage | null; running: number }>({ key: null, stage: null, running: 0 });

  const myId = me?.id ?? "";
  const myPlayer = match?.players.find((p) => p.playerId === myId);
  const spectator = !!match && !myPlayer;
  const elimination = match?.format === "Elimination";
  // Escaped (elimination) or out of the table: you watch the rest and cannot act.
  const escaped = !!myPlayer?.escaped || !!mine?.spectating;
  const watching = spectator || escaped || (!!myPlayer && !myPlayer.active);
  const notes = useTableNotes(match, myId, ctl.subscribe);
  // Story levels (match.story) and the optional Oracle in normal non-ranked matches.
  const storyCtx = useStoryContext(match?.story?.levelId);
  const oracle = useOracle(match, mine, ctl.refresh, setToast);
  // Level-up celebrations wait until the story result scenes are over.
  const [storySettled, setStorySettled] = useState<string | null>(null);
  const [peekBusy, setPeekBusy] = useState(false);
  // The duel overlay stays up after the last slap until its result has been seen.
  const [duel, setDuel] = useState<{ matchId: string | null; seen: boolean; done: boolean }>({ matchId: null, seen: false, done: false });
  const duelState = duel.matchId === (match?.matchId ?? null) ? duel : { matchId: match?.matchId ?? null, seen: false, done: false };
  if (match?.phase === "SlapDuel" && !duelState.seen) setDuel({ ...duelState, seen: true });

  const phaseKey = `${match?.roundIndex ?? 0}:${match?.phase ?? ""}`;
  const live = pending.key === phaseKey ? pending : { key: phaseKey };
  const patch = (next: Partial<typeof live>) => setPending((prev) => ({ ...(prev.key === phaseKey ? prev : { key: phaseKey }), ...next, key: phaseKey }));

  useEffect(() => {
    if (match?.phase === "Reveal" || match?.phase === "Completed" || match?.phase === "Abandoned" || match?.phase === "FingerSelection" || match?.phase === "SlapDuel") refreshBalance().catch(() => undefined);
  }, [match?.phase]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(t);
  }, [toast]);
  useEffect(() => {
    if (match?.rematchMatchId && match.phase !== "Completed" && match.phase !== "Abandoned") router.replace(`/match/${match.rematchMatchId}`);
  }, [match?.rematchMatchId, match?.phase, router]);

  const slapDuelOn = !!match && match.slapDuel !== "Off";
  useEffect(() => {
    if (slapDuelOn) preloadDuelArt();
  }, [slapDuelOn]);

  const selecting = match?.phase === "TargetSelection" || match?.phase === "FingerSelection";
  useCountdownTicks(match?.phaseDeadline, ctl.serverOffset, !!selecting && !watching);

  const inAuction = useMemo(() => new Set(match?.auctions.filter((a) => a.status === "Open" && a.bidCount > 0).map((a) => a.target) ?? []), [match?.auctions]);
  const selectedTarget = mine?.target ?? live.target ?? null;
  const selectedFinger = mine?.finger ?? live.finger ?? null;
  // Lock state comes from the authoritative shared view, never from a possibly stale private snapshot.
  const targetLocked = !!match?.targetLocked.includes(myId);
  const fingerLocked = !!match?.fingerLocked.includes(myId);

  const seats: TableSeat[] = useMemo(() => {
    if (!match) return [];
    const ordered = [...match.players.filter((p) => p.playerId === myId), ...match.players.filter((p) => p.playerId !== myId)].filter((p) => p.active);
    return ordered.map((p) => ({
      playerId: p.playerId,
      name: p.displayName,
      avatarId: p.avatarId,
      isBot: p.isBot,
      isMe: p.playerId === myId,
      skin: p.handSkin,
      locked: match.phase === "TargetSelection" ? match.targetLocked.includes(p.playerId) : match.fingerLocked.includes(p.playerId),
      color: playerColors[match.players.indexOf(p) % playerColors.length],
      score: p.score,
      target: match.phase === "TargetSelection" ? (p.playerId === myId ? selectedTarget : null) : match.selectedTargets[p.playerId] ?? null,
    }));
  }, [match, myId, selectedTarget]);

  const reveal: TableReveal | null = useMemo(() => {
    const r = match?.lastResult;
    if (!r || (match?.phase !== "Reveal" && match?.phase !== "Completed" && match?.phase !== "Abandoned")) return null;
    return {
      key: r.resultHash,
      fingers: Object.fromEntries(r.players.map((p) => [p.playerId, p.fingerValue])),
      winners: r.winners,
      rawTotal: r.rawTotal,
      transformedTotal: r.transformedTotal,
    };
  }, [match?.lastResult, match?.phase]);

  async function pickTarget(t: number) {
    if (targetLocked || watching) return;
    sfx("select", t);
    patch({ target: t });
    const r = await ctl.selectTarget(t);
    if (!r.ok) {
      sfx("error");
      patch({ target: null });
      setToast(r.message ?? "That number is not available.");
    }
  }
  async function pickFinger(v: number) {
    sfx("select", v + 3);
    patch({ finger: v });
    const r = await ctl.selectFinger(v);
    if (!r.ok) {
      sfx("error");
      patch({ finger: null });
      setToast(r.message ?? copy.noRepeat);
    }
  }
  async function lock() {
    const r = await ctl.lock();
    if (r.ok) sfx("lock");
    else {
      sfx("error");
      setToast(r.message ?? "Could not lock.");
    }
  }
  async function peek(playerId: string) {
    setPeekBusy(true);
    const r = await ctl.usePower("ThirdEye", playerId);
    setPeekBusy(false);
    if (!r.ok) {
      sfx("error");
      setToast(r.message ?? "The Third Eye stayed shut.");
    }
  }

  if (!me || !match) {
    return (
      <Shell nav={false}>
        <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
          <div className="h-14 w-14 animate-spin rounded-full border-4 border-white/10 border-t-yellow" aria-hidden />
          <p className="heading text-lg">{ctl.error ?? "Setting the table…"}</p>
          {ctl.error && (
            <Link href="/" className="btn3d dark">
              Back home
            </Link>
          )}
        </div>
      </Shell>
    );
  }

  const phase = match.phase;
  const showDuel = phase === "SlapDuel" || (phase === "Completed" && duelState.seen && !duelState.done && !!match.result?.duels?.length);
  const finished = (phase === "Completed" || phase === "Abandoned") && !showDuel;
  const tablePhase: TablePhase = phase === "Lobby" ? "lobby" : phase === "TargetSelection" ? "targets" : phase === "FingerSelection" ? "fingers" : phase === "Reveal" ? "reveal" : "done";
  const opponents = match.players.filter((p) => p.playerId !== myId);
  const activeCount = match.players.filter((p) => p.active).length;
  const stage = revealUi.key === reveal?.key ? revealUi.stage : null;
  const running = revealUi.key === reveal?.key ? revealUi.running : 0;
  const iWon = !!reveal && reveal.winners.includes(myId);
  const names = Object.fromEntries(match.players.map((p) => [p.playerId, p.displayName]));
  // Story taunts: after the count lands, the opponent has something to say.
  const taunt = match.story && phase === "Reveal" && stage === "done" ? tauntFor(match, myId, storyCtx?.script, match.story.levelId) : null;

  const myPowers = match.powersEnabled ? (myPlayer?.powers ?? []) : [];
  const thirdEye = myPowers.find((p) => p.kind === "ThirdEye");
  const boardMin = match.snapshot?.targetMin ?? match.targetMin ?? 1;
  const boardMax = match.snapshot?.targetMax ?? match.targetMax ?? 10;
  const rawBoard = boardMin === 0 || boardMax > 10;

  const banner =
    escaped && !finished
      ? { title: "You don escape!", sub: "You hit your number. Watch the rest fight for the last seat." }
      : phase === "Lobby"
      ? { title: "Get Ready!", sub: "Everybody gathers. Everybody chooses. Everybody drops." }
      : phase === "TargetSelection"
        ? { title: "Choose Your Number", sub: copy.pickHint }
        : phase === "FingerSelection"
          ? { title: "Lay Your Fingers", sub: "Choose 0 – 5. Your hand stays hidden until the drop." }
          : { title: "Otungbede!", sub: "All hands down!" };

  const center =
    phase === "TargetSelection" ? (
      <div className="flex flex-col items-center rounded-full bg-ink-deep/70 px-3 py-1.5 text-center shadow-lg backdrop-blur-sm">
        <span className="text-[9px] font-black uppercase tracking-[0.25em] text-muted">Your pick</span>
        <span className="title-3d digits gold text-3xl leading-none">{selectedTarget ?? "?"}</span>
      </div>
    ) : phase === "FingerSelection" ? (
      <div className="flex flex-col items-center rounded-full bg-ink-deep/70 px-3 py-1.5 text-center shadow-lg backdrop-blur-sm">
        <span className="text-[9px] font-black uppercase tracking-[0.25em] text-muted">Target</span>
        <span className="title-3d digits gold text-3xl leading-none">{mine?.target ?? match.selectedTargets[myId] ?? "?"}</span>
      </div>
    ) : phase === "Reveal" && reveal ? (
      <div className="flex flex-col items-center text-center">
        <span className="heading text-sm tracking-[0.2em] text-cream">TOTAL</span>
        <span key={running} className={`title-3d digits gold text-6xl leading-none ${stage && stage !== "done" ? "anim-pop" : ""}`}>
          {stage === null || stage === "ready" || stage === "set" ? "–" : stage === "done" ? reveal.rawTotal : running}
        </span>
        {stage === "done" && (
          <>
            {reveal.transformedTotal !== reveal.rawTotal && <span className="heading text-sm text-green-glow">counts as {reveal.transformedTotal}</span>}
            <span className={`anim-stamp mt-1 rounded-lg border-2 px-3 py-0.5 font-[family-name:var(--font-display)] text-xl ${iWon ? "border-green-glow bg-green/30 text-green-glow" : reveal.winners.length ? "border-coral bg-coral/20 text-coral" : "border-cream/50 bg-black/30 text-cream"}`}>
              {iWon ? "WIN" : reveal.winners.length ? "MISS" : "NOBODY"}
            </span>
          </>
        )}
      </div>
    ) : null;

  return (
    <Shell nav={false} className="!px-3" deferCelebrations={!finished || (!!match.result?.story && storySettled !== match.matchId)}>
      {/* Match HUD */}
      <header className="flex items-center justify-between gap-2">
        {match.story ? (
          <StoryMatchHeader match={match} level={storyCtx?.level ?? null} />
        ) : (
          <div className="wood-tile px-3 py-1.5">
            <div className="text-[9px] font-black uppercase tracking-[0.2em] text-cream/70">
              {match.mode === "OneVsOne" ? `First to ${match.scoreTarget}` : elimination ? `Elimination · ${activeCount} left` : `${match.maxRounds} rounds`}
            </div>
            <div className="heading text-lg leading-tight">
              Round {match.roundIndex || "–"}
              {match.maxRounds && !elimination ? <span className="text-cream/60"> of {match.maxRounds}</span> : null}
              <span className="text-cream/60"> · {boardMin}–{boardMax}</span>
            </div>
          </div>
        )}
        <div className="flex items-center gap-2">
          <span className={`chip ${ctl.status === "live" ? "!text-green-glow" : "!text-yellow"}`} title="Connection">
            <span className={`h-2 w-2 rounded-full ${ctl.status === "live" ? "bg-green-glow" : "bg-yellow"}`} />
            {ctl.status === "live" ? "Live" : "Syncing"}
          </span>
          <SoundToggles />
        </div>
      </header>

      {/* Scoreboard */}
      <section className="relative mt-3 flex items-center justify-between gap-2" aria-label="Scores">
        <ScoreCard player={myPlayer} label="You" me scoreTarget={match.scoreTarget} elimination={elimination} />
        <div className="flex shrink-0 flex-col items-center">
          {!finished && phase !== "Lobby" ? <Countdown deadline={match.phaseDeadline} serverOffset={ctl.serverOffset} total={phaseSeconds[phase] ?? 20} size={64} label={phase === "Reveal" ? "next" : "secs"} /> : <span className="heading text-xl text-muted">VS</span>}
        </div>
        <div className="flex min-w-0 flex-1 justify-end gap-1.5 overflow-x-auto px-1 pb-2 pt-2.5 scrollbar-none">
          {opponents.map((o) => (
            <ScoreCard key={o.playerId} player={o} label={o.displayName} scoreTarget={match.scoreTarget} compact={opponents.length > 1} elimination={elimination} powers={match.powersEnabled} />
          ))}
        </div>
        {taunt && (
          <div className="pointer-events-none absolute right-0 top-full z-30 mt-1 flex max-w-[78%] justify-end">
            <SpeechBubble key={match.lastResult?.resultHash} text={taunt.text} speaker={taunt.speaker} tail="top-right" />
          </div>
        )}
      </section>
      {myPowers.length > 0 && !finished && (
        <div className="mt-2 flex items-center justify-center gap-2">
          <span className="eyebrow !tracking-[0.16em]">Your powers</span>
          <PowerBadges powers={myPowers} />
        </div>
      )}
      {match.vsComputer && !finished && (
        <p className="mt-2 flex items-center justify-center gap-1 text-[10px] font-black uppercase tracking-[0.2em] text-muted">
          <Icon name="robot" size={14} /> {match.story ? "Story" : "Computer"}{match.botDifficulty ? ` · ${match.botDifficulty}` : ""} · same rules as you
        </p>
      )}

      {showDuel ? (
        <SlapDuel
          match={match}
          me={myId}
          balance={balance?.gameCoinsAvailable ?? null}
          subscribe={ctl.subscribe}
          press={ctl.pressGauge}
          onDone={() => setDuel({ ...duelState, done: true })}
          onCoins={() => void refreshBalance().catch(() => undefined)}
        />
      ) : null}
      {finished && match.result ? (
        <main className="mt-4">
          {match.result.story ? <StoryResult match={match} me={myId} story={storyCtx?.story ?? null} script={storyCtx?.script ?? null} onSettled={() => setStorySettled(match.matchId)} /> : <ResultScreen match={match} me={myId} onRematch={ctl.rematch} />}
        </main>
      ) : (
        <main className="mt-3 flex flex-1 flex-col">
          <div className="text-center">
            <h1 key={banner.title} className={`plank anim-pop title-3d ${phase === "Reveal" ? "gold" : ""} text-[1.65rem] leading-none`}>
              {banner.title}
            </h1>
            <p className="mt-2 text-xs font-bold text-cream/80">{banner.sub}</p>
          </div>

          {elimination && (escaped || (match.escapeOrder?.length ?? 0) > 0) && <Standings match={match} me={myId} escaped={escaped} />}

          <div className="relative -mx-3 mt-1">
            <TableScene
              phase={tablePhase}
              targets={match.snapshot?.targets ?? null}
              range={{ min: boardMin, max: boardMax }}
              me={myId}
              selected={phase === "TargetSelection" ? selectedTarget : phase === "FingerSelection" ? (mine?.target ?? null) : null}
              interactive={phase === "TargetSelection" && !targetLocked && !watching}
              inAuction={inAuction}
              seats={seats}
              reveal={reveal}
              reducedMotion={reducedMotion}
              onPick={pickTarget}
              onStage={(s, info) => setRevealUi({ key: reveal?.key ?? null, stage: s, running: info.running })}
              center={center}
              fallback={
                phase === "TargetSelection" && match.snapshot ? (
                  <NumberWheel snapshot={match.snapshot} selected={selectedTarget} locked={!!targetLocked || watching} players={match.players} me={myId} onPick={pickTarget} inAuction={inAuction} />
                ) : phase === "Reveal" && match.lastResult ? (
                  <RevealBoard key={match.lastResult.resultHash} result={match.lastResult} players={match.players} me={myId} />
                ) : (
                  <div className="py-16 text-center text-sm text-muted">Waiting for the table…</div>
                )
              }
            />
          </div>

          {phase === "Lobby" && (
            <div className="mt-2 flex flex-wrap justify-center gap-1.5">
              {match.ruleChips.map((c) => (
                <span key={c} className="chip">
                  <Icon name="check" size={12} className="text-green-glow" /> {c}
                </span>
              ))}
            </div>
          )}

          {phase === "TargetSelection" && match.snapshot && !watching && (
            <div className="mt-1">
              <div className="panel flat flex items-center gap-3 px-3 py-2 text-xs">
                <span className="title-3d gold text-3xl">Σ</span>
                <div className="min-w-0">
                  <div className="heading text-sm">Possible totals this round</div>
                  <div className="font-black text-yellow">{match.snapshot.feasibleTargets.join(", ")}</div>
                  <div className="text-muted">
                    {rawBoard
                      ? `Board ${boardMin}–${boardMax}: 5 per player at the table (${match.snapshot.playerCount}). The exact total counts.`
                      : `Raw ${match.snapshot.reachableRawTotals[0]}–${match.snapshot.reachableRawTotals.at(-1)} with ${match.snapshot.playerCount} players. Last digit counts; 0 is 10.`}
                  </div>
                </div>
              </div>
              {oracle.optional && (
                <div className="mt-2 flex justify-end">
                  <OracleToggle on={oracle.on} onToggle={oracle.toggle} />
                </div>
              )}
              {oracle.hints && (
                <OracleWhisper whisper={oracle.whisper} hints={oracle.hints} whispersLeft={oracle.whispersLeft} phase="TargetSelection" roundIndex={match.roundIndex} myTarget={selectedTarget} names={names} />
              )}
              <div className="mt-3 grid grid-cols-[1fr_auto] gap-3">
                <button className="btn3d !h-auto flex-col !py-2.5" data-sfx="none" onClick={lock} disabled={selectedTarget == null || !!targetLocked || watching}>
                  <span className="flex items-center gap-2">
                    <Icon name="lock" size={20} /> {targetLocked ? "Locked!" : copy.lockNumber}
                  </span>
                  <span className="sub">{targetLocked ? `Waiting · ${match.targetLocked.length}/${activeCount} locked` : "Tap a number on the board, then lock am"}</span>
                </button>
                {match.auctionEnabled && (
                  <button className="btn3d yellow !h-auto flex-col !py-2.5" data-sfx="open" disabled={!!targetLocked || watching} onClick={() => (guest ? promptSignUp("bid in the auction") : patch({ auctionOpen: true, auctionTarget: selectedTarget ?? null }))}>
                    <span className="flex items-center gap-1.5">
                      <i className="coin" style={{ ["--s" as string]: "1.2rem" }} /> {copy.reserve}
                    </span>
                    <span className="sub">{guest ? "Sign up to bid" : mine?.myBids.length ? `${mine.myBids.length} bid live` : "Bid coins"}</span>
                  </button>
                )}
              </div>
              <p className="mt-2 text-center text-[11px] text-muted">
                {match.auctionEnabled ? `🪙 ${balance?.gameCoinsAvailable ?? "—"} spendable${mine?.heldCredits ? ` (+${mine.heldCredits} held)` : ""}. Reservation is optional; lost bids are refunded.` : match.ranked ? "Auction disabled in ranked matches." : "Reservation auction is off for this table."}
              </p>
            </div>
          )}

          {phase === "FingerSelection" && match.snapshot && myPlayer && !watching && (
            <div className="mt-1">
              {oracle.optional && (
                <div className="mb-1 flex justify-end">
                  <OracleToggle on={oracle.on} onToggle={oracle.toggle} />
                </div>
              )}
              {oracle.hints && (
                <div className="mb-3">
                  <OracleWhisper
                    whisper={oracle.whisper}
                    hints={oracle.hints}
                    whispersLeft={oracle.whispersLeft}
                    phase="FingerSelection"
                    roundIndex={match.roundIndex}
                    myTarget={mine?.target ?? match.selectedTargets[myId]}
                    names={names}
                    busy={oracle.busy}
                    onWhisper={oracle.spend}
                  />
                </div>
              )}
              <FingerPicker feasibility={match.snapshot.playerFingers[myId]} selected={selectedFinger} locked={!!fingerLocked} skin={myPlayer.handSkin} onPick={pickFinger} notes={oracle.hints ? whisperNotes(oracle.whisper) : undefined} />
              <div className="wood-tile mt-3 flex items-center justify-center gap-2 px-3 py-2 text-sm font-bold text-cream">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-yellow font-black text-ink">!</span> {copy.noRepeat}
              </div>
              <button className="btn3d xl mt-3 w-full" data-sfx="none" onClick={lock} disabled={selectedFinger == null || !!fingerLocked}>
                <Icon name="lock" size={24} /> {fingerLocked ? `Locked · ${match.fingerLocked.length}/${activeCount}` : `${copy.lockFingers} ›`}
              </button>
              {thirdEye && (
                <ThirdEyePanel
                  usesLeft={thirdEye.usesLeft}
                  opponents={match.players.filter((p) => p.active && p.playerId !== myId)}
                  locked={match.fingerLocked}
                  peeks={mine?.peeks ?? {}}
                  busy={peekBusy}
                  onPeek={peek}
                />
              )}
            </div>
          )}
          {watching && (phase === "TargetSelection" || phase === "FingerSelection") && (
            <p className="wood-tile mt-2 flex items-center justify-center gap-2 px-3 py-2 text-center text-sm font-bold text-cream">
              <Icon name="eye" size={18} className="text-sky" /> {phase === "TargetSelection" ? `${match.targetLocked.length}/${activeCount} numbers locked` : `${match.fingerLocked.length}/${activeCount} hands locked`} · you&apos;re watching
            </p>
          )}

          {phase === "Reveal" && (
            <div className="mt-1">
              <div className="grid grid-cols-3 gap-2">
                {(["ready", "set", "drop"] as const).map((s, i) => {
                  const order = ["ready", "set", "drop", "count", "done"];
                  const on = stage !== null && order.indexOf(stage) >= i;
                  const tone = ["bg-gradient-to-b from-[#1fa874] to-green-deep shadow-[0_5px_0_#053d2b]", "bg-gradient-to-b from-[#ffe27a] to-yellow-deep shadow-[0_5px_0_#7a5208] text-ink", "bg-gradient-to-b from-[#ff8f80] to-coral-deep shadow-[0_5px_0_#5c1a14] text-ink"][i];
                  return (
                    <div key={s} className={`flex flex-col items-center rounded-2xl py-2 transition-all duration-200 ${on ? `${tone} scale-105` : "bg-ink-soft/70 opacity-50"}`}>
                      <span className="text-2xl" aria-hidden>
                        {["🙌", "👏", "✋"][i]}
                      </span>
                      <span className="font-[family-name:var(--font-display)] text-lg tracking-wider">{[copy.ready, copy.set, copy.drop][i]}</span>
                    </div>
                  );
                })}
              </div>
              <p className="heading mt-3 text-center text-lg">
                {stage !== "done" ? (
                  <span className="text-cream/80">Counting hands…</span>
                ) : iWon ? (
                  <span className="text-green-glow">You called {reveal?.transformedTotal}! Round is yours 🎉</span>
                ) : reveal && reveal.winners.length ? (
                  <span className="text-coral">{match.players.find((p) => p.playerId === reveal.winners[0])?.displayName} called it this round.</span>
                ) : (
                  <span className="text-muted">Nobody hit am. The chant continues.</span>
                )}
              </p>
            </div>
          )}

          {!watching && (
            <button
              className="mt-5 self-center text-xs font-bold text-muted underline"
              onClick={async () => {
                if (confirm("Leave the match? You will forfeit it.")) {
                  await ctl.leave();
                  router.push("/");
                }
              }}
            >
              Leave match
            </button>
          )}
        </main>
      )}

      {toast && (
        <div role="status" className="anim-pop fixed inset-x-0 bottom-6 z-[80] mx-auto w-fit max-w-[90%] rounded-xl bg-coral px-4 py-2 text-sm font-black text-ink shadow-lg">
          {toast}
        </div>
      )}
      {notes.length > 0 && (
        <ul className="pointer-events-none fixed inset-x-0 top-3 z-[80] mx-auto flex w-full max-w-md flex-col items-center gap-1.5 px-3" aria-live="polite">
          {notes.map((n) => (
            <li
              key={n.id}
              className={`anim-bounce-in flex max-w-full items-center gap-2 rounded-2xl px-3 py-2 text-sm font-black shadow-[0_8px_20px_rgba(0,0,0,.5)] ${n.tone === "power" ? "bg-gradient-to-b from-[#5b1fb8] to-[#2a0b5c] text-soft shadow-[0_0_0_2px_#c79bff,0_8px_20px_rgba(0,0,0,.5)]" : "bg-gradient-to-b from-green to-green-deep text-ink shadow-[0_0_0_2px_#f6c744,0_8px_20px_rgba(0,0,0,.5)]"}`}
            >
              <span className="text-lg" aria-hidden>
                {n.icon}
              </span>
              <span className="min-w-0">{n.text}</span>
            </li>
          ))}
        </ul>
      )}

      {live.auctionOpen && (
        <AuctionSheet onClose={() => patch({ auctionOpen: false })} auctions={match.auctions} mine={mine} me={myId} available={balance?.gameCoinsAvailable ?? 0} initialTarget={live.auctionTarget ?? null} onBid={async (auctionId, amount) => {
            const o = await ctl.placeBid(auctionId, amount);
            if (o.code === "ACCOUNT_REQUIRED") {
              patch({ auctionOpen: false });
              promptSignUp("bid in the auction");
            }
            return o;
          }} serverOffset={ctl.serverOffset} />
      )}
    </Shell>
  );
}

function ScoreCard({
  player,
  label,
  me = false,
  scoreTarget,
  compact = false,
  elimination = false,
  powers = false,
}: {
  player?: MatchPlayerView;
  label: string;
  me?: boolean;
  scoreTarget: number;
  compact?: boolean;
  elimination?: boolean;
  powers?: boolean;
}) {
  if (!player) return null;
  const dots = elimination ? 0 : Math.min(10, scoreTarget || 0);
  const out = player.escaped;
  const live = (player.powers ?? []).filter((p) => p.usesLeft > 0);
  return (
    <div
      className={`relative flex shrink-0 items-center gap-2 rounded-2xl p-1.5 pr-3 ${out ? "bg-gradient-to-br from-[#0f4d3a] to-ink-soft opacity-80 shadow-[0_0_0_2px_#2ed38f]" : me ? "bg-gradient-to-br from-green-deep to-ink-soft shadow-[0_0_0_2px_#2ed38f]" : "bg-gradient-to-br from-[#5a3d10] to-ink-soft shadow-[0_0_0_2px_#f6c744]"} ${compact ? "pr-2" : ""}`}
      title={out ? `${player.displayName} escaped${player.placement ? ` · place ${player.placement}` : ""}` : player.displayName}
    >
      <Avatar id={player.avatarId} name={player.displayName} size={compact ? 34 : 44} bot={player.isBot} ring={out ? "#2ed38f" : player.connected ? (me ? "#2ed38f" : "#f6c744") : "#f05d4e"} />
      {out && (
        <span className="absolute -left-1 -top-2 rounded-full bg-green-glow px-1.5 text-[9px] font-black uppercase leading-4 text-ink shadow-[0_2px_0_#075c40]">
          {player.placement ? `#${player.placement}` : "Out"}
        </span>
      )}
      {powers && live.length > 0 && (
        <span className="absolute -bottom-1.5 -right-1 flex gap-0.5 rounded-full bg-[#2a0b5c] px-1 text-[11px] leading-4 shadow-[0_0_0_1.5px_#c79bff]" title={live.map((p) => p.name).join(", ")}>
          {live.slice(0, 3).map((p) => (
            <span key={p.kind} aria-hidden>
              {powerLook(p.kind).icon}
            </span>
          ))}
        </span>
      )}
      <div className="min-w-0">
        {!compact && (
          <div className="max-w-[5.5rem] truncate text-[10px] font-black uppercase tracking-wider text-cream/80">
            {label}
            {!player.active && !out ? " (left)" : ""}
          </div>
        )}
        {elimination ? (
          <div className={`title-3d digits ${out ? "green" : me ? "green" : "gold"} ${compact ? "text-base" : "text-xl"} leading-none`}>{out ? "Safe" : player.placement ? `#${player.placement}` : "In"}</div>
        ) : (
          <div className={`title-3d digits ${me ? "green" : "gold"} text-[1.8rem] leading-none`}>{player.score}</div>
        )}
        {dots > 0 && !compact && (
          <div className="mt-1 flex gap-0.5" aria-hidden>
            {Array.from({ length: dots }).map((_, i) => (
              <span key={i} className={`h-1.5 w-1.5 rounded-full ${i < player.score ? (me ? "bg-green-glow" : "bg-yellow") : "bg-white/20"}`} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** Elimination standings forming: who escaped (in order) and who is still at the table. */
function Standings({ match, me, escaped }: { match: MatchView; me: string; escaped: boolean }) {
  const order = match.escapeOrder ?? [];
  const byId = (id: string) => match.players.find((p) => p.playerId === id);
  const still = match.players.filter((p) => p.active && !p.escaped);
  const total = match.players.length;
  return (
    <section className={`panel mt-3 p-3 ${escaped ? "!shadow-[inset_0_1px_0_rgba(255,255,255,.18),0_0_0_2px_#3a2a12,0_0_0_4px_#2ed38f,0_14px_30px_rgba(0,0,0,.55)]" : "flat"}`} aria-label="Standings">
      {escaped && (
        <div className="mb-2 flex items-center gap-2">
          <span className="chip !border-0 !bg-green-glow !text-ink">
            <Icon name="eye" size={14} /> Spectating
          </span>
          <span className="text-xs font-bold text-cream/85">Slaps come at the end: the champion slaps every loser, last place first.</span>
        </div>
      )}
      <div className="eyebrow mb-1.5 !tracking-[0.18em]">Standings forming</div>
      <ol className="flex flex-wrap gap-1.5">
        {order.map((id, i) => {
          const p = byId(id);
          return (
            <li key={id} className={`flex items-center gap-1.5 rounded-full py-0.5 pl-0.5 pr-2.5 text-xs font-black ${id === me ? "bg-green text-ink" : "bg-ink-deep/70"}`}>
              <span className={`flex h-6 w-6 items-center justify-center rounded-full font-[family-name:var(--font-heading)] text-sm ${i === 0 ? "bg-gradient-to-b from-[#ffe27a] to-[#b07f12] text-ink" : "bg-ink-soft text-cream"}`}>{i + 1}</span>
              {p && <Avatar id={p.avatarId} name={p.displayName} size={20} bot={p.isBot} />}
              {id === me ? "You" : p?.displayName}
            </li>
          );
        })}
        {still.map((p) => (
          <li key={p.playerId} className="flex items-center gap-1.5 rounded-full bg-coral/15 py-0.5 pl-0.5 pr-2.5 text-xs font-black text-cream shadow-[0_0_0_1px_rgba(240,93,78,.5)]">
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-ink-soft text-[10px]">?</span>
            <Avatar id={p.avatarId} name={p.displayName} size={20} bot={p.isBot} />
            {p.playerId === me ? "You" : p.displayName}
          </li>
        ))}
      </ol>
      <p className="mt-1.5 text-[11px] font-bold text-muted">
        {order.length} of {total - 1} escaped · {still.length} still at the table{still.length === 2 ? " · next hit decides the last seat" : ""}
      </p>
    </section>
  );
}
