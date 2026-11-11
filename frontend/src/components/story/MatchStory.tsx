"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { sfx } from "@/lib/sound";
import { opponentName, type HintLevel, type LevelView, type StoryScriptView, type StoryView, type WhisperView } from "@/lib/story";
import { loadScript, loadStory, storyApi } from "@/lib/story-api";
import type { MatchView, PrivateSelectionView } from "@/lib/types";
import { StoryFace } from "./Stars";
import { kv } from "@/lib/kv";

/** Story data for a story match (cached loads). Null for normal matches and until loaded. */
export function useStoryContext(levelId: string | null | undefined) {
  const [ctx, setCtx] = useState<{ levelId: string; story: StoryView; script: StoryScriptView } | null>(null);
  useEffect(() => {
    if (!levelId) return;
    let live = true;
    Promise.all([loadStory(), loadScript()])
      .then(([story, script]) => live && setCtx({ levelId, story, script }))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [levelId]);
  if (!levelId || ctx?.levelId !== levelId) return null;
  return { ...ctx, level: ctx.story.levels.find((l) => l.id === levelId) ?? null };
}

const PREF_KEY = "ar1-oracle";
/** The player's Oracle choice: on, off, or never made (null: off, except in Lagos Life welcome games). */
function readPref(): boolean | null {
  try {
    const v = kv.getItem(PREF_KEY);
    return v === "1" ? true : v === "0" ? false : null;
  } catch {
    return null;
  }
}

export interface OracleState {
  /** Hint level to render, or null when the panel is off. "Oracle" = the Full whisper turned on in a normal match. */
  hints: HintLevel | "Oracle" | null;
  whisper: WhisperView | null;
  whispersLeft: number;
  /** Normal non-ranked matches can turn the Oracle on or off. */
  optional: boolean;
  on: boolean;
  busy: boolean;
  toggle: () => void;
  spend: () => void;
}

/**
 * The Oracle's Whisper state for a match: story hint levels come from the server (match.story); in a normal non-ranked match
 * the player may turn the Full whisper on (remembered per browser). Spending a whisper (story Whisper levels) shows its reading
 * at once and the server keeps it for the round.
 */
export function useOracle(match: MatchView | null, mine: PrivateSelectionView | null, refresh: () => Promise<void>, onError: (msg: string) => void): OracleState {
  const info = match?.story ?? null;
  const optional = !!match && !match.ranked && !info;
  const [stored, setPref] = useState(readPref);
  // Welcome games start with the Oracle on, unless the player has switched it off before.
  const pref = stored ?? !!match?.welcome;
  const [busy, setBusy] = useState(false);
  const [spent, setSpent] = useState<{ key: string; view: WhisperView } | null>(null);
  const sent = useRef<string | null>(null);
  const key = `${match?.matchId}:${match?.roundIndex}:${match?.phase}`;
  const matchId = match?.matchId ?? null;
  const live = match?.phase === "TargetSelection" || match?.phase === "FingerSelection";

  // Normal matches: turn the server-side whisper on for this match when the player wants the Oracle.
  useEffect(() => {
    if (!optional || !pref || !matchId || !live || sent.current === matchId) return;
    sent.current = matchId;
    storyApi.whisper(matchId, true).then((r) => (r.ok ? refresh() : undefined));
  }, [optional, pref, matchId, live, refresh]);

  const toggle = useCallback(() => {
    if (!matchId) return;
    const next = !pref;
    setPref(next);
    try {
      kv.setItem(PREF_KEY, next ? "1" : "0");
    } catch {
      /* this session only */
    }
    sent.current = next ? matchId : null;
    storyApi.whisper(matchId, next).then((r) => {
      if (!r.ok && next) onError(r.message ?? "The Oracle is silent at this table.");
      void refresh();
    });
  }, [matchId, pref, refresh, onError]);

  const spend = useCallback(() => {
    if (!matchId || busy) return;
    setBusy(true);
    storyApi
      .whisper(matchId)
      .then((r) => {
        if (r.ok) {
          sfx("power");
          if (r.mine?.whisper) setSpent({ key, view: r.mine.whisper });
        } else {
          sfx("error");
          onError(r.message ?? "The Oracle would not whisper.");
        }
        return refresh();
      })
      .finally(() => setBusy(false));
  }, [matchId, busy, key, refresh, onError]);

  const whisper = mine?.whisper ?? (spent?.key === key ? spent.view : null);
  const hints: OracleState["hints"] = info ? info.hints : optional && pref ? "Oracle" : null;
  return { hints, whisper, whispersLeft: info?.whispersLeft ?? 0, optional, on: pref, busy, toggle, spend };
}

/** The small "Oracle" switch for normal non-ranked matches. */
/** The Oracle's Whisper switch. `compact` (Lagos Life's narrow header): the eye and "on"/"off" only, on one line. */
export function OracleToggle({ on, onToggle, compact = false }: { on: boolean; onToggle: () => void; compact?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={`Oracle's Whisper ${on ? "on" : "off"}`}
      onClick={onToggle}
      className={`chip !gap-1.5 !py-1 whitespace-nowrap transition ${on ? "!border-sky/60 !bg-sky/20 !text-sky" : "!text-muted"}`}
      title="The Oracle's Whisper: their forbidden finger and your odds for each finger. Not available in ranked matches."
    >
      <Icon name="eye" size={14} /> {compact ? (on ? "On" : "Off") : `Oracle ${on ? "on" : "off"}`}
    </button>
  );
}

/** "Dimeji the Drum Boy" → "Dimeji"; "The Twin Counters" stays whole. */
export const shortName = (name: string) => name.replace(/ (the|of) .*$/, "");

/** Story HUD: level number, opponent and what it takes to win. */
export function StoryMatchHeader({ match, level }: { match: MatchView; level: LevelView | null }) {
  const n = match.story?.number ?? level?.number;
  const finale = !!level?.group?.length || match.format === "Elimination";
  return (
    <div className="wood-tile flex min-w-0 items-center gap-2 px-2 py-1.5">
      {level?.opponent ? (
        <StoryFace src={level.opponent.avatarUrl} name={level.opponent.name} size={34} god={level.opponent.kind === "god"} />
      ) : (
        <span className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full bg-gradient-to-b from-[#ffe27a] to-[#b07f12] font-[family-name:var(--font-heading)] text-ink">{n}</span>
      )}
      <div className="min-w-0">
        <div className="truncate text-[10px] font-black uppercase tracking-[0.14em] text-yellow/90">
          Lv {n} · R{match.roundIndex || "–"} · {finale ? "escape" : `to ${match.scoreTarget}`}
        </div>
        <div className="heading truncate text-[1.05rem] leading-tight">{level ? shortName(opponentName(level)) : "The gods' table"}</div>
      </div>
    </div>
  );
}

/** The opponent's taunt after a reveal: winRound when they took the round, loseRound when you did. */
export function tauntFor(match: MatchView, me: string, script: StoryScriptView | null | undefined, levelId: string | undefined): { text: string; speaker: string } | null {
  const r = match.lastResult;
  const lines = levelId ? script?.levels[levelId] : undefined;
  if (!r || !lines || !r.winners.length) return null;
  const iWon = r.winners.includes(me);
  const pool = iWon ? lines.loseRound : lines.winRound;
  if (!pool?.length) return null;
  const speakerId = iWon ? match.players.find((p) => p.playerId !== me && p.active)?.playerId : r.winners.find((w) => w !== me);
  const speaker = match.players.find((p) => p.playerId === speakerId)?.displayName ?? "";
  return { text: pool[(Math.max(1, r.roundIndex) - 1) % pool.length], speaker };
}
