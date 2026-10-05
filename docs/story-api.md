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

```ts
interface StoryLevelSettings { mind?: string; scoreTarget?: number; targetSeconds?: number; fingerSeconds?: number; hints?: HintLevel; whispers?: number; powers?: { kind: string; uses: number }[]; enabled?: boolean }
interface StoryLevelStats { players: number; attempts: number; wins: number; losses: number; clears: number; clearRate: number; averageStars: number }
interface AdminStoryLevelView {                                   // GET .../levels (array), PUT .../levels/{id}
  id: string; number: number; chapterId: string; opponentId?: string; group?: string[];
  defaults: StoryLevelSettings; overrides: StoryLevelSettings; effective: StoryLevelSettings; // overrides: only the fields an admin set
  stats: StoryLevelStats; overriddenAt?: string; overriddenBy?: string;
}
interface AdminStoryLevelProgressView { levelId: string; number: number; status: LevelStatus; stars: number; bestScore?: string; attempts: number; wins: number; losses: number; firstClearedAt?: string; lastPlayedAt?: string }
interface AdminStoryPlayerView {                                  // GET .../players/{playerId}
  playerId: string; displayName: string; clanId?: string; prologueSeen: boolean; clanSaved: boolean; completed: boolean; totalStars: number;
  levels: AdminStoryLevelProgressView[]; fingerObservations: number; storyMatches: number; updatedAt?: string;
}
```

PUT errors: `INVALID_MIND`, `INVALID_SCORE_TARGET` (1–10), `INVALID_TIMER` (3–120 s), `INVALID_HINTS`, `INVALID_WHISPERS` (0–9), `INVALID_POWER`, `INVALID_POWER_USES` (1–9), `INVALID_ENABLED`; a field sent as `null` clears that override, a missing field is left alone. A disabled level shows as `locked` (unless already cleared) and can't be started. Reset needs a `reason` (`REASON_REQUIRED`); it wipes clan, prologue flag, level progress and finger history, but first-clear rewards are never paid twice (their ledger keys stay) and unlocked items stay owned.

Story characters are catalog `Character` items (`storyOnly: true`): not in the shop or the random bot pool. Admins replace their art from the catalog editor like any character.

## Behaviour notes (as implemented)

* **Characters.** `characters` lists the 15 gods and heralds of the script plus the `elder` (kind `elder`, no bot). Story characters are also left out of the player directory, and inviting or seating their bots outside Story Mode answers `STORY_ONLY`; buying one answers `NOT_FOR_SALE`. An unlocked god appears in `/shop/catalog` as owned and can be equipped (its powers apply in casual rooms). Art: `avatarUrl` is the catalog `assetUrl`; `portraitUrl` is the catalog `assets.portrait`, or the replaced `assetUrl` when only that was changed, else the story art.
* **Chapters.** `chapters` has the five regions plus `{ id: "finale", index: 6, region: "council", godId: "god-nna-onuogu" }` (the Council, level 16); `StoryScriptView.chapters.finale` has empty intro/outro.
* **Status.** Level 1 is open; level *n+1* opens when level *n* is cleared. `nextLevelId` (view) is the first open level. `bestScore`: `"3–1"` (best winning score), finale `"escaped 2nd"`.
* **Rewards.** `firstClearReward` = `{ gameCoins: (40 + 20 × chapter) × (god ? 2 : 1) (finale: chapter 6), roundPoints: the computer-match win Round Points (100), unlocks }` and is paid once, through the ledger, on top of the normal computer-match rewards (keys `story:{player}:{level}:first` for coins and `…:first:rp` for Round Points). Replays pay the normal match rewards only. `StoryResultView.rewards` is what this match added (zeros on a replay); the same lines appear in `MatchResultView.rewards` labelled "Story first clear".
* **Stars (1v1).** ★ win, ★★ opponent on at most half the score to win, ★★★ opponent on at most one round; with scores to win of 2 or 3 that would make every win ★★★, so there ★★★ needs a clean sheet (2–0, 3–0; 2–1 and 3–1 are ★★). **Finale:** escaping wins: first ★★★, second ★★, later ★; the last one left (or leaving the table) loses.
* **StoryResultView.** `nextLevelId` is the following level after a win (absent after a loss or the finale); `chapterCompleted` is set on the first clear that completes a chapter (`"finale"` for level 16); `clanSaved`/`storyCompleted` are the player's state after the match.
* **Matches.** Story matches have no auction (`auctionEnabled: false`), Stakes slap duels, the level's timers (15 s / 10 s by default) and the level's opponent powers (finale: each god's own). Rematch is refused with `STORY_REMATCH` (start the level again from the map). `MatchView.story.whispersLeft` is 0 except on `Whisper` levels.
* **Whisper.** `Full` levels: the panel is always on (POST answers OK). `Whisper` levels: POST spends one whisper for the current round (once per round; a repeat in the same round is free) during TargetSelection or FingerSelection (`WRONG_PHASE` otherwise); the panel is then `Full` for that round. Non-story non-ranked matches: `{ on: true }` / `{ on: false }` toggles a Full panel for the rest of the match. `WhisperRow.neededOpponentFinger` is omitted when no finger 0–5 makes my number; at a group table `neededIsLegal` means "the others can make my number" and `handsOverTo` names an opponent whose public number my finger can hand over.
* **Clan board.** Scores are story stars: each improvement of a level's best stars adds the difference to the player's clan (weekly, season and all-time periods; `period` defaults to weekly). All six clans are listed, ranked by score.

