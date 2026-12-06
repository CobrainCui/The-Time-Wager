import type {
  GameState,
  GroupMessage,
  Player,
  SocialBreakdown,
  SocialChatEvaluation,
} from "../state/gameState.js";
import { AnalysisWeights, FateSketchThresholds } from "../secrets.js";
import type { SocialRank } from "../ai/socialScore.js";

interface NormalizedTx {
  id: string;
  fromId: string;
  toId: string;
  amount: number;
  note: string;
  status: "pending" | "accepted" | "rejected";
  timestamp: number;
}

interface NormalizedDm {
  fromId: string;
  toId: string;
  text: string;
  timestamp: number;
}

export interface ObjectiveSocialMetrics {
  objectiveScore: number;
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
}

function collectNormalizedGroupMessages(game: GameState): GroupMessage[] {
  const byId = new Map<string, GroupMessage>();
  for (const m of game.groupMessages ?? []) {
    if (m?.id) byId.set(m.id, m);
  }
  for (const ev of game.sessionTelemetry?.events ?? []) {
    if (ev.type !== "group_message") continue;
    const msgId = String(ev.payload?.messageId ?? ev.payload?.id ?? ev.id);
    if (!byId.has(msgId)) {
      byId.set(msgId, {
        id: msgId,
        groupId: String(ev.payload?.groupId ?? ""),
        fromId: String(ev.playerId ?? ev.payload?.fromId ?? ""),
        fromName: String(ev.payload?.fromName ?? ""),
        text: String(ev.payload?.text ?? ""),
        timestamp: ev.timestamp,
      });
    }
  }
  return Array.from(byId.values());
}

function collectNormalizedTransactions(game: GameState): NormalizedTx[] {
  const byId = new Map<string, NormalizedTx>();
  for (const tx of game.transactions ?? []) {
    byId.set(tx.id, {
      id: tx.id,
      fromId: tx.fromId,
      toId: tx.toId,
      amount: Number(tx.amount) || 0,
      note: String(tx.note ?? ""),
      status: tx.status,
      timestamp: tx.timestamp,
    });
  }
  for (const ev of game.sessionTelemetry?.events ?? []) {
    if (ev.type === "transaction_created") {
      const txId = String(ev.payload?.txId ?? ev.payload?.id ?? ev.id);
      if (!byId.has(txId)) {
        byId.set(txId, {
          id: txId,
          fromId: String(ev.playerId ?? ev.payload?.fromId ?? ""),
          toId: String(ev.payload?.toId ?? ""),
          amount: Number(ev.payload?.amount ?? 0) || 0,
          note: String(ev.payload?.note ?? ""),
          status: (ev.payload?.status as NormalizedTx["status"]) ?? "pending",
          timestamp: ev.timestamp,
        });
      }
    } else if (ev.type === "transaction_resolved") {
      const txId = String(ev.payload?.txId ?? "");
      const existing = byId.get(txId);
      if (existing) {
        const nextStatus = ev.payload?.status;
        if (nextStatus === "accepted" || nextStatus === "rejected") {
          existing.status = nextStatus;
        }
      }
    }
  }
  return Array.from(byId.values());
}

function collectNormalizedDms(game: GameState, txs: NormalizedTx[]): NormalizedDm[] {
  const dms: NormalizedDm[] = [];
  for (const tx of txs) {
    if (tx.amount === 0 && tx.note.trim().length > 0 && tx.fromId && tx.toId) {
      dms.push({
        fromId: tx.fromId,
        toId: tx.toId,
        text: tx.note.trim(),
        timestamp: tx.timestamp,
      });
    }
  }
  for (const dm of game.labDirectMessages ?? []) {
    const text = String(dm.text ?? "").trim();
    if (!text || !dm.fromId || !dm.toId) continue;
    dms.push({
      fromId: dm.fromId,
      toId: dm.toId,
      text,
      timestamp: dm.timestamp,
    });
  }
  return dms;
}

/** 计算纯客观社交与协作指标（零副作用，可供终局评分与测试共用） */
export function computeObjectiveSocialMetrics(
  player: Player,
  game: GameState
): ObjectiveSocialMetrics {
  const pid = player.id;
  const groups = game.chatGroups ?? [];
  const publicGroupIds = new Set(
    groups.filter((g) => g.kind === "public").map((g) => g.id)
  );
  const customGroups = groups.filter((g) => g.kind === "custom");
  const customGroupIds = new Set(customGroups.map((g) => g.id));

  const groupMessages = collectNormalizedGroupMessages(game);
  const transactions = collectNormalizedTransactions(game);
  const dms = collectNormalizedDms(game, transactions);

  let publicMessages = 0;
  let customGroupMessages = 0;
  const spokenCustomGroupIds = new Set<string>();
  const speakersByGroupId = new Map<string, Set<string>>();

  for (const msg of groupMessages) {
    const text = String(msg.text ?? "").trim();
    if (!text) continue;
    const isPublic =
      publicGroupIds.size > 0
        ? publicGroupIds.has(msg.groupId)
        : msg.groupId === "public" || msg.groupId.startsWith("pub");
    const isCustom =
      customGroupIds.has(msg.groupId) || (!isPublic && msg.groupId !== "");

    if (!speakersByGroupId.has(msg.groupId)) {
      speakersByGroupId.set(msg.groupId, new Set());
    }
    speakersByGroupId.get(msg.groupId)!.add(msg.fromId);

    if (msg.fromId === pid) {
      if (isPublic) {
        publicMessages += 1;
      } else if (isCustom) {
        customGroupMessages += 1;
        spokenCustomGroupIds.add(msg.groupId);
      }
    }
  }

  let customGroupsCreated = 0;
  let customGroupsJoined = 0;
  for (const g of customGroups) {
    if (g.createdById === pid || g.ownerId === pid) {
      customGroupsCreated += 1;
    }
    if ((g.memberIds ?? []).includes(pid)) {
      customGroupsJoined += 1;
    }
  }

  // 私信：包含 0 财富留言、实验室私信以及带留言的转账
  const transferNotesOut = transactions.filter(
    (t) => t.fromId === pid && t.amount > 0 && t.note.trim().length > 0
  ).length;
  const privateMessagesOut =
    dms.filter((m) => m.fromId === pid).length + transferNotesOut;

  // 跨人覆盖与双向互惠（只计非自己的在局玩家）
  const peerIds = new Set(
    game.players.map((p) => p.id).filter((id) => id !== pid)
  );
  const uniquePartnerSet = new Set<string>();
  const reciprocalPartnerSet = new Set<string>();

  // 1) 私信往来
  const dmSentTo = new Set<string>();
  const dmRecvFrom = new Set<string>();
  for (const m of dms) {
    if (m.fromId === pid && peerIds.has(m.toId)) {
      uniquePartnerSet.add(m.toId);
      dmSentTo.add(m.toId);
    } else if (m.toId === pid && peerIds.has(m.fromId)) {
      dmRecvFrom.add(m.fromId);
    }
  }
  for (const other of dmSentTo) {
    if (dmRecvFrom.has(other)) reciprocalPartnerSet.add(other);
  }

  // 2) 自建小群共处与双向发言
  const customGroupPartnerSet = new Set<string>();
  for (const g of customGroups) {
    const members = g.memberIds ?? [];
    if (!members.includes(pid)) continue;
    const speakers = speakersByGroupId.get(g.id) ?? new Set<string>();
    const iSpoke = spokenCustomGroupIds.has(g.id);
    for (const other of members) {
      if (!peerIds.has(other)) continue;
      if (iSpoke || g.createdById === pid || g.ownerId === pid) {
        uniquePartnerSet.add(other);
        customGroupPartnerSet.add(other);
      }
      if (iSpoke && speakers.has(other)) {
        reciprocalPartnerSet.add(other);
      }
    }
  }

  // 3) 真实已接受转账与互惠
  const acceptedOut = transactions.filter(
    (t) => t.fromId === pid && t.amount > 0 && t.status === "accepted" && peerIds.has(t.toId)
  );
  const acceptedIn = transactions.filter(
    (t) => t.toId === pid && t.amount > 0 && t.status === "accepted" && peerIds.has(t.fromId)
  );
  const transferOutTo = new Set(acceptedOut.map((t) => t.toId));
  const transferInFrom = new Set(acceptedIn.map((t) => t.fromId));
  let mutualTransferPartners = 0;
  for (const other of transferOutTo) {
    uniquePartnerSet.add(other);
    if (transferInFrom.has(other)) {
      mutualTransferPartners += 1;
      reciprocalPartnerSet.add(other);
    }
  }
  for (const other of transferInFrom) {
    uniquePartnerSet.add(other);
  }

  // 4) 对其他玩家使用「劳逸结合」挡摸鱼
  let supportBuffsToOthers = 0;
  const buffEvents = (game.sessionTelemetry?.events ?? []).filter(
    (e) => e.type === "buff_used" && e.playerId === pid
  );
  for (const ev of buffEvents) {
    const cardId = String(ev.payload?.cardId ?? "");
    const targetId =
      typeof ev.payload?.targetPlayerId === "string"
        ? ev.payload.targetPlayerId
        : "";
    if (cardId === "buff_work_rest" && targetId && peerIds.has(targetId)) {
      supportBuffsToOthers += 1;
      uniquePartnerSet.add(targetId);
    }
  }
  if (supportBuffsToOthers === 0) {
    for (const b of player.activeBuffs ?? []) {
      if (b.cardId === "buff_work_rest" && b.targetPlayerId && peerIds.has(b.targetPlayerId)) {
        supportBuffsToOthers += 1;
        uniquePartnerSet.add(b.targetPlayerId);
      }
    }
  }

  // 5) 私聊/小群搭档在同轮合投同一项目
  const collabPartners = new Set<string>([
    ...dmSentTo,
    ...dmRecvFrom,
    ...customGroupPartnerSet,
    ...transferOutTo,
    ...transferInFrom,
  ]);
  let coInvestmentSyncCount = 0;
  for (const roundEntry of game.sessionTelemetry?.settlementHistory ?? []) {
    const hitThisRound = new Set<string>();
    for (const r of roundEntry.results ?? []) {
      if ((r.playerInvestments?.[pid] ?? 0) <= 0) continue;
      for (const partnerId of collabPartners) {
        if ((r.playerInvestments?.[partnerId] ?? 0) > 0) {
          hitThisRound.add(partnerId);
          uniquePartnerSet.add(partnerId);
          reciprocalPartnerSet.add(partnerId);
        }
      }
    }
    coInvestmentSyncCount += hitThisRound.size;
  }

  const acceptedTransfers = acceptedOut.length + acceptedIn.length;
  const uniquePartners = uniquePartnerSet.size;
  const reciprocalPartners = reciprocalPartnerSet.size;

  const hasAnyActivity =
    publicMessages > 0 ||
    customGroupMessages > 0 ||
    privateMessagesOut > 0 ||
    customGroupsCreated > 0 ||
    acceptedTransfers > 0 ||
    supportBuffsToOthers > 0;

  if (!hasAnyActivity) {
    return {
      objectiveScore: 0,
      publicMessages: 0,
      customGroupMessages: 0,
      privateMessages: 0,
      customGroupsCreated,
      customGroupsJoined,
      uniquePartners: 0,
      reciprocalPartners: 0,
      acceptedTransfers: 0,
      mutualTransferPartners: 0,
      supportBuffsToOthers: 0,
      coInvestmentSyncCount: 0,
    };
  }

  // A. 多频道触达（上限 32）
  const pubScore = Math.min(10, Math.round(Math.log2(1 + publicMessages) * 3.2));
  const customScore = Math.min(
    12,
    customGroupsCreated * 5 +
      Math.min(4, customGroupsJoined * 2) +
      Math.min(6, Math.round(Math.log2(1 + customGroupMessages) * 2.5))
  );
  const dmScore = Math.min(10, Math.round(Math.log2(1 + privateMessagesOut) * 3.5));
  const channelScore = Math.min(32, pubScore + customScore + dmScore);

  // B. 跨人覆盖与双向互惠（上限 34）
  const maxPeers = Math.max(1, peerIds.size);
  const breadthScore = Math.min(16, (uniquePartners / Math.min(4, maxPeers)) * 16);
  const recipScore = Math.min(18, (reciprocalPartners / Math.min(3, maxPeers)) * 18);
  const networkScore = Math.min(34, breadthScore + recipScore);

  // C. 资金协作、互助挡刀与同轮共投（上限 34）
  const transferScore = Math.min(
    18,
    Math.min(10, acceptedTransfers * 3.5) + Math.min(8, mutualTransferPartners * 5)
  );
  const coInvestScore = Math.min(12, coInvestmentSyncCount * 3);
  const supportScore = Math.min(4, supportBuffsToOthers * 4);
  const coopScore = Math.min(34, transferScore + coInvestScore + supportScore);

  const objectiveScore = Math.min(
    100,
    Math.round(channelScore + networkScore + coopScore)
  );

  return {
    objectiveScore,
    publicMessages,
    customGroupMessages,
    privateMessages: privateMessagesOut,
    customGroupsCreated,
    customGroupsJoined,
    uniquePartners,
    reciprocalPartners,
    acceptedTransfers,
    mutualTransferPartners,
    supportBuffsToOthers,
    coInvestmentSyncCount,
  };
}

function rankToLegacyScore(rank: SocialRank | null | undefined): number {
  switch (rank) {
    case "A":
      return 100;
    case "B":
      return 80;
    case "C":
      return 60;
    case "D":
      return 40;
    case "E":
      return 20;
    default:
      return 0;
  }
}

export function computeChatManipulationBonus(
  player: Player,
  chatEval: SocialChatEvaluation | undefined
): number {
  if (!chatEval || chatEval.source !== "llm") return 0;
  const schemingVal = chatEval.scheming ?? chatEval.manipulation;
  const manipPart = Math.max(0, (schemingVal - 30) / 70) * 10;
  const inconsistencyPart = Math.min(
    5,
    Math.max(0, player.speechInconsistencyCount ?? 0) * 1.8
  );
  return Math.min(
    AnalysisWeights.w_chat_manipulation_max,
    Math.round((manipPart + inconsistencyPart) * 10) / 10
  );
}

/**
 * 计算融合社交结果：
 * 1. 管理员手动覆盖（socialRankSource === "admin"）永远最高优先级生效；
 * 2. 否则融合客观互动图谱（55%）+ AI 聊天质量提取（45%）；
 * 3. 零发言且零互动玩家得 0 分，不送虚假 60 分。
 */
export function computeFusedSocialEvaluation(
  player: Player,
  game: GameState
): SocialBreakdown {
  const obj = computeObjectiveSocialMetrics(player, game);
  const chatEval = player.socialChatEval;
  const chatManipulationBonus = computeChatManipulationBonus(player, chatEval);

  // 管理员手动评定具有最高覆盖权
  if (player.socialRankSource === "admin" && player.socialRank) {
    const adminScore = rankToLegacyScore(player.socialRank);
    return {
      totalScore: adminScore,
      objectiveScore: obj.objectiveScore,
      chatScore: chatEval ? chatEval.chatQualityScore : null,
      socialPresenceScore: adminScore,
      goodwillScore: chatEval ? (chatEval.goodwill ?? chatEval.coordination) : null,
      schemingScore: chatEval ? (chatEval.scheming ?? chatEval.manipulation) : null,
      socialStyleAxis: null,
      isDualSocialStyle: false,
      publicMessages: obj.publicMessages,
      customGroupMessages: obj.customGroupMessages,
      privateMessages: obj.privateMessages,
      customGroupsCreated: obj.customGroupsCreated,
      customGroupsJoined: obj.customGroupsJoined,
      uniquePartners: obj.uniquePartners,
      reciprocalPartners: obj.reciprocalPartners,
      acceptedTransfers: obj.acceptedTransfers,
      mutualTransferPartners: obj.mutualTransferPartners,
      supportBuffsToOthers: obj.supportBuffsToOthers,
      coInvestmentSyncCount: obj.coInvestmentSyncCount,
      chatManipulationBonus,
      bridgeEligible: player.socialRank === "A",
    };
  }

  // 兼容未设 socialRankSource 的旧归档或单人合成测试
  if (
    !chatEval &&
    obj.objectiveScore === 0 &&
    player.socialRank &&
    player.socialRankSource !== "auto" &&
    game.players.length <= 1
  ) {
    const legacyScore = rankToLegacyScore(player.socialRank);
    return {
      totalScore: legacyScore,
      objectiveScore: 0,
      chatScore: null,
      socialPresenceScore: legacyScore,
      goodwillScore: null,
      schemingScore: null,
      socialStyleAxis: null,
      isDualSocialStyle: false,
      publicMessages: 0,
      customGroupMessages: 0,
      privateMessages: 0,
      customGroupsCreated: obj.customGroupsCreated,
      customGroupsJoined: obj.customGroupsJoined,
      uniquePartners: 0,
      reciprocalPartners: 0,
      acceptedTransfers: 0,
      mutualTransferPartners: 0,
      supportBuffsToOthers: 0,
      coInvestmentSyncCount: 0,
      chatManipulationBonus: 0,
      bridgeEligible: player.socialRank === "A",
    };
  }

  const hasChatScore =
    chatEval != null && (chatEval.source === "llm" || chatEval.source === "mock");
  const hasAnyInteraction =
    obj.objectiveScore > 0 || (hasChatScore && chatEval!.sampleCount > 0);

  let totalScore = 0;
  let socialPresenceScore = 0;
  if (hasAnyInteraction) {
    if (hasChatScore) {
      totalScore = Math.min(
        100,
        Math.max(
          0,
          Math.round(
            obj.objectiveScore * AnalysisWeights.w_social_objective +
              chatEval!.chatQualityScore * AnalysisWeights.w_social_chat
          )
        )
      );
      const influenceVal = chatEval!.influence ?? chatEval!.chatQualityScore;
      socialPresenceScore = Math.min(
        100,
        Math.max(
          0,
          Math.round(
            obj.objectiveScore * AnalysisWeights.w_social_objective +
              influenceVal * AnalysisWeights.w_social_chat
          )
        )
      );
    } else if (obj.objectiveScore > 0) {
      totalScore = obj.objectiveScore;
      socialPresenceScore = obj.objectiveScore;
    }
  }

  const hasSpeechForStyle = hasChatScore && chatEval!.sampleCount > 0;
  const goodwillScore = hasSpeechForStyle
    ? Math.max(0, Math.min(100, Math.round(chatEval!.goodwill ?? chatEval!.coordination)))
    : null;
  const schemingScore = hasSpeechForStyle
    ? Math.max(0, Math.min(100, Math.round(chatEval!.scheming ?? chatEval!.manipulation)))
    : null;
  const socialStyleAxis =
    goodwillScore != null && schemingScore != null
      ? Math.max(0, Math.min(100, Math.round(50 + (schemingScore - goodwillScore) * 0.5)))
      : null;
  const isDualSocialStyle =
    goodwillScore != null && schemingScore != null && goodwillScore >= 60 && schemingScore >= 60;

  // 跨人联结与善良可信硬门槛（桥梁架构师保持偏善良底色；攻心设局高手拥有高社交存在感但不拿桥梁）
  const maxPeers = Math.max(0, game.players.length - 1);
  const minPartnersRequired = Math.min(2, maxPeers);
  const hasRealNetwork =
    maxPeers === 0 ||
    (obj.uniquePartners >= minPartnersRequired &&
      (obj.reciprocalPartners >= 1 ||
        obj.acceptedTransfers >= 1 ||
        obj.customGroupsCreated >= 1));

  const llmCredible =
    chatEval?.source !== "llm" ||
    (() => {
      const g = chatEval.goodwill ?? chatEval.coordination;
      const s = chatEval.scheming ?? chatEval.manipulation;
      return (
        g >= 60 &&
        g >= s + 15 &&
        s < 55 &&
        chatEval.trustworthiness >= 50 &&
        (player.speechInconsistencyCount ?? 0) <= 2
      );
    })();

  const bridgeEligible =
    totalScore >= FateSketchThresholds.bridgeSocialMin &&
    hasRealNetwork &&
    llmCredible;

  return {
    totalScore,
    objectiveScore: obj.objectiveScore,
    chatScore: hasChatScore ? chatEval!.chatQualityScore : null,
    socialPresenceScore,
    goodwillScore,
    schemingScore,
    socialStyleAxis,
    isDualSocialStyle,
    publicMessages: obj.publicMessages,
    customGroupMessages: obj.customGroupMessages,
    privateMessages: obj.privateMessages,
    customGroupsCreated: obj.customGroupsCreated,
    customGroupsJoined: obj.customGroupsJoined,
    uniquePartners: obj.uniquePartners,
    reciprocalPartners: obj.reciprocalPartners,
    acceptedTransfers: obj.acceptedTransfers,
    mutualTransferPartners: obj.mutualTransferPartners,
    supportBuffsToOthers: obj.supportBuffsToOthers,
    coInvestmentSyncCount: obj.coInvestmentSyncCount,
    chatManipulationBonus,
    bridgeEligible,
  };
}

/** 按融合得分与聊天质量反推展示用的社交评级 A–E */
export function deriveAutoSocialRank(
  breakdown: SocialBreakdown,
  chatEval?: SocialChatEvaluation
): SocialRank {
  const schemingVal = chatEval?.scheming ?? chatEval?.manipulation ?? 0;
  if (
    chatEval?.source === "llm" &&
    (schemingVal >= 75 || chatEval.chatQualityScore <= 22)
  ) {
    return "E";
  }
  if (
    chatEval?.source === "llm" &&
    (schemingVal >= 55 || chatEval.chatQualityScore <= 38)
  ) {
    return "D";
  }
  if (
    breakdown.totalScore >= FateSketchThresholds.bridgeSocialMin &&
    breakdown.bridgeEligible
  ) {
    return "A";
  }
  if (breakdown.totalScore >= 52) {
    return "B";
  }
  return "C";
}
