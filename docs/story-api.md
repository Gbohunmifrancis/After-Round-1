# Story Mode API contract

Shared contract between the story backend and frontend. JSON is camelCase, enums are strings, null fields are omitted. All routes need the player JWT. Content comes from `backend/src/AfterRound1.Api/Story/StoryScript.json` (dialogue, levels, characters, clans) plus admin overrides; art from `frontend/public/assets/story/manifest.json`.

## Types

```ts
type HintLevel = "Full" | "Partial" | "Whisper" | "None";
type LevelStatus = "locked" | "open" | "cleared";

interface DialogueLine { speaker: string; line: string }          // speaker = character id, "narrator" or "elder"; placeholders already resolved

interface StoryCharacterView {
  id: string; kind: "god" | "herald" | "elder"; name: string; title: string; godId?: string;
  portraitUrl: string; avatarUrl: string;                          // catalog Character asset (admin-replaceable), else the story art
  botPlayerId?: string;                                            // the persistent bot player, for directory/leaderboard links
  unlockedForPlayer?: boolean;                                     // gods: true once beaten (playable character in inventory)
}

interface ClanView { id: string; name: string; craft: string; color: string; motto: string; bannerUrl: string; emblemUrl: string; rewardHandId: string }

interface LevelView {
  id: string; chapterId: string; index: number; number: number;    // number 1..16
  opponent?: StoryCharacterView; group?: StoryCharacterView[];     // group = finale table
  mind: string; scoreTarget: number; hints: HintLevel; whispers: number;
  powers: { kind: string; uses: number }[];
  tip: string; mindHint: string;
  status: LevelStatus; stars: number; bestScore?: string;          // e.g. "3–1"
  firstClearReward: { gameCoins: number; roundPoints: number; unlocks: string[] }; // item ids
  mapNode: { x: number; y: number };                               // from the art manifest
}

interface ChapterView { id: string; index: number; title: string; region: string; godId: string; backgroundUrl: string; unlocked: boolean; completed: boolean }

interface StoryView {
  clan?: ClanView; canChangeClan: boolean; prologueSeen: boolean;
  clans: ClanView[]; chapters: ChapterView[]; levels: LevelView[]; characters: StoryCharacterView[];
  totalStars: number; completed: boolean; clanSaved: boolean; nextLevelId?: string;
}

interface StoryScriptView {                                         // dialogue only, placeholders resolved for this player
  prologue: DialogueLine[]; clanChosen: DialogueLine[]; epilogue: DialogueLine[];
  chapters: Record<string, { intro: DialogueLine[]; outro: DialogueLine[] }>;
  levels: Record<string, { intro: DialogueLine[]; winRound: string[]; loseRound: string[]; playerWins: DialogueLine[]; playerLoses: DialogueLine[]; bow?: DialogueLine[] }>;
}

interface WhisperRow { myFinger: number; neededOpponentFinger?: number; neededIsLegal: boolean; hitChance: number; handsOverTo?: string; handsOverChance: number }
interface WhisperView {
  level: "Full" | "Partial";
  opponents: { playerId: string; forbiddenFinger?: number; legalFingers: number[]; target?: number }[];
  rows?: WhisperRow[];                                             // Full only
}

interface StoryMatchInfo {                                          // on MatchView.story (everyone in the match sees it)
  levelId: string; number: number; hints: HintLevel; whispersLeft: number; opponentIds: string[];
}

interface StoryResultView {                                         // on MatchResultView.story
  levelId: string; won: boolean; stars: number; previousStars: number; firstClear: boolean;
  rewards: { gameCoins: number; roundPoints: number; unlocks: string[] };
  nextLevelId?: string; chapterCompleted?: string; clanSaved: boolean; storyCompleted: boolean;
}

interface ClanBoardRow { clanId: string; name: string; color: string; emblemUrl: string; score: number; rank: number; members: number; isMine: boolean }
interface ClanBoardView { period: "weekly" | "season" | "all-time"; rows: ClanBoardRow[] }
```

`PrivateSelectionView` (the player's private view in a match) gains `whisper?: WhisperView`, present during **FingerSelection** when the match allows it: story levels with `Full` (rows) or `Partial` (no rows), a `Whisper` level after a whisper was spent this round (`Full`), and any non-ranked non-story match when the player turned the whisper on (`Full`). The server computes it with `AfterRound1.Rules.Bots.Whisper`, from public information only. During **TargetSelection** the same panel may show `opponents` (forbidden and legal fingers) without rows.

## Routes

| Method & path | Body | Returns | Errors |
|---|---|---|---|
| `GET /api/v1/story` | | `StoryView` | |
| `GET /api/v1/story/script` | | `StoryScriptView` | |
| `POST /api/v1/story/prologue-seen` | | 204 | |
| `POST /api/v1/story/clan` | `{ clanId }` | `StoryView` | `CLAN_UNKNOWN`, `CLAN_LOCKED` (after level 3 is cleared) |
| `POST /api/v1/story/levels/{levelId}/start` | | `MatchEnvelope` (the match has `story`) | `CLAN_REQUIRED`, `LEVEL_LOCKED`, `LEVEL_UNKNOWN`, `ALREADY_IN_MATCH` |
| `POST /api/v1/matches/{matchId}/whisper` | `{ on?: boolean }` | `ActionOutcome` (mine.whisper set) | `NO_WHISPERS_LEFT`, `WHISPER_NOT_ALLOWED` (ranked, or hint level None/Partial) |
| `GET /api/v1/story/clans/board?period=weekly` | | `ClanBoardView` | |

Realtime (lobby hub): `ClanBoardUpdated` with a `ClanBoardView` (weekly) after any story match ends. Match events: the existing ones; opponent taunts are client-side, chosen from `winRound`/`loseRound` by round outcome.

## Admin

| Method & path | Body | Returns |
|---|---|---|
| `GET /api/v1/admin/story/levels` | | levels with effective settings, overrides, and stats (attempts, clears, clear rate, average stars) |
| `PUT /api/v1/admin/story/levels/{levelId}` | `{ mind?, scoreTarget?, targetSeconds?, fingerSeconds?, hints?, whispers?, powers?, enabled? }` (null clears an override) | the level (audited) |
| `GET /api/v1/admin/story/players/{playerId}` | | that player's progress |
| `POST /api/v1/admin/story/players/{playerId}/reset` | `{ reason }` | 204 (audited) |

Story characters are catalog `Character` items (`storyOnly: true`): not in the shop or the random bot pool. Admins replace their art from the catalog editor like any character.
