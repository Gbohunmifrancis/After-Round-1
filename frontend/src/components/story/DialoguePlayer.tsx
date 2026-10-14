"use client";

/* eslint-disable @next/next/no-img-element */
import { useCallback, useEffect, useRef, useState } from "react";
import { mediaUrl } from "@/lib/assets";
import { sfx } from "@/lib/sound";
import { usePrefs } from "@/lib/session";
import { speakerOf, type DialogueLine, type StoryView } from "@/lib/story";

interface Props {
  lines: DialogueLine[];
  /** For speaker names, titles and portraits. */
  story: Pick<StoryView, "characters"> | null;
  /** Region background (cover). */
  background?: string | null;
  /** Small caption at the top, e.g. "Chapter 1 · The Market Gate". */
  caption?: string;
  onDone: () => void;
  /** Label of the button that skips the whole scene. */
  skipLabel?: string;
}

const CHAR_MS = 22;

/**
 * A story scene: region backdrop, the speaker's portrait, a name-and-title plate and typewriter text. Tap (or Space/Enter)
 * completes the line, tap again advances; "Skip" ends the scene. The narrator has no portrait and speaks in an italic caption.
 */
export function DialoguePlayer({ lines, story, background, caption, onDone, skipLabel = "Skip" }: Props) {
  const reduced = usePrefs((s) => s.reducedMotion);
  const [index, setIndex] = useState(0);
  const [shown, setShown] = useState(0);
  const done = useRef(false);
  const line = lines[index];
  const text = line?.line ?? "";
  const visible = reduced ? text.length : Math.min(shown, text.length);
  const complete = visible >= text.length;
  const speaker = line ? speakerOf(story, line.speaker) : null;
  const narrator = !speaker;
  const prevSpeaker = index > 0 ? lines[index - 1]?.speaker : null;

  const finish = useCallback(() => {
    if (done.current) return;
    done.current = true;
    onDone();
  }, [onDone]);

  // Empty scene: nothing to show.
  useEffect(() => {
    if (lines.length === 0) {
      const t = setTimeout(finish, 0);
      return () => clearTimeout(t);
    }
  }, [lines.length, finish]);

  useEffect(() => {
    sfx("whoosh");
    // The page behind a scene must not scroll (or be scrolled by e.g. the journey map).
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  // Typewriter.
  useEffect(() => {
    if (reduced || !line || shown >= text.length) return;
    const t = setTimeout(() => setShown((s) => Math.min(text.length, s + (text.length > 120 ? 2 : 1))), CHAR_MS);
    return () => clearTimeout(t);
  }, [shown, text, line, reduced]);

  const advance = useCallback(() => {
    if (!line) return;
    if (!complete) {
      setShown(text.length);
      return;
    }
    if (index + 1 >= lines.length) {
      sfx("close");
      finish();
      return;
    }
    sfx(lines[index + 1].speaker !== line.speaker ? "open" : "tap");
    setIndex(index + 1);
    setShown(0);
  }, [line, complete, text.length, index, lines, finish]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === " " || e.key === "Enter" || e.key === "ArrowRight") {
        e.preventDefault();
        advance();
      } else if (e.key === "Escape") {
        finish();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [advance, finish]);

  if (!line) return null;
  const isGod = speaker?.kind === "god";
  const plate = isGod ? "from-[#ffe27a] to-[#b07f12] text-ink" : speaker?.kind === "elder" ? "from-cream to-[#bfae86] text-ink" : "from-[#3fc7c0] to-[#1f6f7a] text-soft";

  return (
    <div className="fixed inset-0 z-(--z-scene) flex flex-col overflow-hidden bg-ink-deep" role="dialog" aria-modal="true" aria-label={caption ?? "Story scene"}>
      {background ? <img src={mediaUrl(background)} alt="" className="absolute inset-0 h-full w-full object-cover" draggable={false} /> : <div className="adire absolute inset-0" />}
      <div className="absolute inset-0 bg-gradient-to-b from-black/45 via-black/10 to-black/80" />

      {/* Top bar */}
      <div className="relative z-20 mx-auto flex w-full max-w-3xl items-center justify-between gap-3 px-4 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <div className="min-w-0">
          {caption && <span className="chip !border-white/20 !bg-black/45 !text-cream backdrop-blur-sm">{caption}</span>}
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-black text-cream/70" aria-hidden>
            {index + 1}/{lines.length}
          </span>
          <button className="btn3d dark sm !min-h-9" onClick={finish} data-sfx="close">
            {skipLabel} ›
          </button>
        </div>
      </div>

      {/* Stage: tap anywhere to advance */}
      <div role="button" tabIndex={0} className="relative z-10 flex flex-1 cursor-pointer select-none flex-col justify-end text-left outline-none" onClick={advance} data-sfx="none" aria-label={complete ? "Continue" : "Show the whole line"}>
        <div className="relative mx-auto flex w-full max-w-3xl flex-1 items-end px-2">
          {!narrator && speaker && (
            <img
              key={speaker.id}
              src={mediaUrl(speaker.portraitUrl)}
              alt={speaker.name}
              className={`pointer-events-none relative -mb-6 w-[min(84vw,400px)] select-none drop-shadow-[0_18px_30px_rgba(0,0,0,.6)] sm:ml-6 ${speaker.id !== prevSpeaker ? "anim-bounce-in" : ""}`}
              style={{ maskImage: "linear-gradient(180deg,#000 82%,transparent)" }}
              draggable={false}
            />
          )}
        </div>

        <div className="relative z-10 mx-auto w-full max-w-3xl px-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {narrator ? (
            <div className="rounded-3xl bg-black/55 px-5 py-6 text-center shadow-[0_10px_30px_rgba(0,0,0,.5)] ring-1 ring-cream/15 backdrop-blur-sm">
              <p className="min-h-[4.5rem] font-serif text-[1.15rem] italic leading-relaxed text-cream sm:text-xl" aria-live="polite">
                {text.slice(0, visible)}
                <span className="opacity-0">{text.slice(visible)}</span>
              </p>
            </div>
          ) : (
            <div className="panel relative px-4 pb-4 pt-6">
              <div className={`absolute -top-4 left-4 max-w-[85%] rounded-xl bg-gradient-to-b px-3 py-1 shadow-[0_3px_0_rgba(0,0,0,.45),0_0_0_2px_rgba(0,0,0,.35)] ${plate}`}>
                <span className="heading block truncate text-lg leading-tight">{speaker?.name}</span>
                {speaker?.title && <span className="block truncate text-[10px] font-black uppercase tracking-[0.14em] opacity-80">{speaker.title}</span>}
              </div>
              <p className="min-h-[4.5rem] pt-2 text-[1.05rem] font-bold leading-snug text-soft sm:text-lg" aria-live="polite">
                {text.slice(0, visible)}
                <span className="opacity-0">{text.slice(visible)}</span>
              </p>
            </div>
          )}
          <div className="mt-2 flex items-center justify-between px-1">
            <div className="flex gap-1" aria-hidden>
              {lines.map((_, i) => (
                <span key={i} className={`h-1.5 rounded-full transition-[width,background-color] duration-200 ${i === index ? "w-5 bg-yellow" : i < index ? "w-1.5 bg-cream/70" : "w-1.5 bg-cream/25"}`} />
              ))}
            </div>
            <span className={`text-[11px] font-black uppercase tracking-[0.2em] text-cream/80 ${complete ? "animate-pulse" : "opacity-0"}`}>{index + 1 >= lines.length ? "Tap to finish" : "Tap to continue"} ▾</span>
          </div>
        </div>
      </div>
    </div>
  );
}
