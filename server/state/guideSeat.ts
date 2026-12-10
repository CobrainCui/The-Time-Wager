import { randomBytes, timingSafeEqual } from "node:crypto";
import type { GameState, GuideSeat } from "./gameState.js";

export const GUIDE_MAX_NAME_LENGTH = 16;

export function issueGuideToken(): string {
  return randomBytes(24).toString("base64url");
}

export function guideTokenMatches(expected: string, provided: unknown): boolean {
  if (typeof provided !== "string" || !provided) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(provided);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function guideOfSocket(game: GameState, socketId: string): GuideSeat | undefined {
  const guide = game.guide;
  if (!guide || !guide.connected || guide.socketId !== socketId) return undefined;
  return guide;
}

export function isGuideSocket(game: GameState, socketId: string): boolean {
  return Boolean(guideOfSocket(game, socketId));
}

export type TakeGuideResult =
  | { ok: true; guide: GuideSeat; reconnected: boolean }
  | { ok: false; message: string };

/**
 * 占用讲解席（D2）：
 * - 一局只能一个；
 * - 同名 + 重连票据可以接回（断线重连自动回讲解席）；
 * - 已被别人占用时拒绝，先到的成功。
 */
export function takeGuideSeat(
  game: GameState,
  input: { name: string; socketId: string; reconnectToken?: string; guideId?: string }
): TakeGuideResult {
  const name = String(input.name ?? "").trim().slice(0, GUIDE_MAX_NAME_LENGTH);
  if (!name) return { ok: false, message: "请填写讲解员昵称" };
  const existing = game.guide;
  if (existing) {
    const sameSeat =
      existing.name === name ||
      (typeof input.guideId === "string" && input.guideId === existing.id);
    const tokenOk = guideTokenMatches(existing.reconnectToken ?? "", input.reconnectToken);
    // 必须持有本机票据，否则同名的人能趁讲解员掉线抢走讲解席
    if (sameSeat && tokenOk) {
      existing.name = name;
      existing.socketId = input.socketId;
      existing.connected = true;
      if (!existing.reconnectToken) existing.reconnectToken = issueGuideToken();
      // 旧设备被顶替：调用方负责通知旧 socket
      return { ok: true, guide: existing, reconnected: true };
    }
    return {
      ok: false,
      message: existing.connected
        ? `讲解席已被「${existing.name}」占用`
        : `讲解席保留给「${existing.name}」，请用原来的浏览器接回`,
    };
  }
  const guide: GuideSeat = {
    // 讲解员 ID 一律服务端生成，避免客户端伪造成某个玩家的 ID
    id: `guide_${randomBytes(6).toString("hex")}`,
    name,
    socketId: input.socketId,
    reconnectToken: issueGuideToken(),
    connected: true,
    joinedAt: Date.now(),
  };
  game.guide = guide;
  return { ok: true, guide, reconnected: false };
}

/** 起立回玩家座位 / 退出讲解席（仅开局前） */
export function releaseGuideSeat(game: GameState, socketId: string): boolean {
  const guide = guideOfSocket(game, socketId);
  if (!guide) return false;
  game.guide = undefined;
  return true;
}

/** 断线时保留讲解席，只标离线，等待重连 */
export function markGuideOffline(game: GameState, socketId: string): boolean {
  const guide = guideOfSocket(game, socketId);
  if (!guide) return false;
  guide.connected = false;
  guide.socketId = undefined;
  return true;
}

/** 广播给全房的讲解员公开信息 */
export function guidePublicView(game: GameState): {
  id: string;
  name: string;
  connected: boolean;
} | null {
  if (!game.guide) return null;
  return {
    id: game.guide.id,
    name: game.guide.name,
    connected: game.guide.connected,
  };
}
