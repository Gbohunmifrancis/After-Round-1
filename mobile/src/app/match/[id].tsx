import { LinearGradient } from "expo-linear-gradient";
import { Redirect, router, useLocalSearchParams } from "expo-router";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { AccessibilityInfo, ActivityIndicator, BackHandler, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AuctionSheet } from "@/components/match/AuctionSheet";
import { copy, Countdown, FingerPicker, NumberPad, speedInfo } from "@/components/match/Parts";
import { ResultScreen, RevealBoard } from "@/components/match/Result";
import { OracleToggle, OracleWhisper, useOracle, whisperNotes } from "@/components/match/Oracle";
import { SlapDuel } from "@/components/match/SlapDuel";
import { ChantStrip, GbedeBurst, LoopOffer, PowerBadges, ThirdEyePanel, TurnPrompt, powerLook, useChant } from "@/components/match/Table";
import { useCached } from "@/lib/cache";
import { sfx, sound } from "@/lib/sound";
import { api, refreshBalance } from "@/shared/api";
import { img, playerColors } from "@/shared/assets";
import { contentUrl } from "@/shared/game-api";
import { useMatch, type PlayerEscapedPayload, type PowerUsedPayload } from "@/shared/realtime";
import { isGuestSession, usePrefs, useSession } from "@/shared/session";
import type { GameEvent, MatchPlayerView, MatchView, ShopItemView } from "@/shared/types";
import type { TableReveal, TableSeat } from "@/three/TableScene";
import type { RevealStage, TablePhase } from "@/three/TableWorld";
import { Avatar, Backdrop, Btn, Chip, Eyebrow, Title, WoodTile } from "@/ui/kit";
import { Icon } from "@/ui/Icon";
import { confirm, toast } from "@/ui/overlays";
import { C, F } from "@/ui/theme";

// three.js (~0.8 MB of JS) is evaluated when a match opens, not at app launch: Expo Router loads every route module up front.
const TableScene = lazy(() => import("@/three/TableScene").then((m) => ({ default: m.TableScene })));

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
    default:
      return 4;
  }
}

type Note = { id: number; tone: "power" | "escape"; icon: string; text: string };

/** Power uses and escapes as table announcements (socket events at once; the view's logs backfill anything missed). */
function useTableNotes(match: MatchView | null, me: string, subscribe: (fn: (evt: GameEvent) => void) => () => void) {
  const [notes, setNotes] = useState<Note[]>([]);
  const counter = useRef(0);
  const seen = useRef({ powers: new Set<string>(), escapes: new Set<string>() });
  const matchRef = useRef(match);
  useEffect(() => {
    matchRef.current = match;
  });
  const name = (id: string) => (id === me ? "You" : (matchRef.current?.players.find((p) => p.playerId === id)?.displayName ?? "Someone"));
  const push = (n: Omit<Note, "id">) => {
    const id = ++counter.current;
    setNotes((l) => [...l.slice(-2), { ...n, id }]);
    setTimeout(() => setNotes((l) => l.filter((x) => x.id !== id)), 4200);
  };
  useEffect(
    () =>
      subscribe((evt) => {
        if (evt.type === "PowerUsed") {
          const p = evt.payload as PowerUsedPayload;
          const key = `${evt.roundIndex}|${p.playerId}|${p.power}|${p.detail}`;
          if (seen.current.powers.has(key)) return;
          seen.current.powers.add(key);
          sfx("power");
          push({ tone: "power", icon: powerLook(p.power).icon, text: `${name(p.playerId)} used ${p.name}: ${p.detail}` });
        } else if (evt.type === "PlayerEscaped") {
          const p = evt.payload as PlayerEscapedPayload;
          if (seen.current.escapes.has(p.playerId)) return;
          seen.current.escapes.add(p.playerId);
          push({ tone: "escape", icon: "🏃🏾", text: p.playerId === me ? `You escaped${p.placement ? ` in place ${p.placement}` : ""}! Watch the rest.` : `${name(p.playerId)} escaped${p.placement ? ` · place ${p.placement}` : ""}!` });
        }
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [subscribe],
  );
  return notes;
}

/** A live match (the web's app/match/[id]/page.tsx): HUD, scores, the 3D table, number pad, finger picker, duel and result. */
function MatchScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const me = useSession((x) => x.player);
  const balance = useSession((x) => x.balance);
  const guest = useSession(isGuestSession);
  const reducedMotion = usePrefs((p) => p.reducedMotion);
  const ctl = useMatch(me ? (id ?? null) : null);
  const { match, mine } = ctl;
  // The Oracle's Whisper: story levels at their hint level, and an on/off switch in normal non-ranked matches.
  const oracle = useOracle(match, mine, ctl.refresh, (m) => toast(m, "bad"));
  const [pending, setPending] = useState<{ key: string; target?: number | null; finger?: number | null; auctionOpen?: boolean; auctionTarget?: number | null }>({ key: "" });
  const [revealUi, setRevealUi] = useState<{ key: string | null; stage: RevealStage | null }>({ key: null, stage: null });
  const [peekBusy, setPeekBusy] = useState(false);
  const [duel, setDuel] = useState<{ matchId: string | null; seen: boolean; done: boolean }>({ matchId: null, seen: false, done: false });
  const myId = me?.id ?? "";
  const notes = useTableNotes(match, myId, ctl.subscribe);

  // The table sits in the player's room (their equipped room theme's backdrop).
  const catalog = useCached<ShopItemView[]>(me ? `${me.id}:catalog` : null, () => api.catalog(), [me?.id]);
  const backdrop = useMemo(() => {
    const bg = catalog.data?.find((i) => i.id === me?.equippedRoomTheme)?.assets?.background;
    return bg ? img(contentUrl(bg)) : img("/assets/generated/locations/lagos-night-rooftop.webp");
  }, [catalog.data, me?.equippedRoomTheme]);

  const duelState = duel.matchId === (match?.matchId ?? null) ? duel : { matchId: match?.matchId ?? null, seen: false, done: false };
  useEffect(() => {
    if (match?.phase === "SlapDuel" && !duelState.seen) setDuel({ ...duelState, seen: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [match?.phase]);

  const phaseKey = `${match?.roundIndex ?? 0}:${match?.phase ?? ""}`;
  const live = pending.key === phaseKey ? pending : { key: phaseKey };
  const patch = (next: Partial<typeof live>) => setPending((prev) => ({ ...(prev.key === phaseKey ? prev : { key: phaseKey }), ...next, key: phaseKey }));

  useEffect(() => {
    if (match?.phase && ["Reveal", "Completed", "Abandoned", "FingerSelection", "SlapDuel"].includes(match.phase)) refreshBalance().catch(() => undefined);
  }, [match?.phase]);
  useEffect(() => {
    if (match?.rematchMatchId && match.phase !== "Completed" && match.phase !== "Abandoned") router.replace(`/match/${match.rematchMatchId}`);
  }, [match?.rematchMatchId, match?.phase]);

  // The table's music: the woro chant while playing.
  useEffect(() => {
    sound.setTrack("chant");
    return () => sound.setTrack("lobby");
  }, []);

  const myPlayer = match?.players.find((p) => p.playerId === myId);
  const spectator = !!match && !myPlayer;
  const elimination = match?.format === "Elimination";
  const escaped = !!myPlayer?.escaped || !!mine?.spectating;
  const watching = spectator || escaped || (!!myPlayer && !myPlayer.active);
  const phase = match?.phase;
  const finished = (phase === "Completed" || phase === "Abandoned") && !(phase === "Completed" && duelState.seen && !duelState.done && !!match?.result?.duels?.length);

  // Countdown ticks in the last three seconds of your turn.
  const selecting = phase === "TargetSelection" || phase === "FingerSelection";
  const lastTick = useRef<number | null>(null);
  useEffect(() => {
    if (!match?.phaseDeadline || !selecting || watching) return;
    const t = setInterval(() => {
      const left = Math.ceil((Date.parse(match.phaseDeadline!) - (Date.now() + ctl.serverOffset)) / 1000);
      if (left !== lastTick.current && left > 0 && left <= 3) sfx(left <= 2 ? "tickUrgent" : "tick");
      lastTick.current = left;
    }, 200);
    return () => clearInterval(t);
  }, [match?.phaseDeadline, ctl.serverOffset, selecting, watching]);

  const chant = useChant(match, !!match);

  async function leave() {
    if (!match || finished || watching) return router.back();
    const ok = await confirm({ title: "Leave the match?", message: "You'll forfeit it. In a 1v1 the slap duel still runs as a loss.", confirm: "Leave and forfeit", cancel: "Stay and play", emoji: "🏃🏾" });
    if (!ok) return;
    await ctl.leave().catch(() => undefined);
    router.dismissTo("/");
  }

  // Android back: the same confirm as the Leave button.
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      void leave();
      return true;
    });
    return () => sub.remove();
  });

  const inAuction = useMemo(() => new Set(match?.auctions.filter((a) => a.status === "Open" && a.bidCount > 0).map((a) => a.target) ?? []), [match?.auctions]);
  const selectedTarget = mine?.target ?? live.target ?? null;
  const selectedFinger = mine?.finger ?? live.finger ?? null;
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
      target: match.phase === "TargetSelection" ? (p.playerId === myId ? selectedTarget : null) : (match.selectedTargets[p.playerId] ?? null),
    }));
  }, [match, myId, selectedTarget]);

  // Crowded tables: the "picked" strip shows for a few seconds at the start of each drop, then gets out of the table's way.
  const [picksHiddenFor, setPicksHiddenFor] = useState<string | null>(null);
  const dropKey = match?.phase === "FingerSelection" ? `${match.matchId}:${match.roundIndex}:${match.lastResult?.resultHash ?? ""}` : null;
  useEffect(() => {
    if (!dropKey) return;
    const t = setTimeout(() => setPicksHiddenFor(dropKey), 4200);
    return () => clearTimeout(t);
  }, [dropKey]);

  const reveal: TableReveal | null = useMemo(() => {
    const r = match?.lastResult;
    if (!r || (match?.phase !== "Reveal" && match?.phase !== "Completed" && match?.phase !== "Abandoned")) return null;
    return { key: r.resultHash, fingers: Object.fromEntries(r.players.map((p) => [p.playerId, p.fingerValue])), winners: r.winners, rawTotal: r.rawTotal, transformedTotal: r.transformedTotal };
  }, [match?.lastResult, match?.phase]);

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
        toast(r.message ?? "That number is not available.", "bad");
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
        toast(r.message ?? copy.noRepeat, "bad");
        return;
      }
      await lock();
    });
  async function lock() {
    const r = await ctl.lock();
    if (r.ok) sfx("lock");
    else {
      sfx("error");
      toast(r.message ?? "Could not lock.", "bad");
    }
  }
  async function peek(playerId: string) {
    setPeekBusy(true);
    const r = await ctl.usePower("ThirdEye", playerId);
    setPeekBusy(false);
    if (!r.ok) toast(r.message ?? "The Third Eye stayed shut.", "bad");
  }

  // TalkBack hears the round as it goes (the hands themselves are only drawn on the table): the lock-in, then every player's fingers,
  // the total, who called it and the score.
  const announceText = (() => {
    if (!match) return "";
    const nameOf = (id: string) => (id === myId ? "You" : (match.players.find((p) => p.playerId === id)?.displayName ?? "Someone"));
    const st = revealUi.key === reveal?.key ? revealUi.stage : null;
    if (match.phase === "Reveal" && reveal && st === "done") {
      const won = reveal.winners.includes(myId);
      const fingers = Object.entries(reveal.fingers)
        .map(([id, f]) => `${nameOf(id)} showed ${f}`)
        .join(", ");
      const who = won ? "You win the round." : reveal.winners.length ? `${reveal.winners.map(nameOf).join(" and ")} called it.` : "Nobody called it.";
      const score = match.players.map((p) => `${p.playerId === myId ? "you" : p.displayName} ${p.score}`).join(", ");
      return `${fingers}. Total ${reveal.transformedTotal}. ${who} Score: ${score}.`;
    }
    if (match.phase === "TargetSelection" && targetLocked && selectedTarget != null) return `Locked ${selectedTarget}. Waiting for the others.`;
    if (match.phase === "FingerSelection" && fingerLocked && selectedFinger != null) return `You laid ${selectedFinger}. Waiting for the others.`;
    return "";
  })();
  useEffect(() => {
    if (announceText) AccessibilityInfo.announceForAccessibility(announceText);
  }, [announceText]);

  if (!me || !match) {
    return (
      <View style={[s.loading, { paddingTop: insets.top }]}>
        <Backdrop source={null} />
        <ActivityIndicator size="large" color={C.yellow} />
        <Text style={s.loadingText}>{ctl.error ?? "Setting the table…"}</Text>
        {ctl.error && <Btn label="Back home" tone="dark" onPress={() => router.dismissTo("/")} />}
      </View>
    );
  }

  const showDuel = phase === "SlapDuel" || (phase === "Completed" && duelState.seen && !duelState.done && !!match.result?.duels?.length);
  const tablePhase: TablePhase = phase === "Lobby" ? "lobby" : phase === "TargetSelection" ? "targets" : phase === "FingerSelection" ? "fingers" : phase === "Reveal" ? "reveal" : "done";
  const opponents = match.players.filter((p) => p.playerId !== myId);
  const activeCount = match.players.filter((p) => p.active).length;
  const stage = revealUi.key === reveal?.key ? revealUi.stage : null;
  const iWon = !!reveal && reveal.winners.includes(myId);
  const myPowers = match.powersEnabled ? (myPlayer?.powers ?? []) : [];
  const thirdEye = myPowers.find((p) => p.kind === "ThirdEye");
  const boardMin = match.snapshot?.targetMin ?? match.targetMin ?? 1;
  const boardMax = match.snapshot?.targetMax ?? match.targetMax ?? 10;
  const previous = match.history?.at(-1);
  const redrop = phase === "FingerSelection" && !!previous && previous.winners.length === 0 && previous.roundIndex === match.roundIndex - 1;
  const banner =
    escaped && !finished
      ? { title: "You don escape!", sub: "You hit your number. Watch the rest fight for the last seat." }
      : phase === "Lobby"
        ? { title: "Get Ready!", sub: "Everybody gathers. Everybody chooses. Everybody drops." }
        : phase === "TargetSelection"
          ? { title: `Round ${match.roundIndex}: Numbers`, sub: "Everybody picks a number. The table waits for all of you." }
          : phase === "FingerSelection"
            ? redrop
              ? { title: "Drop Again!", sub: "Nobody hit am. Same numbers, new hands. Gbede ooh!" }
              : { title: "Hands Ready", sub: "Everybody lays a hand. It stays hidden until all hands drop." }
            : reveal && (stage === "count" || stage === "done")
              ? { title: `Total ${reveal.rawTotal}${reveal.transformedTotal !== reveal.rawTotal ? ` → ${reveal.transformedTotal}` : ""}`, sub: "All hands down!" }
              : { title: "Gbede Ooh!", sub: "All hands down!" };
  // The round's verdict, beside the title (nothing sits on the board over the hands).
  const verdict = phase === "Reveal" && reveal && stage === "done" ? (iWon ? "WIN" : reveal.winners.length ? "MISS" : "NOBODY") : null;
  const verdictColor = iWon ? C.greenGlow : reveal?.winners.length ? C.coral : C.cream;
  const myTurn = !watching && ((phase === "TargetSelection" && !targetLocked) || (phase === "FingerSelection" && !fingerLocked));
  const targetOf = (pid: string): number | null => {
    if (phase === "TargetSelection") {
      if (pid === myId) return selectedTarget;
      return match.snapshot?.targets.find((t) => t.heldBy === pid && (t.status === "Selected" || t.status === "Reserved"))?.target ?? null;
    }
    if (phase === "Lobby" || finished) return null;
    return match.selectedTargets[pid] ?? null;
  };
  const opponentPicks = opponents
    .filter((p) => p.active && !p.escaped && match.selectedTargets[p.playerId] != null)
    .map((p) => ({ name: p.displayName, avatarId: p.avatarId, isBot: p.isBot, target: match.selectedTargets[p.playerId] }));
  // Group tables (4+ at the table): slim score chips and pick badges, so every player fits on one screen with the table.
  const crowded = opponents.length >= 3;
  // A crowded table's big board (5+ players, 25+ numbers): the pad comes up as a sheet over the bottom of the table while you pick,
  // so the table keeps the size it needs for the hands.
  const padSheet = crowded && (match.snapshot?.targets.length ?? 0) > 24;


  const flat = phase === "Reveal" && match.lastResult ? <RevealBoard result={match.lastResult} players={match.players} me={myId} /> : <Text style={s.waitText}>Waiting for the table…</Text>;

  const names = Object.fromEntries(match.players.map((p) => [p.playerId, p.displayName]));
  const targetPanel = match.snapshot ? (
        <View style={{ gap: 6 }}>
          {!(padSheet && targetLocked) && <NumberPad dense={padSheet} snapshot={match.snapshot} selected={selectedTarget} locked={targetLocked} players={match.players} me={myId} onPick={(t) => void pickTarget(t)} inAuction={inAuction} />}
          {oracle.hints && <OracleWhisper oracle={oracle} phase="TargetSelection" roundIndex={match.roundIndex} myTarget={selectedTarget} names={names} />}
          <View style={{ flexDirection: "row", justifyContent: "center", gap: 8 }}>
            {targetLocked && (
              <Chip>
                <Icon name="lock" size={12} color={C.greenGlow} />
                <Text style={{ fontFamily: F.bodyBlack, fontSize: 12, color: C.greenGlow }}>
                  Locked {selectedTarget ?? ""} · {match.targetLocked.length}/{activeCount}
                </Text>
              </Chip>
            )}
            {match.auctionEnabled && !targetLocked && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Number auction: bid to reserve a number"
                hitSlop={6}
                onPress={() => (guest ? toast("Sign up to bid in the auction.", "info") : patch({ auctionOpen: true, auctionTarget: selectedTarget ?? null }))}
              >
                <Chip>
                  <Text style={{ fontFamily: F.bodyBlack, fontSize: 12, color: C.yellow }}>🪙 {copy.reserve}</Text>
                </Chip>
              </Pressable>
            )}
          </View>
        </View>
  ) : null;

  return (
    <View style={{ flex: 1, backgroundColor: C.indigoBg }}>
      <Backdrop source={backdrop} />
      <View style={{ flex: 1, paddingTop: insets.top + 4, paddingBottom: insets.bottom + 8, paddingHorizontal: 12 }}>
        <View style={s.header}>
          <WoodTile style={{ paddingHorizontal: 10, paddingVertical: 4 }}>
            <Text style={s.headEyebrow}>{match.story ? "STORY" : match.mode === "OneVsOne" ? `FIRST TO ${match.scoreTarget}` : elimination ? `ELIMINATION · ${activeCount} LEFT` : `${match.maxRounds} ROUNDS`}</Text>
            <Text style={s.headTitle}>
              Round {match.roundIndex || "–"}
              <Text style={{ color: "rgba(244,235,208,0.6)" }}>
                {match.maxRounds && !elimination ? ` of ${match.maxRounds}` : ""} · {boardMin}–{boardMax}
              </Text>
            </Text>
          </WoodTile>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Chip>
              <View style={[s.dot, { backgroundColor: ctl.status === "live" ? C.greenGlow : C.yellow }]} />
              <Text style={{ fontFamily: F.bodyBlack, fontSize: 12, color: ctl.status === "live" ? C.greenGlow : C.yellow }}>{ctl.status === "live" ? "Live" : "Syncing"}</Text>
            </Chip>
            <Pressable onPress={() => void leave()} accessibilityRole="button" accessibilityLabel={finished ? "Back" : "Leave match"} style={s.leaveBtn} hitSlop={6}>
              <Icon name={finished ? "back" : "x"} size={16} />
            </Pressable>
          </View>
        </View>

        <View style={s.scores}>
          <ScoreCard player={myPlayer} label="You" me scoreTarget={match.scoreTarget} elimination={elimination} target={targetOf(myId)} />
          <View style={{ alignItems: "center" }}>{!finished && phase !== "Lobby" ? <Countdown deadline={match.phaseDeadline} serverOffset={ctl.serverOffset} total={phaseTotal(match)} label={phase === "Reveal" ? "next" : match.overtime ? "left!" : "secs"} /> : <Text style={s.vs}>VS</Text>}</View>
          {crowded ? (
            <View style={{ flex: 1, flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", columnGap: 6, rowGap: 12, paddingTop: 6, paddingBottom: 6 }}>
              {opponents.map((o) => (
                <MiniScore key={o.playerId} player={o} elimination={elimination} target={targetOf(o.playerId)} />
              ))}
            </View>
          ) : (
            <View style={{ flex: 1, flexDirection: "row", justifyContent: "flex-end", gap: 6 }}>
              {opponents.slice(0, 3).map((o) => (
                <ScoreCard key={o.playerId} player={o} label={o.displayName} scoreTarget={match.scoreTarget} compact={opponents.length > 1} elimination={elimination} target={targetOf(o.playerId)} />
              ))}
            </View>
          )}
        </View>
        {myPowers.length > 0 && !finished && (
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, marginTop: 6 }}>
            <Eyebrow>Your powers</Eyebrow>
            <PowerBadges powers={myPowers} />
          </View>
        )}
        {oracle.optional && !finished && !watching && (
          <View style={{ alignItems: "center", marginTop: 6 }}>
            <OracleToggle on={oracle.on} onToggle={oracle.toggle} />
          </View>
        )}
        {match.vsComputer && !finished && (
          <Text style={s.computer}>
            🤖 {match.story ? "STORY" : "COMPUTER"}
            {match.botDifficulty ? ` · ${match.botDifficulty.toUpperCase()}` : ""} · SAME RULES AS YOU
          </Text>
        )}

        <View style={{ flex: 1 }}>
          {showDuel ? (
            <View style={{ flex: 1, justifyContent: "center" }}>
              <SlapDuel match={match} me={myId} subscribe={ctl.subscribe} press={ctl.pressGauge} onDone={() => setDuel({ ...duelState, done: true })} onCoins={() => void refreshBalance().catch(() => undefined)} />
            </View>
          ) : finished && match.result ? (
            <View style={{ flex: 1, justifyContent: "center" }}>
              {match.cancelReason && (
                <WoodTile style={{ padding: 10, marginBottom: 10 }}>
                  <Text style={[s.loadingText, { fontSize: 14 }]}>🤷🏾 {match.cancelReason}</Text>
                </WoodTile>
              )}
              <ResultScreen match={match} me={myId} onRematch={ctl.rematch} />
            </View>
          ) : (
            <View style={{ flex: 1 }}>
              <View style={{ alignItems: "center", marginTop: 6, gap: 2 }}>
                <WoodTile style={{ paddingHorizontal: 18, paddingVertical: 4, flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <Title size={20} tone={phase === "Reveal" ? "gold" : "cream"}>
                    {banner.title}
                  </Title>
                  {verdict && <Text style={[s.verdict, { marginTop: 0, fontSize: 14, borderColor: verdictColor, color: verdictColor }]}>{verdict}</Text>}
                </WoodTile>
                {/* The GBEDE OOH! shout plays over the title, never over the board. */}
                <GbedeBurst show={chant.gbede} />
                <Text style={s.sub}>{banner.sub}</Text>
              </View>
              <View style={{ marginTop: 4 }}>
                <TurnPrompt match={match} me={myId} myTurn={myTurn} watching={watching} serverOffset={ctl.serverOffset} />
              </View>
              <View style={{ flex: 1, justifyContent: "center" }}>
                <Suspense fallback={flat}>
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
                    onPick={(t) => void pickTarget(t)}
                    onStage={(st) => setRevealUi({ key: reveal?.key ?? null, stage: st })}
                    fallback={flat}
                    beatMs={chant.beatMs}
                    bleed={12}
                  />
                </Suspense>
                <ChantStrip line={chant.line} />
              </View>

              {phase === "Lobby" && (
                <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 6 }}>
                  {match.ruleChips.map((c) => (
                    <Chip key={c}>
                      <Icon name="check" size={12} color={C.greenGlow} />
                      <Text style={{ fontFamily: F.bodyBlack, fontSize: 11, color: C.cream }}>{c}</Text>
                    </Chip>
                  ))}
                </View>
              )}

              {phase === "TargetSelection" && match.snapshot && !watching && !padSheet && targetPanel}

              {phase === "FingerSelection" && match.snapshot && myPlayer && !watching && (
                <View style={{ gap: 6 }}>
                  <FingerPicker feasibility={match.snapshot.playerFingers[myId]} selected={selectedFinger} locked={fingerLocked} skin={myPlayer.handSkin} onPick={(v) => void pickFinger(v)} notes={whisperNotes(oracle.whisper)} />
                  {oracle.hints && <OracleWhisper oracle={oracle} phase="FingerSelection" roundIndex={match.roundIndex} myTarget={mine?.target ?? null} names={names} />}
                  {fingerLocked && (
                    <Text style={s.dropped}>
                      Dropped · {match.fingerLocked.length}/{activeCount} hands in
                    </Text>
                  )}
                  <LoopOffer match={match} me={myId} myTarget={mine?.target ?? match.selectedTargets[myId]} />
                  {thirdEye && <ThirdEyePanel usesLeft={thirdEye.usesLeft} opponents={match.players.filter((p) => p.active && p.playerId !== myId)} locked={match.fingerLocked} peeks={mine?.peeks ?? {}} busy={peekBusy} onPeek={(pid) => void peek(pid)} />}
                </View>
              )}
              {watching && (phase === "TargetSelection" || phase === "FingerSelection") && (
                <WoodTile style={{ padding: 8 }}>
                  <Text style={[s.loadingText, { fontSize: 13 }]}>
                    👁 {phase === "TargetSelection" ? `${match.targetLocked.length}/${activeCount} numbers locked` : `${match.fingerLocked.length}/${activeCount} hands locked`} · you&apos;re watching
                  </Text>
                </WoodTile>
              )}
              {phase === "Reveal" && (
                <Text style={[s.revealLine, { color: stage !== "done" ? "rgba(244,235,208,0.8)" : iWon ? C.greenGlow : reveal?.winners.length ? C.coral : C.muted }]}>
                  {stage !== "done" ? copy.drop : iWon ? `You called ${reveal?.transformedTotal}! Round is yours 🎉` : reveal && reveal.winners.length ? `${match.players.find((p) => p.playerId === reveal.winners[0])?.displayName} called it this round.` : "Nobody hit am. Drop again!"}
                </Text>
              )}
            </View>
          )}
        </View>
      </View>

      {phase === "TargetSelection" && !watching && padSheet && !finished && (
        <LinearGradient colors={["rgba(29,35,80,0.96)", "rgba(11,15,42,0.98)"]} style={[s.sheet, { paddingBottom: insets.bottom + 10 }]}>
          {targetPanel}
        </LinearGradient>
      )}
      {phase === "FingerSelection" && !finished && opponentPicks.length > 0 && !(crowded && picksHiddenFor === dropKey) && (
        <View pointerEvents="none" style={[s.picks, { top: insets.top + 6 }]}>
          <LinearGradient colors={["#ffe27a", C.yellowDeep]} style={s.picksInner}>
            {crowded ? (
              <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "center", gap: 6 }}>
                <Text style={[s.picksText, { fontSize: 11, letterSpacing: 1 }]}>PICKED</Text>
                {opponentPicks.map((o) => (
                  <View key={o.name} style={s.pickChip}>
                    <Avatar id={o.avatarId} size={20} isBot={o.isBot} />
                    <Text style={[s.picksText, { fontFamily: F.heading, fontSize: 15 }]}>{o.target}</Text>
                  </View>
                ))}
              </View>
            ) : (
              <Text style={s.picksText}>{opponentPicks.map((o) => `${o.name} picked ${o.target}`).join(" · ")}</Text>
            )}
          </LinearGradient>
        </View>
      )}
      {notes.length > 0 && (
        <View pointerEvents="none" style={[s.notes, { top: insets.top + 50 }]}>
          {notes.map((n) => (
            <LinearGradient key={n.id} colors={n.tone === "power" ? ["#5b1fb8", "#2a0b5c"] : [C.green, C.greenDeep]} style={[s.note, { borderColor: n.tone === "power" ? C.bot : C.yellow }]}>
              <Text style={{ fontSize: 16 }}>{n.icon}</Text>
              <Text style={[s.noteText, n.tone === "escape" && { color: C.ink }]}>{n.text}</Text>
            </LinearGradient>
          ))}
        </View>
      )}
      {live.auctionOpen && (
        <AuctionSheet
          onClose={() => patch({ auctionOpen: false })}
          auctions={match.auctions}
          mine={mine}
          me={myId}
          available={balance?.gameCoinsAvailable ?? 0}
          initialTarget={live.auctionTarget ?? null}
          serverOffset={ctl.serverOffset}
          onBid={async (auctionId, amount) => {
            const o = await ctl.placeBid(auctionId, amount);
            if (o.code === "ACCOUNT_REQUIRED") {
              patch({ auctionOpen: false });
              toast("Sign up to bid in the auction.", "info");
            }
            return o;
          }}
        />
      )}
    </View>
  );
}

/** Group tables: just the face, the score and this round's number, so seven opponents fit beside your card. */
function MiniScore({ player, elimination, target }: { player: MatchPlayerView; elimination: boolean; target: number | null }) {
  const out = player.escaped;
  return (
    <View style={{ opacity: out ? 0.8 : 1 }} accessibilityLabel={`${player.displayName}: ${elimination ? (out ? "escaped" : "still in") : player.score}`}>
      <Avatar id={player.avatarId} size={30} isBot={player.isBot} ring={out ? C.greenGlow : player.connected ? C.yellow : C.coral} />
      <View style={s.miniScore}>
        <Text style={s.miniScoreText}>{elimination ? (out ? "✓" : "•") : player.score}</Text>
      </View>
      {target != null && !out && (
        <View style={[s.target, { backgroundColor: C.yellow, bottom: -9, paddingHorizontal: 5 }]}>
          <Text style={[s.targetText, { fontSize: 10 }]}>{target}</Text>
        </View>
      )}
    </View>
  );
}

function ScoreCard({ player, label, me = false, scoreTarget, compact = false, elimination = false, target = null }: { player?: MatchPlayerView; label: string; me?: boolean; scoreTarget: number; compact?: boolean; elimination?: boolean; target?: number | null }) {
  if (!player) return null;
  const dots = elimination ? 0 : Math.min(10, scoreTarget || 0);
  const out = player.escaped;
  return (
    <LinearGradient colors={out ? ["#0f4d3a", C.inkSoft] : me ? [C.greenDeep, C.inkSoft] : ["#5a3d10", C.inkSoft]} style={[s.card, { borderColor: out || me ? C.greenGlow : C.yellow }]}>
      <View>
        <Avatar id={player.avatarId} size={compact ? 34 : 42} isBot={player.isBot} ring={out ? C.greenGlow : player.connected ? (me ? C.greenGlow : C.yellow) : C.coral} />
        {target != null && !out && (
          <View style={[s.target, { backgroundColor: me ? C.greenGlow : C.yellow }]}>
            <Text style={s.targetText}>🎯 {target}</Text>
          </View>
        )}
      </View>
      <View>
        {!compact && (
          <Text style={s.cardLabel} numberOfLines={1}>
            {label.toUpperCase()}
            {!player.active && !out ? " (LEFT)" : ""}
          </Text>
        )}
        {elimination ? (
          <Title size={compact ? 16 : 20} tone={out || me ? "green" : "gold"}>
            {out ? "Safe" : player.placement ? `#${player.placement}` : "In"}
          </Title>
        ) : (
          <Title size={28} tone={me ? "green" : "gold"}>
            {player.score}
          </Title>
        )}
        {dots > 0 && !compact && (
          <View style={{ flexDirection: "row", gap: 2, marginTop: 2 }}>
            {Array.from({ length: dots }, (_, i) => (
              <View key={i} style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: i < player.score ? (me ? C.greenGlow : C.yellow) : "rgba(255,255,255,0.2)" }} />
            ))}
          </View>
        )}
      </View>
    </LinearGradient>
  );
}

const s = StyleSheet.create({
  loading: { flex: 1, alignItems: "center", justifyContent: "center", gap: 14, padding: 24, backgroundColor: C.indigoBg },
  loadingText: { fontFamily: F.heading, fontSize: 18, color: C.cream, textAlign: "center" },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  headEyebrow: { fontFamily: F.bodyBlack, fontSize: 9, letterSpacing: 2, color: "rgba(244,235,208,0.7)" },
  headTitle: { fontFamily: F.heading, fontSize: 16, color: C.cream },
  dot: { width: 8, height: 8, borderRadius: 4 },
  leaveBtn: { width: 38, height: 38, borderRadius: 19, backgroundColor: C.inkSoft, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: "rgba(255,255,255,0.15)" },
  scores: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 10 },
  vs: { fontFamily: F.heading, fontSize: 20, color: C.muted },
  computer: { fontFamily: F.bodyBlack, fontSize: 10, letterSpacing: 1.5, color: C.muted, textAlign: "center", marginTop: 6 },
  sub: { fontFamily: F.bodyBlack, fontSize: 11, color: "rgba(244,235,208,0.8)", textAlign: "center" },
  waitText: { fontFamily: F.body, fontSize: 13, color: C.muted, textAlign: "center", paddingVertical: 60 },
  centerPill: { alignItems: "center", borderRadius: 999, backgroundColor: "rgba(10,14,34,0.7)", paddingHorizontal: 14, paddingVertical: 4 },
  centerLabel: { fontFamily: F.bodyBlack, fontSize: 9, letterSpacing: 2, color: C.muted },
  total: { fontFamily: F.heading, fontSize: 13, letterSpacing: 2, color: C.cream },
  revealPill: { flexDirection: "row", alignItems: "center", gap: 8, borderRadius: 999, backgroundColor: "rgba(10,14,34,0.85)", paddingLeft: 12, paddingRight: 6, paddingVertical: 3 },
  verdict: { fontFamily: F.title, fontSize: 18, borderWidth: 2, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 1, marginTop: 2, backgroundColor: "rgba(0,0,0,0.3)" },
  dropped: { fontFamily: F.bodyBlack, fontSize: 12, color: C.greenGlow, textAlign: "center" },
  revealLine: { fontFamily: F.heading, fontSize: 17, textAlign: "center", marginTop: 4 },
  picks: { position: "absolute", left: 0, right: 0, alignItems: "center", zIndex: 30 },
  picksInner: { borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6, borderBottomWidth: 5, borderBottomColor: "#7a5208", maxWidth: "94%" },
  picksText: { fontFamily: F.bodyBlack, fontSize: 13, color: C.ink, textAlign: "center" },
  notes: { position: "absolute", left: 12, right: 12, alignItems: "center", gap: 6, zIndex: 31 },
  note: { flexDirection: "row", alignItems: "center", gap: 8, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 8, borderWidth: 2, maxWidth: "100%" },
  noteText: { fontFamily: F.bodyBlack, fontSize: 13, color: C.soft, flexShrink: 1 },
  card: { flexDirection: "row", alignItems: "center", gap: 8, borderRadius: 18, padding: 6, paddingRight: 10, borderWidth: 2 },
  cardLabel: { fontFamily: F.bodyBlack, fontSize: 9, letterSpacing: 1, color: "rgba(244,235,208,0.8)", maxWidth: 80 },
  target: { position: "absolute", bottom: -8, alignSelf: "center", borderRadius: 999, paddingHorizontal: 6, paddingVertical: 1 },
  targetText: { fontFamily: F.heading, fontSize: 11, color: C.ink },
  miniScore: { position: "absolute", right: -6, top: -6, minWidth: 18, borderRadius: 9, paddingHorizontal: 4, backgroundColor: C.inkSoft, borderWidth: 1.5, borderColor: C.yellow, alignItems: "center" },
  miniScoreText: { fontFamily: F.heading, fontSize: 11, lineHeight: 15, color: C.yellow },
  pickChip: { flexDirection: "row", alignItems: "center", gap: 3, borderRadius: 999, backgroundColor: "rgba(0,0,0,0.1)", paddingLeft: 2, paddingRight: 6, paddingVertical: 2 },
  sheet: { position: "absolute", left: 0, right: 0, bottom: 0, zIndex: 25, paddingHorizontal: 12, paddingTop: 10, borderTopLeftRadius: 24, borderTopRightRadius: 24, borderTopWidth: 2, borderColor: C.yellow },
});

/** Opened from a link or a notification while signed out: the sign-in screen, not a spinner that never ends. */
export default function MatchScreenRoute() {
  const signedIn = useSession((x) => !!x.refreshToken);
  if (!signedIn) return <Redirect href="/login" />;
  return <MatchScreen />;
}
