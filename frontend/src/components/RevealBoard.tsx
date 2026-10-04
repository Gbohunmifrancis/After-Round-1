"use client";

import { useEffect, useState } from "react";
import { Avatar } from "./Avatar";
import { Hand } from "./Hand";
import { sfx } from "@/lib/sound";
import { usePrefs } from "@/lib/session";
import type { MatchPlayerView, RoundResultView } from "@/lib/types";

interface Props {
  result: RoundResultView;
  players: MatchPlayerView[];
  me: string;
}

/** The signature moment: hands land on the board, the total counts up, the beat meter fills, winners glow. */
export function RevealBoard({ result, players, me }: Props) {
  const reducedMotion = usePrefs((s) => s.reducedMotion);
  const [stage, setStage] = useState(reducedMotion ? 3 : 0); // 0 ready, 1 set, 2 drop, 3 counted
  const [shown, setShown] = useState(reducedMotion ? result.rawTotal : 0);

  useEffect(() => {
    if (reducedMotion) return;
    const t1 = setTimeout(() => {
      setStage(1);
      sfx("ready");
    }, 500);
    const t2 = setTimeout(() => {
      setStage(2);
      sfx("slam");
    }, 1050);
    const t3 = setTimeout(() => setStage(3), 1500);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
    };
  }, [result.resultHash, result.rawTotal, reducedMotion]);

  useEffect(() => {
    if (stage < 3) return;
    if (shown >= result.rawTotal) return;
    const id = setTimeout(() => setShown((s) => Math.min(result.rawTotal, s + 1)), 90);
    return () => clearTimeout(id);
  }, [stage, shown, result.rawTotal]);

  useEffect(() => {
    if (stage === 3 && shown === result.rawTotal) {
      if (result.winners.includes(me)) sfx("win");
      else if (result.winners.length > 0) sfx("lose");
    }
  }, [stage, shown, result.rawTotal, result.winners, me]);

  const counted = stage === 3 && shown === result.rawTotal;
  const n = result.players.length;

  return (
    <div>
      <div className="relative mx-auto mt-14" style={{ width: 320, height: 320 }}>
        <div className="wood absolute inset-0 rounded-full" aria-hidden />
        <div className="absolute inset-[96px] flex flex-col items-center justify-center rounded-full border-4 border-wood-dark/80 bg-ink-deep/85 text-center">
          <span className="text-[10px] uppercase tracking-[0.3em] text-muted">Total</span>
          <span className={`display text-5xl text-yellow ${counted ? "anim-pop" : ""}`} aria-live="polite">
            {stage >= 2 ? shown : "–"}
          </span>
          {counted && (
            <span className="text-[11px] uppercase tracking-widest text-green-glow">
              {result.transformedTotal !== result.rawTotal ? `→ ${result.transformedTotal}` : "Right on beat!"}
            </span>
          )}
        </div>
        {result.players.map((p, i) => {
          const angle = (i / n) * 2 * Math.PI + Math.PI / 2;
          const x = 160 + 112 * Math.cos(angle);
          const y = 160 + 112 * Math.sin(angle);
          const player = players.find((pl) => pl.playerId === p.playerId);
          const won = counted && p.hit;
          const lost = counted && !p.hit && result.winners.length > 0;
          return (
            <div key={p.playerId} className="absolute -translate-x-1/2 -translate-y-1/2" style={{ left: x, top: y, transform: `translate(-50%,-50%) rotate(${(angle * 180) / Math.PI - 90}deg)` }}>
              {stage >= 2 ? (
                <div className={stage === 2 && !reducedMotion ? "anim-slap" : ""}>
                  <Hand fingers={p.fingerValue} skin={player?.handSkin ?? "hand-classic"} size={70} glow={won ? "green" : null} dim={lost} />
                </div>
              ) : (
                <div className={`${reducedMotion ? "" : "anim-float"}`}>
                  <Hand fingers={0} skin={player?.handSkin ?? "hand-classic"} size={70} />
                </div>
              )}
            </div>
          );
        })}
      </div>

      <ul className="mt-4 grid grid-cols-2 gap-2">
        {result.players.map((p) => {
          const player = players.find((pl) => pl.playerId === p.playerId);
          const won = counted && p.hit;
          return (
            <li key={p.playerId} className={`card flex items-center gap-2 p-2 ${won ? "!border-green-glow shadow-glow-green" : ""}`}>
              <Avatar id={player?.avatarId ?? "avatar-1"} name={player?.displayName ?? "?"} size={34} bot={player?.isBot} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-bold">
                  {p.playerId === me ? "You" : player?.displayName}
                  {player?.isBot ? <span className="ml-1 text-[10px] text-muted">(computer)</span> : null}
                </div>
                <div className="text-xs text-muted">
                  Target <b className="text-soft">{p.target}</b> · laid <b className="text-soft">{stage >= 2 ? p.fingerValue : "?"}</b>
                  {p.autoSelected ? " · auto" : ""}
                </div>
              </div>
              {counted && <span className={`text-lg ${p.hit ? "" : "opacity-30"}`}>{p.hit ? "🏆" : "✖"}</span>}
            </li>
          );
        })}
      </ul>

      <BeatMeter stage={stage} />
    </div>
  );
}

export function BeatMeter({ stage }: { stage: number }) {
  const labels = ["Ready!", "Set!", "Drop!"];
  return (
    <div className="card mt-3 flex items-center justify-center gap-3 px-4 py-2" aria-hidden>
      {labels.map((l, i) => (
        <span key={l} className={`chip ${stage > i || stage >= 3 ? (i === 0 ? "!bg-green !text-ink" : i === 1 ? "!bg-yellow !text-ink" : "!bg-coral !text-ink") : ""}`}>
          {l}
        </span>
      ))}
    </div>
  );
}
