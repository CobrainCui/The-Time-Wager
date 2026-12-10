import { GameState } from "./gameState.js";
import { 
  isEveryoneReady, 
  isEveryoneReadyToLeaveBuff,
  isInvestmentComplete, 
  resetAllReady 
} from "./gameActions.js";
import { settlePhase } from "../logic/projectSettlement.js";
import { settleAllPendingLotteryOffers } from "../logic/lotteryDraw.js";
import { clearAdminProjectAdjustState } from "../logic/adminProjectAdjust.js";
import { ensureProjectsDrawnForEra, stripExpiredRiskProjects, updateEraCard } from "../state/gameEra.js";
import { hasConnectedHuman, hasHumanSeat } from "../util/roomHumans.js";
import { pauseGameOnAllHumansOffline } from "./gamePause.js";
import { AI_BOT_ENABLED } from "../config/features.js";
import { beginAuctionSession } from "../logic/auctionCards.js";
import { ensureSessionStarted, recordPhaseChange } from "./sessionTelemetry.js";
import {
  clearActionDeadline,
  getActionDeadlineMs,
  startInvestmentDeadline,
} from "./actionDeadline.js";
import { applyRoundEnergy } from "../logic/energySchedule.js";
import { syncActiveLongTermRecords } from "../logic/longTermLogic.js";
import { appendPublicFeed } from "../util/publicFeed.js";

export function tryAdvancePhase(game: GameState) {
  const initialPhase = game.phase;
  if (game.phase === "ROOM_WAITING") return;
  if (typeof game.gamePausedAt === "number") return;
  if (!game.isLabExperiment && hasHumanSeat(game) && !hasConnectedHuman(game)) {
    pauseGameOnAllHumansOffline(game);
    return;
  }
  
  // 1. ERA_INTRO -> INVESTMENT（含道具操作；不再经「进入讨论」闸门）
  if (game.phase === "ERA_INTRO") {
    if (isEveryoneReady(game)) {
      ensureProjectsDrawnForEra(game);

      syncActiveLongTermRecords(game);
      game.phase = "INVESTMENT";
      startInvestmentDeadline(game);
      const deadlineMin = getActionDeadlineMs(game) / (60 * 1000);
      game.logs.push(
        game.currentEra === 1
          ? `⏱️ ${deadlineMin} 分钟倒计时开始（投资阶段）`
          : `⏱️ ${deadlineMin} 分钟倒计时开始（投资与道具）`
      );

      resetAllReady(game);
    }
  }

  // 2. 遗留 BUFF_USAGE（旧局/主持跳转）：全员 ready 后并入投资开表
  else if (game.phase === "BUFF_USAGE") {
      if (isEveryoneReadyToLeaveBuff(game)) {
          ensureProjectsDrawnForEra(game);
          syncActiveLongTermRecords(game);
          game.phase = "INVESTMENT";
          startInvestmentDeadline(game);
          const deadlineMin = getActionDeadlineMs(game) / (60 * 1000);
          game.logs.push(`⏱️ ${deadlineMin} 分钟倒计时开始（投资与道具）`);
          resetAllReady(game);
      }
  }

  // 3. INVESTMENT -> SETTLEMENT
  else if (game.phase === "INVESTMENT") {
    if (isInvestmentComplete(game)) {
      // 有在线真人时，「全员锁定」不再立即进入结算：
      // 本轮继续到倒计时结束（或主持人手动推进），期间玩家仍可解锁修改。
      // 倒计时结束时 handleActionTimeExpired 会先 clearActionDeadline 再调用本函数。
      if (hasConnectedHuman(game) && game.investmentEndsAt != null) {
        return;
      }
      // 彩票结果是服务端权威随机值：结算前统一领取，避免玩家来不及确认而丢奖
      const lotterySettled = settleAllPendingLotteryOffers(game);
      if (lotterySettled > 0) {
        game.logs.push(`🎲 结算前自动领取 ${lotterySettled} 张彩票开奖`);
      }
      settlePhase(game);
      clearActionDeadline(game);
      
      if (game.currentEra > 4) {
          game.phase = "COMMUNITY_NAMING";
      } else {
          game.phase = "SETTLEMENT";
      }
      resetAllReady(game);
    }
  }

  // 4. SETTLEMENT -> ERA_INTRO (或 AUCTION)
  else if (game.phase === "SETTLEMENT") {
    if (isEveryoneReady(game)) {
      advanceRound(game);
      // advanceRound 内部会处理 phase 变更（如果是换代且有拍卖）
      
      // ✅ 修复 Bug：使用类型断言 (as string) 绕过 TS 的类型收窄检查
      const currentPhase = game.phase as string;
      if (
          currentPhase !== "AUCTION" && 
          currentPhase !== "COMMUNITY_NAMING" && 
          currentPhase !== "GAME_OVER"
      ) {
          game.phase = "ERA_INTRO";
      }
      resetAllReady(game);
    }
  }

  if (game.phase !== initialPhase) {
    // 阶段已变化：旧的自动主持倒计时作废，由 host/autoHost 在新阶段重新起表
    game.autoHostNextActionAt = undefined;
    if (game.phase === "INVESTMENT") {
      ensureSessionStarted(game);
      appendPublicFeed(
        game,
        "era",
        `🚀 第 ${game.currentEra} 时代第 ${game.roundInEra} 轮（全局第 ${game.globalRound} 轮）投资开始，时代卡：${game.currentEraCard?.name ?? "未知"}（${game.currentEraCard?.era ?? "?"}）`
      );
    } else if (game.phase === "AUCTION") {
      appendPublicFeed(game, "auction", `🔨 第 ${game.currentEra - 1} 场拍卖会开启`);
    }
    recordPhaseChange(game, initialPhase, game.phase, "tryAdvancePhase");
  }

  if (AI_BOT_ENABLED && game.phase !== initialPhase) {
    import("../ai/aiOrchestrator.js")
      .then(async (m) => {
        const { getGameIo } = await import("../network/gameIo.js");
        await m.handleAIPhase(game, getGameIo());
      })
      .catch((e) => console.error("AI Error:", e));
  }
}

function advanceRound(game: GameState) {
  clearAdminProjectAdjustState(game);
  clearActionDeadline(game);
  // 清理临时 Buff 与本轮道具短记录
  game.players.forEach((p) => {
    // 打火机命中手牌必须强制执行：不能靠目标点「确认」来逃避烧毁
    for (const notice of p.pendingLighterBurnNotices ?? []) {
      if (notice.kind === "inventory") {
        const idx = p.inventory.indexOf(notice.cardId);
        if (idx !== -1) p.inventory.splice(idx, 1);
      }
    }
    p.activeBuffs = [];
    p.buffRoundNotes = [];
    p.slackedBy = [];
    p.slackEnergyLost = [];
    p.pendingSlackHits = [];
    p.pendingLighterBurnNotices = [];
  });
  game.lighterBurnDeclarations = [];
  game.roundBuffPlays = [];

  // 第 4 时代第 2 轮结算后直接进入社区命名：
  // 不要先把 currentEra/globalRound 推到 5/9，否则导出与结算 UI 会多出不存在的一轮。
  if (game.currentEra >= 4 && game.roundInEra >= 2) {
    game.phase = "COMMUNITY_NAMING";
    return;
  }

  game.globalRound += 1;
  game.roundInEra += 1;

  // 检查是否需要换代
  const isNewEra = game.roundInEra > 2;

  if (isNewEra) {
    // === 换代逻辑 ===
    game.roundInEra = 1;
    game.currentEra += 1;
    
    // 超过 Era 4 -> 社区命名（未完成长期已在第四时代第二轮 settlePhase 发完）
    if (game.currentEra > 4) {
      game.phase = "COMMUNITY_NAMING";
      return;
    }

    // 更新时代卡；换代即清旧风险，避免拍卖/时代介绍仍显示上代风险
    updateEraCard(game);
    stripExpiredRiskProjects(game);
    
    // 换代前插入拍卖阶段
    game.phase = "AUCTION";
    beginAuctionSession(game);
    game.logs.push(`🔨 第 ${game.currentEra - 1} 轮拍卖会开启`);
  } else {
    // 时代内轮转，不做特殊处理
  }

  // 重置玩家状态
  game.players.forEach(p => {
    p.ready = false;
    p.investment = {};
    p.investmentDraft = undefined;
    p.preSubmitInvestmentDraft = undefined;
  });

  applyRoundEnergy(game);
  // AI 接管的座位按轮计数，回来后提示「AI 替你打了 N 轮」
  for (const p of game.players) {
    if (p.aiTakeover) p.aiTakeoverRounds = (p.aiTakeoverRounds ?? 0) + 1;
  }
}