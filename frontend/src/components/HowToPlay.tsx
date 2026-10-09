"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { Avatar } from "./Avatar";
import { FingerPicker } from "./FingerPicker";
import { Hand } from "./Hand";
import { Modal } from "./Modal";
import { NumberPad } from "./NumberPad";
import { SpeedPicker } from "./SpeedPicker";
import { usePrefs, useSession } from "@/lib/session";
import type { MatchPlayerView, RuleSnapshot } from "@/lib/types";

const SEEN_KEY = "ar1-howto-seen";

/* ---------------------------------------------------------------- the demo table (real game components, scripted) */

const ME = "demo-me";
const RIVAL = "demo-rival";
const players: MatchPlayerView[] = [
  { playerId: ME, displayName: "You", avatarId: "avatar-3", isBot: false, connected: true, score: 0, handSkin: "hand-classic", active: true },
  { playerId: RIVAL, displayName: "Tunde", avatarId: "avatar-7", isBot: true, connected: true, score: 0, handSkin: "hand-classic", active: true },
];

/** A 2-player board (0–10) where Tunde already took 3. */
function demoSnapshot(): RuleSnapshot {
  return {
    rulesetId: "demo",
    rulesetVersion: 1,
    snapshotVersion: 1,
    roundIndex: 1,
    playerCount: 2,
    targetMin: 0,
    targetMax: 10,
    reachableRawTotals: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    feasibleTargets: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    targets: Array.from({ length: 11 }, (_, n) => (n === 3 ? { target: n, status: "Selected" as const, heldBy: RIVAL } : { target: n, status: "Reachable" as const })),
    playerFingers: {},
    auctionEnabled: false,
  };
}

/** Ticks 0,1,2… every `ms` while mounted (drives each scene's little animation). */
function useBeat(ms: number, steps: number) {
  const [beat, setBeat] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setBeat((b) => (b + 1) % steps), ms);
    return () => clearInterval(id);
  }, [ms, steps]);
  return beat;
}

function Stage({ children }: { children: ReactNode }) {
  return <div className="pointer-events-none relative mx-auto w-full max-w-[320px] select-none rounded-2xl bg-ink-deep/70 p-3 shadow-inner">{children}</div>;
}

/** Scene 1: the number pad. A finger taps 7; Tunde's 3 is taken; your 🎯 7 appears. */
function PickScene() {
  const beat = useBeat(900, 4);
  const picked = beat >= 2 ? 7 : null;
  return (
    <Stage>
      <div className="mb-2 flex items-center justify-between text-xs font-black">
        <span className="flex items-center gap-1.5">
          <Avatar id="avatar-3" name="You" size={24} /> You {picked !== null && <span className="anim-pop rounded-full bg-green-glow px-1.5 text-ink">🎯 7</span>}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="rounded-full bg-yellow px-1.5 text-ink">🎯 3</span> Tunde <Avatar id="avatar-7" name="Tunde" size={24} bot />
        </span>
      </div>
      <div className="relative">
        <NumberPad snapshot={demoSnapshot()} selected={picked} locked={picked !== null} players={players} me={ME} onPick={() => undefined} />
        {/* The tapping finger, landing on 7 (row 2, column 2 of a 6-column pad). */}
        <span className={`absolute text-3xl transition-[top,opacity,scale] duration-500 ${beat === 1 ? "scale-90" : ""}`} style={{ left: "26%", top: beat >= 1 ? "60%" : "95%", opacity: beat === 3 ? 0 : 1 }} aria-hidden>
          👆
        </span>
      </div>
    </Stage>
  );
}

/** Scene 2: the finger row. Tap how many fingers to drop (2 is greyed: you showed it last round). */
function FingerScene() {
  const beat = useBeat(800, 4);
  const selected = beat >= 2 ? 4 : null;
  return (
    <Stage>
      <p className="mb-2 text-center text-xs font-black text-cream">
        Your number: <span className="text-yellow">7</span> · tap your hand
      </p>
      <FingerPicker compact feasibility={{ playerId: ME, legalValues: [0, 1, 3, 4, 5], previousValue: 2, noRepeatException: false }} selected={selected} locked={selected !== null} skin="hand-classic" onPick={() => undefined} />
      <p className="mt-2 text-center text-[11px] font-bold text-muted">2 is greyed: you showed it last round, and no one can repeat.</p>
    </Stage>
  );
}

/** Scene 3: the drop. Your 4 + Tunde's 3 = 7, your number: you win the round. */
function DropScene({ mine, theirs, myNumber }: { mine: number; theirs: number; myNumber: number }) {
  const beat = useBeat(700, 5);
  const down = beat >= 1;
  const counted = beat >= 2;
  const total = mine + theirs;
  const win = total === myNumber;
  return (
    <Stage>
      <div className="flex items-end justify-center gap-6">
        {[
          { name: "You", avatar: "avatar-3", fingers: mine, bot: false },
          { name: "Tunde", avatar: "avatar-7", fingers: theirs, bot: true },
        ].map((h) => (
          <div key={h.name} className="flex flex-col items-center">
            <div className={`transition-transform duration-300 ${down ? "translate-y-0" : "-translate-y-6"}`}>
              <Hand fingers={down ? h.fingers : 0} size={72} glow={counted && win && h.name === "You" ? "green" : null} />
            </div>
            <span className="mt-1 flex items-center gap-1 text-[11px] font-black">
              <Avatar id={h.avatar} name={h.name} size={18} bot={h.bot} /> {h.name} {down && <span className="text-yellow">{h.fingers}</span>}
            </span>
          </div>
        ))}
      </div>
      <div className="mt-2 text-center">
        <span className="heading text-sm text-cream/80">TOTAL </span>
        <span className="title-3d digits gold text-3xl">{counted ? total : "–"}</span>
      </div>
      {counted && (
        <p className={`anim-pop mt-1 text-center text-sm font-black ${win ? "text-green-glow" : "text-muted"}`}>
          {win ? `You called ${myNumber}. You win the round!` : `Nobody called ${total}. Drop again, same numbers!`}
        </p>
      )}
    </Stage>
  );
}

const STEPS: { title: string; text: string; scene: () => ReactNode }[] = [
  {
    title: "1. Pick your number",
    text: "Every round, tap a number on the number pad (or on the table). It's the total you think all the hands will add up to. A number someone already took shows their face. Nobody plays for you: the table waits until everyone has picked.",
    scene: () => <PickScene />,
  },
  {
    title: "2. Lay your fingers",
    text: "Then tap how many fingers you'll show, 0 to 5 (a closed fist is 0). You can't show the same number twice in a row.",
    scene: () => <FingerScene />,
  },
  {
    title: "3. Gbede ooh: everybody drops",
    text: "The table sings \"after round one, original Panadol Extra, otungbede ooh\" and on every \"gbede ooh\" all hands come down at once. If the total is your number, you win the round.",
    scene: () => <DropScene mine={4} theirs={3} myNumber={7} />,
  },
  {
    title: "4. Missed? Drop again",
    text: "If nobody's number comes up, everyone keeps their number and drops again straight away, until someone hits.",
    scene: () => <DropScene mine={2} theirs={1} myNumber={7} />,
  },
  {
    title: "5. Win the match, slap the loser",
    text: "1v1: first to the target score wins. Group rooms: whoever hits escapes, the last one left loses. At the end the winner slaps the losers in a timing duel: tap at the right moment to dodge.",
    scene: () => (
      <Stage>
        {/* The real thing: a slap that lands (the duel's own hands, from the brand pack). */}
        <video src="/assets/generated/video/realistic-slap-hit.mp4" className="aspect-video w-full rounded-xl object-cover" autoPlay muted loop playsInline preload="metadata" aria-label="A slap landing in the slap duel" />
      </Stage>
    ),
  },
  {
    title: "6. Points, coins and characters",
    text: "Round Points rank you on the leaderboard and can't be bought. Game Coins buy hands and characters: every character brings a slap-duel power and perks like extra coins. Hunt the hidden cowries every day for free prizes.",
    scene: () => (
      <Stage>
        <div className="flex items-center justify-center gap-4 py-2">
          <span className="flex items-center gap-1 text-lg font-black">
            <i className="star" style={{ ["--s" as string]: "1.6rem" }} /> Points
          </span>
          <span className="flex items-center gap-1 text-lg font-black">
            <i className="coin" style={{ ["--s" as string]: "1.6rem" }} /> Coins
          </span>
        </div>
      </Stage>
    ),
  },
  {
    title: "7. Pick your pace",
    text: "How fast should your tables play? You can change it any time in Settings. A table always plays at the slowest pace of the people at it.",
    scene: () => (
      <div className="pointer-events-auto mx-auto w-full max-w-[340px]">
        <SpeedPicker />
      </div>
    ),
  },
];

/** Opens the guide from anywhere (side menu). */
export function openHowToPlay() {
  window.dispatchEvent(new CustomEvent("ar1:howto"));
}

/**
 * How to play, shown with the game's own pieces: the real number pad, finger row and hands, animated through a round. Opens by itself
 * the first time a player uses the app (per player, on this device; never over a live match) and from the menu afterwards.
 */
export function HowToPlay() {
  const playerId = useSession((s) => s.player?.id ?? null);
  // Never pops up by itself during a match (a round is only a few seconds); it waits for the next screen.
  const inMatch = usePathname().startsWith("/match");
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);
  const speed = usePrefs((s) => s.speed);

  useEffect(() => {
    if (!playerId || inMatch) return;
    let seen = false;
    try {
      seen = (JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]") as string[]).includes(playerId);
    } catch {
      seen = false;
    }
    // Players who saw the guide before speeds existed are only asked for their pace (the last step).
    if (seen && usePrefs.getState().speed !== null) return;
    const t = setTimeout(() => {
      setStep(seen ? STEPS.length - 1 : 0);
      setOpen(true);
    }, 900);
    return () => clearTimeout(t);
  }, [playerId, inMatch]);

  useEffect(() => {
    const show = () => {
      setStep(0);
      setOpen(true);
    };
    window.addEventListener("ar1:howto", show);
    return () => window.removeEventListener("ar1:howto", show);
  }, []);

  const close = () => {
    setOpen(false);
    if (!playerId) return;
    try {
      const list = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]") as string[];
      localStorage.setItem(SEEN_KEY, JSON.stringify([...new Set([...list, playerId])].slice(-20)));
    } catch {
      /* storage blocked: it may show again */
    }
  };

  const s = STEPS[step];
  const last = step === STEPS.length - 1;
  return (
    <Modal open={open} onClose={close} title={<h2 className="title-3d text-3xl">How to play</h2>}>
      <div className="text-center">
        {/* Keyed by step so each scene's animation starts from the beginning. */}
        <div key={step}>{s.scene()}</div>
        <h3 className="heading mt-3 text-xl">{s.title}</h3>
        <p className="mt-1 min-h-[4.5rem] text-sm font-bold text-cream/85">{s.text}</p>
        <div className="mt-2 flex justify-center gap-1.5" aria-hidden>
          {STEPS.map((_, i) => (
            <span key={i} className={`h-2 rounded-full transition-[width,background-color] duration-200 ${i === step ? "w-6 bg-yellow" : "w-2 bg-white/25"}`} />
          ))}
        </div>
        <div className="mt-3 grid grid-cols-[auto_1fr] gap-2">
          <button className="btn3d dark px-4" onClick={() => (step === 0 ? close() : setStep(step - 1))}>
            {step === 0 ? "Skip" : "Back"}
          </button>
          <button className="btn3d w-full" disabled={last && speed === null} onClick={() => (last ? close() : setStep(step + 1))}>
            {last ? (speed === null ? "Pick a pace" : "Let's play!") : "Next ›"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
