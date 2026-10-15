import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import Storage from "expo-sqlite/kv-store";
import { sfx } from "@/lib/sound";
import type { HintLevel, WhisperRow, WhisperView } from "@/shared/story";
import { storyApi } from "@/shared/story-api";
import type { MatchView, PrivateSelectionView } from "@/shared/types";
import { Icon } from "@/ui/Icon";
import { Btn } from "@/ui/kit";
import { Sheet } from "@/ui/overlays";
import { C, F } from "@/ui/theme";

/**
 * The Oracle's Whisper on the phone (the web's components/story/OracleWhisper.tsx and MatchStory.tsx useOracle): the opponent's
 * forbidden finger, their legal fingers and, in Full mode, your odds for each finger. Story levels show it at their hint level; normal
 * non-ranked matches have an on/off switch, remembered on this device.
 */

const SKY = "#38bdf8";
const PREF_KEY = "ar1-oracle";
const pct = (p: number) => `${Math.round(p * 100)}%`;

/** The safest strong finger: best hit chance minus the chance of handing them their number. */
export function bestRow(rows: WhisperRow[] | undefined): WhisperRow | undefined {
  if (!rows?.length) return undefined;
  return [...rows].sort((a, b) => b.hitChance - b.handsOverChance - (a.hitChance - a.handsOverChance) || a.handsOverChance - b.handsOverChance || a.myFinger - b.myFinger)[0];
}

/** Per-finger notes for the finger picker: my hit chance, a warning when the finger hands them their number. */
export function whisperNotes(w: WhisperView | null | undefined): Record<number, { text: string; tone: "good" | "bad" | "neutral" | "best" }> | undefined {
  if (!w?.rows?.length) return undefined;
  const best = bestRow(w.rows);
  return Object.fromEntries(
    w.rows.map((r) => [
      r.myFinger,
      { text: r.handsOverChance > 0 ? `⚠ ${pct(r.hitChance)}` : pct(r.hitChance), tone: r.handsOverChance > 0 ? "bad" : r.myFinger === best?.myFinger && r.hitChance > 0 ? "best" : r.hitChance > 0 ? "good" : "neutral" },
    ]),
  );
}

export interface OracleState {
  /** Null: no Oracle at this table. */
  hints: HintLevel | "Oracle" | null;
  whisper: WhisperView | null;
  whispersLeft: number;
  /** A normal non-ranked match: the player can switch it on or off. */
  optional: boolean;
  on: boolean;
  busy: boolean;
  toggle: () => void;
  spend: () => void;
}

export function useOracle(match: MatchView | null, mine: PrivateSelectionView | null, refresh: () => Promise<void>, onError: (msg: string) => void): OracleState {
  const info = match?.story ?? null;
  const optional = !!match && !match.ranked && !info;
  const [pref, setPref] = useState(false);
  const [busy, setBusy] = useState(false);
  const [spent, setSpent] = useState<{ key: string; view: WhisperView } | null>(null);
  const sent = useRef<string | null>(null);
  const key = `${match?.matchId}:${match?.roundIndex}:${match?.phase}`;
  const matchId = match?.matchId ?? null;
  const live = match?.phase === "TargetSelection" || match?.phase === "FingerSelection";

  useEffect(() => {
    void Storage.getItem(PREF_KEY)
      .then((v) => setPref(v === "1"))
      .catch(() => undefined);
  }, []);

  // Normal matches: turn the server-side whisper on for this match when the player wants the Oracle.
  useEffect(() => {
    if (!optional || !pref || !matchId || !live || sent.current === matchId) return;
    sent.current = matchId;
    void storyApi.whisper(matchId, true).then((r) => (r.ok ? refresh() : undefined));
  }, [optional, pref, matchId, live, refresh]);

  const toggle = useCallback(() => {
    if (!matchId) return;
    const next = !pref;
    setPref(next);
    void Storage.setItem(PREF_KEY, next ? "1" : "0").catch(() => undefined);
    sent.current = next ? matchId : null;
    void storyApi.whisper(matchId, next).then((r) => {
      if (!r.ok && next) onError(r.message ?? "The Oracle is silent at this table.");
      void refresh();
    });
  }, [matchId, pref, refresh, onError]);

  const spend = useCallback(() => {
    if (!matchId || busy) return;
    setBusy(true);
    void storyApi
      .whisper(matchId)
      .then((r) => {
        if (r.ok) {
          sfx("power");
          if (r.mine?.whisper) setSpent({ key, view: r.mine.whisper });
        } else {
          sfx("error");
          onError(r.message ?? "The Oracle would not whisper.");
        }
        return refresh();
      })
      .finally(() => setBusy(false));
  }, [matchId, busy, key, refresh, onError]);

  const whisper = mine?.whisper ?? (spent?.key === key ? spent.view : null);
  const hints: OracleState["hints"] = info ? info.hints : optional && pref ? "Oracle" : null;
  return { hints, whisper, whispersLeft: info?.whispersLeft ?? 0, optional, on: pref, busy, toggle, spend };
}

/** The Oracle switch for normal non-ranked matches. */
export function OracleToggle({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  return (
    <Pressable
      onPress={onToggle}
      accessibilityRole="switch"
      accessibilityState={{ checked: on }}
      accessibilityLabel={`Oracle's Whisper ${on ? "on" : "off"}`}
      hitSlop={6}
      style={[s.toggle, on ? { borderColor: "rgba(56,189,248,0.6)", backgroundColor: "rgba(56,189,248,0.2)" } : null]}
    >
      <Icon name="eye" size={14} color={on ? SKY : C.muted} />
      <Text style={[s.toggleText, { color: on ? SKY : C.muted }]}>Oracle {on ? "on" : "off"}</Text>
    </Pressable>
  );
}

/** The one-line Oracle bar; tapping it opens the full reading in a sheet (the table keeps its size). */
export function OracleWhisper({
  oracle,
  phase,
  roundIndex,
  myTarget,
  names,
}: {
  oracle: OracleState;
  phase: "TargetSelection" | "FingerSelection";
  roundIndex: number;
  myTarget?: number | null;
  names: Record<string, string>;
}) {
  const [open, setOpen] = useState(false);
  const { hints, whisper, whispersLeft } = oracle;
  if (!hints || hints === "None") return null;

  const opponents = whisper?.opponents ?? [];
  const rows = whisper?.level === "Full" ? (whisper.rows ?? []) : [];
  const best = bestRow(rows);
  const nameOf = (id?: string) => (id && names[id] ? names[id].replace(/ (the|of) .*$/, "") : "them");
  const firstForbidden = opponents.find((o) => o.forbiddenFinger !== undefined && o.forbiddenFinger !== null);
  const badge = hints === "Whisper" ? `Whisper · ${whispersLeft} left` : hints === "Oracle" ? "Full" : hints;
  const summary = firstForbidden
    ? `${nameOf(firstForbidden.playerId)} can't play ${firstForbidden.forbiddenFinger}${best && best.hitChance > 0 ? ` · lay ${best.myFinger}: ${pct(best.hitChance)}` : ""}`
    : hints === "Whisper" && !whisper
      ? `Call the Oracle for this round (${whispersLeft} left)`
      : roundIndex <= 1
        ? "Round 1: every finger is open"
        : "Listening…";

  return (
    <>
      <Pressable onPress={() => setOpen(true)} accessibilityRole="button" accessibilityLabel={`Oracle's Whisper: ${summary}. Open the reading.`} style={s.bar}>
        <View style={s.eye}>
          <Icon name="eye" size={16} color={C.ink} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Text style={s.title}>Oracle&apos;s Whisper</Text>
            <Text style={s.badge}>{badge.toUpperCase()}</Text>
          </View>
          <Text style={s.summary} numberOfLines={1}>
            {summary}
          </Text>
        </View>
        <Text style={{ color: C.cream, opacity: 0.7 }}>▾</Text>
      </Pressable>

      <Sheet open={open} onClose={() => setOpen(false)} title={<Text style={[s.title, { fontSize: 22 }]}>Oracle&apos;s Whisper</Text>}>
        <ScrollView style={{ maxHeight: 460 }} contentContainerStyle={{ gap: 8 }}>
          {!whisper ? (
            hints === "Whisper" ? (
              <View style={s.card}>
                <Text style={s.body}>
                  {phase === "FingerSelection"
                    ? "No free hints at this table. Spend a whisper to see their legal fingers and your odds for this round."
                    : "No free hints at this table. A whisper spent now lasts the whole round: what they can't play now, your odds once you lay fingers."}
                </Text>
                <Btn label={`Whisper (${whispersLeft} left)`} tone="blue" size="sm" icon="eye" busy={oracle.busy} disabled={whispersLeft <= 0} onPress={oracle.spend} />
              </View>
            ) : (
              <View style={s.card}>
                <Text style={s.body}>
                  {roundIndex <= 1 ? "Round 1: nobody has a last finger yet, so every finger from 0 to 5 is open. From round 2, whoever played a finger can't play it again." : "The Oracle is listening…"}
                </Text>
              </View>
            )
          ) : (
            <>
              {opponents.map((o) => (
                <View key={o.playerId} style={s.card}>
                  <Text style={s.body}>
                    <Text style={{ color: C.yellow }}>{nameOf(o.playerId)}</Text>
                    {o.forbiddenFinger !== undefined && o.forbiddenFinger !== null ? (
                      <>
                        {" can't play "}
                        <Text style={{ color: C.coral }}>{o.forbiddenFinger}</Text>
                        {" this round"}
                      </>
                    ) : (
                      " can play any finger this round"
                    )}
                    {o.target !== undefined && o.target !== null ? (
                      <Text style={{ color: C.muted }}>
                        {" · their number "}
                        <Text style={{ color: C.coral }}>{o.target}</Text>
                      </Text>
                    ) : null}
                  </Text>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }} accessibilityLabel={`Legal fingers: ${o.legalFingers.join(", ")}`}>
                    <Text style={s.small}>CAN LAY</Text>
                    {[0, 1, 2, 3, 4, 5].map((f) => {
                      const legal = o.legalFingers.includes(f);
                      return (
                        <View key={f} style={[s.dot, { backgroundColor: legal ? C.yellow : "rgba(240,93,78,0.2)" }]}>
                          <Text style={[s.dotText, { color: legal ? C.ink : C.coral, textDecorationLine: legal ? "none" : "line-through" }]}>{f}</Text>
                        </View>
                      );
                    })}
                  </View>
                </View>
              ))}

              {whisper.level === "Full" && rows.length > 0 && (
                <View style={{ gap: 4 }}>
                  <Text style={s.small}>YOUR ODDS{myTarget !== undefined && myTarget !== null ? ` FOR ${myTarget}` : ""}</Text>
                  {rows.map((r) => {
                    const isBest = best?.myFinger === r.myFinger && r.hitChance > 0;
                    const danger = r.handsOverChance > 0;
                    return (
                      <View key={r.myFinger} style={[s.row, isBest ? { borderColor: C.greenGlow, backgroundColor: "rgba(14,159,110,0.2)" } : danger ? { backgroundColor: "rgba(240,93,78,0.1)" } : null]}>
                        <View style={[s.dot, { backgroundColor: C.greenGlow, width: 28, height: 28 }]}>
                          <Text style={[s.dotText, { color: C.ink }]}>{r.myFinger}</Text>
                        </View>
                        <Text style={[s.small, { width: 70 }]}>
                          {r.neededOpponentFinger !== undefined && r.neededOpponentFinger !== null && r.neededOpponentFinger >= 0 && r.neededOpponentFinger <= 5
                            ? `NEED ${r.neededOpponentFinger}${r.neededIsLegal ? "" : " ✕"}`
                            : "IMPOSSIBLE"}
                        </Text>
                        <View style={s.track}>
                          <View style={[s.fill, { width: `${Math.round(r.hitChance * 100)}%` }]} />
                        </View>
                        <Text style={[s.pct, { color: r.hitChance > 0 ? C.greenGlow : C.muted }]}>{pct(r.hitChance)}</Text>
                        <Text style={[s.small, { width: 52, textAlign: "right", color: danger ? C.coral : isBest ? C.greenGlow : "rgba(46,211,143,0.7)" }]}>
                          {danger ? `⚠ ${pct(r.handsOverChance)}` : isBest ? "BEST" : "safe"}
                        </Text>
                      </View>
                    );
                  })}
                  <Text style={[s.body, { color: C.muted, fontSize: 12 }]}>
                    Your number = your fingers + theirs. ⚠ = that finger can hand {nameOf(rows.find((r) => r.handsOverChance > 0)?.handsOverTo)} their number. Odds assume they pick evenly among the fingers they can lay.
                  </Text>
                </View>
              )}
              {whisper.level === "Partial" && (
                <Text style={[s.body, { color: C.muted, fontSize: 12 }]}>The Oracle tells you what they can&apos;t play. Count the rest: your number minus your fingers is the finger they must lay.</Text>
              )}
            </>
          )}
        </ScrollView>
      </Sheet>
    </>
  );
}

const s = StyleSheet.create({
  toggle: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", borderRadius: 999, borderWidth: 1.5, borderColor: "rgba(255,255,255,0.15)", backgroundColor: "rgba(10,14,34,0.6)", paddingHorizontal: 12, minHeight: 34 },
  toggleText: { fontFamily: F.bodyBlack, fontSize: 13 },
  bar: { flexDirection: "row", alignItems: "center", gap: 8, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: "#16224f", borderWidth: 1.5, borderColor: "rgba(56,189,248,0.45)", minHeight: 48 },
  eye: { width: 28, height: 28, borderRadius: 14, backgroundColor: SKY, alignItems: "center", justifyContent: "center" },
  title: { fontFamily: F.heading, fontSize: 15, color: C.cream },
  badge: { fontFamily: F.bodyBlack, fontSize: 10, color: SKY, backgroundColor: "rgba(56,189,248,0.2)", borderRadius: 999, paddingHorizontal: 6, overflow: "hidden" },
  summary: { fontFamily: F.bodyBlack, fontSize: 12, color: "rgba(244,235,208,0.8)" },
  card: { gap: 6, borderRadius: 12, backgroundColor: "rgba(0,0,0,0.25)", padding: 10 },
  body: { fontFamily: F.bodyBlack, fontSize: 14, color: C.cream, lineHeight: 20 },
  small: { fontFamily: F.bodyBlack, fontSize: 11, color: C.muted },
  dot: { width: 24, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  dotText: { fontFamily: F.heading, fontSize: 14 },
  row: { flexDirection: "row", alignItems: "center", gap: 6, borderRadius: 10, borderWidth: 1.5, borderColor: "transparent", backgroundColor: "rgba(0,0,0,0.2)", paddingHorizontal: 6, paddingVertical: 4 },
  track: { flex: 1, height: 8, borderRadius: 4, backgroundColor: "rgba(0,0,0,0.5)", overflow: "hidden" },
  fill: { height: 8, borderRadius: 4, backgroundColor: C.greenGlow },
  pct: { width: 40, textAlign: "right", fontFamily: F.heading, fontSize: 14 },
});
