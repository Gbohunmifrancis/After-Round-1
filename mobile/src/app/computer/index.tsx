import { router } from "expo-router";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { sfx } from "@/lib/sound";
import { Avatar, Body, Btn, Heading, IconBtn, Img, Panel, Title } from "@/ui/kit";
import { Page } from "@/ui/Page";
import { LOCATIONS, type LocationKey } from "@/constants/locations";
import { C, F } from "@/ui/theme";
import { SCORE_TARGETS, type Difficulty } from "@/game/rules";
import { tap } from "@/lib/feedback";
import { useLocal } from "@/lib/session";

const LEVELS: { id: Difficulty; name: string; blurb: string }[] = [
  { id: "chill", name: "Chill", blurb: "A relaxed game. It calls numbers at random." },
  { id: "sharp", name: "Sharp", blurb: "A good challenge. It plays the odds, mostly." },
  { id: "oga", name: "Oga", blurb: "For real finger masters. It always plays the odds." },
];

export default function Play() {
  const { difficulty, scoreTarget, room, set } = useLocal();
  return (
    <Page backdrop={LOCATIONS[room].full} center>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <IconBtn name="back" label="Back" onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} />
        <Title size={28} style={{ flex: 1 }}>
          Play the computer
        </Title>
      </View>

      <Panel style={{ gap: 10 }}>
        <Heading>Where are we playing?</Heading>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }}>
          {(Object.keys(LOCATIONS) as LocationKey[]).map((k) => (
            <Pressable
              key={k}
              onPress={() => {
                tap();
                set({ room: k });
              }}
              style={[s.place, room === k && s.placeOn]}
              accessibilityRole="radio"
              accessibilityState={{ selected: room === k }}
              accessibilityLabel={LOCATIONS[k].name}
            >
              <Img source={LOCATIONS[k].thumb} style={s.placeImg} contentFit="cover" />
              <Text style={s.placeName} numberOfLines={1}>
                {LOCATIONS[k].name}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      </Panel>

      <Panel style={{ gap: 10 }}>
        <Heading>How sharp?</Heading>
        {LEVELS.map((l) => (
          <Choice key={l.id} active={difficulty === l.id} onPress={() => set({ difficulty: l.id })}>
            <Avatar id="avatar-bot" size={40} ring={difficulty === l.id ? C.yellow : C.bot} />
            <View style={{ flex: 1 }}>
              <Text style={s.choiceTitle}>{l.name}</Text>
              <Body muted style={{ fontSize: 12 }}>
                {l.blurb}
              </Body>
            </View>
          </Choice>
        ))}
      </Panel>

      <Panel style={{ gap: 10 }}>
        <Heading>First to</Heading>
        <View style={{ flexDirection: "row", gap: 10 }}>
          {SCORE_TARGETS.map((n) => (
            <Choice key={n} active={scoreTarget === n} onPress={() => set({ scoreTarget: n })} style={{ flex: 1, justifyContent: "center" }}>
              <Text style={[s.choiceTitle, { fontSize: 26 }]}>{n}</Text>
            </Choice>
          ))}
        </View>
      </Panel>

      <Btn
        label="Start · gbede ooh!"
        icon="play"
        size="xl"
        onPress={() => {
          sfx("whoosh");
          router.replace(`/computer/match?difficulty=${difficulty}&to=${scoreTarget}`);
        }}
      />
      <Body muted style={{ textAlign: "center", fontSize: 12 }}>
        No connection needed. Rewards are added when the game is next open online (daily limits apply to computer matches).
      </Body>
    </Page>
  );
}

function Choice({ active, onPress, children, style }: { active: boolean; onPress: () => void; children: React.ReactNode; style?: object }) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected: active }}
      onPress={() => {
        tap();
        onPress();
      }}
      style={[s.choice, active && s.choiceOn, style]}
    >
      {children}
    </Pressable>
  );
}

const s = StyleSheet.create({
  place: { width: 132, borderRadius: 16, overflow: "hidden", borderWidth: 2, borderColor: "transparent", backgroundColor: C.inkDeep },
  placeOn: { borderColor: C.yellow },
  placeImg: { width: 132, height: 74 },
  placeName: { fontFamily: F.bodyBlack, fontSize: 11, color: C.cream, padding: 6 },
  choice: { flexDirection: "row", alignItems: "center", gap: 12, padding: 12, borderRadius: 18, backgroundColor: "rgba(10,14,34,0.6)", borderWidth: 2, borderColor: "transparent" },
  choiceOn: { borderColor: C.yellow, backgroundColor: "rgba(246,199,68,0.12)" },
  choiceTitle: { fontFamily: F.heading, fontSize: 18, color: C.cream },
});
