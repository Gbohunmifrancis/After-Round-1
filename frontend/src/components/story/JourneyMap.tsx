"use client";

/* eslint-disable @next/next/no-img-element */
import { useEffect, useMemo, useRef } from "react";
import { Icon } from "@/components/Icon";
import { mediaUrl } from "@/lib/assets";
import { JOURNEY_MAP, STORY_ART, chapterLabel, opponentName, type ChapterView, type LevelView, type StoryView } from "@/lib/story";
import { Stars } from "./Stars";

import { palette } from "@/lib/palette";
interface Props {
  story: StoryView;
  onPick: (level: LevelView) => void;
  onLocked: (level: LevelView) => void;
}

/** Node diameter as a fraction of the map width. */
const nodeSize = (l: LevelView) => (l.group?.length ? 0.22 : l.opponent?.kind === "god" ? 0.17 : 0.13);
const LABEL_W = 0.3;
const LABEL_H = 0.055;

interface Header {
  key: string;
  eyebrow: string;
  title: string;
  x: number;
  y: number;
  side: "left" | "right";
  state: "locked" | "open" | "done";
}

/** Places each region's header near the top of its band, on whichever side is clearest of level nodes. */
function headers(story: StoryView): Header[] {
  const chapters: (Pick<ChapterView, "id" | "index" | "title" | "region" | "unlocked" | "completed"> & { finale?: boolean })[] = [...story.chapters];
  if (!chapters.some((c) => c.region === "council")) {
    const finale = story.levels.find((l) => l.group?.length);
    chapters.push({ id: "finale", index: chapters.length + 1, title: "The Council of the Count", region: "council", unlocked: finale ? finale.status !== "locked" : false, completed: finale?.status === "cleared", finale: true });
  }
  const nodes = story.levels.map((l) => ({ x: l.mapNode.x, y: l.mapNode.y, r: nodeSize(l) / 2 }));
  return chapters.flatMap((c) => {
    const band = JOURNEY_MAP.regions[c.region];
    if (!band) return [];
    let best: { y: number; side: "left" | "right"; free: number } = { y: band[0] + 0.006, side: "left", free: -1 };
    for (const dy of [0.006, 0.02, 0.035, 0.05, 0.07]) {
      const y = band[0] + dy;
      if (y + LABEL_H > band[1]) break;
      // Nodes whose vertical extent (r is in widths; the map is twice as tall as wide) overlaps the label.
      const near = nodes.filter((n) => n.y + n.r / 2 > y - 0.004 && n.y - n.r / 2 < y + LABEL_H + 0.004);
      // r + a little: each node also wears a number badge on its top-left.
      const leftFree = Math.min(1, ...near.map((n) => n.x - n.r * 1.25)) - 0.03;
      const rightFree = 1 - 0.03 - Math.max(0, ...near.map((n) => n.x + n.r));
      for (const [side, free] of [
        ["left", leftFree],
        ["right", rightFree],
      ] as const) {
        if (free > best.free + 0.02) best = { y, side, free };
      }
      if (best.free >= LABEL_W) break;
    }
    return [
      {
        key: c.id,
        eyebrow: chapterLabel(c),
        title: c.title,
        x: best.side === "left" ? 0.03 : 0.97,
        y: best.y,
        side: best.side,
        state: c.completed ? "done" : c.unlocked ? "open" : "locked",
      } satisfies Header,
    ];
  });
}

export function JourneyMap({ story, onPick, onLocked }: Props) {
  const current = story.nextLevelId ?? story.levels.find((l) => l.status === "open")?.id;
  const currentRef = useRef<HTMLButtonElement | null>(null);
  const labels = useMemo(() => headers(story), [story]);

  useEffect(() => {
    const t = setTimeout(() => currentRef.current?.scrollIntoView({ block: "center", behavior: "smooth" }), 350);
    return () => clearTimeout(t);
  }, [current]);

  return (
    <div className="relative isolate mb-4 w-full rounded-[1.6rem] shadow-[0_0_0_3px_#3b2210,0_0_0_5px_var(--color-wood-light),0_18px_40px_rgba(0,0,0,.6)]" style={{ aspectRatio: `${JOURNEY_MAP.width} / ${JOURNEY_MAP.height}` }}>
      <img src={JOURNEY_MAP.src} alt="The journey from the Market Gate to the Council of the Count" className="absolute inset-0 h-full w-full select-none rounded-[1.6rem]" draggable={false} />

      {labels.map((h) => (
        <div
          key={h.key}
          className={`pointer-events-none absolute z-10 max-w-[38%] rounded-xl px-2.5 py-1 shadow-[0_4px_10px_rgba(0,0,0,.5)] ${h.state === "locked" ? "bg-ink-deep/80 text-cream/70" : "bg-gradient-to-b from-[#7b4a24] to-wood-dark text-cream shadow-[0_0_0_1.5px_var(--color-gold),0_4px_10px_rgba(0,0,0,.5)]"} ${h.side === "right" ? "text-right" : ""}`}
          style={{ top: `${h.y * 100}%`, ...(h.side === "left" ? { left: `${h.x * 100}%` } : { right: `${(1 - h.x) * 100}%` }) }}
        >
          <div className={`flex items-center gap-1 text-[10px] font-black uppercase tracking-[0.18em] text-yellow/90 ${h.side === "right" ? "justify-end" : ""}`}>
            {h.state === "locked" && <Icon name="lock" size={10} />}
            {h.state === "done" && <Icon name="check" size={10} className="text-green-glow" />}
            {h.eyebrow}
          </div>
          <div className="heading text-[0.8rem] leading-[1.1] sm:text-sm">{h.title.replace(/^The /, "")}</div>
        </div>
      ))}

      {story.levels.map((l) => {
        const size = nodeSize(l);
        const isCurrent = l.id === current && l.status !== "locked";
        const god = l.opponent?.kind === "god";
        const finale = !!l.group?.length;
        const locked = l.status === "locked";
        return (
          <button
            key={l.id}
            ref={isCurrent ? currentRef : undefined}
            className="group absolute -translate-x-1/2 -translate-y-1/2 rounded-full outline-none transition-transform hover:scale-105 focus-visible:ring-4 focus-visible:ring-yellow"
            // Earlier levels sit on top, so a number badge is never hidden under the next node.
            style={{ left: `${l.mapNode.x * 100}%`, top: `${l.mapNode.y * 100}%`, width: `${size * 100}%`, aspectRatio: "1", zIndex: isCurrent ? 60 : 50 - l.number }}
            onClick={() => (locked ? onLocked(l) : onPick(l))}
            data-sfx={locked ? "error" : "open"}
            aria-label={`Level ${l.number}: ${opponentName(l)}${locked ? ", locked" : l.status === "cleared" ? `, cleared with ${l.stars} stars` : ", open"}`}
          >
            {locked ? (
              <img src={STORY_ART.nodeLocked} alt="" className="h-full w-full opacity-90 drop-shadow-[0_4px_6px_rgba(0,0,0,.55)]" draggable={false} />
            ) : (
              <span
                className={`relative block h-full w-full overflow-hidden rounded-full bg-ink-soft ${isCurrent ? "anim-pulse" : ""}`}
                style={{
                  boxShadow: `0 0 0 ${finale ? 4 : 3}px ${isCurrent ? palette.yellow : god || finale ? palette.gold : l.status === "cleared" ? palette.greenGlow : palette.cream}, 0 0 0 ${finale ? 6 : 5}px rgba(0,0,0,.45), 0 6px 14px rgba(0,0,0,.6)${isCurrent ? ", 0 0 24px rgba(246,199,68,.75)" : ""}`,
                }}
              >
                {finale ? (
                  <span className="grid h-full w-full grid-cols-2 bg-gradient-to-b from-[#2b1d4f] to-[#0f0a24]">
                    {(l.group ?? []).slice(0, 4).map((g) => (
                      <img key={g.id} src={mediaUrl(g.avatarUrl)} alt="" className="h-full w-full object-cover" draggable={false} />
                    ))}
                  </span>
                ) : l.opponent ? (
                  <img src={mediaUrl(l.opponent.avatarUrl)} alt="" className="h-full w-full object-cover" draggable={false} />
                ) : (
                  <img src={STORY_ART.nodeOpen} alt="" className="h-full w-full" draggable={false} />
                )}
              </span>
            )}
            <span
              className={`absolute -left-1 -top-1 flex h-[38%] min-h-5 w-[38%] min-w-5 items-center justify-center rounded-full font-[family-name:var(--font-heading)] text-[11px] leading-none shadow-[0_2px_0_rgba(0,0,0,.5)] ${locked ? "bg-ink-deep text-cream/60" : god || finale ? "bg-gradient-to-b from-[#ffe27a] to-[#b07f12] text-ink" : "bg-gradient-to-b from-cream to-[#bfae86] text-ink"}`}
              aria-hidden
            >
              {l.number}
            </span>
            {isCurrent && (
              <span className="anim-float absolute -top-7 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-gradient-to-b from-green-glow to-green px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-ink shadow-[0_3px_0_#075c40]">
                ▶ {l.status === "cleared" ? "Replay" : "Play"}
              </span>
            )}
            {l.status === "cleared" && (
              <span className="absolute -bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-ink-deep/80 px-1 py-0.5 shadow-[0_2px_6px_rgba(0,0,0,.5)]">
                <Stars value={l.stars} size={finale ? 16 : 13} />
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
