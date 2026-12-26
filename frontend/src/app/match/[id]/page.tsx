"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { use, useEffect, useMemo, useRef, useState } from "react";
import { AuctionSheet } from "@/components/AuctionSheet";
import { ChantStrip, GbedeBurst, useChant } from "@/components/Chant";
import { LoopOffer } from "@/components/LoopOffer";
import { speedInfo } from "@/components/SpeedPicker";
import { TurnPrompt } from "@/components/TurnPrompt";
import { promptSignUp } from "@/components/Guest";
import { Avatar } from "@/components/Avatar";
import { Countdown } from "@/components/Countdown";
import { FingerPicker } from "@/components/FingerPicker";
import { Icon } from "@/components/Icon";
import { NumberPad, padColumns, padRowHeight } from "@/components/NumberPad";
import { PowerBadges, ThirdEyePanel, powerLook } from "@/components/Powers";
import { ResultScreen } from "@/components/ResultScreen";
import { RevealBoard } from "@/components/RevealBoard";
import { RefreshButton } from "@/components/NavButtons";
import { Shell, SoundToggles } from "@/components/Shell";
import { SlapDuel, preloadDuelArt } from "@/components/SlapDuel";
import { OracleToggle, StoryMatchHeader, tauntFor, useOracle, useStoryContext } from "@/components/story/MatchStory";
import { OracleWhisper, whisperNotes } from "@/components/story/OracleWhisper";
import { SpeechBubble } from "@/components/story/SpeechBubble";
import { StoryResult } from "@/components/story/StoryResult";
import { refreshBalance } from "@/lib/api";
import { playerColors } from "@/lib/assets";
import { copy } from "@/lib/copy";
import { leaveMessage } from "@/lib/leave";
import { useRoomBackdrop, useRoomLook } from "@/lib/catalog";
import { useFitWidth } from "@/lib/fit";
import { useInVatar } from "@/lib/vatar";
import { MatchChat, chatPossible } from "@/components/MatchChat";
import { useMatch, type PlayerEscapedPayload, type PowerUsedPayload } from "@/lib/realtime";
import { sfx } from "@/lib/sound";
import { useLite } from "@/lib/lite";
import { useIsGuest, usePrefs, useSession } from "@/lib/session";
import type { GameEvent, MatchPlayerView, MatchView, PowerUseView } from "@/lib/types";
import type { TableReveal, TableSeat } from "@/three/TableScene";
import type { RevealStage, TablePhase } from "@/three/TableWorld";
import { useConfirm } from "@/components/ConfirmSheet";

import { palette } from "@/lib/palette";
import { Coin } from "@/components/Coin";
import { fmtMoney } from "@/lib/format";
const TableScene = dynamic(() => import("@/three/TableScene").then((m) => m.TableScene), {
  ssr: false,
  loading: () => <div className="mx-auto aspect-[1/0.78] w-full max-w-[520px] animate-pulse rounded-full bg-wood/20" />,
});

/** How long each phase's clock is, for the countdown ring: the table's pace (and the AFK limit once the soft clock ran out). */
function phaseTotal(match: MatchView): number {
  const pace = speedInfo(match.speed);
  const afk = { Relaxed: 60, Normal: 45, Quick: 30 }[pace.id];
  switch (match.phase) {
    case "TargetSelection":
      return match.overtime ? afk : pace.pick;
    case "FingerSelection":
      return match.overtime ? afk : pace.lay;
    case "Reveal":
      return match.revealSeconds ?? 2.6;
    case "SlapDuel":
      return 4;
    default:
      return 4;
  }
}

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

/** Plays a tick each second in the last three seconds of a selection phase. */
function useCountdownTicks(deadline: string | null | undefined, serverOffset: number, active: boolean) {
  const last = useRef<number | null>(null);
  useEffect(() => {
    if (!deadline || !active) return;
    const id = setInterval(() => {
      const left = Math.ceil((Date.parse(deadline) - (Date.now() + serverOffset)) / 1000);
      if (left !== last.current && left > 0 && left <= 3) sfx(left <= 2 ? "tickUrgent" : "tick");
      last.current = left;
    }, 200);
    return () => clearInterval(id);
  }, [deadline, serverOffset, active]);
}

/** Room games: the whole-match clock, counting down to the end (ahead then wins; level is a draw that shares the prize, no slaps). */
function MatchClock({ endsAt, serverOffset, still }: { endsAt: string; serverOffset: number; still: boolean }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (still) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [still]);
  const left = Math.max(0, Math.ceil((Date.parse(endsAt) - (now + serverOffset)) / 1000));
  const urgent = left <= 30;
  return (
    <p
      className={`mt-2 flex items-center justify-center gap-1.5 text-[11px] font-black uppercase tracking-[0.15em] ${urgent ? "text-coral" : "text-cream/80"}`}
      role="timer"
      aria-label={`${Math.floor(left / 60)} minutes ${left % 60} seconds left in the match`}
    >
      <span aria-hidden>⏱</span>
      <span className={`digits tabular-nums ${urgent && left > 0 ? "anim-pop" : ""}`} key={urgent ? left : undefined}>
        {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}
      </span>
      <span>{left > 0 ? "left · ahead wins, level shares" : "time's up"}</span>
    </p>
  );
}

export default function MatchPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const me = useSession((s) => s.player);
  const balance = useSession((s) => s.balance);
  const guest = useIsGuest();
  const reducedMotion = usePrefs((s) => s.reducedMotion);
  const lite = useLite();
  // Lagos Life's frame is short and narrow: one slim header and one line of instructions, so the table (and the hands on it) get the
  // room; no connection chip, refresh button, auction or "computer" line.
  const vatar = useInVatar();
  const ctl = useMatch(me ? id : null);
  const { match, mine } = ctl;
  const [confirmSheet, askConfirm] = useConfirm();
  const leaveMatch = async () => {
    const sure = await askConfirm({
      title: "Leave the match?",
      message: match ? leaveMessage(match) : "You'll forfeit it: it counts as a loss.",
      confirm: "Leave match",
      cancel: "Keep playing",
      destructive: true,
    });
    if (sure) {
      try {
        await ctl.leave();
        router.push("/");
      } catch (e) {
        setToast(e instanceof Error ? e.message : "Couldn't leave the match. Check your connection and try again.");
      }
    }
  };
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
  // Your room theme is the scene behind your table (lite mode keeps the plain background: it's a large image).
  const backdrop = useRoomBackdrop(lite ? null : me?.equippedRoomTheme);
  const roomLook = useRoomLook(me?.equippedRoomTheme);
  // Story levels (match.story) and the optional Oracle in normal non-ranked matches.
  const storyCtx = useStoryContext(match?.story?.levelId);
  const oracle = useOracle(match, mine, ctl.refresh, setToast);
  // Level-up celebrations wait until the story result scenes are over.
  const [storySettled, setStorySettled] = useState<string | null>(null);
  const [peekBusy, setPeekBusy] = useState(false);
  // The duel overlay stays up after the last slap until its result has been seen.
  const [duel, setDuel] = useState<{ matchId: string | null; seen: boolean; done: boolean }>({ matchId: null, seen: false, done: false });
  // The table's width is what actually fits: measured from the real content above and below it (the Oracle's Whisper included).
  const tableBox = useRef<HTMLDivElement>(null);
  const belowBox = useRef<HTMLDivElement>(null);
  // Lagos Life's frame is short: the controls come up as sheets (below), so the table only needs a sliver of room under it.
  // Inside Lagos Life's frame everything stays on one screen; on a desktop the table keeps a readable size (lib/fit.ts).
  const fitWidth = useFitWidth(tableBox, belowBox, 0.92, vatar ? 10 : 28, !vatar);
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
  useCountdownTicks(match?.phaseDeadline, ctl.serverOffset, !!selecting && !watching && !ctl.still);
  // The table's song: the call at each new round, "gbede ooh" on every drop (lite mode too: it's only sound, no animation).
  const chant = useChant(match, !!match);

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

  // One tap picks and locks: rounds are short, so there is no separate lock step.
  // A pick (select + lock) in flight ignores further taps: a quick second tap must not send a second select and lock.
  const picking = useRef(false);
  async function guardPick(go: () => Promise<void>) {
    if (picking.current) return;
    picking.current = true;
    try {
      await go();
    } finally {
      picking.current = false;
    }
  }
  const pickTarget = (t: number) =>
    guardPick(async () => {
      if (targetLocked || watching) return;
      sfx("select", t);
      patch({ target: t });
      const r = await ctl.selectTarget(t);
      if (!r.ok) {
        sfx("error");
        patch({ target: null });
        setToast(r.message ?? "That number is not available.");
        return;
      }
      await lock();
    });
  const pickFinger = (v: number) =>
    guardPick(async () => {
      if (fingerLocked || watching) return;
      sfx("select", v + 3);
      patch({ finger: v });
      const r = await ctl.selectFinger(v);
      if (!r.ok) {
        sfx("error");
        patch({ finger: null });
        setToast(r.message ?? copy.noRepeat);
        return;
      }
      await lock();
    });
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
  // A spectator has no seat: the first player takes the left card, everyone else sits opposite.
  const leftSeat = myPlayer ?? match.players[0];
  const opponents = match.players.filter((p) => p.playerId !== leftSeat?.playerId);
  const opponentPicks = opponents
    .filter((p) => p.active && !p.escaped && match.selectedTargets[p.playerId] != null)
    .map((p) => ({ name: p.displayName, avatarId: p.avatarId, isBot: p.isBot, target: match.selectedTargets[p.playerId] }));
  // Group tables (4+ at the table): slim score chips and pick badges, so every player fits on one screen with the table.
  const crowded = opponents.length >= 3;
  const activeCount = match.players.filter((p) => p.active).length;
  // The 3D table reports the reveal stages; the flat board (lite mode) shows the result at once.
  const stage: RevealStage | null = lite && reveal ? "done" : revealUi.key === reveal?.key ? revealUi.stage : null;
  const iWon = !!reveal && reveal.winners.includes(myId);
  // What a screen reader hears as the round goes on (the hands themselves are only drawn on the table): the lock-in, then every
  // player's fingers, the total, who called it and the score.
  const nameOf = (id: string) => (id === myId ? "You" : (match.players.find((p) => p.playerId === id)?.displayName ?? "Someone"));
  const announce =
    phase === "Reveal" && reveal && stage === "done"
      ? `${Object.entries(reveal.fingers)
          .map(([id, f]) => `${nameOf(id)} showed ${f}`)
          .join(", ")}. Total ${reveal.transformedTotal}. ${iWon ? "You win the round." : reveal.winners.length ? `${reveal.winners.map(nameOf).join(" and ")} called it.` : "Nobody called it."} Score: ${match.players
          .map((p) => `${p.playerId === myId ? "you" : p.displayName} ${p.score}`)
          .join(", ")}.`
      : phase === "TargetSelection" && targetLocked && selectedTarget != null
        ? `Locked ${selectedTarget}. Waiting for the others.`
        : phase === "FingerSelection" && fingerLocked && selectedFinger != null
          ? `You laid ${selectedFinger}. Waiting for the others.`
          : "";
  const names = Object.fromEntries(match.players.map((p) => [p.playerId, p.displayName]));
  // Story taunts: after the count lands, the opponent has something to say.
  const taunt = match.story && phase === "Reveal" && stage === "done" ? tauntFor(match, myId, storyCtx?.script, match.story.levelId) : null;

  const myPowers = match.powersEnabled ? (myPlayer?.powers ?? []) : [];
  const thirdEye = myPowers.find((p) => p.kind === "ThirdEye");
  const boardMin = match.snapshot?.targetMin ?? match.targetMin ?? 1;
  const boardMax = match.snapshot?.targetMax ?? match.targetMax ?? 10;

  // After a miss everyone keeps their number and drops again straight away (the server skips the number pick).
  const previous = match.history?.at(-1);
  const redrop = phase === "FingerSelection" && !!previous && previous.winners.length === 0 && previous.roundIndex === match.roundIndex - 1;
  const banner =
    escaped && !finished
      ? { title: "You don escape!", sub: "You hit your number. Watch the rest fight for the last seat." }
      : phase === "Lobby"
      ? { title: "Get Ready!", sub: "Everybody gathers. Everybody chooses. Everybody drops." }
      : phase === "TargetSelection"
        ? { title: "Round " + match.roundIndex + ": Numbers", sub: "Everybody picks a number. The table waits for all of you." }
        : phase === "FingerSelection"
          ? redrop
            ? { title: "Drop Again!", sub: "Nobody hit am. Same numbers, new hands. Gbede ooh!" }
            : { title: "Hands Ready", sub: "Everybody lays a hand. It stays hidden until all hands drop." }
          : reveal && (stage === "count" || stage === "done")
            ? { title: `Total ${reveal.rawTotal}${reveal.transformedTotal !== reveal.rawTotal ? ` → ${reveal.transformedTotal}` : ""}`, sub: "All hands down!" }
            : { title: "Gbede Ooh!", sub: "All hands down!" };
  // The round's verdict, beside the title (nothing sits on the board over the hands).
  const verdict =
    phase === "Reveal" && reveal && stage === "done" ? (
      <span
        className={`anim-stamp ml-2 inline-block rounded-full border-2 px-2 py-0.5 align-middle font-[family-name:var(--font-display)] text-sm leading-tight ${iWon ? "border-green-glow bg-green/30 text-green-glow" : reveal.winners.length ? "border-coral bg-coral/20 text-coral" : "border-cream/50 bg-black/30 text-cream"}`}
      >
        {iWon ? "WIN" : reveal.winners.length ? "MISS" : "NOBODY"}
      </span>
    ) : null;
  const myTurn = !watching && ((phase === "TargetSelection" && !targetLocked) || (phase === "FingerSelection" && !fingerLocked));

  // Room under the table: the finger row, or the number pad's rows (+ its hint and "Picked" line) while numbers are being picked.
  const padRows = match.snapshot ? Math.ceil(match.snapshot.targets.length / padColumns(match.snapshot.targets.length)) : 2;
  const padRowPx = match.snapshot ? padRowHeight(match.snapshot.targets.length, vatar) : 48;
  // The turn prompt (or the waiting line) under the banner takes room too.
  const promptRoom = myTurn || match.overtime ? 96 : (match.waitingFor?.length ?? 0) > 0 ? 48 : 0;
  // The pad comes up as a sheet over the bottom of the table while you pick, and goes once you lock, so the table keeps the size it
  // needs for the hands instead of shrinking to make room for the numbers: always in Lagos Life's short frame, and for a crowded
  // table's big board (5+ players, 25+ numbers). In Lagos Life the finger row does the same.
  const padSheet = vatar || (crowded && (match.snapshot?.targets.length ?? 0) > 24);
  const fingerSheet = vatar;
  const tableReserveRaw = (watching ? 250 : phase === "FingerSelection" ? 380 : phase === "TargetSelection" ? (padSheet ? 380 : 320 + padRows * padRowPx) : 250) + promptRoom;
  // On small phones (< 680px tall) this could squish the table below 200px – cap it so there's always room.
  const tableReserve = Math.min(tableReserveRaw, 460);
  const targetPanel = match.snapshot ? (
      <div className="mt-1">
        {oracle.optional && !vatar && (
          <div className="flex justify-end">
            <OracleToggle on={oracle.on} onToggle={oracle.toggle} />
          </div>
        )}
        {oracle.hints && (
          <OracleWhisper whisper={oracle.whisper} hints={oracle.hints} whispersLeft={oracle.whispersLeft} phase="TargetSelection" roundIndex={match.roundIndex} myTarget={selectedTarget} names={names} />
        )}
        {!(padSheet && targetLocked) && <NumberPad compact={vatar} snapshot={match.snapshot} selected={selectedTarget} locked={!!targetLocked} players={match.players} me={myId} onPick={pickTarget} inAuction={inAuction} />}
        <div className="mt-1.5 flex items-center justify-center gap-2">
          {targetLocked && (
            <span className="chip !text-green-glow">
              <Icon name="lock" size={14} /> Locked {selectedTarget ?? ""} · {match.targetLocked.length}/{activeCount}
            </span>
          )}
          {match.auctionEnabled && !targetLocked && !vatar && (
            <button className="chip !text-yellow" data-sfx="open" onClick={() => (guest ? promptSignUp("bid in the auction") : patch({ auctionOpen: true, auctionTarget: selectedTarget ?? null }))}>
              <Coin size="xs" /> {copy.reserve}
            </button>
          )}
        </div>
      </div>
  ) : null;

  const fingerPanel =
    match.snapshot && myPlayer ? (
    <div className="mt-1">
      {oracle.optional && !vatar && (
        <div className="mb-1 flex justify-end">
          <OracleToggle on={oracle.on} onToggle={oracle.toggle} />
        </div>
      )}
      {oracle.hints && (
        <div className="mb-2">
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
      {lite && (
        <p className="mb-1.5 text-center text-sm font-black text-cream">
          Your number: <span className="digits text-lg text-yellow">{mine?.target ?? match.selectedTargets[myId] ?? "?"}</span>
        </p>
      )}
      {!(fingerSheet && fingerLocked) && <FingerPicker compact feasibility={match.snapshot.playerFingers[myId]} selected={selectedFinger} locked={!!fingerLocked} skin={myPlayer.handSkin} onPick={pickFinger} notes={oracle.hints ? whisperNotes(oracle.whisper) : undefined} />}
      {fingerLocked && <p className="mt-1.5 text-center text-xs font-black text-green-glow">Dropped · {match.fingerLocked.length}/{activeCount} hands in</p>}
      <LoopOffer compact={vatar} match={match} me={myId} myTarget={mine?.target ?? match.selectedTargets[myId]} />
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
    ) : null;

  // Each player's number this round: the pad's owner marks while picking, then the locked numbers.
  const targetOf = (id: string): number | null => {
    if (phase === "TargetSelection") {
      if (id === myId) return selectedTarget;
      return match.snapshot?.targets.find((t) => t.heldBy === id && (t.status === "Selected" || t.status === "Reserved"))?.target ?? null;
    }
    if (phase === "Lobby" || finished) return null;
    return match.selectedTargets[id] ?? null;
  };

  // The 2D board: shown when the 3D table can't run (no WebGL) and always in lite mode.
  const flat =
    phase === "TargetSelection" ? null : phase === "Reveal" && match.lastResult ? (
      <RevealBoard key={match.lastResult.resultHash} result={match.lastResult} players={match.players} me={myId} />
    ) : (
      phase === "FingerSelection" ? null : <div className="py-16 text-center text-sm text-muted">Waiting for the table…</div>
    );


  return (
    <Shell nav={false} className="!px-3 md:!max-w-xl" backdrop={backdrop} deferCelebrations={!finished || (!!match.result?.story && storySettled !== match.matchId)}>
      {confirmSheet}
      {/* Match HUD */}
      <header className="flex items-center justify-between gap-2">
        {match.story ? (
          <StoryMatchHeader match={match} level={storyCtx?.level ?? null} />
        ) : (
          vatar ? (
            <div className="wood-tile flex min-w-0 items-baseline gap-1.5 whitespace-nowrap px-2.5 py-1">
              <span className="heading text-base leading-tight">Round {match.roundIndex || "–"}</span>
              <span className="text-[10px] font-black uppercase tracking-[0.1em] text-cream/70">
                {match.mode === "OneVsOne" ? `to ${match.scoreTarget}` : elimination ? `${activeCount} left` : `of ${match.maxRounds}`}
              </span>
            </div>
          ) : (
          <div className="wood-tile px-3 py-1.5">
            <div className="text-[10px] font-black uppercase tracking-[0.2em] text-cream/70">
              {match.mode === "OneVsOne" ? `First to ${match.scoreTarget}` : elimination ? `Elimination · ${activeCount} left` : `${match.maxRounds} rounds`}
            </div>
            <div className="heading text-lg leading-tight">
              Round {match.roundIndex || "–"}
              {match.maxRounds && !elimination ? <span className="text-cream/60"> of {match.maxRounds}</span> : null}
              <span className="whitespace-nowrap text-cream/60"> · {boardMin}–{boardMax}</span>
            </div>
          </div>
          )
        )}
        <div className={`flex shrink-0 items-center ${vatar ? "gap-1.5" : "gap-2"}`}>
          {!vatar ? (
            <span className={`chip ${ctl.status === "live" ? "!text-green-glow" : "!text-yellow"}`} title="Connection">
              <span className={`h-2 w-2 rounded-full ${ctl.status === "live" ? "bg-green-glow" : "bg-yellow"}`} />
              {ctl.status === "live" ? "Live" : "Syncing"}
            </span>
          ) : (
            // Lagos Life's narrow frame: just a dot while it syncs (the header also holds the chat button now).
            ctl.status !== "live" && <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-yellow" title="Syncing" role="status" aria-label="Syncing" />
          )}
          {vatar ? (
            <>
              {oracle.optional && !finished && <OracleToggle on={oracle.on} onToggle={oracle.toggle} compact />}
              {chatPossible(match) && <MatchChat ctl={ctl} match={match} me={myId} compact />}
              <SoundToggles compact />
              {spectator && (
                <button className="icon-btn" onClick={() => router.push(match.tournamentId ? "/tournament" : "/")} aria-label="Stop watching" title="Stop watching">
                  <Icon name="x" size={18} />
                </button>
              )}
              {!watching && !finished && (
                <button className="icon-btn" onClick={leaveMatch} aria-label="Leave match" title="Leave match">
                  <Icon name="logout" size={18} />
                </button>
              )}
            </>
          ) : (
            <>
              {chatPossible(match) && <MatchChat ctl={ctl} match={match} me={myId} />}
              <SoundToggles />
              {/* Hidden on the narrowest phones, where it pushed past the screen edge (the match refreshes by itself). */}
              <span className="hidden min-[360px]:contents">
                <RefreshButton />
              </span>
            </>
          )}
        </div>
      </header>

      {/* Scoreboard */}
      <section className={`relative flex items-center justify-between gap-2 ${vatar ? "mt-1.5" : "mt-3"}`} aria-label="Scores">
        {/* Lagos Life's narrow frame at a crowded table: your card is a chip too, so every player fits on one row above the table. */}
        <ScoreCard player={leftSeat} label={spectator ? (leftSeat?.displayName ?? "") : "You"} me={!spectator} scoreTarget={match.scoreTarget} compact={vatar} mini={vatar && crowded} elimination={elimination} target={targetOf(leftSeat?.playerId ?? myId)} />
        <div className="flex shrink-0 flex-col items-center">
          {!finished && phase !== "Lobby" ? <Countdown deadline={match.phaseDeadline} serverOffset={ctl.serverOffset} still={ctl.still} total={phaseTotal(match)} size={vatar ? 46 : 64} label={phase === "Reveal" ? "next" : match.overtime ? "left!" : "secs"} /> : <span className="heading text-xl text-muted">VS</span>}
        </div>
        <div className={`flex min-w-0 flex-1 justify-end px-1 pb-2 pt-2.5 ${crowded ? "flex-wrap gap-x-1.5 gap-y-3" : "gap-1.5 overflow-x-auto scrollbar-none"}`}>
          {opponents.map((o) => (
            <ScoreCard key={o.playerId} player={o} label={o.displayName} scoreTarget={match.scoreTarget} compact={vatar || opponents.length > 1} mini={crowded} elimination={elimination} powers={match.powersEnabled} target={targetOf(o.playerId)} />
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
      {match.endsAt && !finished && phase !== "Lobby" && phase !== "SlapDuel" && <MatchClock endsAt={match.endsAt} serverOffset={ctl.serverOffset} still={ctl.still} />}
      {spectator && !finished && (
        <p className="mt-2 flex items-center justify-center gap-1.5 rounded-full bg-sky/15 px-3 py-1 text-center text-[11px] font-black uppercase tracking-[0.12em] text-sky" role="status">
          <Icon name="eye" size={14} /> You&apos;re watching · watchers don&apos;t play or score
        </p>
      )}
      {match.tournamentId && (
        <p className="mt-2 text-center text-[11px] font-black uppercase tracking-[0.15em] text-yellow">🏆 Tournament game: a win or a draw scores on the standings</p>
      )}
      {match.lagosStake && (
        <p className="mt-2 text-center text-[11px] font-black uppercase tracking-[0.15em] text-yellow">
          {match.lagosStake.stake > 0 ? `🪙 Staked: ${fmtMoney(match.lagosStake.stake)} each · winner takes ${fmtMoney(match.lagosStake.winnerTakes)}` : "🤝 Friendly match"}
        </p>
      )}
      {match.vsComputer && !finished && !vatar && (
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
      {finished && match.cancelReason && (
        <p role="status" className="wood-tile mt-4 px-4 py-3 text-center text-sm font-black text-cream">
          🤷🏾 {match.cancelReason}
        </p>
      )}
      {finished && match.result ? (
        <div className="mt-4">
          {match.result.story ? <StoryResult match={match} me={myId} story={storyCtx?.story ?? null} script={storyCtx?.script ?? null} onSettled={() => setStorySettled(match.matchId)} /> : spectator ? <SpectatorResult match={match} /> : <ResultScreen match={match} me={myId} onRematch={ctl.rematch} />}
        </div>
      ) : (
        <div className={`flex flex-1 flex-col ${vatar ? "mt-1" : "mt-3"}`}>
          <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
            {announce}
          </p>
          {vatar ? (
            // Lagos Life: one slim line above the table (the prompt, or the round's title and result), with the GBEDE OOH! shout on
            // it: nothing sits on the board over the hands.
            <div className="relative z-20 flex h-8 items-center justify-center text-center [&_button]:pointer-events-auto">
              {myTurn || match.overtime ? (
                <TurnPrompt compact match={match} me={myId} myTurn={myTurn} watching={watching} serverOffset={ctl.serverOffset} still={ctl.still} />
              ) : (
                // While the shout is on, it is the title (one "Gbede ooh", not two stacked).
                <h1 key={banner.title} className={`anim-pop title-3d ${phase === "Reveal" ? "gold" : ""} whitespace-nowrap text-[1.15rem] leading-none ${chant.gbede ? "invisible" : ""}`}>
                  {banner.title}
                  {verdict}
                </h1>
              )}
              <GbedeBurst show={chant.gbede} small />
            </div>
          ) : (
          <div className="relative text-center">
            <GbedeBurst show={chant.gbede} />
            <h1 key={banner.title} className={`plank anim-pop title-3d ${phase === "Reveal" ? "gold" : ""} text-[1.4rem] leading-none`}>
              {banner.title}
              {verdict}
            </h1>
            <p className="mt-1 text-[11px] font-bold text-cream/80">{banner.sub}</p>
            <TurnPrompt match={match} me={myId} myTurn={myTurn} watching={watching} serverOffset={ctl.serverOffset} still={ctl.still} />
          </div>
          )}

          {elimination && (escaped || (match.escapeOrder?.length ?? 0) > 0) && <Standings match={match} me={myId} escaped={escaped} />}

          {/* On wide screens the table reaches past the narrow column (the controls keep their width). */}
          <div ref={tableBox} className={`relative -mx-3 mt-1 ${vatar ? "" : "lg:-mx-24"}`}>
            <div className="mx-auto" style={{ width: fitWidth ? `min(100%, ${fitWidth}px)` : `min(100%, max(200px, calc((100svh - ${tableReserve}px) / 0.92)))`, minWidth: "200px" }}>
            {/* Lite mode (or no WebGL): the flat 2D board, and the 3D engine is never downloaded. */}
            {lite ? (
              flat
            ) : (
              <TableScene
                tilted={vatar}
                room={me?.equippedRoomTheme}
                theme={roomLook.theme}
                roomArt={roomLook.art}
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
                fallback={flat}
                beatMs={chant.beatMs}
              />
            )}
            </div>
          </div>
          <div ref={belowBox}>
          {!vatar && <ChantStrip line={chant.line} />}

          {/* Lagos Life's short frame keeps everything under the table off it, so the table can take the room: the rules show on the
              match's own card, and the round's result is on the board (the pill at its near edge and the tags on each hand). */}
          {phase === "Lobby" && !vatar && (
            <div className="mt-2 flex flex-wrap justify-center gap-1.5">
              {match.ruleChips.map((c) => (
                <span key={c} className="chip">
                  <Icon name="check" size={12} className="text-green-glow" /> {c}
                </span>
              ))}
            </div>
          )}

          {phase === "TargetSelection" && match.snapshot && !watching && !padSheet && targetPanel}

          {phase === "FingerSelection" && !watching && !fingerSheet && fingerPanel}
          {watching && (phase === "TargetSelection" || phase === "FingerSelection") && (
            <p className="wood-tile mt-2 flex items-center justify-center gap-2 px-3 py-2 text-center text-sm font-bold text-cream">
              <Icon name="eye" size={18} className="text-sky" /> {phase === "TargetSelection" ? `${match.targetLocked.length}/${activeCount} numbers locked` : `${match.fingerLocked.length}/${activeCount} hands locked`} · you&apos;re watching
            </p>
          )}

          {phase === "Reveal" && !vatar && (
            <p className="heading mt-1 text-center text-lg">
              {stage !== "done" ? (
                <span className="text-cream/80">{copy.drop}</span>
              ) : iWon ? (
                <span className="text-green-glow">You called {reveal?.transformedTotal}! Round is yours 🎉</span>
              ) : reveal && reveal.winners.length ? (
                <span className="text-coral">{match.players.find((p) => p.playerId === reveal.winners[0])?.displayName} called it this round.</span>
              ) : (
                <span className="text-muted">Nobody hit am. Drop again!</span>
              )}
            </p>
          )}
          </div>

          {!watching && !vatar && (
            <button className="mt-5 self-center text-xs font-bold text-muted underline" onClick={leaveMatch}>
              Leave match
            </button>
          )}
        </div>
      )}

      {/* The numbers the others called, every drop: you know what you're up against. */}
      {phase === "FingerSelection" && !finished && opponentPicks.length > 0 && (
        <div
          key={`picks-${match.roundIndex}`}
          role="status"
          className={`anim-bounce-in pointer-events-none fixed inset-x-0 top-[calc(env(safe-area-inset-top)+0.5rem)] z-(--z-toast) mx-auto flex w-fit max-w-[94%] flex-wrap items-center justify-center gap-1.5 rounded-2xl bg-gradient-to-b from-[#ffe27a] to-yellow-deep px-3 py-1.5 text-sm font-black text-ink shadow-[0_6px_0_#7a5208,0_10px_24px_rgba(0,0,0,.5)] ${crowded || vatar ? "anim-fade-late" : ""}`}
        >
          {crowded ? (
            <>
              <span className="text-xs uppercase tracking-wider">Picked</span>
              {opponentPicks.map((o) => (
                <span key={o.name} className="flex items-center gap-0.5 rounded-full bg-black/10 py-0.5 pl-0.5 pr-1.5" title={`${o.name} picked ${o.target}`}>
                  <Avatar id={o.avatarId} name={o.name} size={20} bot={o.isBot} />
                  <span className="digits text-base">{o.target}</span>
                </span>
              ))}
            </>
          ) : (
            opponentPicks.map((o) => (
              <span key={o.name}>
                {o.name} picked <span className="digits text-base">{o.target}</span>
              </span>
            ))
          )}
        </div>
      )}

      {((phase === "TargetSelection" && padSheet) || (phase === "FingerSelection" && fingerSheet)) && !watching && !finished && (
        <div
          key={phase}
          className={`anim-sheet-up fixed inset-x-0 bottom-0 z-40 mx-auto max-w-[480px] rounded-t-3xl px-3 pb-[calc(env(safe-area-inset-bottom)+10px)] pt-2 shadow-[0_-10px_30px_rgba(0,0,0,.45),0_-2px_0_var(--color-yellow)] ${vatar ? "bg-gradient-to-b from-[#1d2350d9] to-[#0b0f2af2] backdrop-blur-[2px]" : "bg-gradient-to-b from-[#1d2350f2] to-[#0b0f2af7]"}`}
        >
          {phase === "TargetSelection" ? targetPanel : fingerPanel}
        </div>
      )}
      {toast && (
        <div role="status" className="anim-pop fixed inset-x-0 bottom-6 z-(--z-toast) mx-auto w-fit max-w-[90%] rounded-xl bg-coral px-4 py-2 text-sm font-black text-ink shadow-lg">
          {toast}
        </div>
      )}
      {notes.length > 0 && (
        <ul className="pointer-events-none fixed inset-x-0 top-3 z-(--z-toast) mx-auto flex w-full max-w-md flex-col items-center gap-1.5 px-3" aria-live="polite">
          {notes.map((n) => (
            <li
              key={n.id}
              className={`anim-bounce-in flex max-w-full items-center gap-2 rounded-2xl px-3 py-2 text-sm font-black shadow-[0_8px_20px_rgba(0,0,0,.5)] ${n.tone === "power" ? "bg-gradient-to-b from-[#5b1fb8] to-[#2a0b5c] text-soft shadow-[0_0_0_2px_#c79bff,0_8px_20px_rgba(0,0,0,.5)]" : "bg-gradient-to-b from-green to-green-deep text-ink shadow-[0_0_0_2px_var(--color-yellow),0_8px_20px_rgba(0,0,0,.5)]"}`}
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
          }} serverOffset={ctl.serverOffset} still={ctl.still} />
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
  target = null,
  mini = false,
}: {
  player?: MatchPlayerView;
  label: string;
  me?: boolean;
  scoreTarget: number;
  compact?: boolean;
  /** Group tables: just the face, the score and the number, so seven opponents fit beside your card. */
  mini?: boolean;
  elimination?: boolean;
  powers?: boolean;
  /** This player's number this round (shown on the card so everyone always sees who called what). */
  target?: number | null;
}) {
  if (!player) return null;
  const dots = elimination ? 0 : Math.min(10, scoreTarget || 0);
  const out = player.escaped;
  const live = (player.powers ?? []).filter((p) => p.usesLeft > 0);
  if (mini)
    return (
      <div className={`relative shrink-0 ${out ? "opacity-80" : ""}`} title={`${player.displayName}: ${elimination ? (out ? "escaped" : "still in") : player.score}`}>
        <Avatar id={player.avatarId} name={player.displayName} size={28} bot={player.isBot} ring={out || me ? palette.greenGlow : player.connected ? palette.yellow : palette.coral} />
        <span className={`absolute -right-1.5 -top-1.5 min-w-[18px] rounded-full bg-ink-deep px-1 text-center font-[family-name:var(--font-heading)] text-[12px] leading-[18px] ${me ? "text-green-glow shadow-[0_0_0_1.5px_var(--color-green-glow)]" : "text-yellow shadow-[0_0_0_1.5px_var(--color-yellow)]"}`}>
          {elimination ? (out ? "✓" : "•") : player.score}
        </span>
        {target != null && !out && (
          <span className={`anim-pop absolute -bottom-2 left-1/2 z-10 -translate-x-1/2 whitespace-nowrap rounded-full px-1.5 ${me ? "bg-green-glow" : "bg-yellow"} font-[family-name:var(--font-heading)] text-[11px] leading-4 text-ink shadow-[0_2px_0_rgba(0,0,0,.45)]`} aria-label={`${player.displayName}'s number ${target}`}>
            {target}
          </span>
        )}
      </div>
    );
  return (
    <div
      className={`relative flex shrink-0 items-center gap-2 rounded-2xl p-1.5 pr-3 ${out ? "bg-gradient-to-br from-[#0f4d3a] to-ink-soft opacity-80 shadow-[0_0_0_2px_var(--color-green-glow)]" : me ? "bg-gradient-to-br from-green-deep to-ink-soft shadow-[0_0_0_2px_var(--color-green-glow)]" : "bg-gradient-to-br from-[#5a3d10] to-ink-soft shadow-[0_0_0_2px_var(--color-yellow)]"} ${compact ? "pr-2" : ""}`}
      title={out ? `${player.displayName} escaped${player.placement ? ` · place ${player.placement}` : ""}` : player.displayName}
    >
      <Avatar id={player.avatarId} name={player.displayName} size={compact ? 34 : 44} bot={player.isBot} ring={out ? palette.greenGlow : player.connected ? (me ? palette.greenGlow : palette.yellow) : palette.coral} />
      {target != null && !out && (
        <span
          className={`anim-pop absolute -bottom-2 left-1/2 z-10 flex -translate-x-1/2 items-center gap-0.5 whitespace-nowrap rounded-full px-2 py-0.5 font-[family-name:var(--font-heading)] text-sm leading-none shadow-[0_2px_0_rgba(0,0,0,.45)] ${me ? "bg-green-glow text-ink" : "bg-yellow text-ink"}`}
          title={`${me ? "Your" : `${player.displayName}'s`} number: ${target}`}
          aria-label={`${me ? "Your" : `${player.displayName}'s`} number ${target}`}
        >
          🎯 {target}
        </span>
      )}
      {out && (
        <span className="absolute -left-1 -top-2 rounded-full bg-green-glow px-1.5 text-[10px] font-black uppercase leading-4 text-ink shadow-[0_2px_0_#075c40]">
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
    <section className={`panel mt-3 p-3 ${escaped ? "!shadow-[inset_0_1px_0_rgba(255,255,255,.18),0_0_0_2px_#3a2a12,0_0_0_4px_var(--color-green-glow),0_14px_30px_rgba(0,0,0,.55)]" : "flat"}`} aria-label="Standings">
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

/**
 * The end of a match for someone who only watched: who won and the final score, and the way back. No rewards, missions, rematch or
 * "you lose": a watcher never played and earns nothing.
 */
function SpectatorResult({ match }: { match: MatchView }) {
  const result = match.result!;
  const byScore = [...match.players].sort((a, b) => b.score - a.score);
  const winners = match.players.filter((p) => result.winners.includes(p.playerId));
  const shared = (result.sharedDraw ?? []).map((id) => match.players.find((p) => p.playerId === id)?.displayName).filter(Boolean);
  const headline =
    result.outcome === "Drawn"
      ? shared.length > 1
        ? `${shared.join(" and ")} drew`
        : "It's a draw"
      : winners.length === 1
        ? `${winners[0].displayName} won!`
        : winners.length > 1
          ? `${winners.map((w) => w.displayName).join(" and ")} won`
          : "Match over";
  return (
    <section className="panel p-4 text-center" aria-label="Final result">
      <p className="eyebrow !text-sky">You watched</p>
      <h2 className="title-3d gold mt-1 text-3xl leading-tight">{headline}</h2>
      {result.timeUp && <p className="mt-1 text-xs font-black uppercase tracking-[0.15em] text-cream/75">Time ran out</p>}
      <ol className="mt-3 space-y-1.5 text-left">
        {byScore.map((p) => (
          <li key={p.playerId} className={`flex items-center gap-2 rounded-xl px-2 py-1.5 ${result.winners.includes(p.playerId) ? "bg-yellow/15" : "bg-ink-deep/50"}`}>
            <Avatar id={p.avatarId} name={p.displayName} size={30} bot={p.isBot} />
            <span className="min-w-0 flex-1 truncate text-sm font-black">{p.displayName}</span>
            {result.winners.includes(p.playerId) && <span aria-hidden>👑</span>}
            <span className="heading text-lg tabular-nums">{p.score}</span>
          </li>
        ))}
      </ol>
      <Link href={match.tournamentId ? "/tournament" : "/"} className="btn3d yellow mt-4 w-full">
        {match.tournamentId ? "🏆 Back to the tournament" : "Back home"}
      </Link>
    </section>
  );
}
