"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Avatar } from "./Avatar";
import { BackButton, MenuGlyph, RefreshButton } from "./NavButtons";
import { sfx } from "@/lib/sound";
import { useSession } from "@/lib/session";

import { palette } from "@/lib/palette";
import { Coin } from "@/components/Coin";
/** Number that rolls toward its target and ticks a coin sound while rising. */
export function useCountUp(target: number, duration = 700, sound = false) {
  const [value, setValue] = useState(target);
  const from = useRef(target);
  useEffect(() => {
    const start = from.current;
    if (start === target) return;
    const t0 = performance.now();
    let raf = 0;
    let lastTick = 0;
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / duration);
      const eased = 1 - Math.pow(1 - k, 3);
      const v = Math.round(start + (target - start) * eased);
      setValue(v);
      if (sound && target > start && now - lastTick > 70 && k < 1) {
        lastTick = now;
        sfx("tick");
      }
      if (k < 1) raf = requestAnimationFrame(step);
      else from.current = target;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, duration, sound]);
  return value;
}

export function LevelRing({ size = 52, progress, level, avatarId, name }: { size?: number; progress: number; level: number; avatarId: string; name: string }) {
  const stroke = 4;
  const r = size / 2 - stroke / 2;
  const c = 2 * Math.PI * r;
  return (
    <span className="relative inline-flex shrink-0" style={{ width: size, height: size }}>
      <Avatar id={avatarId} name={name} size={size - 8} className="absolute left-1 top-1" ring="transparent" />
      <svg width={size} height={size} className="absolute inset-0 -rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} stroke={palette.inkDeep} strokeWidth={stroke} fill="none" />
        <circle cx={size / 2} cy={size / 2} r={r} stroke="url(#lvl)" strokeWidth={stroke} fill="none" strokeDasharray={c} strokeDashoffset={c * (1 - Math.min(1, Math.max(0, progress)))} strokeLinecap="round" style={{ transition: "stroke-dashoffset 900ms cubic-bezier(.2,.8,.2,1)" }} />
        <defs>
          <linearGradient id="lvl" x1="0" x2="1">
            <stop offset="0" stopColor="#ffe27a" />
            <stop offset="1" stopColor={palette.greenGlow} />
          </linearGradient>
        </defs>
      </svg>
      <span className="absolute -bottom-1 left-1/2 -translate-x-1/2 rounded-full bg-gradient-to-b from-yellow to-yellow-deep px-1.5 font-[family-name:var(--font-heading)] text-[11px] leading-4 text-ink shadow-[0_2px_0_#7a5208]">{level}</span>
    </span>
  );
}

/** Big balances shortened so the header fits narrow phones: 9,999 stays, 75,920 → 75.9k, 250,000 → 250k. */
function short(n: number): string {
  if (n < 10_000) return String(n);
  if (n < 100_000) return `${(Math.floor(n / 100) / 10).toFixed(1).replace(/\.0$/, "")}k`;
  if (n < 1_000_000) return `${Math.floor(n / 1000)}k`;
  return `${(Math.floor(n / 100_000) / 10).toFixed(1).replace(/\.0$/, "")}M`;
}

export function Hud({ onMenu, back = false }: { onMenu?: () => void; back?: boolean }) {
  const player = useSession((s) => s.player);
  const balance = useSession((s) => s.balance);
  const coins = useCountUp(balance?.gameCoinsAvailable ?? 0, 800, true);
  const rp = useCountUp(balance?.roundPoints ?? 0, 800);
  const progress = player && player.xpForNextLevel > 0 ? player.xpIntoLevel / player.xpForNextLevel : 0;

  return (
    <header className="hud @container sticky top-0 z-30 -mx-4 mb-2 flex items-center gap-2 bg-gradient-to-b from-ink-deep/95 via-ink-deep/80 to-transparent px-4 pb-3 pt-2">
      {back && <BackButton />}
      {onMenu && (
        <button className="icon-btn shrink-0" onClick={onMenu} aria-label="Open menu" data-sfx="open">
          <MenuGlyph />
        </button>
      )}
      <Link href="/profile" className="flex min-w-[50px] flex-1 items-center gap-2" aria-label="Your profile">
        <LevelRing size={50} progress={progress} level={player?.level ?? 1} avatarId={player?.avatarId ?? "avatar-1"} name={player?.displayName ?? "You"} />
        {/* The name and XP only when the header itself has room for them (not squeezed to "O." beside a back button). */}
        <span className={`hidden min-w-0 ${back ? "" : "@[25rem]:block"}`}>
          <span className="heading block truncate text-[1.05rem] leading-tight">{player?.displayName ?? "…"}</span>
          <span className="xpbar mt-1 block w-full max-w-24">
            <span style={{ width: `${Math.round(progress * 100)}%` }} />
          </span>
          <span className="block text-[10px] font-extrabold text-muted">
            {player ? `${player.xpIntoLevel}/${player.xpForNextLevel} XP` : ""}
          </span>
        </span>
      </Link>
      <span className="pill hud-rp" title="Round Points rank you on the leaderboard. Never sold." aria-label={`${balance?.roundPoints ?? 0} Round Points`}>
        <i className="star" style={{ ["--s" as string]: "1.35rem" }} />
        <span className="min-w-6 pr-1 text-[0.95rem]">{short(rp)}</span>
      </span>
      <Link href="/shop?tab=CoinPack" className="pill" aria-label={`${balance?.gameCoinsAvailable ?? 0} Game Coins, buy more`}>
        <Coin size="lg" />
        <span className="min-w-8">{short(coins)}</span>
        <span className="plus">+</span>
      </Link>
      <span className="hud-refresh shrink-0">
        <RefreshButton className="shrink-0" />
      </span>
    </header>
  );
}
