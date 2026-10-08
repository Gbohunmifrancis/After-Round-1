import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from "expo-audio";
import * as Haptics from "expo-haptics";
import { AppState } from "react-native";
import { usePrefs } from "@/shared/session";
import { WEB_SFX } from "./sfx-index";

/**
 * The game's sounds with the web's API (lib/sound.ts): sfx(name, param), music tracks, the table's "gbede ooh" and its tempo. The effects
 * and grooves are the web's own synthesized sounds recorded to files (tools/mobile/bake_sounds.ts); the lobby, room and winner
 * music are the brand recordings. Effects are short and quiet; music sits low; everything stops when the app leaves the screen.
 */

export type SfxName =
  | "tap" | "tab" | "open" | "close" | "select" | "lock" | "coin" | "coins" | "purchase" | "checkout" | "tick" | "tickUrgent" | "ready" | "set"
  | "slam" | "count" | "win" | "lose" | "levelUp" | "chest" | "error" | "notify" | "whoosh" | "spotlight" | "online" | "power";

export type Track = "lobby" | "match" | "chant" | "room" | "finale";

const MUSIC: Record<Track, number> = {
  lobby: require("@/assets/music/lagos-night-beat.mp3"),
  room: require("@/assets/music/yard-chant.mp3"),
  finale: require("@/assets/music/owambe-finale.mp3"),
  chant: WEB_SFX["music-chant"],
  match: WEB_SFX["music-match"],
};

const MASTER = 0.6;
const MUSIC_LEVEL = 0.26;
/** Haptics that go with some sounds, so the table is felt as well as heard. */
const FEEL: Partial<Record<SfxName, () => void>> = {
  slam: () => void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => undefined),
  lock: () => void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined),
  win: () => void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined),
  error: () => void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => undefined),
  select: () => void Haptics.selectionAsync().catch(() => undefined),
  tap: () => void Haptics.selectionAsync().catch(() => undefined),
};

class SoundEngine {
  private players = new Map<string, AudioPlayer>();
  private music: AudioPlayer | null = null;
  private track: Track | null = null;
  private wanted: Track | null = null;
  private chantBpm = 96;
  private ready = false;
  private active = true;

  constructor() {
    AppState.addEventListener("change", (s) => {
      this.active = s === "active";
      if (!this.active) {
        this.music?.pause();
        this.players.forEach((p) => p.pause());
      } else if (this.wanted) this.startMusic(this.wanted, true);
    });
    usePrefs.subscribe((p, prev) => {
      if (p.music !== prev.music || p.volume !== prev.volume) {
        if (!p.music) this.stopMusic();
        else if (this.wanted) this.startMusic(this.wanted, true);
        if (this.music) this.music.volume = MASTER * MUSIC_LEVEL * p.volume * 2;
      }
    });
  }

  private init() {
    if (this.ready) return;
    this.ready = true;
    // Mixes with other apps' audio and respects the silent switch (iOS); never plays in the background.
    void setAudioModeAsync({ playsInSilentMode: false, interruptionMode: "mixWithOthers", shouldPlayInBackground: false }).catch(() => undefined);
  }

  private player(key: string): AudioPlayer | null {
    const src = WEB_SFX[key];
    if (!src) return null;
    let p = this.players.get(key);
    if (!p) {
      try {
        p = createAudioPlayer(src);
        this.players.set(key, p);
      } catch {
        return null;
      }
    }
    return p;
  }

  play(name: SfxName, param = 0) {
    const prefs = usePrefs.getState();
    if (prefs.haptics) FEEL[name]?.();
    if (prefs.muted || !this.active) return;
    this.init();
    const key = name === "select" ? `select-${((param % 12) + 12) % 12}` : name === "count" ? `count-${((param % 10) + 10) % 10}` : name === "spotlight" ? `spotlight-${((param % 5) + 5) % 5}` : name;
    const p = this.player(key);
    if (!p) return;
    p.volume = Math.min(1, MASTER * prefs.volume * 1.4);
    void p.seekTo(0).then(() => p.play()).catch(() => undefined);
  }

  /** "gbede": the drop drums on every "gbede ooh". (The full sung call plays from an admin recording on the web only.) */
  sing(line: "song" | "gbede") {
    if (line !== "gbede") return;
    const prefs = usePrefs.getState();
    if (prefs.muted || !this.active) return;
    this.init();
    const p = this.player("gbede");
    if (!p) return;
    p.volume = Math.min(1, MASTER * prefs.volume * 1.4);
    void p.seekTo(0).then(() => p.play()).catch(() => undefined);
  }

  setChantTempo(bpm: number) {
    this.chantBpm = Math.min(140, Math.max(60, bpm || 96));
    if (this.track === "chant" && this.music) this.music.setPlaybackRate(this.chantBpm / 96);
  }

  setTrack(track: Track | null) {
    this.wanted = track;
    if (!track) return this.stopMusic();
    if (this.track === track) return;
    this.startMusic(track);
  }

  private startMusic(track: Track, force = false) {
    const prefs = usePrefs.getState();
    if (!prefs.music || !this.active) return;
    if (this.track === track && this.music && !force) return;
    this.init();
    this.stopMusic();
    try {
      const p = createAudioPlayer(MUSIC[track]);
      p.loop = true;
      p.volume = MASTER * MUSIC_LEVEL * prefs.volume * 2;
      if (track === "chant") p.setPlaybackRate(this.chantBpm / 96);
      p.play();
      this.music = p;
      this.track = track;
    } catch {
      this.music = null;
    }
  }

  stopMusic() {
    this.music?.remove();
    this.music = null;
    this.track = null;
  }

  /** Frees every player (the app went to the background for a while). */
  release() {
    this.players.forEach((p) => p.remove());
    this.players.clear();
    this.stopMusic();
  }
}

export const sound = new SoundEngine();

export function sfx(name: SfxName, param?: number) {
  sound.play(name, param);
}
