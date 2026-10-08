import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from "expo-audio";
import * as Haptics from "expo-haptics";
import { usePrefs } from "@/shared/session";

/** Taps, thuds and the slap: haptics plus the same sound effects as the web game (quiet, and silent when the phone is on mute). */

const sources = {
  slap: require("@/assets/sfx/palm-impact.mp3"),
  dodge: require("@/assets/sfx/dodge-thump.mp3"),
  /** Talking-drum double hit and a gold chime: the logo intro. */
  intro: require("@/assets/sfx/intro.wav"),
};

let players: Partial<Record<keyof typeof sources, AudioPlayer>> = {};
let ready = false;

function player(name: keyof typeof sources): AudioPlayer | null {
  if (!ready) {
    ready = true;
    void setAudioModeAsync({ playsInSilentMode: false, interruptionMode: "mixWithOthers" }).catch(() => undefined);
  }
  try {
    players[name] ??= createAudioPlayer(sources[name]);
    return players[name]!;
  } catch {
    return null;
  }
}

export function sound(name: keyof typeof sources, volume = 0.6) {
  if (usePrefs.getState().muted) return;
  const p = player(name);
  if (!p) return;
  p.volume = volume * usePrefs.getState().volume;
  void p.seekTo(0).then(() => p.play()).catch(() => undefined);
}

export function tap() {
  if (usePrefs.getState().haptics) void Haptics.selectionAsync().catch(() => undefined);
}

export function thud(strong = false) {
  if (usePrefs.getState().haptics) void Haptics.impactAsync(strong ? Haptics.ImpactFeedbackStyle.Heavy : Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
}

export function success() {
  if (usePrefs.getState().haptics) void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
}

export function releaseSounds() {
  Object.values(players).forEach((p) => p?.remove());
  players = {};
}
