"use client";

/* eslint-disable @next/next/no-img-element */
import { useEffect, useState } from "react";
import { mediaUrl } from "@/lib/assets";
import { sfx } from "@/lib/sound";
import { MAX_STARS, STORY_ART } from "@/lib/story";

import { palette } from "@/lib/palette";
/** 0–3 story stars. With `animateFrom`, the stars past it pop in one by one (with a sound). */
export function Stars({ value, size = 18, animateFrom, max = MAX_STARS, className = "", delay = 400 }: { value: number; size?: number; animateFrom?: number; max?: number; className?: string; delay?: number }) {
  const [lit, setLit] = useState(animateFrom ?? value);
  useEffect(() => {
    if (animateFrom === undefined || lit >= value) return;
    const t = setTimeout(
      () => {
        setLit((n) => n + 1);
        sfx("coin");
      },
      lit === animateFrom ? delay : 420,
    );
    return () => clearTimeout(t);
  }, [animateFrom, lit, value, delay]);
  const shown = animateFrom === undefined ? value : lit;
  return (
    <span className={`inline-flex items-center ${className}`} aria-label={`${value} of ${max} stars`} role="img">
      {Array.from({ length: max }).map((_, i) => (
        <img
          key={i}
          src={i < shown ? STORY_ART.star : STORY_ART.starEmpty}
          alt=""
          width={size}
          height={size}
          className={`${i < shown && animateFrom !== undefined && i >= animateFrom ? "anim-stamp" : ""} ${i === 1 && max === 3 ? "-translate-y-[12%]" : ""}`}
          style={{ width: size, height: size, filter: i < shown ? "drop-shadow(0 2px 0 rgba(122,82,8,.9))" : "opacity(.75)" }}
          draggable={false}
        />
      ))}
    </span>
  );
}

/** Round portrait chip for a story character (gods get a gold ring). */
export function StoryFace({ src, name, size = 44, god = false, ring, className = "" }: { src: string; name: string; size?: number; god?: boolean; ring?: string; className?: string }) {
  return (
    <span
      className={`relative inline-flex shrink-0 overflow-hidden rounded-full bg-ink-soft ${className}`}
      style={{ width: size, height: size, boxShadow: `0 0 0 ${Math.max(2, Math.round(size / 18))}px ${ring ?? (god ? palette.yellow : "rgba(255,255,255,.3)")}, 0 4px 10px rgba(0,0,0,.45)` }}
      title={name}
    >
      <img src={mediaUrl(src)} alt={name} className="h-full w-full object-cover" draggable={false} />
    </span>
  );
}
