"use client";

/* eslint-disable @next/next/no-img-element */
import { useEffect } from "react";
import { mediaUrl } from "@/lib/assets";
import { sfx } from "@/lib/sound";
import { usePrefs } from "@/lib/session";
import { STORY_ART, type StoryView } from "@/lib/story";

/** After the finale: the clan's name is sung again and the credits roll over the gods bowing. */
export function Credits({ story, onClose }: { story: StoryView; onClose: () => void }) {
  const reduced = usePrefs((s) => s.reducedMotion);
  const gods = story.characters.filter((c) => c.kind === "god");
  const heralds = story.characters.filter((c) => c.kind === "herald");
  const clan = story.clan?.name ?? "your clan";

  useEffect(() => {
    sfx("levelUp");
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const roll = (
    <div className="mx-auto max-w-md px-6 text-center">
      <img src={STORY_ART.logo} alt="Count of the Gods" className="mx-auto w-64" draggable={false} />
      <p className="marker mt-6 text-2xl text-yellow">The {clan} sings again.</p>
      <p className="mt-2 text-sm font-bold text-cream/80">Champion: you. Counted, never silenced.</p>
      <h3 className="eyebrow mt-10 !text-cream/70">The gods</h3>
      {gods.map((g) => (
        <p key={g.id} className="mt-3">
          <span className="heading block text-xl text-yellow">{g.name}</span>
          <span className="text-xs font-black uppercase tracking-[0.16em] text-cream/70">{g.title}</span>
        </p>
      ))}
      <h3 className="eyebrow mt-10 !text-cream/70">Their heralds</h3>
      {heralds.map((h) => (
        <p key={h.id} className="mt-2">
          <span className="heading block text-lg">{h.name}</span>
          <span className="text-[11px] font-black uppercase tracking-[0.14em] text-cream/60">{h.title}</span>
        </p>
      ))}
      <h3 className="eyebrow mt-10 !text-cream/70">And the Elder</h3>
      <p className="marker mt-2 text-lg text-cream">“Count what they cannot play, child. You always did.”</p>
      <p className="title-3d gold mt-12 text-4xl">Thank you for playing</p>
      <p className="mt-3 pb-10 text-[11px] font-black uppercase tracking-[0.35em] text-cream/60">After Round 1 · Our game · Our people</p>
    </div>
  );

  return (
    <div className="fixed inset-0 z-(--z-takeover) overflow-hidden bg-ink-deep" role="dialog" aria-modal="true" aria-label="Credits">
      <img src={STORY_ART.council} alt="" className="absolute inset-0 h-full w-full object-cover opacity-60" draggable={false} />
      <div className="absolute inset-0 bg-gradient-to-b from-black/70 via-black/30 to-black/80" />
      <div className="absolute inset-x-0 bottom-0 flex items-end justify-center -space-x-6 px-2 opacity-90">
        {gods.map((g, i) => (
          <img key={g.id} src={mediaUrl(g.portraitUrl)} alt={`${g.name} bows`} className="anim-bow w-[22%] max-w-[190px] drop-shadow-[0_10px_16px_rgba(0,0,0,.6)]" style={{ animationDelay: `${i * 0.35}s`, maskImage: "linear-gradient(180deg,#000 80%,transparent)" }} draggable={false} />
        ))}
      </div>
      {reduced ? (
        <div className="relative z-10 h-full overflow-y-auto pb-48 pt-10">{roll}</div>
      ) : (
        <div className="relative z-10 h-full overflow-hidden fade-edges">
          <div className="anim-credits pt-[100dvh]" onAnimationEnd={onClose}>
            {roll}
          </div>
        </div>
      )}
      <button className="btn3d dark sm absolute right-3 top-3 z-20" onClick={onClose} data-sfx="close">
        Close ›
      </button>
    </div>
  );
}
