import { LinearGradient } from "expo-linear-gradient";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { powerLook } from "@/components/match/Table";
import { DialoguePlayer, Stars, StoryFace } from "@/components/story/StoryKit";
import { sfx } from "@/lib/sound";
import { ApiError } from "@/shared/http";
import { img, mediaUrl } from "@/shared/assets";
import { useSession } from "@/shared/session";
import { POWER_INFO, STORY_ART, chapterLabel, hasSeen, hintCopy, markSeen, opponentName, rewardHandName, syncSeen, type DialogueLine, type LevelView, type StoryScriptView, type StoryView } from "@/shared/story";
import { loadScript, loadStory, storyApi } from "@/shared/story-api";
import { Body, Btn, Chip, Coin, ErrorLine, Eyebrow, IconBtn, Img, Marker, Panel, Star, Title, WoodTile } from "@/ui/kit";
import { Icon } from "@/ui/Icon";
import { Page } from "@/ui/Page";
import { C, F } from "@/ui/theme";

/** A story level's intro (the web's app/story/level/[id]/page.tsx): who you face, how they think, the stakes, and Start. */
export default function LevelIntro() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const player = useSession((x) => x.player);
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
        if (!story.clan) return router.replace("/story");
        const sc = scenesFor(level, story, script);
        if (sc.lines.length && !hasSeen(`lvl:${level.id}`)) setScene(sc);
      },
      (e: Error) => live && setError(e.message),
    );
    return () => {
      live = false;
    };
  }, [player, id]);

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
      setStarting(false);
      if (e instanceof ApiError && e.code === "CLAN_REQUIRED") return router.replace("/story");
      setStartError(e instanceof Error ? e.message : "The table would not open.");
    }
  }

  if (error || (data && !level)) {
    return (
      <Page center>
        <Panel style={{ alignItems: "center", gap: 8 }}>
          <Text style={s.h}>{error ? "The gods are not answering" : "No such level"}</Text>
          {error && <Body muted>{error}</Body>}
          <Btn label="Back to the map" tone="yellow" onPress={() => router.replace("/story")} />
        </Panel>
      </Page>
    );
  }
  if (!story || !level || !data) {
    return (
      <Page center>
        <Body muted style={{ textAlign: "center" }}>
          Opening the level…
        </Body>
      </Page>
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
    <Page>
      <View style={s.header}>
        <IconBtn name="back" label="Back to the map" onPress={() => (router.canGoBack() ? router.back() : router.replace("/story"))} />
        <View style={{ alignItems: "center", flex: 1 }}>
          <Eyebrow>{chapter ? `${chapterLabel(chapter)} · ${chapter.title}` : "Finale · The Council"}</Eyebrow>
          <Text style={s.h}>Level {level.number}</Text>
        </View>
        <IconBtn name="refresh" label="Replay scene" onPress={() => setScene(scenesFor(level, story, data.script, true))} />
      </View>

      <View style={s.hero}>
        <Img source={img(background)} style={StyleSheet.absoluteFill} contentFit="cover" />
        <LinearGradient colors={["rgba(0,0,0,0.1)", "rgba(0,0,0,0.2)", C.inkDeep]} style={StyleSheet.absoluteFill} />
        {finale ? (
          <View style={s.council}>
            {(level.group ?? []).map((g) => (
              <Img key={g.id} source={img(mediaUrl(g.portraitUrl))} style={{ width: "30%", height: 170, marginHorizontal: -10 }} contentFit="contain" accessibilityLabel={g.name} />
            ))}
          </View>
        ) : (
          level.opponent && <Img source={img(mediaUrl(level.opponent.portraitUrl))} style={s.opponent} contentFit="contain" accessibilityLabel={level.opponent.name} />
        )}
        <View style={[s.nameBox, finale ? { alignItems: "center", left: 16 } : { alignItems: "flex-end" }]}>
          <Text style={[s.kind, { backgroundColor: god || finale ? C.yellow : "#3d8b8a", color: god || finale ? C.ink : C.soft }]}>{finale ? "THE COUNCIL" : god ? "GOD" : "HERALD"}</Text>
          <Title size={28} tone={god || finale ? "gold" : "cream"} style={{ textAlign: finale ? "center" : "right" }}>
            {name}
          </Title>
          {level.opponent?.title && <Text style={s.craft}>{level.opponent.title.toUpperCase()}</Text>}
        </View>
      </View>

      {locked ? (
        <Panel style={{ alignItems: "center", gap: 6 }}>
          <Icon name="lock" size={28} color={C.yellow} />
          <Text style={s.h}>Locked</Text>
          <Body muted>
            Win level {level.number - 1} to face {name}.
          </Body>
        </Panel>
      ) : (
        <>
          <Panel flat style={{ gap: 10 }}>
            <View style={{ flexDirection: "row", gap: 10 }}>
              <LinearGradient colors={["#7b2ff7", "#3a0f7a"]} style={s.brain}>
                <Text style={{ fontSize: 20 }}>🧠</Text>
              </LinearGradient>
              <View style={{ flex: 1 }}>
                <Eyebrow>How they think</Eyebrow>
                <Marker style={{ fontSize: 16, color: C.cream }}>“{level.mindHint}”</Marker>
              </View>
            </View>
            <View style={s.tip}>
              <StoryFace src={STORY_ART.elderAvatar} name="The Elder" size={36} ring={C.cream} />
              <Body style={{ flex: 1, fontSize: 13 }}>
                <Text style={{ color: C.yellow, fontFamily: F.bodyBlack }}>Elder&apos;s tip · </Text>
                {level.tip}
              </Body>
            </View>
          </Panel>

          <View style={{ flexDirection: "row", gap: 8 }}>
            <WoodTile style={s.box}>
              <Text style={s.boxLabel}>TO WIN</Text>
              <Text style={[s.boxValue, { color: C.yellow }]}>{finale ? "Escape" : "First to"}</Text>
              {!finale && (
                <Title size={24} tone="gold">
                  {level.scoreTarget}
                </Title>
              )}
            </WoodTile>
            <WoodTile style={s.box}>
              <Text style={s.boxLabel}>ORACLE</Text>
              <Text style={[s.boxValue, { color: "#38bdf8" }]}>{hint.title}</Text>
            </WoodTile>
            <WoodTile style={s.box}>
              <Text style={s.boxLabel}>YOUR BEST</Text>
              <Stars value={level.stars} size={20} />
              <Text style={s.boxLabel}>{level.bestScore ?? "not yet"}</Text>
            </WoodTile>
          </View>
          <Body muted style={{ fontSize: 12 }}>
            👁 {hint.body}
          </Body>

          {level.powers.length > 0 && (
            <LinearGradient colors={["#2a0b5c", "#170733"]} style={s.powers}>
              <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                <Text style={[s.h, { fontSize: 16 }]}>Diabolical powers</Text>
                <Text style={[s.boxLabel, { color: C.bot }]}>EVERY USE IS ANNOUNCED</Text>
              </View>
              {level.powers.map((p) => (
                <View key={p.kind} style={s.powerRow}>
                  <LinearGradient colors={powerLook(p.kind).tone} style={s.powerIcon}>
                    <Text>{powerLook(p.kind).icon}</Text>
                  </LinearGradient>
                  <View style={{ flex: 1 }}>
                    <Text style={s.powerName}>
                      {POWER_INFO[p.kind]?.name ?? p.kind} <Text style={{ color: C.bot }}>×{p.uses}</Text>
                    </Text>
                    <Text style={s.small}>{POWER_INFO[p.kind]?.description}</Text>
                  </View>
                </View>
              ))}
            </LinearGradient>
          )}

          <View style={s.stakes}>
            <Text style={{ fontSize: 24 }}>👋🏾</Text>
            <View style={{ flex: 1 }}>
              <Text style={[s.h, { fontSize: 16, color: "#ff8f80" }]}>Slap Duel: Stakes</Text>
              <Text style={s.small}>
                {finale
                  ? "The last one left at the table is slapped by the champion, for coins."
                  : `Lose and ${slapper} slaps you and takes coins (normal caps; your protected floor is safe). Win and you slap back, taking coins from the gods' purse.`}
              </Text>
            </View>
          </View>

          <Panel flat style={{ gap: 8 }}>
            <Eyebrow>{level.status === "cleared" ? "First clear (claimed)" : "First clear reward"}</Eyebrow>
            <View style={{ flexDirection: "row", gap: 8, opacity: level.status === "cleared" ? 0.6 : 1 }}>
              <Chip>
                <Coin size={16} />
                <Text style={s.chipText}>+{level.firstClearReward.gameCoins}</Text>
              </Chip>
              {level.firstClearReward.roundPoints > 0 && (
                <Chip>
                  <Star size={14} />
                  <Text style={s.chipText}>+{level.firstClearReward.roundPoints} RP</Text>
                </Chip>
              )}
            </View>
            {unlocks.map((u) => (
              <Text key={u} style={[s.small, { color: C.yellow, fontFamily: F.bodyBlack }]}>
                🎁 {u}
              </Text>
            ))}
            <Text style={s.small}>
              {finale
                ? "★ escape the table · ★★ escape second or better · ★★★ escape first."
                : level.scoreTarget <= 3
                  ? `★ win · ★★ hold them to ${Math.floor(level.scoreTarget / 2)} round${Math.floor(level.scoreTarget / 2) === 1 ? "" : "s"} · ★★★ a clean sheet (${level.scoreTarget}–0).`
                  : "★ win · ★★ hold them to half the score · ★★★ hold them to one round."}
            </Text>
          </Panel>
          {startError && <ErrorLine message={startError} />}
          <Btn label={starting ? "Setting the table…" : level.status === "cleared" ? "Play again" : "Start the duel"} icon="play" size="xl" busy={starting} onPress={() => void start()} />
        </>
      )}

      {scene && (
        <DialoguePlayer
          lines={scene.lines}
          story={story}
          background={background}
          caption={scene.caption}
          onDone={() => {
            markSeen(`lvl:${level.id}`, `ch:${level.chapterId}`);
            setScene(null);
          }}
        />
      )}
    </Page>
  );
}

function scenesFor(level: LevelView, story: StoryView, script: StoryScriptView, replay = false): { lines: DialogueLine[]; caption: string } {
  const chapter = story.chapters.find((c) => c.id === level.chapterId);
  const chapterIntro = level.index === 1 && (replay || !hasSeen(`ch:${level.chapterId}`)) ? (script.chapters[level.chapterId]?.intro ?? []) : [];
  return { lines: [...chapterIntro, ...(script.levels[level.id]?.intro ?? [])], caption: chapter ? `${chapterLabel(chapter)} · ${chapter.title}` : "The Council of the Count" };
}

const s = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", gap: 8 },
  h: { fontFamily: F.heading, fontSize: 20, color: C.cream },
  small: { fontFamily: F.body, fontSize: 12, color: "rgba(244,235,208,0.8)" },
  craft: { fontFamily: F.bodyBlack, fontSize: 11, letterSpacing: 1.5, color: "rgba(244,235,208,0.85)" },
  hero: { height: 290, marginHorizontal: -16, overflow: "hidden", justifyContent: "flex-end" },
  council: { position: "absolute", left: 0, right: 0, bottom: 64, flexDirection: "row", justifyContent: "center" },
  opponent: { position: "absolute", left: 0, bottom: -8, width: "60%", height: 270 },
  nameBox: { position: "absolute", right: 16, bottom: 12, maxWidth: "60%", gap: 2 },
  kind: { fontFamily: F.bodyBlack, fontSize: 10, letterSpacing: 2, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, overflow: "hidden" },
  brain: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  tip: { flexDirection: "row", alignItems: "flex-start", gap: 10, borderRadius: 16, backgroundColor: "rgba(10,14,34,0.6)", padding: 10 },
  box: { flex: 1, alignItems: "center", paddingVertical: 8, gap: 2 },
  boxLabel: { fontFamily: F.bodyBlack, fontSize: 9, letterSpacing: 1.5, color: "rgba(244,235,208,0.7)" },
  boxValue: { fontFamily: F.heading, fontSize: 15 },
  powers: { borderRadius: 18, padding: 12, gap: 8, borderWidth: 1.5, borderColor: "rgba(199,155,255,0.35)" },
  powerRow: { flexDirection: "row", alignItems: "flex-start", gap: 8, borderRadius: 12, backgroundColor: "rgba(0,0,0,0.25)", padding: 8 },
  powerIcon: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  powerName: { fontFamily: F.bodyBlack, fontSize: 14, color: C.cream },
  stakes: { flexDirection: "row", gap: 10, borderRadius: 18, padding: 12, backgroundColor: "rgba(240,93,78,0.15)", borderWidth: 1.5, borderColor: "rgba(240,93,78,0.5)" },
  chipText: { fontFamily: F.bodyBlack, fontSize: 13, color: C.cream },
});
