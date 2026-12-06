/**
 * 系统自动主持的时间参数。
 *
 * 这些值只影响「主持动作」的节奏，不改变任何游戏规则。
 * 管理端仍可随时手动开局 / 跳转 / 落槌，手动操作优先于自动主持。
 */

function envInt(name: string, fallback: number, min = 0): number {
  const n = Number(process.env[name]);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.trunc(n));
}

export const AUTO_HOST_CONFIG = {
  /** 等待房凑够人后，多少毫秒自动开局 */
  startDelayMs: envInt("AUTO_START_DELAY_MS", 30_000, 5_000),
  /** 自动开局至少需要的在线真人座位数；产品版允许 1 名真人 + AI 补满 6 席 */
  minPlayersToStart: envInt("AUTO_START_MIN_PLAYERS", 1, 1),
  /** 时代介绍停留时间 */
  introMs: envInt("AUTO_INTRO_MS", 12_000, 3_000),
  /** 结算页停留时间 */
  settlementMs: envInt("AUTO_SETTLEMENT_MS", 15_000, 3_000),
  /** 拍卖：最后一次出价后多久自动落槌 / 跳过 */
  auctionIdleMs: envInt("AUTO_AUCTION_IDLE_MS", 12_000, 4_000),
  /** 拍卖：单张卡最长停留时间（无人出价也会结束） */
  auctionLotMaxMs: envInt("AUTO_AUCTION_LOT_MS", 40_000, 15_000),
  /** 拍卖：任何一口出价之后，至少留给其他人的反应时间（软收盘，不会被单张上限压缩） */
  auctionMinReactionMs: envInt("AUTO_AUCTION_REACTION_MS", 8_000, 3_000),
  /** 拍卖：有人出价后，单张卡的绝对封顶（防止无限加价拖死牌局） */
  auctionLotAbsoluteMaxMs: envInt("AUTO_AUCTION_ABS_LOT_MS", 120_000, 30_000),
  /**
   * 有在线真人时，阶段停留超过该时长后由系统主持人发提醒（不自动推进）。
   * 每个阶段最多提醒 3 次。
   */
  phaseReminderMs: envInt("AUTO_PHASE_REMINDER_MS", 90_000, 15_000),
  /** 社区命名：真人首富超时未命名则系统兜底 */
  namingMs: envInt("AUTO_NAMING_MS", 45_000, 10_000),
  /** 彩票开奖确认：超时自动领取，避免漏发 */
  lotteryConfirmMs: envInt("AUTO_LOTTERY_CONFIRM_MS", 30_000, 5_000),
  /** 全员锁定投资后的缓冲时间（毫秒）：期间仍可解锁，超时自动进入结算 */
  allLockedGraceMs: envInt("AUTO_ALL_LOCKED_GRACE_MS", 4_000, 1_000),
} as const;
