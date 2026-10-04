"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { use, useEffect, useMemo, useState } from "react";
import { AuctionSheet } from "@/components/AuctionSheet";
import { Avatar } from "@/components/Avatar";
import { Countdown } from "@/components/Countdown";
import { FingerPicker } from "@/components/FingerPicker";
import { NumberWheel } from "@/components/NumberWheel";
import { ResultScreen } from "@/components/ResultScreen";
import { RevealBoard } from "@/components/RevealBoard";
import { PrefsToggles, Shell } from "@/components/Shell";
import { refreshBalance } from "@/lib/api";
import { sfx } from "@/lib/audio";
import { copy } from "@/lib/copy";
import { useMatch } from "@/lib/realtime";
import { useSession } from "@/lib/session";

const phaseSeconds: Record<string, number> = { Lobby: 4, TargetSelection: 20, FingerSelection: 15, Reveal: 7 };

export default function MatchPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const me = useSession((s) => s.player);
  const balance = useSession((s) => s.balance);
  const ctl = useMatch(me ? id : null);
  const { match, mine } = ctl;
  const [toast, setToast] = useState<string | null>(null);
  // Optimistic selections are keyed by round+phase so they reset automatically when the server moves on.
  const [pending, setPending] = useState<{ key: string; target?: number | null; finger?: number | null; auctionOpen?: boolean; auctionTarget?: number | null }>({ key: "" });

  const myId = me?.id ?? "";
  const myPlayer = match?.players.find((p) => p.playerId === myId);
  const spectator = !!match && !myPlayer;

  const phaseKey = `${match?.roundIndex ?? 0}:${match?.phase ?? ""}`;
  const live = pending.key === phaseKey ? pending : { key: phaseKey };
  const pendingTarget = live.target ?? null;
  const pendingFinger = live.finger ?? null;
  const auctionOpen = live.auctionOpen ?? false;
  const auctionTarget = live.auctionTarget ?? null;
  const patch = (next: Partial<typeof live>) => setPending((prev) => ({ ...(prev.key === phaseKey ? prev : { key: phaseKey }), ...next, key: phaseKey }));

  // Refresh the wallet after auctions settle and results land.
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

  const inAuction = useMemo(() => new Set(match?.auctions.filter((a) => a.status === "Open" && a.bidCount > 0).map((a) => a.target) ?? []), [match?.auctions]);
  const selectedTarget = mine?.target ?? pendingTarget;
  const selectedFinger = mine?.finger ?? pendingFinger;

  async function pickTarget(t: number) {
    sfx.tap();
    patch({ target: t });
    const r = await ctl.selectTarget(t);
    if (!r.ok) {
      patch({ target: null });
      setToast(r.message ?? "That number is not available.");
    }
  }
  async function pickFinger(v: number) {
    sfx.tap();
    patch({ finger: v });
    const r = await ctl.selectFinger(v);
    if (!r.ok) {
      patch({ finger: null });
      setToast(r.message ?? copy.noRepeat);
    }
  }
  async function lock() {
    const r = await ctl.lock();
    if (r.ok) sfx.lock();
    else setToast(r.message ?? "Could not lock.");
  }

  if (!me || !match) {
    return (
      <Shell nav={false}>
        <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
          <div className="h-12 w-12 animate-spin rounded-full border-4 border-white/10 border-t-green-glow" aria-hidden />
          <p className="text-sm text-muted">{ctl.error ?? "Setting the table…"}</p>
          {ctl.error && (
            <Link href="/" className="btn btn-ghost">
              Back home
            </Link>
          )}
        </div>
      </Shell>
    );
  }

  const phase = match.phase;
  const opponents = match.players.filter((p) => p.playerId !== myId);
  const finished = phase === "Completed" || phase === "Abandoned";
  const total = phaseSeconds[phase] ?? 20;
  const lockedTargets = match.targetLocked.length;
  const lockedFingers = match.fingerLocked.length;

  return (
    <Shell nav={false}>
      <header className="flex items-center justify-between gap-2">
        <div className="card px-3 py-1.5">
          <div className="text-[10px] uppercase tracking-widest text-muted">
            {match.mode === "OneVsOne" ? `First to ${match.scoreTarget}` : `${match.maxRounds} rounds`}
          </div>
          <div className="display text-sm">
            Round {match.roundIndex || "–"}
            {match.maxRounds ? ` of ${match.maxRounds}` : ""}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className={`chip ${ctl.status === "live" ? "!text-green-glow" : "!text-yellow"}`} title="Connection">
            {ctl.status === "live" ? "● live" : ctl.status === "polling" ? "◌ syncing" : "…"}
          </span>
          <PrefsToggles />
        </div>
      </header>

      {match.vsComputer && (
        <p className="mt-2 text-center text-[11px] uppercase tracking-[0.25em] text-muted">
          Opponent: <b className="text-soft">Computer</b> ({match.botDifficulty}) · same rules as you
        </p>
      )}

      {/* Score strip */}
      <section className="mt-3 flex items-stretch justify-between gap-2" aria-label="Scores">
        <ScoreCard player={myPlayer} label="You" me scoreTarget={match.scoreTarget} />
        <div className="flex flex-col items-center justify-center">
          {phase !== "Lobby" && !finished && <Countdown deadline={match.phaseDeadline} serverOffset={ctl.serverOffset} total={total} size={70} label={phase === "Reveal" ? "next" : "secs"} />}
          {phase === "Lobby" && <span className="display text-sm text-muted">Starting…</span>}
        </div>
        <div className="flex max-w-[45%] gap-1 overflow-x-auto scrollbar-none">
          {opponents.map((o) => (
            <ScoreCard key={o.playerId} player={o} label={o.displayName} scoreTarget={match.scoreTarget} />
          ))}
        </div>
      </section>

      {spectator && <p className="mt-2 text-center text-xs text-yellow">You are watching this match.</p>}

      <main className="mt-4 flex-1">
        {phase === "Lobby" && (
          <div className="card p-6 text-center">
            <div className="text-5xl" aria-hidden>
              ✋
            </div>
            <h2 className="display mt-2 text-2xl">Get ready</h2>
            <p className="text-sm text-muted">Everybody gathers. Everybody chooses. Everybody drops.</p>
            <div className="mt-3 flex flex-wrap justify-center gap-1">
              {match.ruleChips.map((c) => (
                <span key={c} className="chip">
                  {c}
                </span>
              ))}
            </div>
          </div>
        )}

        {phase === "TargetSelection" && match.snapshot && (
          <div>
            <h2 className="display text-center text-3xl text-yellow">{copy.pickNumber}</h2>
            <p className="mb-3 text-center text-xs text-muted">{copy.pickHint}</p>
            <NumberWheel snapshot={match.snapshot} selected={selectedTarget} locked={!!mine?.targetLocked || spectator} players={match.players} me={myId} onPick={pickTarget} inAuction={inAuction} />
            <div className="card mt-3 flex items-center gap-3 p-3 text-xs">
              <span className="display text-2xl text-yellow">Σ</span>
              <div>
                <div className="font-bold">Possible totals this round</div>
                <div className="text-muted">
                  {match.snapshot.feasibleTargets.join(", ")} · raw {match.snapshot.reachableRawTotals[0]}–{match.snapshot.reachableRawTotals.at(-1)} with {match.snapshot.playerCount} players
                </div>
                <div className="text-muted">Last digit counts; a total ending in 0 is target 10.</div>
              </div>
            </div>
            <p className="mt-2 text-center text-xs text-muted">
              {lockedTargets}/{match.players.filter((p) => p.active).length} locked
            </p>
            <div className="mt-3 grid grid-cols-[1fr_auto] gap-2">
              <button className="btn btn-primary flex-col !py-3" onClick={lock} disabled={selectedTarget == null || !!mine?.targetLocked || spectator}>
                <span>🔒 {mine?.targetLocked ? "Locked" : copy.lockNumber}</span>
                <span className="text-xs font-semibold opacity-80">{mine?.targetLocked ? "Waiting for others" : "Confirm your choice for this round."}</span>
              </button>
              {match.auctionEnabled && (
                <button
                  className="btn btn-yellow flex-col !py-3"
                  disabled={!!mine?.targetLocked || spectator}
                  onClick={() => patch({ auctionOpen: true, auctionTarget: selectedTarget ?? null })}
                >
                  <span>🪙 {copy.reserve}</span>
                  <span className="text-xs font-semibold opacity-80">{mine?.myBids.length ? `${mine.myBids.length} bid${mine.myBids.length > 1 ? "s" : ""} live` : "Bid with coins"}</span>
                </button>
              )}
            </div>
            {match.auctionEnabled ? (
              <p className="mt-2 text-center text-[11px] text-muted">
                You have 🪙 {balance?.gameCoinsAvailable ?? "—"} spendable{mine?.heldCredits ? ` (+${mine.heldCredits} held in bids)` : ""}. Reservation is optional; lost bids are refunded.
              </p>
            ) : (
              <p className="mt-2 text-center text-[11px] text-muted">{match.ranked ? "Auction disabled in ranked matches." : "Reservation auction is off for this table."}</p>
            )}
          </div>
        )}

        {phase === "FingerSelection" && match.snapshot && myPlayer && (
          <div>
            <h2 className="display text-center text-3xl text-yellow">{copy.layFingers}</h2>
            <p className="mb-3 text-center text-xs text-muted">
              Choose a number (0 – 5). Your target is <b className="text-soft">{mine?.target ?? match.selectedTargets[myId]}</b>
              {mine?.autoSelectedTarget ? " (auto-picked when time ran out)" : ""}.
            </p>
            <FingerPicker feasibility={match.snapshot.playerFingers[myId]} selected={selectedFinger} locked={!!mine?.fingerLocked} skin={myPlayer.handSkin} onPick={pickFinger} />
            <div className="card mt-3 px-3 py-2 text-center text-xs text-muted">⚠️ {copy.noRepeat}</div>
            <p className="mt-2 text-center text-xs text-muted">
              {lockedFingers}/{match.players.filter((p) => p.active).length} locked · targets: {Object.entries(match.selectedTargets).map(([pid, t]) => `${pid === myId ? "you" : match.players.find((p) => p.playerId === pid)?.displayName} ${t}`).join(" · ")}
            </p>
            <button className="btn btn-primary mt-3 w-full" onClick={lock} disabled={selectedFinger == null || !!mine?.fingerLocked}>
              🔒 {mine?.fingerLocked ? "Locked — waiting for the drop" : `${copy.lockFingers} ›`}
            </button>
          </div>
        )}
        {phase === "FingerSelection" && spectator && <p className="text-center text-sm text-muted">Players are laying their fingers…</p>}

        {phase === "Reveal" && match.lastResult && (
          <div>
            <h2 className="display text-center text-3xl text-yellow">Otungbede!</h2>
            <p className="mb-3 text-center text-xs text-muted">All hands down!</p>
            <RevealBoard key={match.lastResult.resultHash} result={match.lastResult} players={match.players} me={myId} />
            <p className="mt-3 text-center text-sm">
              {match.lastResult.winners.includes(myId) ? <span className="text-green-glow">You hit {match.lastResult.transformedTotal}! Round is yours.</span> : match.lastResult.winners.length ? <span className="text-coral">{match.players.find((p) => p.playerId === match.lastResult!.winners[0])?.displayName} hit it this round.</span> : <span className="text-muted">Nobody hit the total. The chant continues.</span>}
            </p>
          </div>
        )}

        {finished && match.result && (
          <ResultScreen
            match={match}
            me={myId}
            onRematch={async () => {
              const id = await ctl.rematch();
              return id;
            }}
          />
        )}
      </main>

      {!finished && !spectator && (
        <button
          className="mt-4 self-center text-xs text-muted underline"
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

      {toast && (
        <div role="status" className="fixed inset-x-0 bottom-6 z-50 mx-auto w-fit max-w-[90%] rounded-xl bg-coral px-4 py-2 text-sm font-bold text-ink shadow-lg anim-pop">
          {toast}
        </div>
      )}

      {auctionOpen && <AuctionSheet onClose={() => patch({ auctionOpen: false })} auctions={match.auctions} mine={mine} me={myId} available={balance?.gameCoinsAvailable ?? 0} initialTarget={auctionTarget} onBid={ctl.placeBid} serverOffset={ctl.serverOffset} />}
    </Shell>
  );
}

function ScoreCard({ player, label, me = false, scoreTarget }: { player?: { avatarId: string; displayName: string; isBot: boolean; score: number; connected: boolean; active: boolean }; label: string; me?: boolean; scoreTarget: number }) {
  if (!player) return null;
  const dots = Math.min(10, scoreTarget || 0);
  return (
    <div className={`card flex min-w-[7rem] items-center gap-2 p-2 ${me ? "!border-green-glow/60" : "!border-yellow/40"}`}>
      <Avatar id={player.avatarId} name={player.displayName} size={36} bot={player.isBot} ring={player.connected ? (me ? "#2ed38f" : "#f6c744") : "#f05d4e"} />
      <div className="min-w-0">
        <div className="truncate text-[11px] font-bold uppercase tracking-wider text-muted">
          {label}
          {player.isBot ? " 🤖" : ""}
          {!player.active ? " (left)" : ""}
        </div>
        <div className={`display text-2xl leading-none ${me ? "text-green-glow" : "text-yellow"}`}>{player.score}</div>
        {dots > 0 && (
          <div className="mt-1 flex gap-0.5" aria-hidden>
            {Array.from({ length: dots }).map((_, i) => (
              <span key={i} className={`h-1.5 w-1.5 rounded-full ${i < player.score ? (me ? "bg-green-glow" : "bg-yellow") : "bg-white/15"}`} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
