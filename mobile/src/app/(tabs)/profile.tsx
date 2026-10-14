import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { GUEST_DISCLAIMER } from "@/components/username";
import { useCached } from "@/lib/cache";
import { history as localHistory } from "@/lib/offline";
import { api } from "@/shared/api";
import { skinOf } from "@/shared/assets";
import { PictureChooser } from "@/components/AvatarPicker";
import { logout } from "@/shared/http";
import { isGuestSession, useSession } from "@/shared/session";
import type { DailyRewardStatus, LedgerEntry, MatchHistoryItem } from "@/shared/types";
import { LevelRing, TopBar } from "@/ui/chrome";
import { hands } from "@/ui/hands";
import { Avatar, Body, Btn, Coin, Eyebrow, Heading, IconBtn, Img, Panel, Star, Title, XpBar } from "@/ui/kit";
import { openSettings } from "@/ui/menu";
import { Icon } from "@/ui/Icon";
import { Page } from "@/ui/Page";
import { Sheet, toast } from "@/ui/overlays";
import { C, F } from "@/ui/theme";

/** Profile (the web's app/profile/page.tsx). */
export default function Profile() {
  const { player, balance, setPlayer, account } = useSession();
  const guest = useSession(isGuestSession);
  const id = player?.id;
  const [choosing, setChoosing] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [leave, setLeave] = useState(false);
  const ledger = useCached<LedgerEntry[]>(id ? `${id}:ledger` : null, () => api.ledger(), [id]);
  const matches = useCached<MatchHistoryItem[]>(id ? `${id}:history` : null, () => api.matchHistory(10), [id]);
  const daily = useCached<DailyRewardStatus>(id ? `${id}:daily` : null, () => api.daily(), [id]);
  const offline = localHistory(8);

  async function save(avatarId?: string) {
    try {
      const p = await api.updateProfile({ displayName: (draft ?? player?.displayName ?? "").trim() || undefined, avatarId });
      setPlayer(p);
      setDraft(null);
      toast("Saved", "good");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't save.", "bad");
    }
  }

  if (!player) return <Page tabs>{null}</Page>;
  const progress = player.xpForNextLevel ? player.xpIntoLevel / player.xpForNextLevel : 0;
  const stats: [string, number, [string, string]][] = [
    ["Wins", player.wins, [C.green, C.greenDeep]],
    ["Losses", player.losses, ["#2b3366", C.inkSoft]],
    ["Streak", player.winStreak, ["#8a5a16", "#4d2c12"]],
    ["Best", player.bestWinStreak, ["#a83a2f", "#5c1a14"]],
  ];

  return (
    <Page tabs onRefresh={() => [ledger, matches, daily].forEach((x) => x.reload())} refreshing={ledger.loading}>
      <TopBar back={false} title="Profile" right={<IconBtn name="settings" label="Settings" onPress={openSettings} />} />

      <Panel>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
          <LevelRing size={92} progress={progress} level={player.level} avatarId={player.avatarId} />
          <View style={{ flex: 1, gap: 4 }}>
            <TextInput
              value={draft ?? player.displayName}
              onChangeText={setDraft}
              onEndEditing={() => draft !== null && draft !== player.displayName && void save()}
              maxLength={24}
              accessibilityLabel="Display name"
              style={s.name}
              returnKeyType="done"
            />
            <Body muted style={{ fontSize: 12 }}>
              {player.username ? `@${player.username}` : guest ? "Guest · no account yet" : ""}
            </Body>
            <XpBar progress={progress} width="100%" />
            <Body muted style={{ fontSize: 11 }}>
              Level {player.level} · {player.xpIntoLevel}/{player.xpForNextLevel} XP to level {player.level + 1}
            </Body>
          </View>
        </View>
        {account?.email && (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: 10 }}>
            <Icon name="lock" size={12} color={C.muted} />
            <Text style={s.muted} numberOfLines={1}>
              Signed in as <Text style={{ color: C.soft }}>{account.email}</Text>
            </Text>
          </View>
        )}
      </Panel>

      {guest && (
        <Panel flat style={{ borderColor: C.yellow, borderWidth: 2, gap: 8 }}>
          <Heading>You&apos;re playing as a guest</Heading>
          <Body muted>{GUEST_DISCLAIMER}</Body>
          <Btn label="Sign up · keep my coins" tone="yellow" onPress={() => router.push("/login?mode=create")} />
        </Panel>
      )}

      <View style={{ flexDirection: "row", gap: 8 }}>
        {stats.map(([l, v, tone]) => (
          <LinearGradient key={l} colors={tone} style={s.stat}>
            <Title size={24}>{v}</Title>
            <Text style={s.statLabel}>{l.toUpperCase()}</Text>
          </LinearGradient>
        ))}
      </View>

      <Panel style={{ gap: 8 }}>
        <Eyebrow>Wallet</Eyebrow>
        <View style={s.walletRow}>
          <Star size={24} />
          <Text style={s.walletLabel}>Round Points · rank, never sold</Text>
          <Text style={s.walletValue}>{balance?.roundPoints ?? 0}</Text>
        </View>
        <View style={s.walletRow}>
          <Coin size={26} />
          <Text style={s.walletLabel}>Game Coins · spendable</Text>
          <Text style={[s.walletValue, { color: C.yellow }]}>
            {balance?.gameCoinsAvailable ?? 0}
            {balance?.gameCoinsHeld ? <Text style={{ fontSize: 11, color: C.muted }}> +{balance.gameCoinsHeld} held</Text> : null}
          </Text>
        </View>
      </Panel>

      {daily.data?.reward && (
        <Panel style={{ gap: 6 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
            <Eyebrow>
              Daily streak · {daily.data.streak} {daily.data.streak === 1 ? "day" : "days"}
            </Eyebrow>
            <Text style={s.muted}>{daily.data.canClaim ? "Today's chest is waiting" : "Collected today"}</Text>
          </View>
          <Body>
            Day {Math.min(daily.data.reward.progress, daily.data.reward.goal)} of {daily.data.reward.goal} to unlock {daily.data.reward.name}
          </Body>
        </Panel>
      )}

      <Panel style={{ gap: 8 }}>
        <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
          <Eyebrow>Your look</Eyebrow>
          <Text style={s.link} onPress={() => router.navigate("/shop")}>
            Shop ›
          </Text>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <Img source={hands[5]} style={{ width: 64, height: 64 }} contentFit="contain" />
          <View>
            <Heading>{skinOf(player.equippedHandSkin).name}</Heading>
            <Body muted style={{ fontSize: 12 }}>
              Hand skin in every match
            </Body>
          </View>
        </View>
      </Panel>

      <Panel style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <Pressable onPress={() => setChoosing(true)} accessibilityRole="button" accessibilityLabel="Change your picture">
          <Avatar id={player.avatarId} size={64} ring={C.yellow} />
          <View style={s.editBadge}>
            <Icon name="edit" size={14} color={C.ink} />
          </View>
        </Pressable>
        <View style={{ flex: 1 }}>
          <Eyebrow>Your picture</Eyebrow>
          <Body muted style={{ fontSize: 12 }}>
            A starter face, or the picture of a character you own. It never changes your powers.
          </Body>
        </View>
        <Btn label="Change" size="sm" onPress={() => setChoosing(true)} />
      </Panel>
      <PictureChooser open={choosing} onClose={() => setChoosing(false)} onSaved={setPlayer} />

      <Panel style={{ gap: 6 }}>
        <Eyebrow>Recent matches</Eyebrow>
        {matches.data?.map((m) => {
          const others = m.players.filter((x) => x.playerId !== player.id).map((x) => x.displayName);
          return (
            <View key={m.matchId} style={s.line}>
              <View style={{ flex: 1 }}>
                <Text style={s.lineText} numberOfLines={1}>
                  <Text style={{ color: m.won ? C.greenGlow : m.abandoned ? C.coral : C.soft }}>{m.won ? "Won" : m.abandoned ? "Left" : m.placement ? `#${m.placement}` : "Lost"}</Text>
                  <Text style={{ color: C.muted }}>
                    {" "}
                    vs {others.slice(0, 3).join(", ")}
                    {others.length > 3 ? ` +${others.length - 3}` : ""}
                  </Text>
                </Text>
                <Text style={s.muted}>{new Date(m.endedAt).toLocaleString()}</Text>
              </View>
              <Text style={s.rp}>+{m.roundPoints} RP</Text>
            </View>
          );
        })}
        {matches.data?.length === 0 && <Body muted>No finished matches yet.</Body>}
        {!matches.data && <Body muted>{matches.error ?? "Loading…"}</Body>}
      </Panel>

      {offline.length > 0 && (
        <Panel style={{ gap: 6 }}>
          <Eyebrow>Computer matches on this phone</Eyebrow>
          {offline.map((r) => (
            <View key={r.id} style={s.line}>
              <Text style={[s.lineText, { color: r.won ? C.greenGlow : C.coral, width: 46 }]}>{r.won ? "Won" : "Lost"}</Text>
              <Text style={[s.lineText, { flex: 1 }]}>
                {r.me}–{r.bot} vs {r.difficulty}
              </Text>
              <Text style={s.muted}>{r.status === "pending" ? "waiting to sync" : r.status === "rejected" ? "not counted" : "synced"}</Text>
            </View>
          ))}
        </Panel>
      )}

      <Panel style={{ gap: 4 }}>
        <Eyebrow>Recent ledger</Eyebrow>
        {(ledger.data ?? []).slice(0, 12).map((e) => {
          const plus = e.direction === "Credit" || e.direction === "Release";
          return (
            <View key={e.id} style={s.line}>
              <Text style={[s.muted, { flex: 1, textTransform: "capitalize" }]}>
                {e.reasonCode.replaceAll("_", " ")} · {e.direction.toLowerCase()}
              </Text>
              <Text style={[s.lineText, { color: plus ? C.greenGlow : C.coral }]}>
                {plus ? "+" : "−"}
                {e.amount} {e.currency === "RoundPoints" ? "RP" : "coins"}
              </Text>
            </View>
          );
        })}
        {ledger.data?.length === 0 && <Body muted>No activity yet.</Body>}
      </Panel>

      <Btn
        label={guest ? "Leave guest session" : "Log out"}
        tone="coral"
        icon="logout"
        onPress={async () => {
          if (guest) return setLeave(true);
          await logout();
          router.replace("/login?mode=login");
        }}
      />

      <Sheet open={leave} onClose={() => setLeave(false)} title={<Title size={28} tone="coral">Leave as guest?</Title>}>
        <Body>{GUEST_DISCLAIMER}</Body>
        <Body style={{ color: C.coral }}>Leaving now loses your {balance?.gameCoinsAvailable?.toLocaleString() ?? 0} coins and your progress for good.</Body>
        <Btn
          label="Sign up and keep them"
          icon="user"
          onPress={() => {
            setLeave(false);
            router.push("/login?mode=create");
          }}
        />
        <Btn
          label="Leave and lose them"
          tone="dark"
          onPress={async () => {
            setLeave(false);
            await logout();
            router.replace("/login");
          }}
        />
      </Sheet>
    </Page>
  );
}

const s = StyleSheet.create({
  name: { minHeight: 44, borderRadius: 14, backgroundColor: C.inkDeep, borderWidth: 1.5, borderColor: "rgba(255,255,255,0.1)", paddingHorizontal: 12, fontFamily: F.bodyBlack, fontSize: 17, color: C.soft },
  muted: { fontFamily: F.body, fontSize: 11, color: C.muted, flexShrink: 1 },
  stat: { flex: 1, alignItems: "center", borderRadius: 18, padding: 8 },
  statLabel: { fontFamily: F.bodyBlack, fontSize: 10, letterSpacing: 1, color: "rgba(244,235,208,0.8)" },
  walletRow: { flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 14, backgroundColor: "rgba(10,14,34,0.6)", paddingHorizontal: 12, paddingVertical: 8 },
  walletLabel: { flex: 1, fontFamily: F.bodyBlack, fontSize: 13, color: C.cream },
  walletValue: { fontFamily: F.heading, fontSize: 20, color: C.cream },
  link: { fontFamily: F.bodyBlack, fontSize: 12, color: C.greenGlow },
  editBadge: { position: "absolute", right: -4, bottom: -4, width: 26, height: 26, borderRadius: 13, backgroundColor: C.yellow, alignItems: "center", justifyContent: "center" },
  avatar: { borderRadius: 26, padding: 2, opacity: 0.7 },
  avatarOn: { opacity: 1, backgroundColor: C.yellow, transform: [{ scale: 1.08 }] },
  line: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: "rgba(255,255,255,0.08)" },
  lineText: { fontFamily: F.bodyBlack, fontSize: 13, color: C.cream },
  rp: { fontFamily: F.bodyBlack, fontSize: 13, color: C.yellow },
});
