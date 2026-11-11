"use client";

import { useState } from "react";
import { Icon } from "@/components/Icon";
import type { HintLevel, WhisperRow, WhisperView } from "@/lib/story";
import { kv } from "@/lib/kv";

const pct = (p: number) => `${Math.round(p * 100)}%`;
const COLLAPSE_KEY = "ar1-oracle-collapsed";

/** Closed unless the player left it open: the one-line summary (and the odds on the finger buttons) is enough for most turns. */
function readCollapsed(): boolean {
  try {
    return kv.getItem(COLLAPSE_KEY) !== "0";
  } catch {
    return true;
  }
}

/** The safest strong finger: best hit chance minus the chance of handing them their number. */
export function bestRow(rows: WhisperRow[] | undefined): WhisperRow | undefined {
  if (!rows?.length) return undefined;
  return [...rows].sort((a, b) => b.hitChance - b.handsOverChance - (a.hitChance - a.handsOverChance) || a.handsOverChance - b.handsOverChance || a.myFinger - b.myFinger)[0];
}

/** Per-finger notes for the finger picker: my hit chance, red when the finger hands them their number. */
export function whisperNotes(w: WhisperView | null | undefined): Record<number, { text: string; tone: "good" | "bad" | "neutral" | "best" }> | undefined {
  if (!w?.rows?.length) return undefined;
  const best = bestRow(w.rows);
  return Object.fromEntries(
    w.rows.map((r) => [r.myFinger, { text: r.handsOverChance > 0 ? `⚠ ${pct(r.hitChance)}` : pct(r.hitChance), tone: r.handsOverChance > 0 ? "bad" : r.myFinger === best?.myFinger && r.hitChance > 0 ? "best" : r.hitChance > 0 ? "good" : "neutral" }]),
  );
}

interface Props {
  whisper?: WhisperView | null;
  /** Story hint level, or "Oracle" for the Full whisper a player turned on in a normal match. */
  hints: HintLevel | "Oracle";
  whispersLeft?: number;
  phase: "TargetSelection" | "FingerSelection";
  roundIndex: number;
  myTarget?: number | null;
  names: Record<string, string>;
  busy?: boolean;
  /** Whisper levels: spend one whisper for this round's Full reading. */
  onWhisper?: () => void;
}

/**
 * The Oracle's Whisper (docs/story-mode.md §4.2): the opponent's forbidden finger, their legal fingers and, in Full mode, for each
 * of my legal fingers the finger they would need for my number, whether they can lay it, my odds, and a red warning when it hands
 * them theirs. Everything comes from the server (public information only). In the page it is only ever the one-line bar, so the table
 * keeps its size; the full reading opens as a panel over the table, and the number pad and finger buttons below stay usable.
 */
export function OracleWhisper({ whisper, hints, whispersLeft = 0, phase, roundIndex, myTarget, names, busy, onWhisper }: Props) {
  const [collapsed, setCollapsed] = useState(readCollapsed);
  if (hints === "None") return null;

  const toggle = () => {
    const next = !collapsed;
    setCollapsed(next);
    try {
      kv.setItem(COLLAPSE_KEY, next ? "1" : "0");
    } catch {
      /* per-session only */
    }
  };

  const opponents = whisper?.opponents ?? [];
  const rows = whisper?.level === "Full" ? (whisper.rows ?? []) : [];
  const best = bestRow(rows);
  const nameOf = (id?: string) => (id && names[id] ? names[id].replace(/ (the|of) .*$/, "") : "them");
  const dangerTarget = opponents.find((o) => o.target !== undefined && o.target !== null)?.target ?? undefined;
  const firstForbidden = opponents.find((o) => o.forbiddenFinger !== undefined && o.forbiddenFinger !== null);
  const badge = hints === "Whisper" ? `Whisper · ${whispersLeft} left` : hints === "Oracle" ? "Full" : hints;

  const summary = firstForbidden
    ? `${nameOf(firstForbidden.playerId)} can't play ${firstForbidden.forbiddenFinger}${best && best.hitChance > 0 ? ` · lay ${best.myFinger}: ${pct(best.hitChance)}` : ""}`
    : hints === "Whisper" && !whisper
      ? `Call the Oracle for this round (${whispersLeft} left)`
      : roundIndex <= 1
        ? "Round 1: every finger is open"
        : "Listening…";

  const header = (
    <button type="button" className="flex w-full items-center gap-2 px-3 py-2 text-left" onClick={toggle} aria-expanded={!collapsed} data-sfx={collapsed ? "open" : "close"}>
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-b from-sky to-[#1d5fa8] text-ink shadow-[0_0_12px_rgba(56,189,248,.6)]" aria-hidden>
        <Icon name="eye" size={16} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="heading text-[0.95rem] leading-none">Oracle&apos;s Whisper</span>
          <span className="rounded-full bg-sky/20 px-1.5 text-[10px] font-black uppercase leading-4 tracking-wider text-sky">{badge}</span>
        </span>
        <span className="block truncate text-[11px] font-bold text-cream/80">{collapsed ? summary : "Tap here to close"}</span>
      </span>
      <span className={`text-cream/70 transition-transform ${collapsed ? "" : "rotate-180"}`} aria-hidden>
        ▾
      </span>
    </button>
  );

  return (
    <>
      <section className="mt-2 overflow-hidden rounded-2xl bg-gradient-to-b from-[#1b2a5e] to-[#0e1433] shadow-[inset_0_1px_0_rgba(255,255,255,.12),0_0_0_1.5px_rgba(56,189,248,.45),0_8px_18px_rgba(0,0,0,.45)]" aria-label="Oracle's Whisper">
        {header}
      </section>

      {!collapsed && (
        <div className="fixed inset-x-0 top-0 z-(--z-float) mx-auto w-full max-w-md px-2 pt-[calc(env(safe-area-inset-top)+0.5rem)]">
          <section className="anim-pop max-h-[min(30rem,58svh)] overflow-y-auto overscroll-contain rounded-2xl bg-gradient-to-b from-[#1b2a5e] to-[#0e1433] shadow-[inset_0_1px_0_rgba(255,255,255,.12),0_0_0_1.5px_rgba(56,189,248,.55),0_18px_40px_rgba(0,0,0,.65)]" aria-label="Oracle's Whisper reading">
            <div className="sticky top-0 z-10 bg-[#1b2a5e]">{header}</div>
        <div className="px-3 pb-3">
          {!whisper ? (
            hints === "Whisper" ? (
              <div className="flex items-center gap-2 rounded-xl bg-black/25 p-2">
                <p className="min-w-0 flex-1 text-[12px] font-semibold leading-snug text-cream/85">
                  {phase === "FingerSelection"
                    ? "No free hints at this table. Spend a whisper to see their legal fingers and your odds for this round."
                    : "No free hints at this table. A whisper spent now lasts the whole round: what they can't play now, your odds once you lay fingers."}
                </p>
                {onWhisper && (
                  <button className="btn3d blue sm !min-h-9 shrink-0 !px-3 !text-sm" disabled={busy || whispersLeft <= 0} onClick={onWhisper} data-sfx="open">
                    <Icon name="eye" size={15} /> Whisper ({whispersLeft} left)
                  </button>
                )}
              </div>
            ) : (
              <p className="rounded-xl bg-black/25 p-2 text-[12px] font-semibold text-cream/85">
                {roundIndex <= 1 ? "Round 1: nobody has a last finger yet, so every finger from 0 to 5 is open. From round 2, whoever played a finger can't play it again." : "The Oracle is listening…"}
              </p>
            )
          ) : (
            <>
              <ul className="space-y-1.5">
                {opponents.map((o) => (
                  <li key={o.playerId} className="rounded-xl bg-black/25 px-2 py-1.5">
                    <p className="text-[12px] font-bold leading-tight text-cream">
                      {o.forbiddenFinger !== undefined && o.forbiddenFinger !== null ? (
                        <>
                          <b className="text-yellow">{nameOf(o.playerId)}</b> can&apos;t play <b className="rounded bg-coral px-1 text-ink">{o.forbiddenFinger}</b> this round
                        </>
                      ) : (
                        <>
                          <b className="text-yellow">{nameOf(o.playerId)}</b> can play any finger this round
                        </>
                      )}
                      {o.target !== undefined && o.target !== null && (
                        <span className="text-cream/70">
                          {" "}
                          · their number <b className="text-coral">{o.target}</b>
                        </span>
                      )}
                    </p>
                    <div className="mt-1 flex items-center gap-1" aria-label={`Legal fingers: ${o.legalFingers.join(", ")}`}>
                      <span className="mr-0.5 text-[10px] font-black uppercase tracking-wider text-muted">Can lay</span>
                      {[0, 1, 2, 3, 4, 5].map((f) => {
                        const legal = o.legalFingers.includes(f);
                        return (
                          <span
                            key={f}
                            className={`flex h-6 w-6 items-center justify-center rounded-full font-[family-name:var(--font-heading)] text-sm ${legal ? "bg-gradient-to-b from-[#ffe27a] to-yellow-deep text-ink shadow-[0_2px_0_#7a5208]" : "bg-coral/20 text-coral line-through decoration-2"}`}
                          >
                            {f}
                          </span>
                        );
                      })}
                    </div>
                  </li>
                ))}
              </ul>

              {whisper.level === "Full" && rows.length > 0 && (
                <div className="mt-2">
                  <div className="grid grid-cols-[1.9rem_4.4rem_1fr_3.1rem] items-end gap-x-1.5 px-1 text-[10px] font-black uppercase leading-tight tracking-wider text-muted">
                    <span>You lay</span>
                    <span>They need</span>
                    <span>Your odds{myTarget !== undefined && myTarget !== null ? ` for ${myTarget}` : ""}</span>
                    <span className="text-right">Danger</span>
                  </div>
                  <ul className="mt-1 space-y-1">
                    {rows.map((r) => {
                      const isBest = best?.myFinger === r.myFinger && r.hitChance > 0;
                      const inRange = r.neededOpponentFinger !== undefined && r.neededOpponentFinger !== null && r.neededOpponentFinger >= 0 && r.neededOpponentFinger <= 5;
                      const danger = r.handsOverChance > 0;
                      return (
                        <li
                          key={r.myFinger}
                          className={`grid grid-cols-[1.9rem_4.4rem_1fr_3.1rem] items-center gap-x-1.5 rounded-lg px-1 py-0.5 ${isBest ? "bg-green/20 shadow-[0_0_0_1.5px_var(--color-green-glow)]" : danger ? "bg-coral/10" : "bg-black/20"}`}
                          title={danger ? `Laying ${r.myFinger} hands ${nameOf(r.handsOverTo)} their number ${pct(r.handsOverChance)} of the time` : undefined}
                        >
                          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-gradient-to-b from-green-glow to-green font-[family-name:var(--font-heading)] text-base text-ink shadow-[0_2px_0_#075c40]">{r.myFinger}</span>
                          <span className="flex min-w-0 items-center gap-1 text-[12px] font-black">
                            {inRange ? (
                              <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-[family-name:var(--font-heading)] text-sm ${r.neededIsLegal ? "bg-gradient-to-b from-[#ffe27a] to-yellow-deep text-ink" : "bg-coral/25 text-coral line-through decoration-2"}`}>{r.neededOpponentFinger}</span>
                            ) : null}
                            {!r.neededIsLegal && <span className="truncate text-[10px] font-black uppercase text-coral">{inRange ? "banned" : "impossible"}</span>}
                          </span>
                          <span className="flex min-w-0 items-center gap-1.5">
                            <span className="relative h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-black/50">
                              <span className={`absolute inset-y-0 left-0 rounded-full ${r.hitChance > 0 ? "bg-gradient-to-r from-green to-green-glow" : ""}`} style={{ width: pct(r.hitChance) }} />
                            </span>
                            <b className={`w-9 shrink-0 text-right font-[family-name:var(--font-heading)] text-sm ${r.hitChance > 0 ? "text-green-glow" : "text-muted"}`}>{pct(r.hitChance)}</b>
                          </span>
                          <span className="text-right">
                            {danger ? (
                              <span className="inline-flex items-center rounded-full bg-coral px-1.5 text-[10px] font-black leading-5 text-ink">⚠ {pct(r.handsOverChance)}</span>
                            ) : isBest ? (
                              <span className="rounded bg-green-glow px-1 text-[10px] font-black uppercase text-ink">Best</span>
                            ) : (
                              <span className="text-[10px] font-black text-green-glow/70">safe</span>
                            )}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                  <p className="mt-1.5 text-[11px] font-semibold leading-snug text-muted">
                    Your number = your fingers + theirs.{" "}
                    {rows.some((r) => r.handsOverChance > 0) && (
                      <span className="text-coral">
                        ⚠ = that finger can hand {nameOf(rows.find((r) => r.handsOverChance > 0)?.handsOverTo)} their number{dangerTarget !== undefined ? ` (${dangerTarget})` : ""}.{" "}
                      </span>
                    )}
                    Odds assume they pick evenly among the fingers they can lay.
                  </p>
                </div>
              )}
              {whisper.level === "Partial" && <p className="mt-1.5 text-[11px] font-semibold leading-snug text-muted">The Oracle tells you what they can&apos;t play. Count the rest: your number minus your fingers is the finger they must lay.</p>}
            </>
          )}
        </div>
          </section>
        </div>
      )}
    </>
  );
}
