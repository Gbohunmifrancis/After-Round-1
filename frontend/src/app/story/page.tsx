"use client";

/* eslint-disable @next/next/no-img-element */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Icon } from "@/components/Icon";
import { Shell } from "@/components/Shell";
import { ClanBoard } from "@/components/story/ClanBoard";
import { ClanChoice } from "@/components/story/ClanChoice";
import { DialoguePlayer } from "@/components/story/DialoguePlayer";
import { JourneyMap } from "@/components/story/JourneyMap";
import { StoryFace } from "@/components/story/Stars";
import { mediaUrl } from "@/lib/assets";
import { sfx } from "@/lib/sound";
import { useSession } from "@/lib/session";
import { MAX_STARS, STORY_ART, chapterLabel, opponentName, rewardHandName, type DialogueLine, type StoryScriptView, type StoryView } from "@/lib/story";
import { loadScript, loadStory, primeStory, storyApi } from "@/lib/story-api";

interface Scene {
  lines: DialogueLine[];
  background?: string | null;
  caption?: string;
  then?: () => void;
}

export default function StoryHubPage() {
  const router = useRouter();
  const player = useSession((s) => s.player);
  const [story, setStory] = useState<StoryView | null>(null);
  const [script, setScript] = useState<StoryScriptView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scene, setScene] = useState<Scene | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [clanBusy, setClanBusy] = useState(false);
  const [clanError, setClanError] = useState<string | null>(null);
  const [tab, setTab] = useState<"journey" | "board">("journey");
  const [toast, setToast] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (!player) return;
    let live = true;
    Promise.all([loadStory(true), loadScript(true)]).then(
      ([s, sc]) => {
        if (!live) return;
        setStory(s);
        setScript(sc);
        setError(null);
        if (!s.prologueSeen) {
          setScene({
            lines: sc.prologue,
            background: STORY_ART.region("hall-of-numbers"),
            caption: "Prologue",
            then: () => {
              storyApi.prologueSeen().catch(() => undefined);
              setStory((cur) => (cur ? { ...cur, prologueSeen: true } : cur));
              if (!s.clan) setChoosing(true);
            },
          });
        } else if (!s.clan) {
          setChoosing(true);
        }
      },
      (e) => live && setError(e instanceof Error ? e.message : "The gods are not answering."),
    );
    return () => {
      live = false;
    };
  }, [player, nonce]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2400);
    return () => clearTimeout(t);
  }, [toast]);

  const chooseClan = useCallback(async (clanId: string) => {
    setClanBusy(true);
    setClanError(null);
    try {
      const view = await storyApi.chooseClan(clanId);
      primeStory(view);
      setStory(view);
      setChoosing(false);
      sfx("levelUp");
      const sc = await loadScript(true).catch(() => null);
      if (sc) setScript(sc);
      if (sc?.clanChosen.length) setScene({ lines: sc.clanChosen, background: STORY_ART.region("market-gate"), caption: view.clan?.name });
    } catch (e) {
      sfx("error");
      setClanError(e instanceof Error ? e.message : "Could not choose that clan.");
    } finally {
      setClanBusy(false);
    }
  }, []);

  const current = story ? (story.levels.find((l) => l.id === story.nextLevelId) ?? story.levels.find((l) => l.status === "open")) : undefined;
  const chapter = current ? story?.chapters.find((c) => c.id === current.chapterId) : undefined;
  const maxStars = (story?.levels.length ?? 16) * MAX_STARS;

  return (
    <Shell className="lg:!max-w-5xl" nav={!choosing && !!story?.clan}>
      <h1 className="sr-only">Story</h1>
      <header className="mb-3 flex items-center justify-between gap-3 pt-1">
        <Link href="/" className="icon-btn shrink-0 !bg-gradient-to-b !from-green !to-green-deep" aria-label="Back home" data-sfx="close">
          <Icon name="back" size={18} />
        </Link>
        <img src={STORY_ART.logo} alt="Count of the Gods" className="h-16 w-auto drop-shadow-[0_6px_10px_rgba(0,0,0,.5)] sm:h-20" draggable={false} />
        <span className="pill !pr-3" aria-label={`${story?.totalStars ?? 0} of ${maxStars} stars`}>
          <img src={STORY_ART.star} alt="" className="h-6 w-6" draggable={false} />
          <span>
            {story?.totalStars ?? "–"}
            <span className="text-sm text-muted">/{maxStars}</span>
          </span>
        </span>
      </header>

      {error ? (
        <div className="panel flat mt-6 p-5 text-center">
          <p className="heading text-xl">The gods are not answering</p>
          <p className="mt-1 text-sm text-muted">{error}</p>
          <button className="btn3d yellow mt-4" onClick={() => setNonce((n) => n + 1)}>
            <Icon name="refresh" size={18} /> Try again
          </button>
        </div>
      ) : !story || !script ? (
        <div className="flex flex-1 items-center justify-center py-20">
          <div className="h-12 w-12 animate-spin rounded-full border-4 border-white/10 border-t-yellow" aria-label="Loading" />
        </div>
      ) : choosing || (!story.clan && !scene) ? (
        <ClanChoice clans={story.clans} current={story.clan} canChange={story.canChangeClan} busy={clanBusy} error={clanError} onConfirm={chooseClan} onCancel={story.clan ? () => setChoosing(false) : undefined} />
      ) : (
        <div className="flex flex-col gap-4 lg:grid lg:grid-cols-[460px_1fr] lg:items-start lg:gap-8">
          {/* Summary, tabs, Clan Board */}
          <aside className="flex flex-col gap-3 lg:sticky lg:top-4 lg:order-2">
            {story.clan && (
              <section className="panel flex items-center gap-3 overflow-hidden p-3" style={{ boxShadow: `inset 0 1px 0 rgba(255,255,255,.18), 0 0 0 2px #3a2a12, 0 0 0 4px ${story.clan.color}, 0 14px 30px rgba(0,0,0,.55)` }}>
                <img src={mediaUrl(story.clan.bannerUrl)} alt="" className="-my-2 h-24 w-auto shrink-0 drop-shadow-[0_6px_8px_rgba(0,0,0,.5)] lg:h-36" draggable={false} />
                <div className="min-w-0 flex-1">
                  <div className="eyebrow !tracking-[0.18em]">{story.clanSaved ? "Clan saved" : "Champion of"}</div>
                  <div className="heading truncate text-xl leading-tight">{story.clan.name}</div>
                  <p className="marker truncate text-sm text-cream/80">“{story.clan.motto}”</p>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    {story.clanSaved ? (
                      <span className="chip !border-0 !bg-green-glow !py-0.5 !text-ink">
                        <Icon name="check" size={12} /> {rewardHandName(story.clan.rewardHandId)} won
                      </span>
                    ) : (
                      <span className="chip !py-0.5 text-[11px]">Save it: {rewardHandName(story.clan.rewardHandId)}</span>
                    )}
                    {story.canChangeClan && (
                      <button className="text-[11px] font-black text-green-glow underline" onClick={() => setChoosing(true)}>
                        Change clan
                      </button>
                    )}
                  </div>
                </div>
              </section>
            )}

            {current && (
              <section className="panel flat flex items-center gap-3 p-3">
                {current.opponent ? (
                  <StoryFace src={current.opponent.avatarUrl} name={current.opponent.name} size={56} god={current.opponent.kind === "god"} />
                ) : (
                  <span className="flex -space-x-3">
                    {(current.group ?? []).slice(0, 3).map((g) => (
                      <StoryFace key={g.id} src={g.avatarUrl} name={g.name} size={40} god />
                    ))}
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <div className="eyebrow !tracking-[0.16em]">
                    {chapter ? `${chapterLabel(chapter)} · ${chapter.title}` : "Finale"} · Level {current.number}
                  </div>
                  <div className="heading truncate text-lg leading-tight">{opponentName(current)}</div>
                  <div className="truncate text-[11px] font-bold text-muted">{current.mindHint}</div>
                </div>
                <Link href={`/story/level/${current.id}`} className="btn3d sm shrink-0" data-sfx="open">
                  {current.status === "cleared" ? "Replay" : "Play"} ›
                </Link>
              </section>
            )}
            {story.completed && (
              <button
                className="btn3d yellow w-full"
                onClick={() => setScene({ lines: script.epilogue, background: STORY_ART.council, caption: "Epilogue" })}
                data-sfx="open"
              >
                <Icon name="sparkle" size={20} /> Replay the epilogue
              </button>
            )}

            <div className="flex gap-1 rounded-2xl bg-ink-deep/70 p-1 shadow-[inset_0_2px_6px_rgba(0,0,0,.5)] lg:hidden" role="tablist" aria-label="Story">
              {(
                [
                  ["journey", "Journey"],
                  ["board", "Clan Board"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  role="tab"
                  aria-selected={tab === id}
                  onClick={() => setTab(id)}
                  className={`min-h-10 flex-1 rounded-xl text-sm font-black transition ${tab === id ? "bg-gradient-to-b from-yellow to-yellow-deep text-ink shadow-[0_3px_0_#7a5208]" : "text-muted"}`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className={`panel flat p-3 ${tab === "board" ? "" : "hidden lg:block"}`}>
              <ClanBoard />
            </div>
          </aside>

          {/* Journey map */}
          <section className={`-mx-2 lg:order-1 lg:mx-0 ${tab === "journey" ? "" : "hidden lg:block"}`} aria-label="Journey">
            {story.clan && (
            <JourneyMap
              story={story}
              onPick={(l) => router.push(`/story/level/${l.id}`)}
              onLocked={(l) => {
                sfx("error");
                setToast(l.number > 1 ? `Win level ${l.number - 1} to unlock this one.` : "Choose a clan first.");
              }}
            />
            )}
          </section>
        </div>
      )}

      {scene && (
        <DialoguePlayer
          lines={scene.lines}
          story={story}
          background={scene.background}
          caption={scene.caption}
          onDone={() => {
            const then = scene.then;
            setScene(null);
            then?.();
          }}
        />
      )}
      {toast && <div className="anim-pop fixed inset-x-0 bottom-28 z-50 mx-auto w-fit max-w-[90%] rounded-xl bg-yellow px-4 py-2 text-sm font-black text-ink shadow-lg">{toast}</div>}
    </Shell>
  );
}
