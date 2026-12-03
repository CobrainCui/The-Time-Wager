import type { Server } from "socket.io";
import type { GameState } from "./gameState.js";
import { analyzeGamePersona } from "../logic/analysisLogic.js";
import { autoRateSocialFromChats } from "../ai/socialScore.js";
import { appendSessionEvent, recordPhaseChange } from "./sessionTelemetry.js";
import { archiveCompletedSession } from "./sessionArchive.js";
import { broadcastUpdate } from "../network/broadcast.js";
import { broadcastLeaderboardToAllRooms } from "./communityLeaderboard.js";
import { evaluateAndAssignMatchTags } from "../logic/tagEvaluator.js";
import {
  buildEquippedTagView,
  getAccountTagCounts,
  recordAccountMatchTags,
} from "./playerAuthStore.js";
import { isAiPlayer } from "../util/isAiPlayer.js";

/**
 * 社区命名的唯一收口：玩家提交、主持代命名、AI 首富命名、自动主持兜底都走这里。
 * io 允许为 null，便于单测在没有 Socket.IO 的情况下验证状态流转。
 *
 * 进入 GAME_OVER 后先用群聊/私信内容自动评定社交分，再生成人格分析；
 * 模型不可用时回退中性档，不会阻塞终局。
 */
export async function finalizeCommunityName(
  io: Server | null,
  game: GameState,
  communityName: string,
  source: string
): Promise<void> {
  if (game.communityName) return;
  const prevPhase = game.phase;
  game.communityName = communityName;
  game.phase = "GAME_OVER";
  game.autoHostNextActionAt = undefined;
  appendSessionEvent(game, "community_named", { communityName, source });
  recordPhaseChange(game, prevPhase, game.phase, source);
  if (io) broadcastUpdate(io, game);
  const runSocial = !game.isLabExperiment || game.labMeta?.autoSocialScore !== false;
  if (runSocial) {
    try {
      await autoRateSocialFromChats(game, io);
    } catch (error) {
      console.error("[finalize] social auto-score failed", error);
    }
  }
  analyzeGamePersona(game);
  evaluateAndAssignMatchTags(
    game,
    game.isLabExperiment ? undefined : (accountId) => getAccountTagCounts(accountId)
  );
  if (game.isLabExperiment) {
    if (io) broadcastUpdate(io, game);
    return;
  }
  for (const p of game.players) {
    if (!isAiPlayer(p) && p.accountId) {
      if (p.matchTags && p.matchTags.length > 0) {
        recordAccountMatchTags(
          p.accountId,
          p.matchTags.map((t) => t.id)
        );
      }
      p.equippedTag = buildEquippedTagView(p.accountId);
    }
  }
  archiveCompletedSession(game);
  if (io) {
    broadcastUpdate(io, game);
    broadcastLeaderboardToAllRooms(io);
  }
}
