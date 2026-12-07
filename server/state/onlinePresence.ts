import { createHmac, randomBytes, randomUUID } from "node:crypto";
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
  inMyRoom: boolean;
  equippedTag: EquippedTagView | null;
}

export interface OutgoingInviteView {
  inviteId: string;
  targetPresenceId: string;
  targetName: string;
  roomId: string;
  expiresAt: number;
}

export interface BlockedSenderView {
  presenceId: string;
  name: string;
}

export interface PendingRoomInvite {
  inviteId: string;
  roomId: string;
  fromPresenceId: string;
  fromIdentityKey: string;
  fromSocketId: string;
  fromIp?: string;
  fromName: string;
  fromIsGuest: boolean;
  fromEquippedTag: EquippedTagView | null;
  toPresenceId: string;
  toIdentityKey: string;
  toName: string;
  humanCount: number;
  aiCount: number;
  targetSeats: number;
  recruitMessage?: string;
  recruitTags?: string[];
  createdAt: number;
  expiresAt: number;
}

export type InviteRevokeReason =
  | "cancelled"
  | "expired"
  | "room_started"
  | "room_dissolved"
  | "room_full"
  | "inviter_left"
  | "account_invalidated"
  | "resolved_elsewhere";

export interface RevokedInviteNotice {
  invite: PendingRoomInvite;
  targetSocketIds: string[];
  inviterSocketIds: string[];
}

interface PresenceConnection {
  socketId: string;
  accountId?: string;
  guestName?: string;
  guestVisible: boolean;
  subscribed: boolean;
  ip?: string;
}

export interface PresenceSyncInput {
  socketId: string;
  accountId?: string;
  guestName?: unknown;
  guestVisible?: unknown;
  subscribe?: boolean;
  ip?: string;
}

export type AccountLookup = (accountId: string) => PublicPlayerAccount | null;

export const INVITE_COOLDOWN_MS = 30_000;
export const DECLINE_COOLDOWN_1_MS = 120_000;
export const DECLINE_COOLDOWN_2_MS = 600_000;
export const DECLINE_DECAY_MS = 30 * 60_000;
export const GUEST_BLOCK_IP_COOLDOWN_MS = 600_000;
export const INVITE_TTL_MS = 60_000;
export const MAX_PENDING_INVITES_PER_RECIPIENT = 3;
export const MAX_PENDING_INVITES_PER_ROOM = 8;
export const MAX_VISIBLE_PLAYERS_SNAPSHOT = 300;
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

interface InternalVisibleEntry {
  presenceId: string;
  identityKey: string;
  name: string;
  isGuest: boolean;
  status: OnlineStatus;
  roomId?: string;
  equippedTag: EquippedTagView | null;
}

export class OnlinePresenceStore {
  private connections = new Map<string, PresenceConnection>();
  private pendingInvites = new Map<string, PendingRoomInvite>();
  /** key -> cooldownUntil timestamp */
  private inviteCooldowns = new Map<string, number>();
  /** key -> recent explicit decline counter */
  private declineCounts = new Map<string, { count: number; updatedAt: number }>();
  /** blockerIdentityKey -> Map<senderIdentityKey, BlockedSenderView & { blockedAt, blockedIp? }> */
  private blockedByIdentity = new Map<
    string,
    Map<string, { presenceId: string; name: string; blockedAt: number; blockedIp?: string }>
  >();
  private publicIdToIdentityKey = new Map<string, string>();
  private idSecret: Buffer;
  private lookupAccount: AccountLookup;

  constructor(lookupAccount: AccountLookup = getPublicPlayerAccount) {
    this.lookupAccount = lookupAccount;
    this.idSecret = randomBytes(32);
  }

  clear(): void {
    this.connections.clear();
    this.pendingInvites.clear();
    this.inviteCooldowns.clear();
    this.declineCounts.clear();
    this.blockedByIdentity.clear();
    this.publicIdToIdentityKey.clear();
  }

  syncConnection(input: PresenceSyncInput): {
    ok: boolean;
    message?: string;
    changed: boolean;
    selfVisible: boolean;
    revoked: RevokedInviteNotice[];
  } {
    const prev = this.connections.get(input.socketId);
    const prevKey = prev ? this.snapshotKey(prev) : "";
    const prevIdentityKey = prev ? this.identityKeyForConnection(prev) : undefined;

    const next: PresenceConnection = {
      socketId: input.socketId,
      accountId: input.accountId || undefined,
      guestName: prev?.guestName,
      guestVisible: prev?.guestVisible ?? false,
      subscribed:
        typeof input.subscribe === "boolean"
          ? input.subscribe
          : (prev?.subscribed ?? false),
      ip: input.ip ?? prev?.ip,
    };

    if (next.accountId) {
      next.guestVisible = false;
      next.guestName = undefined;
    } else {
      if (typeof input.guestName === "string") {
        const trimmed = input.guestName.trim();
        if (trimmed) {
          const check = validateNickname(trimmed);
          if (!check.ok) {
            if (input.guestVisible === true) {
              return {
                ok: false,
                message: check.message,
                changed: false,
                selfVisible: false,
                revoked: [],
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
            message: "先填一个合法昵称，才能公开在线",
            changed: false,
            selfVisible: false,
            revoked: [],
          };
        }
        next.guestVisible = input.guestVisible;
      } else if (prev?.accountId) {
        next.guestVisible = false;
      }
    }

    this.connections.set(input.socketId, next);
    const nextIdentityKey = this.identityKeyForConnection(next);
    this.publicPresenceIdForIdentityKey(nextIdentityKey);

    const revoked: RevokedInviteNotice[] = [];
    if (prevIdentityKey && prevIdentityKey !== nextIdentityKey) {
      for (const [id, inv] of this.pendingInvites.entries()) {
        if (inv.fromSocketId === input.socketId || inv.toIdentityKey === prevIdentityKey) {
          this.pendingInvites.delete(id);
          revoked.push({
            invite: inv,
            targetSocketIds: this.socketsForIdentityKey(inv.toIdentityKey),
            inviterSocketIds: this.socketsForIdentityKey(inv.fromIdentityKey),
          });
        }
      }
    }

    const nextKey = this.snapshotKey(next);
    return {
      ok: true,
      changed: prevKey !== nextKey,
      selfVisible: this.isConnectionVisible(next),
      revoked,
    };
  }

  setSubscribed(socketId: string, subscribed: boolean, ip?: string): void {
    const prev = this.connections.get(socketId);
    if (prev) {
      prev.subscribed = subscribed;
      if (ip) prev.ip = ip;
      return;
    }
    const conn: PresenceConnection = {
      socketId,
      guestVisible: false,
      subscribed,
      ...(ip ? { ip } : {}),
    };
    this.connections.set(socketId, conn);
    this.publicPresenceIdForIdentityKey(this.identityKeyForConnection(conn));
  }

  getSubscribedSocketIds(): string[] {
    const out: string[] = [];
    for (const conn of this.connections.values()) {
      if (conn.subscribed) out.push(conn.socketId);
    }
    return out;
  }

  removeSocket(socketId: string): {
    changed: boolean;
    revoked: RevokedInviteNotice[];
  } {
    const prev = this.connections.get(socketId);
    if (!prev) return { changed: false, revoked: [] };
    const wasVisible = this.isConnectionVisible(prev);
    const removedIdentityKey = this.identityKeyForConnection(prev);
    this.connections.delete(socketId);

    const revoked: RevokedInviteNotice[] = [];
    for (const [id, inv] of this.pendingInvites.entries()) {
      if (inv.fromSocketId === socketId) {
        this.pendingInvites.delete(id);
        revoked.push({
          invite: inv,
          targetSocketIds: this.socketsForIdentityKey(inv.toIdentityKey),
          inviterSocketIds: this.socketsForIdentityKey(inv.fromIdentityKey),
        });
        continue;
      }
      if (
        inv.toIdentityKey === removedIdentityKey &&
        this.socketsForIdentityKey(removedIdentityKey).length === 0
      ) {
        this.pendingInvites.delete(id);
        revoked.push({
          invite: inv,
          targetSocketIds: [],
          inviterSocketIds: this.socketsForIdentityKey(inv.fromIdentityKey),
        });
      }
    }
    return { changed: wasVisible, revoked };
  }

  invalidateAccount(accountId: string): {
    changed: boolean;
    removedSocketIds: string[];
    revoked: RevokedInviteNotice[];
  } {
    const targetIdentityKey = `acc:${accountId}`;
    const removedSocketIds: string[] = [];
    let changed = false;
    for (const [sid, conn] of this.connections.entries()) {
      if (conn.accountId === accountId) {
        if (this.isConnectionVisible(conn)) changed = true;
        removedSocketIds.push(sid);
        this.connections.delete(sid);
      }
    }
    const revoked: RevokedInviteNotice[] = [];
    for (const [id, inv] of this.pendingInvites.entries()) {
      if (inv.fromIdentityKey === targetIdentityKey || inv.toIdentityKey === targetIdentityKey) {
        this.pendingInvites.delete(id);
        revoked.push({
          invite: inv,
          targetSocketIds: this.socketsForIdentityKey(inv.toIdentityKey),
          inviterSocketIds: this.socketsForIdentityKey(inv.fromIdentityKey),
        });
      }
    }
    return { changed, removedSocketIds, revoked };
  }

  getGuestName(socketId: string): string | undefined {
    const conn = this.connections.get(socketId);
    if (!conn || conn.accountId) return undefined;
    return conn.guestName;
  }

  getConnectionIdentity(socketId: string): {
    identityKey: string;
    presenceId: string;
    accountId?: string;
    name?: string;
    isGuest: boolean;
    ip?: string;
  } | null {
    const conn = this.connections.get(socketId);
    if (!conn) return null;
    const identityKey = this.identityKeyForConnection(conn);
    const presenceId = this.publicPresenceIdForIdentityKey(identityKey);
    const resolved = this.resolveIdentity(conn);
    return {
      identityKey,
      presenceId,
      accountId: conn.accountId,
      name: resolved?.name,
      isGuest: !conn.accountId,
      ip: conn.ip,
    };
  }

  getSnapshotForSocket(
    socketId: string,
    rooms: Record<string, GameState>,
    viewerRoomId?: string,
    now = Date.now()
  ): {
    players: OnlinePlayerView[];
    selfVisible: boolean;
    selfPresenceId: string | null;
    cooldowns: Record<string, number>;
    outgoingInvites: OutgoingInviteView[];
    blockedPlayers: BlockedSenderView[];
    invitableCount: number;
    idleCount: number;
  } {
    const conn = this.connections.get(socketId);
    const selfIdentityKey = conn ? this.identityKeyForConnection(conn) : null;
    const selfPresenceId = selfIdentityKey
      ? this.publicPresenceIdForIdentityKey(selfIdentityKey)
      : null;
    const selfVisible = conn ? this.isConnectionVisible(conn) : false;

    const allVisible = this.listVisibleEntries(rooms);
    const others = selfIdentityKey
      ? allVisible.filter((p) => p.identityKey !== selfIdentityKey)
      : allVisible;

    let invitableCount = 0;
    let idleCount = 0;
    const mapped: OnlinePlayerView[] = [];
    for (const p of others) {
      const inMyRoom = Boolean(viewerRoomId && p.status === "waiting" && p.roomId === viewerRoomId);
      if (p.status === "idle") {
        idleCount += 1;
      }
      if (p.status === "idle" || (p.status === "waiting" && !inMyRoom)) {
        invitableCount += 1;
      }
      if (mapped.length < MAX_VISIBLE_PLAYERS_SNAPSHOT) {
        mapped.push({
          presenceId: p.presenceId,
          name: p.name,
          isGuest: p.isGuest,
          status: p.status,
          inMyRoom,
          equippedTag: p.equippedTag,
        });
      }
    }

    const cooldowns: Record<string, number> = {};
    if (selfIdentityKey) {
      for (const p of others) {
        const until = this.effectiveCooldownUntil(
          selfIdentityKey,
          !conn?.accountId ? conn?.ip : undefined,
          p.identityKey,
          now
        );
        if (until > now) {
          cooldowns[p.presenceId] = until;
        }
      }
    }

    const outgoingInvites: OutgoingInviteView[] = [];
    if (selfIdentityKey) {
      for (const inv of this.pendingInvites.values()) {
        if (now >= inv.expiresAt) continue;
        if (inv.fromIdentityKey === selfIdentityKey) {
          outgoingInvites.push({
            inviteId: inv.inviteId,
            targetPresenceId: inv.toPresenceId,
            targetName: inv.toName,
            roomId: inv.roomId,
            expiresAt: inv.expiresAt,
          });
        }
      }
    }

    const blockedPlayers: BlockedSenderView[] = [];
    if (selfIdentityKey) {
      const blockMap = this.blockedByIdentity.get(selfIdentityKey);
      if (blockMap) {
        for (const entry of blockMap.values()) {
          blockedPlayers.push({ presenceId: entry.presenceId, name: entry.name });
        }
      }
    }

    return {
      players: mapped,
      selfVisible,
      selfPresenceId,
      cooldowns,
      outgoingInvites,
      blockedPlayers,
      invitableCount,
      idleCount,
    };
  }

  listVisiblePlayers(
    rooms: Record<string, GameState>,
    viewerRoomId?: string
  ): OnlinePlayerView[] {
    return this.listVisibleEntries(rooms)
      .slice(0, MAX_VISIBLE_PLAYERS_SNAPSHOT)
      .map((p) => ({
        presenceId: p.presenceId,
        name: p.name,
        isGuest: p.isGuest,
        status: p.status,
        inMyRoom: Boolean(viewerRoomId && p.status === "waiting" && p.roomId === viewerRoomId),
        equippedTag: p.equippedTag,
      }));
  }

  canInviteTarget(input: {
    fromSocketId: string;
    targetPresenceId: string;
    rooms: Record<string, GameState>;
    fromRoomId?: string;
    fromIp?: string;
    now?: number;
  }):
    | {
        ok: true;
        target: InternalVisibleEntry;
        fromIdentityKey: string;
        fromPresenceId: string;
        fromIsGuest: boolean;
        fromIp?: string;
        targetSocketIds: string[];
      }
    | { ok: false; message: string } {
    const now = input.now ?? Date.now();
    const fromConn = this.connections.get(input.fromSocketId);
    const fromIdentityKey = fromConn
      ? this.identityKeyForConnection(fromConn)
      : `guest:${input.fromSocketId}`;
    const fromPresenceId = this.publicPresenceIdForIdentityKey(fromIdentityKey);
    const fromIsGuest = !fromConn?.accountId;
    const fromIp = input.fromIp ?? fromConn?.ip;

    const targetIdentityKey = this.publicIdToIdentityKey.get(input.targetPresenceId);
    if (targetIdentityKey === fromIdentityKey || input.targetPresenceId === fromPresenceId) {
      return { ok: false, message: "不能邀请自己" };
    }

    const visibleEntries = this.listVisibleEntries(input.rooms);
    const target = visibleEntries.find((p) => p.presenceId === input.targetPresenceId);
    if (!target) {
      return { ok: false, message: "对方已下线或隐身" };
    }
    if (target.status === "playing") {
      return { ok: false, message: "对方正在打局中" };
    }
    if (input.fromRoomId && target.status === "waiting" && target.roomId === input.fromRoomId) {
      return { ok: false, message: "对方已在这个房间里" };
    }

    if (this.isBlockedBy(target.identityKey, fromIdentityKey)) {
      return { ok: false, message: "对方暂不方便接收邀请" };
    }

    const cooldownUntil = this.effectiveCooldownUntil(
      fromIdentityKey,
      fromIsGuest ? fromIp : undefined,
      target.identityKey,
      now
    );
    if (cooldownUntil > now) {
      const remainSec = Math.max(1, Math.ceil((cooldownUntil - now) / 1000));
      return { ok: false, message: `${remainSec} 秒后再邀` };
    }

    const recipientPending = this.countPendingForRecipient(target.identityKey, now);
    if (recipientPending >= MAX_PENDING_INVITES_PER_RECIPIENT) {
      return { ok: false, message: "对方当前待处理邀请较多，请稍后再试" };
    }

    const targetSocketIds = this.socketsForIdentityKey(target.identityKey);
    if (targetSocketIds.length === 0) {
      return { ok: false, message: "对方暂不在线" };
    }

    return {
      ok: true,
      target,
      fromIdentityKey,
      fromPresenceId,
      fromIsGuest,
      fromIp,
      targetSocketIds,
    };
  }

  createRoomInvite(input: {
    fromSocketId: string;
    fromRoomId: string | undefined;
    targetPresenceId: string;
    rooms: Record<string, GameState>;
    fromIp?: string;
    recruitMessage?: string;
    recruitTags?: string[];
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
    this.sweepExpired(now);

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
    if (game.ownerOnlyInvite && game.roomOwnerId && inviterSeat.id !== game.roomOwnerId) {
      return { ok: false, message: "房主已开启「仅房主可邀请」" };
    }
    const humanCount = game.players.filter((p) => !isAiPlayer(p)).length;
    if (humanCount >= MAX_HUMAN_SEATS) {
      return { ok: false, message: "房间满 6 人了" };
    }

    const targetCheck = this.canInviteTarget({
      fromSocketId: input.fromSocketId,
      targetPresenceId: input.targetPresenceId,
      rooms: input.rooms,
      fromRoomId: game.roomId,
      fromIp: input.fromIp,
      now,
    });
    if (!targetCheck.ok) return targetCheck;

    const { target, fromIdentityKey, fromPresenceId, fromIsGuest, fromIp, targetSocketIds } =
      targetCheck;

    let roomPending = 0;
    for (const inv of this.pendingInvites.values()) {
      if (inv.roomId !== game.roomId) continue;
      if (inv.toIdentityKey === target.identityKey) {
        return { ok: false, message: "已向对方发送过本房间邀请，请等待回应" };
      }
      roomPending += 1;
    }
    if (roomPending >= MAX_PENDING_INVITES_PER_ROOM) {
      return { ok: false, message: "本房间同时发出的待处理邀请已达上限" };
    }

    const fromConn = this.connections.get(input.fromSocketId);
    const fromAccount = fromConn?.accountId ? this.lookupAccount(fromConn.accountId) : null;
    const rawFromName = inviterSeat.name || fromAccount?.nickname || "玩家";
    const nickCheck = validateNickname(rawFromName);
    const fromName = nickCheck.ok ? nickCheck.nickname : "玩家";
    const fromEquippedTag = inviterSeat.equippedTag ?? fromAccount?.equippedTag ?? null;
    const aiCount = game.players.filter((p) => isAiPlayer(p)).length;
    const targetSeats = Math.max(4, Math.min(MAX_HUMAN_SEATS, game.targetSeats ?? MAX_HUMAN_SEATS));

    const invite: PendingRoomInvite = {
      inviteId: randomUUID(),
      roomId: game.roomId,
      fromPresenceId,
      fromIdentityKey,
      fromSocketId: input.fromSocketId,
      ...(fromIp ? { fromIp } : {}),
      fromName,
      fromIsGuest,
      fromEquippedTag,
      toPresenceId: target.presenceId,
      toIdentityKey: target.identityKey,
      toName: target.name,
      humanCount,
      aiCount,
      targetSeats,
      ...(input.recruitMessage ? { recruitMessage: input.recruitMessage } : {}),
      ...(input.recruitTags && input.recruitTags.length > 0
        ? { recruitTags: [...input.recruitTags] }
        : {}),
      createdAt: now,
      expiresAt: now + INVITE_TTL_MS,
    };

    this.pendingInvites.set(invite.inviteId, invite);
    const cooldownUntil = now + INVITE_COOLDOWN_MS;
    this.inviteCooldowns.set(`${fromIdentityKey}->${target.identityKey}`, cooldownUntil);
    if (fromIsGuest && fromIp) {
      this.inviteCooldowns.set(`ip:${fromIp}->${target.identityKey}`, cooldownUntil);
    }

    return {
      ok: true,
      invite,
      targetSocketIds,
      cooldownUntil,
    };
  }

  summonIdlePlayersForRoom(input: {
    fromSocketId: string;
    fromRoomId: string | undefined;
    rooms: Record<string, GameState>;
    fromIp?: string;
    recruitMessage?: string;
    recruitTags?: string[];
    now?: number;
  }):
    | {
        ok: true;
        sent: Array<{ invite: PendingRoomInvite; targetSocketIds: string[] }>;
        skippedCount: number;
      }
    | { ok: false; message: string } {
    const now = input.now ?? Date.now();
    this.sweepExpired(now);

    const roomId = input.fromRoomId;
    const game = roomId ? input.rooms[roomId] : undefined;
    if (!game) {
      return { ok: false, message: "请先进入或创建一个房间" };
    }
    if (game.phase !== "ROOM_WAITING") {
      return { ok: false, message: "对局已开始，无法再召唤玩家" };
    }
    const inviterSeat = game.players.find(
      (p) => !isAiPlayer(p) && p.socketId === input.fromSocketId && p.connected
    );
    if (!inviterSeat) {
      return { ok: false, message: "未找到你的房间座位" };
    }
    if (game.ownerOnlyInvite && game.roomOwnerId && inviterSeat.id !== game.roomOwnerId) {
      return { ok: false, message: "房主已开启「仅房主可邀」" };
    }
    const humanCount = game.players.filter((p) => !isAiPlayer(p)).length;
    if (humanCount >= MAX_HUMAN_SEATS) {
      return { ok: false, message: "房间满 6 人了" };
    }

    const fromConn = this.connections.get(input.fromSocketId);
    const fromIdentityKey = fromConn ? this.identityKeyForConnection(fromConn) : undefined;
    const visible = this.listVisibleEntries(input.rooms);
    const idleTargets = visible.filter(
      (entry) =>
        entry.status === "idle" &&
        entry.roomId !== game.roomId &&
        entry.identityKey !== fromIdentityKey
    );

    const sent: Array<{ invite: PendingRoomInvite; targetSocketIds: string[] }> = [];
    let skippedCount = 0;
    for (const target of idleTargets) {
      const res = this.createRoomInvite({
        fromSocketId: input.fromSocketId,
        fromRoomId: game.roomId,
        targetPresenceId: target.presenceId,
        rooms: input.rooms,
        fromIp: input.fromIp,
        recruitMessage: input.recruitMessage,
        recruitTags: input.recruitTags,
        now,
      });
      if (res.ok) {
        sent.push({ invite: res.invite, targetSocketIds: res.targetSocketIds });
      } else {
        skippedCount += 1;
      }
    }

    return { ok: true, sent, skippedCount };
  }

  peekInviteForResponder(input: {
    inviteId: string;
    responderSocketId: string;
    rooms: Record<string, GameState>;
    now?: number;
  }):
    | { ok: true; invite: PendingRoomInvite; responderName: string }
    | { ok: false; message: string } {
    const now = input.now ?? Date.now();
    const invite = this.pendingInvites.get(input.inviteId);
    if (!invite || now >= invite.expiresAt) {
      if (invite) this.pendingInvites.delete(input.inviteId);
      return { ok: false, message: "邀请已失效或已过期" };
    }

    const responderConn = this.connections.get(input.responderSocketId);
    const responderIdentityKey = responderConn
      ? this.identityKeyForConnection(responderConn)
      : `guest:${input.responderSocketId}`;
    if (responderIdentityKey !== invite.toIdentityKey) {
      return { ok: false, message: "该邀请不属于当前账号" };
    }

    const responderIdentity = responderConn ? this.resolveIdentity(responderConn) : null;
    const responderName = responderIdentity?.name ?? "对方";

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

    return { ok: true, invite, responderName };
  }

  consumeInvite(
    inviteId: string,
    consumedBySocketId: string
  ): {
    invite: PendingRoomInvite | null;
    responderOtherSocketIds: string[];
    inviterSocketIds: string[];
  } {
    const invite = this.pendingInvites.get(inviteId) ?? null;
    if (!invite) {
      return { invite: null, responderOtherSocketIds: [], inviterSocketIds: [] };
    }
    this.pendingInvites.delete(inviteId);
    const responderOtherSocketIds = this.socketsForIdentityKey(invite.toIdentityKey).filter(
      (sid) => sid !== consumedBySocketId
    );
    const inviterSocketIds = this.socketsForIdentityKey(invite.fromIdentityKey);
    return { invite, responderOtherSocketIds, inviterSocketIds };
  }

  declineRoomInvite(input: {
    inviteId: string;
    responderSocketId: string;
    now?: number;
  }):
    | {
        ok: true;
        invite: PendingRoomInvite;
        responderName: string;
        responderOtherSocketIds: string[];
        inviterSocketIds: string[];
        cooldownUntil: number;
      }
    | { ok: false; message: string } {
    const now = input.now ?? Date.now();
    const invite = this.pendingInvites.get(input.inviteId);
    if (!invite || now >= invite.expiresAt) {
      if (invite) this.pendingInvites.delete(input.inviteId);
      return { ok: false, message: "邀请已失效或已过期" };
    }

    const responderConn = this.connections.get(input.responderSocketId);
    const responderIdentityKey = responderConn
      ? this.identityKeyForConnection(responderConn)
      : `guest:${input.responderSocketId}`;
    if (responderIdentityKey !== invite.toIdentityKey) {
      return { ok: false, message: "该邀请不属于当前账号" };
    }

    this.pendingInvites.delete(input.inviteId);
    const responderIdentity = responderConn ? this.resolveIdentity(responderConn) : null;
    const responderName = responderIdentity?.name ?? invite.toName ?? "对方";

    const declineKey = `${invite.fromIdentityKey}->${invite.toIdentityKey}`;
    const prevDecline = this.declineCounts.get(declineKey);
    const prevCount =
      prevDecline && now - prevDecline.updatedAt < DECLINE_DECAY_MS ? prevDecline.count : 0;
    const nextCount = prevCount + 1;
    this.declineCounts.set(declineKey, { count: nextCount, updatedAt: now });

    const duration = nextCount >= 2 ? DECLINE_COOLDOWN_2_MS : DECLINE_COOLDOWN_1_MS;
    const cooldownUntil = now + duration;
    this.inviteCooldowns.set(declineKey, cooldownUntil);
    if (invite.fromIsGuest && invite.fromIp) {
      this.inviteCooldowns.set(`ip:${invite.fromIp}->${invite.toIdentityKey}`, cooldownUntil);
    }

    return {
      ok: true,
      invite,
      responderName,
      responderOtherSocketIds: this.socketsForIdentityKey(invite.toIdentityKey).filter(
        (sid) => sid !== input.responderSocketId
      ),
      inviterSocketIds: this.socketsForIdentityKey(invite.fromIdentityKey),
      cooldownUntil,
    };
  }

  /** Backward-compatible helper used by unit tests or direct single-call consumers */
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
    if (!input.accept) {
      const res = this.declineRoomInvite({
        inviteId: input.inviteId,
        responderSocketId: input.responderSocketId,
        now: input.now,
      });
      if (!res.ok) return res;
      return {
        ok: true,
        accepted: false,
        invite: res.invite,
        responderName: res.responderName,
      };
    }
    const peek = this.peekInviteForResponder({
      inviteId: input.inviteId,
      responderSocketId: input.responderSocketId,
      rooms: input.rooms,
      now: input.now,
    });
    if (!peek.ok) return peek;
    this.consumeInvite(input.inviteId, input.responderSocketId);
    return {
      ok: true,
      accepted: true,
      invite: peek.invite,
      responderName: peek.responderName,
    };
  }

  cancelRoomInvite(input: {
    inviteId: string;
    requesterSocketId: string;
    now?: number;
  }):
    | {
        ok: true;
        invite: PendingRoomInvite;
        targetSocketIds: string[];
        inviterSocketIds: string[];
      }
    | { ok: false; message: string } {
    const now = input.now ?? Date.now();
    const invite = this.pendingInvites.get(input.inviteId);
    if (!invite || now >= invite.expiresAt) {
      if (invite) this.pendingInvites.delete(input.inviteId);
      return { ok: false, message: "该邀请已过期或已处理" };
    }
    const conn = this.connections.get(input.requesterSocketId);
    const requesterIdentityKey = conn
      ? this.identityKeyForConnection(conn)
      : `guest:${input.requesterSocketId}`;
    if (
      invite.fromSocketId !== input.requesterSocketId &&
      invite.fromIdentityKey !== requesterIdentityKey
    ) {
      return { ok: false, message: "只能撤回自己发出的邀请" };
    }
    this.pendingInvites.delete(input.inviteId);
    return {
      ok: true,
      invite,
      targetSocketIds: this.socketsForIdentityKey(invite.toIdentityKey),
      inviterSocketIds: this.socketsForIdentityKey(invite.fromIdentityKey),
    };
  }

  blockSenderByInvite(input: {
    inviteId: string;
    responderSocketId: string;
    now?: number;
  }):
    | {
        ok: true;
        blockedPresenceId: string;
        blockedName: string;
        dismissedInviteIds: string[];
        responderSocketIds: string[];
        inviterSocketIds: string[];
        responderName: string;
        invite: PendingRoomInvite;
      }
    | { ok: false; message: string } {
    const now = input.now ?? Date.now();
    const invite = this.pendingInvites.get(input.inviteId);
    if (!invite) {
      return { ok: false, message: "邀请已失效" };
    }
    const responderConn = this.connections.get(input.responderSocketId);
    const responderIdentityKey = responderConn
      ? this.identityKeyForConnection(responderConn)
      : `guest:${input.responderSocketId}`;
    if (responderIdentityKey !== invite.toIdentityKey) {
      return { ok: false, message: "无权操作该邀请" };
    }

    let blockMap = this.blockedByIdentity.get(responderIdentityKey);
    if (!blockMap) {
      blockMap = new Map();
      this.blockedByIdentity.set(responderIdentityKey, blockMap);
    }
    blockMap.set(invite.fromIdentityKey, {
      presenceId: invite.fromPresenceId,
      name: invite.fromName,
      blockedAt: now,
      ...(invite.fromIsGuest && invite.fromIp ? { blockedIp: invite.fromIp } : {}),
    });

    if (invite.fromIsGuest && invite.fromIp) {
      this.inviteCooldowns.set(
        `ip:${invite.fromIp}->${responderIdentityKey}`,
        now + GUEST_BLOCK_IP_COOLDOWN_MS
      );
    }

    const dismissedInviteIds: string[] = [];
    for (const [id, pending] of this.pendingInvites.entries()) {
      if (
        pending.toIdentityKey === responderIdentityKey &&
        pending.fromIdentityKey === invite.fromIdentityKey
      ) {
        this.pendingInvites.delete(id);
        dismissedInviteIds.push(id);
      }
    }

    const responderIdentity = responderConn ? this.resolveIdentity(responderConn) : null;
    const responderName = responderIdentity?.name ?? invite.toName ?? "对方";

    return {
      ok: true,
      blockedPresenceId: invite.fromPresenceId,
      blockedName: invite.fromName,
      dismissedInviteIds,
      responderSocketIds: this.socketsForIdentityKey(responderIdentityKey),
      inviterSocketIds: this.socketsForIdentityKey(invite.fromIdentityKey),
      responderName,
      invite,
    };
  }

  unblockSender(input: {
    socketId: string;
    targetPresenceId: string;
  }): { ok: boolean; unblockedName?: string } {
    const conn = this.connections.get(input.socketId);
    if (!conn) return { ok: false };
    const selfIdentityKey = this.identityKeyForConnection(conn);
    const blockMap = this.blockedByIdentity.get(selfIdentityKey);
    if (!blockMap) return { ok: false };

    const targetIdentityKey = this.publicIdToIdentityKey.get(input.targetPresenceId);
    if (targetIdentityKey && blockMap.has(targetIdentityKey)) {
      const entry = blockMap.get(targetIdentityKey)!;
      blockMap.delete(targetIdentityKey);
      if (entry.blockedIp) {
        this.inviteCooldowns.delete(`ip:${entry.blockedIp}->${selfIdentityKey}`);
      }
      if (blockMap.size === 0) this.blockedByIdentity.delete(selfIdentityKey);
      return { ok: true, unblockedName: entry.name };
    }

    for (const [senderKey, entry] of blockMap.entries()) {
      if (entry.presenceId === input.targetPresenceId) {
        blockMap.delete(senderKey);
        if (entry.blockedIp) {
          this.inviteCooldowns.delete(`ip:${entry.blockedIp}->${selfIdentityKey}`);
        }
        if (blockMap.size === 0) this.blockedByIdentity.delete(selfIdentityKey);
        return { ok: true, unblockedName: entry.name };
      }
    }
    return { ok: false };
  }

  revokeInvitesForRoom(roomId: string): RevokedInviteNotice[] {
    const revoked: RevokedInviteNotice[] = [];
    for (const [id, inv] of this.pendingInvites.entries()) {
      if (inv.roomId === roomId) {
        this.pendingInvites.delete(id);
        revoked.push({
          invite: inv,
          targetSocketIds: this.socketsForIdentityKey(inv.toIdentityKey),
          inviterSocketIds: this.socketsForIdentityKey(inv.fromIdentityKey),
        });
      }
    }
    return revoked;
  }

  revokeInvitesBySocket(socketId: string): RevokedInviteNotice[] {
    const revoked: RevokedInviteNotice[] = [];
    for (const [id, inv] of this.pendingInvites.entries()) {
      if (inv.fromSocketId === socketId) {
        this.pendingInvites.delete(id);
        revoked.push({
          invite: inv,
          targetSocketIds: this.socketsForIdentityKey(inv.toIdentityKey),
          inviterSocketIds: this.socketsForIdentityKey(inv.fromIdentityKey),
        });
      }
    }
    return revoked;
  }

  sweepExpired(now = Date.now()): RevokedInviteNotice[] {
    const expired: RevokedInviteNotice[] = [];
    for (const [id, inv] of this.pendingInvites.entries()) {
      if (now >= inv.expiresAt) {
        this.pendingInvites.delete(id);
        expired.push({
          invite: inv,
          targetSocketIds: this.socketsForIdentityKey(inv.toIdentityKey),
          inviterSocketIds: this.socketsForIdentityKey(inv.fromIdentityKey),
        });
      }
    }
    for (const [key, until] of this.inviteCooldowns.entries()) {
      if (now >= until) {
        this.inviteCooldowns.delete(key);
      }
    }
    for (const [key, rec] of this.declineCounts.entries()) {
      if (now - rec.updatedAt >= DECLINE_DECAY_MS) {
        this.declineCounts.delete(key);
      }
    }
    return expired;
  }

  private listVisibleEntries(rooms: Record<string, GameState>): InternalVisibleEntry[] {
    const grouped = new Map<
      string,
      { view: InternalVisibleEntry; priority: number }
    >();

    for (const conn of this.connections.values()) {
      if (!this.isConnectionVisible(conn)) continue;
      const identityKey = this.identityKeyForConnection(conn);
      const presenceId = this.publicPresenceIdForIdentityKey(identityKey);
      const identity = this.resolveIdentity(conn);
      if (!identity) continue;

      const roomState = this.resolveSocketRoomStatus(
        conn.socketId,
        conn.accountId,
        rooms
      );
      const priority = STATUS_PRIORITY[roomState.status];
      const existing = grouped.get(identityKey);
      if (!existing || priority > existing.priority) {
        grouped.set(identityKey, {
          priority,
          view: {
            presenceId,
            identityKey,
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

  private identityKeyForConnection(conn: PresenceConnection): string {
    return conn.accountId ? `acc:${conn.accountId}` : `guest:${conn.socketId}`;
  }

  private publicPresenceIdForIdentityKey(identityKey: string): string {
    const digest = createHmac("sha256", this.idSecret)
      .update(identityKey)
      .digest("base64url")
      .slice(0, 16);
    const pid = `p_${digest}`;
    this.publicIdToIdentityKey.set(pid, identityKey);
    return pid;
  }

  private effectiveCooldownUntil(
    fromIdentityKey: string,
    fromGuestIp: string | undefined,
    toIdentityKey: string,
    now: number
  ): number {
    const direct = this.inviteCooldowns.get(`${fromIdentityKey}->${toIdentityKey}`) ?? 0;
    const ipLevel = fromGuestIp
      ? (this.inviteCooldowns.get(`ip:${fromGuestIp}->${toIdentityKey}`) ?? 0)
      : 0;
    const maxUntil = Math.max(direct, ipLevel);
    return maxUntil > now ? maxUntil : 0;
  }

  private isBlockedBy(targetIdentityKey: string, senderIdentityKey: string): boolean {
    const blockMap = this.blockedByIdentity.get(targetIdentityKey);
    return Boolean(blockMap?.has(senderIdentityKey));
  }

  private countPendingForRecipient(toIdentityKey: string, now: number): number {
    let count = 0;
    for (const inv of this.pendingInvites.values()) {
      if (now < inv.expiresAt && inv.toIdentityKey === toIdentityKey) {
        count += 1;
      }
    }
    return count;
  }

  private snapshotKey(conn: PresenceConnection): string {
    const visible = this.isConnectionVisible(conn);
    const identity = this.resolveIdentity(conn);
    return JSON.stringify({
      id: this.identityKeyForConnection(conn),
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
      const rawName = acc.nickname || acc.username;
      const check = validateNickname(rawName);
      if (!check.ok) return null;
      return {
        name: check.nickname,
        isGuest: false,
        equippedTag: acc.equippedTag ?? null,
      };
    }
    if (!conn.guestName) return null;
    const check = validateNickname(conn.guestName);
    if (!check.ok) return null;
    return {
      name: check.nickname,
      isGuest: true,
      equippedTag: null,
    };
  }

  private socketsForIdentityKey(identityKey: string): string[] {
    const out: string[] = [];
    for (const conn of this.connections.values()) {
      if (this.identityKeyForConnection(conn) === identityKey) {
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
