"use client";

/* eslint-disable @next/next/no-img-element */
import { useEffect, useState } from "react";
import { Avatar } from "@/components/Avatar";
import { contentUrl, loadCharacters } from "@/lib/game-api";
import { useSession } from "@/lib/session";
import { sfx } from "@/lib/sound";
import type { CatalogItemView } from "@/lib/types";

export const LAGOS_DIFFICULTIES = [
  { id: "Chill", face: "🙂", title: "Chill", hint: "Picks numbers at random. Best while you learn." },
  { id: "Sharp", face: "😐", title: "Sharp", hint: "Plays the odds. A fair fight." },
  { id: "Oga", face: "😎", title: "Oga", hint: "Always goes for the likeliest number. Bring your best." },
] as const;

const LENGTHS = [
  { n: 3, sub: "Quick" },
  { n: 5, sub: "Classic" },
  { n: 10, sub: "Long" },
];

/** A bot's face: its art, or the first letter when it has none. */
function BotFace({ c, size }: { c: CatalogItemView | null; size: number }) {
  const art = c ? contentUrl(c.assetUrl) : null;
  return (
    <span className="flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-ink-deep/70" style={{ width: size, height: size }}>
      {art ? <img src={art} alt="" className="h-full w-full object-cover object-top" /> : <span className="heading text-xl text-cream">{c ? c.name[0] : "?"}</span>}
    </span>
  );
}

/**
 * The Play page inside Lagos Life: you versus the opponent you pick (any computer character, or a surprise), how hard and how long,
 * one Play button; a real person is the second choice, as a proper button. Everything on one screen.
 */
export function LagosPlay(props: {
  scoreTarget: number;
  setScoreTarget: (n: number) => void;
  difficulty: string;
  setDifficulty: (d: string) => void;
  onPlay: (characterId: string | null) => void;
  starting: boolean;
  onFindPlayer: () => void;
  onCancel: () => void;
  searching: boolean;
  suggest: boolean;
  waited: number;
  canSearch: boolean;
}) {
  const me = useSession((s) => s.player);
  const [bots, setBots] = useState<CatalogItemView[]>([]);
  const [pick, setPick] = useState<string | null>(null);
  const [shuffle, setShuffle] = useState(0);

  useEffect(() => {
    loadCharacters()
      .then((list) => setBots(list.filter((c) => c.botDifficulty && c.enabled !== false)))
      .catch(() => undefined);
  }, []);

  // "Surprise me": the opponent's face flicks through the bots until you play.
  useEffect(() => {
    if (pick || bots.length < 2) return;
    const t = setInterval(() => setShuffle((n) => n + 1), 650);
    return () => clearInterval(t);
  }, [pick, bots.length]);

  const chosen = pick ? (bots.find((b) => b.id === pick) ?? null) : null;
  const face = chosen ?? (bots.length ? bots[shuffle % bots.length] : null);
  const level = LAGOS_DIFFICULTIES.find((d) => d.id === props.difficulty) ?? LAGOS_DIFFICULTIES[1];
  const chip = (on: boolean) =>
    `flex-1 rounded-xl px-1 py-1.5 text-center transition active:scale-95 ${on ? "bg-gradient-to-b from-green to-green-deep shadow-[0_0_0_2px_var(--color-yellow)]" : "bg-ink-deep/70 shadow-[0_0_0_1.5px_rgba(255,255,255,.12)]"}`;

  return (
    <>
      <section className="panel green relative mt-1 overflow-hidden px-3 pb-3 pt-3" aria-label="Play the computer">
        {/* You vs them */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-col items-center">
            <Avatar id={me?.avatarId ?? "avatar-1"} name={me?.displayName ?? "You"} size={64} ring="var(--color-yellow)" />
            <span className="mt-1 max-w-24 truncate text-xs font-black">You</span>
          </div>
          <span className="title-3d gold text-3xl" aria-hidden>
            VS
          </span>
          <div className="flex min-w-0 flex-col items-center">
            <span key={pick ? pick : `s${shuffle}`} className={`rounded-full p-[3px] ${pick ? "bg-yellow" : "bg-white/20"} ${pick ? "anim-pop" : ""}`}>
              <BotFace c={face} size={64} />
            </span>
            <span className="mt-1 max-w-28 truncate text-xs font-black">{chosen ? chosen.name : "Surprise me"}</span>
          </div>
        </div>

        <p className="eyebrow mt-3 !text-cream/80">Pick your opponent</p>
        <ul className="scrollbar-none -mx-3 mt-1 flex gap-2 overflow-x-auto px-3 pb-1" aria-label="Opponents">
          <li className="shrink-0">
            <button
              type="button"
              aria-pressed={pick === null}
              onClick={() => {
                sfx("select");
                setPick(null);
              }}
              className={`flex w-16 flex-col items-center gap-1 rounded-2xl p-1.5 transition active:scale-95 ${pick === null ? "bg-yellow/20 shadow-[0_0_0_2px_var(--color-yellow)]" : ""}`}
            >
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-ink-deep/70 text-2xl" aria-hidden>
                🎲
              </span>
              <span className="text-[10px] font-black leading-tight">Surprise</span>
            </button>
          </li>
          {bots.map((b) => (
            <li key={b.id} className="shrink-0">
              <button
                type="button"
                aria-pressed={pick === b.id}
                onClick={() => {
                  sfx("select");
                  setPick(b.id);
                }}
                className={`flex w-16 flex-col items-center gap-1 rounded-2xl p-1.5 transition active:scale-95 ${pick === b.id ? "bg-yellow/20 shadow-[0_0_0_2px_var(--color-yellow)]" : ""}`}
              >
                <BotFace c={b} size={44} />
                <span className="w-full truncate text-center text-[10px] font-black leading-tight">{b.name}</span>
              </button>
            </li>
          ))}
        </ul>

        <p className="eyebrow mt-2 !text-cream/80">How hard?</p>
        <div className="mt-1 flex gap-2" role="radiogroup" aria-label="Difficulty">
          {LAGOS_DIFFICULTIES.map((d) => (
            <button key={d.id} data-sfx="select" role="radio" aria-checked={props.difficulty === d.id} className={chip(props.difficulty === d.id)} onClick={() => props.setDifficulty(d.id)}>
              <span className="text-xl leading-none" aria-hidden>
                {d.face}
              </span>
              <span className="heading block text-[0.95rem] leading-tight">{d.title}</span>
            </button>
          ))}
        </div>
        <p className="mt-1 min-h-[2.2em] text-center text-[11px] font-bold leading-snug text-cream/80" aria-live="polite">
          {level.hint}
        </p>

        <p className="eyebrow mt-1 !text-cream/80">First to</p>
        <div className="mt-1 flex gap-2" role="radiogroup" aria-label="First to">
          {LENGTHS.map((m) => (
            <button key={m.n} data-sfx="select" role="radio" aria-checked={props.scoreTarget === m.n} className={chip(props.scoreTarget === m.n)} onClick={() => props.setScoreTarget(m.n)}>
              <span className="heading block text-lg leading-tight">{m.n}</span>
              <span className="block text-[10px] font-bold text-cream/70">{m.sub}</span>
            </button>
          ))}
        </div>

        <button className="btn3d yellow xl mt-3 w-full" onClick={() => props.onPlay(pick)} disabled={props.starting} aria-busy={props.starting} data-sfx="none">
          <svg viewBox="0 0 24 24" width="28" height="28" fill="#0b5b3f" aria-hidden>
            <path d="M7 4.5v15l12-7.5z" />
          </svg>
          {props.starting ? "Starting…" : chosen ? `Play ${chosen.name}` : "Play"}
        </button>
      </section>

      {/* A real person: a proper second choice, not small print. */}
      <section className="mt-3" aria-label="Play a real person">
        {props.searching ? (
          <div className="panel flat flex items-center gap-3 p-3">
            <span className="h-9 w-9 shrink-0 animate-spin rounded-full border-4 border-white/15 border-t-green-glow" aria-hidden />
            <div className="min-w-0 flex-1 text-sm font-bold" role="status">
              {props.suggest ? "Nobody yet. Play the computer while you wait: we'll call you." : `Looking for a player… ${props.waited}s`}
            </div>
            <button className="btn3d sm dark" onClick={props.onCancel} data-sfx="close">
              Stop
            </button>
          </div>
        ) : (
          <button className="btn3d blue w-full !h-auto !justify-start gap-3 !py-3 !pl-4 text-left" onClick={props.onFindPlayer} disabled={!props.canSearch} data-sfx="open">
            <span className="text-2xl" aria-hidden>
              👥
            </span>
            <span>
              <span className="block leading-none">Play a real person</span>
              <span className="sub">Counts for missions and the league</span>
            </span>
          </button>
        )}
      </section>
    </>
  );
}
