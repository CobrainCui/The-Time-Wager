import { GameState, Phase } from "./gameState.js";
import { pauseAutoHostRoom, resumeAutoHostRoom, syncAutoAuctionDeadline } from "../host/autoHost.js";
import { abortAuctionAiTurns, shiftAiRoomTimers } from "../ai/aiOrchestrator.js";
import { hasConnectedHuman, hasHumanSeat } from "../util/roomHumans.js";
import { canControlPause } from "./roomControl.js";

export const PAUSABLE_PHASES = new Set<Phase>([
  "ERA_INTRO",
  "AUCTION",
  "BUFF_USAGE",
  "INVESTMENT",
  "SETTLEMENT",
  "COMMUNITY_NAMING",
]);

/** 能发起暂停 / 恢复的操作者：真人玩家或讲解员 */
export type PauseActor = { id: string; name: string; isAI?: boolean };

export function canPlayerControlPause(game: GameState, player: PauseActor): boolean {
  return canControlPause(game, player);
}

export type PauseGameResult =
  | { ok: true }
  | { ok: false; message: string };

export type ResumeGameResult =
  | { ok: true; pausedDeltaMs: number }
  | { ok: false; message: string };

function applyPauseState(
  game: GameState,
  opts: {
    byPlayerId?: string;
    byName: string;
    reason: "manual" | "all_humans_offline";
    logMessage: string;
  },
  now: number
): void {
  game.gamePausedAt = now;
  game.gamePausedByPlayerId = opts.byPlayerId;
  game.gamePausedByName = opts.byName;
  game.gamePausedReason = opts.reason;
  game.lastActivityAt = now;

  if (
    game.phase === "INVESTMENT" &&
    typeof game.investmentEndsAt === "number" &&
    game.investmentTimerPausedAt == null
  ) {
    game.investmentTimerPausedAt = now;
    game.gamePausedFrozeInvestmentTimer = true;
  }

  pauseAutoHostRoom(game, now);
  abortAuctionAiTurns(game.roomId);
  game.logs.push(opts.logMessage);
}

export function pauseGameByPlayer(
  game: GameState,
  player: PauseActor,
  now = Date.now()
): PauseGameResult {
  if (!PAUSABLE_PHASES.has(game.phase)) {
    return { ok: false, message: "当前阶段不支持暂停" };
  }
  if (typeof game.gamePausedAt === "number") {
    return { ok: false, message: "对局已处于暂停状态" };
  }
  if (!canPlayerControlPause(game, player)) {
    return { ok: false, message: "仅房主或房主离线时可暂停对局" };
  }

  applyPauseState(
    game,
    {
      byPlayerId: player.id,
      byName: player.name,
      reason: "manual",
      logMessage: `⏸ ${player.name} 暂停了对局`,
    },
    now
  );
  return { ok: true };
}

/**
 * 所有真人玩家均已离线时自动暂停对局，避免倒计时与 AI 在无真人时继续自走。
 * 仅在存在真人座位且处于可暂停的正式对局阶段生效；纯 AI 局与实验室隔离局不受影响。
 */
export function pauseGameOnAllHumansOffline(
  game: GameState,
  now = Date.now()
): PauseGameResult {
  if (game.isLabExperiment) {
    return { ok: false, message: "实验室对局不自动暂停" };
  }
  if (!PAUSABLE_PHASES.has(game.phase)) {
    return { ok: false, message: "当前阶段不支持暂停" };
  }
  if (typeof game.gamePausedAt === "number") {
    return { ok: false, message: "对局已处于暂停状态" };
  }
  if (!hasHumanSeat(game)) {
    return { ok: false, message: "纯 AI 对局不自动暂停" };
  }
  if (hasConnectedHuman(game)) {
    return { ok: false, message: "仍有真人玩家在线" };
  }

  applyPauseState(
    game,
    {
      byPlayerId: undefined,
      byName: "系统",
      reason: "all_humans_offline",
      logMessage: "⏸ 所有真人玩家已离线，系统自动暂停对局",
    },
    now
  );
  return { ok: true };
}

export function resumeGameByPlayer(
  game: GameState,
  player: PauseActor & { connected?: boolean },
  now = Date.now()
): ResumeGameResult {
  if (typeof game.gamePausedAt !== "number") {
    return { ok: false, message: "当前对局未暂停" };
  }
  if (!player.connected) {
    return { ok: false, message: "离线玩家无法恢复对局" };
  }
  if (!canPlayerControlPause(game, player)) {
    return { ok: false, message: "仅房主或房主离线时可恢复对局" };
  }

  const pausedDeltaMs = Math.max(0, now - game.gamePausedAt);
  game.gamePausedAt = undefined;
  game.gamePausedByPlayerId = undefined;
  game.gamePausedByName = undefined;
  game.gamePausedReason = undefined;
  game.lastActivityAt = now;

  if (game.gamePausedFrozeInvestmentTimer) {
    game.gamePausedFrozeInvestmentTimer = undefined;
    if (
      game.phase === "INVESTMENT" &&
      typeof game.investmentEndsAt === "number" &&
      typeof game.investmentTimerPausedAt === "number"
    ) {
      const remaining = Math.max(0, game.investmentEndsAt - game.investmentTimerPausedAt);
      game.investmentEndsAt = now + remaining;
      game.investmentTimerPausedAt = undefined;
    }
  }

  if (game.phase === "AUCTION" && pausedDeltaMs > 0) {
    if (typeof game.auctionFocusSetAt === "number") {
      game.auctionFocusSetAt += pausedDeltaMs;
    }
    for (const bid of game.auctionBids ?? []) {
      if (bid.status === "leading" || bid.status === "outbid") {
        bid.timestamp += pausedDeltaMs;
      }
    }
  }
  if (pausedDeltaMs > 0) {
    for (const offer of game.pendingLotteryOffers ?? []) {
      if (typeof offer.drawnAt === "number") {
        offer.drawnAt += pausedDeltaMs;
      }
    }
  }

  resumeAutoHostRoom(game, pausedDeltaMs, now);
  if (game.phase === "AUCTION") {
    syncAutoAuctionDeadline(game, now);
  }
  shiftAiRoomTimers(game.roomId, pausedDeltaMs);
  game.logs.push(`▶️ ${player.name} 恢复了对局`);
  return { ok: true, pausedDeltaMs };
}
