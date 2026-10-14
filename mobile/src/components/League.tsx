import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import { Fragment, useEffect, useState } from "react";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import Svg, { Circle, ClipPath, Defs, G, LinearGradient as SvgGradient, Path, Rect, Stop } from "react-native-svg";
import { useCached } from "@/lib/cache";
import { gameApi, type LeagueRow, type LeagueView } from "@/shared/game-api";
import { useSession } from "@/shared/session";
import { Avatar, Btn, Coin } from "@/ui/kit";
import { C, F } from "@/ui/theme";

/** Bronze, Silver, Gold, Diamond, Crown: [light, deep]. */
const LEAGUE_COLORS: [string, string][] = [
  ["#f0b27a", "#8a4f22"],
  ["#eef2f6", "#7d8794"],
  ["#ffe08a", "#b9831a"],
  ["#a9ecff", "#2b7fb8"],
  ["#f5c443", "#b9831a"],
];
const NAMES = ["Bronze", "Silver", "Gold", "Diamond", "Crown"];

/** Lagos Life's brand (the web's LagosLifeBrand.tsx): gold crown, green gem, green-white-green band, on its near-black. */
const LL = { ink: "#151311", inkSoft: "#221e1a", gold: "#f5c443", goldDeep: "#b9831a", cream: "#fdf3dc", green: "#109a5c", mint: "#2fc28a" } as const;

/** "2d 4h", "5h 12m", "9m": time left until `endsAt`. */
function timeLeft(endsAt: string, now: number): string {
  const ms = Math.max(0, new Date(endsAt).getTime() - now);
  const m = Math.floor(ms / 60_000);
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  return d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m % 60}m` : `${m % 60}m`;
}

function useNow(everyMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}

/** This week's league (GET /leagues), kept for offline and refreshed every minute while shown. */
/** Opens the Lagos Life link from the server, but only an https link to Lagos Life itself (never another scheme or site). */
function openLagosLife(url: string) {
  try {
    const u = new URL(url);
    if (u.protocol === "https:" && (u.hostname === "lagoslife.app" || u.hostname.endsWith(".lagoslife.app"))) void Linking.openURL(u.toString());
  } catch {
    /* not a link */
  }
}

export function useLeague() {
  const player = useSession((x) => x.player);
  return useCached<LeagueView>(player ? `league:${player.id}` : null, () => gameApi.leagues(), [], 60_000);
}

/** Lagos Life's crown mark. */
export function LagosLifeMark({ size = 24 }: { size?: number }) {
  return (
    <Svg width={size} height={size * 0.8} viewBox="0 0 100 80" accessibilityLabel="Lagos Life">
      <Path d="M14 58 L18 24 L36 42 L50 16 L64 42 L82 24 L86 58 Z" fill={LL.gold} stroke={LL.goldDeep} strokeWidth={4} strokeLinejoin="round" />
      <Path d="M50 30 L57 39 L50 48 L43 39 Z" fill={LL.mint} />
      <Rect x={12} y={56} width={76} height={17} rx={6} fill={LL.green} />
      <Rect x={40} y={56} width={20} height={17} fill="#ffffff" />
      {[
        [18, 21],
        [50, 13],
        [82, 21],
      ].map(([cx, cy]) => (
        <Circle key={cx} cx={cx} cy={cy} r={7} fill={LL.cream} stroke={LL.goldDeep} strokeWidth={3} />
      ))}
    </Svg>
  );
}

/** A league's shield: its metal, the green-white-green band across it, and the crown on the Crown League. */
export function LeagueBadge({ tier, size = 48, dim = false }: { tier: number; size?: number; dim?: boolean }) {
  const t = Math.max(0, Math.min(4, tier));
  const [light, deep] = LEAGUE_COLORS[t];
  const id = `lg${t}_${size}`;
  const shield = "M50 8 L90 22 V54 C90 78 72 94 50 104 C28 94 10 78 10 54 V22 Z";
  return (
    <View style={{ opacity: dim ? 0.35 : 1 }} accessibilityLabel={`${NAMES[t]} League`}>
      <Svg width={size} height={size * 1.1} viewBox="0 0 100 110">
        <Defs>
          <SvgGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={light} />
            <Stop offset="1" stopColor={deep} />
          </SvgGradient>
          <ClipPath id={`${id}c`}>
            <Path d={shield} />
          </ClipPath>
        </Defs>
        <Path d={shield} fill={`url(#${id})`} stroke={deep} strokeWidth={5} strokeLinejoin="round" />
        <Path d="M50 18 L80 29 V54 C80 72 67 85 50 93 C33 85 20 72 20 54 V29 Z" fill="rgba(0,0,0,0.18)" />
        <G clipPath={`url(#${id}c)`}>
          <Rect x={0} y={66} width={100} height={14} fill={LL.green} />
          <Rect x={40} y={66} width={20} height={14} fill="#fff" />
        </G>
        {t >= 4 ? (
          <G transform="translate(22 24) scale(.56)">
            <Path d="M14 58 L18 24 L36 42 L50 16 L64 42 L82 24 L86 58 Z" fill={LL.cream} stroke={LL.goldDeep} strokeWidth={5} strokeLinejoin="round" />
            <Path d="M50 30 L57 39 L50 48 L43 39 Z" fill={LL.mint} />
          </G>
        ) : (
          Array.from({ length: t + 1 }, (_, i) => {
            const x = 50 + (i - t / 2) * 15;
            return <Path key={i} d={`M${x} 34 l5 9 l-5 9 l-5 -9 z`} fill="#fff" stroke={deep} strokeWidth={2} />;
          })
        )}
      </Svg>
    </View>
  );
}

/** Home: your league this week in one line, opening the league screen. */
export function LeagueCard() {
  const league = useLeague();
  const now = useNow();
  const view = league.data;
  if (!view) return null;
  const me = view.me;
  const size = view.group?.length ?? 0;
  return (
    <Pressable onPress={() => router.push("/league")} accessibilityRole="button" accessibilityLabel={`${view.league} League`}>
      <LinearGradient colors={["#232c66", "#121735"]} style={s.card}>
        <LeagueBadge tier={view.tier} size={50} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={s.eyebrow} numberOfLines={1}>
            WEEKLY LEAGUE · {timeLeft(view.endsAt, now).toUpperCase()} LEFT
          </Text>
          <Text style={[s.cardTitle, { color: LEAGUE_COLORS[view.tier][0] }]} numberOfLines={1}>
            {view.league} League
          </Text>
          <Text style={s.cardSub} numberOfLines={1}>
            {me
              ? me.zone === "up"
                ? `#${me.rank} of ${size} · in the promotion zone!`
                : me.zone === "down"
                  ? `#${me.rank} of ${size} · danger zone, climb out`
                  : `#${me.rank} of ${size} · ${me.points.toLocaleString()} RP`
              : view.canJoin
                ? "Win prizes when you play from Lagos Life"
                : "Create a free account to play in the leagues"}
          </Text>
        </View>
        {me ? (
          <View style={[s.rankBox, { backgroundColor: me.zone === "up" ? "rgba(47,194,138,0.2)" : me.zone === "down" ? "rgba(255,90,90,0.18)" : "rgba(0,0,0,0.35)" }]}>
            <Text style={[s.rankText, { color: me.zone === "up" ? LL.mint : me.zone === "down" ? "#ff7b7b" : C.yellow }]}>#{me.rank}</Text>
          </View>
        ) : (
          <Text style={[s.rankText, { color: C.yellow, fontSize: 26 }]}>›</Text>
        )}
      </LinearGradient>
    </Pressable>
  );
}

/** The league's coins are paid to Lagos Life players: where to play for them. */
export function LagosLifeInvite({ url, top }: { url: string; top: number }) {
  return (
    <LinearGradient colors={[LL.inkSoft, LL.ink]} style={s.invite}>
      <View style={s.band}>
        <View style={{ flex: 38, backgroundColor: LL.green }} />
        <View style={{ flex: 24, backgroundColor: "#fff" }} />
        <View style={{ flex: 38, backgroundColor: LL.green }} />
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 12 }}>
        <LagosLifeMark size={40} />
        <View style={{ flex: 1 }}>
          <Text style={[s.cardTitle, { color: LL.gold, fontSize: 16 }]}>Want the coins? Play from Lagos Life</Text>
          <Text style={s.inviteText}>The top 3 of every group win up to {top.toLocaleString()} coins when they play the league from Lagos Life&apos;s Games app.</Text>
        </View>
      </View>
      <Pressable onPress={() => void openLagosLife(url)} accessibilityRole="link" style={({ pressed }) => [s.inviteBtn, pressed && { opacity: 0.85 }]}>
        <Text style={s.inviteBtnText}>Play in Lagos Life ↗</Text>
      </Pressable>
    </LinearGradient>
  );
}

function Row({ r, tier }: { r: LeagueRow; tier: number }) {
  return (
    <View
      style={[
        s.row,
        { backgroundColor: r.isMe ? "rgba(245,196,67,0.18)" : r.zone === "up" ? "rgba(47,194,138,0.1)" : r.zone === "down" ? "rgba(255,90,90,0.09)" : "rgba(0,0,0,0.25)" },
        r.isMe && { borderWidth: 2, borderColor: LL.gold },
      ]}
    >
      <Text style={[s.rowRank, { color: r.rank <= 3 ? LEAGUE_COLORS[tier][0] : "rgba(253,243,220,0.75)" }]}>{r.rank}</Text>
      <Avatar id={r.avatarId} size={30} />
      <Text style={s.rowName} numberOfLines={1}>
        {r.isMe ? "You" : r.displayName}
      </Text>
      {r.lagosLife && <LagosLifeMark size={14} />}
      {r.zone === "up" && <Text style={[s.zone, { color: LL.mint }]}>▲</Text>}
      {r.zone === "down" && <Text style={[s.zone, { color: "#ff7b7b" }]}>▼</Text>}
      <Text style={s.rowPoints}>{r.points.toLocaleString()}</Text>
    </View>
  );
}

/** The league screen: the ladder, the clock, the prizes (and where to win them), your group with its up and down zones. */
export function LeagueBoard({ view }: { view: LeagueView }) {
  const now = useNow();
  const group = view.group ?? [];
  const prizes = view.tiers[view.tier]?.prizes ?? [];
  const lastUp = group.filter((r) => r.zone === "up").at(-1)?.rank ?? 0;
  const firstDown = group.find((r) => r.zone === "down")?.rank ?? Infinity;
  const top = view.tiers[view.tiers.length - 1]?.prizes[0] ?? 0;
  return (
    <View style={{ gap: 12 }}>
      {view.last && (
        <LinearGradient
          colors={view.last.outcome === "up" ? [LL.green, "#0b6e42"] : view.last.outcome === "down" ? ["#7a2a2a", "#4a1c1c"] : ["rgba(0,0,0,0.35)", "rgba(0,0,0,0.35)"]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={s.last}
        >
          <LeagueBadge tier={view.last.newTier} size={38} />
          <View style={{ flex: 1 }}>
            <Text style={[s.cardTitle, { color: "#fff", fontSize: 16 }]}>
              {view.last.outcome === "up" ? `Promoted to ${view.last.newLeague}!` : view.last.outcome === "down" ? `Down to ${view.last.newLeague}` : `You stayed in ${view.last.league}`}
            </Text>
            <Text style={s.inviteText}>
              Last week: #{view.last.rank} of {view.last.size} in {view.last.league}
              {view.last.prizeCoins > 0 ? ` · +${view.last.prizeCoins.toLocaleString()} coins` : ""}
            </Text>
            {view.last.missedPrizeCoins > 0 && <Text style={[s.inviteText, { color: LL.gold }]}>From Lagos Life that finish wins {view.last.missedPrizeCoins.toLocaleString()} coins</Text>}
          </View>
        </LinearGradient>
      )}

      <LinearGradient colors={["#232c66", "#121735"]} style={s.panel}>
        <View style={s.ladder}>
          {view.tiers.map((t) => (
            <View key={t.tier} style={{ alignItems: "center" }}>
              <LeagueBadge tier={t.tier} size={t.tier === view.tier ? 48 : 32} dim={t.tier > view.tier} />
              <Text style={[s.ladderName, { color: t.tier === view.tier ? LEAGUE_COLORS[t.tier][0] : "rgba(253,243,220,0.5)" }]}>{t.name.toUpperCase()}</Text>
            </View>
          ))}
        </View>
        <Text style={[s.leagueTitle, { color: LEAGUE_COLORS[view.tier][0] }]}>{view.league} League</Text>
        <Text style={s.muted}>Ends Sunday midnight, Lagos time</Text>
        <View style={s.stats}>
          <View style={s.stat}>
            <Text style={[s.statValue, { color: LL.gold }]}>{timeLeft(view.endsAt, now)}</Text>
            <Text style={s.statLabel}>LEFT</Text>
          </View>
          <View style={s.stat}>
            <Text style={[s.statValue, { color: view.me?.zone === "up" ? LL.mint : view.me?.zone === "down" ? "#ff7b7b" : C.cream }]}>{view.me ? `#${view.me.rank}` : "—"}</Text>
            <Text style={s.statLabel}>{view.me ? `OF ${group.length}` : "NOT IN YET"}</Text>
          </View>
          <View style={s.stat}>
            <Text style={[s.statValue, { color: LL.mint }]}>{(view.me?.points ?? 0).toLocaleString()}</Text>
            <Text style={s.statLabel}>RP THIS WEEK</Text>
          </View>
        </View>
        <View style={s.prizes}>
          {prizes.map((coins, i) => (
            <View key={i} style={s.prize}>
              <Text style={{ fontSize: 13 }}>{["🥇", "🥈", "🥉"][i]}</Text>
              <Coin size={16} />
              <Text style={s.prizeText}>{coins.toLocaleString()}</Text>
            </View>
          ))}
        </View>
        {!view.prizeEligible && <Text style={[s.muted, { marginTop: 4 }]}>Prizes go to players in Lagos Life</Text>}
      </LinearGradient>

      {!view.prizeEligible && view.canJoin && <LagosLifeInvite url={view.lagosLifeUrl} top={top} />}

      <LinearGradient colors={["#232c66", "#121735"]} style={[s.panel, { padding: 8 }]}>
        {group.length === 0 ? (
          <View style={{ alignItems: "center", padding: 12, gap: 6 }}>
            <LeagueBadge tier={view.tier} size={54} />
            {view.canJoin ? (
              <>
                <Text style={[s.cardTitle, { fontSize: 18 }]}>Join this week&apos;s {view.league} group</Text>
                <Text style={[s.inviteText, { textAlign: "center" }]}>Your first Round Points this week (a match against people) put you in a group of {view.groupSize}.</Text>
                <Btn label="Play people now" tone="yellow" style={{ alignSelf: "stretch", marginTop: 6 }} onPress={() => router.push("/play")} />
              </>
            ) : (
              <>
                <Text style={[s.cardTitle, { fontSize: 18 }]}>Leagues need an account</Text>
                <Text style={[s.inviteText, { textAlign: "center" }]}>Create a free account and your wins against people count here.</Text>
                <Btn label="Create a free account" tone="yellow" style={{ alignSelf: "stretch", marginTop: 6 }} onPress={() => router.push("/login")} />
              </>
            )}
          </View>
        ) : (
          <View style={{ gap: 4 }}>
            {group.map((r) => (
              <Fragment key={r.playerId}>
                {r.rank === lastUp + 1 && lastUp > 0 && view.tier < 4 && (
                  <Text style={[s.divider, { color: LL.mint }]}>▲ MOVE UP TO {NAMES[view.tier + 1].toUpperCase()}</Text>
                )}
                {r.rank === firstDown && <Text style={[s.divider, { color: "#ff7b7b" }]}>▼ DROP TO {NAMES[view.tier - 1].toUpperCase()}</Text>}
                <Row r={r} tier={view.tier} />
              </Fragment>
            ))}
          </View>
        )}
      </LinearGradient>

      <Text style={[s.muted, { paddingHorizontal: 8 }]}>
        Groups of {view.groupSize}, ranked by Round Points from matches against people. Players from the app, the web and Lagos Life share the groups. On
        Sunday night the top {view.promoteTop} move up and the bottom {view.relegateBottom} drop down; the top 3 win coins when they play from Lagos Life.
        Skip a week and you keep your league.
      </Text>
    </View>
  );
}

const s = StyleSheet.create({
  card: { flexDirection: "row", alignItems: "center", gap: 12, borderRadius: 22, padding: 12, borderWidth: 2, borderColor: C.yellow },
  eyebrow: { fontFamily: F.bodyBlack, fontSize: 10, letterSpacing: 1.5, color: C.greenGlow },
  cardTitle: { fontFamily: F.heading, fontSize: 18, color: C.cream },
  cardSub: { fontFamily: F.bodyBlack, fontSize: 11, color: C.muted },
  rankBox: { minWidth: 44, height: 44, borderRadius: 14, alignItems: "center", justifyContent: "center", paddingHorizontal: 6 },
  rankText: { fontFamily: F.heading, fontSize: 20 },
  invite: { borderRadius: 22, overflow: "hidden", borderWidth: 2, borderColor: LL.gold },
  band: { flexDirection: "row", height: 6 },
  inviteText: { fontFamily: F.bodyBlack, fontSize: 11, color: "rgba(253,243,220,0.8)", marginTop: 2 },
  inviteBtn: { marginHorizontal: 12, marginBottom: 12, minHeight: 44, paddingVertical: 6, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: LL.green, borderBottomWidth: 4, borderBottomColor: "#0b6e42" },
  inviteBtnText: { fontFamily: F.heading, fontSize: 16, color: "#fff" },
  last: { flexDirection: "row", alignItems: "center", gap: 12, borderRadius: 22, padding: 12 },
  panel: { borderRadius: 22, padding: 12, borderWidth: 2, borderColor: C.yellow },
  ladder: { flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", paddingHorizontal: 4 },
  ladderName: { fontFamily: F.bodyBlack, fontSize: 9, letterSpacing: 1, marginTop: 2 },
  leagueTitle: { fontFamily: F.title, fontSize: 28, textAlign: "center", marginTop: 10 },
  muted: { fontFamily: F.bodyBlack, fontSize: 11, color: C.muted, textAlign: "center" },
  stats: { flexDirection: "row", gap: 8, marginTop: 10 },
  stat: { flex: 1, alignItems: "center", borderRadius: 14, padding: 8, backgroundColor: "rgba(0,0,0,0.35)" },
  statValue: { fontFamily: F.heading, fontSize: 18 },
  statLabel: { fontFamily: F.bodyBlack, fontSize: 9, letterSpacing: 1, color: C.muted },
  prizes: { flexDirection: "row", justifyContent: "center", gap: 8, marginTop: 10 },
  prize: { flexDirection: "row", alignItems: "center", gap: 4, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, backgroundColor: "rgba(245,196,67,0.14)" },
  prizeText: { fontFamily: F.bodyBlack, fontSize: 12, color: LL.gold },
  row: { flexDirection: "row", alignItems: "center", gap: 8, borderRadius: 14, paddingHorizontal: 8, paddingVertical: 6 },
  rowRank: { fontFamily: F.heading, fontSize: 16, width: 26, textAlign: "center" },
  rowName: { flex: 1, fontFamily: F.bodyBlack, fontSize: 13, color: C.cream },
  zone: { fontFamily: F.bodyBlack, fontSize: 12 },
  rowPoints: { fontFamily: F.bodyBlack, fontSize: 12, color: LL.gold, width: 60, textAlign: "right" },
  divider: { fontFamily: F.bodyBlack, fontSize: 9, letterSpacing: 1, textAlign: "center", marginVertical: 4 },
});
