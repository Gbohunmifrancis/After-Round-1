import { LinearGradient } from "expo-linear-gradient";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Svg, { Circle } from "react-native-svg";
import { sfx } from "@/lib/sound";
import { ASSETS } from "@/shared/asset-index";
import { armoryKey } from "@/shared/assets";
import type { GameSpeed } from "@/shared/session";
import type { FingerFeasibility, MatchPlayerView, RuleSnapshot } from "@/shared/types";
import { Avatar, Img } from "@/ui/kit";
import { C, F } from "@/ui/theme";

/** The web's small match components (Countdown, NumberPad, FingerPicker, Hand, SpeedPicker data, copy) for React Native. */

export const copy = {
  noRepeat: "You cannot repeat your last value.",
  ready: "Ready!",
  set: "Set!",
  drop: "Drop!",
  youWin: "You don win!",
  youLose: "Comot for here",
  betterLuck: "Better luck next time!",
  draw: "Nobody hit am",
  reserve: "Reserve",
};

export const SPEEDS: { id: GameSpeed; icon: string; label: string; pick: number; lay: number; blurb: string }[] = [
  { id: "Relaxed", icon: "🐢", label: "Relaxed", pick: 30, lay: 20, blurb: "Plenty of time to think. Best while you learn." },
  { id: "Normal", icon: "🥁", label: "Normal", pick: 20, lay: 12, blurb: "The classic compound pace." },
  { id: "Quick", icon: "⚡", label: "Quick", pick: 12, lay: 8, blurb: "For sharp counters. Hands fly." },
];
export const speedInfo = (id: string | null | undefined) => SPEEDS.find((s) => s.id === id) ?? SPEEDS[1];

/** A hand render (0 = fist): the skin's own renders when the app has them, else the classic hand. */
export function Hand({ fingers, skin, size = 64, dim = false }: { fingers: number; skin?: string; size?: number; dim?: boolean }) {
  const n = Math.max(0, Math.min(5, Math.round(fingers)));
  const own = skin && skin !== "hand-classic" ? ASSETS[`/assets/armory/${armoryKey(skin)}/fingers-${n}.webp`] : undefined;
  return <Img source={own ?? ASSETS[`/assets/hands/hand-${n}.webp`]} style={{ width: size, height: size, opacity: dim ? 0.4 : 1 }} contentFit="contain" accessibilityLabel={n === 0 ? "Fist (zero)" : `${n} finger${n === 1 ? "" : "s"}`} />;
}

export function Countdown({ deadline, serverOffset, total, label = "secs", size = 64 }: { deadline?: string | null; serverOffset: number; total: number; label?: string; size?: number }) {
  const [now, setNow] = useState(() => Date.now() + serverOffset);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now() + serverOffset), 200);
    return () => clearInterval(id);
  }, [serverOffset]);
  if (!deadline) return null;
  const remainingMs = Math.max(0, Date.parse(deadline) - now);
  const remaining = Math.ceil(remainingMs / 1000);
  const fraction = total > 0 ? Math.min(1, remainingMs / (total * 1000)) : 0;
  const r = (size - 10) / 2;
  const c = 2 * Math.PI * r;
  const urgent = remaining <= 5;
  return (
    <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }} accessibilityRole="timer" accessibilityLabel={`${remaining} ${label} left`}>
      <Svg width={size} height={size} style={{ position: "absolute", transform: [{ rotate: "-90deg" }] }}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke="rgba(255,255,255,0.12)" strokeWidth={6} fill="rgba(17,22,46,0.9)" />
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={urgent ? C.coral : C.greenGlow} strokeWidth={6} fill="none" strokeDasharray={`${c}`} strokeDashoffset={c * (1 - fraction)} strokeLinecap="round" />
      </Svg>
      <Text style={{ fontFamily: F.title, fontSize: size * 0.34, color: urgent ? C.coral : C.soft }}>{remaining}</Text>
      <Text style={{ fontFamily: F.bodyBlack, fontSize: 8, letterSpacing: 1.5, color: C.muted, textTransform: "uppercase", marginTop: -2 }}>{label}</Text>
    </View>
  );
}

export function padColumns(count: number) {
  return count <= 12 ? 6 : count <= 24 ? 7 : count <= 32 ? 8 : 10;
}

/** Every number on the board as a big button; numbers someone took show their avatar; a line says who picked what. */
/** `dense`: a crowded table's big board in its sheet: slimmer keys, and the keys alone say who took what. */
export function NumberPad({ snapshot, selected, locked, players, me, onPick, inAuction, dense = false }: { snapshot: RuleSnapshot; selected?: number | null; locked: boolean; players: MatchPlayerView[]; me: string; onPick: (t: number) => void; inAuction?: Set<number>; dense?: boolean }) {
  const targets = [...snapshot.targets].sort((a, b) => a.target - b.target);
  const byId = (id?: string | null) => players.find((p) => p.playerId === id);
  const cols = padColumns(targets.length);
  const taken = targets.filter((t) => (t.status === "Selected" || t.status === "Reserved") && t.heldBy && t.heldBy !== me).map((t) => ({ target: t.target, player: byId(t.heldBy) })).filter((x) => x.player);
  return (
    <View style={{ gap: 6 }}>
      {!locked && <Text style={s.tapHint}>👇 Tap your number</Text>}
      <View style={[s.pad, dense && { gap: 5 }]}>
        {targets.map((t) => {
          const mine = selected === t.target || t.heldBy === me;
          const owner = (t.status === "Selected" || t.status === "Reserved") && t.heldBy !== me ? byId(t.heldBy) : null;
          const auction = !owner && inAuction?.has(t.target);
          const blocked = t.status === "DisabledByRule" || t.status === "TemporarilyUnavailable";
          const disabled = locked || !!owner || blocked;
          const colors: [string, string] = mine ? [C.greenGlow, C.green] : owner || blocked ? ["#2a2a33", "#2a2a33"] : auction ? ["#3a2d12", "#3a2d12"] : ["#d39a5c", "#8a5529"];
          const ink = mine ? C.ink : owner ? "rgba(255,255,255,0.6)" : blocked ? "rgba(255,255,255,0.3)" : auction ? C.yellow : C.woodDark;
          return (
            <Pressable
              key={t.target}
              disabled={disabled}
              onPress={() => onPick(t.target)}
              accessibilityRole="button"
              accessibilityState={{ selected: mine, disabled }}
              accessibilityLabel={`Number ${owner ? `${t.target}, taken by ${owner.displayName}` : blocked ? `${t.target}, not possible this round` : t.target}`}
              style={({ pressed }) => [{ width: `${100 / cols - 1.6}%` }, pressed && { opacity: 0.85 }]}
            >
              <LinearGradient colors={colors} style={[s.num, dense && { height: 36, borderRadius: 10 }, mine && s.numMine, auction && { borderWidth: 2, borderColor: C.yellow }, !mine && !owner && !blocked && !auction && s.numWood]}>
                <Text style={[s.numText, dense && { fontSize: 17 }, { color: ink }]}>{t.target}</Text>
              </LinearGradient>
              {owner && (
                <View style={{ position: "absolute", right: -4, top: -6 }}>
                  <Avatar id={owner.avatarId} size={dense ? 15 : 18} isBot={owner.isBot} />
                </View>
              )}
            </Pressable>
          );
        })}
      </View>
      {taken.length > 0 && !dense && (
        <Text style={s.picked}>
          Picked:{" "}
          {taken.map((x, i) => (
            <Text key={x.target}>
              {i > 0 && " · "}
              {x.player!.displayName} <Text style={{ color: C.yellow }}>{x.target}</Text>
            </Text>
          ))}
        </Text>
      )}
    </View>
  );
}

const noteTone = { good: { bg: "rgba(14,159,110,0.85)", ink: C.ink }, best: { bg: C.greenGlow, ink: C.ink }, bad: { bg: C.coral, ink: C.ink }, neutral: { bg: "rgba(0,0,0,0.6)", ink: "rgba(244,235,208,0.7)" } };

/** "Lay your fingers": six wood tiles, fist for zero, last round's value greyed out. */
export function FingerPicker({ feasibility, selected, locked, skin, onPick, notes }: { feasibility: FingerFeasibility; selected?: number | null; locked: boolean; skin: string; onPick: (v: number) => void; notes?: Record<number, { text: string; tone: "good" | "bad" | "neutral" | "best" }> }) {
  const legal = new Set(feasibility.legalValues);
  return (
    <View style={s.fingers} accessibilityRole="radiogroup" accessibilityLabel="Finger value">
      {[0, 1, 2, 3, 4, 5].map((v) => {
        const allowed = legal.has(v);
        const isSel = selected === v;
        const disabled = locked || !allowed;
        return (
          <Pressable
            key={v}
            disabled={disabled}
            onPress={() => onPick(v)}
            accessibilityRole="radio"
            accessibilityState={{ checked: isSel, disabled }}
            accessibilityLabel={`${v === 0 ? "Fist, zero" : `${v} finger${v === 1 ? "" : "s"}`}${!allowed ? ", used last round" : ""}`}
            style={({ pressed }) => [{ flex: 1 }, pressed && { opacity: 0.85 }]}
          >
            <LinearGradient colors={isSel ? ["#1fa874", "#0b5b3f"] : ["#6c3f1f", "#5a3218"]} style={[s.finger, isSel && s.fingerSel, disabled && !isSel && { opacity: 0.45 }]}>
              <Hand fingers={v} skin={skin} size={44} dim={!allowed} />
              <Text style={[s.fingerNum, isSel && { color: "#ffd34d" }]}>{v}</Text>
              {!allowed && <Text style={s.last}>LAST</Text>}
              {allowed && notes?.[v] && <Text style={[s.note, { backgroundColor: noteTone[notes[v].tone].bg, color: noteTone[notes[v].tone].ink }]}>{notes[v].text}</Text>}
            </LinearGradient>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Selection sounds, the same pitches as the web. */
export const pickSound = (n: number) => sfx("select", n);

const s = StyleSheet.create({
  tapHint: { fontFamily: F.bodyBlack, fontSize: 14, color: C.yellow, textAlign: "center" },
  pad: { flexDirection: "row", flexWrap: "wrap", gap: 6, justifyContent: "center" },
  num: { minHeight: 44, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  numWood: { borderBottomWidth: 3, borderBottomColor: "#5a3412" },
  numMine: { borderWidth: 3, borderColor: C.yellow },
  numText: { fontFamily: F.heading, fontSize: 20 },
  picked: { fontFamily: F.bodyBlack, fontSize: 12, color: "rgba(244,235,208,0.85)", textAlign: "center" },
  fingers: { flexDirection: "row", gap: 6 },
  finger: { alignItems: "center", borderRadius: 16, paddingTop: 4, paddingBottom: 2, borderWidth: 2, borderColor: "#2c180a" },
  fingerSel: { borderColor: C.yellow, borderWidth: 3, transform: [{ translateY: -4 }] },
  fingerNum: { fontFamily: F.title, fontSize: 20, color: "#fff7e0", marginTop: -4 },
  last: { position: "absolute", right: 2, top: 2, fontFamily: F.bodyBlack, fontSize: 8, color: C.cream, backgroundColor: "rgba(0,0,0,0.5)", borderRadius: 4, paddingHorizontal: 2 },
  note: { position: "absolute", left: 3, top: 3, fontFamily: F.bodyBlack, fontSize: 9, borderRadius: 999, paddingHorizontal: 4, overflow: "hidden" },
});
