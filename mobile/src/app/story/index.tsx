import { router } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { ClanBoard, ClanChoice, DialoguePlayer, JourneyMap, StoryFace } from "@/components/story/StoryKit";
import { useNet } from "@/lib/net";
import { sfx } from "@/lib/sound";
import { img, mediaUrl } from "@/shared/assets";
import { useSession } from "@/shared/session";
import { MAX_STARS, STORY_ART, chapterLabel, opponentName, rewardHandName, type DialogueLine, type StoryScriptView, type StoryView } from "@/shared/story";
import { loadScript, loadStory, primeStory, storyApi } from "@/shared/story-api";
import { Body, Btn, Chip, Eyebrow, IconBtn, Img, Marker, Panel, Pill } from "@/ui/kit";

import { Page } from "@/ui/Page";
import { toast } from "@/ui/overlays";
import { C, F } from "@/ui/theme";

type Scene = { lines: DialogueLine[]; background?: string | null; caption?: string; then?: () => void };

/** Story Mode: the Count of the Gods (the web's app/story/page.tsx). */
export default function StoryHub() {
  const player = useSession((x) => x.player);
  const epoch = useNet((n) => n.epoch);
  const [story, setStory] = useState<StoryView | null>(null);
  const [script, setScript] = useState<StoryScriptView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scene, setScene] = useState<Scene | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [clanBusy, setClanBusy] = useState(false);
  const [clanError, setClanError] = useState<string | null>(null);
  const [tab, setTab] = useState<"journey" | "board">("journey");
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (!player) return;
    let live = true;
    Promise.all([loadStory(true), loadScript(true)]).then(
      ([st, sc]) => {
        if (!live) return;
        setStory(st);
        setScript(sc);
        setError(null);
        if (!st.prologueSeen) {
          setScene({
            lines: sc.prologue,
            background: STORY_ART.region("hall-of-numbers"),
            caption: "Prologue",
            then: () => {
              storyApi.prologueSeen().catch(() => undefined);
              setStory((cur) => (cur ? { ...cur, prologueSeen: true } : cur));
              if (!st.clan) setChoosing(true);
            },
          });
        } else if (!st.clan) setChoosing(true);
      },
      (e: Error) => live && setError(e.message),
    );
    return () => {
      live = false;
    };
  }, [player, nonce, epoch]);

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
      setClanError(e instanceof Error ? e.message : "Could not choose that clan.");
    } finally {
      setClanBusy(false);
    }
  }, []);

  const current = story ? (story.levels.find((l) => l.id === story.nextLevelId) ?? story.levels.find((l) => l.status === "open")) : undefined;
  const chapter = current ? story?.chapters.find((c) => c.id === current.chapterId) : undefined;
  const maxStars = (story?.levels.length ?? 16) * MAX_STARS;

  return (
    <Page backdrop={img(STORY_ART.region("market-gate"))}>
      <View style={s.header}>
        <IconBtn name="back" label="Back home" onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} />
        <Img source={img(STORY_ART.logo)} style={{ width: 150, height: 64 }} contentFit="contain" accessibilityLabel="Count of the Gods" />
        <Pill label={`${story?.totalStars ?? 0} of ${maxStars} stars`}>
          <Img source={img(STORY_ART.star)} style={{ width: 22, height: 22 }} contentFit="contain" />
          <Text style={s.stars}>
            {story?.totalStars ?? "–"}
            <Text style={{ color: C.muted, fontSize: 12 }}>/{maxStars}</Text>
          </Text>
        </Pill>
      </View>

      {error ? (
        <Panel style={{ alignItems: "center", gap: 8 }}>
          <Text style={s.h}>The gods are not answering</Text>
          <Body muted style={{ textAlign: "center" }}>
            {error}
          </Body>
          <Btn label="Try again" icon="refresh" tone="yellow" onPress={() => setNonce((n) => n + 1)} />
        </Panel>
      ) : !story || !script ? (
        <Body muted style={{ textAlign: "center", marginTop: 60 }}>
          Opening the hall…
        </Body>
      ) : choosing || (!story.clan && !scene) ? (
        <ClanChoice clans={story.clans} current={story.clan} canChange={story.canChangeClan} busy={clanBusy} error={clanError} onConfirm={(id) => void chooseClan(id)} onCancel={story.clan ? () => setChoosing(false) : undefined} />
      ) : (
        <>
          {story.clan && (
            <Panel style={[s.clanCard, { borderColor: story.clan.color }]}>
              <Img source={img(mediaUrl(story.clan.bannerUrl))} style={{ width: 64, height: 96 }} contentFit="contain" />
              <View style={{ flex: 1, gap: 2 }}>
                <Eyebrow>{story.clanSaved ? "Clan saved" : "Champion of"}</Eyebrow>
                <Text style={s.h} numberOfLines={1}>
                  {story.clan.name}
                </Text>
                <Marker style={{ color: "rgba(244,235,208,0.8)" }}>“{story.clan.motto}”</Marker>
                <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                  <Chip>{story.clanSaved ? `✓ ${rewardHandName(story.clan.rewardHandId)} won` : `Save it: ${rewardHandName(story.clan.rewardHandId)}`}</Chip>
                  {story.canChangeClan && (
                    <Text style={s.link} onPress={() => setChoosing(true)}>
                      Change clan
                    </Text>
                  )}
                </View>
              </View>
            </Panel>
          )}
          {current && (
            <Panel flat style={s.current}>
              {current.opponent ? (
                <StoryFace src={current.opponent.avatarUrl} name={current.opponent.name} size={56} god={current.opponent.kind === "god"} />
              ) : (
                <View style={{ flexDirection: "row" }}>
                  {(current.group ?? []).slice(0, 3).map((g, i) => (
                    <View key={g.id} style={{ marginLeft: i ? -12 : 0 }}>
                      <StoryFace src={g.avatarUrl} name={g.name} size={40} god />
                    </View>
                  ))}
                </View>
              )}
              <View style={{ flex: 1 }}>
                <Eyebrow>{(chapter ? `${chapterLabel(chapter)} · ${chapter.title}` : "Finale") + ` · Level ${current.number}`}</Eyebrow>
                <Text style={[s.h, { fontSize: 17 }]} numberOfLines={1}>
                  {opponentName(current)}
                </Text>
                <Text style={s.small} numberOfLines={1}>
                  {current.mindHint}
                </Text>
              </View>
              <Btn label={`${current.status === "cleared" ? "Replay" : "Play"} ›`} size="sm" onPress={() => router.push(`/story/level/${current.id}`)} />
            </Panel>
          )}
          {story.completed && <Btn label="Replay the epilogue" icon="sparkle" tone="yellow" onPress={() => setScene({ lines: script.epilogue, background: STORY_ART.council, caption: "Epilogue" })} />}
          <View style={s.tabs}>
            {(
              [
                ["journey", "Journey"],
                ["board", "Clan Board"],
              ] as const
            ).map(([id, label]) => (
              <Pressable key={id} onPress={() => setTab(id)} style={[s.tab, tab === id && s.tabOn]} accessibilityRole="tab" accessibilityState={{ selected: tab === id }}>
                <Text style={[s.tabText, tab === id && { color: C.ink }]}>{label}</Text>
              </Pressable>
            ))}
          </View>
          {tab === "board" ? (
            <Panel flat>
              <ClanBoard />
            </Panel>
          ) : (
            story.clan && (
              <JourneyMap
                story={story}
                onPick={(l) => router.push(`/story/level/${l.id}`)}
                onLocked={(l) => {
                  sfx("error");
                  toast(l.number > 1 ? `Win level ${l.number - 1} to unlock this one.` : "Choose a clan first.");
                }}
              />
            )
          )}
        </>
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
    </Page>
  );
}

const s = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  stars: { fontFamily: F.heading, fontSize: 17, color: C.cream },
  h: { fontFamily: F.heading, fontSize: 20, color: C.cream },
  small: { fontFamily: F.body, fontSize: 11, color: C.muted },
  link: { fontFamily: F.bodyBlack, fontSize: 11, color: C.greenGlow, textDecorationLine: "underline" },
  clanCard: { flexDirection: "row", alignItems: "center", gap: 12, borderWidth: 3 },
  current: { flexDirection: "row", alignItems: "center", gap: 10, padding: 10 },
  tabs: { flexDirection: "row", gap: 4, borderRadius: 16, backgroundColor: "rgba(10,14,34,0.7)", padding: 4 },
  tab: { flex: 1, alignItems: "center", paddingVertical: 10, borderRadius: 12 },
  tabOn: { backgroundColor: C.yellow },
  tabText: { fontFamily: F.bodyBlack, fontSize: 13, color: C.muted },
});
