/**
 * 终局社交评定：采用「整桌上下文全景语义评估」。
 *
 * - 将按轮次整理的整桌公开群聊、小群对话、私信/转账留言、针对性道具与每轮实际项目投入/结果
 *   一并交由大模型自由理解语境（合作、协商、假情报、诈唬、背刺、双面操盘等），不设固定词表；
 * - 全桌 6 人同盘横向比对，单次调用完成；「攻心设局」属于高段位社交，不扣社交影响力（influence），
 *   并将真诚共赢（goodwill）与攻心设局（scheming）分离；
 * - 管理员已手动评定的玩家跳过；
 * - 模型不可用 / 某玩家无发言时平滑降级为客观互动分，不阻塞终局。
 */
import type { Server } from "socket.io";
import type { GameState, Player, SocialChatEvaluation } from "../state/gameState.js";
import { askAiJson } from "./llmClient.js";
import { resolveAiModelConfig, resolveAiModelConfigForSlot, type AiModelConfig } from "./aiConfig.js";
import { appendSessionEvent } from "../state/sessionTelemetry.js";
import { broadcastUpdate } from "../network/broadcast.js";
import { GROUP_CHAT_ENABLED } from "../config/playerChatFeatures.js";
import { guardAgentOutput } from "./aiSafety.js";
import {
  computeFusedSocialEvaluation,
  deriveAutoSocialRank,
} from "../logic/socialTelemetry.js";

export type SocialRank = "A" | "B" | "C" | "D" | "E";

interface TimelineEntry {
  timestamp: number;
  priority: number; // 1=小群/私信/转账/对抗，2=公开群聊
  text: string;
}

export interface TableSemanticPlayerEval {
  playerId: string;
  influence: number;
  goodwill: number;
  scheming: number;
  chatQualityScore: number;
  reason: string;
  inconsistencyCount: number;
}

const MAX_TRANSCRIPT_LINES = 120;
const MAX_LINE_CHARS = 140;

function clamp100(n: unknown, fallback = 50): number {
  const v = Number(n);
  if (!Number.isFinite(v)) return fallback;
  return Math.max(0, Math.min(100, Math.round(v)));
}

function cleanText(raw: unknown): string {
  return String(raw ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_LINE_CHARS);
}

/** 统计每个玩家的实际发言条数（不依赖模型） */
function countPlayerSpeechSamples(game: GameState): Map<string, number> {
  const counts = new Map<string, number>();
  for (const p of game.players) counts.set(p.id, 0);

  if (GROUP_CHAT_ENABLED) {
    for (const m of game.groupMessages ?? []) {
      if (!String(m.text ?? "").trim()) continue;
      if (counts.has(m.fromId)) counts.set(m.fromId, (counts.get(m.fromId) ?? 0) + 1);
    }
  }
  for (const tx of game.transactions ?? []) {
    if (!String(tx.note ?? "").trim()) continue;
    if (counts.has(tx.fromId)) counts.set(tx.fromId, (counts.get(tx.fromId) ?? 0) + 1);
  }
  for (const dm of game.labDirectMessages ?? []) {
    if (!String(dm.text ?? "").trim()) continue;
    if (counts.has(dm.fromId)) counts.set(dm.fromId, (counts.get(dm.fromId) ?? 0) + 1);
  }
  return counts;
}

function buildRoundResolver(game: GameState): (ts: number) => number {
  const roundTimes: Array<{ round: number; start: number }> = [];
  for (const ev of game.sessionTelemetry?.events ?? []) {
    if (ev.type === "phase_changed" && typeof ev.globalRound === "number") {
      const existing = roundTimes.find((r) => r.round === ev.globalRound);
      if (!existing || ev.timestamp < existing.start) {
        if (existing) existing.start = ev.timestamp;
        else roundTimes.push({ round: ev.globalRound, start: ev.timestamp });
      }
    }
  }
  roundTimes.sort((a, b) => a.start - b.start);
  return (ts: number) => {
    if (roundTimes.length === 0) return 0;
    let matched = roundTimes[0]!.round;
    for (const r of roundTimes) {
      if (ts >= r.start) matched = r.round;
      else break;
    }
    return matched;
  };
}

/** 构建供大模型通读的整桌上下文对话与行动记录（含轮次、频道、私聊、转账、针对性道具与各轮实际投资） */
export function buildTableContextTranscript(game: GameState): {
  transcriptLines: string[];
  investmentLines: string[];
} {
  const playerNameById = new Map(game.players.map((p) => [p.id, p.name]));
  const roundOf = buildRoundResolver(game);
  const groupMeta = new Map(
    (game.chatGroups ?? []).map((g) => {
      const memberNames = (g.memberIds ?? [])
        .map((id) => playerNameById.get(id) ?? id)
        .join("、");
      return [
        g.id,
        {
          kind: g.kind,
          label: g.kind === "public" ? "全场" : `小群·${g.name}(${memberNames})`,
        },
      ];
    })
  );

  const entries: TimelineEntry[] = [];

  if (GROUP_CHAT_ENABLED) {
    for (const m of game.groupMessages ?? []) {
      const text = cleanText(m.text);
      if (!text) continue;
      const meta = groupMeta.get(m.groupId);
      const isCustom = meta
        ? meta.kind === "custom"
        : m.groupId !== "public" && !m.groupId.startsWith("pub");
      const r = roundOf(m.timestamp);
      const prefix = r > 0 ? `[第${r}轮]` : "";
      const speaker = playerNameById.get(m.fromId) ?? m.fromName ?? m.fromId;
      entries.push({
        timestamp: m.timestamp || 0,
        priority: isCustom ? 1 : 2,
        text: `${prefix}[${meta?.label ?? (isCustom ? "小群" : "全场")}] ${speaker}：${text}`,
      });
    }
  }

  for (const tx of game.transactions ?? []) {
    const note = cleanText(tx.note);
    if (!note && tx.amount <= 0) continue;
    const fromName = playerNameById.get(tx.fromId) ?? tx.fromName ?? tx.fromId;
    const toName = playerNameById.get(tx.toId) ?? tx.toName ?? tx.toId;
    const r = roundOf(tx.timestamp);
    const prefix = r > 0 ? `[第${r}轮]` : "";
    if (tx.amount === 0) {
      entries.push({
        timestamp: tx.timestamp || 0,
        priority: 1,
        text: `${prefix}[私信 ${fromName}→${toName}] ${note}`,
      });
    } else {
      const statusTag = tx.status === "accepted" ? "已收" : tx.status === "rejected" ? "拒收" : "待定";
      entries.push({
        timestamp: tx.timestamp || 0,
        priority: 1,
        text: `${prefix}[转账 ${fromName}→${toName} ${tx.amount}(${statusTag})]${note ? ` 留言：${note}` : ""}`,
      });
    }
  }

  for (const dm of game.labDirectMessages ?? []) {
    const text = cleanText(dm.text);
    if (!text) continue;
    const fromName = playerNameById.get(dm.fromId) ?? dm.fromName ?? dm.fromId;
    const toName = playerNameById.get(dm.toId) ?? dm.toName ?? dm.toId;
    const prefix = dm.globalRound > 0 ? `[第${dm.globalRound}轮]` : "";
    entries.push({
      timestamp: dm.timestamp || 0,
      priority: 1,
      text: `${prefix}[私信 ${fromName}→${toName}] ${text}`,
    });
  }

  for (const ev of game.sessionTelemetry?.events ?? []) {
    if (ev.type !== "buff_used" || !ev.playerId) continue;
    const cardId = String(ev.payload?.cardId ?? "");
    const targetId = typeof ev.payload?.targetPlayerId === "string" ? ev.payload.targetPlayerId : "";
    if (!targetId || targetId === ev.playerId) continue;
    const actor = playerNameById.get(ev.playerId) ?? ev.playerId;
    const target = playerNameById.get(targetId) ?? targetId;
    const cardName =
      cardId === "buff_slack"
        ? "摸鱼传染"
        : cardId === "buff_lighter"
          ? "打火机"
          : cardId === "buff_work_rest"
            ? "劳逸结合"
            : cardId;
    const r = typeof ev.globalRound === "number" ? ev.globalRound : roundOf(ev.timestamp);
    entries.push({
      timestamp: ev.timestamp || 0,
      priority: 1,
      text: `${r > 0 ? `[第${r}轮]` : ""}[道具互动] ${actor} 对 ${target} 使用了「${cardName}」`,
    });
  }

  entries.sort((a, b) => a.timestamp - b.timestamp);

  let selected = entries;
  if (entries.length > MAX_TRANSCRIPT_LINES) {
    // 优先保留小群/私信/转账/道具等高信息密度条目，公开群聊均匀抽样补足上限
    const highPriority = entries.filter((e) => e.priority === 1);
    const publicPool = entries.filter((e) => e.priority === 2);
    const keepHigh = highPriority.slice(-Math.min(highPriority.length, 85));
    const roomLeft = Math.max(0, MAX_TRANSCRIPT_LINES - keepHigh.length);
    const sampledPub: TimelineEntry[] = [];
    if (roomLeft > 0 && publicPool.length > 0) {
      const step = publicPool.length / roomLeft;
      for (let i = 0; i < roomLeft; i++) {
        const idx = Math.min(publicPool.length - 1, Math.floor(i * step));
        sampledPub.push(publicPool[idx]!);
      }
    }
    selected = [...keepHigh, ...sampledPub].sort((a, b) => a.timestamp - b.timestamp);
  }

  const investmentLines: string[] = [];
  for (const roundEntry of game.sessionTelemetry?.settlementHistory ?? []) {
    const projParts: string[] = [];
    for (const r of roundEntry.results ?? []) {
      const invs = Object.entries(r.playerInvestments ?? {})
        .filter(([, amt]) => (Number(amt) || 0) > 0)
        .map(([pid, amt]) => `${playerNameById.get(pid) ?? pid}:${amt}`);
      if (invs.length === 0) continue;
      const outcome = r.shortSold
        ? "被做空"
        : r.isExploded
          ? "投爆"
          : r.isCompleted
            ? "完成"
            : "推进";
      projParts.push(`${r.name}(${outcome})[${invs.join(", ")}]`);
    }
    if (projParts.length > 0) {
      investmentLines.push(`第${roundEntry.round}轮：${projParts.join("；")}`);
    }
  }

  return {
    transcriptLines: selected.map((e) => e.text),
    investmentLines,
  };
}

/**
 * 计算融合社交质量分（带善意倾向，用于社会评级 A–E 与善良桥梁评选）：
 * 攻心设局高手另有独立的 influence / socialPresenceScore，不会变成“低社交”。
 */
export function computeChatQualityScore(input: {
  coordination?: number;
  bridging?: number;
  trustworthiness?: number;
  manipulation?: number;
  influence?: number;
  goodwill?: number;
  scheming?: number;
  inconsistencyCount: number;
}): number {
  const inconsistencyPenalty = Math.min(25, Math.max(0, input.inconsistencyCount) * 6);
  if (
    input.influence !== undefined &&
    input.goodwill !== undefined &&
    input.scheming !== undefined
  ) {
    const base = 0.62 * input.goodwill + 0.38 * input.influence;
    const schemingPenalty = Math.max(0, input.scheming - 35) * 0.45;
    return Math.max(0, Math.min(100, Math.round(base - schemingPenalty - inconsistencyPenalty)));
  }

  const coord = input.coordination ?? 50;
  const bridge = input.bridging ?? 45;
  const trust = input.trustworthiness ?? 60;
  const manip = input.manipulation ?? 20;
  const base = 0.38 * coord + 0.34 * bridge + 0.28 * trust;
  const manipPenalty = Math.max(0, manip - 40) * 0.45;
  return Math.max(0, Math.min(100, Math.round(base - manipPenalty - inconsistencyPenalty)));
}

/** 解析整桌全景评估 JSON（按 playerId 或姓名精准对齐） */
export function parseTableSemanticEval(
  raw: unknown,
  players: Player[]
): Map<string, TableSemanticPlayerEval> {
  const out = new Map<string, TableSemanticPlayerEval>();
  if (!raw || typeof raw !== "object") return out;
  const arr = (raw as { players?: unknown }).players;
  if (!Array.isArray(arr)) return out;

  const byId = new Map(players.map((p) => [p.id, p]));
  const byName = new Map(players.map((p) => [p.name.trim(), p]));

  for (const item of arr) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const pidRaw = typeof row.playerId === "string" ? row.playerId.trim() : "";
    const nameRaw = typeof row.playerName === "string"
      ? row.playerName.trim()
      : typeof row.name === "string"
        ? row.name.trim()
        : "";
    const matched = byId.get(pidRaw) ?? byName.get(pidRaw) ?? byName.get(nameRaw);
    if (!matched || out.has(matched.id)) continue;

    const influence = clamp100(row.influence, 50);
    const goodwill = clamp100(row.goodwill, 50);
    const scheming = clamp100(row.scheming, 20);
    const rawInconsistency = Number(row.inconsistencyCount);
    const inconsistencyCount = Number.isFinite(rawInconsistency)
      ? Math.max(0, Math.min(99, Math.floor(rawInconsistency)))
      : 0;
    const rawReason =
      typeof row.reason === "string"
        ? row.reason.replace(/\s+/g, " ").trim().slice(0, 60)
        : "";
    const reason = rawReason ? guardAgentOutput(rawReason, "note").text.trim() : "";
    const chatQualityScore = computeChatQualityScore({
      influence,
      goodwill,
      scheming,
      inconsistencyCount,
    });

    out.set(matched.id, {
      playerId: matched.id,
      influence,
      goodwill,
      scheming,
      chatQualityScore,
      reason,
      inconsistencyCount,
    });
  }
  return out;
}

function buildTablePrompt(
  players: Player[],
  transcriptLines: string[],
  investmentLines: string[]
): string {
  const roster = players
    .map((p) => `- playerId="${p.id}" | 名字="${p.name}"`)
    .join("\n");

  return [
    "你是桌游《光阴对弈》的整桌社交博弈语义评估器。",
    "请结合整局上下文（公开群聊、小群、私信、转账、道具针对以及每轮实际项目投入与结局），自由理解每位玩家的真实社交博弈行为，不要死板套用词表或胜负排行。",
    "",
    "评估准则（重要）：",
    "1. 在博弈桌游里，「骗人/诈唬/放烟雾弹/反间计/声东击西/假结盟真背刺」也是高段位社交手段！",
    "2. 因此请把「社交影响力（influence）」和「社交风格方向（goodwill vs scheming）」分开独立打分，千万不要因为某人爱骗人就把他的 influence 打低：",
    "   - influence（0–100）：用沟通、组局或话术撬动牌局、左右他人决策的强度。无论是真诚带飞还是连环忽悠，只要积极参与互动并影响牌局就高；极少发言或纯自言自语刷屏则低。",
    "   - goodwill（0–100）：真诚共赢、公开真实情报、帮队友挡刀/补位、说到做到的程度。",
    "   - scheming（0–100）：攻心设局的强度——放假消息误导、诈唬吓退对手、在两个群说反话、口头答应却反手坑人、道德施压或挑拨。",
    "   - 双面操盘（笑面虎）允许 goodwill 和 scheming 同时较高（例如对盟友真诚、对对手下套）。",
    "3. inconsistencyCount：玩家明确表态/承诺后，实际行动明显相反（「说一套做一套」）的次数，无明显承诺记 0。",
    "4. 对于完全没有发言记录的玩家，influence/goodwill/scheming 可给 0（reason 写「本局无发言」）。",
    "",
    "本桌玩家名单（必须原样返回 playerId）：",
    roster,
    "",
    "整桌按时间顺序的对话与互动记录：",
    transcriptLines.length ? transcriptLines.join("\n") : "（本局无对话记录）",
    "",
    "各轮实际项目投入与结局（核对言行是否一致、是否成功误导或共赢）：",
    investmentLines.length ? investmentLines.join("\n") : "（无投入记录）",
    "",
    '只输出严格 JSON：{"players":[{"playerId":"...","influence":60,"goodwill":70,"scheming":20,"inconsistencyCount":0,"reason":"20字以内语义依据"}]}',
  ].join("\n");
}

function resolveTableEvaluatorConfig(players: Player[]): AiModelConfig | null {
  const shared = resolveAiModelConfig();
  if (shared) return shared;
  for (const p of players) {
    const slotCfg = resolveAiModelConfigForSlot(p.aiSlot);
    if (slotCfg) return slotCfg;
  }
  for (let slot = 1; slot <= 5; slot++) {
    const cfg = resolveAiModelConfigForSlot(slot);
    if (cfg) return cfg;
  }
  return null;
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

function assignNoSpeechPlayer(game: GameState, player: Player) {
  player.speechInconsistencyCount = 0;
  const chatEval: SocialChatEvaluation = {
    coordination: 0,
    bridging: 0,
    trustworthiness: 50,
    manipulation: 0,
    chatQualityScore: 0,
    influence: 0,
    goodwill: 0,
    scheming: 0,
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
      socialPresenceScore: breakdown.socialPresenceScore ?? 0,
      source: "none",
    },
    player.id
  );
}

function assignFallbackPlayer(
  game: GameState,
  player: Player,
  sampleCount: number,
  reason: string,
  error?: string
) {
  player.speechInconsistencyCount = 0;
  const chatEval: SocialChatEvaluation = {
    coordination: 50,
    bridging: 45,
    trustworthiness: 60,
    manipulation: 15,
    chatQualityScore: 51,
    influence: 50,
    goodwill: 50,
    scheming: 15,
    sampleCount,
    source: "fallback",
  };
  const { rank, breakdown } = applyFusedSocialRank(game, player, chatEval, reason);
  appendSessionEvent(
    game,
    "social_rank_auto",
    {
      targetPlayerId: player.id,
      rank,
      reason,
      samples: sampleCount,
      inconsistencyCount: 0,
      objectiveScore: breakdown.objectiveScore,
      totalScore: breakdown.totalScore,
      socialPresenceScore: breakdown.socialPresenceScore ?? 0,
      source: "fallback",
      ...(error ? { error } : {}),
    },
    player.id
  );
}

/**
 * 终局自动评定（整桌上下文全景语义评估）。
 * 模型调用失败不会抛出，保证 GAME_OVER 不被阻塞。
 */
export async function autoRateSocialFromChats(
  game: GameState,
  io: Server | null = null
): Promise<void> {
  if (process.env.SOCIAL_AUTO_SCORE === "false") return;

  const targets = game.players.filter((p) => p.socialRankSource !== "admin");
  if (targets.length === 0) return;

  const sampleCounts = countPlayerSpeechSamples(game);
  const speakingTargets = targets.filter((p) => (sampleCounts.get(p.id) ?? 0) > 0);
  const silentTargets = targets.filter((p) => (sampleCounts.get(p.id) ?? 0) === 0);

  for (const p of silentTargets) {
    assignNoSpeechPlayer(game, p);
  }
  if (speakingTargets.length === 0) {
    if (io) broadcastUpdate(io, game);
    return;
  }

  if (game.isLabExperiment && game.labMeta?.mock) {
    for (const p of speakingTargets) {
      const sampleCount = sampleCounts.get(p.id) ?? 0;
      p.speechInconsistencyCount = 0;
      const chatEval: SocialChatEvaluation = {
        coordination: 72,
        bridging: 68,
        trustworthiness: 76,
        manipulation: 15,
        chatQualityScore: 72,
        influence: 74,
        goodwill: 72,
        scheming: 20,
        sampleCount,
        source: "mock",
      };
      const { rank, breakdown } = applyFusedSocialRank(
        game,
        p,
        chatEval,
        "模拟自检发言记录"
      );
      appendSessionEvent(
        game,
        "social_rank_auto",
        {
          targetPlayerId: p.id,
          rank,
          reason: "模拟自检发言记录",
          samples: sampleCount,
          inconsistencyCount: 0,
          objectiveScore: breakdown.objectiveScore,
          chatQualityScore: chatEval.chatQualityScore,
          totalScore: breakdown.totalScore,
          socialPresenceScore: breakdown.socialPresenceScore ?? 0,
          source: "mock",
        },
        p.id
      );
    }
    if (io) broadcastUpdate(io, game);
    return;
  }

  const config = resolveTableEvaluatorConfig(game.players);
  if (!config) {
    for (const p of speakingTargets) {
      assignFallbackPlayer(
        game,
        p,
        sampleCounts.get(p.id) ?? 0,
        "未配置模型，按实际互动记分"
      );
    }
    if (io) broadcastUpdate(io, game);
    return;
  }

  if (io) {
    game.logs.push("🧠 正在通读整桌群聊、私信与行动记录评定社交表现…");
    broadcastUpdate(io, game);
  }

  const { transcriptLines, investmentLines } = buildTableContextTranscript(game);
  const result = await askAiJson(
    "你是桌游社交博弈整桌上下文评估器，只输出合法 JSON。",
    buildTablePrompt(game.players, transcriptLines, investmentLines),
    {
      config,
      label: "social-table-score",
      maxOutputTokens: 8_000,
      timeoutMs: 75_000,
    }
  );

  const parsedMap = result.ok ? parseTableSemanticEval(result.data, speakingTargets) : new Map();

  for (const p of speakingTargets) {
    const sampleCount = sampleCounts.get(p.id) ?? 0;
    const ev = parsedMap.get(p.id);
    if (!ev) {
      assignFallbackPlayer(
        game,
        p,
        sampleCount,
        "整桌语义评估缺省，按实际互动记分",
        result.error
      );
      continue;
    }

    p.speechInconsistencyCount = ev.inconsistencyCount;
    const chatEval: SocialChatEvaluation = {
      coordination: ev.goodwill,
      bridging: ev.influence,
      trustworthiness: Math.max(0, Math.min(100, 90 - ev.inconsistencyCount * 15 - Math.round(ev.scheming * 0.2))),
      manipulation: ev.scheming,
      chatQualityScore: ev.chatQualityScore,
      influence: ev.influence,
      goodwill: ev.goodwill,
      scheming: ev.scheming,
      sampleCount,
      source: "llm",
    };
    const { rank, breakdown } = applyFusedSocialRank(
      game,
      p,
      chatEval,
      ev.reason || "整桌上下文语义评定"
    );
    game.logs.push(
      `🧠 社交评定：${p.name} → ${rank}（存在感${breakdown.socialPresenceScore ?? breakdown.totalScore}${ev.reason ? `，${ev.reason}` : ""}）`
    );
    appendSessionEvent(
      game,
      "social_rank_auto",
      {
        targetPlayerId: p.id,
        rank,
        reason: ev.reason,
        samples: sampleCount,
        inconsistencyCount: ev.inconsistencyCount,
        influence: ev.influence,
        goodwill: ev.goodwill,
        scheming: ev.scheming,
        chatQualityScore: ev.chatQualityScore,
        objectiveScore: breakdown.objectiveScore,
        totalScore: breakdown.totalScore,
        socialPresenceScore: breakdown.socialPresenceScore ?? 0,
        source: "llm",
      },
      p.id
    );
  }

  if (io) broadcastUpdate(io, game);
}
