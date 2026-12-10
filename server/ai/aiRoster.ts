import { randomBytes } from "node:crypto";
import { STARTING_WEALTH } from "../config/startingWealth.js";
import type { GameState, Player } from "../state/gameState.js";
import { syncEnergyAfterRosterChange } from "../logic/energySchedule.js";
import { syncChatGroupsOnRosterChange } from "../logic/chatGroups.js";
import { isAiPlayer } from "../util/isAiPlayer.js";
import { AI_BOT_ENABLED } from "../config/features.js";
import {
  AI_CONFIG,
  MAX_AI_PLAYER_SLOTS,
  resolveAiModelConfigForPlayer,
  resolveAiModelConfigForSlot,
  resolveProductDefaultSeatModels,
  validateModelForConfig,
} from "./aiConfig.js";
import {
  aiPersonaCatalog,
  normalizeDifficulty,
  type AiDifficulty,
  type AiPersonaKey,
} from "./aiPersona.js";
import { pickRandomAiName } from "./aiNamePool.js";

export interface AddAiOptions {
  /** @deprecated 产品版不再预设人格；保留字段仅用于兼容旧调用 */
  persona?: AiPersonaKey | string;
  difficulty?: AiDifficulty | string;
  /** 指定展示名（仍需唯一） */
  name?: string;
  /** 指定该座位使用的模型 ID（沿用服务端已配置的密钥） */
  model?: string;
  /** 为硅基流动共享密钥自动按座位分配不同厂商模型 */
  diverseModels?: boolean;
}

export function countAiPlayers(game: GameState): number {
  return game.players.filter((p) => isAiPlayer(p)).length;
}

export function countHumanPlayers(game: GameState): number {
  return game.players.filter((p) => !isAiPlayer(p) && p.connected).length;
}

function uniquePlayerId(game: GameState): string {
  for (let i = 0; i < 20; i++) {
    // 与 Socket.IO 的玩家 ID 同为 20 字符 base64url，避免从 ID 形态看出是不是 AI
    const id = randomBytes(15).toString("base64url");
    if (!game.players.some((p) => p.id === id)) return id;
  }
  return randomBytes(18).toString("base64url");
}

function nextAiSlot(game: GameState): number {
  const used = new Set(
    game.players
      .filter((p) => isAiPlayer(p) && typeof p.aiSlot === "number")
      .map((p) => p.aiSlot as number)
  );
  for (let slot = 1; slot <= MAX_AI_PLAYER_SLOTS; slot++) {
    if (!used.has(slot)) return slot;
  }
  return (countAiPlayers(game) % MAX_AI_PLAYER_SLOTS) + 1;
}

function aiModelLabelForPlayer(slot: number, modelOverride?: string): string {
  const cfg = resolveAiModelConfigForPlayer({ aiSlot: slot, aiModelOverride: modelOverride });
  return cfg ? `${cfg.provider}:${cfg.model}` : "未配置模型";
}

/**
 * 计算「这个座位实际会用哪个模型覆盖」：
 * 共享硅基流动 Key 时按座位轮换默认阵容（保证 5 个 AI 来自不同厂商），
 * 否则用座位自己的配置。导出给自检脚本复用，避免脚本与真实分配逻辑脱节。
 */
export function resolveRequestedModelOverride(slot: number, options: AddAiOptions): string | undefined {
  const explicit = options.model?.trim();
  if (explicit) return explicit.slice(0, 120);
  if (options.diverseModels === false) return undefined;
  const base = resolveAiModelConfigForSlot(slot);
  if (!base || base.source !== "shared") return undefined;
  const looksSiliconFlow =
    /siliconflow/i.test(base.provider) || /siliconflow\./i.test(base.baseURL ?? "");
  if (!looksSiliconFlow) return undefined;
  const defaults = resolveProductDefaultSeatModels();
  return defaults[(slot - 1) % defaults.length];
}

function newAiPlayer(
  id: string,
  name: string,
  difficulty: AiDifficulty,
  slot: number,
  modelOverride?: string
): Player {
  return {
    id,
    name,
    socketId: undefined,
    connected: true,
    ready: false,
    energy: 15,
    wealth: STARTING_WEALTH,
    rank: 0,
    investment: {},
    longTerm: {},
    riskGains: {},
    inventory: [],
    usedCards: [],
    activeBuffs: [],
    buffRoundNotes: [],
    slackedBy: [],
    coffeePurchasesThisRound: 0,
    totalEnergyConsumed: 0,
    wealthHistory: [STARTING_WEALTH],
    investedRiskEnergy: 0,
    investedLongEnergy: 0,
    investedShortEnergy: 0,
    socialRank: null,
    isAI: true,
    aiDifficulty: difficulty,
    aiSlot: slot,
    ...(modelOverride ? { aiModelOverride: modelOverride } : {}),
    aiModelLabel: aiModelLabelForPlayer(slot, modelOverride),
  };
}

export type AddAiResult =
  | { ok: true; player: Player }
  | { ok: false; error: string };

/**
 * 添加一名 AI 玩家。产品约束：
 * - 房间最多 6 人；
 * - 最多 5 名 AI，至少给真人留 1 个座位；
 * - 阶段进行中只允许加入未满的房间（由调用方决定是否允许）。
 */
export function addAiPlayer(game: GameState, options: AddAiOptions = {}): AddAiResult {
  if (!AI_BOT_ENABLED) return { ok: false, error: "AI 玩家功能已关闭" };
  if (game.phase === "GAME_OVER" || game.phase === "COMMUNITY_NAMING") {
    return { ok: false, error: "本局已结束，不能加入 AI" };
  }
  // 开局后加座会改变精力桌与排名奖档位，破坏规则一致性；只允许等待房/教程加入。
  if (game.phase !== "ROOM_WAITING" && game.phase !== "TUTORIAL") {
    return { ok: false, error: "本局已开始，不能中途加入 AI；请等下一局" };
  }
  if (game.players.length >= 6) return { ok: false, error: "房间已满（最多 6 人）" };
  if (countAiPlayers(game) >= AI_CONFIG.maxAiPerRoom) {
    return { ok: false, error: `AI 玩家已达上限（${AI_CONFIG.maxAiPerRoom} 名）` };
  }

  const difficulty = normalizeDifficulty(options.difficulty);
  const slot = nextAiSlot(game);
  const slotBaseCfg = resolveAiModelConfigForSlot(slot);
  if (AI_CONFIG.strictAgent && !slotBaseCfg) {
    return {
      ok: false,
      error:
        `严格 Agent 模式：AI 座位 ${slot} 未配置可用模型。` +
        `请在 server/.env 填写 AI_PLAYER_${slot}_API_KEY（或共享 AI_API_KEY）并重启。`,
    };
  }
  const name = pickRandomAiName(game, { explicitName: options.name });
  const id = uniquePlayerId(game);
  const modelOverride = resolveRequestedModelOverride(slot, options);
  if (modelOverride) {
    const modelErr = validateModelForConfig(modelOverride, slotBaseCfg);
    if (modelErr) return { ok: false, error: modelErr };
  }

  const player = newAiPlayer(id, name, difficulty, slot, modelOverride);
  game.players.push(player);
  syncEnergyAfterRosterChange(game, player);
  syncChatGroupsOnRosterChange(game);
  game.logs.push(
    `🤖 AI 玩家「${name}」加入（自由发挥 · ${difficulty} · 座位${slot}${modelOverride ? ` · ${modelOverride.split("/").pop()}` : ""}）`
  );
  return { ok: true, player };
}

/** 管理员在网页端动态切换某名在座 AI 使用的模型（沿用服务端密钥）。 */
export function setAiPlayerModel(
  game: GameState,
  playerId: string,
  rawModel: string
): { ok: true; player: Player } | { ok: false; error: string } {
  const player = game.players.find((p) => p.id === playerId && isAiPlayer(p));
  if (!player) return { ok: false, error: "找不到该 AI 玩家" };
  const cleaned = String(rawModel ?? "").trim().slice(0, 120);
  if (cleaned && /[\s\r\n<>]/.test(cleaned)) {
    return { ok: false, error: "模型名称包含非法空白或字符" };
  }
  const slot = player.aiSlot ?? 1;
  const baseCfg = resolveAiModelConfigForSlot(slot);
  if (cleaned) {
    const modelErr = validateModelForConfig(cleaned, baseCfg);
    if (modelErr) return { ok: false, error: modelErr };
  }
  const nextCfg = resolveAiModelConfigForPlayer({
    aiSlot: slot,
    aiModelOverride: cleaned || undefined,
  });
  if (!nextCfg) {
    return { ok: false, error: `座位 ${slot} 未配置可用模型密钥` };
  }
  player.aiModelOverride = cleaned || undefined;
  player.aiModelLabel = `${nextCfg.provider}:${nextCfg.model}`;
  if (game.aiFailures?.[player.id]) {
    delete game.aiFailures[player.id];
  }
  game.logs.push(`🧠 管理员将 AI「${player.name}」模型切换为 ${nextCfg.model}`);
  return { ok: true, player };
}

export function removeAiPlayer(game: GameState, playerId: string): boolean {
  const index = game.players.findIndex((p) => p.id === playerId && isAiPlayer(p));
  if (index < 0) return false;
  const [removed] = game.players.splice(index, 1);
  game.readyPlayers.delete(removed.id);
  game.phaseFinished.delete(removed.id);
  if (game.aiFailures) delete game.aiFailures[removed.id];
  syncEnergyAfterRosterChange(game);
  syncChatGroupsOnRosterChange(game);
  game.logs.push(`🤖 AI 玩家「${removed.name}」已离开`);
  return true;
}

export type RenameAiResult =
  | { ok: true; player: Player; oldName: string; newName: string }
  | { ok: false; error: string };

/** 在等待房中给指定 AI 更换名字：支持重新随机抽取或自定义昵称 */
export function renameAiPlayer(
  game: GameState,
  playerId: string,
  options: { mode: "reroll" | "custom"; name?: string }
): RenameAiResult {
  if (game.phase !== "ROOM_WAITING") {
    return { ok: false, error: "对局已开始，不能修改 AI 名字" };
  }
  const player = game.players.find((p) => p.id === playerId && isAiPlayer(p));
  if (!player) {
    return { ok: false, error: "找不到该 AI 玩家" };
  }

  const oldName = player.name;
  let newName = oldName;

  if (options.mode === "reroll") {
    newName = pickRandomAiName(game);
  } else {
    // 自定义名字只做基础清理，只拦截「与本局其他玩家重名」；与旧名相同视为未改动
    const cleaned = String(options.name ?? "")
      .replace(/[\u200B-\u200D\uFEFF\u0000-\u001F\u007F]/g, "")
      .trim();
    if (cleaned.length < 1 || cleaned.length > 12) {
      return { ok: false, error: "名字需为 1–12 个字符" };
    }
    if (cleaned === oldName) {
      return { ok: true, player, oldName, newName: oldName };
    }
    if (game.players.some((p) => p.id !== player.id && p.name === cleaned)) {
      return { ok: false, error: "房间内已有同名玩家，请换一个名字" };
    }
    newName = cleaned;
  }

  if (newName !== oldName) {
    player.name = newName;
    game.logs.push(`✏️ 房主将 AI「${oldName}」改名为「${newName}」`);
  }
  return { ok: true, player, oldName, newName };
}

/**
 * 自动补位：默认补到 6 人。返回实际新增数量。
 * `humanReserved` 为 1 时，最多补到「6 - 1 = 5」名 AI。
 */
export function fillAiPlayers(
  game: GameState,
  target = AI_CONFIG.autoFillTarget,
  options: AddAiOptions = {}
): number {
  const desired = Math.max(2, Math.min(6, Math.floor(target)));
  let added = 0;
  while (game.players.length < desired) {
    const result = addAiPlayer(game, options);
    if (!result.ok) break;
    added += 1;
  }
  return added;
}

/** 给管理端用的目录：人格 + 难度 + 当前 AI 列表。产品版默认自由发挥。 */
export function aiRosterSummary(game: GameState) {
  return {
    enabled: AI_BOT_ENABLED,
    maxPerRoom: AI_CONFIG.maxAiPerRoom,
    freeform: true,
    /** 仅旧局 / 显式指定人格时使用 */
    personas: aiPersonaCatalog(),
    difficulties: ["easy", "normal", "hard"] as const,
    players: game.players
      .filter((p) => isAiPlayer(p))
      .map((p) => ({
        id: p.id,
        name: p.name,
        persona: p.aiPersona ?? null,
        freeform: !p.aiPersona,
        difficulty: p.aiDifficulty ?? "normal",
        slot: p.aiSlot ?? null,
        /** 该座位实际使用的模型；未配置 Key 时显示「未配置模型」 */
        model: p.aiModelLabel ?? "本地策略",
        modelOverride: p.aiModelOverride ?? null,
        wealth: p.wealth,
        ready: p.ready,
      })),
  };
}
