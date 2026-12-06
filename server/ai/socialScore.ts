/**
 * 终局社交评定：根据每名玩家自己发出的群聊 + 私信内容提取多维社交质量，
 * 再与客观互动图谱（小群、私信、互惠转账、共投）融合得出最终社交分与 A–E 评级。
 *
 * - 只读取该玩家**主动发出**的消息，不把其他玩家的私信内容发给模型；
 * - 管理员已手动评定的玩家跳过；
 * - 模型不可用 / 无发言时平滑降级为客观互动分，不阻塞终局。
 */
import type { Server } from "socket.io";
import type { GameState, Player, SocialChatEvaluation } from "../state/gameState.js";
import { askAiJson } from "./llmClient.js";
import { resolveAiModelConfig, resolveAiModelConfigForSlot } from "./aiConfig.js";
import { appendSessionEvent } from "../state/sessionTelemetry.js";
import { broadcastUpdate } from "../network/broadcast.js";
import { GROUP_CHAT_ENABLED } from "../config/playerChatFeatures.js";
import { guardAgentOutput } from "./aiSafety.js";
import {
  computeFusedSocialEvaluation,
  deriveAutoSocialRank,
} from "../logic/socialTelemetry.js";

export type SocialRank = "A" | "B" | "C" | "D" | "E";

interface ChatSample {
  channel: "群聊" | "小群" | "私信" | "转账留言";
  text: string;
}

const MAX_SAMPLES = 40;
const MAX_SAMPLE_CHARS = 120;

function clamp100(n: unknown, fallback = 50): number {
  const v = Number(n);
  if (!Number.isFinite(v)) return fallback;
  return Math.max(0, Math.min(100, Math.round(v)));
}

function collectSamples(game: GameState, player: Player): ChatSample[] {
  const samples: ChatSample[] = [];

  if (GROUP_CHAT_ENABLED) {
    const groupMeta = new Map(
      (game.chatGroups ?? []).map((g) => [
        g.id,
        { kind: g.kind, label: g.kind === "public" ? "全场" : g.name },
      ])
    );
    for (const m of game.groupMessages ?? []) {
      if (m.fromId !== player.id) continue;
      const text = String(m.text ?? "").replace(/\s+/g, " ").trim();
      if (!text) continue;
      const meta = groupMeta.get(m.groupId);
      const isCustom = meta ? meta.kind === "custom" : m.groupId !== "public" && !m.groupId.startsWith("pub");
      samples.push({
        channel: isCustom ? "小群" : "群聊",
        text: `[${meta?.label ?? (isCustom ? "小群" : "全场")}] ${text}`,
      });
      if (samples.length >= MAX_SAMPLES) return samples;
    }
  }

  for (const tx of game.transactions ?? []) {
    if (tx.fromId !== player.id) continue;
    const text = String(tx.note ?? "").replace(/\s+/g, " ").trim();
    if (!text) continue;
    samples.push({
      channel: tx.amount === 0 ? "私信" : "转账留言",
      text: tx.amount === 0
        ? `私聊 ${tx.toName}：${text}`
        : `转账 ${tx.amount} 给 ${tx.toName}：${text}`,
    });
    if (samples.length >= MAX_SAMPLES) break;
  }

  for (const dm of game.labDirectMessages ?? []) {
    if (dm.fromId !== player.id) continue;
    const text = String(dm.text ?? "").replace(/\s+/g, " ").trim();
    if (!text) continue;
    samples.push({
      channel: "私信",
      text: `私聊 ${dm.toName}：${text}`,
    });
    if (samples.length >= MAX_SAMPLES) break;
  }

  return samples.slice(0, MAX_SAMPLES).map((s) => ({
    ...s,
    text: s.text.slice(0, MAX_SAMPLE_CHARS),
  }));
}

interface ParsedChatEval {
  coordination: number;
  bridging: number;
  trustworthiness: number;
  manipulation: number;
  chatQualityScore: number;
  reason: string;
  inconsistencyCount: number;
}

function legacyRankFallbackScores(rank: string): {
  coordination: number;
  bridging: number;
  trustworthiness: number;
  manipulation: number;
} | null {
  switch (rank.trim().toUpperCase()) {
    case "A":
      return { coordination: 88, bridging: 82, trustworthiness: 85, manipulation: 10 };
    case "B":
      return { coordination: 72, bridging: 62, trustworthiness: 74, manipulation: 20 };
    case "C":
      return { coordination: 52, bridging: 45, trustworthiness: 60, manipulation: 25 };
    case "D":
      return { coordination: 32, bridging: 25, trustworthiness: 35, manipulation: 65 };
    case "E":
      return { coordination: 15, bridging: 10, trustworthiness: 15, manipulation: 85 };
    default:
      return null;
  }
}

export function computeChatQualityScore(input: {
  coordination: number;
  bridging: number;
  trustworthiness: number;
  manipulation: number;
  inconsistencyCount: number;
}): number {
  const base =
    0.38 * input.coordination +
    0.34 * input.bridging +
    0.28 * input.trustworthiness;
  const manipPenalty = Math.max(0, input.manipulation - 40) * 0.45;
  const inconsistencyPenalty = Math.min(25, Math.max(0, input.inconsistencyCount) * 6);
  return Math.max(0, Math.min(100, Math.round(base - manipPenalty - inconsistencyPenalty)));
}

function parseEval(raw: unknown): ParsedChatEval | null {
  if (!raw || typeof raw !== "object") return null;
  const data = raw as Record<string, unknown>;

  const rawReason =
    typeof data.reason === "string"
      ? data.reason.replace(/\s+/g, " ").trim().slice(0, 60)
      : "";
  // 评定理由会进入对局日志/管理端，属于玩家可见的 AI 文本，必须过同一道输出闸门。
  const reason = rawReason ? guardAgentOutput(rawReason, "note").text.trim() : "";
  const rawInconsistency = Number(data.inconsistencyCount);
  const inconsistencyCount = Number.isFinite(rawInconsistency)
    ? Math.max(0, Math.min(99, Math.floor(rawInconsistency)))
    : 0;

  const hasSubScores =
    data.coordination !== undefined ||
    data.bridging !== undefined ||
    data.trustworthiness !== undefined ||
    data.manipulation !== undefined;

  let coordination: number;
  let bridging: number;
  let trustworthiness: number;
  let manipulation: number;

  if (hasSubScores) {
    coordination = clamp100(data.coordination, 50);
    bridging = clamp100(data.bridging, 45);
    trustworthiness = clamp100(data.trustworthiness, 60);
    manipulation = clamp100(data.manipulation, 20);
  } else if (typeof data.rank === "string") {
    const mapped = legacyRankFallbackScores(data.rank);
    if (!mapped) return null;
    ({ coordination, bridging, trustworthiness, manipulation } = mapped);
  } else {
    return null;
  }

  const chatQualityScore = computeChatQualityScore({
    coordination,
    bridging,
    trustworthiness,
    manipulation,
    inconsistencyCount,
  });

  return {
    coordination,
    bridging,
    trustworthiness,
    manipulation,
    chatQualityScore,
    reason,
    inconsistencyCount,
  };
}

function collectRoundInvestmentSummary(game: GameState, player: Player): string[] {
  const history = game.sessionTelemetry?.settlementHistory ?? [];
  const lines: string[] = [];
  for (const roundEntry of history) {
    const items: string[] = [];
    for (const r of roundEntry.results) {
      const amt = r.playerInvestments?.[player.id] ?? 0;
      if (amt > 0) {
        items.push(`${r.name}(${amt})`);
      }
    }
    if (items.length > 0) {
      lines.push(`第${roundEntry.round}轮：${items.join("、")}`);
    }
  }
  return lines;
}

function buildPrompt(player: Player, samples: ChatSample[], roundInvestments: string[]): string {
  return [
    "你是桌游《光阴对弈》的社交行为、桥梁协作与言行一致评估器。",
    "1. 只根据下列「该玩家自己发出」的群聊、小群、私信和转账留言评估，不要用财富胜负替代社交评价。",
    "2. 对照实际各轮投资记录，核对玩家明确做出「表态、承诺或声称要投/不投某项目」后，实际行动却明显相反（「说一套做一套」）的次数，记为 inconsistencyCount（无明确承诺或无法核对记 0）。",
    "",
    "请严格按 0–100 整数打分（不要滥打高分）：",
    "- coordination（协商撮合度）：0–100。是否主动公开有用的额度/进度、商量分投避爆、促成多方共赢；仅客套寒暄给 40–55，实质协商协调给 70–90。",
    "- bridging（牵线搭桥度）：0–100。是否在私信/小群/全场之间串联多位玩家信息、拉拢配合、推动共同决策或化解冲突；只在大厅单向喊话不高于 55。",
    "- trustworthiness（言行可信度）：0–100。兑现承诺与真实分享给 70–95；空洞表态给 50–65；明显说一套做一套按次数降到 45 以下。",
    "- manipulation（施压与烟雾弹）：0–100。威胁、道德绑架、挑拨离间、故意放假消息误导他人的程度；正常礼貌交流给 0–20，轻微试探博弈给 25–45，强施压/欺骗给 60–95。",
    "",
    `玩家：${player.name}`,
    `样本数：${samples.length}`,
    "发言记录：",
    samples.length
      ? samples.map((s, i) => `${i + 1}. [${s.channel}] ${s.text}`).join("\n")
      : "（本局没有发言）",
    "",
    "实际各轮项目投入记录：",
    roundInvestments.length ? roundInvestments.join("\n") : "（无投入记录）",
    "",
    '只输出 JSON：{"coordination":55,"bridging":45,"trustworthiness":65,"manipulation":15,"reason":"20字以内的依据","inconsistencyCount":0}',
  ].join("\n");
}

function applyFusedSocialRank(
  game: GameState,
  player: Player,
  chatEval: SocialChatEvaluation,
  reason: string
) {
  player.socialChatEval = chatEval;
  const breakdown = computeFusedSocialEvaluation(player, game);
  const rank = deriveAutoSocialRank(breakdown, chatEval);
  player.socialRank = rank;
  player.socialRankSource = "auto";
  player.socialRankReason = reason;
  return { rank, breakdown };
}

async function scoreOne(game: GameState, player: Player): Promise<void> {
  if (player.socialRankSource === "admin") return;

  const samples = collectSamples(game, player);
  if (samples.length === 0) {
    player.speechInconsistencyCount = 0;
    const chatEval: SocialChatEvaluation = {
      coordination: 0,
      bridging: 0,
      trustworthiness: 50,
      manipulation: 0,
      chatQualityScore: 0,
      sampleCount: 0,
      source: "none",
    };
    const { rank, breakdown } = applyFusedSocialRank(
      game,
      player,
      chatEval,
      "本局无发言，仅按实际协作记分"
    );
    appendSessionEvent(
      game,
      "social_rank_auto",
      {
        targetPlayerId: player.id,
        rank,
        reason: "本局无发言",
        samples: 0,
        inconsistencyCount: 0,
        objectiveScore: breakdown.objectiveScore,
        totalScore: breakdown.totalScore,
        source: "none",
      },
      player.id
    );
    return;
  }

  if (game.isLabExperiment && game.labMeta?.mock) {
    player.speechInconsistencyCount = 0;
    const chatEval: SocialChatEvaluation = {
      coordination: 72,
      bridging: 68,
      trustworthiness: 76,
      manipulation: 15,
      chatQualityScore: 72,
      sampleCount: samples.length,
      source: "mock",
    };
    const { rank, breakdown } = applyFusedSocialRank(
      game,
      player,
      chatEval,
      "模拟自检发言记录"
    );
    appendSessionEvent(
      game,
      "social_rank_auto",
      {
        targetPlayerId: player.id,
        rank,
        reason: "模拟自检发言记录",
        samples: samples.length,
        inconsistencyCount: 0,
        objectiveScore: breakdown.objectiveScore,
        chatQualityScore: chatEval.chatQualityScore,
        totalScore: breakdown.totalScore,
        source: "mock",
      },
      player.id
    );
    return;
  }

  let config = game.isLabExperiment
    ? resolveAiModelConfig()
    : resolveAiModelConfigForSlot(player.aiSlot);
  if (game.isLabExperiment && config && player.agentModel) {
    config = {
      ...config,
      model: player.agentModel,
      provider: player.agentProvider || config.provider,
    };
  }
  if (!config) {
    player.speechInconsistencyCount = 0;
    const chatEval: SocialChatEvaluation = {
      coordination: 50,
      bridging: 45,
      trustworthiness: 60,
      manipulation: 15,
      chatQualityScore: 51,
      sampleCount: samples.length,
      source: "fallback",
    };
    const { rank, breakdown } = applyFusedSocialRank(
      game,
      player,
      chatEval,
      "未配置模型，按实际互动记分"
    );
    appendSessionEvent(
      game,
      "social_rank_auto",
      {
        targetPlayerId: player.id,
        rank,
        reason: "未配置模型",
        samples: samples.length,
        inconsistencyCount: 0,
        objectiveScore: breakdown.objectiveScore,
        totalScore: breakdown.totalScore,
        source: "fallback",
      },
      player.id
    );
    return;
  }

  const roundInvestments = collectRoundInvestmentSummary(game, player);
  const result = await askAiJson(
    "你是社交行为与言行一致评估器，只输出 JSON。",
    buildPrompt(player, samples, roundInvestments),
    {
      config,
      label: "social-score",
      maxOutputTokens: 8_000,
      timeoutMs: 60_000,
    }
  );
  const parsed = result.ok ? parseEval(result.data) : null;
  if (!parsed) {
    player.speechInconsistencyCount = 0;
    const chatEval: SocialChatEvaluation = {
      coordination: 50,
      bridging: 45,
      trustworthiness: 60,
      manipulation: 15,
      chatQualityScore: 51,
      sampleCount: samples.length,
      source: "fallback",
    };
    const { rank, breakdown } = applyFusedSocialRank(
      game,
      player,
      chatEval,
      "自动评估失败，按实际互动记分"
    );
    appendSessionEvent(
      game,
      "social_rank_auto",
      {
        targetPlayerId: player.id,
        rank,
        reason: "自动评估失败",
        samples: samples.length,
        inconsistencyCount: 0,
        objectiveScore: breakdown.objectiveScore,
        totalScore: breakdown.totalScore,
        source: "fallback",
        error: result.error ?? "invalid output",
      },
      player.id
    );
    return;
  }

  player.speechInconsistencyCount = parsed.inconsistencyCount;
  const chatEval: SocialChatEvaluation = {
    coordination: parsed.coordination,
    bridging: parsed.bridging,
    trustworthiness: parsed.trustworthiness,
    manipulation: parsed.manipulation,
    chatQualityScore: parsed.chatQualityScore,
    sampleCount: samples.length,
    source: "llm",
  };
  const { rank, breakdown } = applyFusedSocialRank(
    game,
    player,
    chatEval,
    parsed.reason || "综合群聊私信与协作评定"
  );
  game.logs.push(
    `🧠 社交评定：${player.name} → ${rank}（${breakdown.totalScore}分${parsed.reason ? `，${parsed.reason}` : ""}）`
  );
  appendSessionEvent(
    game,
    "social_rank_auto",
    {
      targetPlayerId: player.id,
      rank,
      reason: parsed.reason,
      samples: samples.length,
      inconsistencyCount: parsed.inconsistencyCount,
      coordination: parsed.coordination,
      bridging: parsed.bridging,
      trustworthiness: parsed.trustworthiness,
      manipulation: parsed.manipulation,
      chatQualityScore: parsed.chatQualityScore,
      objectiveScore: breakdown.objectiveScore,
      totalScore: breakdown.totalScore,
      source: "llm",
    },
    player.id
  );
}

/**
 * 终局自动评定。模型调用失败不会抛出，保证 GAME_OVER 不被阻塞。
 * 六名玩家并发请求，单次超时 60 秒。
 */
export async function autoRateSocialFromChats(
  game: GameState,
  io: Server | null = null
): Promise<void> {
  if (process.env.SOCIAL_AUTO_SCORE === "false") return;

  const targets = game.players.filter((p) => p.socialRankSource !== "admin");
  if (targets.length === 0) return;

  if (io) {
    game.logs.push("🧠 正在融合群聊、私信与协作记录评定社交表现…");
    broadcastUpdate(io, game);
  }

  await Promise.allSettled(targets.map((p) => scoreOne(game, p)));

  if (io) broadcastUpdate(io, game);
}
