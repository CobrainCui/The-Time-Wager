import { GameState, Phase, Player } from "./gameState.js";
import { pauseAutoHostRoom, resumeAutoHostRoom } from "../host/autoHost.js";
import { shiftAiRoomTimers } from "../ai/aiOrchestrator.js";

export const PAUSABLE_PHASES = new Set<Phase>([
  "ERA_INTRO",
  "AUCTION",
  "BUFF_USAGE",
  "INVESTMENT",
  "SETTLEMENT",
  "COMMUNITY_NAMING",
]);

export function canPlayerControlPause(game: GameState, player: Player): boolean {
  if (player.isAI) return false;
  const owner = game.players.find((p) => p.id === game.roomOwnerId);
  return !owner || owner.id === player.id || !owner.connected;
}

export type PauseGameResult =
  | { ok: true }
  | { ok: false; message: string };

export type ResumeGameResult =
  | { ok: true; pausedDeltaMs: number }
  | { ok: false; message: string };

export function pauseGameByPlayer(
  game: GameState,
  player: Player,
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

  game.gamePausedAt = now;
  game.gamePausedByPlayerId = player.id;
  game.gamePausedByName = player.name;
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
  game.logs.push(`⏸ ${player.name} 暂停了对局`);
  return { ok: true };
}

export function resumeGameByPlayer(
  game: GameState,
  player: Player,
  now = Date.now()
): ResumeGameResult {
  if (typeof game.gamePausedAt !== "number") {
    return { ok: false, message: "当前对局未暂停" };
  }
  if (!canPlayerControlPause(game, player)) {
    return { ok: false, message: "仅房主或房主离线时可恢复对局" };
  }

  const pausedDeltaMs = Math.max(0, now - game.gamePausedAt);
  game.gamePausedAt = undefined;
  game.gamePausedByPlayerId = undefined;
  game.gamePausedByName = undefined;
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

  resumeAutoHostRoom(game, pausedDeltaMs, now);
  shiftAiRoomTimers(game.roomId, pausedDeltaMs);
  game.logs.push(`▶️ ${player.name} 恢复了对局`);
  return { ok: true, pausedDeltaMs };
}
