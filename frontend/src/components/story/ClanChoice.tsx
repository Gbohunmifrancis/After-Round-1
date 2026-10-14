"use client";

/* eslint-disable @next/next/no-img-element */
import { useState } from "react";
import { Icon } from "@/components/Icon";
import { mediaUrl } from "@/lib/assets";
import { sfx } from "@/lib/sound";
import { STORY_ART, rewardHandName, type ClanView } from "@/lib/story";

interface Props {
  clans: ClanView[];
  current?: ClanView;
  canChange: boolean;
  busy?: boolean;
  error?: string | null;
  onConfirm: (clanId: string) => void;
  onCancel?: () => void;
}

/** Six clan banners: pick one, read its motto and the hand you win by saving it, confirm. */
export function ClanChoice({ clans, current, canChange, busy, error, onConfirm, onCancel }: Props) {
  const [picked, setPicked] = useState<string>(current?.id ?? clans[0]?.id ?? "");
  const clan = clans.find((c) => c.id === picked) ?? clans[0];
  if (!clan) return null;
  const same = current?.id === clan.id;

  return (
    <section className="anim-bounce-in" aria-label="Choose your clan">
      <div className="text-center">
        <div className="eyebrow">The Count of the Gods</div>
        <h1 className="title-3d mt-1 text-[2.1rem] leading-none">Choose your clan</h1>
        <p className="mx-auto mt-2 max-w-sm text-sm font-semibold text-cream/80">
          Every clan sends one champion. Fall, and your clan is counted into silence. {canChange ? "You can change clans until you beat Kpàtá (level 3)." : ""}
        </p>
      </div>

      <div className="mt-4 grid grid-cols-3 gap-2.5" role="radiogroup" aria-label="Clans">
        {clans.map((c) => {
          const on = c.id === clan.id;
          return (
            <button
              key={c.id}
              role="radio"
              aria-checked={on}
              aria-label={c.name}
              data-sfx="none"
              disabled={!canChange && current?.id !== c.id}
              onClick={() => {
                sfx("select", clans.indexOf(c) + 1);
                setPicked(c.id);
              }}
              className={`relative flex flex-col items-center rounded-2xl px-1 pb-1.5 pt-1 transition duration-200 disabled:opacity-40 ${on ? "-translate-y-1.5 scale-[1.03]" : "opacity-80 hover:opacity-100"}`}
              style={on ? { background: `radial-gradient(circle at 50% 35%, ${c.color}88, transparent 70%)`, boxShadow: `0 0 0 2.5px ${c.color}, 0 0 22px ${c.color}aa` } : undefined}
            >
              <img src={mediaUrl(c.bannerUrl)} alt="" className={`aspect-[2/3] w-full object-contain drop-shadow-[0_8px_10px_rgba(0,0,0,.5)] ${on ? "anim-float" : ""}`} draggable={false} />
              <span className="heading mt-0.5 w-full truncate text-center text-[0.8rem] leading-tight">{c.name.replace(/ Clan$/, "")}</span>
              {current?.id === c.id && <span className="absolute right-1 top-1 rounded-full bg-green-glow px-1.5 text-[10px] font-black uppercase text-ink">Yours</span>}
            </button>
          );
        })}
      </div>

      <div className="panel mt-4 overflow-hidden p-4" style={{ boxShadow: `inset 0 1px 0 rgba(255,255,255,.18), 0 0 0 2px #3a2a12, 0 0 0 4px ${clan.color}, 0 14px 30px rgba(0,0,0,.55)` }}>
        <div className="flex items-start gap-3">
          <img src={mediaUrl(clan.emblemUrl)} alt="" className="h-14 w-14 shrink-0 drop-shadow-[0_4px_6px_rgba(0,0,0,.5)]" draggable={false} />
          <div className="min-w-0 flex-1">
            <h2 className="heading text-2xl leading-tight" style={{ color: clan.color === "#3B4BA8" ? "#9fb0ff" : clan.color }}>
              {clan.name}
            </h2>
            <p className="text-xs font-black uppercase tracking-[0.14em] text-cream/70">{clan.craft}</p>
            <p className="marker mt-1.5 text-[1.05rem] leading-snug text-cream">“{clan.motto}”</p>
          </div>
        </div>
        <div className="mt-3 flex items-center gap-3 rounded-2xl bg-ink-deep/60 p-2 pr-3">
          <span className="relative flex h-16 w-16 shrink-0 items-center justify-center rounded-xl" style={{ background: `radial-gradient(circle, ${clan.color}99, transparent 70%)` }}>
            <img src={STORY_ART.rewardHand(clan.rewardHandId)} alt="" className="h-16 w-16 object-contain drop-shadow-[0_4px_8px_rgba(0,0,0,.6)]" draggable={false} />
          </span>
          <div className="min-w-0">
            <div className="eyebrow !tracking-[0.16em]">Save the clan, win</div>
            <div className="heading text-lg leading-tight text-yellow">{rewardHandName(clan.rewardHandId)}</div>
            <div className="text-[11px] font-bold text-muted">Granted when you beat the Council of the Count.</div>
          </div>
        </div>
      </div>

      {error && (
        <p className="mt-3 rounded-xl bg-coral/15 px-3 py-2 text-sm font-bold text-coral" role="alert">
          {error}
        </p>
      )}

      <div className={`sticky bottom-3 z-20 mt-4 grid gap-3 ${onCancel ? "grid-cols-[auto_1fr]" : ""}`}>
        {onCancel && (
          <button className="btn3d dark" onClick={onCancel} data-sfx="close">
            Back
          </button>
        )}
        <button className="btn3d yellow xl w-full" disabled={busy || !canChange || same} onClick={() => onConfirm(clan.id)} data-sfx="lock">
          <Icon name="shield" size={24} /> {busy ? "Tying the colours…" : same ? "Your clan" : `Champion of the ${clan.name.replace(/ Clan$/, "")}`}
        </button>
      </div>
    </section>
  );
}
