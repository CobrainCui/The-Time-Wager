import type { Server } from "socket.io";
import type { GameState } from "../state/gameState.js";
import { getCommunityNamer } from "../state/gameState.js";
import { AI_BOT_ENABLED } from "../config/features.js";
import { AUTO_HOST_CONFIG } from "./autoHostConfig.js";
import { isInvestmentComplete, togglePlayerReady } from "../state/gameActions.js";
import { tryAdvancePhase } from "../state/phaseController.js";
import { recordPhaseChange, appendSessionEvent } from "../state/sessionTelemetry.js";
import {
  findNextAutoAuctionCard,
  formatAuctionSoldMessage,
  getAuctionRound,
  getLeadingBidOnFocus,
  hammerAuctionLot,
  isAuctionCardAvailable,
  markAuctionCardPassed,
  endAuctionSession,
  voidOpenBidsOnCard,
} from "../logic/auctionCards.js";
import {
  autoAcceptPendingLottery,
  createRandomLotteryOffer,
} from "../logic/lotteryDraw.js";
import {
  findPendingLotteryOffer,
  isCurrentLotteryAlreadySettled,
  playerHasLotteryBuff,
} from "../logic/lotterySettle.js";
import { finalizeCommunityName } from "../state/communityNaming.js";
import { sanitizeCommunityName } from "../state/communityLeaderboard.js";
import { ensureAiCommunityNaming, handleAIPhase, hasAiTurnInFlight, abortAuctionAiTurns, allAiRepliedOnAuctionFocus } from "../ai/aiOrchestrator.js";
import { clearActionDeadline } from "../state/actionDeadline.js";
import { AI_CONFIG } from "../ai/aiConfig.js";
import { broadcastUpdate } from "../network/broadcast.js";
import { isAiPlayer } from "../util/isAiPlayer.js";
import { hasConnectedHuman, hasHumanSeat } from "../util/roomHumans.js";
import { PAUSABLE_PHASES, pauseGameOnAllHumansOffline } from "../state/gamePause.js";

interface AutoRoomState {
  phaseKey: string;
  deadlineAt: number;
  /** 对局暂停时保存 autoHostNextActionAt 的剩余时间，恢复时回补 */
  pausedNextActionRemainingMs?: number;
  /** 命名阶段：AI 首富的模型调用是否已多等过一次 */
  aiNamingRetried?: boolean;
  /** 有真人时：下一次「停留过久」提醒的时间 */
  nextReminderAt?: number;
  /** 有真人时：本阶段已提醒次数（上限 3） */
  remindersSent?: number;
  /** 投资阶段全员锁定的起始时间（用于延迟提醒） */
  allLockedSince?: number;
  /** 投资阶段临近截止的一次性提醒是否已发 */
  deadlineReminderSent?: boolean;
}

const AUTO_ROOMS = new Map<string, AutoRoomState>();
const MAX_PHASE_REMINDERS = 3;

/**
 * 有真人时不自动推进阶段，只在停留过久时由系统主持人提醒。
 * 首次调用只排定提醒时间，之后每隔 phaseReminderMs 提醒一次，最多 3 次。
 */
function maybeRemindPhase(
  game: GameState,
  io: Server | null,
  state: AutoRoomState,
  now: number,
  message: string
): boolean {
  if ((state.remindersSent ?? 0) >= MAX_PHASE_REMINDERS) return false;
  if (state.nextReminderAt == null) {
    state.nextReminderAt = now + AUTO_HOST_CONFIG.phaseReminderMs;
    return false;
  }
  if (now < state.nextReminderAt) return false;
  state.remindersSent = (state.remindersSent ?? 0) + 1;
  state.nextReminderAt = now + AUTO_HOST_CONFIG.phaseReminderMs;
  game.logs.push(`⏰ 系统主持人提醒：${message}`);
  if (io) {
    io.to(game.roomId).emit("playerNotify", {
      type: "system_host",
      message,
    });
  }
  return true;
}

function phaseKey(game: GameState): string {
  return `${game.phase}:${game.globalRound}:${game.currentEra}:${game.roundInEra}`;
}

function autoState(game: GameState, now: number): AutoRoomState {
  const key = phaseKey(game);
  const prev = AUTO_ROOMS.get(game.roomId);
  if (!prev || prev.phaseKey !== key) {
    const next = { phaseKey: key, deadlineAt: 0 };
    AUTO_ROOMS.set(game.roomId, next);
    return next;
  }
  return prev;
}

/**
 * 等待房不再倒计时自动开局（由房主在准备界面手动确认开局）。
 * 保留函数签名以兼容调用方；若残留旧的 autoStartAt 则清掉。
 */
export function armAutoHostStart(game: GameState, _now = Date.now()): boolean {
  if (game.autoStartAt == null) return false;
  game.autoStartAt = undefined;
  return true;
}

/** 切换自动主持时清掉旧倒计时，让系统重新按当前阶段计算 */
export function resetAutoHostState(roomId: string): void {
  AUTO_ROOMS.delete(roomId);
}

/** 房间销毁时清理，避免状态泄漏 */
export function pruneAutoHostRooms(activeRoomIds: Set<string>): void {
  for (const roomId of AUTO_ROOMS.keys()) {
    if (!activeRoomIds.has(roomId)) AUTO_ROOMS.delete(roomId);
  }
}

/** 对局暂停时冻结自动主持的可见倒计时 */
export function pauseAutoHostRoom(game: GameState, now = Date.now()): void {
  const state = AUTO_ROOMS.get(game.roomId);
  if (state) {
    if (typeof game.autoHostNextActionAt === "number" && game.autoHostNextActionAt > now) {
      state.pausedNextActionRemainingMs = game.autoHostNextActionAt - now;
    } else {
      state.pausedNextActionRemainingMs = undefined;
    }
  }
  game.autoHostNextActionAt = undefined;
}

/** 对局恢复时把自动主持内部计时往后平移暂停时长 */
export function resumeAutoHostRoom(
  game: GameState,
  pausedDeltaMs: number,
  now = Date.now()
): void {
  const state = AUTO_ROOMS.get(game.roomId);
  if (!state) return;
  const delta = Math.max(0, pausedDeltaMs);
  if (delta > 0) {
    if (state.deadlineAt > 0) state.deadlineAt += delta;
    if (typeof state.nextReminderAt === "number") state.nextReminderAt += delta;
    if (typeof state.allLockedSince === "number") state.allLockedSince += delta;
  }
  if (typeof state.pausedNextActionRemainingMs === "number") {
    game.autoHostNextActionAt = now + Math.max(0, state.pausedNextActionRemainingMs);
    state.pausedNextActionRemainingMs = undefined;
  }
}

function logLotteryAccepted(game: GameState, result: {
  player: { id: string; name: string };
  creditedAmount: number;
  enteredAmount: number;
  roll?: number;
  source?: string;
}): void {
  game.logs.push(
    `🎲 彩票开奖！${result.player.name} 获得 ${result.creditedAmount} 财富${
      result.roll ? `（骰子 ${result.roll}）` : ""
    }`
  );
  appendSessionEvent(
    game,
    "lottery_settled",
    {
      targetPlayerId: result.player.id,
      enteredAmount: result.enteredAmount,
      creditedAmount: result.creditedAmount,
      roll: result.roll ?? null,
      source: result.source ?? "server",
      accepted: true,
      actor: "auto_host",
    },
    result.player.id
  );
}

/** 自动主持：处理彩票抽奖与超时领取 */
function autoLottery(game: GameState, io: Server | null, now: number): boolean {
  let changed = false;
  for (const player of game.players) {
    if (!playerHasLotteryBuff(player)) continue;
    if (isCurrentLotteryAlreadySettled(game, player)) continue;

    const pending = findPendingLotteryOffer(game, player.id);
    if (pending) {
      const accepted = autoAcceptPendingLottery(
        game,
        player.id,
        now,
        AUTO_HOST_CONFIG.lotteryConfirmMs
      );
      if (accepted?.ok) {
        logLotteryAccepted(game, accepted);
        if (accepted.visibility === "public" && io) {
          const rollText = typeof accepted.roll === "number" ? `掷出 ${accepted.roll} 点` : "已开奖";
          io.to(game.roomId).emit("playerNotify", {
            type: "lottery",
            message: `🎲 ${accepted.player.name} 公开开奖【彩票】：${rollText}`,
          });
        }
        changed = true;
      }
      continue;
    }

    // 玩家打出彩票后通常已由 socket/AI 触发；这里是断线、旧局或并发失败时的兜底
    void createRandomLotteryOffer(game, player.id)
      .then((result) => {
        if (!result.ok) return;
        appendSessionEvent(
          game,
          "lottery_drawn",
          {
            targetPlayerId: player.id,
            amount: result.offer.amount,
            roll: result.offer.roll ?? null,
            source: result.offer.source ?? "server",
            actor: "auto_host",
          },
          player.id
        );
        if (io) broadcastUpdate(io, game);
        tryAdvancePhase(game);
      })
      .catch((error) => {
        console.error("[autoHost] lottery draw failed:", error);
        tryAdvancePhase(game);
      });
  }
  return changed;
}

/**
 * 同步更新拍卖焦点拍品的自动落槌时间戳。
 * - 在出价发生或定时检查时调用；若 autoHostNextActionAt 发生变化则返回 true，便于立即广播同步前后端倒计时。
 */
/**
 * 全员锁定后的等待期：仅当房间里只有一个在线真人时，允许该真人立即跳过等待进入结算。
 * 多个真人在线时返回 false（不允许跳过）。
 */
export function skipAllLockedGrace(
  game: GameState,
  requesterId: string,
  io?: Server,
  now = Date.now()
): { ok: true } | { ok: false; reason: string } {
  if (game.phase !== "INVESTMENT") return { ok: false, reason: "当前阶段无法跳过等待" };
  if (!game.autoHostEnabled) return { ok: false, reason: "自动主持未开启，无法跳过等待" };
  const connectedHumans = game.players.filter((p) => p.connected && !isAiPlayer(p));
  if (connectedHumans.length !== 1 || connectedHumans[0].id !== requesterId) {
    return { ok: false, reason: "只有一个真人在线时才能跳过等待" };
  }
  if (!isInvestmentComplete(game) || hasAiTurnInFlight(game.roomId)) {
    return { ok: false, reason: "当前还不能跳过（尚未全员锁定或 AI 仍在决策）" };
  }
  const state = autoState(game, now);
  if (state.allLockedSince == null) {
    return { ok: false, reason: "当前没有等待中的结算倒计时" };
  }
  state.allLockedSince = undefined;
  game.autoHostNextActionAt = undefined;
  clearActionDeadline(game);
  game.logs.push("⏭️ 唯一在线真人跳过了全员锁定后的等待，直接进入结算");
  tryAdvancePhase(game);
  if (io) broadcastUpdate(io, game);
  return { ok: true };
}

export function syncAutoAuctionDeadline(game: GameState, now = Date.now()): boolean {
  if (typeof game.gamePausedAt === "number") return false;
  if (!game.autoHostEnabled || game.phase !== "AUCTION") return false;
  const focus = game.auctionFocusCardId;
  if (!focus) {
    if (game.autoHostNextActionAt == null) return false;
    game.autoHostNextActionAt = undefined;
    return true;
  }
  const focusAt = game.auctionFocusSetAt ?? now;
  const round = getAuctionRound(game);
  const lastBidAt = (game.auctionBids ?? [])
    .filter(
      (b) =>
        b.cardId === focus &&
        (b.auctionRound ?? round) === round &&
        (b.status === "leading" || b.status === "outbid")
    )
    .reduce((max, b) => Math.max(max, b.timestamp), 0);
  let deadline: number;
  if (lastBidAt > 0) {
    // 任何一口出价之后，统一 auctionMinReactionMs（默认 3 秒）后落槌；不再和无人出价的 auctionIdleMs 取大值。
    const afterBid = lastBidAt + AUTO_HOST_CONFIG.auctionMinReactionMs;
    const absoluteCap = focusAt + AUTO_HOST_CONFIG.auctionLotAbsoluteMaxMs;
    deadline = Math.min(afterBid, absoluteCap);
    if (game.autoHostNextActionAt === deadline) return false;
    game.autoHostNextActionAt = deadline;
    return true;
  }
  const idleDeadline = focusAt + AUTO_HOST_CONFIG.auctionIdleMs;
  const hardDeadline = focusAt + AUTO_HOST_CONFIG.auctionLotMaxMs;
  const baseDeadline = Math.min(idleDeadline, hardDeadline);
  // 还没人出价：允许因 AI 正在思考而延期（最长到单张上限），此时没有人会被抢拍
  deadline =
    typeof game.autoHostNextActionAt === "number" &&
    game.autoHostNextActionAt > baseDeadline &&
    game.autoHostNextActionAt <= hardDeadline &&
    hasAiTurnInFlight(game.roomId)
      ? game.autoHostNextActionAt
      : baseDeadline;
  // 全员回复即结：无人出价且所有 AI 都已表态，不再等满空拍时间，最多再等 auctionAllRepliedMs 让真人看见。
  // 已设定的近期截止保持不变，避免每个 tick 改写倒计时；原截止若已过，也按缓冲时间重新计时。
  if (allAiRepliedOnAuctionFocus(game)) {
    const graceMs = AUTO_HOST_CONFIG.auctionAllRepliedMs;
    const prior = game.autoHostNextActionAt;
    if (typeof prior === "number" && prior >= now && prior - now <= graceMs) {
      deadline = prior;
    } else {
      const early = now + graceMs;
      deadline = baseDeadline > now ? Math.min(baseDeadline, early) : early;
    }
  }
  if (game.autoHostNextActionAt === deadline) return false;
  game.autoHostNextActionAt = deadline;
  return true;
}

function autoAuction(game: GameState, io: Server | null, now: number): boolean {
  let focus = game.auctionFocusCardId;
  if (focus && !isAuctionCardAvailable(game, focus)) {
    focus = undefined;
    game.auctionFocusCardId = undefined;
    game.auctionFocusSetAt = undefined;
  }

  if (!focus) {
    const next = findNextAutoAuctionCard(game);
    if (!next) {
      const prev = game.phase;
      if (!endAuctionSession(game)) return false;
      game.autoHostNextActionAt = undefined;
      game.logs.push("🔨 系统自动主持：本场拍卖结束");
      recordPhaseChange(game, prev, game.phase, "auto_host_end_auction");
      if (io) broadcastUpdate(io, game);
      if (AI_BOT_ENABLED) void handleAIPhase(game, io);
      return true;
    }
    game.auctionFocusCardId = next;
    game.auctionFocusSetAt = now;
    game.auctionPassedCardIds = (game.auctionPassedCardIds ?? []).filter((id) => id !== next);
    game.autoHostNextActionAt = now + AUTO_HOST_CONFIG.auctionIdleMs;
    game.logs.push(`📌 系统自动聚焦：[${next}]`);
    if (io) broadcastUpdate(io, game);
    if (AI_BOT_ENABLED) void handleAIPhase(game, io);
    return true;
  }

  const deadlineChanged = syncAutoAuctionDeadline(game, now);
  const deadline = game.autoHostNextActionAt ?? now;
  if (now < deadline) return deadlineChanged;

  const leading = getLeadingBidOnFocus(game);
  const hardDeadline = (game.auctionFocusSetAt ?? now) + AUTO_HOST_CONFIG.auctionLotMaxMs;
  // 只有「还没人出价」时才为 AI 思考延期；已有领先出价就到点落槌，不能让 AI 拖住真人。全员已回复时也不再延期。
  if (!leading && now < hardDeadline && hasAiTurnInFlight(game.roomId) && !allAiRepliedOnAuctionFocus(game)) {
    const extended = Math.min(hardDeadline, now + 4_000);
    if (game.autoHostNextActionAt !== extended) {
      game.autoHostNextActionAt = extended;
      return true;
    }
    return false;
  }
  if (leading) abortAuctionAiTurns(game.roomId);

  let action: "sold" | "passed" = "passed";
  if (leading) {
    const result = hammerAuctionLot(game);
    if (result.ok) {
      action = "sold";
      game.logs.push(
        `✅ 系统自动落槌：${result.playerName} 以 ${result.cost} 财富拍得 [${result.cardId}]`
      );
      appendSessionEvent(game, "auction_lot_sold", {
        cardId: result.cardId,
        playerId: result.playerId,
        cost: result.cost,
        nextFocusId: null,
        source: "auto_host",
      });
      if (io) {
        io.to(game.roomId).emit("playerNotify", {
          type: "auction_sold",
          message: formatAuctionSoldMessage(game, {
            cardId: result.cardId,
            playerId: result.playerId,
            cost: result.cost,
            source: "hammer",
          }),
        });
      }
    }
  }
  if (action === "passed") {
    // 无人出价，或最高出价者已付不起：本场跳过这张
    voidOpenBidsOnCard(game, focus, "void_passed");
    markAuctionCardPassed(game, focus);
    game.logs.push(`⏭️ 系统自动跳过 [${focus}]（无人出价或出价失效）`);
    appendSessionEvent(game, "auction_lot_passed", {
      cardId: focus,
      nextFocusId: null,
      source: "auto_host",
    });
  }

  const next = findNextAutoAuctionCard(game, focus);
  game.auctionFocusCardId = next;
  game.auctionFocusSetAt = next ? now : undefined;
  if (!next) {
    const prev = game.phase;
    if (endAuctionSession(game)) {
      game.logs.push("🔨 系统自动主持：本场拍卖结束");
      recordPhaseChange(game, prev, game.phase, "auto_host_end_auction");
    }
    game.autoHostNextActionAt = undefined;
  } else {
    game.autoHostNextActionAt = now + AUTO_HOST_CONFIG.auctionIdleMs;
  }

  if (io) broadcastUpdate(io, game);
  if (AI_BOT_ENABLED) void handleAIPhase(game, io);
  return true;
}

/**
 * 系统自动主持：每秒由 index.ts 调用。
 * - 只做「主持人会做的动作」，不改规则；
 * - 管理端仍可随时手动操作，手动操作会覆盖自动倒计时；
 * - io 允许为 null，便于单测验证状态流转。
 */
export function ensureAutoHost(
  game: GameState,
  io: Server | null,
  now = Date.now()
): boolean {
  if (game.isLabExperiment) return false;
  if (typeof game.gamePausedAt === "number") return false;
  if (hasHumanSeat(game) && !hasConnectedHuman(game) && PAUSABLE_PHASES.has(game.phase)) {
    const paused = pauseGameOnAllHumansOffline(game, now);
    if (paused.ok) {
      if (io) broadcastUpdate(io, game);
      return true;
    }
    return false;
  }
  if (!game.autoHostEnabled) {
    if (game.autoStartAt != null || game.autoHostNextActionAt != null) {
      game.autoStartAt = undefined;
      game.autoHostNextActionAt = undefined;
      return true;
    }
    return false;
  }

  if (game.phase === "ROOM_WAITING") {
    if (game.autoStartAt != null) {
      game.autoStartAt = undefined;
      if (io) broadcastUpdate(io, game);
      return true;
    }
    return false;
  }

  if (game.phase === "TUTORIAL" || game.phase === "GAME_OVER") {
    game.autoHostNextActionAt = undefined;
    return false;
  }

  if (game.phase === "ERA_INTRO" || game.phase === "SETTLEMENT") {
    // 有在线真人：不替玩家点「继续」、不自动进入下一阶段，只在停留过久时提醒。
    if (hasConnectedHuman(game)) {
      game.autoHostNextActionAt = undefined;
      const state = autoState(game, now);
      const phaseLabel = game.phase === "ERA_INTRO" ? "时代介绍" : "结算";
      const pendingHumans = game.players.filter(
        (p) => p.connected && !isAiPlayer(p) && !p.ready
      );
      const waitText =
        pendingHumans.length > 0
          ? `正在等待 ${pendingHumans
              .slice(0, 3)
              .map((p) => p.name)
              .join("、")}${
              pendingHumans.length > 3 ? ` 等 ${pendingHumans.length} 名玩家` : ""
            } 点击继续`
          : "所有真人都已准备，正在等待系统推进";
      const reminded = maybeRemindPhase(
        game,
        io,
        state,
        now,
        `${phaseLabel}已停留较久，${waitText}。`
      );
      if (reminded && io) broadcastUpdate(io, game);
      return reminded;
    }

    const state = autoState(game, now);
    if (!state.deadlineAt) {
      const delay =
        game.phase === "ERA_INTRO"
          ? AUTO_HOST_CONFIG.introMs
          : AUTO_HOST_CONFIG.settlementMs;
      state.deadlineAt = now + delay;
      game.autoHostNextActionAt = state.deadlineAt;
      if (io) broadcastUpdate(io, game);
      return true;
    }
    game.autoHostNextActionAt = state.deadlineAt;
    if (now < state.deadlineAt) return false;

    let readied = 0;
    for (const player of game.players) {
      if (!player.connected || player.ready) continue;
      if (togglePlayerReady(game, player.id)) readied += 1;
    }
    if (readied > 0) {
      game.logs.push(
        `⏱️ 系统自动主持：${game.phase === "ERA_INTRO" ? "时代介绍" : "结算"}倒计时结束，进入下一阶段`
      );
    }
    state.deadlineAt = 0;
    game.autoHostNextActionAt = undefined;
    tryAdvancePhase(game);
    if (io) broadcastUpdate(io, game);
    return true;
  }

  if (game.phase === "INVESTMENT" || game.phase === "BUFF_USAGE") {
    const lotteryChanged = autoLottery(game, io, now);
    const humans = hasConnectedHuman(game);
    if (!humans && isInvestmentComplete(game) && !hasAiTurnInFlight(game.roomId)) {
      game.autoHostNextActionAt = undefined;
      tryAdvancePhase(game);
      if (io) broadcastUpdate(io, game);
      return true;
    }
    if (humans) {
      const state = autoState(game, now);
      if (isInvestmentComplete(game) && !hasAiTurnInFlight(game.roomId)) {
        if (state.allLockedSince == null) {
          state.allLockedSince = now;
          const graceMs = AUTO_HOST_CONFIG.allLockedGraceMs;
          game.autoHostNextActionAt = now + graceMs;
          const secs = Math.max(1, Math.ceil(graceMs / 1000));
          const msg = `全员已锁定，${secs} 秒后进入结算（期间仍可解锁修改）`;
          game.logs.push(`✅ 系统自动主持：${msg}`);
          if (io) {
            io.to(game.roomId).emit("playerNotify", {
              type: "system_host",
              message: msg,
            });
            broadcastUpdate(io, game);
          }
          return true;
        }
        const deadline = state.allLockedSince + AUTO_HOST_CONFIG.allLockedGraceMs;
        game.autoHostNextActionAt = deadline;
        if (now >= deadline) {
          state.allLockedSince = undefined;
          game.autoHostNextActionAt = undefined;
          clearActionDeadline(game);
          tryAdvancePhase(game);
          if (io) broadcastUpdate(io, game);
          return true;
        }
        return lotteryChanged;
      } else {
        const hadGrace = state.allLockedSince != null || game.autoHostNextActionAt != null;
        state.allLockedSince = undefined;
        game.autoHostNextActionAt = undefined;
        if (hadGrace && io) broadcastUpdate(io, game);
        // 临近截止仍未锁定：提醒一次
        const remainingMs =
          typeof game.investmentEndsAt === "number"
            ? game.investmentEndsAt - now
            : Number.POSITIVE_INFINITY;
        const pendingHumans = game.players.filter(
          (p) => p.connected && !isAiPlayer(p) && !p.ready
        );
        if (
          pendingHumans.length > 0 &&
          remainingMs <= 2 * 60_000 &&
          !state.deadlineReminderSent
        ) {
          state.deadlineReminderSent = true;
          const names = pendingHumans
            .slice(0, 3)
            .map((p) => p.name)
            .join("、");
          const message = `本轮还剩不到 2 分钟，${names}${
            pendingHumans.length > 3 ? ` 等 ${pendingHumans.length} 名玩家` : ""
          } 还没锁定；倒计时结束后将按当前草稿结算。`;
          game.logs.push(`⏰ 系统主持人提醒：${message}`);
          if (io) {
            io.to(game.roomId).emit("playerNotify", {
              type: "system_host",
              message,
            });
            broadcastUpdate(io, game);
          }
          return true;
        }
        if (hadGrace) return true;
      }
    } else {
      game.autoHostNextActionAt = undefined;
    }
    return lotteryChanged;
  }

  if (game.phase === "AUCTION") {
    return autoAuction(game, io, now);
  }

  if (game.phase === "COMMUNITY_NAMING") {
    const state = autoState(game, now);
    if (!state.deadlineAt) {
      state.deadlineAt = now + AUTO_HOST_CONFIG.namingMs;
      game.autoHostNextActionAt = state.deadlineAt;
      if (aiNamer(game)) void ensureAiCommunityNaming(game, io);
      if (io) broadcastUpdate(io, game);
      return true;
    }
    game.autoHostNextActionAt = state.deadlineAt;
    if (game.communityName) return false;
    if (now < state.deadlineAt) return false;

    // 首富是 AI 且模型仍在返回：多等一个短窗口，避免系统名抢先覆盖 AI 命名
    if (aiNamer(game)) {
      if (!state.aiNamingRetried) {
        state.aiNamingRetried = true;
        state.deadlineAt = now + 12_000;
        game.autoHostNextActionAt = state.deadlineAt;
        void ensureAiCommunityNaming(game, io);
        if (io) broadcastUpdate(io, game);
        return true;
      }
      void ensureAiCommunityNaming(game, io);
    }
    if (aiNamer(game) && AI_CONFIG.strictAgent) {
      // 严格模式：AI 命名失败时不用系统名兜底，等待管理员重试或人工命名
      game.autoHostNextActionAt = undefined;
      return false;
    }
    const fallback = sanitizeCommunityName(`社区-${game.roomId}`) || "未命名社区";
    game.logs.push("⏱️ 系统自动主持：命名超时，使用系统名称");
    void finalizeCommunityName(io, game, fallback, "auto_host");
    return true;
  }

  return false;
}

function aiNamer(game: GameState): boolean {
  const namer = getCommunityNamer(game);
  return Boolean(namer && isAiPlayer(namer));
}
