/* eslint-disable @next/next/no-img-element */
import { avatarSrc } from "@/lib/assets";

export function Avatar({ id, name, size = 44, ring, bot = false, className = "" }: { id: string; name: string; size?: number; ring?: string; bot?: boolean; className?: string }) {
  return (
    <span
      className={`relative inline-flex shrink-0 overflow-hidden rounded-full bg-ink-soft ${className}`}
      style={{ width: size, height: size, boxShadow: `0 0 0 ${Math.max(2, size / 22)}px ${ring ?? "rgba(255,255,255,0.22)"}, 0 4px 10px rgba(0,0,0,0.45)` }}
      title={name}
    >
      <img src={avatarSrc(id, bot)} alt={name} width={size} height={size} className="h-full w-full object-cover" draggable={false} />
    </span>
  );
}
