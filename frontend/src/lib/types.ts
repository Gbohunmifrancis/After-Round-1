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

export type MatchPhase = "Lobby" | "TargetSelection" | "FingerSelection" | "Reveal" | "Completed" | "Abandoned";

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
  isGuest: boolean;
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
}

export interface ShopItemView {
  id: string;
  category: "HandSkin" | "Outfit" | "RoomTheme" | "ChantPack" | "CoinPack";
  name: string;
  description: string;
  priceGameCoins: number;
  priceMoney?: string | null;
  moneyCurrency?: string | null;
  grantsGameCoins: number;
  theme: string;
  owned: boolean;
  equipped: boolean;
}

export interface LeaderboardRow {
  rank: number;
  playerId: string;
  displayName: string;
  avatarId: string;
  roundPoints: number;
  wins: number;
  winStreak: number;
}

export interface LeaderboardView {
  scope: string;
  period: string;
  rows: LeaderboardRow[];
  me?: LeaderboardRow | null;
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
}

export interface DailyClaimResult {
  coins: number;
  streak: number;
  status: DailyRewardStatus;
  balance: Balance;
}

export interface AuthResult {
  token: string;
  player: PlayerView;
  balance: Balance;
}
