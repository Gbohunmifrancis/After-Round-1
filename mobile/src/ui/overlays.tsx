import { useEffect, useState, type ReactNode } from "react";
import { Animated, BackHandler, Easing, KeyboardAvoidingView, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { create } from "zustand";
import { tap } from "@/lib/feedback";
import { Btn, Panel, Title, Body, type BtnTone } from "./kit";
import { Icon } from "./Icon";
import { C, F } from "./theme";

/**
 * The game's own sheets, confirms and toasts (the web's Modal and toasts), so nothing pops up as a plain system dialog.
 */

export function Sheet({ open, onClose, title, children, dismissable = true }: { open: boolean; onClose: () => void; title?: ReactNode; children: ReactNode; dismissable?: boolean }) {
  const insets = useSafeAreaInsets();
  const [y] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (open) {
      y.setValue(0);
      Animated.timing(y, { toValue: 1, duration: 220, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
    }
  }, [open, y]);
  return (
    <Modal visible={open} transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={() => dismissable && onClose()}>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <Pressable style={s.scrim} onPress={() => dismissable && onClose()} accessibilityLabel="Close" />
        <Animated.View style={[s.sheetWrap, { paddingBottom: insets.bottom + 12, transform: [{ translateY: y.interpolate({ inputRange: [0, 1], outputRange: [60, 0] }) }], opacity: y }]}>
          <Panel style={{ maxHeight: 640 }}>
            <View style={s.sheetHead}>
              <View style={{ flex: 1 }}>{typeof title === "string" ? <Title size={28}>{title}</Title> : title}</View>
              {dismissable && (
                <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" hitSlop={10} style={s.close}>
                  <Icon name="x" size={14} />
                </Pressable>
              )}
            </View>
            <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 12 }}>
              {children}
            </ScrollView>
          </Panel>
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

// ---------- confirm() ----------

type ConfirmSpec = { title: string; message?: string; confirm?: string; cancel?: string; tone?: BtnTone; emoji?: string };
type ConfirmState = { spec: ConfirmSpec | null; resolve: ((ok: boolean) => void) | null };
const useConfirm = create<ConfirmState>(() => ({ spec: null, resolve: null }));

/** Asks in the game's own style (a sheet, not a system dialog). Resolves true when confirmed. */
export function confirm(spec: ConfirmSpec): Promise<boolean> {
  return new Promise((resolve) => {
    useConfirm.getState().resolve?.(false);
    useConfirm.setState({ spec, resolve });
  });
}

function close(ok: boolean) {
  const { resolve } = useConfirm.getState();
  useConfirm.setState({ spec: null, resolve: null });
  resolve?.(ok);
}

function ConfirmHost() {
  const spec = useConfirm((s) => s.spec);
  return (
    <Sheet open={!!spec} onClose={() => close(false)} title={spec?.title}>
      {spec && (
        <>
          {spec.emoji && <Text style={{ fontSize: 44, textAlign: "center" }}>{spec.emoji}</Text>}
          {spec.message && <Body style={{ fontSize: 15 }}>{spec.message}</Body>}
          <Btn label={spec.confirm ?? "Yes"} tone={spec.tone ?? "coral"} onPress={() => close(true)} />
          <Btn label={spec.cancel ?? "Cancel"} tone="dark" onPress={() => close(false)} />
        </>
      )}
    </Sheet>
  );
}

// ---------- toast() ----------

type ToastSpec = { id: number; text: string; tone: "info" | "good" | "bad" };
const useToasts = create<{ list: ToastSpec[] }>(() => ({ list: [] }));
let toastId = 0;

/** A short message at the bottom of the screen (2.4 s). */
export function toast(text: string, tone: ToastSpec["tone"] = "info") {
  const id = ++toastId;
  useToasts.setState((s) => ({ list: [...s.list.slice(-2), { id, text, tone }] }));
  setTimeout(() => useToasts.setState((s) => ({ list: s.list.filter((t) => t.id !== id) })), 2400);
}

function ToastHost() {
  const list = useToasts((s) => s.list);
  const insets = useSafeAreaInsets();
  if (!list.length) return null;
  return (
    <View pointerEvents="none" style={[s.toasts, { bottom: insets.bottom + 96 }]}>
      {list.map((t) => (
        <View key={t.id} style={[s.toast, { backgroundColor: t.tone === "bad" ? C.coral : t.tone === "good" ? C.greenGlow : C.yellow }]}>
          <Text style={s.toastText}>{t.text}</Text>
        </View>
      ))}
    </View>
  );
}

/** Mounted once at the root. */
export function OverlayHost() {
  // The hardware back button closes an open confirm first.
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (!useConfirm.getState().spec) return false;
      tap();
      close(false);
      return true;
    });
    return () => sub.remove();
  }, []);
  return (
    <>
      <ConfirmHost />
      <ToastHost />
    </>
  );
}

const s = StyleSheet.create({
  scrim: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: "rgba(5,8,25,0.72)" },
  sheetWrap: { marginTop: "auto", paddingHorizontal: 12 },
  sheetHead: { flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 12 },
  close: { width: 32, height: 32, borderRadius: 16, backgroundColor: "rgba(255,255,255,0.1)", alignItems: "center", justifyContent: "center" },
  toasts: { position: "absolute", left: 0, right: 0, alignItems: "center", gap: 6 },
  toast: { borderRadius: 14, paddingHorizontal: 16, paddingVertical: 9, maxWidth: "88%", shadowColor: "#000", shadowOpacity: 0.4, shadowRadius: 10, elevation: 8 },
  toastText: { fontFamily: F.bodyBlack, fontSize: 14, color: C.ink, textAlign: "center" },
});
