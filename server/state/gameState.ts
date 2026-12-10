import { STARTING_WEALTH } from "../config/startingWealth.js";
import { AUTO_HOST_ENABLED } from "../config/features.js";
import { EventCard, EraCard, eraCards } from "../data/game_data.js";
import { syncChatGroupsOnRosterChange } from "../logic/chatGroups.js";
import { shuffleArray } from "../utils/shuffle.js";
import type { AiDifficulty } from "../ai/aiPersona.js";
import { emptySessionTelemetry, SessionTelemetry } from "./sessionTelemetry.js";
import type { AwardedPlayerTag, EquippedTagView } from "../logic/tagCatalog.js";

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
  era?: string; 

  rankRewards?: number[];
  overInvestPenalty?: number[];
  rate?: number;

  accumulatedInvested: number; 
  currentInvested: number; 

  roundsNoInvestment: number;
  investedThisRound: boolean;

  startRound?: number; 
  eraBonus?: Record<number, number>; 
  
  // ✅ 埋点数据：投资记录、收益记录、总产出
  investorRecords: Record<string, number>;
  /** 短/风险：每位玩家每轮有投入的精力分段（结算全览个人条） */
  investorRoundSlices?: Record<string, number[]>;
  earningRecords: Record<string, number>;
  totalPayout: number;
  /** 第四时代第二轮未完成长期梯度是否已发放 */
  endGradientPaid?: boolean;
  /** 主持强制撤场，不参与第四时代第二轮梯度 */
  adminForceWithdrawn?: boolean;
}

export interface AuctionOffer {
  offerId: string;
  playerId: string;
  cardId: string;
  cost: number;
}

/** 本场拍卖已成交记录（用于主持撤销发放） */
export interface AuctionCompletedDeal {
  cardId: string;
  playerId: string;
  cost: number;
  /** 主持确认成交或强买强卖；旧档可能缺省 */
  source?: "hammer" | "force_buy";
  /** 第几场拍卖成交；旧档可能缺省 */
  auctionRound?: number;
}

/** 公开加价记录状态 */
export type AuctionBidStatus =
  | "leading"
  | "outbid"
  | "won"
  | "void_passed"
  | "void_force_buy"
  | "void_lot_changed";

/** 整场拍卖每次出价（含分析字段；广播时对玩家脱敏） */
export interface AuctionBidRecord {
  bidId: string;
  auctionRound: number;
  cardId: string;
  playerId: string;
  playerName: string;
  amount: number;
  wealthAtBid: number;
  availableWealthAtBid: number;
  /** 出价 / 当时可用；可用为 0 时为 null */
  bidToAvailableRatio: number | null;
  timestamp: number;
  status: AuctionBidStatus;
}

export type LotteryVisibility = "public" | "private";

export type PublicFeedKind = "lottery" | "auction" | "project" | "era" | "system";

export interface PublicFeedItem {
  id: string;
  round: number;
  era: number;
  phase: Phase;
  kind: PublicFeedKind;
  text: string;
  timestamp: number;
}

export interface AiTurnStatus {
  state: "thinking" | "idle";
  phase?: Phase;
  updatedAt: number;
  /** 本阶段开始等待的时间（前端据此显示已等待秒数） */
  startedAt?: number;
  /** thinking：正在想；retrying：卡住后已重新发起；submitted：已提交；fallback：按保守方案提交 */
  stage?: "thinking" | "retrying" | "submitted" | "fallback";
  /** 本难度最坏等待上限（毫秒），前端进度条按它画 */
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
  /** 线上随机骰子点数 1–20（点数 ×10 为奖金）；主持手动开奖或旧档可能缺省 */
  roll?: number;
  /** 随机源：random.org / 服务端加密随机 / 主持手动 */
  source?: "random.org" | "server" | "manual";
  /** 抽奖完成时间，用于超时自动领取 */
  drawnAt?: number;
  /** 彩票开奖可见性：public 全桌可见点数，private 仅自己与管理端可见 */
  visibility?: LotteryVisibility;
}

/** 主持发起的财富调整，待玩家确认后才入账 */
export interface WealthAdjustOffer {
  offerId: string;
  playerId: string;
  /** 正数加钱，负数扣钱 */
  delta: number;
}

/** 已确认开奖记录（主持可撤回） */
export interface LotteryCompletedDeal {
  playerId: string;
  /** 本次打出的彩票实例 ID（区分跨轮多张彩票） */
  playId?: string;
  /** 开奖所属全局轮次 */
  globalRound?: number;
  /** 实际入账财富（可能已点石成金） */
  amount: number;
  /** 主持填入 / 随机抽出的原额；旧档可能缺省 */
  enteredAmount?: number;
  /** 入账时是否套用了点石成金 */
  goldApplied?: boolean;
  /** 线上随机骰子点数 1–20（点数 ×10 为奖金） */
  roll?: number;
  /** 随机源：random.org / 服务端加密随机 / 主持手动 */
  source?: "random.org" | "server" | "manual";
  visibility?: LotteryVisibility;
}

export interface BuffRoundNote {
  cardId: string;
  role: "used" | "hit";
  text: string;
}

export interface ActiveBuff {
  /** 本轮打出实例 id，结算打火机可精确作废 */
  instanceId?: string;
  cardId: string;
  targetPlayerId?: string;
  targetProjectId?: number;
  visibility?: LotteryVisibility;
  extraData?: any;
}

/** 本轮道具打出效果（结算打火机作废时回滚） */
export interface RoundBuffPlayRecord {
  playId: string;
  ownerId: string;
  cardId: string;
  targetPlayerId?: string;
  targetProjectId?: number;
  energyDeltas: { playerId: string; delta: number }[];
  wealthCredited?: number;
  voided: boolean;
  /** 本张【摸鱼传染】已被哪张【劳逸结合】改判；打火机作废时据此回滚改判 */
  convertedByPlayId?: string;
  /** 本张摸鱼打出时目标已带有哪张【劳逸结合】被动（含实例 id） */
  passiveWorkRestInstanceId?: string;
  /** 本张【劳逸结合】追溯改判了哪些摸鱼（按 playId） */
  convertedSlackPlayIds?: string[];
}

/** 投资阶段打火机声明，结算时统一判定 */
export interface LighterBurnDeclaration {
  id: string;
  casterId: string;
  casterName: string;
  targetPlayerId: string;
  burnCardId: string;
}

/** 结算后仅受害者可见的烧毁提示 */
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

// ✅ 人格分析详细数据
export interface MbtiPersona {
  code: string; // e.g., "LADV"
  label: string; // e.g., "长线激进·创业者"
  desc: string;
  axes: {
    Time: { code: string; percent: number }; // code 'L' or 'Q'
    Risk: { code: string; percent: number }; // code 'A' or 'G'
    Disruption: { code: string; percent: number }; // code 'D' or 'C'
    Motivation: { code: string; percent: number }; // code 'V' or 'R'
  };
  axisScores: {
    longShort: number;      // 正=偏长期，负=偏短期
    riskConserv: number;    // 0~100，>50=激进
    disruptFollow: number;  // 0~100，>50=破坏
    profitSocial: number;   // 正=利益导向，负=社交导向
  };
}

export interface SocialChatEvaluation {
  coordination: number;
  bridging: number;
  trustworthiness: number;
  manipulation: number;
  chatQualityScore: number;
  /** 社交影响力（不因攻心设局扣分，反映用沟通撬动牌局的强度） */
  influence?: number;
  /** 真诚共赢与可信协作程度 */
  goodwill?: number;
  /** 攻心设局 / 诈唬 / 误导 / 施压程度 */
  scheming?: number;
  sampleCount: number;
  source: "llm" | "mock" | "none" | "fallback";
}

export interface SocialBreakdown {
  totalScore: number;
  objectiveScore: number;
  chatScore: number | null;
  /** 社交存在感 0–100（独行实干 ↔ 全场穿梭，含攻心设局影响力） */
  socialPresenceScore?: number;
  /** 真诚共赢分 0–100 */
  goodwillScore?: number | null;
  /** 攻心设局分 0–100 */
  schemingScore?: number | null;
  /** 社交风格轴 0–100（0=真诚共赢, 50=务实均衡, 100=攻心设局；无发言为 null） */
  socialStyleAxis?: number | null;
  /** 是否同时高共赢且高设局（双面操盘） */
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
  primaryPersona: string;  // 命运素描
  primaryPersonaDesc: string;
  mbtiPersona: MbtiPersona; // 决策基因
  socialBreakdown?: SocialBreakdown;
}

export interface SlackHitNotice {
  id: string;
  fromName: string;
  /** 精力变化：负数为扣减，劳逸结合生效为 +8 */
  energyDelta: number;
  energyAfter: number;
  /** 摸鱼后精力为负且已自动解锁锁定投资 */
  investmentAutoUnlocked?: boolean;
  /** 对应的本轮摸鱼流水；打火机作废该次摸鱼时按此精确移除提示 */
  sourcePlayId?: string;
}

export interface Player {
  id: string;
  name: string;
  /** 已登录玩家账号 ID（游客为空） */
  accountId?: string;
  /** 已登录玩家用户名（游客为空） */
  accountUsername?: string;
  socketId?: string; 
  /** 重连票据，仅下发给本人；为空表示主持已允许下一次同名加入重新认领 */
  reconnectToken?: string;

  energy: number;
  wealth: number;
  /** 本轮起始精力是否已经发给这名玩家。离线错过发放时为 false，重连后据此补发，避免把被扣光的精力又加回来。 */
  receivedRoundEnergy?: boolean; 

  connected: boolean;
  ready: boolean; 

  rank: number;

  investment: Record<number, number>;
  /** 讨论/投资阶段本地预填，倒计时结束时服务端据此自动提交 */
  investmentDraft?: Record<number, number>;
  /** 提交投资前快照，供上帝解锁时恢复空提交前的预填 */
  preSubmitInvestmentDraft?: Record<number, number>;
  /** 主持改写草稿时递增，客户端同步表单 */
  investmentDraftAdminRevision?: number;
  longTerm: Record<number, { 
    totalInvested: number; 
    status: "active"|"completed"|"abandoned";
    reward?: number;
    roundSlices?: number[];
  }>;

  riskGains: Record<number, number>;
  inventory: string[];
  usedCards: string[]; 
  activeBuffs: ActiveBuff[];
  /** 本轮使用 / 受到的道具短说明（仅本人广播） */
  buffRoundNotes?: BuffRoundNote[];
  
  // 本轮被谁使用了摸鱼传染（供劳逸结合事后改判）
  slackedBy: string[];
  /** 与 slackedBy 对齐：每次摸鱼实际扣掉的精力（触及 0 时可能小于 8） */
  slackEnergyLost?: number[];
  /** 被摸鱼后待本人确认的弹窗（仅本人广播） */
  pendingSlackHits?: SlackHitNotice[];
  /** 结算打火机命中后待本人确认（未打出须确认后才从手牌移除） */
  pendingLighterBurnNotices?: LighterBurnNotice[];

  /** 本轮（BUFF+投资窗口）已购买咖啡杯数，可退订 */
  coffeePurchasesThisRound?: number;

  // === 数据埋点 ===
  totalEnergyConsumed: number;
  wealthHistory: number[];
  investedRiskEnergy: number;
  investedLongEnergy: number;
  investedShortEnergy: number;
  socialRank: 'A' | 'B' | 'C' | 'D' | 'E' | null;
  /** 社交分来源：auto=终局按聊天内容自动评定，admin=管理员手动覆盖 */
  socialRankSource?: "auto" | "admin";
  /** 自动评定的简短依据（不进入玩家视角） */
  socialRankReason?: string;
  /** AI 从群聊与私信提取的多维社交评估（不进入玩家视角） */
  socialChatEval?: SocialChatEvaluation;
  
  analysisResult?: PersonaAnalysis;
  /** 本局终局评定的高光/整活称号（对全员广播） */
  matchTags?: AwardedPlayerTag[];
  /** 已登录玩家主动佩戴的招牌称号（大厅/等候室头像旁展示） */
  equippedTag?: EquippedTagView | null;
  /** AI 终局核对出的“说一套做一套”次数（仅用于服务端称号判定，不直接广播给玩家） */
  speechInconsistencyCount?: number;
  // === AI 对弈相关 ===
  isAI?: boolean;
  aiPersona?: string; // e.g. "时荫植者", "瞬刻炼金士"
  /** AI 难度：easy / normal / hard（真人玩家为空） */
  aiDifficulty?: "easy" | "normal" | "hard";
  /** AI 座位号 1..5：决定使用哪一组 AI_PLAYER_<n>_* 模型配置 */
  aiSlot?: number;
  /** 管理员在网页端为该座位指定的模型覆盖（不含 Key） */
  aiModelOverride?: string;
  /** 管理端展示用：该 AI 实际使用的模型名（不含 Key） */
  aiModelLabel?: string;

  // === 掉线处理（G 节） ===
  /** 本条连接最后一次离线的时间；在线时清空 */
  offlineSince?: number;
  /** AI 接管中：座位仍是真人，但由 AI 代打 */
  aiTakeover?: boolean;
  /** AI 接管开始时间 */
  aiTakeoverStartedAt?: number;
  /** AI 替打的完整轮数（用于「AI 替你打了 N 轮」与人格分析排除） */
  aiTakeoverRounds?: number;
  /** 精力重新分配后冻结的座位：照常结算，不再投入、不再领精力 */
  seatFrozen?: boolean;
  /** 局中被房主/讲解员移出：座位由 AI 接管到本局结束，本人不能再拿回 */
  kickedFromSeat?: boolean;
  /** 「再等等」后下一次可以再问的时间 */
  dropoutAskAfter?: number;
  // === 6AI 实验室字段 ===
  isAgent?: boolean;
  agentIndex?: number;
  agentModel?: string;
  agentProvider?: string;
}

export interface LabDirectMessage {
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
}

export interface LabPrediction {
  id: string;
  playerId: string;
  playerName: string;
  era: number;
  globalRound: number;
  ranking: string[];
  reasoning: string;
  model?: string;
  timestamp: number;
}

export type LabInteractionMode = "guided_two_step" | "free_two_step" | "free_one_step";
export type LabThinkingMode = "fast" | "moderate" | "deep";

export interface LabAgentDecision {
  id: string;
  timestamp: number;
  phase: Phase;
  era: number;
  roundInEra: number;
  globalRound: number;
  playerId: string;
  playerName: string;
  kind: "prediction" | "investment" | "slack_reaction" | "auction" | "transaction" | "chat" | "community_name";
  model?: string;
  reasoning: string;
  /** 模型实际吐出的原始思考/思维链全文（如有） */
  rawThinking?: string;
  action: unknown;
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  latencyMs?: number;
}

export interface LabRoomMeta {
  runId: string;
  condition: string;
  name: string;
  notes: string;
  gameIndex: number;
  totalGames: number;
  seedBase: number;
  seed: number;
  sessionOrdinal: number;
  chatEnabled: boolean;
  memoryEnabled: boolean;
  predictionEnabled: boolean;
  autoSocialScore: boolean;
  mock: boolean;
  tokenBudgetPerAgent: number;
  interactionMode?: LabInteractionMode;
  thinkingMode?: LabThinkingMode;
  publicChatEnabled?: boolean;
  privateChatEnabled?: boolean;
  customGroupsEnabled?: boolean;
  transferEnabled?: boolean;
  auctionEnabled?: boolean;
  buffCardsEnabled?: boolean;
  coffeeEnabled?: boolean;
  customSystemPrompt?: string;
  promptVersion: string;
  promptHash: string;
  gitCommit: string | null;
  models: string[];
  providers: string[];
  startedAt: number;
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
  /** 超额投资罚（负值，已计入 rank）；用于结算页单独列账 */
  penalty?: number;
  /** 风险项目投爆时扣回的历史收益（负值，已计入 base）；用于结算页单独列账 */
  clawback?: number;
  /** 风险项目投爆时【保险】赔付（正值，已计入 base）；用于结算页单独列账 */
  insurance?: number;
}

export type AdminProjectAdjustEntry =
  | {
      kind: "stake";
      projectId: number;
      playerId: string;
      delta: number;
      phase: "INVESTMENT" | "SETTLEMENT";
    }
  | {
      kind: "withdraw";
      projectId: number;
      phase: "INVESTMENT" | "SETTLEMENT";
    };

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

/** 等待房公开招人召集令 */
export interface RoomRecruitment {
  message: string;
  tags: string[];
  publisherPlayerId: string;
  publisherAccountId: string;
  publisherName: string;
  publisherEquippedTag: EquippedTagView | null;
  publishedAt: number;
  expiresAt: number;
  lastSummonAt?: number;
}

/** 讲解席（D 节）：不参赛、不进结算与排名，线下熟人局由带场人占用 */
export interface GuideSeat {
  id: string;
  name: string;
  socketId?: string;
  reconnectToken?: string;
  connected: boolean;
  joinedAt: number;
}

/** 掉线处理选项（G 节） */
export type DropoutChoice = "ai" | "rebalance" | "wait";

export interface DropoutVote {
  id: string;
  targetPlayerId: string;
  targetName: string;
  /** offline：连续离线触发；force_start：「不等了直接开」触发 */
  reason: "offline" | "force_start";
  startedAt: number;
  endsAt: number;
  /** vote：在线真人投票；host：只由房主 / 讲解员决定 */
  mode: "vote" | "host";
  options: DropoutChoice[];
  ballots: Record<string, DropoutChoice>;
  eligibleVoterIds: string[];
  resolvedAt?: number;
  result?: DropoutChoice;
  resolvedByName?: string;
}

export interface GameState {
  roomId: string;
  players: Player[];
  phase: Phase;

  phaseFinished: Set<string>; 
  readyPlayers: Set<string>;  
  discussionEndsAt?: number;
  investmentEndsAt?: number;
  /** 有值表示投资倒计时已暂停；剩余 = investmentEndsAt - pausedAt */
  investmentTimerPausedAt?: number;
  buffPhaseEndsAt?: number;  

  tutorialStep?: number;    

  transactions: Transaction[];

  chatGroups?: ChatGroup[];
  groupMessages?: GroupMessage[];

  currentEra: number;
  roundInEra: number;
  globalRound: number;
  
  eraSequence: number[]; 

  lastEraRanking?: string[]; 

  activeProjects: ActiveProject[];
  uncompletedProjects: ActiveProject[];
  completedProjects: ActiveProject[];
  
  drawnProjects: Set<number>;
  /** 已为哪一时代发过第一轮项目牌；避免跳过时代介绍后漏发或重复发 */
  projectDrawEra?: number;

  totalRiskEnergyAvailable: number;

  currentEraCard?: EraCard;
  pendingEvents: Record<string, EventCard>; 
  eventCards: Record<string, EventCard>; 
  eventChoices: Record<string, "A" | "B">; 

  logs: string[];
  playerLogs: Record<string, string[]>;
  /** 面向全部真人与 AI 共享的公开信息流（绝不包含私密开奖、私信、暗手牌等私密信息） */
  publicFeed?: PublicFeedItem[];
  /** AI 回合思考状态（公开给玩家用于展示“思考中”） */
  aiTurnStatuses?: Record<string, AiTurnStatus>;
  /** AI 聊天思考/沉默状态（key 为 dm:<humanId>:<aiId> 或 group:<groupId>，广播时按视角过滤） */
  aiChatStatuses?: Record<string, Record<string, AiChatStatusEntry>>;
  lastSettlement?: {
    round: number;
    results: SettlementProjectResult[];
    /** 本轮结算前打火机处理摘要（展示用） */
    lighterResolve?: { hits: number; misses: number };
    hostAdjusted?: boolean;
    hostRevision?: number;
  };

  /** 本轮进入 settlePhase 前的不可变快照（不广播） */
  settlementBaseline?: unknown;
  /** 主持项目调整流水（审计与结算阶段重放） */
  adminProjectAdjustments?: AdminProjectAdjustEntry[];
  /** 主持项目调整版本号，提交时需 expectedRevision 匹配 */
  hostRevision?: number;

  /** 本轮打火机声明（结算时消费） */
  lighterBurnDeclarations?: LighterBurnDeclaration[];
  /** 本轮道具打出流水 */
  roundBuffPlays?: RoundBuffPlayRecord[];

  communityName?: string;
  globalLeaderboard?: { name: string; score: number; roomId?: string; recordedAt?: number }[];
  /** 本轮拍卖已成功成交的道具卡 id */
  auctionDistributedCardIds?: string[];
  /** 主持标出的「当前正在拍」的卡（强买强卖用） */
  auctionFocusCardId?: string;
  /** 当前焦点卡开始时间；自动主持据此计算落槌窗口 */
  auctionFocusSetAt?: number;
  /** 自动主持已跳过的卡（本场不再自动回到这些卡） */
  auctionPassedCardIds?: string[];
  /** 本场拍卖已使用过强买强卖的玩家 id */
  forceBuyUsedPlayerIds?: string[];
  /** 本场拍卖成交明细（主持可撤销） */
  auctionCompletedDeals?: AuctionCompletedDeal[];
  /** 本场拍卖全部出价记录（含分析字段） */
  auctionBids?: AuctionBidRecord[];
  /** @deprecated 旧「主持填价确认」；竞价流程不再写入 */
  pendingAuctionOffers?: AuctionOffer[];
  /** 主持已发出、等待玩家确认的彩票开奖（不广播给玩家） */
  pendingLotteryOffers?: LotteryOffer[];
  /** 已确认彩票开奖（上帝视图撤回用） */
  lotteryCompletedDeals?: LotteryCompletedDeal[];
  /** 主持已发出、等待玩家确认的财富调整（不广播全表） */
  pendingWealthAdjustments?: WealthAdjustOffer[];
  /** 换设备认领：等待主持批准的新连接（不广播 socketId） */
  pendingDeviceClaims?: { playerId: string; socketId: string; requestedAt: number }[];
  /** 进入 TUTORIAL 前的阶段，用于教程结束后判断是否全量 reset */
  tutorialEntryPhase?: Phase;

  // === 系统自动主持 ===
  /** 本房间是否由系统自动主持（默认取 AUTO_HOST_ENABLED，管理端可切换） */
  autoHostEnabled?: boolean;
  /** 等待房自动开局时间 */
  autoStartAt?: number;
  /** 当前阶段下一次自动主持动作的时间（客户端倒计时用） */
  autoHostNextActionAt?: number;

  // === 自助开局（产品版：不需要主持人） ===
  /** 等待房房主：第一个进房的真人，负责选 AI 人数并直接开局 */
  roomOwnerId?: string;
  /** 房主选择的 AI 座位数（0–5）；未设置时按「补满 6 席」处理（兼容旧房间与管理端流程） */
  aiSeats?: number;
  /** 房主选择的目标总人数（4 / 5 / 6 人局） */
  targetSeats?: number;
  /** 房主开启后仅房主可从在线名单发出邀请 */
  ownerOnlyInvite?: boolean;
  /** 房主选择的 AI 难度；新建 AI 座位时使用 */
  aiDifficulty?: AiDifficulty;
  /** 等待房不再自动开局；保留字段兼容旧局 */
  autoStartCancelled?: boolean;
  /** 等待房公开招人公告（满人/开局/过期自动清空） */
  recruitment?: RoomRecruitment;

  // === 讲解员（D 节） ===
  /** 讲解席：一局只能一个，不参赛、不进结算/排名/导出 */
  guide?: GuideSeat;

  // === 掉线处理（G 节） ===
  /** 有人掉线久了怎么办：大家投票（默认）/ 房主决定；开局后锁定 */
  dropoutPolicy?: "vote" | "host";
  /** 进行中的掉线处理卡片（同一时刻最多一张） */
  dropoutVotes?: DropoutVote[];
  /** 座位冻结后，从下一轮发精力起按新人数重锁精力表 */
  energyRelockPending?: boolean;

  // === AI 名单编辑锁（D3） ===
  /** AI 名单版本号：改名 / 换模型需带期望版本，防止两人同时改 */
  aiRosterRevision?: number;
  /** AI 编辑锁：点开改名框后 30 秒内只有持有人能提交 */
  aiEditLocks?: Record<string, { holderId: string; holderName: string; until: number }>;

  // === 安全约束（人本 AI 原则） ===
  /** 危机窗口截止时间；窗口内 AI 不闲聊，只允许固定安全回复 */
  safetyCrisisUntil?: number;
  /** 本房间上一次 AI 安全回复时间（防止多名 AI 重复刷屏） */
  lastAiSafetyReplyAt?: number;
  /** 本房间上一次系统安全提示时间 */
  lastSafetyNoticeAt?: number;

  /**
   * 开局时锁定的人数，决定整局用四/五/六人精力表。
   * 未设置时按当时人数现算（仅开局前）。
   */
  energyTableSize?: number;
  /** 房间创建时间，用于空等候房 TTL */
  roomCreatedAt?: number;
  /** 建房来源 IP，仅用于并发配额，不广播 */
  createdByIp?: string;

  /** 本局唯一标识（首次正式开局时生成） */
  sessionId?: string;
  /** 本局开始时间（首次正式开局） */
  sessionStartedAt?: number;
  /** 行为流水与结算历史（不广播给玩家客户端） */
  sessionTelemetry?: SessionTelemetry;

  // === 严格 Agent 模式 ===
  /**
   * AI 模型失败记录（仅管理端上帝视图可见）。
   * 严格模式下失败不会降级为本地策略，而是暂停本局等待管理员处理。
   */
  aiFailures?: Record<string, AiAgentFailure>;
  /** 投资倒计时是否因 AI 故障被系统暂停（管理员恢复后自动继续） */
  aiDeadlinePaused?: boolean;
  /** 对局暂停时间戳（由房主/在场真人手动暂停，或真人全员离线时由系统自动暂停） */
  gamePausedAt?: number;
  gamePausedByPlayerId?: string;
  gamePausedByName?: string;
  gamePausedReason?: "manual" | "all_humans_offline";
  /** 仅服务端内部标记：本次对局暂停是否顺带冻结了投资倒计时（恢复时仅在这种情况下自动续表） */
  gamePausedFrozeInvestmentTimer?: boolean;
  /** 仅服务端内部标记：最近一次玩家活动或暂存时间，用于延长暂停/断线房间 TTL */
  lastActivityAt?: number;
  /** 产品版 AI 决策内心戏日志（仅管理端上帝视图可见） */
  aiDecisions?: ProductAiDecision[];
  /** 产品版 AI 本局累计 token 消耗（仅管理端上帝视图可见） */
  aiTokenUsage?: Record<string, number>;
  /** 本房间每 AI 每局 token 上限（0 表示不限，未设置时沿用 AI_CONFIG） */
  aiTokenBudgetPerGame?: number;
  /** 投资开场谈判窗口截止时间戳（仅管理端上帝视图可见） */
  aiOpeningUntil?: number;

  // === 6AI 实验室隔离标记与运行数据 ===
  isLabExperiment?: boolean;
  labMeta?: LabRoomMeta;
  labRngState?: number;
  labPredictions?: LabPrediction[];
  labDirectMessages?: LabDirectMessage[];
  labAgentDecisions?: LabAgentDecision[];
  labTokenUsage?: Record<string, number>;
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

export interface AiAgentFailure {
  playerId: string;
  name: string;
  /** 发生失败时所在阶段 */
  phase: string;
  /** 阶段 + 全局轮的唯一键；避免上一轮的故障卡住下一轮同名阶段 */
  phaseKey?: string;
  at: number;
  /** 面向管理员的可读原因（不含 Key） */
  message: string;
  kind: "preflight" | "model_error" | "invalid_output" | "not_configured";
}

export function createInitialGame(roomId: string, _playerNames: string[]): GameState {
  const initialEraSequence = shuffleArray([0, 1, 2, 3, 4]);

  return {
    roomId,
    players: [],
    phase: "ROOM_WAITING",
    roomCreatedAt: Date.now(),
    
    phaseFinished: new Set(),
    readyPlayers: new Set(),

    transactions: [],
    chatGroups: [],
    groupMessages: [],

    currentEra: 1,
    roundInEra: 1,
    globalRound: 1,
    
    eraSequence: initialEraSequence,
    currentEraCard: eraCards.find(c => c.id === (initialEraSequence[0] + 1)) || eraCards[0],

    activeProjects: [],
    uncompletedProjects: [],
    completedProjects: [],
    drawnProjects: new Set(),
    
    totalRiskEnergyAvailable: 0,

    pendingEvents: {},
    eventCards: {},
    eventChoices: {},
    
    logs: [],
    playerLogs: {},
    publicFeed: [],
    aiTurnStatuses: {},
    aiChatStatuses: {},
    aiDecisions: [],
    aiTokenUsage: {},

    investmentEndsAt: undefined,
    investmentTimerPausedAt: undefined,
    gamePausedAt: undefined,
    gamePausedByPlayerId: undefined,
    gamePausedByName: undefined,
    gamePausedReason: undefined,
    gamePausedFrozeInvestmentTimer: undefined,
    lastActivityAt: Date.now(),
    tutorialStep: 0,

    autoHostEnabled: AUTO_HOST_ENABLED,
    autoStartAt: undefined,
    autoStartCancelled: true,
    aiSeats: 0,
    targetSeats: 6,
    ownerOnlyInvite: false,
    autoHostNextActionAt: undefined,

    dropoutPolicy: "vote",
    dropoutVotes: [],
    aiRosterRevision: 0,
    aiEditLocks: {},

    sessionTelemetry: emptySessionTelemetry(),
  };
}

function freshPlayerFromIdentity(
  meta: Pick<
    Player,
    "id" | "name" | "accountId" | "accountUsername" | "equippedTag" | "socketId" | "reconnectToken" | "connected" | "isAI" | "aiPersona" | "aiDifficulty" | "aiSlot" | "aiModelOverride" | "aiModelLabel"
  >
): Player {
  return {
    id: meta.id,
    name: meta.name,
    accountId: meta.accountId,
    accountUsername: meta.accountUsername,
    equippedTag: meta.equippedTag,
    socketId: meta.socketId,
    reconnectToken: meta.reconnectToken,
    connected: meta.connected,
    isAI: meta.isAI,
    aiPersona: meta.aiPersona,
    aiDifficulty: meta.aiDifficulty,
    aiSlot: meta.aiSlot,
    aiModelOverride: meta.aiModelOverride,
    aiModelLabel: meta.aiModelLabel,
    ready: false,
    energy: 15,
    wealth: STARTING_WEALTH,
    rank: 0,
    investment: {},
    longTerm: {},
    riskGains: {},
    inventory: [],
    usedCards: [],
    activeBuffs: [],
    buffRoundNotes: [],
    slackedBy: [],
    coffeePurchasesThisRound: 0,
    totalEnergyConsumed: 0,
    wealthHistory: [STARTING_WEALTH],
    investedRiskEnergy: 0,
    investedLongEnergy: 0,
    investedShortEnergy: 0,
    socialRank: null,
  };
}

/** 同一房间新开一局：保留玩家身份，其余对齐 createInitialGame */
export function resetGameSession(game: GameState): void {
  const preserved = game.players.map((p) => ({
    id: p.id,
    name: p.name,
    accountId: p.accountId,
    accountUsername: p.accountUsername,
    equippedTag: p.equippedTag,
    socketId: p.socketId,
    reconnectToken: p.reconnectToken,
    connected: p.connected,
    isAI: p.isAI,
    aiPersona: p.aiPersona,
    aiDifficulty: p.aiDifficulty,
    aiSlot: p.aiSlot,
    aiModelOverride: p.aiModelOverride,
    aiModelLabel: p.aiModelLabel,
  }));

  const fresh = createInitialGame(game.roomId, []);
  fresh.players = preserved.map(freshPlayerFromIdentity);
  fresh.logs.push("🔄 新一局已开始，状态已重置");

  game.players = fresh.players;
  game.phase = fresh.phase;
  game.phaseFinished = fresh.phaseFinished;
  game.readyPlayers = fresh.readyPlayers;
  game.transactions = fresh.transactions;
  game.chatGroups = fresh.chatGroups;
  game.groupMessages = fresh.groupMessages;
  game.aiFailures = {};
  game.aiDeadlinePaused = false;
  game.aiDecisions = [];
  game.aiTokenUsage = {};
  game.aiOpeningUntil = undefined;
  // 新一局重建「全场」频道（群聊开启时），避免重置后聊天入口消失
  syncChatGroupsOnRosterChange(game);
  game.currentEra = fresh.currentEra;
  game.roundInEra = fresh.roundInEra;
  game.globalRound = fresh.globalRound;
  game.eraSequence = fresh.eraSequence;
  game.lastEraRanking = undefined;
  game.activeProjects = fresh.activeProjects;
  game.uncompletedProjects = fresh.uncompletedProjects;
  game.completedProjects = fresh.completedProjects;
  game.drawnProjects = fresh.drawnProjects;
  game.projectDrawEra = undefined;
  game.totalRiskEnergyAvailable = fresh.totalRiskEnergyAvailable;
  game.currentEraCard = fresh.currentEraCard;
  game.pendingEvents = fresh.pendingEvents;
  game.eventCards = fresh.eventCards;
  game.eventChoices = fresh.eventChoices;
  game.logs = fresh.logs;
  game.playerLogs = fresh.playerLogs;
  game.publicFeed = [];
  game.aiTurnStatuses = {};
  game.aiChatStatuses = {};
  game.investmentEndsAt = undefined;
  game.investmentTimerPausedAt = undefined;
  game.gamePausedAt = undefined;
  game.gamePausedByPlayerId = undefined;
  game.gamePausedByName = undefined;
  game.gamePausedReason = undefined;
  game.gamePausedFrozeInvestmentTimer = undefined;
  game.lastActivityAt = Date.now();
  game.buffPhaseEndsAt = undefined;
  game.discussionEndsAt = undefined;
  game.tutorialStep = 0;
  game.tutorialEntryPhase = undefined;
  game.lastSettlement = undefined;
  game.settlementBaseline = undefined;
  game.adminProjectAdjustments = undefined;
  game.hostRevision = undefined;
  game.lighterBurnDeclarations = undefined;
  game.roundBuffPlays = undefined;
  game.communityName = undefined;
  game.globalLeaderboard = undefined;
  game.auctionDistributedCardIds = undefined;
  game.auctionCompletedDeals = undefined;
  game.auctionBids = undefined;
  game.auctionFocusCardId = undefined;
  game.auctionFocusSetAt = undefined;
  game.auctionPassedCardIds = undefined;
  game.forceBuyUsedPlayerIds = undefined;
  game.pendingAuctionOffers = undefined;
  game.pendingLotteryOffers = undefined;
  game.lotteryCompletedDeals = undefined;
  game.pendingWealthAdjustments = undefined;
  game.pendingDeviceClaims = undefined;
  game.energyTableSize = undefined;
  // 讲解员留在讲解席（D5）；掉线处理卡片与 AI 编辑锁回到默认
  if (game.guide) {
    game.guide.joinedAt = Date.now();
  }
  game.dropoutVotes = [];
  game.energyRelockPending = undefined;
  game.aiRosterRevision = 0;
  game.aiEditLocks = {};
  game.roomCreatedAt = Date.now();
  game.autoStartAt = undefined;
  game.autoStartCancelled = true;
  game.autoHostNextActionAt = undefined;
  game.safetyCrisisUntil = undefined;
  game.lastAiSafetyReplyAt = undefined;
  game.lastSafetyNoticeAt = undefined;
  game.sessionId = undefined;
  game.sessionStartedAt = undefined;
  game.sessionTelemetry = emptySessionTelemetry();
}

export function needsSessionReset(game: GameState): boolean {
  if (game.phase === "GAME_OVER" || game.phase === "COMMUNITY_NAMING") return true;
  if (game.communityName) return true;
  if (game.players.some((p) => p.analysisResult)) return true;
  return false;
}

/** 教程结束（或从教程直接开局）时：必要时全量 reset，否则回到开局前 ERA_INTRO */
export function finishTutorialExit(game: GameState): void {
  if (shouldResetAfterTutorial(game)) {
    resetGameSession(game);
  } else {
    game.phase = "ROOM_WAITING";
    game.tutorialStep = 0;
    game.tutorialEntryPhase = undefined;
  }
}

export function getWealthiestPlayer(game: GameState): Player | undefined {
  if (game.players.length === 0) return undefined;
  return game.players.reduce((best, p) => (p.wealth > best.wealth ? p : best), game.players[0]);
}

/** 当前拥有社区命名权的玩家：在线玩家中财富最高者；AI 与真人平权 */
export function getCommunityNamer(game: GameState): Player | undefined {
  const candidates = game.players.filter((p) => p.connected);
  if (candidates.length === 0) return undefined;
  return candidates.reduce((best, p) => (p.wealth > best.wealth ? p : best), candidates[0]);
}

export function shouldResetAfterTutorial(game: GameState): boolean {
  const entry = game.tutorialEntryPhase;
  if (!entry) return false;
  if (entry !== "ERA_INTRO" && entry !== "TUTORIAL") return true;
  if (game.currentEra > 1 || game.roundInEra > 1 || game.globalRound > 1) return true;
  if (game.lastSettlement) return true;
  if (game.activeProjects.length > 0) return true;
  if (game.players.some((p) => p.wealth > 0 || (p.inventory?.length ?? 0) > 0)) return true;
  return false;
}