import { LinearGradient } from "expo-linear-gradient";
import { useCallback, useEffect, useRef, useState } from "react";
import { Animated, BackHandler, Easing, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { sfx } from "@/lib/sound";
import { img, mediaUrl } from "@/shared/assets";
import { useLobbyEvents, type LobbyTopic } from "@/shared/realtime";
import { usePrefs } from "@/shared/session";
import { JOURNEY_MAP, MAX_STARS, STORY_ART, chapterLabel, opponentName, rewardHandName, speakerOf, type ClanBoardPeriod, type ClanBoardView, type ClanView, type DialogueLine, type LevelView, type StoryView } from "@/shared/story";
import { storyApi } from "@/shared/story-api";
import { Btn, ErrorLine, Eyebrow, Img, Panel, Title } from "@/ui/kit";

import { C, F } from "@/ui/theme";

/** The web's Story Mode components (components/story/*) for React Native. */

export function Stars({ value, size = 18, animateFrom, max = MAX_STARS, delay = 400 }: { value: number; size?: number; animateFrom?: number; max?: number; delay?: number }) {
  const [lit, setLit] = useState(animateFrom ?? value);
  useEffect(() => {
    if (animateFrom === undefined || lit >= value) return;
    const t = setTimeout(
      () => {
        setLit((n) => n + 1);
        sfx("coin");
      },
      lit === animateFrom ? delay : 420,
    );
    return () => clearTimeout(t);
  }, [animateFrom, lit, value, delay]);
  const shown = animateFrom === undefined ? value : lit;
  return (
    <View style={{ flexDirection: "row", alignItems: "center" }} accessibilityLabel={`${value} of ${max} stars`}>
      {Array.from({ length: max }, (_, i) => (
        <Img key={i} source={img(i < shown ? STORY_ART.star : STORY_ART.starEmpty)} style={{ width: size, height: size, opacity: i < shown ? 1 : 0.75, transform: [{ translateY: i === 1 && max === 3 ? -size * 0.12 : 0 }] }} contentFit="contain" />
      ))}
    </View>
  );
}

export function StoryFace({ src, name, size = 44, god = false, ring }: { src: string; name: string; size?: number; god?: boolean; ring?: string }) {
  return (
    <View accessibilityLabel={name} style={{ width: size, height: size, borderRadius: size / 2, overflow: "hidden", backgroundColor: C.inkSoft, borderWidth: Math.max(2, Math.round(size / 18)), borderColor: ring ?? (god ? C.yellow : "rgba(255,255,255,0.3)") }}>
      <Img source={img(mediaUrl(src))} style={{ width: "100%", height: "100%" }} contentFit="cover" />
    </View>
  );
}

/** Six clan banners: pick one, read its motto and the hand you win by saving it, confirm. */
export function ClanChoice({ clans, current, canChange, busy, error, onConfirm, onCancel }: { clans: ClanView[]; current?: ClanView; canChange: boolean; busy?: boolean; error?: string | null; onConfirm: (clanId: string) => void; onCancel?: () => void }) {
  const [picked, setPicked] = useState<string>(current?.id ?? clans[0]?.id ?? "");
  const clan = clans.find((c) => c.id === picked) ?? clans[0];
  if (!clan) return null;
  const same = current?.id === clan.id;
  return (
    <View style={{ gap: 14 }}>
      <View style={{ alignItems: "center", gap: 4 }}>
        <Eyebrow>The Count of the Gods</Eyebrow>
        <Title size={32}>Choose your clan</Title>
        <Text style={[s.body, { textAlign: "center" }]}>Every clan sends one champion. Fall, and your clan is counted into silence. {canChange ? "You can change clans until you beat Kpàtá (level 3)." : ""}</Text>
      </View>
      <View style={s.clans}>
        {clans.map((c, i) => {
          const on = c.id === clan.id;
          return (
            <Pressable
              key={c.id}
              disabled={!canChange && current?.id !== c.id}
              onPress={() => {
                sfx("select", i + 1);
                setPicked(c.id);
              }}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              accessibilityLabel={c.name}
              style={[s.clan, on && { borderColor: c.color, backgroundColor: `${c.color}55`, transform: [{ translateY: -6 }, { scale: 1.03 }] }, !canChange && current?.id !== c.id && { opacity: 0.4 }]}
            >
              <Img source={img(mediaUrl(c.bannerUrl))} style={{ width: "100%", aspectRatio: 2 / 3 }} contentFit="contain" />
              <Text style={s.clanName} numberOfLines={1}>
                {c.name.replace(/ Clan$/, "")}
              </Text>
              {current?.id === c.id && <Text style={s.yours}>YOURS</Text>}
            </Pressable>
          );
        })}
      </View>
      <View style={[s.clanCard, { borderColor: clan.color }]}>
        <View style={{ flexDirection: "row", gap: 12 }}>
          <Img source={img(mediaUrl(clan.emblemUrl))} style={{ width: 56, height: 56 }} contentFit="contain" />
          <View style={{ flex: 1 }}>
            <Text style={[s.h2, { color: clan.color === "#3B4BA8" ? "#9fb0ff" : clan.color }]}>{clan.name}</Text>
            <Text style={s.craft}>{clan.craft.toUpperCase()}</Text>
            <Text style={s.motto}>“{clan.motto}”</Text>
          </View>
        </View>
        <View style={s.reward}>
          <Img source={img(STORY_ART.rewardHand(clan.rewardHandId))} style={{ width: 64, height: 64 }} contentFit="contain" />
          <View style={{ flex: 1 }}>
            <Eyebrow>Save the clan, win</Eyebrow>
            <Text style={[s.h2, { fontSize: 17, color: C.yellow }]}>{rewardHandName(clan.rewardHandId)}</Text>
            <Text style={s.small}>Granted when you beat the Council of the Count.</Text>
          </View>
        </View>
      </View>
      {error && <ErrorLine message={error} />}
      <View style={{ flexDirection: "row", gap: 10 }}>
        {onCancel && <Btn label="Back" tone="dark" onPress={onCancel} />}
        <Btn label={busy ? "Tying the colours…" : same ? "Your clan" : `Champion of the ${clan.name.replace(/ Clan$/, "")}`} icon="shield" tone="yellow" size="xl" style={{ flex: 1 }} busy={busy} disabled={!canChange || same} onPress={() => onConfirm(clan.id)} />
      </View>
    </View>
  );
}

const nodeSize = (l: LevelView) => (l.group?.length ? 0.22 : l.opponent?.kind === "god" ? 0.17 : 0.13);

/** The journey map: the painted path with every level as a portrait node (stars on cleared ones, the current one glowing). */
export function JourneyMap({ story, onPick, onLocked }: { story: StoryView; onPick: (l: LevelView) => void; onLocked: (l: LevelView) => void }) {
  const [w, setW] = useState(0);
  const h = w * (JOURNEY_MAP.height / JOURNEY_MAP.width);
  const current = story.nextLevelId ?? story.levels.find((l) => l.status === "open")?.id;
  const [pulse] = useState(() => new Animated.Value(1));
  const reducedPulse = usePrefs((p) => p.reducedMotion);
  useEffect(() => {
    if (reducedPulse) return; // reduce motion: no endless pulsing
    const a = Animated.loop(Animated.sequence([Animated.timing(pulse, { toValue: 1.08, duration: 650, easing: Easing.inOut(Easing.quad), useNativeDriver: true }), Animated.timing(pulse, { toValue: 1, duration: 650, easing: Easing.inOut(Easing.quad), useNativeDriver: true })]));
    a.start();
    return () => a.stop();
  }, [pulse, reducedPulse]);
  return (
    <View onLayout={(e) => setW(e.nativeEvent.layout.width)} style={[s.map, { height: h || 600 }]}>
      <Img source={img(JOURNEY_MAP.src)} style={StyleSheet.absoluteFill} contentFit="fill" accessibilityLabel="The journey from the Market Gate to the Council of the Count" />
      {w > 0 &&
        story.levels.map((l) => {
          const size = nodeSize(l) * w;
          const isCurrent = l.id === current && l.status !== "locked";
          const god = l.opponent?.kind === "god";
          const finale = !!l.group?.length;
          const locked = l.status === "locked";
          const ring = isCurrent ? C.yellow : god || finale ? C.gold : l.status === "cleared" ? C.greenGlow : C.cream;
          return (
            <Animated.View key={l.id} style={{ position: "absolute", left: l.mapNode.x * w - size / 2, top: l.mapNode.y * h - size / 2, width: size, height: size, zIndex: isCurrent ? 60 : 50 - l.number, transform: [{ scale: isCurrent ? pulse : 1 }] }}>
              <Pressable onPress={() => (locked ? onLocked(l) : onPick(l))} accessibilityRole="button" accessibilityLabel={`Level ${l.number}: ${opponentName(l)}${locked ? ", locked" : l.status === "cleared" ? `, cleared with ${l.stars} stars` : ", open"}`} style={{ flex: 1 }}>
                {locked ? (
                  <Img source={img(STORY_ART.nodeLocked)} style={{ width: "100%", height: "100%" }} contentFit="contain" />
                ) : (
                  <View style={{ flex: 1, borderRadius: size / 2, overflow: "hidden", borderWidth: finale ? 4 : 3, borderColor: ring, backgroundColor: C.inkSoft }}>
                    {finale ? (
                      <View style={{ flex: 1, flexDirection: "row", flexWrap: "wrap" }}>
                        {(l.group ?? []).slice(0, 4).map((g) => (
                          <Img key={g.id} source={img(mediaUrl(g.avatarUrl))} style={{ width: "50%", height: "50%" }} contentFit="cover" />
                        ))}
                      </View>
                    ) : l.opponent ? (
                      <Img source={img(mediaUrl(l.opponent.avatarUrl))} style={{ width: "100%", height: "100%" }} contentFit="cover" />
                    ) : (
                      <Img source={img(STORY_ART.nodeOpen)} style={{ width: "100%", height: "100%" }} contentFit="contain" />
                    )}
                  </View>
                )}
                <View style={[s.nodeNum, { width: Math.max(20, size * 0.38), height: Math.max(20, size * 0.38), backgroundColor: locked ? C.inkDeep : god || finale ? C.yellow : C.cream }]}>
                  <Text style={[s.nodeNumText, { color: locked ? "rgba(244,235,208,0.6)" : C.ink }]}>{l.number}</Text>
                </View>
                {isCurrent && <Text style={s.playTag}>▶ {l.status === "cleared" ? "REPLAY" : "PLAY"}</Text>}
                {l.status === "cleared" && (
                  <View style={s.nodeStars}>
                    <Stars value={l.stars} size={finale ? 16 : 13} />
                  </View>
                )}
              </Pressable>
            </Animated.View>
          );
        })}
    </View>
  );
}

const PERIODS: { id: ClanBoardPeriod; label: string }[] = [
  { id: "weekly", label: "This week" },
  { id: "season", label: "Season" },
  { id: "all-time", label: "All time" },
];
const CLAN_TOPICS: LobbyTopic[] = ["clanboard"];

/** Clans ranked by their members' story stars (live). */
export function ClanBoard() {
  const [period, setPeriod] = useState<ClanBoardPeriod>("weekly");
  const [state, setState] = useState<{ period: ClanBoardPeriod; view?: ClanBoardView; error?: string }>({ period: "weekly" });
  useEffect(() => {
    let live = true;
    storyApi.clanBoard(period).then(
      (view) => live && setState({ period, view }),
      (e: Error) => live && setState({ period, error: e.message }),
    );
    return () => {
      live = false;
    };
  }, [period]);
  useLobbyEvents((type, payload) => {
    if (type !== "ClanBoardUpdated") return;
    const view = payload as ClanBoardView;
    if ((view.period ?? "weekly") === period) setState({ period, view });
  }, CLAN_TOPICS);
  const view = state.period === period ? state.view : undefined;
  const top = Math.max(1, ...(view?.rows.map((r) => r.score) ?? [1]));
  return (
    <View style={{ gap: 10 }}>
      <View>
        <Text style={s.h2}>Clan Board</Text>
        <Text style={s.small}>Every star a member earns counts for their clan.</Text>
      </View>
      <View style={s.seg}>
        {PERIODS.map((p) => (
          <Pressable key={p.id} onPress={() => setPeriod(p.id)} style={[s.segItem, period === p.id && { backgroundColor: C.green }]} accessibilityRole="tab" accessibilityState={{ selected: period === p.id }}>
            <Text style={[s.segText, period === p.id && { color: C.ink }]}>{p.label}</Text>
          </Pressable>
        ))}
      </View>
      {state.error && !view ? (
        <ErrorLine message={state.error} />
      ) : !view ? (
        <Text style={s.small}>Loading…</Text>
      ) : (
        view.rows.map((r) => (
          <View key={r.clanId} style={[s.boardRow, r.isMine && { borderColor: r.color, borderWidth: 2 }]}>
            <LinearGradient colors={[`${r.color}66`, "transparent"]} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={[StyleSheet.absoluteFill, { width: `${(r.score / top) * 100}%` }]} />
            <View style={[s.rank, r.rank === 1 && { backgroundColor: C.yellow }]}>
              <Text style={[s.rankText, r.rank === 1 && { color: C.ink }]}>{r.rank}</Text>
            </View>
            <Img source={img(mediaUrl(r.emblemUrl))} style={{ width: 40, height: 40 }} contentFit="contain" />
            <View style={{ flex: 1 }}>
              <Text style={s.clanRow} numberOfLines={1}>
                {r.name}
                {r.isMine ? "  · yours" : ""}
              </Text>
              <Text style={s.small}>
                {r.members.toLocaleString()} champion{r.members === 1 ? "" : "s"}
              </Text>
            </View>
            <Img source={img(STORY_ART.star)} style={{ width: 20, height: 20 }} contentFit="contain" />
            <Title size={22} tone="gold">
              {r.score.toLocaleString()}
            </Title>
          </View>
        ))
      )}
      {view && view.rows.length === 0 && <Text style={s.small}>No stars counted yet. Be the first champion on the board.</Text>}
    </View>
  );
}

const CHAR_MS = 22;

/** A story scene: backdrop, the speaker's portrait, a name plate and typewriter text. Tap completes the line, tap again advances. */
export function DialoguePlayer({ lines, story, background, caption, onDone, skipLabel = "Skip" }: { lines: DialogueLine[]; story: Pick<StoryView, "characters"> | null; background?: string | null; caption?: string; onDone: () => void; skipLabel?: string }) {
  const insets = useSafeAreaInsets();
  const reduced = usePrefs((p) => p.reducedMotion);
  const [index, setIndex] = useState(0);
  const [shown, setShown] = useState(0);
  const done = useRef(false);
  const line = lines[index];
  const text = line?.line ?? "";
  const visible = reduced ? text.length : Math.min(shown, text.length);
  const complete = visible >= text.length;
  const speaker = line ? speakerOf(story, line.speaker) : null;
  const finish = useCallback(() => {
    if (done.current) return;
    done.current = true;
    onDone();
  }, [onDone]);

  useEffect(() => {
    if (lines.length === 0) {
      const t = setTimeout(finish, 0);
      return () => clearTimeout(t);
    }
    sfx("whoosh");
  }, [lines.length, finish]);
  useEffect(() => {
    if (reduced || !line || shown >= text.length) return;
    const t = setTimeout(() => setShown((x) => Math.min(text.length, x + (text.length > 120 ? 2 : 1))), CHAR_MS);
    return () => clearTimeout(t);
  }, [shown, text, line, reduced]);
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      finish();
      return true;
    });
    return () => sub.remove();
  }, [finish]);

  const advance = () => {
    if (!line) return;
    if (!complete) return setShown(text.length);
    if (index + 1 >= lines.length) {
      sfx("close");
      return finish();
    }
    sfx(lines[index + 1].speaker !== line.speaker ? "open" : "tap");
    setIndex(index + 1);
    setShown(0);
  };

  if (!line) return null;
  const god = speaker?.kind === "god";
  const plate: [string, string] = god ? ["#ffe27a", "#b07f12"] : speaker?.kind === "elder" ? ["#f4ebd0", "#bfae86"] : ["#3fc7c0", "#1f6f7a"];
  return (
    <Modal visible transparent={false} animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={finish}>
      <View style={{ flex: 1, backgroundColor: C.inkDeep }}>
        {background ? <Img source={img(mediaUrl(background))} style={StyleSheet.absoluteFill} contentFit="cover" /> : null}
        <LinearGradient colors={["rgba(0,0,0,0.45)", "rgba(0,0,0,0.1)", "rgba(0,0,0,0.8)"]} style={StyleSheet.absoluteFill} />
        <View style={[s.dialogTop, { paddingTop: insets.top + 8 }]}>
          {caption ? <Text style={s.caption}>{caption}</Text> : <View />}
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Text style={s.small}>
              {index + 1}/{lines.length}
            </Text>
            <Btn label={`${skipLabel} ›`} tone="dark" size="sm" onPress={finish} />
          </View>
        </View>
        <Pressable style={{ flex: 1, justifyContent: "flex-end" }} onPress={advance} accessibilityRole="button" accessibilityLabel={complete ? "Continue" : "Show the whole line"}>
          {speaker && <Img source={img(mediaUrl(speaker.portraitUrl))} style={s.portrait} contentFit="contain" accessibilityLabel={speaker.name} />}
          <View style={{ paddingHorizontal: 12, paddingBottom: insets.bottom + 14 }}>
            {!speaker ? (
              <View style={s.narrator}>
                <Text style={s.narration}>{text.slice(0, visible)}</Text>
              </View>
            ) : (
              <Panel style={{ paddingTop: 22 }}>
                <LinearGradient colors={plate} style={s.plate}>
                  <Text style={[s.plateName, { color: god || speaker.kind === "elder" ? C.ink : C.soft }]} numberOfLines={1}>
                    {speaker.name}
                  </Text>
                  {speaker.title && <Text style={[s.plateTitle, { color: god || speaker.kind === "elder" ? C.ink : C.soft }]}>{speaker.title.toUpperCase()}</Text>}
                </LinearGradient>
                <Text style={s.line}>{text.slice(0, visible)}</Text>
              </Panel>
            )}
            <Text style={[s.tapHint, !complete && { opacity: 0 }]}>{index + 1 >= lines.length ? "TAP TO FINISH ▾" : "TAP TO CONTINUE ▾"}</Text>
          </View>
        </Pressable>
      </View>
    </Modal>
  );
}

/** After the finale: the clan is sung again and the credits roll over the gods. */
export function Credits({ story, onClose }: { story: StoryView; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const gods = story.characters.filter((c) => c.kind === "god");
  const heralds = story.characters.filter((c) => c.kind === "herald");
  useEffect(() => sfx("levelUp"), []);
  return (
    <Modal visible animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={{ flex: 1, backgroundColor: C.inkDeep }}>
        <Img source={img(STORY_ART.council)} style={[StyleSheet.absoluteFill, { opacity: 0.6 }]} contentFit="cover" />
        <LinearGradient colors={["rgba(0,0,0,0.7)", "rgba(0,0,0,0.3)", "rgba(0,0,0,0.8)"]} style={StyleSheet.absoluteFill} />
        <ScrollView contentContainerStyle={{ alignItems: "center", paddingTop: insets.top + 40, paddingBottom: 80, paddingHorizontal: 24, gap: 10 }}>
          <Img source={img(STORY_ART.logo)} style={{ width: 240, height: 140 }} contentFit="contain" />
          <Text style={[s.motto, { color: C.yellow, fontSize: 22, textAlign: "center" }]}>The {story.clan?.name ?? "your clan"} sings again.</Text>
          <Text style={s.body}>Champion: you. Counted, never silenced.</Text>
          <Eyebrow style={{ marginTop: 24 }}>The gods</Eyebrow>
          {gods.map((g) => (
            <View key={g.id} style={{ alignItems: "center" }}>
              <Text style={[s.h2, { color: C.yellow }]}>{g.name}</Text>
              <Text style={s.craft}>{g.title?.toUpperCase()}</Text>
            </View>
          ))}
          <Eyebrow style={{ marginTop: 24 }}>Their heralds</Eyebrow>
          {heralds.map((hd) => (
            <View key={hd.id} style={{ alignItems: "center" }}>
              <Text style={s.h2}>{hd.name}</Text>
              <Text style={s.craft}>{hd.title?.toUpperCase()}</Text>
            </View>
          ))}
          <Eyebrow style={{ marginTop: 24 }}>And the Elder</Eyebrow>
          <Text style={[s.motto, { textAlign: "center" }]}>“Count what they cannot play, child. You always did.”</Text>
          <Title size={32} tone="gold" style={{ marginTop: 30, textAlign: "center" }}>
            Thank you for playing
          </Title>
          <Text style={[s.craft, { letterSpacing: 4 }]}>AFTER ROUND 1 · OUR GAME · OUR PEOPLE</Text>
        </ScrollView>
        <View style={{ position: "absolute", top: insets.top + 8, right: 12 }}>
          <Btn label="Close ›" tone="dark" size="sm" onPress={onClose} />
        </View>
      </View>
    </Modal>
  );
}

/** Small pieces shared by the story screens. */
export function ChapterLine({ level, story }: { level: LevelView; story: StoryView }) {
  const chapter = story.chapters.find((c) => c.id === level.chapterId);
  return <Text style={s.craft}>{(chapter ? `${chapterLabel(chapter)} · ${chapter.title}` : "Finale") + ` · Level ${level.number}`}</Text>;
}

const s = StyleSheet.create({
  body: { fontFamily: F.body, fontSize: 14, color: "rgba(244,235,208,0.85)" },
  small: { fontFamily: F.body, fontSize: 11, color: C.muted },
  h2: { fontFamily: F.heading, fontSize: 20, color: C.cream },
  craft: { fontFamily: F.bodyBlack, fontSize: 11, letterSpacing: 1.5, color: "rgba(244,235,208,0.7)" },
  motto: { fontFamily: F.marker, fontSize: 16, color: C.cream },
  clans: { flexDirection: "row", flexWrap: "wrap", gap: 10, justifyContent: "space-between" },
  clan: { width: "31%", alignItems: "center", borderRadius: 18, paddingBottom: 6, borderWidth: 2.5, borderColor: "transparent", opacity: 0.9 },
  clanName: { fontFamily: F.heading, fontSize: 13, color: C.cream },
  yours: { position: "absolute", right: 4, top: 4, fontFamily: F.bodyBlack, fontSize: 9, color: C.ink, backgroundColor: C.greenGlow, borderRadius: 999, paddingHorizontal: 5, overflow: "hidden" },
  clanCard: { borderRadius: 22, padding: 14, backgroundColor: "rgba(17,22,50,0.95)", borderWidth: 3, gap: 12 },
  reward: { flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 16, backgroundColor: "rgba(10,14,34,0.6)", padding: 8 },
  map: { width: "100%", borderRadius: 26, overflow: "visible", borderWidth: 3, borderColor: "#3b2210" },
  nodeNum: { position: "absolute", left: -4, top: -4, borderRadius: 999, alignItems: "center", justifyContent: "center" },
  nodeNumText: { fontFamily: F.heading, fontSize: 11 },
  playTag: { position: "absolute", top: -26, alignSelf: "center", fontFamily: F.bodyBlack, fontSize: 10, color: C.ink, backgroundColor: C.greenGlow, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, overflow: "hidden" },
  nodeStars: { position: "absolute", bottom: -12, alignSelf: "center", backgroundColor: "rgba(10,14,34,0.8)", borderRadius: 999, paddingHorizontal: 3 },
  seg: { flexDirection: "row", gap: 4, borderRadius: 16, backgroundColor: "rgba(10,14,34,0.7)", padding: 4 },
  segItem: { flex: 1, alignItems: "center", paddingVertical: 8, borderRadius: 12 },
  segText: { fontFamily: F.bodyBlack, fontSize: 12, color: C.muted },
  boardRow: { flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 16, padding: 8, backgroundColor: "rgba(10,14,34,0.6)", overflow: "hidden" },
  rank: { width: 32, height: 32, borderRadius: 16, backgroundColor: C.inkSoft, alignItems: "center", justifyContent: "center" },
  rankText: { fontFamily: F.heading, fontSize: 17, color: C.cream },
  clanRow: { fontFamily: F.heading, fontSize: 15, color: C.cream },
  dialogTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 14, zIndex: 2 },
  caption: { fontFamily: F.bodyBlack, fontSize: 12, color: C.cream, backgroundColor: "rgba(0,0,0,0.45)", borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, overflow: "hidden" },
  portrait: { width: "84%", maxWidth: 400, height: 380, marginBottom: -24, marginLeft: 8 },
  narrator: { borderRadius: 24, backgroundColor: "rgba(0,0,0,0.55)", paddingHorizontal: 18, paddingVertical: 22 },
  narration: { fontStyle: "italic", fontSize: 18, lineHeight: 27, color: C.cream, textAlign: "center", minHeight: 72 },
  plate: { position: "absolute", top: -16, left: 16, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 4, maxWidth: "85%" },
  plateName: { fontFamily: F.heading, fontSize: 17 },
  plateTitle: { fontFamily: F.bodyBlack, fontSize: 9, letterSpacing: 1.5, opacity: 0.85 },
  line: { fontFamily: F.bodyBlack, fontSize: 16, lineHeight: 23, color: C.soft, minHeight: 72, paddingTop: 6 },
  tapHint: { fontFamily: F.bodyBlack, fontSize: 11, letterSpacing: 2, color: "rgba(244,235,208,0.8)", textAlign: "right", marginTop: 6 },
});
