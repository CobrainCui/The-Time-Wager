import type { AiDifficulty } from "../ai/aiPersona.js";
import type { EquippedTagView } from "../logic/tagCatalog.js";
import { maskForbiddenText } from "../logic/forbiddenText.js";
import { isAiPlayer } from "../util/isAiPlayer.js";
import type { GameState, Player, RoomRecruitment } from "./gameState.js";

export const RECRUIT_TAG_GROUPS = [
  {
    key: "skill",
    label: "水平档位",
    multi: false,
    tags: ["萌新教学", "休闲娱乐", "进阶博弈", "硬核心理战"] as const,
  },
  {
    key: "composition",
    label: "房间构成",
    multi: false,
    tags: ["纯真人局", "缺人补 AI"] as const,
  },
  {
    key: "pace",
    label: "节奏氛围",
    multi: true,
    tags: ["人齐秒开", "爱聊天来", "慢思细算"] as const,
  },
] as const;

export const RECRUIT_TAGS = [
  "萌新教学",
  "休闲娱乐",
  "进阶博弈",
  "硬核心理战",
  "纯真人局",
  "缺人补 AI",
  "人齐秒开",
  "爱聊天来",
  "慢思细算",
] as const;

export const RECRUIT_MAX_TAGS = 5;
export const RECRUIT_MESSAGE_MAX = 24;
export const RECRUIT_TTL_MS = 15 * 60_000;
export const RECRUIT_SUMMON_COOLDOWN_MS = 3 * 60_000;
const MAX_HUMAN_SEATS = 6;
const MIN_TARGET_SEATS = 4;

const TAG_TO_GROUP = new Map<string, { key: string; multi: boolean }>();
for (const group of RECRUIT_TAG_GROUPS) {
  for (const tag of group.tags) {
    TAG_TO_GROUP.set(tag, { key: group.key, multi: group.multi });
  }
}

export interface PublicRecruitRoomView {
  roomId: string;
  message: string;
  tags: string[];
  publisherName: string;
  publisherEquippedTag: EquippedTagView | null;
  humanCount: number;
  aiCount: number;
  aiDifficulty: AiDifficulty;
  targetSeats: number;
  missingSeats: number;
  publishedAt: number;
  expiresAt: number;
}

export function sanitizeRecruitTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seenTags = new Set<string>();
  const usedSingleGroups = new Set<string>();
  for (const val of raw) {
    if (typeof val !== "string") continue;
    const tag = val.trim();
    const group = TAG_TO_GROUP.get(tag);
    if (!group || seenTags.has(tag)) continue;
    if (!group.multi && usedSingleGroups.has(group.key)) continue;
    seenTags.add(tag);
    if (!group.multi) usedSingleGroups.add(group.key);
    out.push(tag);
    if (out.length >= RECRUIT_MAX_TAGS) break;
  }
  return out;
}

export function sanitizeRecruitMessage(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const singleLine = raw
    .replace(/[\r\n\u0000-\u001F\u007F-\u009F]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const capped = Array.from(singleLine).slice(0, RECRUIT_MESSAGE_MAX).join("");
  return maskForbiddenText(capped).trim();
}

function resolveTargetSeats(game: GameState): number {
  const humans = game.players.filter((p) => !isAiPlayer(p)).length;
  return Math.max(
    Math.max(MIN_TARGET_SEATS, humans),
    Math.min(MAX_HUMAN_SEATS, game.targetSeats ?? MAX_HUMAN_SEATS)
  );
}

export function canManageRoomRecruitment(
  game: GameState,
  player: Player | undefined
): { ok: true } | { ok: false; message: string } {
  if (game.isLabExperiment) {
    return { ok: false, message: "实验室房间不支持公开招人" };
  }
  if (game.phase !== "ROOM_WAITING") {
    return { ok: false, message: "对局已经开始，无法调整招人公告" };
  }
  if (!player || isAiPlayer(player) || !player.connected) {
    return { ok: false, message: "未找到你的在线座位" };
  }
  if (!player.accountId) {
    return { ok: false, message: "登录后即可发布公开招人公告，防止垃圾信息刷屏" };
  }
  if (game.ownerOnlyInvite && game.roomOwnerId && game.roomOwnerId !== player.id) {
    return { ok: false, message: "房主已开启「仅房主可邀」，当前仅房主可管理招人公告" };
  }
  return { ok: true };
}

export function publishRoomRecruitment(
  game: GameState,
  player: Player | undefined,
  input: { message?: unknown; tags?: unknown },
  now = Date.now()
): { ok: true; recruitment: RoomRecruitment } | { ok: false; message: string } {
  const perm = canManageRoomRecruitment(game, player);
  if (!perm.ok) return perm;

  const humans = game.players.filter((p) => !isAiPlayer(p)).length;
  const targetSeats = resolveTargetSeats(game);
  if (humans >= MAX_HUMAN_SEATS || humans >= targetSeats) {
    return { ok: false, message: "当前房间真人座位已满" };
  }

  const tags = sanitizeRecruitTags(input?.tags);
  const message = sanitizeRecruitMessage(input?.message);
  if (tags.length === 0 && message.length === 0) {
    return { ok: false, message: "请至少选 1 个标签或写一句简短招呼" };
  }

  const prevSummonAt = game.recruitment?.lastSummonAt;
  const recruitment: RoomRecruitment = {
    message,
    tags,
    publisherPlayerId: player!.id,
    publisherAccountId: player!.accountId!,
    publisherName: player!.name,
    publisherEquippedTag: player!.equippedTag ?? null,
    publishedAt: now,
    expiresAt: now + RECRUIT_TTL_MS,
    ...(prevSummonAt != null ? { lastSummonAt: prevSummonAt } : {}),
  };
  game.recruitment = recruitment;
  return { ok: true, recruitment };
}

export function closeRoomRecruitment(
  game: GameState,
  player: Player | undefined
): { ok: true } | { ok: false; message: string } {
  const perm = canManageRoomRecruitment(game, player);
  if (!perm.ok) return perm;
  delete game.recruitment;
  return { ok: true };
}

export function clearRoomRecruitment(game: GameState): boolean {
  if (!game.recruitment) return false;
  delete game.recruitment;
  return true;
}

export function reconcileRoomRecruitment(
  game: GameState,
  now = Date.now()
): boolean {
  if (!game.recruitment) return false;
  const humans = game.players.filter((p) => !isAiPlayer(p));
  const connectedHumans = humans.filter((p) => p.connected).length;
  const targetSeats = resolveTargetSeats(game);

  const shouldClear =
    Boolean(game.isLabExperiment) ||
    game.phase !== "ROOM_WAITING" ||
    now >= game.recruitment.expiresAt ||
    humans.length >= MAX_HUMAN_SEATS ||
    humans.length >= targetSeats ||
    connectedHumans === 0;

  if (shouldClear) {
    delete game.recruitment;
    return true;
  }
  return false;
}

export function toPublicRecruitRoomView(
  game: GameState,
  now = Date.now()
): PublicRecruitRoomView | null {
  if (!game.recruitment) return null;
  if (reconcileRoomRecruitment(game, now) || !game.recruitment) return null;
  const humans = game.players.filter((p) => !isAiPlayer(p)).length;
  const aiCount = game.players.filter((p) => isAiPlayer(p)).length;
  const targetSeats = resolveTargetSeats(game);
  const aiDifficulty: AiDifficulty =
    game.aiDifficulty === "easy" || game.aiDifficulty === "hard"
      ? game.aiDifficulty
      : "normal";
  return {
    roomId: game.roomId,
    message: game.recruitment.message,
    tags: [...game.recruitment.tags],
    publisherName: game.recruitment.publisherName,
    publisherEquippedTag: game.recruitment.publisherEquippedTag,
    humanCount: humans,
    aiCount,
    aiDifficulty,
    targetSeats,
    missingSeats: Math.max(0, targetSeats - humans),
    publishedAt: game.recruitment.publishedAt,
    expiresAt: game.recruitment.expiresAt,
  };
}

export function listPublicRecruitingRooms(
  rooms: Record<string, GameState>,
  now = Date.now()
): PublicRecruitRoomView[] {
  const out: PublicRecruitRoomView[] = [];
  for (const game of Object.values(rooms)) {
    const view = toPublicRecruitRoomView(game, now);
    if (view) out.push(view);
  }
  out.sort((a, b) => b.publishedAt - a.publishedAt);
  return out;
}

export function sweepExpiredRoomRecruitments(
  rooms: Record<string, GameState>,
  now = Date.now()
): boolean {
  let changed = false;
  for (const game of Object.values(rooms)) {
    if (reconcileRoomRecruitment(game, now)) {
      changed = true;
    }
  }
  return changed;
}

export function checkSummonCooldown(
  game: GameState,
  now = Date.now()
): { ok: true } | { ok: false; remainSec: number; message: string } {
  const lastAt = game.recruitment?.lastSummonAt;
  if (lastAt == null) return { ok: true };
  const elapsed = now - lastAt;
  if (elapsed >= RECRUIT_SUMMON_COOLDOWN_MS) return { ok: true };
  const remainSec = Math.max(1, Math.ceil((RECRUIT_SUMMON_COOLDOWN_MS - elapsed) / 1000));
  return {
    ok: false,
    remainSec,
    message: `刚召唤过一次啦，请 ${remainSec} 秒后再试`,
  };
}
