import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, Share, StyleSheet, Text, View } from "react-native";
import { sfx, sound } from "@/lib/sound";
import type { DuelView, MatchPlayerView, MatchView, RoundResultView } from "@/shared/types";
import { Avatar, Btn, Coin, Eyebrow, Panel, Star, Title } from "@/ui/kit";
import { C, F } from "@/ui/theme";
import { copy, Hand } from "./Parts";

const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;

/** How long the win sting (assets/sfx/web/win.wav) plays, so the winner's song waits for it. */
const WIN_STING_MS = 2700;

/** The web's ResultScreen: your avatar and the verdict, the score, rewards, and rematch / home / challenge / share. */

export function ResultScreen({ match, me, onRematch }: { match: MatchView; me: string; onRematch: () => Promise<string | null> }) {
  const result = match.result!;
  const won = result.winners.includes(me);
  const drawn = result.outcome === "Drawn";
  const rewards = result.rewards[me];
  const self = match.players.find((p) => p.playerId === me);
  const others = match.players.filter((p) => p.playerId !== me);
  const [waiting, setWaiting] = useState(false);
  const [open, setOpen] = useState(false);
  const standings = result.standings ?? [];
  const elim = match.format === "Elimination" && standings.length > 0;
  const myPlace = standings.indexOf(me) + 1;
  const lastPlace = elim && myPlace === standings.length;
  const myDuel = result.duels?.find((d) => d.defenderId === me);
  const title = won ? copy.youWin : drawn ? copy.draw : elim && !lastPlace && myPlace > 0 ? `${ordinal(myPlace)} place` : copy.youLose;
  const subtitle = result.abandonedBy
    ? result.abandonedBy === me
      ? "You left the match."
      : "Your opponent left the match."
    : elim
      ? won
        ? `First out of ${standings.length}. The slaps were yours to give.`
        : myDuel
          ? myDuel.outcome === "Dodged" || myDuel.outcome === "NoSlap"
            ? "You dodged the champion's slap!"
            : "The champion's slap found you."
          : lastPlace
            ? "Last one at the table."
            : `Escaped in place ${myPlace} of ${standings.length}.`
      : won
        ? "Another round, another victory!"
        : drawn
          ? "Nobody hit the total this time."
          : copy.betterLuck;

  // One thing at a time: the table music stops, the win (or lose) sting plays on its own, and only once it has finished does the
  // winner's song start (the duel restarts the chant as it closes, which used to play under the sting and then clash with the finale).
  useEffect(() => {
    sound.setTrack(null);
    const t = setTimeout(() => sfx(won ? "win" : "lose"), 250);
    const m = won ? setTimeout(() => sound.setTrack("finale"), 250 + WIN_STING_MS) : null;
    return () => {
      clearTimeout(t);
      if (m) clearTimeout(m);
    };
  }, [won]);

  const coins = rewards ? rewards.gameCoins - rewards.auctionSpent + rewards.auctionRefunded : 0;
  const tone = won ? C.yellow : drawn ? C.muted : C.coral;
  const rematchId = match.rematchMatchId;

  return (
    <View style={{ gap: 12 }}>
      <View style={{ alignItems: "center" }}>
        {won && <Text style={{ fontSize: 30, marginBottom: -6 }}>👑</Text>}
        <Avatar id={self?.avatarId} size={104} ring={tone} />
        <Title size={36} tone={won ? "gold" : drawn ? "cream" : "coral"} style={{ marginTop: 8, textAlign: "center" }}>
          {title}
        </Title>
        <Text style={s.subtitle}>{subtitle.toUpperCase()}</Text>
      </View>

      {elim ? (
        <EliminationBoard match={match} me={me} />
      ) : (
        <Panel style={s.score}>
          <Side name="You" p={self} winner={won} />
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Title size={38} tone={won ? "gold" : "cream"}>
              {self?.score ?? 0}
            </Title>
            <Text style={{ fontFamily: F.bodyBlack, fontSize: 18, color: "rgba(244,235,208,0.5)" }}>–</Text>
            <Title size={38} tone={!won && !drawn ? "gold" : "cream"}>
              {others.map((o) => o.score).join("–")}
            </Title>
          </View>
          {others[0] && <Side name={others[0].displayName} p={others[0]} winner={result.winners.includes(others[0].playerId)} right />}
        </Panel>
      )}

      {rewards && (
        <View style={{ flexDirection: "row", gap: 8 }}>
          <Stat label="Points" value={`${rewards.roundPoints >= 0 ? "+" : ""}${rewards.roundPoints}`} icon={<Star size={16} />} />
          <Stat label="Coins" value={`${coins >= 0 ? "+" : "−"}${Math.abs(coins)}`} icon={<Coin size={16} />} bad={coins < 0} />
          <Stat label="Streak" value={`${rewards.winStreak}`} icon={<Text>🔥</Text>} />
        </View>
      )}
      {rewards && rewards.lines.length > 0 && (
        <Pressable onPress={() => setOpen((o) => !o)} style={s.details} accessibilityRole="button">
          <Text style={s.detailsHead}>{open ? "▾" : "▸"} See what you earned</Text>
          {open && (
            <View style={{ gap: 4, marginTop: 6 }}>
              {rewards.lines.map((l, i) => (
                <View key={i} style={s.line}>
                  <Text style={s.lineLabel}>{l.label}</Text>
                  <Text style={[s.lineValue, l.amount < 0 && { color: C.coral }]}>
                    {l.amount < 0 ? `−${Math.abs(l.amount)}` : `+${l.amount}`} {l.currency === "RoundPoints" ? "pts" : "coins"}
                  </Text>
                </View>
              ))}
              {rewards.auctionSpent > 0 && (
                <View style={s.line}>
                  <Text style={s.lineLabel}>Reservation charged</Text>
                  <Text style={[s.lineValue, { color: C.coral }]}>−{rewards.auctionSpent} coins</Text>
                </View>
              )}
              {rewards.auctionRefunded > 0 && (
                <View style={s.line}>
                  <Text style={s.lineLabel}>Reservation refund</Text>
                  <Text style={[s.lineValue, { color: C.greenGlow }]}>+{rewards.auctionRefunded} coins</Text>
                </View>
              )}
            </View>
          )}
        </Pressable>
      )}

      {rematchId ? (
        <Btn label="Rematch ready: jump in" icon="refresh" tone="yellow" size="xl" onPress={() => router.replace(`/match/${rematchId}`)} />
      ) : (
        <Btn
          label={waiting ? "Waiting for opponent…" : "Rematch"}
          icon="refresh"
          tone="yellow"
          size="xl"
          busy={waiting}
          onPress={async () => {
            setWaiting(true);
            const id = await onRematch().catch(() => null);
            if (id) router.replace(`/match/${id}`);
          }}
        />
      )}
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Btn label="Home" icon="home" tone="blue" size="sm" style={{ flex: 1 }} onPress={() => router.dismissTo("/")} />
        <Btn label="Challenge" icon="users" size="sm" style={{ flex: 1 }} onPress={() => router.replace("/challenge")} />
        <Btn
          label="Share"
          icon="share"
          tone="coral"
          size="sm"
          style={{ flex: 1 }}
          onPress={() =>
            void Share.share({ message: `${won ? "I don win" : "I played"} After Round 1: ${self?.score ?? 0}–${others.map((o) => o.score).join("/")}. Same hands. Bigger vibes. https://afterround1.tech` }).catch(() => undefined)
          }
        />
      </View>
      {match.rematchRequestedBy.length > 0 && !rematchId && (
        <Text style={s.muted}>Rematch requested by {match.rematchRequestedBy.map((id) => (id === me ? "you" : match.players.find((p) => p.playerId === id)?.displayName)).join(", ")}.</Text>
      )}
    </View>
  );
}

function Side({ name, p, winner, right = false }: { name: string; p?: MatchPlayerView; winner: boolean; right?: boolean }) {
  return (
    <View style={{ alignItems: "center", width: 80, gap: 2 }}>
      <Avatar id={p?.avatarId} size={44} isBot={p?.isBot} ring={winner ? C.yellow : "#3a4166"} />
      <Text style={[s.sideName, right && { textAlign: "right" }]} numberOfLines={1}>
        {name}
      </Text>
      {winner && <Text style={s.winner}>WINNER</Text>}
    </View>
  );
}

function Stat({ label, value, icon, bad = false }: { label: string; value: string; icon: React.ReactNode; bad?: boolean }) {
  return (
    <View style={s.stat}>
      <Text style={s.statLabel}>{label.toUpperCase()}</Text>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        {icon}
        <Text style={[s.statValue, bad && { color: C.coral }]}>{value}</Text>
      </View>
    </View>
  );
}

function duelLine(d: DuelView | undefined): { text: string; color: string } {
  if (!d || !d.outcome) return { text: "No slap", color: C.muted };
  const coins = d.coins ? ` · −${d.coins} coins` : d.stakes ? "" : " · practice";
  if (d.outcome === "Hit") return { text: `Slapped (${d.slapper?.rating ?? "Hit"})${coins}`, color: C.coral };
  if (d.outcome === "Glancing") return { text: `Glancing slap${coins}`, color: C.yellow };
  if (d.outcome === "Dodged") return { text: "Dodged the slap!", color: "#38bdf8" };
  return { text: "Champion froze · no slap", color: C.greenGlow };
}

function EliminationBoard({ match, me }: { match: MatchView; me: string }) {
  const result = match.result!;
  const standings = result.standings ?? [];
  const duels = result.duels ?? [];
  const landed = duels.filter((d) => d.outcome === "Hit" || d.outcome === "Glancing").length;
  return (
    <Panel style={{ gap: 6 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <Eyebrow>Final standings</Eyebrow>
        {duels.length > 0 && (
          <Text style={s.muted}>
            👋 {landed}/{duels.length} slaps landed · {match.slapDuel === "Stakes" ? "Stakes" : "Practice"}
          </Text>
        )}
      </View>
      {standings.map((id, i) => {
        const p = match.players.find((x) => x.playerId === id);
        const d = duels.find((x) => x.defenderId === id);
        const line = i === 0 ? { text: duels.length ? `Champion · gave ${duels.length} slap${duels.length === 1 ? "" : "s"}` : "Champion · first out", color: C.yellow } : duels.length ? duelLine(d) : { text: i === standings.length - 1 ? "Last at the table" : "Escaped", color: C.muted };
        return (
          <View key={id} style={[s.standing, id === me && { backgroundColor: "rgba(14,159,110,0.25)", borderWidth: 1.5, borderColor: C.greenGlow }]}>
            <View style={[s.place, i === 0 ? { backgroundColor: C.yellow } : i === standings.length - 1 ? { backgroundColor: C.coral } : null]}>
              <Text style={[s.placeText, (i === 0 || i === standings.length - 1) && { color: C.ink }]}>{i + 1}</Text>
            </View>
            <Avatar id={p?.avatarId} size={34} isBot={p?.isBot} ring={i === 0 ? C.yellow : undefined} />
            <View style={{ flex: 1 }}>
              <Text style={s.sideName} numberOfLines={1}>
                {id === me ? "You" : p?.displayName}
                {p?.isBot ? " · bot" : ""}
              </Text>
              <Text style={[s.muted, { color: line.color, textAlign: "left" }]} numberOfLines={1}>
                {line.text}
              </Text>
            </View>
            {i === 0 && <Text style={{ fontSize: 20 }}>👑</Text>}
          </View>
        );
      })}
    </Panel>
  );
}

/** The flat reveal (used when the 3D table can't run): the hands, the total and who hit. */
export function RevealBoard({ result, players, me }: { result: RoundResultView; players: MatchPlayerView[]; me: string }) {
  return (
    <View style={{ gap: 10, paddingVertical: 10 }}>
      <View style={{ alignItems: "center" }}>
        <Text style={s.statLabel}>TOTAL</Text>
        <Title size={56} tone="gold">
          {result.rawTotal}
        </Title>
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, justifyContent: "center" }}>
        {result.players.map((p) => {
          const pl = players.find((x) => x.playerId === p.playerId);
          return (
            <View key={p.playerId} style={[s.revealCard, p.hit && { borderColor: C.greenGlow }]}>
              <Hand fingers={p.fingerValue} skin={pl?.handSkin} size={56} dim={!p.hit && result.winners.length > 0} />
              <Text style={s.sideName} numberOfLines={1}>
                {p.playerId === me ? "You" : pl?.displayName}
              </Text>
              <Text style={s.muted}>
                Target {p.target} · laid {p.fingerValue}
              </Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  subtitle: { fontFamily: F.bodyBlack, fontSize: 11, letterSpacing: 2, color: "rgba(244,235,208,0.75)", textAlign: "center", marginTop: 4 },
  score: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  sideName: { fontFamily: F.bodyBlack, fontSize: 13, color: C.cream },
  winner: { fontFamily: F.bodyBlack, fontSize: 9, color: C.yellow },
  stat: { flex: 1, alignItems: "center", borderRadius: 16, backgroundColor: "rgba(10,14,34,0.6)", paddingVertical: 8 },
  statLabel: { fontFamily: F.bodyBlack, fontSize: 10, letterSpacing: 2, color: C.muted },
  statValue: { fontFamily: F.heading, fontSize: 20, color: C.yellow },
  details: { borderRadius: 16, backgroundColor: "rgba(10,14,34,0.5)", padding: 10 },
  detailsHead: { fontFamily: F.bodyBlack, fontSize: 12, color: "rgba(244,235,208,0.8)" },
  line: { flexDirection: "row", justifyContent: "space-between" },
  lineLabel: { fontFamily: F.bodyBlack, fontSize: 12, color: "rgba(244,235,208,0.85)" },
  lineValue: { fontFamily: F.bodyBlack, fontSize: 12, color: C.yellow },
  muted: { fontFamily: F.body, fontSize: 11, color: C.muted, textAlign: "center" },
  standing: { flexDirection: "row", alignItems: "center", gap: 8, borderRadius: 16, backgroundColor: "rgba(10,14,34,0.55)", padding: 6 },
  place: { width: 30, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center", backgroundColor: C.inkSoft },
  placeText: { fontFamily: F.heading, fontSize: 16, color: C.cream },
  revealCard: { width: "46%", alignItems: "center", gap: 2, borderRadius: 16, backgroundColor: "rgba(10,14,34,0.6)", padding: 8, borderWidth: 2, borderColor: "transparent" },
});
