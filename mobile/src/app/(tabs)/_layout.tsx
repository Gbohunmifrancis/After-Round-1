import { Redirect, Tabs } from "expo-router";
import { useSession } from "@/shared/session";
import { TabBar } from "@/ui/chrome";

/** The five main tabs, with the web's bottom bar. */
export default function TabsLayout() {
  // Signed out (no account, no guest): the login screen, where they can also play the computer offline.
  const signedIn = useSession((x) => !!x.refreshToken);
  if (!signedIn) return <Redirect href="/login" />;
  return (
    <Tabs screenOptions={{ headerShown: false, tabBarHideOnKeyboard: true, sceneStyle: { backgroundColor: "transparent" } }} tabBar={(props) => <TabBar {...props} />}>
      <Tabs.Screen name="index" />
      <Tabs.Screen name="play" />
      <Tabs.Screen name="leaderboard" />
      <Tabs.Screen name="shop" />
      <Tabs.Screen name="profile" />
    </Tabs>
  );
}
