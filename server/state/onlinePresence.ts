import { randomUUID } from "node:crypto";
import type { GameState } from "./gameState.js";
import type { EquippedTagView } from "../logic/tagCatalog.js";
import { isAiPlayer } from "../util/isAiPlayer.js";
import {
  getPublicPlayerAccount,
  validateNickname,
  type PublicPlayerAccount,
} from "./playerAuthStore.js";

export type OnlineStatus = "idle" | "waiting" | "playing";

export interface OnlinePlayerView {
  presenceId: string;
  name: string;
  isGuest: boolean;
  status: OnlineStatus;
  roomId?: string;
  equippedTag: EquippedTagView | null;
}

export interface PendingRoomInvite {
  inviteId: string;
  roomId: string;
  fromPresenceId: string;
  fromSocketId: string;
  fromName: string;
  fromIsGuest: boolean;
  fromEquippedTag: EquippedTagView | null;
  toPresenceId: string;
  createdAt: number;
  expiresAt: number;
}

interface PresenceConnection {
  socketId: string;
  accountId?: string;
  guestName?: string;
  guestVisible: boolean;
  subscribed: boolean;
}

export interface PresenceSyncInput {
  socketId: string;
  accountId?: string;
  guestName?: unknown;
  guestVisible?: unknown;
  subscribe?: boolean;
}

export type AccountLookup = (accountId: string) => PublicPlayerAccount | null;

export const INVITE_COOLDOWN_MS = 30_000;
export const INVITE_TTL_MS = 60_000;
const MAX_HUMAN_SEATS = 6;

const STATUS_PRIORITY: Record<OnlineStatus, number> = {
  playing: 3,
  waiting: 2,
  idle: 1,
};

const LIST_SORT_ORDER: Record<OnlineStatus, number> = {
  idle: 0,
  waiting: 1,
  playing: 2,
};

export class OnlinePresenceStore {
  private connections = new Map<string, PresenceConnection>();
  private pendingInvites = new Map<string, PendingRoomInvite>();
  private inviteCooldowns = new Map<string, number>();
  private lookupAccount: AccountLookup;

  constructor(lookupAccount: AccountLookup = getPublicPlayerAccount) {
    this.lookupAccount = lookupAccount;
  }

  clear(): void {
    this.connections.clear();
    this.pendingInvites.clear();
    this.inviteCooldowns.clear();
  }

  syncConnection(input: PresenceSyncInput): {
    ok: boolean;
    message?: string;
    changed: boolean;
    selfVisible: boolean;
  } {
    const prev = this.connections.get(input.socketId);
    const prevKey = prev ? this.snapshotKey(prev) : "";

    const next: PresenceConnection = {
      socketId: input.socketId,
      accountId: input.accountId || undefined,
      guestName: prev?.guestName,
      guestVisible: prev?.guestVisible ?? false,
      subscribed:
        typeof input.subscribe === "boolean"
          ? input.subscribe
          : (prev?.subscribed ?? false),
    };

    if (next.accountId) {
      // 已登录用户不保留游客临时可见状态
      next.guestVisible = false;
      next.guestName = undefined;
    } else {
      if (typeof input.guestName === "string") {
        const trimmed = input.guestName.trim();
        if (trimmed) {
          const check = validateNickname(trimmed);
          if (!check.ok) {
            // 若用户只是静默同步状态且没主动开启可见，忽略非法历史昵称
            if (input.guestVisible === true) {
              return {
                ok: false,
                message: check.message,
                changed: false,
                selfVisible: false,
              };
            }
          } else {
            next.guestName = check.nickname;
          }
        } else {
          next.guestName = undefined;
        }
      }

      if (typeof input.guestVisible === "boolean") {
        if (input.guestVisible && !next.guestName) {
          return {
            ok: false,
            message: "先填一个昵称，才能公开在线",
            changed: false,
            selfVisible: false,
          };
        }
        next.guestVisible = input.guestVisible;
      } else if (prev?.accountId) {
        // 刚从登录态退出成游客，默认恢复隐身
        next.guestVisible = false;
      }
    }

    this.connections.set(input.socketId, next);
    const nextKey = this.snapshotKey(next);
    return {
      ok: true,
      changed: prevKey !== nextKey,
      selfVisible: this.isConnectionVisible(next),
    };
  }

  setSubscribed(socketId: string, subscribed: boolean): void {
    const prev = this.connections.get(socketId);
    if (prev) {
      prev.subscribed = subscribed;
      return;
    }
    this.connections.set(socketId, {
      socketId,
      guestVisible: false,
      subscribed,
    });
  }

  getSubscribedSocketIds(): string[] {
    const out: string[] = [];
    for (const conn of this.connections.values()) {
      if (conn.subscribed) out.push(conn.socketId);
    }
    return out;
  }

  removeSocket(socketId: string): { changed: boolean } {
    const prev = this.connections.get(socketId);
    if (!prev) return { changed: false };
    const wasVisible = this.isConnectionVisible(prev);
    const removedPresenceId = this.presenceIdForConnection(prev);
    this.connections.delete(socketId);

    for (const [id, inv] of this.pendingInvites.entries()) {
      if (inv.fromSocketId === socketId) {
        this.pendingInvites.delete(id);
        continue;
      }
      if (
        inv.toPresenceId === removedPresenceId &&
        this.socketsForPresence(removedPresenceId).length === 0
      ) {
        this.pendingInvites.delete(id);
      }
    }
    return { changed: wasVisible };
  }

  getSnapshotForSocket(
    socketId: string,
    rooms: Record<string, GameState>
  ): {
    players: OnlinePlayerView[];
    selfVisible: boolean;
    selfPresenceId: string | null;
  } {
    const conn = this.connections.get(socketId);
    const selfPresenceId = conn ? this.presenceIdForConnection(conn) : null;
    const selfVisible = conn ? this.isConnectionVisible(conn) : false;
    const allVisible = this.listVisiblePlayers(rooms);
    const players = selfPresenceId
      ? allVisible.filter((p) => p.presenceId !== selfPresenceId)
      : allVisible;
    return { players, selfVisible, selfPresenceId };
  }

  listVisiblePlayers(rooms: Record<string, GameState>): OnlinePlayerView[] {
    const grouped = new Map<
      string,
      { view: OnlinePlayerView; priority: number }
    >();

    for (const conn of this.connections.values()) {
      if (!this.isConnectionVisible(conn)) continue;
      const presenceId = this.presenceIdForConnection(conn);
      const identity = this.resolveIdentity(conn);
      if (!identity) continue;

      const roomState = this.resolveSocketRoomStatus(
        conn.socketId,
        conn.accountId,
        rooms
      );
      const priority = STATUS_PRIORITY[roomState.status];
      const existing = grouped.get(presenceId);
      if (!existing || priority > existing.priority) {
        grouped.set(presenceId, {
          priority,
          view: {
            presenceId,
            name: identity.name,
            isGuest: identity.isGuest,
            status: roomState.status,
            ...(roomState.roomId ? { roomId: roomState.roomId } : {}),
            equippedTag: identity.equippedTag,
          },
        });
      }
    }

    return [...grouped.values()]
      .map((entry) => entry.view)
      .sort((a, b) => {
        const sDiff = LIST_SORT_ORDER[a.status] - LIST_SORT_ORDER[b.status];
        if (sDiff !== 0) return sDiff;
        if (a.isGuest !== b.isGuest) return a.isGuest ? 1 : -1;
        return a.name.localeCompare(b.name, "zh-CN");
      });
  }

  createRoomInvite(input: {
    fromSocketId: string;
    fromRoomId: string | undefined;
    targetPresenceId: string;
    rooms: Record<string, GameState>;
    now?: number;
  }):
    | {
        ok: true;
        invite: PendingRoomInvite;
        targetSocketIds: string[];
        cooldownUntil: number;
      }
    | { ok: false; message: string } {
    const now = input.now ?? Date.now();
    this.pruneExpired(now);

    const roomId = input.fromRoomId;
    const game = roomId ? input.rooms[roomId] : undefined;
    if (!game) {
      return { ok: false, message: "请先进入或创建一个房间" };
    }
    if (game.phase !== "ROOM_WAITING") {
      return { ok: false, message: "对局已开始，无法再邀请新玩家" };
    }
    const inviterSeat = game.players.find(
      (p) => !isAiPlayer(p) && p.socketId === input.fromSocketId && p.connected
    );
    if (!inviterSeat) {
      return { ok: false, message: "未找到你的房间座位" };
    }
    const humanCount = game.players.filter((p) => !isAiPlayer(p)).length;
    if (humanCount >= MAX_HUMAN_SEATS) {
      return { ok: false, message: "房间满 6 人了" };
    }

    const fromConn = this.connections.get(input.fromSocketId);
    const fromPresenceId = fromConn
      ? this.presenceIdForConnection(fromConn)
      : `socket:${input.fromSocketId}`;
    if (input.targetPresenceId === fromPresenceId) {
      return { ok: false, message: "不能邀请自己" };
    }

    const visiblePlayers = this.listVisiblePlayers(input.rooms);
    const target = visiblePlayers.find(
      (p) => p.presenceId === input.targetPresenceId
    );
    if (!target) {
      return { ok: false, message: "对方已下线或隐身" };
    }
    if (target.status === "playing") {
      return { ok: false, message: "对方正在打局中" };
    }
    if (target.status === "waiting" && target.roomId === game.roomId) {
      return { ok: false, message: "对方已在这个房间里" };
    }

    const cooldownKey = `${fromPresenceId}->${target.presenceId}`;
    const lastSentAt = this.inviteCooldowns.get(cooldownKey);
    if (lastSentAt != null && now - lastSentAt < INVITE_COOLDOWN_MS) {
      const remainSec = Math.max(
        1,
        Math.ceil((INVITE_COOLDOWN_MS - (now - lastSentAt)) / 1000)
      );
      return { ok: false, message: `${remainSec} 秒后再邀` };
    }

    const targetSocketIds = this.socketsForPresence(target.presenceId);
    if (targetSocketIds.length === 0) {
      return { ok: false, message: "对方暂不在线" };
    }

    const fromAccount = fromConn?.accountId
      ? this.lookupAccount(fromConn.accountId)
      : null;
    const fromIsGuest = !fromAccount;
    const fromName = inviterSeat.name || fromAccount?.nickname || "玩家";
    const fromEquippedTag =
      inviterSeat.equippedTag ?? fromAccount?.equippedTag ?? null;

    const invite: PendingRoomInvite = {
      inviteId: randomUUID(),
      roomId: game.roomId,
      fromPresenceId,
      fromSocketId: input.fromSocketId,
      fromName,
      fromIsGuest,
      fromEquippedTag,
      toPresenceId: target.presenceId,
      createdAt: now,
      expiresAt: now + INVITE_TTL_MS,
    };

    this.pendingInvites.set(invite.inviteId, invite);
    this.inviteCooldowns.set(cooldownKey, now);

    return {
      ok: true,
      invite,
      targetSocketIds,
      cooldownUntil: now + INVITE_COOLDOWN_MS,
    };
  }

  resolveRoomInvite(input: {
    inviteId: string;
    responderSocketId: string;
    accept: boolean;
    rooms: Record<string, GameState>;
    now?: number;
  }):
    | {
        ok: true;
        accepted: boolean;
        invite: PendingRoomInvite;
        responderName: string;
      }
    | { ok: false; message: string } {
    const now = input.now ?? Date.now();
    this.pruneExpired(now);

    const invite = this.pendingInvites.get(input.inviteId);
    if (!invite) {
      return { ok: false, message: "邀请已失效或已过期" };
    }

    const responderConn = this.connections.get(input.responderSocketId);
    const responderPresenceId = responderConn
      ? this.presenceIdForConnection(responderConn)
      : `guest:${input.responderSocketId}`;
    if (responderPresenceId !== invite.toPresenceId) {
      return { ok: false, message: "该邀请不属于当前账号" };
    }

    this.pendingInvites.delete(input.inviteId);
    const responderIdentity = responderConn
      ? this.resolveIdentity(responderConn)
      : null;
    const responderName = responderIdentity?.name ?? "对方";

    if (!input.accept) {
      return { ok: true, accepted: false, invite, responderName };
    }

    const game = input.rooms[invite.roomId];
    if (!game) {
      return { ok: false, message: "房间已解散" };
    }
    if (game.phase !== "ROOM_WAITING") {
      return { ok: false, message: "房间已开局，来晚了一步" };
    }
    const humans = game.players.filter((p) => !isAiPlayer(p));
    if (humans.length >= MAX_HUMAN_SEATS) {
      return { ok: false, message: "房间人数已满" };
    }
    const alreadyInTarget = game.players.some(
      (p) =>
        !isAiPlayer(p) &&
        p.connected &&
        (p.socketId === input.responderSocketId ||
          (responderConn?.accountId && p.accountId === responderConn.accountId))
    );
    if (alreadyInTarget) {
      return { ok: false, message: "你已在这个房间里" };
    }

    return { ok: true, accepted: true, invite, responderName };
  }

  private pruneExpired(now: number): void {
    for (const [id, inv] of this.pendingInvites.entries()) {
      if (now >= inv.expiresAt) {
        this.pendingInvites.delete(id);
      }
    }
    for (const [key, sentAt] of this.inviteCooldowns.entries()) {
      if (now - sentAt >= INVITE_COOLDOWN_MS) {
        this.inviteCooldowns.delete(key);
      }
    }
  }

  private presenceIdForConnection(conn: PresenceConnection): string {
    return conn.accountId ? `acc:${conn.accountId}` : `guest:${conn.socketId}`;
  }

  private snapshotKey(conn: PresenceConnection): string {
    const visible = this.isConnectionVisible(conn);
    const identity = this.resolveIdentity(conn);
    return JSON.stringify({
      id: this.presenceIdForConnection(conn),
      visible,
      name: identity?.name ?? "",
      tag: identity?.equippedTag?.id ?? "",
      tier: identity?.equippedTag?.tier ?? 0,
    });
  }

  private isConnectionVisible(conn: PresenceConnection): boolean {
    if (conn.accountId) {
      const acc = this.lookupAccount(conn.accountId);
      return Boolean(acc && acc.onlineDiscoverable);
    }
    return Boolean(conn.guestVisible && conn.guestName);
  }

  private resolveIdentity(
    conn: PresenceConnection
  ): {
    name: string;
    isGuest: boolean;
    equippedTag: EquippedTagView | null;
  } | null {
    if (conn.accountId) {
      const acc = this.lookupAccount(conn.accountId);
      if (!acc) return null;
      return {
        name: acc.nickname || acc.username,
        isGuest: false,
        equippedTag: acc.equippedTag ?? null,
      };
    }
    if (!conn.guestName) return null;
    return {
      name: conn.guestName,
      isGuest: true,
      equippedTag: null,
    };
  }

  private socketsForPresence(presenceId: string): string[] {
    const out: string[] = [];
    for (const conn of this.connections.values()) {
      if (this.presenceIdForConnection(conn) === presenceId) {
        out.push(conn.socketId);
      }
    }
    return out;
  }

  private resolveSocketRoomStatus(
    socketId: string,
    accountId: string | undefined,
    rooms: Record<string, GameState>
  ): { status: OnlineStatus; roomId?: string } {
    for (const game of Object.values(rooms)) {
      if (game.isLabExperiment) continue;
      const seat = game.players.find(
        (p) =>
          !isAiPlayer(p) &&
          p.connected &&
          (p.socketId === socketId || (accountId && p.accountId === accountId))
      );
      if (!seat) continue;
      if (game.phase === "ROOM_WAITING") {
        return { status: "waiting", roomId: game.roomId };
      }
      return { status: "playing" };
    }
    return { status: "idle" };
  }
}

export const onlinePresence = new OnlinePresenceStore();
