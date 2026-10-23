"use client";

/* eslint-disable @next/next/no-img-element */
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { Shell, TopBar } from "@/components/Shell";
import { api } from "@/lib/api";
import { characters } from "@/lib/assets";
import { useCharacter } from "@/lib/catalog";
import { useLobbyEvents } from "@/lib/realtime";
import { sfx } from "@/lib/sound";
import { useSession } from "@/lib/session";
import { useInVatar } from "@/lib/vatar";
import { useBusy } from "@/lib/busy";

import { LagosStakes } from "@/components/LagosStakes";
const difficulties = [
  { id: "Chill", face: "🙂", title: "Chill", sub: "A relaxed game", cls: "from-[#1fa874] to-[#0b5b3f] border-green-glow" },
  { id: "Sharp", face: "😐", title: "Sharp", sub: "A good challenge", cls: "from-[#b88a1c] to-[#6b4a0c] border-yellow" },
  { id: "Oga", face: "😎", title: "Oga", sub: "For real finger masters", cls: "from-[#a83a2f] to-[#5c1a14] border-coral" },
];

const modes = [
  { n: 3, title: "First to 3", sub: "Quick game", trophy: "🥉" },
  { n: 5, title: "First to 5", sub: "Classic mode", trophy: "🥈" },
  { n: 10, title: "First to 10", sub: "For real ones", trophy: "🏆" },
];

export default function PlayPage() {
  const router = useRouter();
  const baba = useCharacter("char-baba-byte", { name: "Baba Byte", art: characters.babaByte });
  const player = useSession((s) => s.player);
  const [scoreTarget, setScoreTarget] = useState(5);
  const [searching, setSearching] = useState(false);
  const [waited, setWaited] = useState(0);
  const [suggest, setSuggest] = useState(false);
  const [difficulty, setDifficulty] = useState("Sharp");
  const [auction, setAuction] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const announced = useRef(false);
  // Lagos Life's frame is short: one screen, the computer first (see QuickComputer below).
  const vatar = useInVatar();
  // A new Lagos Life player's first games are welcome games against an easy bot (the server plays them at Chill): the picker says so.
  const newcomer = vatar && !!player && player.matchesPlayed < 3;
  const easedIn = useRef(false);
  useEffect(() => {
    if (!newcomer || easedIn.current) return;
    easedIn.current = true;
    queueMicrotask(() => setDifficulty("Chill"));
  }, [newcomer]);
  // The match is opened once, whichever arrives first (the lobby event or the status poll), and the search stops there.
  const opened = useRef<string | null>(null);
  const openMatch = (matchId: string) => {
    if (opened.current === matchId) return;
    opened.current = matchId;
    setSearching(false);
    sfx("notify");
    router.push(`/match/${matchId}`);
  };

  useLobbyEvents((type, payload) => {
    if (type === "MatchFound") openMatch((payload as { matchId: string }).matchId);
  });

  useEffect(() => {
    if (!searching) return;
    let polling = false;
    const id = setInterval(async () => {
      if (polling) return; // a slow reply must not overlap the next poll
      polling = true;
      try {
        const s = await api.queueStatus();
        setWaited(s.waitingSeconds);
        setSuggest(s.suggestComputer);
        if (s.suggestComputer && !announced.current) {
          announced.current = true;
          sfx("notify");
        }
        if (s.status === "matched" && s.matchId) openMatch(s.matchId);
        else if (s.status === "idle") {
          // Dropped from the queue (the tab was away too long): say so, one tap looks again.
          setSearching(false);
          setError("The search stopped while you were away. Tap Play to look again.");
        }
      } catch {
        /* keep polling */
      } finally {
        polling = false;
      }
    }, 1500);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searching]);

  useEffect(() => () => void api.leaveQueue().catch(() => undefined), []);

  // The league and missions cards link here with ?people=1: start looking for a real player straight away.
  const autoStarted = useRef(false);
  useEffect(() => {
    if (!player || autoStarted.current || new URLSearchParams(window.location.search).get("people") !== "1") return;
    autoStarted.current = true;
    queueMicrotask(() => void start());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [player]);

  async function start() {
    setError(null);
    announced.current = false;
    try {
      opened.current = null;
      const s = await api.queue(scoreTarget);
      if (s.status === "matched" && s.matchId) openMatch(s.matchId);
      else setSearching(true);
    } catch (e) {
      sfx("error");
      setError(e instanceof Error ? e.message : "Could not start matchmaking.");
    }
  }

  const [startingCpu, runPlay] = useBusy();
  const playComputer = () =>
    runPlay(async () => {
    setError(null);
    try {
      // No auction in Lagos Life: its matches are friendly and the Play page there doesn't offer the toggle.
      const env = await api.computerMatch(difficulty, scoreTarget, vatar ? false : auction);
      sfx("whoosh");
      router.push(`/match/${env.match.matchId}`);
    } catch (e) {
      sfx("error");
      setError(e instanceof Error ? e.message : "Could not start a computer match.");
    }
    });

  if (vatar)
    return (
      <Shell hud>
        <QuickComputer
          baba={baba}
          scoreTarget={scoreTarget}
          setScoreTarget={setScoreTarget}
          difficulty={difficulty}
          setDifficulty={setDifficulty}
          onPlay={playComputer}
          onFindPlayer={start}
          searching={searching}
          suggest={suggest}
          waited={waited}
          onCancel={() => {
            api.leaveQueue().catch(() => undefined);
            setSearching(false);
          }}
          canSearch={!!player}
        />
        {error && <p className="mt-2 text-center text-sm font-bold text-coral">{error}</p>}
        <LagosStakes />
      </Shell>
    );

  return (
    <Shell hud>
      <TopBar eyebrow="Count · Guess · Outsmart" title={searching ? (suggest ? "No player found" : "Searching…") : "Play"} back="/" />

      {!searching ? (
        <section className="panel p-4">
          <h2 className="heading text-center text-xl">
            🎮 Select Game <span className="text-yellow">Mode</span>
          </h2>
          <p className="text-center text-xs font-bold text-muted">How many rounds to win?</p>
          <div className="mt-3 grid grid-cols-3 gap-2">
            {modes.map((m) => (
              <button
                key={m.n}
                data-sfx="select"
                onClick={() => setScoreTarget(m.n)}
                aria-pressed={scoreTarget === m.n}
                className={`flex flex-col items-center rounded-2xl px-1 py-3 transition ${scoreTarget === m.n ? "-translate-y-1 bg-gradient-to-b from-green to-green-deep shadow-[0_0_0_3px_var(--color-yellow),0_6px_0_#053d2b]" : "bg-ink-deep/70 shadow-[0_0_0_1.5px_rgba(255,255,255,.12)]"}`}
              >
                <span className="text-3xl" aria-hidden>
                  {m.trophy}
                </span>
                <span className="heading mt-1 text-[1.05rem] leading-tight">{m.title}</span>
                <span className="text-[11px] font-bold text-cream/70">{m.sub}</span>
              </button>
            ))}
          </div>
          <button className="btn3d xl mt-4 w-full" onClick={start} disabled={!player}>
            <Icon name="search" size={24} /> Find a player
          </button>
        </section>
      ) : (
        <section className="panel p-5 text-center">
          <div className="relative mx-auto mb-2 h-20 w-20">
            <span className="absolute inset-0 animate-spin rounded-full border-4 border-white/10 border-t-green-glow" />
            <Icon name="search" size={34} className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-cream" />
          </div>
          <p className="text-sm font-bold text-cream/85">{suggest ? "No worries! Play against our computer opponent while we keep searching for a human player." : `First to ${scoreTarget}. Searching for ${waited}s…`}</p>
          <button
            className="btn3d dark mt-3"
            data-sfx="close"
            onClick={() => {
              api.leaveQueue().catch(() => undefined);
              setSearching(false);
            }}
          >
            Cancel search
          </button>
        </section>
      )}

      {/* Baba Byte card */}
      <section className={`panel green relative mt-5 overflow-hidden p-0 ${suggest ? "anim-glow" : ""}`}>
        <div className="relative h-56">
          <img src={baba.art} alt={`${baba.name}, the computer opponent`} className="absolute -left-4 bottom-0 h-60 w-auto" style={{ maskImage: "linear-gradient(90deg,#000 70%,transparent), linear-gradient(180deg,#000 80%,transparent)" }} />
          <div className="absolute right-3 top-3 w-[52%]">
            <div className="relative rounded-2xl bg-cream px-3 py-2 text-center font-[family-name:var(--font-heading)] leading-tight text-wood-dark shadow-lg">
              I&apos;m your computer opponent! <span className="block text-xl">Let&apos;s play!</span>
              <span className="absolute -left-2 bottom-4 h-4 w-4 rotate-45 bg-cream" />
            </div>
            <h2 className="title-3d mt-3 text-[1.9rem] leading-none">{baba.name}</h2>
            <p className="mt-1 text-[10px] font-black uppercase tracking-[0.22em] text-cream/80">Always fair · always a good game</p>
            <span className="chip mt-2 !border-green-glow !bg-ink-deep/50 !text-green-glow">
              <Icon name="robot" size={14} /> Computer opponent
            </span>
          </div>
        </div>
        <div className="bg-ink-deep/40 p-4">
          <h3 className="eyebrow text-center !text-cream/80">Choose difficulty</h3>
          <div className="mt-2 grid grid-cols-3 gap-2">
            {difficulties.map((d) => (
              <button
                key={d.id}
                data-sfx="select"
                className={`rounded-2xl border-2 bg-gradient-to-b p-2 text-center transition ${d.cls} ${difficulty === d.id ? "-translate-y-1 shadow-[0_0_20px_rgba(255,255,255,.25)]" : "opacity-60"}`}
                onClick={() => setDifficulty(d.id)}
                aria-pressed={difficulty === d.id}
              >
                <div className="text-3xl" aria-hidden>
                  {d.face}
                </div>
                <div className="heading text-lg leading-tight">{d.title}</div>
                <div className="text-[10px] font-bold leading-tight text-soft/85">{d.sub}</div>
              </button>
            ))}
          </div>
          <p className="eyebrow mt-4 text-center !text-cream/80">Game rules (same for both players)</p>
          <div className="mt-2 grid grid-cols-3 gap-2 text-center text-[11px] font-extrabold">
            <span className="flex flex-col items-center gap-1 rounded-xl bg-ink-deep/60 p-2">
              <Icon name="check" size={20} className="text-green-glow" /> Zero allowed
            </span>
            <span className="flex flex-col items-center gap-1 rounded-xl bg-ink-deep/60 p-2">
              <span className="text-lg leading-none">🚫</span> No repeat fingers
            </span>
            <span className="flex flex-col items-center gap-1 rounded-xl bg-ink-deep/60 p-2">
              <Icon name="target" size={20} className="text-yellow" /> Feasible targets only
            </span>
          </div>
          <label className="mt-3 flex items-center justify-between gap-3 rounded-xl bg-ink-deep/60 px-3 py-2 text-sm font-bold">
            <span>
              Number reservation auction <span className="block text-[11px] font-semibold text-muted">Optional, casual only. Costs Game Coins; lost bids refunded.</span>
            </span>
            <input type="checkbox" checked={auction} onChange={(e) => setAuction(e.target.checked)} className="h-5 w-5 shrink-0 accent-green" />
          </label>
          <button className="btn3d yellow xl mt-4 w-full !justify-start" onClick={playComputer} disabled={startingCpu} aria-busy={startingCpu} data-sfx="none">
            <svg viewBox="0 0 24 24" width="30" height="30" fill="#0b5b3f" aria-hidden>
              <path d="M7 4.5v15l12-7.5z" />
            </svg>
            <span className="text-left">
              <span className="block leading-none">Play Computer</span>
              <span className="sub">Start a game with {baba.name}</span>
            </span>
          </button>
          {searching && (
            <p className="mt-2 text-center text-xs font-bold text-cream/70">
              <Icon name="search" size={12} className="inline" /> We&apos;ll notify you when a player is found
            </p>
          )}
        </div>
      </section>
      {error && <p className="mt-3 text-center text-sm font-bold text-coral">{error}</p>}
      <p className="marker mt-6 text-center text-sm text-cream/60">Naija plays together</p>
    </Shell>
  );
}

/**
 * The Play page inside Lagos Life: everything on one short screen, no scrolling. The computer comes first (one tap to a game), with
 * the difficulty and the length as small chips; a human opponent is the second, smaller choice.
 */
function QuickComputer(props: {
  baba: { name: string; art: string };
  scoreTarget: number;
  setScoreTarget: (n: number) => void;
  difficulty: string;
  setDifficulty: (d: string) => void;
  onPlay: () => void;
  onFindPlayer: () => void;
  onCancel: () => void;
  searching: boolean;
  suggest: boolean;
  waited: number;
  canSearch: boolean;
}) {
  const { baba, scoreTarget, setScoreTarget, difficulty, setDifficulty } = props;
  const chip = (on: boolean) =>
    `flex-1 rounded-xl px-1 py-1.5 text-center transition ${on ? "bg-gradient-to-b from-green to-green-deep shadow-[0_0_0_2px_var(--color-yellow)]" : "bg-ink-deep/70 shadow-[0_0_0_1.5px_rgba(255,255,255,.12)]"}`;
  return (
    <section className="panel green relative mt-1 overflow-hidden px-3 pb-2.5 pt-3">
      <div className="flex items-center gap-3">
        <img src={baba.art} alt="" className="h-14 w-14 shrink-0 rounded-full bg-ink-deep/50 object-cover object-top shadow-[0_0_0_2px_var(--color-yellow)]" />
        <div className="min-w-0">
          <h1 className="title-3d text-[1.45rem] leading-none">Play {baba.name}</h1>
          <p className="mt-1 text-[11px] font-bold leading-snug text-cream/80">The computer plays by the same rules as you. Pick, tap Play.</p>
        </div>
      </div>

      <p className="eyebrow mt-2.5 !text-cream/80">How hard?</p>
      <div className="mt-1 flex gap-2">
        {difficulties.map((d) => (
          <button key={d.id} data-sfx="select" className={chip(difficulty === d.id)} onClick={() => setDifficulty(d.id)} aria-pressed={difficulty === d.id}>
            <span className="text-xl leading-none" aria-hidden>
              {d.face}
            </span>
            <span className="heading block text-[0.95rem] leading-tight">{d.title}</span>
          </button>
        ))}
      </div>

      <p className="eyebrow mt-2.5 !text-cream/80">First to</p>
      <div className="mt-1 flex gap-2">
        {modes.map((m) => (
          <button key={m.n} data-sfx="select" className={chip(scoreTarget === m.n)} onClick={() => setScoreTarget(m.n)} aria-pressed={scoreTarget === m.n}>
            <span className="heading block text-lg leading-tight">{m.n}</span>
            <span className="block text-[10px] font-bold text-cream/70">{m.sub}</span>
          </button>
        ))}
      </div>

      <button className="btn3d yellow xl mt-3 w-full" onClick={props.onPlay} data-sfx="none">
        <svg viewBox="0 0 24 24" width="28" height="28" fill="#0b5b3f" aria-hidden>
          <path d="M7 4.5v15l12-7.5z" />
        </svg>
        Play
      </button>

      {props.searching ? (
        <div className="mt-3 flex items-center justify-between gap-2 rounded-xl bg-ink-deep/60 px-3 py-2 text-xs font-bold text-cream/85">
          <span className="flex items-center gap-2">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/15 border-t-green-glow" aria-hidden />
            {props.suggest ? "Nobody yet. Play the computer while you wait." : `Looking for a player… ${props.waited}s`}
          </span>
          <button className="font-black text-coral underline" onClick={props.onCancel} data-sfx="close">
            Stop
          </button>
        </div>
      ) : (
        <button className="mt-2.5 w-full text-center text-sm font-black text-cream/80 underline decoration-cream/30 underline-offset-4" onClick={props.onFindPlayer} disabled={!props.canSearch}>
          Or play a real person
          <span className="mt-0.5 block text-[10px] font-bold text-cream/60 no-underline">Counts for your daily missions and league</span>
        </button>
      )}
    </section>
  );
}
