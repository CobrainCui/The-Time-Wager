import { GameState } from "../types";
import { BUFF_LOCKOUT_REMAINING_MS } from "../config/playerHelpReference";
import { getRemainingMs } from "./actionCountdown";

export function isInvestmentBuffLockout(game: GameState, clockSkewMs: number): boolean {
  if (game.phase !== "INVESTMENT" || typeof game.investmentEndsAt !== "number") {
    return false;
  }
  const remaining = getRemainingMs(
    game.investmentEndsAt,
    clockSkewMs,
    game.investmentTimerPausedAt
  );
  return remaining > 0 && remaining <= BUFF_LOCKOUT_REMAINING_MS;
}

/** 距离进入「最后 2 分钟停用期」还剩多少毫秒；非投资阶段或无倒计时返回 null */
export function getBuffAvailableRemainingMs(game: GameState, clockSkewMs: number): number | null {
  if (game.phase !== "INVESTMENT" || typeof game.investmentEndsAt !== "number") {
    return null;
  }
  const remaining = getRemainingMs(
    game.investmentEndsAt,
    clockSkewMs,
    game.investmentTimerPausedAt
  );
  if (remaining <= 0) return 0;
  return Math.max(0, remaining - BUFF_LOCKOUT_REMAINING_MS);
}
