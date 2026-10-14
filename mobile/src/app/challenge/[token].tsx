import { Redirect, router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { sfx } from "@/lib/sound";
import { api } from "@/shared/api";
import { useSession } from "@/shared/session";
import type { ChallengeView } from "@/shared/types";
import { TopBar } from "@/ui/chrome";
import { Avatar, Body, Btn, ErrorLine, Heading, Panel, Title } from "@/ui/kit";
import { Page } from "@/ui/Page";
import { C } from "@/ui/theme";

/** Accept a challenge from a link or a push notification (the web's app/challenge/[token]/page.tsx). */
function AcceptChallenge() {
  const { token } = useLocalSearchParams<{ token: string }>();
  const player = useSession((s) => s.player);
  const [challenge, setChallenge] = useState<ChallengeView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!player || !token) return;
    api
      .challengeByToken(token)
      .then((c) => {
        setChallenge(c);
        sfx("notify");
      })
      .catch((e: Error) => setError(e.message));
  }, [token, player]);

  async function accept() {
    setBusy(true);
    try {
      const env = await api.acceptChallengeByToken(token);
      sfx("whoosh");
      router.replace(`/match/${env.match.matchId}`);
    } catch (e) {
      sfx("error");
      setError(e instanceof Error ? e.message : "Could not accept.");
      setBusy(false);
    }
  }

  return (
    <Page center>
      <TopBar title="You Don Get Challenge!" />
      {challenge ? (
        <Panel style={{ alignItems: "center", gap: 10, paddingVertical: 22 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 16 }}>
            <Avatar id={challenge.challengerAvatarId ?? "avatar-1"} size={72} ring={C.yellow} />
            <Title size={36} tone="gold">
              VS
            </Title>
            <Avatar id={player?.avatarId ?? "avatar-1"} size={72} ring={C.greenGlow} />
          </View>
          <Heading style={{ textAlign: "center" }}>{challenge.challengerName} dey challenge you</Heading>
          <Body muted style={{ textAlign: "center" }}>
            First to {challenge.scoreTarget} · {challenge.ranked ? "Ranked" : "Casual"} · {challenge.useAuction ? "Auction on" : "No auction"}
          </Body>
          <Btn
            label={challenge.status === "Pending" ? "Accept & Play" : `Challenge ${challenge.status.toLowerCase()}`}
            icon="play"
            size="xl"
            busy={busy}
            disabled={challenge.status !== "Pending"}
            style={{ alignSelf: "stretch" }}
            onPress={() => void accept()}
          />
          {error && <ErrorLine message={error} />}
        </Panel>
      ) : (
        <Panel style={{ alignItems: "center", gap: 10 }}>
          <Text style={{ fontSize: 40 }}>{error ? "⌛" : "📨"}</Text>
          <Body muted style={{ textAlign: "center" }}>
            {error ?? "Loading challenge…"}
          </Body>
          {error && <Btn label="Back home" tone="dark" onPress={() => router.dismissTo("/")} />}
        </Panel>
      )}
    </Page>
  );
}

/** Opened from a link or a notification while signed out: the sign-in screen, not a spinner that never ends. */
export default function AcceptChallengeRoute() {
  const signedIn = useSession((x) => !!x.refreshToken);
  if (!signedIn) return <Redirect href="/login" />;
  return <AcceptChallenge />;
}
