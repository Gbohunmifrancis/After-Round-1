import { createAudioPlayer, type AudioPlayer } from "expo-audio";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { img } from "@/shared/assets";
import { contentUrl } from "@/shared/game-api";
import { sound as engine } from "@/lib/sound";
import { usePrefs } from "@/shared/session";
import type { CharacterKitView, ShopItemView } from "@/shared/types";
import { Body, Eyebrow, Heading, Img, Title } from "@/ui/kit";
import { Sheet } from "@/ui/overlays";
import { C, F } from "@/ui/theme";

/** The web's CharacterSheet: what each power bends, perks, how they show up at the table, and their theme. */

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

export function powerLevel(item: Pick<ShopItemView, "powers" | "kit">): number {
  const powers = (item.powers ?? []).reduce((n, p) => n + (POWER_REACH[p.kind]?.strength ?? 2) * Math.min(2, p.usesPerMatch), 0);
  const perks = (item.kit?.perks ?? []).reduce((n, p) => n + (p.kind === "CoinBoost" || p.kind === "ChestBoost" ? p.value / 10 : 1.5), 0);
  return Math.max(1, Math.min(5, Math.round((powers + perks) / 3)));
}

export function PowerMeter({ level, small = false }: { level: number; small?: boolean }) {
  const on = level >= 4 ? C.coral : level >= 3 ? C.yellow : C.greenGlow;
  return (
    <View style={{ flexDirection: "row", gap: 2 }} accessibilityLabel={`Power level ${level} of 5`}>
      {Array.from({ length: 5 }, (_, i) => (
        <View key={i} style={{ width: small ? 10 : 16, height: small ? 6 : 8, borderRadius: 4, backgroundColor: i < level ? on : "rgba(255,255,255,0.15)" }} />
      ))}
    </View>
  );
}

export function perkChips(kit?: CharacterKitView | null): string[] {
  return (kit?.perks ?? []).map((p) => `${PERK_ICON[p.kind] ?? "✨"} ${p.kind === "CoinBoost" ? `+${p.value}% win coins` : p.kind === "ChestBoost" ? `+${p.value}% chest` : p.kind === "StreakShield" ? "Streak shield" : `+${p.value} whisper`}`);
}

const SPEED_COLOR: Record<string, string> = { Insane: C.coral, "Slow-mo": "#d8b4fe", Fast: "#ffb15e", Quick: C.yellow, Steady: C.greenGlow, Calm: "#38bdf8" };

export function NeedleSpeed({ speed }: { speed?: string | null }) {
  if (!speed) return null;
  const color = SPEED_COLOR[speed] ?? C.yellow;
  return (
    <View style={[s.speed, { backgroundColor: `${color}33` }]}>
      <Text style={[s.speedText, { color }]}>⏱ {speed.toUpperCase()} NEEDLE</Text>
    </View>
  );
}

export function CharacterSheet({ item, open, onClose, action }: { item: ShopItemView | null; open: boolean; onClose: () => void; action: ReactNode }) {
  const kit = item?.kit;
  const volume = usePrefs((p) => p.volume);
  const player = useRef<AudioPlayer | null>(null);
  const [playing, setPlaying] = useState(false);
  const theme = kit?.theme ? (img(kit.theme) as { uri?: string } | number) : null;

  // The theme stops when the sheet closes or shows someone else.
  useEffect(
    () => () => {
      // Paused before it's released (release alone doesn't promise silence on Android), and the game's music comes back.
      player.current?.pause();
      player.current?.remove();
      player.current = null;
      setPlaying(false);
      engine.holdMusic(false);
    },
    [open, item?.id],
  );

  function toggleTheme() {
    if (!theme) return;
    if (playing) {
      player.current?.pause();
      setPlaying(false);
      engine.holdMusic(false);
      return;
    }
    try {
      player.current ??= createAudioPlayer(theme as never);
      player.current.volume = Math.min(1, volume * 0.6);
      player.current.loop = true;
      // One song at a time: the game's music waits while the theme plays.
      engine.holdMusic(true);
      player.current.play();
      setPlaying(true);
    } catch {
      setPlaying(false);
    }
  }

  const art = item ? contentUrl(item.assets?.portrait ?? item.assetUrl) : null;
  return (
    <Sheet open={open} onClose={onClose} title={<Title size={28} tone="gold">{item?.name ?? ""}</Title>}>
      {item && (
        <>
          <View style={{ flexDirection: "row", gap: 12, alignItems: "center" }}>
            {art && <Img source={img(art)} style={s.art} contentFit="cover" contentPosition={{ top: "20%" }} />}
            <View style={{ flex: 1, gap: 3 }}>
              {kit?.title && <Heading style={{ color: C.yellow }}>{kit.title}</Heading>}
              <Body muted style={{ fontSize: 12 }}>
                {item.tier} character
              </Body>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Text style={s.small}>Power level</Text>
                <PowerMeter level={powerLevel(item)} />
              </View>
              <Body style={{ fontSize: 12 }}>{item.description}</Body>
              {theme && (
                <Pressable onPress={toggleTheme} style={s.theme} accessibilityRole="button">
                  <Text style={s.themeText}>{playing ? "⏸ Pause theme" : "▶ Play their theme"}</Text>
                </Pressable>
              )}
            </View>
          </View>

          <Eyebrow>What they can manipulate</Eyebrow>
          {(item.powers ?? []).length === 0 ? (
            <Body muted style={{ fontSize: 12 }}>
              No slap-duel power: their perks do the work.
            </Body>
          ) : (
            (item.powers ?? []).map((p) => {
              const reach = POWER_REACH[p.kind];
              return (
                <View key={p.kind} style={s.power}>
                  <Text style={{ fontSize: 20 }}>{reach?.icon ?? "✨"}</Text>
                  <View style={{ flex: 1 }}>
                    <Text style={s.powerName}>
                      {p.name} <Text style={{ color: "#e7b6ff", fontSize: 11 }}>· {p.kind === "SteadyBreath" ? "every duel" : `${p.usesPerMatch}× per match`}</Text>
                    </Text>
                    <Body style={{ fontSize: 12 }}>{p.description}</Body>
                    {reach && <Text style={s.reach}>{reach.area.toUpperCase()}</Text>}
                  </View>
                </View>
              );
            })
          )}
          <Body muted style={{ fontSize: 10 }}>
            Duel powers work in casual rooms and Story Mode, never in ranked, and the table sees every use. The number round is always fair.
          </Body>

          {kit && kit.perks.length > 0 && (
            <>
              <Eyebrow>Perks (always on, everywhere)</Eyebrow>
              {kit.perks.map((p) => (
                <View key={p.kind} style={s.perk}>
                  <Text style={{ fontSize: 20 }}>{PERK_ICON[p.kind] ?? "✨"}</Text>
                  <View style={{ flex: 1 }}>
                    <Text style={[s.powerName, { color: C.greenGlow }]}>{p.name}</Text>
                    <Body style={{ fontSize: 12 }}>{p.description}</Body>
                  </View>
                </View>
              ))}
              <Body muted style={{ fontSize: 10 }}>
                Perks never give Round Points: the leaderboard can&apos;t be bought.
              </Body>
            </>
          )}

          {kit && (
            <>
              <Eyebrow>At the table</Eyebrow>
              <View style={s.table}>
                <Body style={{ fontSize: 12 }}>
                  <Text style={{ color: C.yellow }}>Walks in:</Text> “{kit.entrance}”
                </Body>
                <Body style={{ fontSize: 12 }}>
                  <Text style={{ color: C.yellow }}>Taunts:</Text> {kit.taunts.map((t) => `“${t}”`).join(" · ")}
                </Body>
                <Body style={{ fontSize: 12 }}>
                  <Text style={{ color: C.yellow }}>Wins with:</Text> “{kit.victory}”
                </Body>
              </View>
            </>
          )}
          {action}
        </>
      )}
    </Sheet>
  );
}

const s = StyleSheet.create({
  art: { width: 96, height: 96, borderRadius: 18 },
  small: { fontFamily: F.bodyBlack, fontSize: 11, color: "rgba(244,235,208,0.8)" },
  theme: { alignSelf: "flex-start", borderRadius: 999, backgroundColor: C.yellow, paddingHorizontal: 10, paddingVertical: 3, marginTop: 2 },
  themeText: { fontFamily: F.bodyBlack, fontSize: 11, color: C.ink },
  power: { flexDirection: "row", gap: 8, borderRadius: 14, backgroundColor: "rgba(42,11,92,0.7)", borderWidth: 1, borderColor: C.bot, padding: 10 },
  perk: { flexDirection: "row", gap: 8, borderRadius: 14, backgroundColor: "rgba(14,159,110,0.15)", borderWidth: 1, borderColor: "rgba(46,211,143,0.5)", padding: 10 },
  powerName: { fontFamily: F.bodyBlack, fontSize: 14, color: C.soft },
  reach: { fontFamily: F.bodyBlack, fontSize: 9, letterSpacing: 1, color: "rgba(231,182,255,0.8)", marginTop: 2 },
  table: { borderRadius: 14, backgroundColor: "rgba(10,14,34,0.6)", padding: 10, gap: 4 },
  speed: { flexDirection: "row", alignItems: "center", borderRadius: 999, paddingHorizontal: 6, paddingVertical: 2, alignSelf: "flex-start" },
  speedText: { fontFamily: F.bodyBlack, fontSize: 9, letterSpacing: 0.5 },
});
