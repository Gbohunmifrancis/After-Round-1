import { ActivityIndicator } from "react-native";
import { LeagueBoard, useLeague } from "@/components/League";
import { TopBar } from "@/ui/chrome";
import { ErrorLine } from "@/ui/kit";
import { Page } from "@/ui/Page";
import { C } from "@/ui/theme";

/** The weekly league (the web's app/league/page.tsx): everyone plays; the coins go to players in Lagos Life. */
export default function LeagueScreen() {
  const league = useLeague();
  return (
    <Page onRefresh={league.reload} refreshing={league.loading}>
      <TopBar eyebrow="Win your way up" title="Weekly League" />
      {league.data ? <LeagueBoard view={league.data} /> : league.error ? <ErrorLine message={league.error} /> : <ActivityIndicator color={C.yellow} style={{ marginTop: 40 }} />}
    </Page>
  );
}
