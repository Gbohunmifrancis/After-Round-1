"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Shell, TopBar } from "@/components/Shell";
import { api } from "@/lib/api";
import { useLobbyEvents } from "@/lib/realtime";
import { useSession } from "@/lib/session";

const difficulties = [
  { id: "Chill", emoji: "🙂", title: "Chill", sub: "A relaxed game", tone: "from-green-deep to-green/40 border-green-glow" },
  { id: "Sharp", emoji: "😐", title: "Sharp", sub: "A good challenge", tone: "from-yellow-deep/70 to-yellow/30 border-yellow" },
  { id: "Oga", emoji: "😎", title: "Oga", sub: "For real finger masters", tone: "from-coral-deep/80 to-coral/30 border-coral" },
];

export default function PlayPage() {
  const router = useRouter();
  const player = useSession((s) => s.player);
  const [scoreTarget, setScoreTarget] = useState(5);
  const [searching, setSearching] = useState(false);
  const [waited, setWaited] = useState(0);
  const [suggest, setSuggest] = useState(false);
  const [difficulty, setDifficulty] = useState("Sharp");
  const [auction, setAuction] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const poll = useRef<ReturnType<typeof setInterval> | null>(null);

  useLobbyEvents((type, payload) => {
    if (type === "MatchFound") router.push(`/match/${(payload as { matchId: string }).matchId}`);
  });

  useEffect(() => {
    if (!searching) return;
    poll.current = setInterval(async () => {
      try {
        const s = await api.queueStatus();
        setWaited(s.waitingSeconds);
        setSuggest(s.suggestComputer);
        if (s.status === "matched" && s.matchId) router.push(`/match/${s.matchId}`);
      } catch {
        /* keep polling */
      }
    }, 1500);
    return () => {
      if (poll.current) clearInterval(poll.current);
    };
  }, [searching, router]);

  useEffect(() => () => void api.leaveQueue().catch(() => undefined), []);

  async function start() {
    setError(null);
    try {
      const s = await api.queue(scoreTarget);
      if (s.status === "matched" && s.matchId) router.push(`/match/${s.matchId}`);
      else setSearching(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start matchmaking.");
    }
  }

  async function playComputer() {
    setError(null);
    try {
      const env = await api.computerMatch(difficulty, scoreTarget, auction);
      router.push(`/match/${env.match.matchId}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start a computer match.");
    }
  }

  return (
    <Shell>
      <TopBar title="Play" back="/" />
      {!searching ? (
        <>
          <section className="card p-4">
            <h2 className="display text-lg">Quick match</h2>
            <p className="text-xs text-muted">We pair you with an online player who wants the same game length.</p>
            <div className="mt-3 grid grid-cols-3 gap-2">
              {[3, 5, 10].map((n) => (
                <button key={n} className={`card p-3 text-center ${scoreTarget === n ? "!border-yellow !bg-green/30" : ""}`} onClick={() => setScoreTarget(n)} aria-pressed={scoreTarget === n}>
                  <div className="display text-lg">First to {n}</div>
                  <div className="text-[11px] text-muted">{n === 3 ? "Quick game" : n === 5 ? "Classic mode" : "For real ones"}</div>
                </button>
              ))}
            </div>
            <button className="btn btn-primary mt-3 w-full" onClick={start} disabled={!player}>
              🔎 Find a player
            </button>
          </section>
          <ComputerCard difficulty={difficulty} setDifficulty={setDifficulty} auction={auction} setAuction={setAuction} onPlay={playComputer} />
        </>
      ) : (
        <>
          <section className="card p-5 text-center">
            <div className="mx-auto mb-2 h-16 w-16 animate-spin rounded-full border-4 border-white/10 border-t-green-glow" aria-hidden />
            <h2 className="display text-2xl">{suggest ? "No player found yet" : "Searching for a player…"}</h2>
            <p className="text-sm text-muted">
              {suggest ? "No worries! Play against our computer opponent while we keep searching." : `First to ${scoreTarget}. Waiting ${waited}s.`}
            </p>
            <button
              className="btn btn-ghost mt-3"
              onClick={() => {
                api.leaveQueue().catch(() => undefined);
                setSearching(false);
              }}
            >
              Cancel search
            </button>
          </section>
          <ComputerCard difficulty={difficulty} setDifficulty={setDifficulty} auction={auction} setAuction={setAuction} onPlay={playComputer} highlight={suggest} />
        </>
      )}
      {error && <p className="mt-3 text-sm text-coral">{error}</p>}
    </Shell>
  );
}

function ComputerCard({ difficulty, setDifficulty, auction, setAuction, onPlay, highlight = false }: { difficulty: string; setDifficulty: (d: string) => void; auction: boolean; setAuction: (b: boolean) => void; onPlay: () => void; highlight?: boolean }) {
  return (
    <section className={`card mt-4 overflow-hidden p-4 ${highlight ? "!border-yellow shadow-glow-yellow" : ""}`}>
      <div className="flex items-start gap-3">
        <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-b from-green-deep to-ink-soft text-4xl" aria-hidden>
          🤖
        </div>
        <div>
          <div className="rounded-xl bg-yellow px-3 py-1 text-xs font-extrabold text-ink">I’m your computer opponent! Let’s play!</div>
          <h2 className="display mt-2 text-2xl">Baba Byte</h2>
          <p className="text-[11px] uppercase tracking-widest text-muted">Always fair · always a good game</p>
          <span className="chip mt-1 !bg-green/30 !text-green-glow">🤖 Computer opponent</span>
        </div>
      </div>
      <h3 className="mt-4 text-center text-[11px] font-bold uppercase tracking-[0.3em] text-muted">Choose difficulty</h3>
      <div className="mt-2 grid grid-cols-3 gap-2">
        {difficulties.map((d) => (
          <button key={d.id} className={`rounded-2xl border-2 bg-gradient-to-b p-3 text-center ${d.tone} ${difficulty === d.id ? "shadow-glow-green" : "opacity-70"}`} onClick={() => setDifficulty(d.id)} aria-pressed={difficulty === d.id}>
            <div className="text-2xl" aria-hidden>
              {d.emoji}
            </div>
            <div className="display text-lg">{d.title}</div>
            <div className="text-[11px] text-soft/80">{d.sub}</div>
          </button>
        ))}
      </div>
      <p className="mt-3 text-center text-[11px] font-bold uppercase tracking-[0.3em] text-muted">Game rules (same for both players)</p>
      <div className="mt-2 grid grid-cols-3 gap-2 text-center text-xs">
        <span className="card p-2">✅ Zero allowed</span>
        <span className="card p-2">🚫 No repeat fingers</span>
        <span className="card p-2">🎯 Feasible targets only</span>
      </div>
      <label className="mt-3 flex items-center justify-between rounded-xl bg-ink-soft px-3 py-2 text-sm">
        <span>
          Number reservation auction <span className="block text-[11px] text-muted">Optional, casual only. Costs Game Coins; lost bids refunded.</span>
        </span>
        <input type="checkbox" checked={auction} onChange={(e) => setAuction(e.target.checked)} className="h-5 w-5 accent-green" />
      </label>
      <button className="btn btn-yellow mt-3 w-full flex-col !py-3" onClick={onPlay}>
        <span>▶ Play computer</span>
        <span className="text-xs font-semibold opacity-80">Start a game with Baba Byte</span>
      </button>
      <p className="mt-2 text-center text-[11px] text-muted">The computer follows the same rules as you. Difficulty only changes how well it decides.</p>
    </section>
  );
}
