import type { StoryMatchInfo, StoryResultView, WhisperView } from "./story";

export type TargetStatus = "Reachable" | "Reserved" | "Selected" | "DisabledByRule" | "TemporarilyUnavailable";

export interface TargetAvailability {
  target: number;
  status: TargetStatus;
  reason?: string | null;
  heldBy?: string | null;
}

export interface FingerFeasibility {
  playerId: string;
  legalValues: number[];
  previousValue?: number | null;
  noRepeatException: boolean;
}

export interface RuleSnapshot {
  rulesetId: string;
  rulesetVersion: number;
  snapshotVersion: number;
  roundIndex: number;
  playerCount: number;
  targetMin: number;
  targetMax: number;
  reachableRawTotals: number[];
  feasibleTargets: number[];
  targets: TargetAvailability[];
  playerFingers: Record<string, FingerFeasibility>;
  auctionEnabled: boolean;
}

export type PowerKind = "Shapeshift" | "ThirdEye" | "IronPalm" | "DoubleSlap" | "CoinLeech" | "SlowNeedle" | "SteadyBreath" | "CarriedAway";

export interface PowerStateView {
  kind: PowerKind | string;
  name: string;
  description: string;
  usesLeft: number;
}

export interface MatchPlayerView {
  playerId: string;
  displayName: string;
  avatarId: string;
  isBot: boolean;
  connected: boolean;
  score: number;
  lastFingerValue?: number | null;
  handSkin: string;
  active: boolean;
  /** Elimination: hit the target and left the table. */
  escaped?: boolean;
  /** Watching the rest of an elimination table after escaping. */
  spectating?: boolean;
  /** Final (or escape) placement, 1 = first out. */
  placement?: number | null;
  abandoned?: boolean;
  handPower?: number;
  handGuard?: number;
  powers?: PowerStateView[] | null;
  characterId?: string | null;
}

export interface PlayerRoundResult {
  playerId: string;
  target: number;
  fingerValue: number;
  hit: boolean;
  isBot: boolean;
  autoSelected: boolean;
  noRepeatException: boolean;
}

export interface RoundResultView {
  roundIndex: number;
  rawTotal: number;
  transformedTotal: number;
  winners: string[];
  players: PlayerRoundResult[];
  exceptions: string[];
  resultHash: string;
}

export interface RewardLine {
  label: string;
  currency: "RoundPoints" | "GameCoins";
  amount: number;
}

export interface RewardSummary {
  lines: RewardLine[];
  roundPoints: number;
  gameCoins: number;
  auctionSpent: number;
  auctionRefunded: number;
  winStreak: number;
}

export interface MatchResultView {
  outcome: "InProgress" | "Won" | "Drawn";
  winners: string[];
  finalScores: Record<string, number>;
  rewards: Record<string, RewardSummary>;
  abandonedBy?: string | null;
  /** Elimination: champion first, last loser last. */
  standings?: string[] | null;
  lastLoser?: string | null;
  duels?: DuelView[] | null;
  /** Story levels: stars, first-clear rewards, unlocks and what comes next. */
  story?: StoryResultView | null;
  /** The match clock ran out (room games): the leader won, or `sharedDraw` drew and shared the win prize. */
  timeUp?: boolean;
  /** Level at the top when time ran out: a draw, the win prize split equally between them, no slap duel. */
  sharedDraw?: string[] | null;
}

export type DuelRating = "Frozen" | "Weak" | "Good" | "Great" | "Perfect";
export type DuelOutcome = "NoSlap" | "Dodged" | "Glancing" | "Hit";

export interface DuelPressView {
  pressed: boolean;
  position?: number | null;
  accuracy: number;
  rating: DuelRating;
}

/**
 * One end-of-match slap duel. Times are server epoch ms: the gauge is live from startsAtMs for windowMs, and each side's
 * needle is the triangle wave of (now − startsAtMs) / period. serverNowMs gives the clock offset.
 */
export interface DuelView {
  duelId: string;
  index: number;
  count: number;
  slapperId: string;
  defenderId: string;
  status: "Pending" | "Live" | "Resolved" | string;
  startsAtMs: number;
  windowMs: number;
  slapperPeriodMs: number;
  defenderPeriodMs: number;
  zoneCenter: number;
  perfectBand: number;
  greatBand: number;
  goodBand: number;
  slapperPower: number;
  defenderGuard: number;
  slapperPowers: string[];
  defenderPowers: string[];
  slapperPressed: boolean;
  defenderPressed: boolean;
  outcome?: DuelOutcome | null;
  intensity?: number | null;
  slapper?: DuelPressView | null;
  defender?: DuelPressView | null;
  rawCoins?: number | null;
  coins?: number | null;
  wouldCoins?: number | null;
  limitedBy?: string | null;
  stakes: boolean;
  powersUsed: string[];
  serverNowMs: number;
}

export interface PowerUseView {
  round: number;
  playerId: string;
  power: string;
  name: string;
  detail: string;
}

export interface AuctionView {
  auctionId: string;
  target: number;
  openingPrice: number;
  currentBid: number;
  leadingPlayerId?: string | null;
  minNextBid: number;
  bidCount: number;
  demandLabel: string;
  reasonCode: string;
  explanation: string;
  status: "Open" | "Settled" | "NoBids";
  winnerPlayerId?: string | null;
  winningAmount: number;
  closesAt: string;
  lossBidsRefunded: boolean;
}

export type MatchPhase = "Lobby" | "TargetSelection" | "FingerSelection" | "Reveal" | "SlapDuel" | "Completed" | "Abandoned";

export interface MatchView {
  matchId: string;
  roomId?: string | null;
  mode: "OneVsOne" | "Group";
  vsComputer: boolean;
  botDifficulty?: string | null;
  rulesetId: string;
  rulesetVersion: number;
  scoreTarget: number;
  maxRounds?: number | null;
  ranked: boolean;
  phase: MatchPhase;
  roundIndex: number;
  roundId?: string | null;
  phaseDeadline?: string | null;
  serverTime: string;
  sequence: number;
  players: MatchPlayerView[];
  snapshot?: RuleSnapshot | null;
  selectedTargets: Record<string, number>;
  targetLocked: string[];
  fingerLocked: string[];
  lastResult?: RoundResultView | null;
  history: RoundResultView[];
  result?: MatchResultView | null;
  auctions: AuctionView[];
  auctionEnabled: boolean;
  priorMatchId?: string | null;
  rematchMatchId?: string | null;
  rematchRequestedBy: string[];
  ruleChips: string[];
  /** Group format: "Elimination" | "FixedRounds" (null for 1v1). */
  format?: string | null;
  /** The target board runs targetMin..targetMax (0..5×players). */
  targetMin?: number;
  targetMax?: number;
  duel?: DuelView | null;
  /** Elimination: who escaped, in order. */
  escapeOrder?: string[] | null;
  powersEnabled?: boolean;
  powerLog?: PowerUseView[] | null;
  slapDuel?: "Off" | "Practice" | "Stakes" | string;
  /** Set on story levels (docs/story-api.md). */
  story?: StoryMatchInfo | null;
  /** The table's pace (backend Game/MatchPace.cs): Relaxed | Normal | Quick. */
  speed?: string;
  revealSeconds?: number;
  /** The chant's tempo. */
  bpm?: number;
  /** The soft clock ran out: the players in waitingFor are nudged and forfeit at phaseDeadline. */
  overtime?: boolean;
  /** Who the table is waiting for (lobby: who hasn't opened it yet; picks: who hasn't locked). */
  waitingFor?: string[] | null;
  /** The match was called off before it started (a no-show): nobody won or lost anything. */
  cancelReason?: string | null;
  /** Drops in a row nobody hit; from 3 the players are offered fresh numbers (freshNumberVotes = who agreed). */
  missStreak?: number;
  freshNumberVotes?: string[] | null;
  /** A Lagos Life staked match: the world holds the stakes and pays the winner (the pot less its cut). */
  lagosStake?: { stake: number; pot: number; winnerTakes: number; mode: string } | null;
  /** Room games: the match clock runs out at this time (from the first round). Ahead then wins; level is a shared draw. */
  endsAt?: string | null;
  /** Lagos Life welcome game (a new player's first computer matches): an easy bot that calls after you, the Oracle on by default. */
  welcome?: boolean;
  /** A tournament game: its result goes on the tournament's standings (no rematch). */
  tournamentId?: string | null;
  /** The table's chat is open: a game between people (never the computer). Older servers leave it out. */
  chat?: boolean;
  /** The match stands still while a Vatar world has paused the game (docs/vatar.md). */
  paused?: boolean;
}

export interface BidView {
  auctionId: string;
  target: number;
  amount: number;
  leading: boolean;
}

export interface PrivateSelectionView {
  target?: number | null;
  targetLocked: boolean;
  finger?: number | null;
  fingerLocked: boolean;
  myBids: BidView[];
  heldCredits: number;
  autoSelectedTarget: boolean;
  autoSelectedFinger: boolean;
  /** Third Eye: opponent id → their locked finger. */
  peeks?: Record<string, number> | null;
  /** Escaped from an elimination table; watching until it ends. */
  spectating?: boolean;
  /** The Oracle's Whisper, computed by the server from public information. */
  whisper?: WhisperView | null;
}

export interface MatchEnvelope {
  match: MatchView;
  mine?: PrivateSelectionView | null;
}

export interface ActionOutcome {
  ok: boolean;
  code?: string | null;
  message?: string | null;
  clientActionId?: string | null;
  mine?: PrivateSelectionView | null;
}

export interface GameEvent {
  type: string;
  sequence: number;
  serverTime: string;
  matchId: string;
  roundIndex: number;
  rulesetId: string;
  rulesetVersion: number;
  payload: unknown;
}

export interface PlayerView {
  id: string;
  displayName: string;
  username?: string | null;
  avatarId: string;
  city?: string | null;
  tagline: string;
  level: number;
  xp: number;
  xpIntoLevel: number;
  xpForNextLevel: number;
  wins: number;
  losses: number;
  draws: number;
  winStreak: number;
  bestWinStreak: number;
  matchesPlayed: number;
  isBot: boolean;
  online: boolean;
  equippedHandSkin: string;
  equippedOutfit: string;
  equippedRoomTheme: string;
  equippedChantPack: string;
  /** Plays without an account (no username); signs up to keep their coins. */
  isGuest?: boolean;
}

export interface Balance {
  roundPoints: number;
  gameCoinsAvailable: number;
  gameCoinsHeld: number;
}

export interface RoomPlayerView {
  playerId: string;
  displayName: string;
  avatarId: string;
  isBot: boolean;
  difficulty?: string | null;
  isHost: boolean;
  /** Bots play as a character (content catalogue id). */
  characterId?: string | null;
  /** Has the game open right now. Only online people are seated when the match starts. */
  online?: boolean;
}

export interface RoomView {
  id: string;
  code: string;
  name: string;
  hostId: string;
  mode: "OneVsOne" | "Group";
  maxPlayers: number;
  rounds?: number | null;
  scoreTarget: number;
  auctionEnabled: boolean;
  ranked: boolean;
  isPublic: boolean;
  status: "Open" | "InMatch" | "Closed";
  matchId?: string | null;
  players: RoomPlayerView[];
  expiresAt: string;
  ruleChips: string[];
  format?: "Elimination" | "FixedRounds" | "FirstTo" | string;
  slapDuel?: "Off" | "Practice" | "Stakes" | string;
  powers?: boolean;
  targetMin?: number;
  targetMax?: number;
  /** Every room game has a match clock: 3, 5 or 10 minutes. */
  timeLimitMinutes?: number;
  /** Who was invited and what they said (newest first). NoAnswer: pending for over two minutes. */
  invites?: { playerId: string; displayName: string; avatarId: string; status: "Pending" | "Accepted" | "Declined" | "NoAnswer"; at: string }[] | null;
}

export interface QueueStatus {
  status: "idle" | "searching" | "matched";
  waitingSeconds: number;
  suggestComputer: boolean;
  matchId?: string | null;
  scoreTarget: number;
}

export interface ChallengeView {
  id: string;
  challengerId: string;
  challengerName: string;
  challengedId?: string | null;
  challengedName?: string | null;
  scoreTarget: number;
  ranked: boolean;
  useAuction: boolean;
  status: "Pending" | "Accepted" | "Declined" | "Expired" | "Cancelled";
  matchId?: string | null;
  token?: string | null;
  expiresAt: string;
  challengerAvatarId?: string | null;
}

/** A character's identity and perks (backend Economy/CharacterKits.cs). */
export interface CharacterKitView {
  title: string;
  /** Avatar frame style: ankara | neon | chalk | ember | royal | emerald | gold | creek. */
  frame: string;
  entrance: string;
  taunts: string[];
  victory: string;
  perks: { kind: string; name: string; description: string; value: number }[];
  /** The character's own theme music (MP3), when they have one. */
  theme?: string | null;
}

export interface ShopItemView {
  id: string;
  category: "HandSkin" | "Outfit" | "RoomTheme" | "ChantPack" | "CoinPack" | "Character";
  name: string;
  description: string;
  priceGameCoins: number;
  priceMoney?: string | null;
  moneyCurrency?: string | null;
  grantsGameCoins: number;
  theme: string;
  owned: boolean;
  equipped: boolean;
  tier?: string;
  power?: number;
  guard?: number;
  diabolical?: boolean;
  /** Catalog art (hands: their armory card), e.g. /assets/armory/benin-bronze/card.webp or an admin upload. */
  assetUrl?: string | null;
  /** Hands only: slap-duel needle sweep time and its label (Insane, Fast, Quick, Steady, Calm). */
  needleMs?: number | null;
  needleSpeed?: string | null;
  /** Characters with powers: what they do. */
  powers?: { kind: string; name: string; description: string; usesPerMatch: number }[] | null;
  /** Never sold: earned by a feat (e.g. "daily-streak-7"); unlockHint says how. */
  unlock?: string | null;
  unlockHint?: string | null;
  assets?: Record<string, string> | null;
  /** Characters: title, frame, lines and perks. */
  kit?: CharacterKitView | null;
}

export interface LeaderboardRow {
  rank: number;
  playerId: string;
  displayName: string;
  avatarId: string;
  roundPoints: number;
  wins: number;
  winStreak: number;
  isBot?: boolean;
  username?: string | null;
  losses?: number;
  matchesPlayed?: number;
  slapsLanded?: number;
  slapCoinsWon?: number;
  /** Only on a guest's own "me" row: guests aren't on the board; rank is where they would be. */
  isGuest?: boolean;
}

export interface LeaderboardView {
  scope: string;
  period: string;
  rows: LeaderboardRow[];
  me?: LeaderboardRow | null;
  /** True when another page (of 50) may follow: ask again with skip = the last row's rank. */
  hasMore?: boolean;
}

export interface OrderView {
  id: string;
  productId: string;
  productName: string;
  amount: string;
  currency: string;
  status: string;
  checkoutUrl?: string | null;
  checkoutId?: string | null;
  createdAt: string;
  fulfilledAt?: string | null;
  failureReason?: string | null;
}

export interface LedgerEntry {
  id: string;
  currency: "RoundPoints" | "GameCoins";
  amount: number;
  direction: "Credit" | "Debit" | "Hold" | "Release" | "Capture";
  reasonCode: string;
  balanceAfter: number;
  timestamp: string;
}

export interface DailyRewardDay {
  day: number;
  coins: number;
  claimed: boolean;
  today: boolean;
}

export interface DailyRewardStatus {
  canClaim: boolean;
  streak: number;
  todayIndex: number;
  track: DailyRewardDay[];
  nextResetAt: string;
  /** The character a 7-day streak unlocks, and how far along the player is. */
  reward?: StreakRewardView | null;
  /** The calendar the days are counted in (Africa/Lagos). */
  timeZone?: string | null;
}

export interface StreakRewardView {
  itemId: string;
  name: string;
  description: string;
  assetUrl?: string | null;
  powerName?: string | null;
  powerDescription?: string | null;
  goal: number;
  progress: number;
  unlocked: boolean;
}

export interface DailyClaimResult {
  coins: number;
  streak: number;
  status: DailyRewardStatus;
  balance: Balance;
  /** Set when this claim completed the 7-day streak and unlocked the streak character. */
  unlocked?: { id: string; name: string; description: string; assetUrl?: string | null } | null;
}

/** An in-app notice: a gift, a take-back, coins granted or removed, the streak unlock. */
export interface NoticeView {
  id: string;
  kind: "gift" | "take_back" | "coins_granted" | "coins_removed" | "streak_unlock" | string;
  title: string;
  body?: string | null;
  itemId?: string | null;
  itemName?: string | null;
  itemCategory?: string | null;
  itemArt?: string | null;
  coins?: number | null;
  createdAt: string;
}

export type { AuthResult, AccountInfo } from "./session";

// ---------------------------------------------------------------- players, presence, invites

export type PresenceStatus = "Online" | "InMatch" | "Spectating" | "Offline";

export interface PresenceView {
  playerId: string;
  displayName: string;
  username?: string | null;
  avatarId: string;
  isBot: boolean;
  status: PresenceStatus;
  matchId?: string | null;
  lastSeenAt: string;
  level: number;
  wins: number;
  losses: number;
  matchesPlayed: number;
  characterId?: string | null;
  botDifficulty?: string | null;
  /** In a match: the others at that table (bots included). */
  playingWith?: { playerId: string; displayName: string; avatarId: string; isBot: boolean }[] | null;
}

export interface PlayerDirectoryView {
  players: PresenceView[];
  total: number;
  online: number;
}

export interface InviteResult {
  kind: "duel" | "room";
  matchId?: string | null;
  match?: MatchEnvelope | null;
  challenge?: ChallengeView | null;
  roomCode?: string | null;
  botSeated?: boolean;
  sent?: boolean;
}

export interface InvitesView {
  incoming: ChallengeView[];
  outgoing: ChallengeView[];
}

// ---------------------------------------------------------------- content

export interface PowerView {
  kind: string;
  name: string;
  description: string;
  usesPerMatch: number;
}

export interface CatalogItemView {
  id: string;
  category: string;
  name: string;
  description: string;
  priceGameCoins: number;
  priceMoney?: string | null;
  moneyCurrency?: string | null;
  grantsGameCoins: number;
  theme: string;
  defaultOwned: boolean;
  /** "/assets/…" (bundled) or "/uploads/…" (admin upload on the API host). */
  assetUrl?: string | null;
  assets: Record<string, string>;
  tier: string;
  power: number;
  guard: number;
  powers: PowerView[];
  diabolical: boolean;
  botDifficulty?: string | null;
  soundEvent?: string | null;
  region?: string | null;
  enabled: boolean;
  sortOrder: number;
  updatedAt: string;
}

// ---------------------------------------------------------------- usernames

export interface UsernameCheck {
  username: string;
  available: boolean;
  /** USERNAME_TAKEN | USERNAME_RESERVED | USERNAME_PREMIUM | format codes */
  code?: string | null;
  message: string;
  class?: string | null;
  priceGameCoins?: number | null;
}

export interface PremiumUsername {
  name: string;
  class: string;
  priceGameCoins: number;
}

// ---------------------------------------------------------------- match history (GET /me/matches)

export interface MatchHistoryItem {
  matchId: string;
  mode: string;
  format?: string | null;
  vsComputer: boolean;
  ranked: boolean;
  outcome: string;
  phase: string;
  endedAt: string;
  placement?: number | null;
  won: boolean;
  abandoned: boolean;
  roundPoints: number;
  gameCoins: number;
  players: { playerId: string; displayName: string; isBot: boolean; placement?: number | null; won: boolean }[];
}

/** A free starter face (sign-up and profile). */
export interface StarterAvatar {
  id: string;
  name: string;
  src: string;
}

/** A character's picture in the profile chooser: usable when owned, otherwise shown locked with its price or how to earn it. */
export interface CharacterAvatar {
  characterId: string;
  name: string;
  src: string;
  tier: string;
  priceGameCoins: number;
  unlock?: string | null;
  owned: boolean;
}

export interface AvatarOptions {
  current: string;
  currentCharacterId?: string | null;
  starters: StarterAvatar[];
  characters: CharacterAvatar[];
}

/** Sign-up teaser: characters with powers from the live catalog. */
export interface FeaturedCharacter {
  characterId: string;
  name: string;
  src: string;
  priceGameCoins: number;
  tier: string;
}

export interface TournamentChatMessage {
  id: string;
  kind: "player" | "system";
  playerId?: string | null;
  displayName?: string | null;
  avatarId?: string | null;
  text: string;
  at: string;
  expiresAt: string;
}

export interface TournamentStanding {
  rank: number;
  playerId: string;
  displayName: string;
  avatarId: string;
  points: number;
  wins: number;
  draws: number;
  losses: number;
  played: number;
  place?: number | null;
  prize: number;
  inMatch: boolean;
  /** The tournament game they're in right now (anyone can watch it). */
  matchId?: string | null;
}

/** A chat line at the table (games between people only). */
export interface MatchChatMessage {
  id: string;
  playerId: string;
  displayName: string;
  avatarId: string;
  text: string;
  at: string;
}

/** GET /matches/{id}/chat. */
export interface MatchChatView {
  open: boolean;
  canSend: boolean;
  cooldownSeconds: number;
  maxLength: number;
  availableAt?: string | null;
  messages: MatchChatMessage[];
}

/** Gbedu Hour (Lagos Life): today's or the next daily happy hour; games against people pay `multiplier` times their Round Points. */
export interface GbeduView {
  enabled: boolean;
  active: boolean;
  startsAt: string;
  endsAt: string;
  multiplier: number;
  serverTime: string;
}

/** A Lagos Life tournament (arena): free to enter, random 1v1s for its minutes, the top three share the pot. */
export interface TournamentView {
  id: string;
  name: string;
  /** upcoming (entries not open), registration, running, finishing (last games), finished or cancelled. */
  phase: "upcoming" | "registration" | "running" | "finishing" | "finished" | "cancelled";
  opensAt: string;
  startsAt: string;
  endsAt: string;
  entrants: number;
  minPlayers: number;
  /** The house's prize: entry is free. */
  pot: number;
  prizes: number[];
  leaderboardBonus: number[];
  prizeCharacter?: { id: string; name: string; assetUrl?: string | null; description: string } | null;
  me?: {
    entered: boolean;
    points: number;
    wins: number;
    draws: number;
    losses: number;
    played: number;
    rank?: number | null;
    ready: boolean;
    matchId?: string | null;
    place?: number | null;
    prize: number;
    canJoin: boolean;
    cannotJoinReason?: string | null;
    canChat: boolean;
    chatAvailableAt?: string | null;
  } | null;
  standings: TournamentStanding[];
  chat: TournamentChatMessage[];
  chatCooldownSeconds: number;
  chatTtlSeconds: number;
  chatMaxLength: number;
  cancelReason?: string | null;
  winPoints: number;
  drawPoints: number;
  scoreTarget: number;
  matchMinutes: number;
  serverTime: string;
}
