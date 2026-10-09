/**
 * The on/off switch drawn inside a role="switch" button (the button owns the semantics). The knob slides with translate, not
 * left, so flipping it never re-lays out the row.
 */
export function SwitchKnob({ on, size = "md", className = "" }: { on: boolean; size?: "sm" | "md"; className?: string }) {
  const track = size === "sm" ? "h-6 w-10" : "h-7 w-12";
  const knob = size === "sm" ? "h-4 w-4" : "h-5 w-5";
  const shift = size === "sm" ? "translate-x-4" : "translate-x-5";
  return (
    <span
      aria-hidden
      className={`relative inline-block shrink-0 rounded-full transition-[background-color,box-shadow] duration-150 ${track} ${on ? "bg-green" : "bg-white/15"} ${className}`}
    >
      <span className={`absolute left-1 top-1 rounded-full bg-white shadow transition-transform duration-150 ease-out ${knob} ${on ? shift : "translate-x-0"}`} />
    </span>
  );
}
