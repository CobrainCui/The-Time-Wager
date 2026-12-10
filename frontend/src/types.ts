export type Phase =
  | "ROOM_WAITING"
  | "ERA_INTRO"
  | "TUTORIAL"
  | "AUCTION"
  | "BUFF_USAGE"
  | "INVESTMENT"
  | "SETTLEMENT"
  | "COMMUNITY_NAMING"
  | "GAME_OVER";

export interface Transaction {
  id: string;
  fromId: string;
  fromName: string;
  toId: string;
  toName: string;
  amount: number;
  note: string;
  status: "pending" | "accepted" | "rejected";
  timestamp: number;
  /** 客户端乐观发送 id，用于一对一对账去重 */
  clientTempId?: string;
}

export type ChatGroupKind = "public" | "custom";

export interface ChatGroup {
  id: string;
  kind: ChatGroupKind;
  name: string;
  memberIds: string[];
  ownerId?: string;
  createdById?: string;
  createdAt: number;
}

export interface GroupMessage {
  id: string;
  groupId: string;
  fromId: string;
  fromName: string;
  text: string;
  timestamp: number;
  clientTempId?: string;
}

export interface ActiveProject {
  id: number;
  name: string;
  type: "short" | "long" | "risk";
  color?: string; 
  maxEnergy: number;
  
  accumulatedInvested: number; 
  currentInvested: number; 

  rankRewards?: number[];
  overInvestPenalty?: number[];
  rate?: number;
  roundsNoInvestment: number; 
  investedThisRound: boolean;
  era?: string;

  investorRecords: Record<string, number>;
  /** 短/风险：每轮有投入的分段（结算全览个人条） */
  investorRoundSlices?: Record<string, number[]>;
  earningRecords: Record<string, number>;
  totalPayout: number;
  /** 第四时代第二轮未完成长期梯度是否已发放 */
  endGradientPaid?: boolean;
}

export interface BuffCard {
  id: string;
  name: string;
  type: 'gain' | 'interfere' | 'special';
  description: string;
  auctionRound: number;
}

export interface ActiveBuff {
  cardId: string;
  targetPlayerId?: string;
  targetProjectId?: number;
  extraData?: any;
}

export interface LongTermProgress {
  projectId: number;
  totalInvested: number;
  status: "active" | "completed" | "abandoned";
  reward?: number;
  /** 每轮投入精力（结算全览个人条分段） */
  roundSlices?: number[];
}

export interface SocialBreakdown {
  totalScore: number;
  objectiveScore: number;
  chatScore: number | null;
  socialPresenceScore?: number;
  goodwillScore?: number | null;
  schemingScore?: number | null;
  socialStyleAxis?: number | null;
  isDualSocialStyle?: boolean;
  publicMessages: number;
  customGroupMessages: number;
  privateMessages: number;
  customGroupsCreated: number;
  customGroupsJoined: number;
  uniquePartners: number;
  reciprocalPartners: number;
  acceptedTransfers: number;
  mutualTransferPartners: number;
  supportBuffsToOthers: number;
  coInvestmentSyncCount: number;
  chatManipulationBonus: number;
  bridgeEligible: boolean;
}

export interface PersonaAnalysis {
  scores: {
    longTermism: number;
    shortTermism: number;
    riskTaking: number;
    ruleIntervention: number;
    socialConnection: number;
    resourceConversion: number;
  };
  personaScores: {
    compass: number;
    gardener: number;
    trigger: number;
    alchemist: number;
    bridge?: number;
  };
  primaryPersona: string;   // 命运素描
  primaryPersonaDesc: string;
  mbtiPersona?: {
    code: string; // e.g., "LADV"
    label: string; // e.g., "长线激进·创业者"
    desc: string;
    axes: {
      Time: { code: string; percent: number }; // code 'L' or 'Q'
      Risk: { code: string; percent: number }; // code 'A' or 'G'
      Disruption: { code: string; percent: number }; // code 'D' or 'C'
      Motivation: { code: string; percent: number }; // code 'V' or 'R'
    };
    axisScores: { longShort: number; riskConserv: number; disruptFollow: number; profitSocial: number };
  };
  socialBreakdown?: SocialBreakdown;
}

export interface SlackHitNotice {
  id: string;
  fromName: string;
  energyDelta: number;
  energyAfter: number;
  investmentAutoUnlocked?: boolean;
}

export interface LighterBurnNotice {
  id: string;
  cardId: string;
  cardName: string;
  /** played/inventory=命中；miss=被指定但没烧掉任何卡 */
  kind: "inventory" | "played" | "miss";
  casterName: string;
  message: string;
  energyRefund?: number;
  wealthRefund?: number;
}

export interface BuffRoundNote {
  cardId: string;
  role: "used" | "hit";
  text: string;
}

export type TagCategory = "serious" | "fun";

export interface AwardedPlayerTag {
  id: string;
  category: TagCategory;
  name: string;
  displayName: string;
  color: string;
  icon: string;
  blurb: string;
  evidence: string;
  tier: 1 | 2 | 3;
  upgraded?: boolean;
}

export interface EquippedTagView {
  id: string;
  category: TagCategory;
  displayName: string;
  color: string;
  icon: string;
  tier: 1 | 2 | 3;
}

export interface Player {
  id: string;
  name: string;
  energy: number;
  wealth: number; 
  connected: boolean;
  ready: boolean; 
  rank: number;
  investment: Record<number, number>;
  investmentDraft?: Record<number, number>;
  investmentDraftAdminRevision?: number;
  longTerm: Record<number, LongTermProgress>;

  inventory: string[]; 
  usedCards: string[];
  activeBuffs: ActiveBuff[];
  /** 本轮道具发动/被用短记录（仅本人可见） */
  buffRoundNotes?: BuffRoundNote[];
  
  // 本轮被谁使用了摸鱼传染
  slackedBy: string[];
  /** 被摸鱼后待本人确认（仅本人可见） */
  pendingSlackHits?: SlackHitNotice[];
  /** 结算打火机命中后待本人确认 */
  pendingLighterBurnNotices?: LighterBurnNotice[];

  /** 本轮已购咖啡杯数（服务端权威） */
  coffeePurchasesThisRound?: number;

  totalEnergyConsumed: number; 
  wealthHistory: number[];     
  investedRiskEnergy: number;
  investedLongEnergy: number;
  investedShortEnergy?: number;
  /** 该玩家在各风险项目上已拿到、尚未被追回的收益（用于卡面提醒「投爆会扣回」） */
  riskGains?: Record<number, number>;
  socialRank: 'A' | 'B' | 'C' | 'D' | 'E' | null;
  socialRankSource?: "auto" | "admin";
  socialRankReason?: string;
  
  analysisResult?: PersonaAnalysis;
  matchTags?: AwardedPlayerTag[];
  equippedTag?: EquippedTagView | null;

  isAI?: boolean;
  aiPersona?: string;
  /** AI 难度（真人玩家为空） */
  aiDifficulty?: "easy" | "normal" | "hard";
  /** AI 座位号 1..5（对应 AI_PLAYER_<n>_* 配置） */
  aiSlot?: number;
  /** 管理员在网页端为该座位指定的模型覆盖 */
  aiModelOverride?: string;
  /** 管理端展示用：该 AI 实际使用的模型（不含 Key） */
  aiModelLabel?: string;
  /** 6AI 实验室字段 */
  isAgent?: boolean;
  agentIndex?: number;
  agentModel?: string;
  agentProvider?: string;
  /** 掉线处理：AI 接管中（座位仍是本人，回来即交还） */
  aiTakeover?: boolean;
  /** AI 替打的完整轮数 */
  aiTakeoverRounds?: number;
  /** 精力重新分配后冻结的座位 */
  seatFrozen?: boolean;
  offlineSince?: number;
}

/** 讲解席（一局只能一个，不参赛） */
export interface GuideSeatInfo {
  id: string;
  name: string;
  connected: boolean;
}

export type DropoutChoice = "ai" | "rebalance" | "wait";

/** 掉线处理卡片（服务端只下发票数） */
export interface DropoutVoteView {
  id: string;
  targetPlayerId: string;
  targetName: string;
  reason: "offline" | "force_start";
  startedAt: number;
  endsAt: number;
  mode: "vote" | "host";
  options: DropoutChoice[];
  eligibleCount: number;
  castCount: number;
  counts: Record<string, number>;
}

export interface AiEditLockView {
  holderId: string;
  holderName: string;
  until: number;
}

export interface EventOption {
  energyChange: number;
  wealthChange: number;
  description: string;
}

export interface EventCard {
  id: number;
  name: string;
  description: string;
  optionA: EventOption;
  optionB: EventOption;
}

export interface EraCard {
  id: number;
  name: string;
  era: string;
  description: string;
  themeColor: string;
}

export interface GainBreakdown {
  total: number;
  base: number;
  rank: number;
  era: number;
  /** 点石成金乘算前的基础项合计；仅该分项被乘过时存在 */
  baseBeforeGold?: number;
  /** 点石成金乘算前的排名奖合计；仅该分项被乘过时存在 */
  rankBeforeGold?: number;
  /** 点石成金乘算前的时代加成合计；仅该分项被乘过时存在 */
  eraBeforeGold?: number;
  /** 超额投资罚（负值，已计入 rank） */
  penalty?: number;
  /** 风险项目投爆时扣回的历史收益（负值，已计入 base） */
  clawback?: number;
  /** 风险项目投爆时【保险】赔付（已计入 base） */
  insurance?: number;
}

export interface SettlementHistoryEntry {
  round: number;
  currentEra: number;
  roundInEra: number;
  results: SettlementProjectResult[];
}

export interface SettlementProjectResult {
  projectId: number;
  name: string;
  type: "short" | "long" | "risk";
  maxEnergy: number;
  totalInvested: number;
  isExploded: boolean;
  isCompleted: boolean;
  /** 本轮被【项目做空】短路结算 */
  shortSold?: boolean;
  /** 第四时代第二轮未完成长期梯度结算 */
  endGradient?: boolean;
  playerInvestments: Record<string, number>; 
  playerGains: Record<string, GainBreakdown>;
}

export type LotterySource = "random.org" | "server" | "manual";

export type LotteryVisibility = "public" | "private";

export interface PublicFeedItem {
  id: string;
  round: number;
  era: number;
  phase: Phase;
  kind: "lottery" | "auction" | "project" | "era" | "system";
  text: string;
  timestamp: number;
}

export interface AiTurnStatus {
  state: "thinking" | "idle";
  phase?: Phase;
  updatedAt: number;
  /** 本阶段开始等待的时间（用于显示已等待秒数） */
  startedAt?: number;
  /** thinking：正在想；retrying：卡住后已重新发起；submitted：已提交；fallback：按保守方案提交 */
  stage?: "thinking" | "retrying" | "submitted" | "fallback";
  /** 本难度最坏等待上限（毫秒），进度条按它画 */
  maxWaitMs?: number;
  /** 当前第几次尝试（1 起） */
  attempt?: number;
}

export interface AiChatStatusEntry {
  playerId: string;
  playerName: string;
  state: "thinking" | "silent";
  updatedAt: number;
}

export interface LotteryOffer {
  offerId: string;
  playerId: string;
  amount: number;
  /** 线上随机骰子点数 1–20（点数 ×10 为奖金） */
  roll?: number;
  source?: LotterySource;
  drawnAt?: number;
  visibility?: LotteryVisibility;
}

export interface AiAgentFailure {
  playerId: string;
  name: string;
  phase: string;
  at: number;
  message: string;
  kind: "preflight" | "model_error" | "invalid_output" | "not_configured";
}

export interface ProductAiDecision {
  id: string;
  timestamp: number;
  phase: Phase;
  era: number;
  roundInEra: number;
  globalRound: number;
  playerId: string;
  playerName: string;
  kind:
    | "investment"
    | "auction"
    | "transfer"
    | "dm_reply"
    | "group_chat"
    | "group_welcome"
    | "opening_chat"
    | "community_name"
    | "unlock_reinvest";
  model?: string;
  reasoning: string;
  rawThinking?: string;
  summary?: string;
  totalTokens?: number;
  latencyMs?: number;
}

/** 等待房公开招人召集令 */
export interface RoomRecruitment {
  message: string;
  tags: string[];
  publisherPlayerId: string;
  publisherName: string;
  publisherEquippedTag: EquippedTagView | null;
  publishedAt: number;
  expiresAt: number;
  lastSummonAt?: number;
}

export interface GameState {
  roomId: string;
  /** 本局 session id：新一局会变化，用于清空上一局的聊天/交易视图 */
  sessionId?: string;
  players: Player[];
  phase: Phase;

  readyPlayers: string[]; 
  phaseFinished: string[];

  transactions: Transaction[];
  chatGroups?: ChatGroup[];
  groupMessages?: GroupMessage[];
  /** 本场可见私信/转账归档元数据（热尾之外是否还有更早记录） */
  transactionLog?: { total: number; hasMore: boolean };
  /** 主持当前是否处于某玩家只读视角（仅管理端下发） */
  adminPerspectivePlayerId?: string | null;
  /** 上帝视角标记（仅管理端总览时下发） */
  isGodView?: boolean;
  /** 讲解员视角（讲解员专用，可见全场投入/手牌/AI 推理） */
  isGuideView?: boolean;
  /** 讲解席（全员可见） */
  guide?: GuideSeatInfo | null;
  /** 有人掉线久了怎么办：大家投票 / 房主决定（开局后锁定） */
  dropoutPolicy?: "vote" | "host";
  /** 当前进行中的掉线处理卡片 */
  dropoutVote?: DropoutVoteView | null;
  /** AI 名单版本号与编辑锁（防止两人同时改名） */
  aiRosterRevision?: number;
  aiEditLocks?: Record<string, AiEditLockView>;

  currentEra: number;
  roundInEra: number;
  globalRound: number;
  /** 开局锁定的人数；第 1 轮消耗前可能随座位重锁 */
  energyTableSize?: number;
  /** 服务端按锁定人数算出的下一轮精力；终局为 null */
  nextRoundEnergy?: number | null;

  discussionEndsAt?: number;
  investmentEndsAt?: number;
  /** 有值表示投资倒计时已暂停；剩余 = investmentEndsAt - pausedAt */
  investmentTimerPausedAt?: number;
  /** 对局暂停状态（玩家主动暂停时写入） */
  gamePausedAt?: number;
  gamePausedByPlayerId?: string;
  gamePausedByName?: string;
  gamePausedReason?: "manual" | "all_humans_offline";
  buffPhaseEndsAt?: number;
  /** 与 investmentEndsAt 同包下发，用于校正倒计时 */
  serverNow?: number;
  tutorialStep?: number;

  /** 系统自动主持开关 */
  autoHostEnabled?: boolean;
  /** 等待房自动开局时间 */
  autoStartAt?: number;
  /** 当前阶段下一次自动主持动作时间（时代介绍/结算/拍卖/命名倒计时） */
  autoHostNextActionAt?: number;

  /** 等待房房主（第一个进房的真人）：可设置 AI 人数并直接开局 */
  roomOwnerId?: string;
  /** 房主选择的 AI 座位数（0–5）；默认 0 */
  aiSeats?: number;
  /** 房主选择的目标人数（4 / 5 / 6 人局） */
  targetSeats?: number;
  /** 房主开启后仅房主可从在线名单发出邀请 */
  ownerOnlyInvite?: boolean;
  /** 房主选择的 AI 难度 */
  aiDifficulty?: "easy" | "normal" | "hard";
  /** 房主手动取消了 30 秒自动开局（想等朋友） */
  autoStartCancelled?: boolean;
  /** 等待房公开招人公告 */
  recruitment?: RoomRecruitment;

  /** 严格 Agent 模式：AI 模型故障（仅管理端上帝视图下发） */
  aiFailures?: Record<string, AiAgentFailure>;
  /** 投资倒计时是否因 AI 故障被系统暂停 */
  aiDeadlinePaused?: boolean;
  /** 产品版 AI 决策内心戏日志（仅管理端上帝视图下发） */
  aiDecisions?: ProductAiDecision[];
  /** 产品版 AI 本局累计 token 消耗（仅管理端上帝视图下发） */
  aiTokenUsage?: Record<string, number>;
  /** 本房间每 AI 每局 token 上限（0 表示不限） */
  aiTokenBudgetPerGame?: number;
  /** 投资开场谈判窗口截止时间戳（仅管理端上帝视图下发） */
  aiOpeningUntil?: number;

  activeProjects: ActiveProject[];
  uncompletedProjects: ActiveProject[];
  completedProjects: ActiveProject[];
  /** 本局曾抽出的项目 id（含已离场） */
  drawnProjects?: number[];

  totalRiskEnergyAvailable: number;

  currentEraCard?: EraCard;
  pendingEvents?: Record<string, EventCard>; 

  /** 仅管理端上帝视图下发，玩家端不再接收（避免泄露隐藏信息） */
  logs?: string[];
  /** 面向全桌玩家与 AI 共享的公开信息流 */
  publicFeed?: PublicFeedItem[];
  /** AI 回合思考状态 */
  aiTurnStatuses?: Record<string, AiTurnStatus>;
  /** AI 聊天思考/沉默状态（已按当前玩家视角过滤） */
  aiChatStatuses?: Record<string, Record<string, AiChatStatusEntry>>;
  /** 仅上帝视图：本轮道具流水（玩家视图不下发） */
  roundBuffPlays?: Record<string, unknown>[];
  /** 仅上帝视图：本轮打火机声明（玩家视图不下发） */
  lighterBurnDeclarations?: Record<string, unknown>[];
  /** 仅上帝视图：玩家个人日志（玩家视图不下发） */
  playerLogs?: Record<string, string[]>;

  lastSettlement?: {
    round: number;
    results: SettlementProjectResult[];
    /** 仅上帝视图：本轮打火机命中/未命中摘要 */
    lighterResolve?: { hits: number; misses: number };
    hostAdjusted?: boolean;
    hostRevision?: number;
  };

  hostRevision?: number;
  /** 主持上帝视角：结算阶段牌面项目列表（来自结算快照） */
  settlementBaselineActiveProjects?: ActiveProject[];

  /** 本局各轮结算快照（不含 telemetry 事件） */
  settlementHistory?: SettlementHistoryEntry[];
  
  communityName?: string;
  globalLeaderboard?: { name: string; score: number; recordedAt?: number }[];
  /** 本轮拍卖已成功成交的道具卡 id */
  auctionDistributedCardIds?: string[];
  /** 正在拍的卡 */
  auctionFocusCardId?: string;
  /** 当前焦点卡开始时间（自动落槌倒计时用） */
  auctionFocusSetAt?: number;
  /** 自动主持已跳过的卡（本场不再自动回到） */
  auctionPassedCardIds?: string[];
  /** 本场拍卖已用过强买强卖的玩家 */
  forceBuyUsedPlayerIds?: string[];
  /** 本场拍卖成交明细（主持撤销发放用） */
  auctionCompletedDeals?: {
    cardId: string;
    playerId: string;
    cost: number;
    auctionRound?: number;
    source?: "hammer" | "force_buy";
  }[];
  /** 起拍价（固定为 5） */
  auctionStartingBid?: number;
  /** 现在最高价 */
  auctionCurrentBid?: number;
  auctionHighBidderId?: string | null;
  auctionHighBidderName?: string | null;
  /** 当前领先出价的 id（主持确认成交防过期用） */
  auctionHighBidId?: string | null;
  /** 至少要出到 */
  auctionMinimumNextBid?: number;
  /** 本场已成交（玩家可见：卡、得主、成交价；不含出价时的财富比例） */
  auctionSoldLots?: {
    cardId: string;
    playerId: string;
    playerName: string;
    cost: number;
    source?: "hammer" | "force_buy";
  }[];
  /** 本局已发放的全部拍卖成交（公开情报，不含是否已使用） */
  auctionSessionWins?: {
    cardId: string;
    playerId: string;
    playerName: string;
    cost: number;
    auctionRound?: number;
    source?: "hammer" | "force_buy";
  }[];
  auctionBidHistory?: {
    bidId: string;
    playerId: string;
    playerName: string;
    amount: number;
    incrementFromPrevious: number;
    timestamp: number;
    status: "leading" | "outbid" | "won" | "void_passed" | "void_force_buy" | "void_lot_changed";
  }[];
  /** 仅管理端：全部出价（含可用财富与比例） */
  auctionBids?: {
    bidId: string;
    auctionRound: number;
    cardId: string;
    playerId: string;
    playerName: string;
    amount: number;
    wealthAtBid: number;
    availableWealthAtBid: number;
    bidToAvailableRatio: number | null;
    timestamp: number;
    status: string;
  }[];
  /** @deprecated 旧填价确认 */
  pendingAuctionOffers?: { offerId: string; playerId: string; cardId: string; cost: number }[];
  /** @deprecated */
  pendingAuctionOffer?: { offerId: string; playerId: string; cardId: string; cost: number };
  /** @deprecated */
  myPendingAuctionOffers?: { offerId: string; playerId: string; cardId: string; cost: number }[];
  /** 仅管理端：待玩家确认的彩票开奖 */
  pendingLotteryOffers?: LotteryOffer[];
  /** 仅本人：待确认的彩票开奖（刷新/重连后仍显示弹窗） */
  pendingLotteryOffer?: LotteryOffer;
  /** 仅管理端：已确认彩票开奖 */
  lotteryCompletedDeals?: {
    playerId: string;
    amount: number;
    enteredAmount?: number;
    goldApplied?: boolean;
    roll?: number;
    source?: LotterySource;
  }[];
  /** 仅管理端：待玩家确认的财富调整 */
  pendingWealthAdjustments?: { offerId: string; playerId: string; delta: number }[];
  /** 仅本人：待确认的财富调整 */
  pendingWealthAdjustment?: { offerId: string; playerId: string; delta: number };
  /** 仅管理端：待认领的新设备 */
  pendingDeviceClaims?: { playerId: string; requestedAt: number }[];
  /** 6AI 实验室：仅管理端上帝视图下发 */
  isLabExperiment?: boolean;
  labMeta?: {
    runId: string;
    condition: string;
    name: string;
    gameIndex: number;
    totalGames: number;
    seedBase: number;
    seed: number;
    chatEnabled: boolean;
    memoryEnabled: boolean;
    predictionEnabled: boolean;
    mock: boolean;
    tokenBudgetPerAgent: number;
  } | null;
  labTokenUsage?: Record<string, number>;
  labPredictions?: Array<{
    id: string;
    playerId: string;
    playerName: string;
    era: number;
    globalRound: number;
    ranking: string[];
    reasoning: string;
    model?: string;
    timestamp: number;
  }>;
  labDirectMessages?: Array<{
    id: string;
    fromId: string;
    fromName: string;
    toId: string;
    toName: string;
    text: string;
    timestamp: number;
    era: number;
    roundInEra: number;
    globalRound: number;
  }>;
  labAgentDecisions?: Array<{
    id: string;
    timestamp: number;
    phase: Phase;
    era: number;
    roundInEra: number;
    globalRound: number;
    playerId: string;
    playerName: string;
    kind: string;
    model?: string;
    reasoning: string;
    rawThinking?: string;
    action: unknown;
    totalTokens?: number;
    latencyMs?: number;
  }>;
}