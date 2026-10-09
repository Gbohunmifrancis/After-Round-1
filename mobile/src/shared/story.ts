/**
 * Story Mode ("Count of the Gods"): the API contract (docs/story-api.md) plus small client helpers.
 * JSON is camelCase, enums are strings, null fields are omitted by the server.
 */

import Storage from "expo-sqlite/kv-store";
import { storyApi } from "./story-api";

export type HintLevel = "Full" | "Partial" | "Whisper" | "None";
export type LevelStatus = "locked" | "open" | "cleared";

/** speaker = character id, "narrator" or "elder"; placeholders ({player}, {clan}, {craft}) are already resolved. */
export interface DialogueLine {
  speaker: string;
  line: string;
}

export interface StoryCharacterView {
  id: string;
  kind: "god" | "herald" | "elder";
  name: string;
  title: string;
  godId?: string;
  /** Catalog Character asset (admin-replaceable), else the story art. */
  portraitUrl: string;
  avatarUrl: string;
  /** The persistent bot player, for directory/leaderboard links. */
  botPlayerId?: string;
  /** Gods: true once beaten (playable character in the inventory). */
  unlockedForPlayer?: boolean;
}

export interface ClanView {
  id: string;
  name: string;
  craft: string;
  color: string;
  motto: string;
  bannerUrl: string;
  emblemUrl: string;
  rewardHandId: string;
}

export interface StoryPowerView {
  kind: string;
  uses: number;
}

export interface LevelView {
  id: string;
  chapterId: string;
  index: number;
  /** 1..16 */
  number: number;
  opponent?: StoryCharacterView;
  /** The finale table. */
  group?: StoryCharacterView[];
  mind: string;
  scoreTarget: number;
  hints: HintLevel;
  whispers: number;
  powers: StoryPowerView[];
  tip: string;
  mindHint: string;
  status: LevelStatus;
  stars: number;
  /** e.g. "3–1" */
  bestScore?: string;
  firstClearReward: { gameCoins: number; roundPoints: number; unlocks: string[] };
  /** Fractions of the journey map (art manifest). */
  mapNode: { x: number; y: number };
}

export interface ChapterView {
  id: string;
  index: number;
  title: string;
  region: string;
  godId: string;
  backgroundUrl: string;
  unlocked: boolean;
  completed: boolean;
}

export interface StoryView {
  clan?: ClanView;
  canChangeClan: boolean;
  prologueSeen: boolean;
  /** Story scenes this account has watched (any device): each plays only the first time. */
  seenScenes?: string[];
  clans: ClanView[];
  chapters: ChapterView[];
  levels: LevelView[];
  characters: StoryCharacterView[];
  totalStars: number;
  completed: boolean;
  clanSaved: boolean;
  nextLevelId?: string;
}

export interface LevelScript {
  intro: DialogueLine[];
  winRound: string[];
  loseRound: string[];
  playerWins: DialogueLine[];
  playerLoses: DialogueLine[];
  bow?: DialogueLine[];
}

export interface StoryScriptView {
  prologue: DialogueLine[];
  clanChosen: DialogueLine[];
  epilogue: DialogueLine[];
  chapters: Record<string, { intro: DialogueLine[]; outro: DialogueLine[] }>;
  levels: Record<string, LevelScript>;
}

export interface WhisperRow {
  myFinger: number;
  neededOpponentFinger?: number;
  neededIsLegal: boolean;
  hitChance: number;
  handsOverTo?: string;
  handsOverChance: number;
}

export interface WhisperOpponentView {
  playerId: string;
  forbiddenFinger?: number;
  legalFingers: number[];
  target?: number;
}

export interface WhisperView {
  level: "Full" | "Partial";
  opponents: WhisperOpponentView[];
  /** Full only. */
  rows?: WhisperRow[];
}

/** On MatchView.story (everyone in the match sees it). */
export interface StoryMatchInfo {
  levelId: string;
  number: number;
  hints: HintLevel;
  whispersLeft: number;
  opponentIds: string[];
}

/** On MatchResultView.story. */
export interface StoryResultView {
  levelId: string;
  won: boolean;
  stars: number;
  previousStars: number;
  firstClear: boolean;
  rewards: { gameCoins: number; roundPoints: number; unlocks: string[] };
  nextLevelId?: string;
  chapterCompleted?: string;
  clanSaved: boolean;
  storyCompleted: boolean;
}

export interface ClanBoardRow {
  clanId: string;
  name: string;
  color: string;
  emblemUrl: string;
  score: number;
  rank: number;
  members: number;
  isMine: boolean;
}

export type ClanBoardPeriod = "weekly" | "season" | "all-time";

export interface ClanBoardView {
  period: ClanBoardPeriod;
  rows: ClanBoardRow[];
}

/* ---------------------------------------------------------------- admin */

/** A level's tunable settings: defaults from the script, admin overrides, or the effective mix (absent = not set). */
export interface StoryLevelSettings {
  mind?: string;
  scoreTarget?: number;
  targetSeconds?: number;
  fingerSeconds?: number;
  hints?: HintLevel;
  whispers?: number;
  powers?: StoryPowerView[];
  enabled?: boolean;
}

export interface StoryLevelStats {
  players: number;
  attempts: number;
  wins: number;
  losses: number;
  clears: number;
  clearRate: number;
  averageStars: number;
}

/** GET /admin/story/levels. */
export interface AdminStoryLevelView {
  id: string;
  number: number;
  chapterId: string;
  opponentId?: string;
  group?: string[];
  defaults: StoryLevelSettings;
  overrides: StoryLevelSettings;
  effective: StoryLevelSettings;
  stats: StoryLevelStats;
  overriddenAt?: string;
  overriddenBy?: string;
}

/** PUT /admin/story/levels/{id}: a field set to null clears that override; an absent field is left alone. */
export type StoryLevelOverrideInput = { [K in keyof StoryLevelSettings]?: StoryLevelSettings[K] | null };

export interface AdminStoryLevelProgressView {
  levelId: string;
  number: number;
  status: LevelStatus;
  stars: number;
  bestScore?: string;
  attempts: number;
  wins: number;
  losses: number;
  firstClearedAt?: string;
  lastPlayedAt?: string;
}

/** GET /admin/story/players/{playerId}. */
export interface AdminStoryPlayerView {
  playerId: string;
  displayName: string;
  clanId?: string;
  prologueSeen: boolean;
  clanSaved: boolean;
  completed: boolean;
  totalStars: number;
  levels: AdminStoryLevelProgressView[];
  fingerObservations: number;
  storyMatches: number;
  updatedAt?: string;
}

/* ---------------------------------------------------------------- helpers */

export const MINDS = Array.from({ length: 16 }, (_, i) => `M${i + 1}`);
export const HINT_LEVELS: HintLevel[] = ["Full", "Partial", "Whisper", "None"];
export const MAX_STARS = 3;

/** The journey map art (frontend/public/assets/story/manifest.json → map): bands are [top, bottom] fractions of its height. */
export const JOURNEY_MAP = {
  src: "/assets/story/journey-map.webp",
  width: 1200,
  height: 2400,
  regions: {
    "market-gate": [0.811, 1.0],
    "dusk-creek": [0.6378, 0.811],
    "forge-hills": [0.4841, 0.6378],
    "harmattan-court": [0.327, 0.4841],
    "hall-of-numbers": [0.1535, 0.327],
    council: [0.0, 0.1535],
  } as Record<string, [number, number]>,
};

export const STORY_ART = {
  logo: "/assets/story/logo.webp",
  bubble: "/assets/story/ui/bubble.webp",
  star: "/assets/story/ui/star.webp",
  starEmpty: "/assets/story/ui/star-empty.webp",
  nodeLocked: "/assets/story/ui/node-locked.webp",
  nodeOpen: "/assets/story/ui/node-open.webp",
  elderPortrait: "/assets/story/portraits/elder.webp",
  elderAvatar: "/assets/story/portraits/elder-avatar.webp",
  council: "/assets/story/regions/council.webp",
  region: (id: string) => `/assets/story/regions/${id}.webp`,
  portrait: (id: string) => `/assets/story/portraits/${id}.webp`,
  avatar: (id: string) => `/assets/story/portraits/${id}-avatar.webp`,
  /** Reward hands are armory hands ("adire-indigo" or the catalog id "hand-adire-indigo"). */
  rewardHand: (handId: string) => `/assets/armory/${handId.replace(/^hand-/, "")}/fingers-5.webp`,
};

/** Diabolical powers as the opponent card explains them (mirrors backend Rules/Powers.cs). */
export const POWER_INFO: Record<string, { name: string; description: string }> = {
  Shapeshift: { name: "Shapeshift Finger", description: "Once a round is revealed, their finger can change by one if it makes their number hit." },
  ThirdEye: { name: "Third Eye", description: "Peeks at your locked finger before locking theirs." },
  IronPalm: { name: "Iron Palm", description: "The first slap that would land on them turns into a dodge." },
  DoubleSlap: { name: "Double Slap", description: "Their landed slaps hit one and a half times harder." },
  CoinLeech: { name: "Coin Leech", description: "Their landed slaps take one and a half times the coins." },
  SlowNeedle: { name: "Slow Needle", description: "Their gauge needle moves slower in slap duels." },
  SteadyBreath: { name: "Steady Breath", description: "Always on: their gauge needle moves a little slower (10%)." },
  CarriedAway: { name: "Carried Away", description: "Once a match, their slap catches you looking away: you can't dodge it." },
};

const REWARD_HANDS: Record<string, string> = {
  "adire-indigo": "Adire Indigo",
  "benin-bronze": "Benin Bronze",
  "owambe-gold": "Owambe Gold",
  "durbar-royal": "Durbar Royal",
  akwete: "Akwete",
  "uli-artist": "Uli Artist",
};

/** "Adire Indigo hand" for a clan's reward hand id. */
export function rewardHandName(handId: string): string {
  const key = handId.replace(/^hand-/, "");
  return `${REWARD_HANDS[key] ?? key.split("-").map((w) => w[0]?.toUpperCase() + w.slice(1)).join(" ")} hand`;
}

/** "Ch.1", "Ch.2" … and "Finale". */
export function chapterLabel(c: Pick<ChapterView, "index" | "id">): string {
  return c.id === "finale" ? "Finale" : `Chapter ${c.index}`;
}

/** What the Oracle will show at this hint level, in the player's words. */
export function hintCopy(hints: HintLevel, whispers: number): { title: string; body: string } {
  switch (hints) {
    case "Full":
      return { title: "Full Oracle", body: "Shows the finger they can't play, their legal fingers, and your odds for every finger you can lay." };
    case "Partial":
      return { title: "Partial Oracle", body: "Shows only the finger they can't play and their legal fingers. You do the counting." };
    case "Whisper":
      return { title: `Whisper ×${whispers}`, body: `No panel. Call the Oracle ${whispers} time${whispers === 1 ? "" : "s"} this match for the full reading.` };
    default:
      return { title: "No Oracle", body: "The gods allow no whispers at this table. Count alone." };
  }
}

/** A god's portrait, name and title for any speaker id ("narrator" has none). */
export function speakerOf(story: Pick<StoryView, "characters"> | null | undefined, speaker: string): StoryCharacterView | null {
  if (speaker === "narrator") return null;
  const c = story?.characters.find((x) => x.id === speaker);
  if (c) return c;
  if (speaker === "elder") return { id: "elder", kind: "elder", name: "The Elder", title: "Keeper of the Count", portraitUrl: STORY_ART.elderPortrait, avatarUrl: STORY_ART.elderAvatar };
  return { id: speaker, kind: "herald", name: speaker, title: "", portraitUrl: STORY_ART.portrait(speaker), avatarUrl: STORY_ART.avatar(speaker) };
}

/** Display name for a level's opponent ("The Council" for the finale table). */
export function opponentName(level: LevelView): string {
  if (level.opponent) return level.opponent.name;
  return level.group?.length ? "The Council of the Count" : "Unknown";
}

/* ---------------------------------------------------------------- seen dialogue (per account on the server, cached in this browser) */

const SEEN_KEY = "ar1-story-seen";

function readSeen(): Set<string> {
  try {
    return new Set(JSON.parse(Storage.getItemSync(SEEN_KEY) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
}

export function hasSeen(key: string): boolean {
  if (typeof window === "undefined") return false;
  return readSeen().has(key);
}

function writeSeen(keys: Iterable<string>) {
  try {
    const s = readSeen();
    for (const k of keys) s.add(k);
    Storage.setItemSync(SEEN_KEY, JSON.stringify([...s].slice(-300)));
  } catch {
    /* storage blocked: the server copy still counts once synced */
  }
}

/** Merge the account's watched scenes (StoryView.seenScenes) into this browser, so a scene seen on another device stays skipped. */
export function syncSeen(story: Pick<StoryView, "seenScenes"> | null | undefined) {
  if (story?.seenScenes?.length) writeSeen(story.seenScenes);
}

/** Marks scenes watched here and on the account, so they play only the first time. */
export function markSeen(...keys: string[]) {
  writeSeen(keys);
  storyApi.scenesSeen(keys).catch(() => undefined);
}
