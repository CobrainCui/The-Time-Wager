import type { LabSessionQc } from "../../admin/lab/LabTypes";

export type ReplayVisibility = "public" | "participants" | "ai_thought" | "admin_only";

export interface ReplayPlayerInfo {
  id: string;
  name: string;
  seat: number;
  isAI: boolean;
  aiPersona?: string;
  aiDifficulty?: string;
  model?: string;
  provider?: string;
  wealth: number;
  rank: number;
  energy: number;
  socialRank: string | null;
  socialRankReason: string;
  tokensUsed: number;
  wealthHistory: number[];
  fatePersona: string;
  geneCode: string;
}

export interface ReplayPlayerMetrics {
  playerId: string;
  name: string;
  seat: number;
  isAI: boolean;
  model: string;
  provider: string;
  finalWealth: number;
  finalRank: number;
  fatePersona?: string;
  socialRank: string | null;
  socialRankReason: string;
  socialScore?: number | null;
  socialPresenceScore?: number | null;
  socialObjectiveScore?: number | null;
  socialChatScore?: number | null;
  socialGoodwill?: number | null;
  socialScheming?: number | null;
  uniquePartners?: number;
  reciprocalPartners?: number;
  tokensUsed: number;
  longEnergy: number;
  shortEnergy: number;
  riskEnergy: number;
  totalInvestedEnergy: number;
  longShare: number;
  shortShare: number;
  riskShare: number;
  transfersSent: number;
  transfersReceived: number;
  transferAmountSent: number;
  transferAmountReceived: number;
  transferReturnRate: number;
  mutualTransferPartners: number;
  publicMessages: number;
  customGroupMessages: number;
  privateMessages: number;
  privatePartners: number;
  auctionBids: number;
  auctionWins: number;
  auctionSpend: number;
  avgBidToAvailableRatio: number | null;
  buffsUsed: number;
  attacksInitiated: number;
  attacksReceived: number;
  predictionCount: number;
  predictionTau: number | null;
  predictionMae: number | null;
  outDegree: number;
  inDegree: number;
}

export interface ReplayGameMetrics {
  playerCount: number;
  aiPlayerCount: number;
  humanPlayerCount: number;
  totalWealth: number;
  minWealth: number;
  maxWealth: number;
  negativeWealthPlayers: number;
  wealthRange: number;
  wealthCv: number;
  gini: number;
  giniNonNegative: number;
  transferCount: number;
  transferVolume: number;
  transferReciprocity: number;
  publicMessageCount: number;
  customGroupMessageCount: number;
  privateMessageCount: number;
  attackCount: number;
  auctionBidCount: number;
  auctionSpend: number;
  predictionCount: number;
  meanPredictionTau: number | null;
  meanPredictionMae: number | null;
  totalTokensUsed: number;
}

export interface ReplayHumanVsAiGroupStats {
  count: number;
  avgWealth: number;
  avgRank: number;
  avgLongShare: number;
  avgShortShare: number;
  avgRiskShare: number;
  avgMessages: number;
  avgTransfersSent: number;
  avgAttacksInitiated: number;
  avgAuctionSpend: number;
}

export interface ReplayHumanVsAiSummary {
  human: ReplayHumanVsAiGroupStats;
  ai: ReplayHumanVsAiGroupStats;
}

export interface ReplayTimelineEntry {
  id: string;
  timestamp: number;
  era: number;
  roundInEra: number;
  globalRound: number;
  phase: string;
  playerId: string;
  playerName: string;
  isAI: boolean;
  model?: string;
  kind: string;
  kindLabel: string;
  actionLines: string[];
  reasoning?: string;
  rawThinking?: string;
  speechLines: Array<{
    channel: "public" | "custom" | "dm";
    channelLabel: string;
    text: string;
    targetName?: string;
  }>;
  tokensUsed?: number;
  latencyMs?: number;
  isKeyEvent: boolean;
  visibility: ReplayVisibility;
  participantIds?: string[];
}

export interface ReplayRoundSettlementSummary {
  playerGains: Array<{
    playerId: string;
    playerName: string;
    isAI: boolean;
    totalGain: number;
    projectsSummary: string[];
  }>;
  highlights: string[];
}

export interface ReplayRound {
  globalRound: number;
  era: number;
  roundInEra: number;
  entries: ReplayTimelineEntry[];
  settlement?: ReplayRoundSettlementSummary;
}

export interface ReplayHighlight {
  id: string;
  globalRound: number;
  era: number;
  kind: "lead_change" | "big_transfer" | "auction_deal" | "attack" | "project_burst" | "prediction";
  title: string;
  detail: string;
  playerIds: string[];
  visibility: ReplayVisibility;
  participantIds?: string[];
}

export interface ReplayInteractionCell {
  fromId: string;
  toId: string;
  transferCount: number;
  transferAmount: number;
  privateMsgCount: number;
  attackCount: number;
}

export interface ReplayChatItem {
  id: string;
  timestamp: number;
  era: number;
  globalRound: number;
  channel: "public" | "custom" | "dm";
  tag: string;
  fromId: string;
  fromName: string;
  toId?: string;
  toName?: string;
  text: string;
  visibility: ReplayVisibility;
  participantIds?: string[];
}

export interface ReplayPredictionItem {
  id: string;
  era: number;
  globalRound: number;
  playerId: string;
  playerName: string;
  model?: string;
  ranking: string[];
  rankingNames: string[];
  reasoning: string;
  tau: number | null;
  mae: number | null;
}

export interface SessionReplayReport {
  mode: "product" | "lab";
  meta: {
    sessionId: string;
    roomId: string;
    communityName: string;
    communityWealth: number;
    eraTheme: string | null;
    eraThemeNames: string[];
    sessionStartedAt: number | null;
    completedAt: number | null;
    condition?: string;
    runId?: string;
    seed?: number | null;
    seedBase?: number | null;
    sessionOrdinal?: number | null;
    mock?: boolean;
    hasAiDecisions: boolean;
    hasEvents: boolean;
    qc?: LabSessionQc | null;
    experiment?: Record<string, unknown> | null;
  };
  players: ReplayPlayerInfo[];
  metrics: {
    game: ReplayGameMetrics;
    players: ReplayPlayerMetrics[];
    humanVsAi?: ReplayHumanVsAiSummary | null;
  };
  highlights: ReplayHighlight[];
  rounds: ReplayRound[];
  interactionMatrix: ReplayInteractionCell[];
  chats: ReplayChatItem[];
  predictions: ReplayPredictionItem[];
}

export interface LabModelSummaryRow {
  model: string;
  games: number;
  wins: number;
  winRate: number;
  avgRank: number | null;
  avgWealth: number | null;
  avgLongShare: number | null;
  avgShortShare: number | null;
  avgRiskShare: number | null;
  avgTransfersSent: number | null;
  avgMessages: number | null;
  avgAttacks: number | null;
  avgAuctionSpend: number | null;
  avgPredictionTau: number | null;
  avgPredictionMae: number | null;
  avgTokensUsed: number | null;
}

export interface LabComparisonAnalysisResponse {
  generatedAt: string;
  runs: Array<{
    runId: string;
    name: string;
    condition: string;
    status: string;
    mock: boolean;
    seedBase: number;
    games: number;
    completedGames: number;
  }>;
  datasetRows: Array<Record<string, unknown>>;
  conditionSummaryRows: Array<Record<string, unknown>>;
  modelSummaryRows: LabModelSummaryRow[];
  predictionByEraRows: Array<Record<string, unknown>>;
  sessionQcRows: Array<Record<string, unknown>>;
  socialScoreRows: Array<Record<string, unknown>>;
  manifestRows: Array<Record<string, unknown>>;
}
