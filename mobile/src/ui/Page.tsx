import { useEffect, useState, type ReactNode } from "react";
import { Keyboard, RefreshControl, ScrollView, View, type StyleProp, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { ImageProps } from "expo-image";
import { Adire, Backdrop } from "./kit";
import { C } from "./theme";

/**
 * A screen: the adire background (or a room backdrop), safe-area padding, room for the tab bar, and pull to refresh. Content scrolls
 * and starts at the top like the web; `center` centres it vertically when it is shorter than the screen.
 */
export function Page({
  children,
  tabs = false,
  backdrop,
  onRefresh,
  refreshing = false,
  center = false,
  scroll = true,
  style,
}: {
  children: ReactNode;
  tabs?: boolean;
  backdrop?: ImageProps["source"] | null;
  onRefresh?: () => void;
  refreshing?: boolean;
  center?: boolean;
  scroll?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  // The keyboard covers the bottom instead of pushing the whole screen up; the extra padding keeps every field reachable by scrolling.
  const pad = { paddingTop: insets.top + 6, paddingBottom: Math.max((tabs ? 112 : 24) + insets.bottom, keyboard + 24), paddingHorizontal: 16 };
  return (
    <View style={{ flex: 1, backgroundColor: C.indigoBg }}>
      {backdrop ? <Backdrop source={backdrop} /> : <Adire />}
      {scroll ? (
        <ScrollView
          contentContainerStyle={[pad, { gap: 14, flexGrow: 1 }, center && { justifyContent: "center" }, style]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.yellow} colors={[C.green]} progressBackgroundColor={C.inkSoft} /> : undefined}
        >
          {children}
        </ScrollView>
      ) : (
        <View style={[{ flex: 1 }, pad, center && { justifyContent: "center" }, style]}>{children}</View>
      )}
    </View>
  );
}

function useKeyboardHeight() {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const show = Keyboard.addListener("keyboardDidShow", (e) => setHeight(e.endCoordinates.height));
    const hide = Keyboard.addListener("keyboardDidHide", () => setHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return height;
}
