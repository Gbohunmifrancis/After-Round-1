"use client";

/* eslint-disable @next/next/no-img-element */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { use, useEffect, useState } from "react";
import { Icon } from "@/components/Icon";
import { powerLook } from "@/components/Powers";
import { Shell } from "@/components/Shell";
import { DialoguePlayer } from "@/components/story/DialoguePlayer";
import { StoryFace, Stars } from "@/components/story/Stars";
import { ApiError } from "@/lib/api";
import { mediaUrl } from "@/lib/assets";
import { sfx } from "@/lib/sound";
import { useHosted } from "@/lib/hosted";
import { useSession } from "@/lib/session";
import { POWER_INFO, STORY_ART, chapterLabel, hasSeen, hintCopy, markSeen, syncSeen, opponentName, rewardHandName, type DialogueLine, type LevelView, type StoryScriptView, type StoryView } from "@/lib/story";
import { loadScript, loadStory, storyApi } from "@/lib/story-api";

import { palette } from "@/lib/palette";
import { Coin } from "@/components/Coin";
export default function LevelIntroPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const player = useSession((s) => s.player);
  const hosted = useHosted();
  const [data, setData] = useState<{ story: StoryView; script: StoryScriptView } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scene, setScene] = useState<{ lines: DialogueLine[]; caption: string } | null>(null);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);

  useEffect(() => {
    if (!player) return;
    let live = true;
    Promise.all([loadStory(true), loadScript()]).then(
      ([story, script]) => {
        if (!live) return;
        setData({ story, script });
        syncSeen(story);
        const level = story.levels.find((l) => l.id === id);
        if (!level || level.status === "locked") return;
        if (!story.clan) {
          router.replace("/story");
          return;
        }
        const s = scenesFor(level, story, script);
        // Play the scene the first time; afterwards it is one tap away ("Replay scene").
        if (s.lines.length && !hasSeen(`lvl:${level.id}`)) setScene(s);
      },
      (e) => live && setError(e instanceof Error ? e.message : "The gods are not answering."),
    );
    return () => {
      live = false;
    };
  }, [player, id, router]);

  const story = data?.story;
  const level = story?.levels.find((l) => l.id === id);
  const chapter = story?.chapters.find((c) => c.id === level?.chapterId);
  const background = chapter?.backgroundUrl ? mediaUrl(chapter.backgroundUrl) : level?.group?.length ? STORY_ART.council : STORY_ART.region("market-gate");

  async function start() {
    if (!level) return;
    setStarting(true);
    setStartError(null);
    try {
      const env = await storyApi.startLevel(level.id);
      sfx("whoosh");
      router.push(`/match/${env.match.matchId}`);
    } catch (e) {
      sfx("error");
      setStarting(false);
      if (e instanceof ApiError && e.code === "CLAN_REQUIRED") router.replace("/story");
      setStartError(e instanceof Error ? e.message : "The table would not open.");
    }
  }

  if (error || (data && !level)) {
    return (
      <Shell>
        <div className="panel flat mt-10 p-5 text-center">
          <p className="heading text-xl">{error ? "The gods are not answering" : "No such level"}</p>
          {error && <p className="mt-1 text-sm text-muted">{error}</p>}
          <Link href="/story" className="btn3d yellow mt-4">
            Back to the map
          </Link>
        </div>
      </Shell>
    );
  }

  if (!story || !level || !data) {
    return (
      <Shell>
        <div className="flex flex-1 items-center justify-center">
          <div className="h-12 w-12 animate-spin rounded-full border-4 border-white/10 border-t-yellow" aria-label="Loading" />
        </div>
      </Shell>
    );
  }

  const locked = level.status === "locked";
  const finale = !!level.group?.length;
  const god = level.opponent?.kind === "god";
  const hint = hintCopy(level.hints, level.whispers);
  const name = opponentName(level);
  const slapper = finale ? "The champion" : (level.opponent?.name ?? "The god");
  const unlocks = [
    ...(god && level.opponent ? [`${level.opponent.name} bows and joins your roster as a playable diabolical character.`] : []),
    ...(finale && story.clan ? [`Your clan is saved: the ${rewardHandName(story.clan.rewardHandId)} is yours.`] : []),
    ...(!god && !finale ? level.firstClearReward.unlocks.map((u) => u.replace(/^(char|hand)-/, "").replace(/-/g, " ")) : []),
  ];

  return (
    <Shell nav={false} className="lg:!max-w-3xl">
      <header className="mb-2 flex items-center justify-between gap-3 pt-1">
        <Link href="/story" className="icon-btn shrink-0 !bg-gradient-to-b !from-green !to-green-deep" aria-label="Back to the map" data-sfx="close">
          <Icon name="back" size={18} />
        </Link>
        <div className="min-w-0 text-center">
          <div className="eyebrow truncate !tracking-[0.18em]">{chapter ? `${chapterLabel(chapter)} · ${chapter.title}` : "Finale · The Council of the Count"}</div>
          <div className="heading text-lg leading-tight">Level {level.number}</div>
        </div>
        <button className="icon-btn shrink-0" onClick={() => setScene(scenesFor(level, story, data.script, true))} aria-label="Replay scene" title="Replay scene" data-sfx="open">
          <Icon name="refresh" size={18} />
        </button>
      </header>

      {/* Opponent */}
      <section className="relative -mx-4 overflow-hidden sm:mx-0 sm:rounded-[1.6rem]">
        <img src={background} alt="" className="absolute inset-0 h-full w-full object-cover" draggable={false} />
        <div className="absolute inset-0 bg-gradient-to-b from-black/10 via-black/20 to-ink-deep" />
        <div className="relative flex min-h-[250px] items-end gap-2 px-4 pt-4 sm:min-h-[300px]">
          {finale ? (
            <div className="flex flex-1 items-end justify-center -space-x-8 pb-16">
              {(level.group ?? []).map((g, i) => (
                <img key={g.id} src={mediaUrl(g.portraitUrl)} alt={g.name} className="anim-bounce-in w-[30%] max-w-[170px] drop-shadow-[0_10px_16px_rgba(0,0,0,.6)]" style={{ animationDelay: `${i * 90}ms`, maskImage: "linear-gradient(180deg,#000 75%,transparent)" }} draggable={false} />
              ))}
            </div>
          ) : (
            level.opponent && <img src={mediaUrl(level.opponent.portraitUrl)} alt={level.opponent.name} className="anim-bounce-in -mb-2 w-[58%] max-w-[300px] drop-shadow-[0_14px_20px_rgba(0,0,0,.6)]" style={{ maskImage: "linear-gradient(180deg,#000 80%,transparent)" }} draggable={false} />
          )}
        </div>
        <div className="absolute inset-x-0 bottom-0 px-4 pb-3">
          <div className={`flex items-end gap-2 ${finale ? "justify-center text-center" : "justify-end text-right"}`}>
            <div className={`min-w-0 ${finale ? "" : "max-w-[58%]"}`}>
              <span className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-black uppercase tracking-[0.18em] ${god || finale ? "bg-gradient-to-b from-[#ffe27a] to-[#b07f12] text-ink" : "bg-teal text-soft"}`}>{finale ? "The Council" : god ? "God" : "Herald"}</span>
              <h1 className={`title-3d ${god || finale ? "gold" : ""} mt-1 text-[1.75rem] leading-[0.95] sm:text-[2.1rem]`}>{name}</h1>
              {level.opponent?.title && <p className="mt-1 text-xs font-black uppercase tracking-[0.16em] text-cream/85">{level.opponent.title}</p>}
            </div>
          </div>
        </div>
      </section>

      {locked ? (
        <div className="panel flat mt-4 p-4 text-center">
          <Icon name="lock" size={28} className="mx-auto text-yellow" />
          <p className="heading mt-1 text-lg">Locked</p>
          <p className="text-sm text-muted">Win level {level.number - 1} to face {name}.</p>
        </div>
      ) : (
        <div className="stagger mt-4 flex flex-col gap-3">
          {/* Mind hint */}
          <section className="panel flat p-3">
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-b from-[#7b2ff7] to-[#3a0f7a] text-xl shadow-[0_0_14px_rgba(123,47,247,.55)]" aria-hidden>
                🧠
              </span>
              <div className="min-w-0">
                <div className="eyebrow !tracking-[0.16em]">How they think</div>
                <p className="marker text-[1.05rem] leading-snug text-cream">“{level.mindHint}”</p>
              </div>
            </div>
            <div className="mt-3 flex items-start gap-3 rounded-2xl bg-ink-deep/60 p-2.5">
              <StoryFace src={STORY_ART.elderAvatar} name="The Elder" size={36} ring={palette.cream} />
              <p className="text-sm font-semibold leading-snug text-cream/90">
                <b className="text-yellow">Elder&apos;s tip · </b>
                {level.tip}
              </p>
            </div>
          </section>

          {/* Numbers */}
          <section className="grid grid-cols-3 gap-2 text-center">
            <div className="wood-tile px-2 py-2.5">
              <div className="text-[10px] font-black uppercase tracking-[0.16em] text-cream/70">To win</div>
              <div className="heading mt-1 text-base leading-tight text-yellow">{finale ? "Escape" : "First to"}</div>
              {!finale && <div className="title-3d digits gold text-[1.7rem] leading-none">{level.scoreTarget}</div>}
            </div>
            <div className="wood-tile px-2 py-2.5" title={hint.body}>
              <div className="text-[10px] font-black uppercase tracking-[0.16em] text-cream/70">Oracle</div>
              <div className="heading mt-1 text-base leading-tight text-sky">{hint.title}</div>
            </div>
            <div className="wood-tile px-2 py-2.5">
              <div className="text-[10px] font-black uppercase tracking-[0.16em] text-cream/70">Your best</div>
              <Stars value={level.stars} size={22} className="mt-1 justify-center" />
              <div className="text-[10px] font-black text-cream/70">{level.bestScore ?? "not yet"}</div>
            </div>
          </section>
          <p className="-mt-1 px-1 text-[12px] font-semibold text-muted">
            <Icon name="eye" size={13} className="mr-1 inline text-sky" />
            {hint.body}
          </p>

          {/* Powers */}
          {level.powers.length > 0 && (
            <section className="rounded-2xl bg-gradient-to-b from-[#2a0b5c] to-[#170733] p-3 shadow-[0_0_0_1.5px_#c79bff55,0_10px_24px_rgba(0,0,0,.45)]">
              <div className="flex items-center justify-between gap-2">
                <h2 className="heading text-base">Diabolical powers</h2>
                <span className="text-[10px] font-black uppercase tracking-wider text-[#c79bff]">Every use is announced</span>
              </div>
              <ul className="mt-2 space-y-1.5">
                {level.powers.map((p) => (
                  <li key={p.kind} className="flex items-start gap-2 rounded-xl bg-black/25 p-2">
                    <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-b ${powerLook(p.kind).tone} text-base`} aria-hidden>
                      {powerLook(p.kind).icon}
                    </span>
                    <div className="min-w-0">
                      <div className="text-sm font-black">
                        {POWER_INFO[p.kind]?.name ?? p.kind} <span className="text-[#c79bff]">×{p.uses}</span>
                      </div>
                      <div className="text-[12px] font-semibold text-cream/75">{POWER_INFO[p.kind]?.description}</div>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* Stakes */}
          <section className="flex items-start gap-3 rounded-2xl bg-coral/15 p-3 shadow-[0_0_0_1.5px_rgba(240,93,78,.5)]">
            <span className="text-2xl" aria-hidden>
              👋🏾
            </span>
            <div>
              <div className="heading text-base text-[#ff8f80]">Slap Duel: {hosted ? "Practice" : "Stakes"}</div>
              <p className="text-[12px] font-semibold leading-snug text-cream/85">
                {hosted
                  ? finale
                    ? "The last one left at the table is slapped by the champion. No coins change hands."
                    : `Lose and ${slapper} slaps you. Win and you slap back. No coins change hands.`
                  : finale
                    ? "The last one left at the table is slapped by the champion, for coins."
                    : `Lose and ${slapper} slaps you and takes coins (normal caps; your protected floor is safe). Win and you slap back, taking coins from the gods' purse.`}
              </p>
            </div>
          </section>

          {/* First clear */}
          <section className="panel flat p-3">
            <div className="flex items-center justify-between">
              <h2 className="eyebrow !tracking-[0.16em]">{level.status === "cleared" ? "First clear (claimed)" : "First clear reward"}</h2>
              {level.status === "cleared" && <Icon name="check" size={16} className="text-green-glow" />}
            </div>
            <div className={`mt-2 flex flex-wrap items-center gap-2 ${level.status === "cleared" ? "opacity-60" : ""}`}>
              <span className="chip !text-sm">
                <Coin size="sm" /> +{level.firstClearReward.gameCoins}
              </span>
              {level.firstClearReward.roundPoints > 0 && (
                <span className="chip !text-sm">
                  <i className="star" style={{ ["--s" as string]: "1rem" }} /> +{level.firstClearReward.roundPoints} RP
                </span>
              )}
            </div>
            {unlocks.map((u) => (
              <p key={u} className="mt-2 flex items-start gap-2 text-[12px] font-bold text-yellow">
                <Icon name="gift" size={15} className="mt-0.5 shrink-0" /> {u}
              </p>
            ))}
            <p className="mt-2 text-[11px] font-semibold text-muted">
              {finale
                ? "★ escape the table · ★★ escape second or better · ★★★ escape first."
                : level.scoreTarget <= 3
                  ? `★ win · ★★ hold them to ${Math.floor(level.scoreTarget / 2)} round${Math.floor(level.scoreTarget / 2) === 1 ? "" : "s"} · ★★★ a clean sheet (${level.scoreTarget}–0).`
                  : "★ win · ★★ hold them to half the score · ★★★ hold them to one round."}
            </p>
          </section>

          {startError && (
            <p className="rounded-xl bg-coral/15 px-3 py-2 text-sm font-bold text-coral" role="alert">
              {startError}
            </p>
          )}
          <button className="btn3d xl sticky bottom-3 z-20 w-full" onClick={start} disabled={starting} data-sfx="lock">
            <svg viewBox="0 0 24 24" width="26" height="26" fill="currentColor" aria-hidden>
              <path d="M7 4.5v15l12-7.5z" />
            </svg>
            {starting ? "Setting the table…" : level.status === "cleared" ? "Play again" : "Start the duel"}
          </button>
        </div>
      )}

      {scene && (
        <DialoguePlayer
          lines={scene.lines}
          story={story}
          background={background}
          caption={scene.caption}
          skipLabel="Skip"
          onDone={() => {
            markSeen(`lvl:${level.id}`, `ch:${level.chapterId}`);
            setScene(null);
          }}
        />
      )}
    </Shell>
  );
}

/** The chapter intro (first level of a chapter, first time) followed by the level's own intro. */
function scenesFor(level: LevelView, story: StoryView, script: StoryScriptView, replay = false): { lines: DialogueLine[]; caption: string } {
  const chapter = story.chapters.find((c) => c.id === level.chapterId);
  const chapterIntro = level.index === 1 && (replay || !hasSeen(`ch:${level.chapterId}`)) ? (script.chapters[level.chapterId]?.intro ?? []) : [];
  return {
    lines: [...chapterIntro, ...(script.levels[level.id]?.intro ?? [])],
    caption: chapter ? `${chapterLabel(chapter)} · ${chapter.title}` : "The Council of the Count",
  };
}
