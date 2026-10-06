"use client";

/* eslint-disable @next/next/no-img-element */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Confetti } from "@/components/Confetti";
import { Icon } from "@/components/Icon";
import { mediaUrl } from "@/lib/assets";
import { sfx } from "@/lib/sound";
import { STORY_ART, hasSeen, markSeen, opponentName, rewardHandName, type DialogueLine, type StoryScriptView, type StoryView } from "@/lib/story";
import { loadStory, storyApi } from "@/lib/story-api";
import type { MatchView } from "@/lib/types";
import { Credits } from "./Credits";
import { shortName } from "./MatchStory";
import { DialoguePlayer } from "./DialoguePlayer";
import { Stars, StoryFace } from "./Stars";

type Step = "stars" | "dialogue" | "outro" | "epilogue" | "credits" | "done";

interface Props {
  /** Called once the scenes are over (the page then lets level-up celebrations through). */
  onSettled?: () => void;
  match: MatchView;
  me: string;
  story: StoryView | null;
  script: StoryScriptView | null;
}

/**
 * Story results: stars (animated), first-clear rewards and unlocks, the opponent's last words (and a god's bow), then
 * Next level / Retry / Map. A completed chapter plays its outro; the finale plays the epilogue and the credits.
 */
export function StoryResult({ match, me, story, script, onSettled }: Props) {
  const router = useRouter();
  const result = match.result!;
  const sr = result.story!;
  const won = sr.won;
  const level = story?.levels.find((l) => l.id === sr.levelId);
  const lines = script?.levels[sr.levelId];
  const [step, setStep] = useState<Step>("stars");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [burst] = useState(() => (won ? Date.now() : null));
  const self = match.players.find((p) => p.playerId === me);
  const others = match.players.filter((p) => p.playerId !== me);
  const rewards = result.rewards[me];
  // First-clear lines are shown in their own section above.
  const duelLines = (rewards?.lines ?? []).filter((l) => !(sr.firstClear && /first clear/i.test(l.label)));
  const duelRp = duelLines.filter((l) => l.currency === "RoundPoints").reduce((a, l) => a + l.amount, 0);
  const duelCoins = duelLines.filter((l) => l.currency === "GameCoins").reduce((a, l) => a + l.amount, 0);
  const finale = !!level?.group?.length;
  const god = level?.opponent?.kind === "god";
  const name = level ? opponentName(level) : (others[0]?.displayName ?? "Your opponent");
  const chapterOutro = sr.chapterCompleted ? (script?.chapters[sr.chapterCompleted]?.outro ?? []) : [];
  const chapterBg = story?.chapters.find((c) => c.id === (sr.chapterCompleted ?? level?.chapterId))?.backgroundUrl;
  const background = finale ? STORY_ART.council : chapterBg ? mediaUrl(chapterBg) : null;
  const speech: DialogueLine[] = won ? [...(lines?.playerWins ?? []), ...(lines?.bow ?? [])] : (lines?.playerLoses ?? []);
  // Story scenes play only the first time (per account); afterwards "Hear … again" replays them on demand.
  const resultScene = `res:${sr.levelId}:${won ? "win" : "loss"}`;
  const outroScene = `out:${sr.chapterCompleted ?? ""}`;
  const [firstSpeech] = useState(() => !hasSeen(resultScene));

  useEffect(() => {
    const t = setTimeout(() => sfx(won ? "win" : "lose"), 250);
    return () => clearTimeout(t);
  }, [won]);

  // Stars first, then the opponent speaks.
  useEffect(() => {
    if (step !== "stars" || !script) return;
    const t = setTimeout(() => (speech.length && firstSpeech ? setStep("dialogue") : afterDialogue()), 1500 + sr.stars * 450);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, script, speech.length, sr.stars, firstSpeech]);

  useEffect(() => {
    if (step === "done") onSettled?.();
  }, [step, onSettled]);

  // Progress changed: the hub and the next intro must not read a cached view.
  useEffect(() => {
    loadStory(true).catch(() => undefined);
  }, []);

  function afterDialogue() {
    if (speech.length) markSeen(resultScene);
    if (won && chapterOutro.length && !hasSeen(outroScene)) setStep("outro");
    else afterOutro();
  }

  function afterOutro() {
    if (won && chapterOutro.length) markSeen(outroScene);
    if (won && sr.storyCompleted && sr.clanSaved && script?.epilogue.length && !hasSeen("epilogue")) setStep("epilogue");
    else setStep("done");
  }

  async function retry() {
    setBusy(true);
    setError(null);
    try {
      const env = await storyApi.startLevel(sr.levelId);
      router.push(`/match/${env.match.matchId}`);
    } catch (e) {
      sfx("error");
      setBusy(false);
      setError(e instanceof Error ? e.message : "The table would not open.");
    }
  }

  const myScore = self?.score ?? 0;
  const theirScore = Math.max(0, ...others.map((o) => o.score));
  const newBest = sr.stars > sr.previousStars;

  return (
    <div>
      <Confetti fireKey={burst} />
      {/* Headline */}
      <section className="relative flex items-end gap-2">
        {level?.opponent ? (
          <img
            src={mediaUrl(level.opponent.portraitUrl)}
            alt={level.opponent.name}
            className={`pointer-events-none -ml-2 w-[40%] max-w-[200px] shrink-0 drop-shadow-[0_10px_16px_rgba(0,0,0,.6)] ${won ? "anim-bow" : "anim-float"}`}
            style={{ maskImage: "linear-gradient(180deg,#000 75%,transparent)" }}
            draggable={false}
          />
        ) : (
          level?.group && (
            <div className="flex w-[40%] shrink-0 -space-x-5">
              {level.group.slice(0, 4).map((g, i) => (
                <img key={g.id} src={mediaUrl(g.avatarUrl)} alt={g.name} className={`w-1/2 rounded-full shadow-[0_0_0_2px_#d9a441] ${won ? "anim-bow" : ""}`} style={{ animationDelay: `${i * 0.3}s` }} draggable={false} />
              ))}
            </div>
          )
        )}
        <div className="relative flex-1 pb-3 text-center">
          {won && <div className="rays absolute right-0 top-0 h-44 w-44" aria-hidden />}
          <div className="eyebrow relative">Level {level?.number ?? ""}</div>
          <h1 className={`title-3d ${won ? "gold" : "coral"} anim-stamp relative text-[2.3rem] leading-[0.95]`}>{won ? (finale ? "Clan saved!" : "Level cleared!") : "Counted out"}</h1>
          <p className="relative mt-1.5 text-[11px] font-black uppercase tracking-[0.18em] text-cream/80">{won ? (god ? `${name} bows to you` : `You beat ${name}`) : `${name} wins this count`}</p>
          {!finale && (
            <p className="title-3d digits relative mt-1 text-3xl">
              <span className="text-green-glow">{myScore}</span>
              <span className="text-cream/60"> – </span>
              <span>{theirScore}</span>
            </p>
          )}
        </div>
      </section>

      {/* Stars */}
      <section className="panel mt-1 p-4 text-center">
        <Stars value={sr.stars} animateFrom={0} size={64} className="justify-center gap-1" delay={500} />
        <p className="mt-2 text-sm font-black text-cream">
          {won ? starLine(sr.stars, finale, match.scoreTarget) : "No stars this time. The rule is on your side: count what they can't play."}
        </p>
        {won && (
          <p className="mt-1 text-[11px] font-black uppercase tracking-[0.16em] text-muted">
            {newBest ? (sr.previousStars > 0 ? `New best (was ${sr.previousStars}★)` : "First stars on this level") : `Best stays ${sr.previousStars}★`}
          </p>
        )}
      </section>

      {/* First clear, unlocks */}
      {won && sr.firstClear && (
        <section className="panel stagger mt-3 space-y-2 p-3" aria-label="First clear rewards">
          <h2 className="eyebrow !tracking-[0.16em]">First clear</h2>
          {sr.rewards.gameCoins > 0 && (
            <div className="flex items-center gap-3 rounded-xl bg-ink-deep/50 px-3 py-2">
              <i className="coin" style={{ ["--s" as string]: "1.6rem" }} />
              <span className="flex-1 text-sm font-extrabold">Gods&apos; purse · Game Coins</span>
              <b className="heading text-xl text-yellow">+{sr.rewards.gameCoins}</b>
            </div>
          )}
          {sr.rewards.roundPoints > 0 && (
            <div className="flex items-center gap-3 rounded-xl bg-ink-deep/50 px-3 py-2">
              <i className="star" style={{ ["--s" as string]: "1.6rem" }} />
              <span className="flex-1 text-sm font-extrabold">Round Points</span>
              <b className="heading text-xl text-yellow">+{sr.rewards.roundPoints}</b>
            </div>
          )}
          {god && level?.opponent && (
            <div className="flex items-center gap-3 rounded-xl bg-gradient-to-r from-[#5a3d10] to-ink-deep/60 px-3 py-2 shadow-[0_0_0_1.5px_#d9a441]">
              <StoryFace src={level.opponent.avatarUrl} name={level.opponent.name} size={44} god />
              <span className="min-w-0 flex-1">
                <b className="block text-sm font-black text-yellow">{level.opponent.name} joins your roster</b>
                <span className="text-[11px] font-bold text-cream/75">Playable diabolical character, in your inventory now.</span>
              </span>
              <Icon name="gift" size={22} className="text-yellow" />
            </div>
          )}
          {sr.clanSaved && story?.clan && (
            <div className="flex items-center gap-3 rounded-xl px-3 py-2" style={{ background: `linear-gradient(90deg, ${story.clan.color}66, rgba(10,14,34,.6))`, boxShadow: `0 0 0 1.5px ${story.clan.color}` }}>
              <img src={STORY_ART.rewardHand(story.clan.rewardHandId)} alt="" className="anim-float h-14 w-14 object-contain" draggable={false} />
              <span className="min-w-0 flex-1">
                <b className="block text-sm font-black text-yellow">{rewardHandName(story.clan.rewardHandId)}</b>
                <span className="text-[11px] font-bold text-cream/80">The {story.clan.name} is saved. Its hand is yours.</span>
              </span>
            </div>
          )}
          {sr.rewards.unlocks
            .filter((u) => !god && !sr.clanSaved && u)
            .map((u) => (
              <p key={u} className="flex items-center gap-2 text-[12px] font-bold text-yellow">
                <Icon name="gift" size={15} /> Unlocked: {u}
              </p>
            ))}
        </section>
      )}

      {/* The match's own rewards (replays, slaps) */}
      {duelLines.length > 0 && (
        <details className="panel flat group mt-3 p-3" aria-label="Match rewards">
          <summary className="flex cursor-pointer list-none items-center gap-2">
            <span className="eyebrow flex-1 !tracking-[0.16em]">This duel</span>
            {duelRp !== 0 && (
              <span className="chip !py-0.5 !text-sm">
                <i className="star" style={{ ["--s" as string]: "1rem" }} /> {duelRp > 0 ? "+" : "−"}
                {Math.abs(duelRp)}
              </span>
            )}
            {duelCoins !== 0 && (
              <span className={`chip !py-0.5 !text-sm ${duelCoins < 0 ? "!text-coral" : ""}`}>
                <i className="coin" style={{ ["--s" as string]: "1rem" }} /> {duelCoins > 0 ? "+" : "−"}
                {Math.abs(duelCoins)}
              </span>
            )}
            <span className="text-cream/70 transition-transform group-open:rotate-180" aria-hidden>
              ▾
            </span>
          </summary>
          <div className="mt-2 space-y-1.5">
            {duelLines.map((l, i) => (
              <div key={i} className={`flex items-center gap-2.5 rounded-xl px-2.5 py-1.5 ${l.amount < 0 ? "bg-coral/15" : "bg-ink-deep/50"}`}>
                {l.currency === "RoundPoints" ? <i className="star" style={{ ["--s" as string]: "1.2rem" }} /> : <i className="coin" style={{ ["--s" as string]: "1.2rem" }} />}
                <span className="flex-1 text-[13px] font-extrabold">{l.label}</span>
                <b className={`heading text-lg ${l.amount < 0 ? "text-coral" : "text-yellow"}`}>{l.amount < 0 ? `−${Math.abs(l.amount)}` : `+${l.amount}`}</b>
              </div>
            ))}
          </div>
        </details>
      )}

      {error && (
        <p className="mt-3 rounded-xl bg-coral/15 px-3 py-2 text-sm font-bold text-coral" role="alert">
          {error}
        </p>
      )}

      {/* Next */}
      <div className="mt-4 grid grid-cols-2 gap-3">
        {won && sr.nextLevelId ? (
          <Link href={`/story/level/${sr.nextLevelId}`} className="btn3d xl col-span-2 w-full" data-sfx="open">
            Next level ›
          </Link>
        ) : !won ? (
          <button className="btn3d xl col-span-2 w-full" onClick={retry} disabled={busy} data-sfx="lock">
            <Icon name="refresh" size={24} /> {busy ? "Setting the table…" : "Retry"}
          </button>
        ) : null}
        {won && (
          <button className="btn3d yellow !h-auto flex-col !items-start !py-3" onClick={retry} disabled={busy}>
            <span className="flex items-center gap-2">
              <Icon name="refresh" size={20} /> Replay
            </span>
            <span className="sub">{sr.stars < 3 ? "Chase three stars" : "Count again"}</span>
          </button>
        )}
        <Link href="/story" className="btn3d blue !h-auto flex-col !items-start !py-3">
          <span className="flex items-center gap-2">
            <Icon name="grid" size={20} /> Map
          </span>
          <span className="sub">Back to the journey</span>
        </Link>
        {!won && (
          <button className="btn3d dark !h-auto flex-col !items-start !py-3" onClick={() => setStep("dialogue")} disabled={!speech.length}>
            <span className="flex items-center gap-2">
              <Icon name="sound" size={20} /> Their words
            </span>
            <span className="sub">Hear {shortName(name)} again</span>
          </button>
        )}
        {won && sr.storyCompleted && (
          <button className="btn3d coral col-span-2 w-full" onClick={() => setStep("epilogue")} disabled={!script?.epilogue.length}>
            <Icon name="sparkle" size={20} /> Epilogue &amp; credits
          </button>
        )}
      </div>
      <p className="mt-6 text-center text-[10px] font-black uppercase tracking-[0.35em] text-cream/50">Count what they cannot play</p>

      {step === "dialogue" && <DialoguePlayer lines={speech} story={story} background={background} caption={won ? "Victory" : "Defeat"} onDone={afterDialogue} />}
      {step === "outro" && (
        <DialoguePlayer
          lines={chapterOutro}
          story={story}
          background={background}
          caption="Chapter complete"
          onDone={afterOutro}
        />
      )}
      {step === "epilogue" && script && <DialoguePlayer lines={script.epilogue} story={story} background={STORY_ART.council} caption="Epilogue" onDone={() => {
            markSeen("epilogue");
            setStep("credits");
          }} />}
      {step === "credits" && story && <Credits story={story} onClose={() => setStep("done")} />}
    </div>
  );
}

/** What the stars meant, and what the next one needs (docs/story-api.md: at scores to win 2–3, ★★★ needs a clean sheet). */
function starLine(stars: number, finale: boolean, scoreTarget: number): string {
  if (finale) return stars === 3 ? "First out of the Council. Three stars." : stars === 2 ? "Second out. Escape first for three stars." : "You escaped. Escape earlier for more stars.";
  const clean = scoreTarget <= 3;
  if (stars === 3) return clean ? "A clean sheet. Three stars." : "Flawless count. Three stars.";
  if (stars === 2) return clean ? "Strong count. Win without dropping a round for three stars." : "Strong count. Hold them to one round for three stars.";
  return "You won. Hold them to half the score for two stars.";
}
