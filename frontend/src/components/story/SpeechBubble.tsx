"use client";

/**
 * A speech bubble cut from the story art (ui/bubble.webp, 9-slice 46/46/70/70, tail bottom-left). `tail` flips the art so the tail
 * points at the speaker; the text never flips.
 */
export function SpeechBubble({ text, speaker, tail = "top-right", className = "" }: { text: string; speaker?: string; tail?: "bottom-left" | "top-right" | "top-left" | "bottom-right"; className?: string }) {
  const flip = { "bottom-left": "none", "top-right": "scale(-1,-1)", "top-left": "scaleY(-1)", "bottom-right": "scaleX(-1)" }[tail];
  const top = tail.startsWith("top");
  const left = tail.endsWith("left");
  return (
    <div className={`anim-pop relative inline-block max-w-full drop-shadow-[0_8px_14px_rgba(0,0,0,.5)] ${className}`} role="status" aria-live="polite">
      <span
        aria-hidden
        className="absolute inset-0"
        style={{
          borderStyle: "solid",
          borderWidth: "20px 20px 30px 30px",
          borderImage: "url(/assets/story/ui/bubble.webp) 46 46 70 70 fill / 20px 20px 30px 30px stretch",
          transform: flip,
        }}
      />
      <span className="relative block text-ink" style={{ padding: `${top ? 26 : 10}px ${left ? 14 : 18}px ${top ? 10 : 26}px ${left ? 18 : 14}px` }}>
        {speaker && <span className="block text-[10px] font-black uppercase tracking-[0.14em] text-coral-deep">{speaker}</span>}
        <span className="block text-[13px] font-extrabold leading-snug">{text}</span>
      </span>
    </div>
  );
}
