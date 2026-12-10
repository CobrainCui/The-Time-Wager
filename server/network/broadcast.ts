import { Server } from "socket.io";

import { GameState, SettlementProjectResult, Transaction } from "../state/gameState.js";
import { getPublicCommunityLeaderboard } from "../state/communityLeaderboard.js";
import { peekNextRoundEnergy } from "../logic/energySchedule.js";
import { buildAuctionLotPublicView, publicSessionAuctionWins } from "../logic/auctionCards.js";
import { pendingDeviceClaimsForGodView } from "../logic/deviceClaim.js";
import { transactionsForViewerPayload, visibleTransactionsForViewer } from "../util/transactionHistory.js";
import { chatGroupsForViewer, groupMessagesForViewer } from "../logic/chatGroups.js";
import { GROUP_CHAT_ENABLED } from "../config/playerChatFeatures.js";
import { serializationForMemberSocket } from "./adminPerspective.js";
import type { SettlementBaseline } from "../logic/settlementBaseline.js";
import { computeWealthRanks } from "../util/playerRank.js";
import { AI_CONFIG } from "../ai/aiConfig.js";
import { guideOfSocket } from "../state/guideSeat.js";
import type { Socket } from "socket.io";

/**
 * 他人逐项目投入（investment / longTerm / 精力去向 / 结算明细）对玩家一直隐藏，
 * 只有终局才放开。玩家界面本来就只展示自己的结算单，全场明细只在主持/讲解员大屏。
 */
const REVEAL_INVESTMENT_PHASES = new Set<GameState["phase"]>(["GAME_OVER"]);

type SettlementResultsHolder = { results: SettlementProjectResult[] };

/** 结算明细只保留查看者自己的投入与收益；全场累计 totalInvested 等公开字段不动 */
function settlementResultsForViewer<T extends SettlementResultsHolder>(
  entry: T,
  viewerPlayerId: string | null
): T {
  return {
    ...entry,
    results: entry.results.map((r) => {
      const ownInvest = viewerPlayerId ? r.playerInvestments?.[viewerPlayerId] : undefined;
      const ownGain = viewerPlayerId ? r.playerGains?.[viewerPlayerId] : undefined;
      return {
        ...r,
        playerInvestments:
          viewerPlayerId && ownInvest != null ? { [viewerPlayerId]: ownInvest } : {},
        playerGains: viewerPlayerId && ownGain != null ? { [viewerPlayerId]: ownGain } : {},
      };
    }),
  };
}

/** 他人精力不对玩家 payload 暴露（仅本人或上帝可见） */
function energyVisibleToViewer(
  isGodView: boolean,
  visibleToViewer: boolean
): boolean {
  return isGodView || visibleToViewer;
}

/**
 * 项目牌面只保留查看者自己的投入记录；他人的逐人投入、逐轮切片、
 * 历史收益都不下发，避免从 payload 反推对手投资。
 * 全场累计（accumulatedInvested）与总派彩（totalPayout）仍公开。
 */
function projectsForViewer(
  projects: GameState["activeProjects"],
  viewerPlayerId: string | null,
  isGodView: boolean
): GameState["activeProjects"] {
  if (isGodView) return projects;
  return projects.map((project) => {
    const ownRecord = viewerPlayerId
      ? project.investorRecords?.[viewerPlayerId]
      : undefined;
    const ownSlices = viewerPlayerId
      ? project.investorRoundSlices?.[viewerPlayerId]
      : undefined;
    return {
      ...project,
      investorRecords:
        viewerPlayerId && ownRecord != null
          ? { [viewerPlayerId]: ownRecord }
          : {},
      investorRoundSlices:
        viewerPlayerId && ownSlices
          ? { [viewerPlayerId]: ownSlices }
          : {},
      earningRecords: {},
    };
  });
}

/** 掉线处理卡片：只下发票数与选项，谁投了什么不下发 */
export function dropoutVoteForViewer(game: GameState) {
  const vote = (game.dropoutVotes ?? []).find((v) => !v.resolvedAt);
  if (!vote) return null;
  const counts: Record<string, number> = {};
  for (const choice of vote.options) counts[choice] = 0;
  for (const choice of Object.values(vote.ballots)) {
    counts[choice] = (counts[choice] ?? 0) + 1;
  }
  return {
    id: vote.id,
    targetPlayerId: vote.targetPlayerId,
    targetName: vote.targetName,
    reason: vote.reason,
    startedAt: vote.startedAt,
    endsAt: vote.endsAt,
    mode: vote.mode,
    options: vote.options,
    eligibleCount: vote.eligibleVoterIds.length,
    castCount: Object.keys(vote.ballots).length,
    counts,
  };
}

export function transactionsForViewer(
  transactions: Transaction[],
  viewerPlayerId: string | null | undefined,
  isGodView: boolean
): Transaction[] {
  return visibleTransactionsForViewer(transactions, viewerPlayerId, isGodView);
}

/** 与 broadcastUpdate 一致，供观战首包等单独 emit 使用 */
export function serializeGameForClient(
  game: GameState,
  extra: Record<string, unknown> = {},
  viewerPlayerId?: string | null
) {
  const isGodView = extra.isGodView === true;
  const isGuideView = extra.isGuideView === true;
  const revealAll = isGodView || isGuideView;
  const { transactions, transactionLog } = transactionsForViewerPayload(
    game.transactions,
    viewerPlayerId ?? null,
    isGodView
  );
  const {
    sessionTelemetry,
    sessionStartedAt,
    pendingAuctionOffers,
    pendingLotteryOffers,
    lotteryCompletedDeals,
    pendingWealthAdjustments,
    auctionBids,
    auctionCompletedDeals: _auctionCompletedDeals,
    createdByIp: _createdByIp,
    settlementBaseline: _settlementBaseline,
    adminProjectAdjustments: _adminProjectAdjustments,
    hostRevision: _hostRevision,
    aiFailures: _aiFailures,
    aiDecisions: rawAiDecisions,
    aiTokenUsage: rawAiTokenUsage,
    aiTokenBudgetPerGame: rawAiTokenBudgetPerGame,
    aiOpeningUntil: rawAiOpeningUntil,
    logs: _logs,
    // 道具/打火机内部流水只供服务端结算，不下发玩家
    lighterBurnDeclarations: _lighterBurnDeclarations,
    roundBuffPlays: _roundBuffPlays,
    playerLogs: _playerLogs,
    publicFeed: rawPublicFeed,
    aiTurnStatuses: rawAiTurnStatuses,
    aiChatStatuses: rawAiChatStatuses,
    labRngState: _labRngState,
    labPredictions: rawLabPredictions,
    labDirectMessages: rawLabDirectMessages,
    labAgentDecisions: rawLabAgentDecisions,
    labTokenUsage: rawLabTokenUsage,
    labMeta: rawLabMeta,
    isLabExperiment: rawIsLabExperiment,
    gamePausedFrozeInvestmentTimer: _gamePausedFrozeInvestmentTimer,
    lastActivityAt: _lastActivityAt,
    recruitment: rawRecruitment,
    // 讲解席 / 掉线投票 / AI 编辑锁内部字段（含 socketId、票据、逐票），下方按视角重新下发
    guide: _guideRaw,
    dropoutVotes: _dropoutVotesRaw,
    aiEditLocks: rawAiEditLocks,
    ...gamePublic
  } = game;
  const hideInvestments = !REVEAL_INVESTMENT_PHASES.has(game.phase);
  const trimSettlementDetail = !revealAll && hideInvestments;
  const wealthRanks = computeWealthRanks(game.players);
  const ownLotteryOffer =
    !isGodView && viewerPlayerId
      ? (pendingLotteryOffers ?? []).find((o) => o.playerId === viewerPlayerId)
      : undefined;
  const ownWealthAdjust =
    !isGodView && viewerPlayerId
      ? (pendingWealthAdjustments ?? []).find((o) => o.playerId === viewerPlayerId)
      : undefined;
  const lotView = buildAuctionLotPublicView(game);
  // 打火机命中/未命中摘要只给上帝视图；玩家不能据此判断自己的打火机是否成功
  const lastSettlementForViewer = game.lastSettlement
    ? isGodView
      ? game.lastSettlement
      : (() => {
          const { lighterResolve: _lighterResolve, ...rest } = game.lastSettlement;
          return trimSettlementDetail
            ? settlementResultsForViewer(rest, viewerPlayerId ?? null)
            : rest;
        })()
    : undefined;

  const chatGroups = GROUP_CHAT_ENABLED
    ? chatGroupsForViewer(game, viewerPlayerId ?? null, isGodView)
    : [];
  const groupMessages = GROUP_CHAT_ENABLED
    ? groupMessagesForViewer(game, viewerPlayerId ?? null, isGodView)
    : [];

  const visibleGroupIds = new Set(chatGroups.map((g) => g.id));
  const aiChatStatusesForViewer: NonNullable<GameState["aiChatStatuses"]> = {};
  for (const [channelKey, entries] of Object.entries(rawAiChatStatuses ?? {})) {
    if (!entries || Object.keys(entries).length === 0) continue;
    if (channelKey.startsWith("group:")) {
      const gid = channelKey.slice("group:".length);
      if (isGodView || visibleGroupIds.has(gid)) {
        aiChatStatusesForViewer[channelKey] = { ...entries };
      }
      continue;
    }
    if (!isGodView && viewerPlayerId && channelKey.startsWith(`dm:${viewerPlayerId}:`)) {
      const peerAiId = channelKey.slice(`dm:${viewerPlayerId}:`.length);
      aiChatStatusesForViewer[`peer:${peerAiId}`] = { ...entries };
    }
  }

  return {
    ...gamePublic,
    publicFeed: (rawPublicFeed ?? []).slice(-80),
    aiTurnStatuses: rawAiTurnStatuses ?? {},
    aiChatStatuses: aiChatStatusesForViewer,
    ...(game.lastSettlement ? { lastSettlement: lastSettlementForViewer } : {}),
    activeProjects: projectsForViewer(game.activeProjects, viewerPlayerId ?? null, revealAll),
    uncompletedProjects: projectsForViewer(
      game.uncompletedProjects,
      viewerPlayerId ?? null,
      revealAll
    ),
    completedProjects: projectsForViewer(
      game.completedProjects,
      viewerPlayerId ?? null,
      revealAll
    ),
    chatGroups,
    groupMessages,
    ...lotView,
    auctionSessionWins: publicSessionAuctionWins(game),
    ...(isGodView
      ? {
          hostRevision: game.hostRevision ?? 0,
          ...(game.settlementBaseline
            ? {
                settlementBaselineActiveProjects: (
                  game.settlementBaseline as SettlementBaseline
                ).activeProjects,
              }
            : {}),
          pendingAuctionOffers: pendingAuctionOffers ?? [],
          pendingLotteryOffers: pendingLotteryOffers ?? [],
          lotteryCompletedDeals: lotteryCompletedDeals ?? [],
          pendingWealthAdjustments: pendingWealthAdjustments ?? [],
          pendingDeviceClaims: pendingDeviceClaimsForGodView(game),
          auctionCompletedDeals: game.auctionCompletedDeals ?? [],
          auctionBids: auctionBids ?? [],
          aiFailures: game.aiFailures ?? {},
          aiDeadlinePaused: game.aiDeadlinePaused ?? false,
          aiDecisions: (rawAiDecisions ?? []).slice(-120),
          aiTokenUsage: rawAiTokenUsage ?? {},
          aiTokenBudgetPerGame:
            typeof rawAiTokenBudgetPerGame === "number"
              ? rawAiTokenBudgetPerGame
              : AI_CONFIG.tokenBudgetPerGame,
          ...(typeof rawAiOpeningUntil === "number" ? { aiOpeningUntil: rawAiOpeningUntil } : {}),
          logs: game.logs,
          roundBuffPlays: game.roundBuffPlays ?? [],
          lighterBurnDeclarations: game.lighterBurnDeclarations ?? [],
          playerLogs: game.playerLogs,
          ...(rawIsLabExperiment
            ? {
                isLabExperiment: true,
                labMeta: rawLabMeta ?? null,
                labTokenUsage: rawLabTokenUsage ?? {},
                labPredictions: rawLabPredictions ?? [],
                labDirectMessages: (rawLabDirectMessages ?? []).slice(-120),
                labAgentDecisions: (rawLabAgentDecisions ?? []).slice(-120),
              }
            : {}),
        }
      : {
          ...(ownLotteryOffer ? { pendingLotteryOffer: ownLotteryOffer } : {}),
          ...(ownWealthAdjust ? { pendingWealthAdjustment: ownWealthAdjust } : {}),
        }),
    // 讲解员视角：看全部投资/出价明细与 AI 推理，但私聊仍不下发（下方 transactions 过滤）
    ...(isGuideView
      ? {
          isGuideView: true,
          ...(typeof extra.guideId === "string" ? { guideId: extra.guideId } : {}),
          auctionBids: game.auctionBids ?? [],
          aiDecisions: (game.aiDecisions ?? []).slice(-120),
        }
      : {}),
    dropoutPolicy: game.dropoutPolicy ?? "vote",
    dropoutVote: isGodView ? null : dropoutVoteForViewer(game),
    guide: game.guide
      ? {
          id: game.guide.id,
          name: game.guide.name,
          connected: game.guide.connected,
        }
      : null,
    aiRosterRevision: game.aiRosterRevision ?? 0,
    ...(!isGodView && rawAiEditLocks
      ? {
          aiEditLocks: Object.fromEntries(
            Object.entries(rawAiEditLocks).map(([playerId, lock]) => [
              playerId,
              { holderId: lock.holderId, holderName: lock.holderName, until: lock.until },
            ])
          ),
        }
      : {}),
    readyPlayers: Array.from(game.readyPlayers),
    phaseFinished: Array.from(game.phaseFinished),
    drawnProjects: Array.from(game.drawnProjects),
    players: game.players.map((p) => {
      const {
        socketId: _socketId,
        reconnectToken: _reconnectToken,
        accountId: _accountId,
        accountUsername: _accountUsername,
        preSubmitInvestmentDraft: _preSubmit,
        receivedRoundEnergy: _receivedRoundEnergy,
        buffRoundNotes,
        pendingSlackHits,
        pendingLighterBurnNotices,
        slackedBy: _slackedBy,
        slackEnergyLost: _slackEnergyLost,
        speechInconsistencyCount: _speechInconsistencyCount,
        socialChatEval: _socialChatEval,
        inventory,
        activeBuffs,
        usedCards,
        aiModelOverride,
        // 旧局内存可能仍带幽灵字段，避免漏进玩家 payload
        lighterBurnGhostIds: _lighterBurnGhostIds,
        ...rest
      } = p as typeof p & { lighterBurnGhostIds?: string[] };
      const godOnlyPlayerFields = isGodView && aiModelOverride ? { aiModelOverride } : {};
      const slackAttribution =
        isGodView
          ? { slackedBy: p.slackedBy ?? [], slackEnergyLost: p.slackEnergyLost ?? [] }
          : { slackedBy: [] as string[], slackEnergyLost: [] as number[] };
      const visibleToViewer = revealAll || p.id === viewerPlayerId;
      const { energy, ...restWithoutEnergy } = rest;
      const energyField = energyVisibleToViewer(revealAll, visibleToViewer)
        ? { energy }
        : {};
      if (visibleToViewer) {
        return {
          ...restWithoutEnergy,
          ...energyField,
          ...godOnlyPlayerFields,
          rank: wealthRanks.get(p.id) ?? p.rank,
          ...slackAttribution,
          inventory,
          activeBuffs,
          usedCards,
          // 本轮道具短记录仅本人（或上帝）可见
          buffRoundNotes: buffRoundNotes ?? [],
          pendingSlackHits: pendingSlackHits ?? [],
          pendingLighterBurnNotices: pendingLighterBurnNotices ?? [],
          investmentDraft: p.investmentDraft,
          investment: p.investment,
          coffeePurchasesThisRound: p.coffeePurchasesThisRound ?? 0,
        };
      }
      return {
        ...restWithoutEnergy,
        ...energyField,
        ...godOnlyPlayerFields,
        rank: wealthRanks.get(p.id) ?? p.rank,
        ...slackAttribution,
        // 他人手牌 / 已发动 / 已用对玩家隐藏
        buffRoundNotes: undefined,
        pendingSlackHits: undefined,
        pendingLighterBurnNotices: undefined,
        investmentDraft: undefined,
        investment: hideInvestments ? {} : p.investment,
        // 咖啡杯数会间接暴露本轮精力操作，只给本人
        coffeePurchasesThisRound: undefined,
        // 终局前不暴露他人的长期投入、精力去向与风险收益
        ...(hideInvestments
          ? {
              longTerm: {},
              riskGains: {},
              totalEnergyConsumed: undefined,
              investedRiskEnergy: undefined,
              investedLongEnergy: undefined,
              investedShortEnergy: undefined,
            }
          : {}),
      };
    }),
    transactions,
    transactionLog,
    serverNow: Date.now(),
    nextRoundEnergy: peekNextRoundEnergy(game),
    // 倒计时控场：显式下发，避免后续序列化改动漏字段导致 Admin/玩家不同步
    investmentEndsAt: game.investmentEndsAt,
    investmentTimerPausedAt: game.investmentTimerPausedAt,
    ...(rawRecruitment
      ? {
          recruitment: isGodView
            ? rawRecruitment
            : {
                message: rawRecruitment.message,
                tags: rawRecruitment.tags,
                publisherPlayerId: rawRecruitment.publisherPlayerId,
                publisherName: rawRecruitment.publisherName,
                publisherEquippedTag: rawRecruitment.publisherEquippedTag,
                publishedAt: rawRecruitment.publishedAt,
                expiresAt: rawRecruitment.expiresAt,
                ...(rawRecruitment.lastSummonAt != null
                  ? { lastSummonAt: rawRecruitment.lastSummonAt }
                  : {}),
              },
        }
      : {}),
    settlementHistory: trimSettlementDetail
      ? (sessionTelemetry?.settlementHistory ?? []).map((h) =>
          settlementResultsForViewer(h, viewerPlayerId ?? null)
        )
      : sessionTelemetry?.settlementHistory ?? [],
    ...extra,
    globalLeaderboard: getPublicCommunityLeaderboard(),
  };
}

export function emitSerializedGameUpdate(
  socket: Socket,
  game: GameState
): void {
  const player = game.players.find((p) => p.socketId === socket.id);
  const isSuperAdmin = socket.data.isSuperAdmin === true;
  if (isSuperAdmin) {
    socket.emit("gameUpdate", serializeGameForClient(game, { isGodView: true }, null));
    return;
  }
  const guide = guideOfSocket(game, socket.id);
  if (guide) {
    socket.emit(
      "gameUpdate",
      serializeGameForClient(game, { isGuideView: true, guideId: guide.id }, null)
    );
    return;
  }
  const { extra, viewerPlayerId } = serializationForMemberSocket(
    game,
    false,
    undefined,
    player?.id ?? null
  );
  socket.emit("gameUpdate", serializeGameForClient(game, extra, viewerPlayerId));
}

export function broadcastUpdate(io: Server, game: GameState) {
  const memberIds = io.sockets.adapter.rooms.get(game.roomId);
  if (!memberIds) return;

  for (const socketId of memberIds) {
    const socket = io.sockets.sockets.get(socketId);
    if (!socket) continue;
    emitSerializedGameUpdate(socket, game);
  }
}
