"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { use, useEffect, useMemo, useRef, useState } from "react";
import { AuctionSheet } from "@/components/AuctionSheet";
import { Avatar } from "@/components/Avatar";
import { Countdown } from "@/components/Countdown";
import { FingerPicker } from "@/components/FingerPicker";
import { Icon } from "@/components/Icon";
import { NumberWheel } from "@/components/NumberWheel";
import { ResultScreen } from "@/components/ResultScreen";
import { RevealBoard } from "@/components/RevealBoard";
import { Shell, SoundToggles } from "@/components/Shell";
import { refreshBalance } from "@/lib/api";
import { playerColors } from "@/lib/assets";
import { copy } from "@/lib/copy";
import { useMatch } from "@/lib/realtime";
import { sfx } from "@/lib/sound";
import { usePrefs, useSession } from "@/lib/session";
import type { TableReveal, TableSeat } from "@/three/TableScene";
import type { RevealStage, TablePhase } from "@/three/TableWorld";

const TableScene = dynamic(() => import("@/three/TableScene").then((m) => m.TableScene), {
  ssr: false,
  loading: () => <div className="mx-auto aspect-[1/1.02] w-full max-w-[460px] animate-pulse rounded-full bg-wood/20" />,
});

const phaseSeconds: Record<string, number> = { Lobby: 4, TargetSelection: 20, FingerSelection: 15, Reveal: 7 };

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
  const reducedMotion = usePrefs((s) => s.reducedMotion);
  const ctl = useMatch(me ? id : null);
  const { match, mine } = ctl;
  const [toast, setToast] = useState<string | null>(null);
  const [pending, setPending] = useState<{ key: string; target?: number | null; finger?: number | null; auctionOpen?: boolean; auctionTarget?: number | null }>({ key: "" });
  const [revealUi, setRevealUi] = useState<{ key: string | null; stage: RevealStage | null; running: number }>({ key: null, stage: null, running: 0 });

  const myId = me?.id ?? "";
  const myPlayer = match?.players.find((p) => p.playerId === myId);
  const spectator = !!match && !myPlayer;

  const phaseKey = `${match?.roundIndex ?? 0}:${match?.phase ?? ""}`;
  const live = pending.key === phaseKey ? pending : { key: phaseKey };
  const patch = (next: Partial<typeof live>) => setPending((prev) => ({ ...(prev.key === phaseKey ? prev : { key: phaseKey }), ...next, key: phaseKey }));

  useEffect(() => {
    if (match?.phase === "Reveal" || match?.phase === "Completed" || match?.phase === "Abandoned" || match?.phase === "FingerSelection") refreshBalance().catch(() => undefined);
  }, [match?.phase]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(t);
  }, [toast]);
  useEffect(() => {
    if (match?.rematchMatchId && match.phase !== "Completed" && match.phase !== "Abandoned") router.replace(`/match/${match.rematchMatchId}`);
  }, [match?.rematchMatchId, match?.phase, router]);

  const selecting = match?.phase === "TargetSelection" || match?.phase === "FingerSelection";
  useCountdownTicks(match?.phaseDeadline, ctl.serverOffset, !!selecting && !spectator);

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
    if (targetLocked || spectator) return;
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
  const finished = phase === "Completed" || phase === "Abandoned";
  const tablePhase: TablePhase = phase === "Lobby" ? "lobby" : phase === "TargetSelection" ? "targets" : phase === "FingerSelection" ? "fingers" : phase === "Reveal" ? "reveal" : "done";
  const opponents = match.players.filter((p) => p.playerId !== myId);
  const activeCount = match.players.filter((p) => p.active).length;
  const stage = revealUi.key === reveal?.key ? revealUi.stage : null;
  const running = revealUi.key === reveal?.key ? revealUi.running : 0;
  const iWon = !!reveal && reveal.winners.includes(myId);

  const banner =
    phase === "Lobby"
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
    <Shell nav={false} className="!px-3" deferCelebrations={!finished}>
      {/* Match HUD */}
      <header className="flex items-center justify-between gap-2">
        <div className="wood-tile px-3 py-1.5">
          <div className="text-[9px] font-black uppercase tracking-[0.2em] text-cream/70">{match.mode === "OneVsOne" ? `First to ${match.scoreTarget}` : `${match.maxRounds} rounds`}</div>
          <div className="heading text-lg leading-tight">
            Round {match.roundIndex || "–"}
            {match.maxRounds ? <span className="text-cream/60"> of {match.maxRounds}</span> : null}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className={`chip ${ctl.status === "live" ? "!text-green-glow" : "!text-yellow"}`} title="Connection">
            <span className={`h-2 w-2 rounded-full ${ctl.status === "live" ? "bg-green-glow" : "bg-yellow"}`} />
            {ctl.status === "live" ? "Live" : "Syncing"}
          </span>
          <SoundToggles />
        </div>
      </header>

      {/* Scoreboard */}
      <section className="mt-3 flex items-center justify-between gap-2" aria-label="Scores">
        <ScoreCard player={myPlayer} label="You" me scoreTarget={match.scoreTarget} />
        <div className="flex shrink-0 flex-col items-center">
          {!finished && phase !== "Lobby" ? <Countdown deadline={match.phaseDeadline} serverOffset={ctl.serverOffset} total={phaseSeconds[phase] ?? 20} size={64} label={phase === "Reveal" ? "next" : "secs"} /> : <span className="heading text-xl text-muted">VS</span>}
        </div>
        <div className="flex min-w-0 flex-1 justify-end gap-1 overflow-x-auto scrollbar-none">
          {opponents.map((o) => (
            <ScoreCard key={o.playerId} player={o} label={o.displayName} scoreTarget={match.scoreTarget} compact={opponents.length > 1} />
          ))}
        </div>
      </section>
      {match.vsComputer && !finished && (
        <p className="mt-2 flex items-center justify-center gap-1 text-[10px] font-black uppercase tracking-[0.2em] text-muted">
          <Icon name="robot" size={14} /> Computer · {match.botDifficulty} · same rules as you
        </p>
      )}

      {finished && match.result ? (
        <main className="mt-4">
          <ResultScreen match={match} me={myId} onRematch={ctl.rematch} />
        </main>
      ) : (
        <main className="mt-3 flex flex-1 flex-col">
          <div className="text-center">
            <h1 key={banner.title} className={`plank anim-pop title-3d ${phase === "Reveal" ? "gold" : ""} text-[1.65rem] leading-none`}>
              {banner.title}
            </h1>
            <p className="mt-2 text-xs font-bold text-cream/80">{banner.sub}</p>
          </div>

          <div className="relative -mx-3 mt-1">
            <TableScene
              phase={tablePhase}
              targets={match.snapshot?.targets ?? null}
              me={myId}
              selected={phase === "TargetSelection" ? selectedTarget : phase === "FingerSelection" ? (mine?.target ?? null) : null}
              interactive={phase === "TargetSelection" && !targetLocked && !spectator}
              inAuction={inAuction}
              seats={seats}
              reveal={reveal}
              reducedMotion={reducedMotion}
              onPick={pickTarget}
              onStage={(s, info) => setRevealUi({ key: reveal?.key ?? null, stage: s, running: info.running })}
              center={center}
              fallback={
                phase === "TargetSelection" && match.snapshot ? (
                  <NumberWheel snapshot={match.snapshot} selected={selectedTarget} locked={!!targetLocked || spectator} players={match.players} me={myId} onPick={pickTarget} inAuction={inAuction} />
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

          {phase === "TargetSelection" && match.snapshot && (
            <div className="mt-1">
              <div className="panel flat flex items-center gap-3 px-3 py-2 text-xs">
                <span className="title-3d gold text-3xl">Σ</span>
                <div className="min-w-0">
                  <div className="heading text-sm">Possible totals this round</div>
                  <div className="font-black text-yellow">{match.snapshot.feasibleTargets.join(", ")}</div>
                  <div className="text-muted">
                    Raw {match.snapshot.reachableRawTotals[0]}–{match.snapshot.reachableRawTotals.at(-1)} with {match.snapshot.playerCount} players. Last digit counts; 0 is 10.
                  </div>
                </div>
              </div>
              <div className="mt-3 grid grid-cols-[1fr_auto] gap-3">
                <button className="btn3d !h-auto flex-col !py-2.5" data-sfx="none" onClick={lock} disabled={selectedTarget == null || !!targetLocked || spectator}>
                  <span className="flex items-center gap-2">
                    <Icon name="lock" size={20} /> {targetLocked ? "Locked!" : copy.lockNumber}
                  </span>
                  <span className="sub">{targetLocked ? `Waiting · ${match.targetLocked.length}/${activeCount} locked` : "Tap a number on the board, then lock am"}</span>
                </button>
                {match.auctionEnabled && (
                  <button className="btn3d yellow !h-auto flex-col !py-2.5" data-sfx="open" disabled={!!targetLocked || spectator} onClick={() => patch({ auctionOpen: true, auctionTarget: selectedTarget ?? null })}>
                    <span className="flex items-center gap-1.5">
                      <i className="coin" style={{ ["--s" as string]: "1.2rem" }} /> {copy.reserve}
                    </span>
                    <span className="sub">{mine?.myBids.length ? `${mine.myBids.length} bid live` : "Bid coins"}</span>
                  </button>
                )}
              </div>
              <p className="mt-2 text-center text-[11px] text-muted">
                {match.auctionEnabled ? `🪙 ${balance?.gameCoinsAvailable ?? "—"} spendable${mine?.heldCredits ? ` (+${mine.heldCredits} held)` : ""}. Reservation is optional; lost bids are refunded.` : match.ranked ? "Auction disabled in ranked matches." : "Reservation auction is off for this table."}
              </p>
            </div>
          )}

          {phase === "FingerSelection" && match.snapshot && myPlayer && (
            <div className="mt-1">
              <FingerPicker feasibility={match.snapshot.playerFingers[myId]} selected={selectedFinger} locked={!!fingerLocked} skin={myPlayer.handSkin} onPick={pickFinger} />
              <div className="wood-tile mt-3 flex items-center justify-center gap-2 px-3 py-2 text-sm font-bold text-cream">
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-yellow font-black text-ink">!</span> {copy.noRepeat}
              </div>
              <button className="btn3d xl mt-3 w-full" data-sfx="none" onClick={lock} disabled={selectedFinger == null || !!fingerLocked}>
                <Icon name="lock" size={24} /> {fingerLocked ? `Locked · ${match.fingerLocked.length}/${activeCount}` : `${copy.lockFingers} ›`}
              </button>
            </div>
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

          {!spectator && (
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
        <div role="status" className="anim-pop fixed inset-x-0 bottom-6 z-50 mx-auto w-fit max-w-[90%] rounded-xl bg-coral px-4 py-2 text-sm font-black text-ink shadow-lg">
          {toast}
        </div>
      )}

      {live.auctionOpen && (
        <AuctionSheet onClose={() => patch({ auctionOpen: false })} auctions={match.auctions} mine={mine} me={myId} available={balance?.gameCoinsAvailable ?? 0} initialTarget={live.auctionTarget ?? null} onBid={ctl.placeBid} serverOffset={ctl.serverOffset} />
      )}
    </Shell>
  );
}

function ScoreCard({ player, label, me = false, scoreTarget, compact = false }: { player?: { avatarId: string; displayName: string; isBot: boolean; score: number; connected: boolean; active: boolean }; label: string; me?: boolean; scoreTarget: number; compact?: boolean }) {
  if (!player) return null;
  const dots = Math.min(10, scoreTarget || 0);
  return (
    <div className={`relative flex items-center gap-2 rounded-2xl p-1.5 pr-3 ${me ? "bg-gradient-to-br from-green-deep to-ink-soft shadow-[0_0_0_2px_#2ed38f]" : "bg-gradient-to-br from-[#5a3d10] to-ink-soft shadow-[0_0_0_2px_#f6c744]"} ${compact ? "pr-2" : ""}`}>
      <Avatar id={player.avatarId} name={player.displayName} size={compact ? 34 : 44} bot={player.isBot} ring={player.connected ? (me ? "#2ed38f" : "#f6c744") : "#f05d4e"} />
      <div className="min-w-0">
        {!compact && (
          <div className="max-w-[5.5rem] truncate text-[10px] font-black uppercase tracking-wider text-cream/80">
            {label}
            {!player.active ? " (left)" : ""}
          </div>
        )}
        <div className={`title-3d digits ${me ? "green" : "gold"} text-[1.8rem] leading-none`}>{player.score}</div>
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
