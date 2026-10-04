export function Logo({ size = "lg", tagline = true }: { size?: "sm" | "md" | "lg"; tagline?: boolean }) {
  const scale = size === "lg" ? "text-[3.6rem]" : size === "md" ? "text-[2.6rem]" : "text-[1.7rem]";
  return (
    <div className="relative inline-flex select-none flex-col items-center leading-[0.85]" aria-label="After Round 1">
      <span className={`title-3d ${scale} -rotate-2`}>AFTER</span>
      <span className={`title-3d gold ${scale} relative -mt-1 rotate-1`}>
        ROUND 1
        <svg className="absolute -bottom-3 left-[6%] h-3 w-[88%]" viewBox="0 0 200 12" preserveAspectRatio="none" aria-hidden>
          <path d="M2 8 C 40 2, 90 11, 130 5 S 190 6, 198 4" stroke="#f05d4e" strokeWidth="6" fill="none" strokeLinecap="round" />
        </svg>
      </span>
      {tagline && (
        <span className="mt-5 flex items-center gap-2 text-[0.65rem] font-black uppercase tracking-[0.35em] text-cream/90">
          <span className="h-0.5 w-5 rounded bg-green-glow" />
          Nigerian games forever
          <span className="h-0.5 w-5 rounded bg-green-glow" />
        </span>
      )}
    </div>
  );
}
