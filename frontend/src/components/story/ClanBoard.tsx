"use client";

/* eslint-disable @next/next/no-img-element */
import { useEffect, useState } from "react";
import { Icon } from "@/components/Icon";
import { mediaUrl } from "@/lib/assets";
import { useLobbyEvents, type LobbyTopic } from "@/lib/realtime";
import type { ClanBoardPeriod, ClanBoardView } from "@/lib/story";
import { storyApi } from "@/lib/story-api";

const PERIODS: { id: ClanBoardPeriod; label: string }[] = [
  { id: "weekly", label: "This week" },
  { id: "season", label: "Season" },
  { id: "all-time", label: "All time" },
];

/** The board follows the "clanboard" topic while it is on screen. */
const CLAN_TOPICS: LobbyTopic[] = ["clanboard"];

/** Clans ranked by their members' story stars. The weekly board updates live (lobby hub "ClanBoardUpdated"). */
export function ClanBoard() {
  const [period, setPeriod] = useState<ClanBoardPeriod>("weekly");
  const [state, setState] = useState<{ period: ClanBoardPeriod; view?: ClanBoardView; error?: string }>({ period: "weekly" });
  const [flash, setFlash] = useState(0);

  useEffect(() => {
    let live = true;
    storyApi.clanBoard(period).then(
      (view) => live && setState({ period, view }),
      (e) => live && setState({ period, error: e instanceof Error ? e.message : "Could not load the Clan Board." }),
    );
    return () => {
      live = false;
    };
  }, [period]);

  useLobbyEvents((type, payload) => {
    if (type !== "ClanBoardUpdated") return;
    const view = payload as ClanBoardView;
    if ((view.period ?? "weekly") !== period) return;
    setState({ period, view });
    setFlash((n) => n + 1);
  }, CLAN_TOPICS);

  const view = state.period === period ? state.view : undefined;
  const error = state.period === period ? state.error : undefined;
  const top = Math.max(1, ...(view?.rows.map((r) => r.score) ?? [1]));

  return (
    <section aria-label="Clan Board">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="heading text-xl leading-tight">Clan Board</h2>
          <p className="text-[11px] font-bold text-muted">Every star a member earns counts for their clan.</p>
        </div>
        <span className="chip !py-0.5 !text-green-glow">
          <span className="h-2 w-2 rounded-full bg-green-glow shadow-[0_0_6px_#2ed38f]" aria-hidden /> Live
        </span>
      </div>
      <div className="mt-3 flex gap-1 rounded-2xl bg-ink-deep/70 p-1 shadow-[inset_0_2px_6px_rgba(0,0,0,.5)]" role="tablist" aria-label="Period">
        {PERIODS.map((p) => (
          <button
            key={p.id}
            role="tab"
            aria-selected={period === p.id}
            onClick={() => setPeriod(p.id)}
            className={`min-h-9 flex-1 rounded-xl text-xs font-black transition ${period === p.id ? "bg-gradient-to-b from-green-glow to-green text-ink shadow-[0_3px_0_#075c40]" : "text-muted"}`}
          >
            {p.label}
          </button>
        ))}
      </div>

      {error && !view ? (
        <p className="mt-3 rounded-xl bg-coral/15 px-3 py-2 text-sm font-bold text-coral">{error}</p>
      ) : !view ? (
        <div className="flex justify-center py-10">
          <div className="h-10 w-10 animate-spin rounded-full border-4 border-white/10 border-t-yellow" aria-label="Loading" />
        </div>
      ) : (
        <ol key={flash} className="stagger mt-3 space-y-2">
          {view.rows.map((r) => (
            <li
              key={r.clanId}
              className={`relative flex items-center gap-3 overflow-hidden rounded-2xl px-2.5 py-2 ${r.isMine ? "bg-ink-soft" : "bg-ink-deep/60"}`}
              style={r.isMine ? { boxShadow: `0 0 0 2px ${r.color}, 0 0 18px ${r.color}88` } : undefined}
            >
              <span className="absolute inset-y-0 left-0 opacity-25" style={{ width: `${(r.score / top) * 100}%`, background: `linear-gradient(90deg, ${r.color}, transparent)` }} aria-hidden />
              <span
                className={`relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full font-[family-name:var(--font-heading)] text-lg ${r.rank === 1 ? "bg-gradient-to-b from-[#ffe27a] to-[#b07f12] text-ink shadow-[0_2px_0_#7a5208]" : "bg-ink-soft text-cream"}`}
              >
                {r.rank}
              </span>
              <img src={mediaUrl(r.emblemUrl)} alt="" className="relative h-10 w-10 shrink-0 drop-shadow-[0_3px_4px_rgba(0,0,0,.5)]" draggable={false} />
              <div className="relative min-w-0 flex-1">
                <div className="heading truncate text-base leading-tight">
                  {r.name}
                  {r.isMine && <span className="ml-1.5 rounded-full bg-green-glow px-1.5 align-middle text-[9px] font-black uppercase text-ink">Yours</span>}
                </div>
                <div className="flex items-center gap-1 text-[11px] font-bold text-muted">
                  <Icon name="users" size={12} /> {r.members.toLocaleString("en-NG")} champion{r.members === 1 ? "" : "s"}
                </div>
              </div>
              <div className="relative flex items-center gap-1">
                <img src="/assets/story/ui/star.webp" alt="" className="h-5 w-5" draggable={false} />
                <b className="title-3d digits gold text-2xl leading-none">{r.score.toLocaleString("en-NG")}</b>
              </div>
            </li>
          ))}
          {view.rows.length === 0 && <li className="rounded-2xl bg-ink-deep/60 p-4 text-center text-sm text-muted">No stars counted yet. Be the first champion on the board.</li>}
        </ol>
      )}
    </section>
  );
}
