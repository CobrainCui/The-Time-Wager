import { randomInt } from "node:crypto";
import type { GameState } from "../state/gameState.js";
import { maskForbiddenText } from "../logic/forbiddenText.js";

/**
 * 产品版 AI 随机网名池（二字、三字为主）。
 * 后续只需直接替换或扩充本数组，即可热更新全服 AI 昵称风格；
 * 注意避免出现「AI / 机器人」等泄露身份的词。
 */
export const AI_NICKNAME_POOL: readonly string[] = [
  "林晚",
  "周野",
  "顾言",
  "苏禾",
  "陈默",
  "江遥",
  "橘子汽",
  "冰美式",
  "烤冷面",
  "脆脆鲨",
  "半糖冰",
  "热豆浆",
  "慢半拍",
  "躺平鱼",
  "发呆猫",
  "溜达鸭",
  "林深",
  "知夏",
  "南风",
  "北屿",
  "清晏",
  "星野",
  "听雨",
  "拾光",
  "稳一手",
  "小机灵",
  "再想想",
  "猜不透",
];

function isCleanCandidate(raw: string): boolean {
  const trimmed = raw.replace(/[\x00-\x1f\x7f]/g, "").trim();
  if (!trimmed) return false;
  if (/^AI\d*$/i.test(trimmed) || trimmed.includes("🤖")) return false;
  return maskForbiddenText(trimmed) === trimmed;
}

export function uniqueAiName(game: GameState, base: string): string {
  const trimmed = base.replace(/[\x00-\x1f\x7f]/g, "").trim().slice(0, 20) || "牌友";
  if (!game.players.some((p) => p.name === trimmed)) return trimmed;
  for (let i = 2; i <= 99; i++) {
    const candidate = `${trimmed}${i}`;
    if (!game.players.some((p) => p.name === candidate)) return candidate;
  }
  return `${trimmed}${Date.now().toString(36).slice(-4)}`;
}

export function pickRandomAiName(
  game: GameState,
  options?: {
    explicitName?: string;
    pool?: readonly string[];
    rng?: () => number;
  }
): string {
  const explicit = options?.explicitName?.trim();
  if (explicit) {
    return uniqueAiName(game, explicit);
  }

  const taken = new Set(game.players.map((p) => p.name.trim()));
  const sourcePool = options?.pool ?? AI_NICKNAME_POOL;
  const cleanPool = sourcePool
    .map((n) => n.trim())
    .filter((n) => n.length > 0 && isCleanCandidate(n));
  const candidates = cleanPool.filter((n) => !taken.has(n));

  const chooseIndex = (len: number): number => {
    if (len <= 1) return 0;
    if (options?.rng) {
      const r = options.rng();
      const clamped = Number.isFinite(r) ? Math.min(0.999999999, Math.max(0, r)) : 0;
      return Math.floor(clamped * len);
    }
    return randomInt(len);
  };

  if (candidates.length > 0) {
    return candidates[chooseIndex(candidates.length)];
  }
  if (cleanPool.length > 0) {
    return uniqueAiName(game, cleanPool[chooseIndex(cleanPool.length)]);
  }
  return uniqueAiName(game, "牌友");
}
