"use client";

/* eslint-disable @next/next/no-img-element */
import Link from "next/link";
import { useEffect, useState } from "react";
import { mediaUrl } from "@/lib/assets";
import { MAX_STARS, STORY_ART, chapterLabel, opponentName, type StoryView } from "@/lib/story";
import { loadStory } from "@/lib/story-api";
import { StoryFace } from "./Stars";

/** Home: the way into Story Mode, with where the player is on the journey. */
export function StoryHomeCard() {
  const [story, setStory] = useState<StoryView | null>(null);
  useEffect(() => {
    let live = true;
    loadStory(true)
      .then((s) => live && setStory(s))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  const current = story ? (story.levels.find((l) => l.id === story.nextLevelId) ?? story.levels.find((l) => l.status === "open")) : undefined;
  const chapter = current ? story?.chapters.find((c) => c.id === current.chapterId) : undefined;
  const started = !!story?.clan;
  const max = (story?.levels.length ?? 16) * MAX_STARS;
  const bg = chapter?.backgroundUrl ? mediaUrl(chapter.backgroundUrl) : current?.group?.length ? STORY_ART.council : STORY_ART.region("market-gate");

  return (
    <Link href="/story" className="group relative mt-4 block overflow-hidden rounded-[1.4rem] shadow-[inset_0_1px_0_rgba(255,255,255,.18),0_0_0_2px_#3a2a12,0_0_0_4px_var(--color-gold),0_0_0_5px_#6b4a17,0_14px_30px_rgba(0,0,0,.55)]" data-sfx="open" aria-label="Story: Count of the Gods">
      <img src={bg} alt="" className="absolute inset-0 h-full w-full object-cover transition-transform duration-700 group-hover:scale-105" draggable={false} />
      <div className="absolute inset-0 bg-gradient-to-r from-ink-deep/95 via-ink-deep/70 to-ink-deep/10" />
      <div className="relative flex min-h-[156px] items-stretch gap-2 p-3">
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="w-fit rounded-full bg-gradient-to-b from-[#ffe27a] to-[#b07f12] px-2 py-0.5 text-[10px] font-black uppercase tracking-[0.18em] text-ink shadow-[0_2px_0_#7a5208]">Story mode</span>
          <img src={STORY_ART.logo} alt="Count of the Gods" className="-ml-1 mt-1 w-40 drop-shadow-[0_6px_10px_rgba(0,0,0,.55)]" draggable={false} />
          <div className="mt-auto">
            {story ? (
              started && current ? (
                <>
                  <div className="truncate text-[10px] font-black uppercase tracking-[0.16em] text-yellow/90">{chapter ? `${chapterLabel(chapter)} · ${chapter.title}` : "Finale"}</div>
                  <div className="heading truncate text-[1.05rem] leading-tight">
                    Level {current.number} · {opponentName(current)}
                  </div>
                </>
              ) : started && story.completed ? (
                <div className="heading text-[1.05rem] leading-tight text-green-glow">{story.clan?.name} saved!</div>
              ) : (
                <div className="heading text-[1.05rem] leading-tight">The gods came down to count. Save your clan.</div>
              )
            ) : (
              <div className="heading text-[1.05rem] leading-tight">The gods came down to count. Save your clan.</div>
            )}
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-end justify-between">
          <span className="pill !h-8 !pr-2.5 text-sm" aria-label={`${story?.totalStars ?? 0} of ${max} stars`}>
            <img src={STORY_ART.star} alt="" className="h-5 w-5" draggable={false} />
            {story?.totalStars ?? 0}
            <span className="text-xs text-muted">/{max}</span>
          </span>
          {current?.opponent ? <StoryFace src={current.opponent.avatarUrl} name={current.opponent.name} size={58} god={current.opponent.kind === "god"} className="anim-float" /> : story?.clan ? <img src={mediaUrl(story.clan.emblemUrl)} alt="" className="h-14 w-14" /> : null}
          <span className="btn3d yellow sm !min-h-9 !px-3 !text-sm">{started ? "Continue ›" : "Begin ›"}</span>
        </div>
      </div>
    </Link>
  );
}
