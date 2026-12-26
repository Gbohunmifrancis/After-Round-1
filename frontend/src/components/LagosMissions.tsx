"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Confetti } from "@/components/Confetti";
import { CROWN, CROWN_PANEL, CrownMark, KenteBand, timeLeft } from "@/components/CrownBrand";
import { gameApi, type LagosMission, type LagosMissionsView } from "@/lib/game-api";
import { sfx } from "@/lib/sound";

import { Coin } from "@/components/Coin";
import { kv } from "@/lib/kv";
/** Easy, medium, hard: mint, gold, coral. */
const DIFFICULTY: Record<LagosMission["difficulty"], { label: string; color: string }> = {
  easy: { label: "Easy", color: CROWN.mint },
  medium: { label: "Medium", color: CROWN.gold },
  hard: { label: "Hard", color: "#ff8a5c" },
};

function useNow(everyMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}

/** Today's missions (GET /lagos/missions): loaded on mount, again when the page comes back into view and once a minute. */
export function useLagosMissions(enabled: boolean): LagosMissionsView | null {
  const [view, setView] = useState<LagosMissionsView | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const load = () =>
      gameApi
        .lagosMissions()
        .then((v) => live && setView(v))
        .catch(() => undefined);
    load();
    const t = setInterval(load, 60_000);
    const onVisible = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      live = false;
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [enabled]);
  return view;
}

const SEEN = "ar1-missions-seen";

/** How long a card with all three just finished stays on the home page before it goes for the day. */
const CELEBRATE_MS = 6_000;

/** The missions finished since this browser last showed them (a stamp and confetti for those, once). */
function useFreshlyDone(view: LagosMissionsView | null): Set<string> {
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const key = view ? `${view.day}:${view.missions.filter((m) => m.done).map((m) => m.id).join(",")}` : "";
  useEffect(() => {
    if (!view) return;
    let seen: { day: string; done: string[] } | null = null;
    try {
      seen = JSON.parse(kv.getItem(SEEN) ?? "null");
    } catch {
      seen = null;
    }
    const before = new Set(seen?.day === view.day ? seen.done : []);
    const done = view.missions.filter((m) => m.done).map((m) => m.id);
    const now = done.filter((id) => !before.has(id));
    try {
      kv.setItem(SEEN, JSON.stringify({ day: view.day, done }));
    } catch {
      // Storage blocked in the frame: no celebration memory, nothing else changes.
    }
    // First visit of the day with nothing seen yet: nothing to celebrate (avoid a burst for missions finished on another device).
    if (now.length && seen) {
      queueMicrotask(() => setFresh(new Set(now)));
      sfx(view.allDone ? "levelUp" : "coin");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return fresh;
}

function MissionRow({ m, fresh }: { m: LagosMission; fresh: boolean }) {
  const d = DIFFICULTY[m.difficulty];
  const pct = Math.round((Math.min(m.progress, m.target) / m.target) * 100);
  return (
    <li className={`rounded-2xl p-2.5 ${fresh ? "anim-bounce-in" : ""}`} style={{ background: m.done ? "rgba(47,194,138,.12)" : "rgba(0,0,0,.32)" }}>
      <div className="flex items-center gap-2">
        <span
          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-black ${fresh ? "anim-stamp" : ""}`}
          style={m.done ? { background: CROWN.mint, color: CROWN.ink } : { boxShadow: `inset 0 0 0 2px ${d.color}`, color: d.color }}
          aria-hidden
        >
          {m.done ? "✓" : m.difficulty === "easy" ? "1" : m.difficulty === "medium" ? "2" : "3"}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] font-black uppercase tracking-wider" style={{ color: d.color }}>
              {d.label}
            </span>
          </div>
          <div className={`truncate text-[13px] font-black leading-tight ${m.done ? "text-cream/70 line-through decoration-2" : "text-cream"}`}>{m.title}</div>
        </div>
        <span className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-black" style={{ background: m.done ? CROWN.mint : "rgba(245,196,67,.16)", color: m.done ? CROWN.ink : CROWN.gold }}>
          +{m.roundPoints} RP
        </span>
      </div>
      {!m.done && (
        <div className="mt-1.5 flex items-center gap-2">
          <div className="h-2 flex-1 overflow-hidden rounded-full" style={{ background: "rgba(255,255,255,.08)" }}>
            <div className="h-full rounded-full transition-[width] duration-700 ease-out" style={{ width: `${pct}%`, background: `linear-gradient(90deg, ${CROWN.goldDeep}, ${CROWN.gold})` }} />
          </div>
          <span className="w-9 text-right text-[11px] font-black tabular-nums text-cream/80">
            {m.progress}/{m.target}
          </span>
        </div>
      )}
    </li>
  );
}

/**
 * Today's three missions in Lagos Life's colours (Lagos Life players only): each pays Round Points that push you up your league; all
 * three pay a few coins. `play` adds a button to go and play when something is left to do. `hideWhenDone` (the home page): gone once
 * all three are done, after a moment to celebrate when they're finished in front of you; tomorrow's missions bring it back.
 */
export function LagosMissionsCard({ preview, play = true, hideWhenDone = false }: { preview?: LagosMissionsView; play?: boolean; hideWhenDone?: boolean } = {}) {
  const loaded = useLagosMissions(!preview);
  const view = preview ?? loaded;
  const now = useNow();
  const fresh = useFreshlyDone(preview ? null : view);
  const [celebrated, setCelebrated] = useState(false);
  const allDone = !!view?.allDone;
  useEffect(() => {
    if (!hideWhenDone || !allDone || !fresh.size) return;
    const t = setTimeout(() => setCelebrated(true), CELEBRATE_MS);
    return () => clearTimeout(t);
  }, [hideWhenDone, allDone, fresh.size]);
  if (!view) return null;
  if (hideWhenDone && view.allDone && (!fresh.size || celebrated)) return null;
  const doneCount = view.missions.filter((m) => m.done).length;
  return (
    <section className="relative mt-4 overflow-hidden rounded-3xl" style={CROWN_PANEL} aria-label="Daily missions">
      <Confetti fireKey={fresh.size ? [...fresh].join(",") : null} count={view.allDone ? 160 : 70} />
      <KenteBand />
      <div className="p-3">
        <div className="flex items-center gap-2">
          <CrownMark size={18} />
          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-black uppercase tracking-[0.16em]" style={{ color: CROWN.mint }}>
              Daily missions
            </div>
            <div className="text-[10px] font-bold text-muted">New ones in {timeLeft(view.resetsAt, now)} · Lagos midnight</div>
          </div>
          <div className="heading text-lg tabular-nums" style={{ color: CROWN.gold }} aria-label={`${doneCount} of 3 done`}>
            {doneCount}/3
          </div>
        </div>

        <ul className="mt-2.5 space-y-1.5">
          {view.missions.map((m) => (
            <MissionRow key={m.id} m={m} fresh={fresh.has(m.id)} />
          ))}
        </ul>

        <div
          className={`mt-2.5 flex items-center gap-2 rounded-2xl px-3 py-2 ${view.allDone && fresh.size ? "anim-pop" : ""}`}
          style={{ background: view.allDone ? `linear-gradient(90deg, ${CROWN.green}, ${CROWN.mint})` : "rgba(245,196,67,.1)", boxShadow: view.allDone ? "none" : `inset 0 0 0 1px rgba(245,196,67,.35)` }}
        >
          <Coin size="sm" />
          <span className={`min-w-0 flex-1 text-[12px] font-black ${view.allDone ? "text-white" : "text-cream"}`}>
            {view.allDone ? `All 3 done! +${view.allDoneCoins} coins paid` : `Finish all 3 for +${view.allDoneCoins} coins`}
          </span>
          {!view.allDone && (
            <span className="flex gap-1" aria-hidden>
              {view.missions.map((m) => (
                <span key={m.id} className="h-2.5 w-2.5 rounded-full" style={{ background: m.done ? CROWN.mint : "rgba(255,255,255,.18)" }} />
              ))}
            </span>
          )}
        </div>

        {play && !view.allDone && (
          <Link href="/play?people=1" className="btn3d yellow mt-2.5 w-full !h-11 text-base" data-sfx="open">
            Play people · earn missions
          </Link>
        )}
      </div>
    </section>
  );
}
