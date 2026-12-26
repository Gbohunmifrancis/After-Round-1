"use client";

/* eslint-disable @next/next/no-img-element */
import { useEffect, useRef, useState } from "react";
import { Modal } from "./Modal";
import { PracticeNote } from "./Powers";
import { sound } from "@/lib/sound";
import { usePrefs } from "@/lib/session";
import { contentUrl } from "@/lib/game-api";
import type { CharacterKitView, ShopItemView } from "@/lib/types";

/** What each power bends, and where (mirrors backend Rules/Powers.cs). Every power is announced to the table when it fires. */
const POWER_REACH: Record<string, { area: string; icon: string; strength: number }> = {
  IronPalm: { area: "Slap duel · defence", icon: "🛡️", strength: 3 },
  DoubleSlap: { area: "Slap duel · attack", icon: "💥", strength: 3 },
  CoinLeech: { area: "Slap duel · coins", icon: "🪙", strength: 3 },
  SlowNeedle: { area: "Slap duel · aim", icon: "🐌", strength: 2 },
  SteadyBreath: { area: "Slap duel · aim (always on)", icon: "🌬️", strength: 1 },
  CarriedAway: { area: "Slap duel · attack (no dodging)", icon: "😵‍💫", strength: 4 },
  ThirdEye: { area: "Number round · see a hand", icon: "👁️", strength: 4 },
  Shapeshift: { area: "Number round · shift a finger", icon: "🦎", strength: 4 },
};

const PERK_ICON: Record<string, string> = { CoinBoost: "🪙", ChestBoost: "🎁", StreakShield: "🛡️", StoryWhisper: "🔮" };

/** 1–5: how much a character bends things (powers count more than perks). */
export function powerLevel(item: Pick<ShopItemView, "powers" | "kit">): number {
  const powers = (item.powers ?? []).reduce((n, p) => n + (POWER_REACH[p.kind]?.strength ?? 2) * Math.min(2, p.usesPerMatch), 0);
  const perks = (item.kit?.perks ?? []).reduce((n, p) => n + (p.kind === "CoinBoost" || p.kind === "ChestBoost" ? p.value / 10 : 1.5), 0);
  return Math.max(1, Math.min(5, Math.round((powers + perks) / 3)));
}

export function PowerMeter({ level, small = false }: { level: number; small?: boolean }) {
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`Power level ${level} of 5`} title={`Power level ${level}/5`}>
      {Array.from({ length: 5 }).map((_, i) => (
        <span key={i} className={`${small ? "h-1.5 w-2.5" : "h-2 w-4"} rounded-full ${i < level ? (level >= 4 ? "bg-coral" : level >= 3 ? "bg-yellow" : "bg-green-glow") : "bg-white/15"}`} />
      ))}
    </span>
  );
}

/** Short chips for a shop card: the perks in a few words. */
export function perkChips(kit?: CharacterKitView | null): string[] {
  return (kit?.perks ?? []).map((p) => `${PERK_ICON[p.kind] ?? "✨"} ${p.kind === "CoinBoost" ? `+${p.value}% win coins` : p.kind === "ChestBoost" ? `+${p.value}% chest` : p.kind === "StreakShield" ? "Streak shield" : `+${p.value} whisper`}`);
}

/**
 * Everything a character does for you, spelled out before you buy: their slap-duel powers (what they bend, how often, and that they
 * only work in casual rooms and are announced to the table), their perks (always on, everywhere, never Round Points), and the way they
 * show up at the table (title, frame, entrance, taunts, victory line).
 */
export function CharacterSheet({ item, open, onClose, action }: { item: ShopItemView | null; open: boolean; onClose: () => void; action: React.ReactNode }) {
  const kit = item?.kit;
  const [playing, setPlaying] = useState(false);
  const audio = useRef<HTMLAudioElement | null>(null);
  const volume = usePrefs((s) => s.volume);
  const theme = kit?.theme ?? null;

  // The theme stops when the sheet closes or shows someone else (the app's own music comes back).
  useEffect(() => {
    return () => {
      audio.current?.pause();
      audio.current = null;
      setPlaying(false);
      sound.setTrack("lobby");
    };
  }, [open, item?.id]);

  function toggleTheme() {
    if (!theme) return;
    if (playing) {
      audio.current?.pause();
      setPlaying(false);
      sound.setTrack("lobby");
      return;
    }
    sound.setTrack(null);
    audio.current ??= new Audio(theme);
    audio.current.volume = Math.min(1, volume * 0.6);
    audio.current.loop = true;
    void audio.current.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
  }
  const art = item ? contentUrl(item.assets?.portrait ?? item.assetUrl) : null;
  return (
    <Modal open={open} onClose={onClose} title={<h2 className="title-3d gold text-3xl">{item?.name}</h2>}>
      {item && (
        <div>
          <div className="flex items-center gap-3">
            {art && <img src={art} alt="" className={`h-24 w-24 shrink-0 rounded-2xl object-cover frame-${kit?.frame ?? "none"}`} style={{ objectPosition: "50% 20%" }} />}
            <div className="min-w-0">
              {kit?.title && <div className="heading text-lg leading-tight text-yellow">{kit.title}</div>}
              <div className="text-xs font-bold text-muted">{item.tier} character</div>
              <div className="mt-1 flex items-center gap-2 text-[11px] font-black text-cream/80">
                Power level <PowerMeter level={powerLevel(item)} />
              </div>
              <p className="mt-1 text-xs font-bold text-cream/85">{item.description}</p>
              {theme && (
                <button className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-yellow px-2.5 py-0.5 text-[11px] font-black text-ink" onClick={toggleTheme}>
                  {playing ? "⏸ Pause theme" : "▶ Play their theme"}
                </button>
              )}
            </div>
          </div>

          <h3 className="eyebrow mt-4">What they can manipulate</h3>
          {(item.powers ?? []).length === 0 ? (
            <p className="mt-1 text-xs font-bold text-muted">No slap-duel power: their perks do the work.</p>
          ) : (
            <ul className="mt-1 space-y-1.5">
              {(item.powers ?? []).map((p) => {
                const reach = POWER_REACH[p.kind];
                return (
                  <li key={p.kind} className="flex items-start gap-2 rounded-xl bg-[#2a0b5c]/70 px-3 py-2 shadow-[0_0_0_1px_#c79bff]">
                    <span className="text-xl" aria-hidden>
                      {reach?.icon ?? "✨"}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-black text-soft">
                        {p.name} <span className="text-[11px] text-[#e7b6ff]">· {p.kind === "SteadyBreath" ? "every duel" : `${p.usesPerMatch}× per match`}</span>
                      </span>
                      <span className="block text-xs font-bold text-cream/85">{p.description}</span>
                      <PracticeNote kind={p.kind} />
                      {reach && <span className="block text-[10px] font-black uppercase tracking-wider text-[#e7b6ff]/80">{reach.area}</span>}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="mt-1 text-[10px] font-bold text-muted">Duel powers work in casual rooms and Story Mode, never in ranked, and the table sees every use. The number round is always fair.</p>

          {kit && kit.perks.length > 0 && (
            <>
              <h3 className="eyebrow mt-4">Perks (always on, everywhere)</h3>
              <ul className="mt-1 space-y-1.5">
                {kit.perks.map((p) => (
                  <li key={p.kind} className="flex items-start gap-2 rounded-xl bg-green/15 px-3 py-2 shadow-[0_0_0_1px_rgba(46,211,143,.5)]">
                    <span className="text-xl" aria-hidden>
                      {PERK_ICON[p.kind] ?? "✨"}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-black text-green-glow">{p.name}</span>
                      <span className="block text-xs font-bold text-cream/85">{p.description}</span>
                    </span>
                  </li>
                ))}
              </ul>
              <p className="mt-1 text-[10px] font-bold text-muted">Perks never give Round Points: the leaderboard can&apos;t be bought.</p>
            </>
          )}

          {kit && (
            <>
              <h3 className="eyebrow mt-4">At the table</h3>
              <div className="mt-1 space-y-1 rounded-xl bg-ink-deep/60 px-3 py-2 text-xs font-bold text-cream/85">
                <p>
                  <span className="text-yellow">Walks in:</span> &ldquo;{kit.entrance}&rdquo;
                </p>
                <p>
                  <span className="text-yellow">Taunts:</span> {kit.taunts.map((t) => `“${t}”`).join(" · ")}
                </p>
                <p>
                  <span className="text-yellow">Wins with:</span> &ldquo;{kit.victory}&rdquo;
                </p>
              </div>
            </>
          )}
          <div className="mt-4">{action}</div>
        </div>
      )}
    </Modal>
  );
}
