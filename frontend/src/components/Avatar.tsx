"use client";

import { avatarEmoji, colorFor } from "@/lib/copy";

export function Avatar({ id, name, size = 44, ring, bot = false }: { id: string; name: string; size?: number; ring?: string; bot?: boolean }) {
  const emoji = bot ? "🤖" : avatarEmoji[id] ?? "🙂";
  const color = colorFor(name || id);
  return (
    <div
      className="flex shrink-0 items-center justify-center rounded-full"
      style={{ width: size, height: size, background: `radial-gradient(circle at 30% 30%, ${color}, #1a2142 85%)`, boxShadow: ring ? `0 0 0 3px ${ring}` : "0 0 0 2px rgba(255,255,255,0.15)", fontSize: size * 0.5 }}
      aria-label={name}
      title={name}
    >
      <span aria-hidden>{emoji}</span>
    </div>
  );
}
