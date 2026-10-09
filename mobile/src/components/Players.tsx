import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { sound } from "@/lib/feedback";
import { ApiError } from "@/shared/http";
import { gameApi } from "@/shared/game-api";
import type { PresenceStatus, PresenceView } from "@/shared/types";
import { Avatar, Btn, Panel } from "@/ui/kit";
import { Icon } from "@/ui/Icon";
import { toast } from "@/ui/overlays";
import { C, F } from "@/ui/theme";

/** The web's components/Players.tsx: presence look, the player row and the challenge flow. */

export const STATUS_LOOK: Record<PresenceStatus, { label: string; dot: string }> = {
  Online: { label: "Online", dot: C.greenGlow },
  InMatch: { label: "In a match", dot: C.yellow },
  Spectating: { label: "Spectating", dot: "#38bdf8" },
  Offline: { label: "Offline", dot: "rgba(154,163,199,0.6)" },
};

export function PresenceAvatar({ p, size = 44 }: { p: PresenceView; size?: number }) {
  const look = STATUS_LOOK[p.status] ?? STATUS_LOOK.Offline;
  return (
    <View>
      <Avatar id={p.avatarId} size={size} isBot={p.isBot} ring={p.isBot ? C.bot : undefined} />
      <View style={[s.dot, { backgroundColor: look.dot }]} />
    </View>
  );
}

export function mergePresence(list: PresenceView[], p: PresenceView, keepOffline = true): PresenceView[] {
  const i = list.findIndex((x) => x.playerId === p.playerId);
  if (!keepOffline && p.status === "Offline") return i >= 0 ? list.filter((x) => x.playerId !== p.playerId) : list;
  if (i < 0) return [p, ...list];
  const next = list.slice();
  next[i] = p;
  return next;
}

/** Challenge someone: a bot starts the match at once; a person gets the challenge on their lobby (and a push if they're away). */
export function useChallenge() {
  const [sent, setSent] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  async function challenge(p: PresenceView) {
    setBusy(p.playerId);
    try {
      const r = await gameApi.invite({ toPlayerId: p.playerId, kind: "duel", scoreTarget: 5, useAuction: false });
      if (r.matchId) {
        router.push(`/match/${r.matchId}`);
        return;
      }
      setSent((x) => ({ ...x, [p.playerId]: "Challenge sent" }));
      toast(`Challenge sent to ${p.displayName}`, "good");
    } catch (e) {
      sound("dodge", 0.3);
      setSent((x) => ({ ...x, [p.playerId]: e instanceof ApiError ? e.message : "Could not challenge." }));
    } finally {
      setBusy(null);
    }
  }
  return { challenge, sent, busy };
}

export function PlayerRow({ p, me, onChallenge, note, busy }: { p: PresenceView; me?: string; onChallenge: (p: PresenceView) => void; note?: string; busy?: boolean }) {
  const look = STATUS_LOOK[p.status] ?? STATUS_LOOK.Offline;
  const watch = (p.status === "InMatch" || p.status === "Spectating") && p.matchId;
  return (
    <Panel flat style={[s.row, p.isBot && { backgroundColor: "rgba(74,26,140,0.75)" }]}>
      <PresenceAvatar p={p} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Text style={s.name} numberOfLines={1}>
            {p.playerId === me ? "You" : p.displayName}
          </Text>
          {p.isBot && (
            <View style={s.botChip}>
              <Icon name="robot" size={10} color="#e7b6ff" />
              <Text style={s.botText}>CHARACTER</Text>
            </View>
          )}
        </View>
        <Text style={s.meta} numberOfLines={1}>
          <Text style={{ color: look.dot }}>{p.isBot ? `Bot · ${p.botDifficulty ?? "Sharp"}` : look.label}</Text>
          {p.username ? ` · @${p.username}` : ""} · Lv {p.level} · {p.wins}W {p.losses}L
        </Text>
        {note && (
          <Text style={s.note} numberOfLines={1}>
            {note}
          </Text>
        )}
      </View>
      {watch && !p.isBot ? (
        <Btn label="Watch" icon="eye" tone="dark" size="sm" onPress={() => router.push(`/match/${p.matchId}`)} accessibilityLabel={`Watch ${p.displayName}`} />
      ) : (
        p.playerId !== me && <Btn label={busy ? "…" : p.isBot ? "Play" : "Challenge"} tone={p.isBot ? "coral" : "yellow"} size="sm" disabled={busy} onPress={() => onChallenge(p)} />
      )}
    </Panel>
  );
}

const s = StyleSheet.create({
  dot: { position: "absolute", right: -1, bottom: -1, width: 14, height: 14, borderRadius: 7, borderWidth: 2, borderColor: C.inkDeep },
  row: { flexDirection: "row", alignItems: "center", gap: 10, padding: 10 },
  name: { fontFamily: F.bodyBlack, fontSize: 14, color: C.cream, flexShrink: 1 },
  botChip: { flexDirection: "row", alignItems: "center", gap: 2, borderRadius: 999, backgroundColor: "#2a0b5c", paddingHorizontal: 6, borderWidth: 1, borderColor: C.bot },
  botText: { fontFamily: F.bodyBlack, fontSize: 9, color: "#e7b6ff", letterSpacing: 1 },
  meta: { fontFamily: F.body, fontSize: 11, color: C.muted },
  note: { fontFamily: F.bodyBlack, fontSize: 11, color: C.greenGlow },
});
