import { recordRoomJoined } from "../state/visitorStats.js";
import { randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { Server, Socket } from "socket.io";
import {
  createInitialGame,
  Player,
  resetGameSession,
  needsSessionReset,
  finishTutorialExit,
  getCommunityNamer,
  GameState,
  GroupMessage,
  Phase,
} from "../state/gameState.js";
import {
  togglePlayerReady,
  forceSubmitPendingInvestments,
  adminUnlockPlayer,
  unlockSubmittedInvestment,
  resetAllReady,
} from "../state/gameActions.js";
import { tryAdvancePhase } from "../state/phaseController.js";
import {
  PAUSABLE_PHASES,
  canPlayerControlPause,
  pauseGameByPlayer,
  pauseGameOnAllHumansOffline,
  resumeGameByPlayer,
} from "../state/gamePause.js";
import {
  clearActionDeadline,
  formatActionDeadlineClock,
  startInvestmentDeadline,
  pauseInvestmentDeadline,
  resumeInvestmentDeadline,
  getInvestmentRemainingMs,
  isInvestmentBuffLockoutActive,
} from "../state/actionDeadline.js";
import { applyInvestments, sanitizeInvestments } from "../logic/investmentLogic.js"; 
import {
  COFFEE_ENERGY_GAIN,
  COFFEE_WEALTH_COST,
  purchaseCoffee,
  refundCoffee,
} from "../logic/coffeeLogic.js";
import { broadcastUpdate, emitSerializedGameUpdate } from "./broadcast.js";
import { AI_BOT_ENABLED, AI_SAFETY_ENABLED } from "../config/features.js";
import {
  addAiPlayer,
  removeAiPlayer,
  renameAiPlayer,
  fillAiPlayers,
  aiRosterSummary,
  countAiPlayers,
  setAiPlayerModel,
} from "../ai/aiRoster.js";
import {
  handleAIPhase,
  forgetAiRoom,
  forgetAiPlayer,
  clearAiFailure,
  handleAiDirectMessage,
  handleAiGroupMessage,
  handleAiGroupCreated,
  wakeAiOpeningWindowIfHumansReady,
} from "../ai/aiOrchestrator.js";
import { applyAiPreflightToGame, verifyAiAgents } from "../ai/aiPreflight.js";
import { getModelHealth, getModelHealthSnapshot, sweepModelHealth } from "../ai/aiModelHealth.js";
import { normalizeDifficulty } from "../ai/aiPersona.js";
import { AI_CONFIG, getProductAiModelCatalog } from "../ai/aiConfig.js";
import {
  CRISIS_REPLY,
  SAFETY_CRISIS_WINDOW_MS,
  SAFETY_NOTICE_FROM_ID,
  SAFETY_NOTICE_FROM_NAME,
  SAFETY_REPLY_COOLDOWN_MS,
  detectCrisisSignals,
} from "../ai/aiSafety.js";
import { isAiPlayer } from "../util/isAiPlayer.js";
import {
  GUIDE_MAX_NAME_LENGTH,
  isGuideSocket,
  markGuideOffline,
  releaseGuideSeat,
  takeGuideSeat,
} from "../state/guideSeat.js";
import { canControlRoom, controllerOfSocket } from "../state/roomControl.js";
import {
  castDropoutVote,
  resolveDropoutVote,
  restorePlayerSeat,
  sweepDropoutVotes,
} from "../state/dropoutVote.js";
import { STARTING_WEALTH } from "../config/startingWealth.js";
import { TUTORIAL_MAX_STEP } from "../config/tutorial.js";
import { rooms, customImagesVersions, customEraImagesVersions, customBuffImagesVersions, customPersonaImagesVersions, customTagImagesVersions } from "../state/store.js";
import { sanitizeCommunityName } from "../state/communityLeaderboard.js";
import { finalizeCommunityName } from "../state/communityNaming.js";
import { ensureAiSeatsFilled, startGameNow, resolveSeatTarget, MAX_SEATS, MIN_PLAYERS_TO_START } from "../state/gameStart.js";
import { armAutoHostStart, resetAutoHostState, skipAllLockedGrace, syncAutoAuctionDeadline } from "../host/autoHost.js";
import { ensureProjectsDrawnForEra } from "../state/gameEra.js";
import { applyRoundEnergy, syncEnergyAfterRosterChange } from "../logic/energySchedule.js";
import { useBuffCard, useForceBuyCard, ackSlackHit, FORCE_BUY_CARD_ID } from "../logic/buffLogic.js";
import { ackLighterBurnNotice } from "../logic/roundBuffResolve.js";
import { verifyAdminToken } from "../config/adminAuth.js";
import {
  CLIENT_UPDATE_MESSAGE,
  isClientBuildStale,
} from "../config/clientBuild.js";
import {
  beginAuctionSession,
  clearAuctionOffers,
  endAuctionSession,
  formatAuctionSoldMessage,
  hammerAuctionLot,
  passAuctionLot,
  placeAuctionBid,
  playerAvailableWealth,
  formatPlayerHoldSuffix,
  revokeAuctionGrant,
  setAuctionFocusCard,
} from "../logic/auctionCards.js";
import {
  findPendingLotteryOffer,
  proposeLotterySettle,
  revokeLotteryGrant,
} from "../logic/lotterySettle.js";
import {
  acceptLotteryOffer,
  createRandomLotteryOffer,
} from "../logic/lotteryDraw.js";
import {
  claimWealthAdjustResponse,
  proposeWealthAdjust,
  revokeWealthAdjustOffer,
} from "../logic/wealthAdjust.js";
import { adminAdjustPlayerCard } from "../logic/adminPlayerCard.js";
import {
  findDeviceClaimByPlayer,
  removeDeviceClaimByPlayer,
  removeDeviceClaimBySocket,
  takeDeviceClaimForPlayer,
  upsertDeviceClaim,
} from "../logic/deviceClaim.js";
import { pruneSettledTransactions, pendingCountFrom, MAX_PENDING_PER_SENDER } from "../util/pruneTransactions.js";
import {
  clampHistoryPageLimit,
  fetchTransactionHistoryPage,
  visibleTransactionsForViewer,
} from "../util/transactionHistory.js";
import { isValidHumanPerspectiveTarget } from "./adminPerspective.js";
import {
  commitAdminProjectAdjust,
  previewAdminProjectAdjust,
  undoAdminProjectAdjust,
  notifyMessageForAdjust,
  type ProjectAdjustAction,
} from "../logic/adminProjectAdjust.js";
import { resolvePendingTransfer } from "../logic/transferResolve.js";
import { sanitizeTransactionNote, normalizeNoteInput, truncateNotePreview } from "../logic/forbiddenText.js";
import {
  addChatGroupMembers,
  createCustomChatGroup,
  leaveChatGroup,
  sendGroupChatMessage,
  syncChatGroupsOnRosterChange,
} from "../logic/chatGroups.js";
import { GROUP_CHAT_DISABLED_MESSAGE, GROUP_CHAT_ENABLED } from "../config/playerChatFeatures.js";
import { allow } from "../util/rateLimit.js";
import { canCreateRoom } from "../logic/roomCreatePolicy.js";
import {
  appendSessionEvent,
  recordPhaseChange,
} from "../state/sessionTelemetry.js";
import { getSessionById, getSessionSnapshot } from "../state/sessionArchive.js";
import { buildSessionExport } from "../export/sessionExport.js";
import { buildProductSessionReplay, filterReplayForPerspective } from "../export/sessionReplay.js";
import { analyzeGamePersona } from "../logic/analysisLogic.js";
import { stopActiveLabRun } from "../lab/labRunner.js";
import { buildEquippedTagView, validateNickname, verifyPlayerToken } from "../state/playerAuthStore.js";
import {
  onlinePresence,
  type InviteRevokeReason,
  type PendingRoomInvite,
  type RevokedInviteNotice,
} from "../state/onlinePresence.js";
import {
  listMessagesForViewer,
  revokeRoomScopedMessages,
  sanitizeViewerKey,
  type OfficialMessageScope,
  type OfficialMessageViewerContext,
} from "../state/officialMessageStore.js";
import {
  canManageRoomRecruitment,
  checkSummonCooldown,
  clearRoomRecruitment,
  closeRoomRecruitment,
  listPublicRecruitingRooms,
  publishRoomRecruitment,
  reconcileRoomRecruitment,
} from "../state/roomRecruitment.js";

function presencePayload(game: GameState, action: string, playerId: string) {
  return {
    action,
    playerId,
    phase: game.phase,
    globalRound: game.globalRound,
    currentEra: game.currentEra,
    roundInEra: game.roundInEra,
  };
}
function buildAdminRoomList() {
  const now = Date.now();
  return Object.keys(rooms)
    .filter((rid) => !rooms[rid].isLabExperiment)
    .map((rid) => {
      const game = rooms[rid];
      reconcileRoomRecruitment(game, now);
      return {
        roomId: rid,
        playerCount: game.players.length,
        phase: game.phase,
        ...(game.recruitment
          ? {
              recruitment: {
                message: game.recruitment.message,
                tags: game.recruitment.tags,
                publisherName: game.recruitment.publisherName,
                expiresAt: game.recruitment.expiresAt,
              },
            }
          : {}),
      };
    });
}

export function broadcastPublicRecruitRooms(io: Server, targetSocket?: Socket): void {
  const list = listPublicRecruitingRooms(rooms);
  const payload = { rooms: list, serverNow: Date.now() };
  if (targetSocket) {
    if (!targetSocket.data.isSuperAdmin) {
      targetSocket.emit("publicRecruitRoomsUpdate", payload);
    }
    return;
  }
  for (const s of io.sockets.sockets.values()) {
    if (!s.data.isSuperAdmin) {
      s.emit("publicRecruitRoomsUpdate", payload);
    }
  }
  broadcastAdminRoomList(io);
}

function syncRecruitAfterRoomChange(io: Server, game: GameState): void {
  if (!game.recruitment) return;
  reconcileRoomRecruitment(game);
  broadcastPublicRecruitRooms(io);
}

let onlinePlayersBroadcastTimer: NodeJS.Timeout | null = null;
let lastPresenceSweepAt = 0;

function flushOnlinePlayersBroadcast(io: Server): void {
  if (onlinePlayersBroadcastTimer) {
    clearTimeout(onlinePlayersBroadcastTimer);
    onlinePlayersBroadcastTimer = null;
  }
  for (const socketId of onlinePresence.getSubscribedSocketIds()) {
    const targetSocket = io.sockets.sockets.get(socketId);
    if (!targetSocket || targetSocket.data.isSuperAdmin) continue;
    emitOnlinePlayersToSocket(targetSocket);
  }
}

/** 向已订阅在线列表的非管理端玩家推送实时花名册（150ms 合并防抖） */
export function broadcastOnlinePlayers(io: Server): void {
  if (onlinePlayersBroadcastTimer) return;
  onlinePlayersBroadcastTimer = setTimeout(() => {
    flushOnlinePlayersBroadcast(io);
  }, 150);
}

function emitOnlinePlayersToSocket(socket: Socket): void {
  if (socket.data.isSuperAdmin) return;
  const snap = onlinePresence.getSnapshotForSocket(socket.id, rooms, getRoomId(socket));
  socket.emit("onlinePlayersUpdate", {
    players: snap.players,
    selfVisible: snap.selfVisible,
    cooldowns: snap.cooldowns,
    outgoingInvites: snap.outgoingInvites,
    blockedPlayers: snap.blockedPlayers,
    invitableCount: snap.invitableCount,
    idleCount: snap.idleCount,
  });
}

function emitOnlinePlayersToSockets(io: Server, socketIds: string[]): void {
  for (const sid of socketIds) {
    const target = io.sockets.sockets.get(sid);
    if (target && !target.data.isSuperAdmin) {
      emitOnlinePlayersToSocket(target);
    }
  }
}

function buildIncomingInvitePayload(invite: PendingRoomInvite) {
  return {
    inviteId: invite.inviteId,
    roomId: invite.roomId,
    fromPresenceId: invite.fromPresenceId,
    fromName: invite.fromName,
    fromIsGuest: invite.fromIsGuest,
    fromEquippedTag: invite.fromEquippedTag,
    humanCount: invite.humanCount,
    aiCount: invite.aiCount,
    targetSeats: invite.targetSeats,
    ...(invite.recruitMessage ? { recruitMessage: invite.recruitMessage } : {}),
    ...(invite.recruitTags && invite.recruitTags.length > 0
      ? { recruitTags: invite.recruitTags }
      : {}),
    expiresAt: invite.expiresAt,
  };
}

function notifyRevokedInvites(
  io: Server,
  revoked: RevokedInviteNotice[],
  reason: InviteRevokeReason
): void {
  if (revoked.length === 0) return;
  for (const item of revoked) {
    for (const targetSid of item.targetSocketIds) {
      const targetSocket = io.sockets.sockets.get(targetSid);
      if (targetSocket && !targetSocket.data.isSuperAdmin) {
        targetSocket.emit("roomInviteCancelled", {
          inviteId: item.invite.inviteId,
          reason,
        });
      }
    }
    if (reason !== "resolved_elsewhere") {
      for (const inviterSid of item.inviterSocketIds) {
        const inviterSocket = io.sockets.sockets.get(inviterSid);
        if (inviterSocket && !inviterSocket.data.isSuperAdmin) {
          inviterSocket.emit("roomInviteStatusUpdate", {
            inviteId: item.invite.inviteId,
            status: reason,
            targetName: item.invite.toName,
          });
        }
      }
      emitOnlinePlayersToSockets(io, item.inviterSocketIds);
    }
  }
}

export function revokeRoomInvites(
  io: Server,
  roomId: string,
  reason: InviteRevokeReason
): void {
  const revoked = onlinePresence.revokeInvitesForRoom(roomId);
  notifyRevokedInvites(io, revoked, reason);
}

export function resolveSocketViewer(socket: Socket): OfficialMessageViewerContext {
  const accountId =
    typeof socket.data.accountId === "string" && socket.data.accountId.trim()
      ? socket.data.accountId.trim()
      : undefined;
  const rawVisitorId =
    typeof socket.handshake.auth?.visitorId === "string"
      ? socket.handshake.auth.visitorId.trim()
      : "";
  const rawViewerKey = accountId
    ? `acc:${accountId}`
    : `vis:${rawVisitorId || socket.id}`;
  const viewerKey = sanitizeViewerKey(rawViewerKey) ?? `vis:${socket.id}`;
  const roomId = getRoomId(socket);
  let playerId =
    typeof socket.data.playerId === "string" && socket.data.playerId.trim()
      ? socket.data.playerId.trim()
      : undefined;
  if (!playerId && roomId && rooms[roomId]) {
    playerId = rooms[roomId].players.find((p) => p.socketId === socket.id)?.id;
  }
  return {
    viewerKey,
    ...(accountId ? { accountId } : {}),
    ...(roomId ? { roomId } : {}),
    ...(playerId ? { playerId } : {}),
  };
}

export function emitOfficialMessagesToSocket(socket: Socket): void {
  if (socket.data.isSuperAdmin) return;
  const messages = listMessagesForViewer(resolveSocketViewer(socket));
  socket.emit("officialMessagesSync", { messages, serverNow: Date.now() });
}

export function notifyAdminsOfficialMessagesChanged(io: Server): void {
  io.to("super_admin_room").emit("adminOfficialMessagesChanged", {
    updatedAt: Date.now(),
  });
}

export function broadcastOfficialMessages(
  io: Server,
  target?: { scope: OfficialMessageScope; roomId?: string; accountId?: string }
): void {
  for (const s of io.sockets.sockets.values()) {
    if (s.data.isSuperAdmin) continue;
    if (target?.scope === "room") {
      if (getRoomId(s) !== target.roomId) continue;
    } else if (target?.scope === "account") {
      if (s.data.accountId !== target.accountId) continue;
    }
    emitOfficialMessagesToSocket(s);
  }
  notifyAdminsOfficialMessagesChanged(io);
}

export function invalidateAccountPresence(io: Server, accountId: string): void {
  const res = onlinePresence.invalidateAccount(accountId);
  notifyRevokedInvites(io, res.revoked, "account_invalidated");
  for (const sid of res.removedSocketIds) {
    const s = io.sockets.sockets.get(sid);
    if (s && !s.data.isSuperAdmin) {
      delete s.data.accountId;
      s.emit("onlinePlayersUpdate", {
        players: [],
        selfVisible: false,
        cooldowns: {},
        outgoingInvites: [],
        blockedPlayers: [],
        invitableCount: 0,
        idleCount: 0,
      });
      emitOfficialMessagesToSocket(s);
    }
  }
  if (res.changed) broadcastOnlinePlayers(io);
}

export function sweepPresenceAndInvites(io: Server, now = Date.now()): void {
  if (now - lastPresenceSweepAt < 15_000) return;
  lastPresenceSweepAt = now;
  const expired = onlinePresence.sweepExpired(now);
  notifyRevokedInvites(io, expired, "expired");
}

function performLeaveGame(io: Server, socket: Socket): void {
  const revokedByLeaver = onlinePresence.revokeInvitesBySocket(socket.id);
  notifyRevokedInvites(io, revokedByLeaver, "inviter_left");
  const roomId = getRoomId(socket);
  if (!roomId || !rooms[roomId]) {
    leaveAllGameRooms(socket);
    return;
  }
  const game = rooms[roomId];
  const player = game.players.find((p) => p.socketId === socket.id);
  if (player) {
    if (game.phase === "ROOM_WAITING") {
      // 等待房里主动退出 = 直接释放座位，避免留下白拿 100 财富的幽灵座位
      const idx = game.players.findIndex((p) => p.id === player.id);
      if (idx >= 0) game.players.splice(idx, 1);
      game.readyPlayers.delete(player.id);
      ensureRoomOwner(game);
    } else {
      player.connected = false;
      player.ready = false;
      player.socketId = undefined;
      player.reconnectToken = undefined;
      game.readyPlayers.delete(player.id);
    }
    syncEnergyAfterRosterChange(game);
    appendSessionEvent(
      game,
      "presence",
      presencePayload(game, "leave", player.id),
      player.id
    );
    syncChatGroupsOnRosterChange(game);
    syncPauseOnHumanOffline(game);
    // 最后一名未准备玩家退出后，阶段可能已经可以推进
    tryAdvancePhase(game);
  }
  leaveAllGameRooms(socket);
  emitOfficialMessagesToSocket(socket);
  armAutoHostStart(game);
  syncRecruitAfterRoomChange(io, game);
  broadcastUpdate(io, game);
  broadcastRoomList(io);
}

/** 向所有已登录管理员广播房间列表；若传入 socket 则同时给该连接发一份 */
export function broadcastAdminRoomList(io: Server, socket?: Socket) {
  const roomList = buildAdminRoomList();
  io.to("super_admin_room").emit("adminRoomList", roomList);
  if (socket) socket.emit("adminRoomList", roomList);
}
const broadcastRoomList = broadcastAdminRoomList;

const MAX_ROOM_ID_LENGTH = 48;
const MAX_PLAYER_NAME_LENGTH = 24;
const MAX_ROOMS = 200;

/**
 * 管理员解散的房间号在 TTL 内禁止再次加入/复用。
 * 否则持有旧 reconnectToken 的客户端重连时会用同一个房号把房间重新建出来。
 */
const DISSOLVED_ROOM_TTL_MS = 10 * 60_000;
const dissolvedRoomAt = new Map<string, number>();

function markRoomDissolved(roomId: string): void {
  const now = Date.now();
  dissolvedRoomAt.set(roomId, now);
  for (const [id, at] of dissolvedRoomAt) {
    if (now - at >= DISSOLVED_ROOM_TTL_MS) dissolvedRoomAt.delete(id);
  }
}

function isRecentlyDissolved(roomId: string, now = Date.now()): boolean {
  const at = dissolvedRoomAt.get(roomId);
  if (at == null) return false;
  if (now - at >= DISSOLVED_ROOM_TTL_MS) {
    dissolvedRoomAt.delete(roomId);
    return false;
  }
  return true;
}

/** 房间号字符集：去掉 I/O/0/1 等易混字符，便于口头与截图转述 */
const ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function generateRoomCode(): string {
  for (let attempt = 0; attempt < 50; attempt++) {
    let code = "";
    for (let i = 0; i < 5; i++) {
      code += ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)];
    }
    if (!rooms[code] && !isRecentlyDissolved(code)) return code;
  }
  return `R${Date.now().toString(36).slice(-5).toUpperCase()}`;
}

/** 房主 = 第一个进入等待房的真人；离开后交给下一位在线真人 */
function ensureRoomOwner(game: GameState, preferredId?: string): void {
  const isHuman = (id: string) => game.players.some((p) => p.id === id && !isAiPlayer(p));
  const current = game.roomOwnerId;
  if (current && isHuman(current)) return;
  if (preferredId && isHuman(preferredId)) {
    game.roomOwnerId = preferredId;
    return;
  }
  const next =
    game.players.find((p) => !isAiPlayer(p) && p.connected) ??
    game.players.find((p) => !isAiPlayer(p));
  game.roomOwnerId = next?.id;
}

/**
 * 真人变多时，把 AI 座位收缩到 6 席以内。
 * 房主选了「3 名 AI」后又有朋友进房，AI 自动让位，不会把人挤出去。
 */
function reconcileAiSeats(game: GameState): number {
  if (game.aiSeats == null) return 0;
  const humans = game.players.filter((p) => !isAiPlayer(p)).length;
  const seatCap = Math.max(humans, Math.min(MAX_SEATS, game.targetSeats ?? MAX_SEATS));
  const maxAi = Math.max(0, Math.min(5, seatCap - humans, Math.floor(game.aiSeats)));
  game.aiSeats = maxAi;
  let removed = 0;
  while (countAiPlayers(game) > maxAi) {
    const lastAi = [...game.players].reverse().find((p) => isAiPlayer(p));
    if (!lastAi || !removeAiPlayer(game, lastAi.id)) break;
    removed += 1;
  }
  if (removed > 0) {
    game.logs.push(`🤖 真人增多，${removed} 名 AI 玩家让出座位`);
  }
  return removed;
}

/** 房主调整 AI 人数后，把桌面上的 AI 座位同步到目标值 */
function syncAiSeatsToRoom(game: GameState): { ok: boolean; message?: string } {
  const target = resolveSeatTarget(game);
  const added = Math.max(0, target - game.players.length);
  if (added > 0) {
    if (!AI_BOT_ENABLED) return { ok: false, message: "AI 玩家功能已关闭" };
    const filled = fillAiPlayers(game, target, { difficulty: game.aiDifficulty });
    if (filled < added) {
      return {
        ok: false,
        message: "AI 座位不足：严格模式下有空位未配置模型 Key，请联系管理员。",
      };
    }
  }
  reconcileAiSeats(game);
  return { ok: true };
}

const JUMPABLE_PHASES: ReadonlySet<string> = new Set([
  "ROOM_WAITING",
  "ERA_INTRO",
  "TUTORIAL",
  "AUCTION",
  "BUFF_USAGE",
  "INVESTMENT",
  "SETTLEMENT",
  "COMMUNITY_NAMING",
  "GAME_OVER",
]);

/** 离开所有游戏房间频道，保留 super_admin_room */
function leaveAllGameRooms(socket: Socket) {
  for (const room of socket.rooms) {
    if (room !== socket.id && room !== "super_admin_room") {
      socket.leave(room);
    }
  }
  delete socket.data.gameRoomId;
  delete socket.data.playerId;
}

function syncPauseOnHumanOffline(game: GameState): boolean {
  const paused = pauseGameOnAllHumansOffline(game);
  if (!paused.ok) return false;
  appendSessionEvent(game, "game_pause", {
    action: "pause",
    reason: "all_humans_offline",
    phase: game.phase,
    globalRound: game.globalRound,
    currentEra: game.currentEra,
    roundInEra: game.roundInEra,
  });
  return true;
}

/** 主持认领座位后离房时，把该玩家标为离线并放开昵称 */
function detachClaimedPlayer(socket: Socket): GameState | null {
  for (const game of Object.values(rooms)) {
    const player = game.players.find((p) => p.socketId === socket.id);
    if (!player) continue;
    if (game.phase === "ROOM_WAITING") {
      // 等待房换昵称/换房间：移除旧座位，避免留下幽灵
      const idx = game.players.findIndex((p) => p.id === player.id);
      if (idx >= 0) game.players.splice(idx, 1);
      game.readyPlayers.delete(player.id);
      ensureRoomOwner(game);
    } else {
      player.connected = false;
      player.ready = false;
      game.readyPlayers.delete(player.id);
      player.socketId = undefined;
    }
    syncEnergyAfterRosterChange(game);
    syncPauseOnHumanOffline(game);
    return game;
  }
  return null;
}

function clientIp(socket: Socket): string {
  const fwd = socket.handshake.headers["x-forwarded-for"];
  const first = Array.isArray(fwd) ? fwd[0] : fwd?.split(",")[0];
  return (first ?? socket.handshake.address ?? "unknown").trim();
}

function issueReconnectToken(): string {
  return randomBytes(24).toString("base64url");
}

function reconnectTokenMatches(expected: string, provided: unknown): boolean {
  if (typeof provided !== "string" || !provided) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(provided);
  return a.length === b.length && timingSafeEqual(a, b);
}

function clearPendingDeviceClaimOnSocket(
  io: Server,
  socket: Socket,
  game: GameState | undefined
): boolean {
  const pending = socket.data.pendingDeviceClaim as
    | { roomId: string; playerId: string }
    | undefined;
  delete socket.data.pendingDeviceClaim;
  if (!pending) return false;
  const g = game ?? rooms[pending.roomId];
  if (!g) return false;
  return removeDeviceClaimBySocket(g, socket.id);
}

function emitPlayerJoinSideEffects(socket: Socket, game: GameState, player: Player) {
  socket.data.playerId = player.id;
  if (player.accountId) {
    socket.data.accountId = player.accountId;
  }
  socket.emit("playerJoined", { playerId: player.id, reconnectToken: player.reconnectToken });
  const pendingLottery = findPendingLotteryOffer(game, player.id);
  if (pendingLottery) {
    socket.emit("lotterySettleRequest", {
      offerId: pendingLottery.offerId,
      amount: pendingLottery.amount,
    });
  }
  emitOfficialMessagesToSocket(socket);
}

function bindPlayerSocket(
  io: Server,
  game: GameState,
  player: Player,
  socket: Socket,
  options?: { rejoining?: boolean }
) {
  const rejoining = options?.rejoining ?? !player.connected;
  if (!player.reconnectToken) player.reconnectToken = issueReconnectToken();
  player.socketId = socket.id;
  player.connected = true;
  if (game.phase === "ROOM_WAITING") {
    player.ready = false;
    game.readyPlayers.delete(player.id);
  }
  if (rejoining) syncEnergyAfterRosterChange(game, player);
}

function detachKickedPlayerSocket(io: Server, roomId: string, socketId: string | undefined) {
  if (!socketId) return;
  const kickedSocket = io.sockets.sockets.get(socketId);
  if (!kickedSocket) return;
  kickedSocket.leave(roomId);
  delete kickedSocket.data.gameRoomId;
  delete kickedSocket.data.playerId;
  kickedSocket.emit("playerKicked", { message: "你已被移出房间" });
  emitOfficialMessagesToSocket(kickedSocket);
}

function markClientBuildFromHandshake(socket: Socket): void {
  if (isClientBuildStale(socket.handshake.auth?.clientBuildId)) {
    socket.data.clientBuildStale = true;
    socket.emit("clientUpdateRequired", { message: CLIENT_UPDATE_MESSAGE });
  }
}

function rejectStaleClient(socket: Socket): boolean {
  if (!socket.data.clientBuildStale) return false;
  socket.emit("error", CLIENT_UPDATE_MESSAGE);
  return true;
}

function rejectIfGamePaused(socket: Socket, game: GameState): boolean {
  if (typeof game.gamePausedAt !== "number") return false;
  socket.emit("error", "对局已暂停，请先点击「继续对局」");
  return true;
}

function createHumanPlayer(
  name: string,
  socketId: string,
  verifiedAccount: ReturnType<typeof verifyPlayerToken>
): Player {
  return {
    id: randomUUID(),
    name,
    ...(verifiedAccount
      ? {
          accountId: verifiedAccount.id,
          accountUsername: verifiedAccount.username,
          equippedTag: buildEquippedTagView(verifiedAccount.id),
        }
      : {}),
    socketId,
    reconnectToken: issueReconnectToken(),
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
    slackedBy: [],
    coffeePurchasesThisRound: 0,
    totalEnergyConsumed: 0,
    wealthHistory: [STARTING_WEALTH],
    investedRiskEnergy: 0,
    investedLongEnergy: 0,
    investedShortEnergy: 0,
    socialRank: null,
  };
}

function disambiguateNickname(baseName: string, game: GameState): string | null {
  if (!game.players.some((p) => p.name === baseName)) return baseName;
  const units = Array.from(baseName);
  for (let n = 2; n <= 9; n++) {
    const suffix = `·${n}`;
    const trimmedBase = units.slice(0, Math.max(1, 12 - suffix.length)).join("");
    const candidate = `${trimmedBase}${suffix}`;
    const check = validateNickname(candidate);
    if (check.ok && !game.players.some((p) => p.name === check.nickname)) {
      return check.nickname;
    }
  }
  return null;
}

function allowInviteAction(
  socket: Socket,
  isGuest: boolean,
  accountId: string | undefined
): boolean {
  const ip = clientIp(socket);
  if (!isGuest && accountId) {
    return (
      allow(`invite:acc:${accountId}`, 15, 60_000) &&
      allow(`invite:ip:${ip}`, 300, 60_000)
    );
  }
  return (
    allow(`invite:guest-ip:${ip}`, 150, 60_000) &&
    allow(`invite:sock:${socket.id}`, 10, 60_000)
  );
}

export function registerSocketHandlers(io: Server, socket: Socket) {
  console.log(`🔌 Socket connected: ${socket.id}`);
  markClientBuildFromHandshake(socket);

  // 发送自定义图片版本号
  socket.emit("syncProjectImages", customImagesVersions);
  socket.emit("syncEraImages", customEraImagesVersions);
  socket.emit("syncBuffImages", customBuffImagesVersions);
  socket.emit("syncPersonaImages", customPersonaImagesVersions);
  socket.emit("syncTagImages", customTagImagesVersions);
  emitOfficialMessagesToSocket(socket);
  broadcastPublicRecruitRooms(io, socket);

  socket.on("requestPublicRecruitRooms", () => {
    if (socket.data.isSuperAdmin) return;
    if (!allow(`recruit-list:${socket.id}`, 30, 60_000)) return;
    broadcastPublicRecruitRooms(io, socket);
  });

  socket.on("requestOfficialMessages", ({ playerAuthToken }: { playerAuthToken?: string } = {}) => {
    if (socket.data.isSuperAdmin) return;
    if (!allow(`official-msg-sync:${socket.id}`, 30, 60_000)) return;
    if (typeof playerAuthToken === "string") {
      const verified = verifyPlayerToken(playerAuthToken);
      if (verified?.id) socket.data.accountId = verified.id;
      else delete socket.data.accountId;
    }
    emitOfficialMessagesToSocket(socket);
  });


  // 1. 加入房间
  socket.on("joinGame", ({ roomId, name, reconnectToken, playerAuthToken, autoResume }: { roomId: string, name: string, reconnectToken?: string, playerAuthToken?: string, autoResume?: boolean }) => {
    if (rejectStaleClient(socket)) return;
    if (!allow(`join:${socket.id}`, 10, 60_000)) {
      socket.emit("error", "加入过于频繁，请稍后再试");
      return;
    }
    const verifiedAccount = verifyPlayerToken(playerAuthToken);
    roomId = String(roomId).trim().slice(0, MAX_ROOM_ID_LENGTH);
    const playerName = String(name).trim().slice(0, MAX_PLAYER_NAME_LENGTH);
    if (!roomId || !playerName) return;
    // 管理员解散的房间不允许用旧房号重连/重建（防止旧 reconnectToken 把房间复活）
    if (isRecentlyDissolved(roomId)) {
      socket.emit("error", "房间不存在或已解散");
      return;
    }
    // AI 昵称前缀由服务端保留，避免真人被误判为 AI 或被脚本冒名
    if (playerName.startsWith("🤖") || /^AI[_-]/i.test(playerName) || /^AI\d+$/i.test(playerName)) {
      socket.emit("error", "该昵称使用 AI 保留前缀，请更换昵称");
      return;
    }
    // 系统安全提示是服务端身份，禁止真人冒名
    if (playerName === SAFETY_NOTICE_FROM_NAME) {
      socket.emit("error", "该昵称由系统保留，请更换昵称");
      return;
    }

    const existingGame = rooms[roomId];
    // 同一 socket 可能刚从别的房间退出；先解绑旧座位，避免再次入房时产生重复 id
    // （旧实现用 socket.id 当玩家 id，同名重进会制造两个 id 相同的玩家并卡死阶段）。
    if (socket.data.gameRoomId) {
      detachClaimedPlayer(socket);
    }
    let player = existingGame?.players.find(p => p.name === playerName);

    if (!player && existingGame && existingGame.players.length >= MAX_SEATS) {
      if (existingGame.phase === "ROOM_WAITING") {
        const lastAi = [...existingGame.players].reverse().find((p) => isAiPlayer(p));
        if (lastAi && removeAiPlayer(existingGame, lastAi.id)) {
          if (existingGame.aiSeats != null && existingGame.aiSeats > 0) {
            existingGame.aiSeats = Math.max(0, existingGame.aiSeats - 1);
          }
          existingGame.logs.push(`🤖 新玩家进房，AI「${lastAi.name}」让出座位`);
        } else {
          socket.emit("error", "房间已满 (Max 6)");
          return;
        }
      } else {
        socket.emit("error", "房间已满 (Max 6)");
        return;
      }
    }
    // 开局后不再接受新座位：中途加入会打乱精力桌、排名奖档位与社区财富。
    // 已有座位的重连不受影响。
    if (
      !player &&
      existingGame &&
      existingGame.phase !== "ROOM_WAITING" &&
      existingGame.phase !== "TUTORIAL"
    ) {
      socket.emit("error", "本局已开始，不再接受新玩家；请等待下一局");
      return;
    }
    if (
      !player &&
      existingGame &&
      (existingGame.phase === "GAME_OVER" || existingGame.phase === "COMMUNITY_NAMING")
    ) {
      socket.emit("error", "本局已进入收尾阶段，不再接受新玩家");
      return;
    }

    let replacedSocketId: string | undefined;
    if (player) {
      if (player.isAI) {
        socket.emit("error", "该昵称已被占用，请更换昵称");
        return;
      }
      if (player.kickedFromSeat) {
        socket.emit("error", "你已被移出本局，座位由 AI 接管到结束；可等下一局再加入");
        return;
      }
      if (player.reconnectToken) {
        if (!reconnectTokenMatches(player.reconnectToken, reconnectToken)) {
          if (!existingGame) {
            socket.emit("error", "房间不存在或已解散");
            return;
          }
          const replaced = upsertDeviceClaim(existingGame, player.id, socket.id);
          if (replaced && replaced.socketId !== socket.id) {
            const superseded = io.sockets.sockets.get(replaced.socketId);
            if (superseded) {
              clearPendingDeviceClaimOnSocket(io, superseded, existingGame);
              superseded.emit("deviceClaimSuperseded", {
                message: "已有更新的认领请求，请重新加入",
              });
            }
          }
          socket.data.pendingDeviceClaim = { roomId, playerId: player.id };
          socket.emit("deviceClaimPending", {
            roomId,
            playerId: player.id,
            playerName: player.name,
          });
          appendSessionEvent(
            existingGame,
            "presence",
            presencePayload(existingGame, "device_claim_pending", player.id),
            player.id
          );
          broadcastUpdate(io, existingGame);
          return;
        }
        if (player.connected && player.socketId && player.socketId !== socket.id) {
          replacedSocketId = player.socketId;
        }
      } else if (player.connected && player.socketId && player.socketId !== socket.id) {
        socket.emit("error", "该昵称已在房间中在线，请更换昵称或等待对方离线");
        return;
      }
    }

    if (!rooms[roomId]) {
      if (Object.keys(rooms).length >= MAX_ROOMS) {
        socket.emit("error", "服务器房间已满，请稍后再试");
        return;
      }
      const ip = clientIp(socket);
      const gate = canCreateRoom(rooms, ip);
      if (!gate.ok) {
        socket.emit("error", gate.message);
        return;
      }
      rooms[roomId] = createInitialGame(roomId, []);
      rooms[roomId].createdByIp = ip;
    }
    const game = rooms[roomId];

    if (replacedSocketId) {
      const oldSocket = io.sockets.sockets.get(replacedSocketId);
      if (oldSocket) {
        oldSocket.leave(roomId);
        delete oldSocket.data.gameRoomId;
        delete oldSocket.data.playerId;
        oldSocket.emit("sessionReplaced", { message: "你的身份已在其他页面登录" });
        emitOfficialMessagesToSocket(oldSocket);
      }
    }

    leaveAllGameRooms(socket);
    socket.join(roomId);
    socket.data.gameRoomId = roomId;

    if (player) {
      if (verifiedAccount && !player.accountId) {
        player.accountId = verifiedAccount.id;
        player.accountUsername = verifiedAccount.username;
      }
      if (player.accountId) {
        player.equippedTag = buildEquippedTagView(player.accountId);
      }
      const rejoining = !player.connected;
      bindPlayerSocket(io, game, player, socket, { rejoining });
      player.offlineSince = undefined;
      if (rejoining) {
        const restore = restorePlayerSeat(game, player);
        if (
          restore.hadAiTakeover &&
          ["INVESTMENT", "AUCTION", "BUFF_USAGE"].includes(game.phase)
        ) {
          player.ready = false;
          game.readyPlayers.delete(player.id);
        }
        if (restore.hadAiTakeover || restore.hadFrozen) {
          game.logs.push(`↩️ ${player.name} 回来了，座位交还本人`);
          appendSessionEvent(
            game,
            "presence",
            presencePayload(game, "seat_restored", player.id),
            player.id
          );
          socket.emit("playerNotify", {
            type: "system_host",
            message: restore.hadAiTakeover
              ? `🔁 你离开期间 AI 替你打了 ${restore.rounds} 轮，座位已交还给你`
              : "🔁 你回来了，座位已解冻；下一轮起精力恢复正常",
          });
        }
      }
      appendSessionEvent(
        game,
        "presence",
        presencePayload(game, rejoining ? "rejoin" : "reconnect", player.id),
        player.id
      );
    } else {
      const newPlayer = createHumanPlayer(playerName, socket.id, verifiedAccount);
      game.players.push(newPlayer);
      syncEnergyAfterRosterChange(game, newPlayer);
      player = newPlayer;
      game.logs.push(`👤 玩家 ${player.name} 加入游戏`);
      appendSessionEvent(
        game,
        "presence",
        presencePayload(game, "join", player.id),
        player.id
      );
    }

    syncChatGroupsOnRosterChange(game);
    let humanCountAfter = 0;
    if (!player.isAI) {
      recordRoomJoined(socket.id, game.roomId, player.id, !!player.accountId);
      // 第一个真人成为房主；后来的真人不会被 AI 挤掉
      ensureRoomOwner(game, player.id);
      humanCountAfter = game.players.filter((p) => !isAiPlayer(p)).length;
      if (game.targetSeats != null && humanCountAfter > game.targetSeats) {
        game.targetSeats = Math.min(MAX_SEATS, humanCountAfter);
      }
      reconcileAiSeats(game);
    }
    if (humanCountAfter >= MAX_SEATS) {
      revokeRoomInvites(io, game.roomId, "room_full");
    }
    game.lastActivityAt = Date.now();
    let autoResumed = false;
    let autoResumedReason: "explicit" | "all_humans_offline" | null = null;
    if (typeof game.gamePausedAt === "number") {
      const humanCount = game.players.filter((p) => !isAiPlayer(p)).length;
      const wasOfflinePause = game.gamePausedReason === "all_humans_offline";
      if (
        (autoResume === true || wasOfflinePause) &&
        humanCount <= 1 &&
        canPlayerControlPause(game, player)
      ) {
        const res = resumeGameByPlayer(game, player);
        if (res.ok) {
          autoResumed = true;
          autoResumedReason = autoResume === true ? "explicit" : "all_humans_offline";
          appendSessionEvent(
            game,
            "game_pause",
            {
              action: "resume",
              reason: autoResumedReason,
              pausedDeltaMs: res.pausedDeltaMs,
              phase: game.phase,
              globalRound: game.globalRound,
              currentEra: game.currentEra,
              roundInEra: game.roundInEra,
            },
            player.id
          );
          tryAdvancePhase(game);
        }
      }
    }
    emitPlayerJoinSideEffects(socket, game, player);
    if (autoResumed) {
      socket.emit("playerNotify", {
        type: "system_host",
        message:
          autoResumedReason === "all_humans_offline"
            ? "▶️ 欢迎回来，系统已自动恢复对局"
            : "▶️ 已自动恢复上次对局",
      });
    }
    armAutoHostStart(game);
    syncRecruitAfterRoomChange(io, game);
    broadcastUpdate(io, game);
    broadcastRoomList(io);
    broadcastOnlinePlayers(io);
    if (autoResumed && AI_BOT_ENABLED) {
      void handleAIPhase(game, io);
    }
  });

  /**
   * 讲解席（D2）：等待房里自选，一局只能一个，坐下就不参赛。
   * 断线重连用同一昵称 + 本机票据自动接回；开局后不再接受新讲解员。
   */
  socket.on(
    "takeGuideSeat",
    (
      payload: {
        roomId?: unknown;
        name?: unknown;
        reconnectToken?: unknown;
        guideId?: unknown;
      } = {},
      ack?: (res: Record<string, unknown>) => void
    ) => {
      const reply = typeof ack === "function" ? ack : () => {};
      if (rejectStaleClient(socket)) {
        return reply({ ok: false, error: CLIENT_UPDATE_MESSAGE });
      }
      if (!allow(`guide-seat:${socket.id}`, 10, 60_000)) {
        return reply({ ok: false, error: "操作过于频繁，请稍后再试" });
      }
      const roomId = String(payload?.roomId ?? "").trim().slice(0, MAX_ROOM_ID_LENGTH);
      const name = String(payload?.name ?? "").trim().slice(0, GUIDE_MAX_NAME_LENGTH);
      if (!roomId || !name) return reply({ ok: false, error: "请填写房间号和讲解员昵称" });
      if (isRecentlyDissolved(roomId)) {
        return reply({ ok: false, error: "房间不存在或已解散" });
      }

      let game = rooms[roomId];
      if (!game) {
        if (Object.keys(rooms).length >= MAX_ROOMS) {
          return reply({ ok: false, error: "服务器房间已满，请稍后再试" });
        }
        const gate = canCreateRoom(rooms, clientIp(socket));
        if (!gate.ok) return reply({ ok: false, error: gate.message });
        rooms[roomId] = createInitialGame(roomId, []);
        rooms[roomId].createdByIp = clientIp(socket);
        game = rooms[roomId];
      }
      if (game.phase !== "ROOM_WAITING" && !game.guide) {
        return reply({ ok: false, error: "本局已开始，讲解席不能再加入" });
      }

      const result = takeGuideSeat(game, {
        name,
        socketId: socket.id,
        reconnectToken: typeof payload?.reconnectToken === "string" ? payload.reconnectToken : undefined,
        guideId: typeof payload?.guideId === "string" ? payload.guideId : undefined,
      });
      if (!result.ok) return reply({ ok: false, error: result.message });

      // 一人一席：确认坐上后再离开原来的玩家座位 / 房间
      const detached = detachClaimedPlayer(socket);
      if (detached) broadcastUpdate(io, detached);
      const prevGuideRoom = getGuideRoomId(socket);
      if (prevGuideRoom && prevGuideRoom !== roomId) {
        const prev = rooms[prevGuideRoom];
        if (prev && markGuideOffline(prev, socket.id)) broadcastUpdate(io, prev);
      }
      leaveAllGameRooms(socket);

      socket.join(roomId);
      socket.data.guideRoomId = roomId;
      game.lastActivityAt = Date.now();
      game.logs.push(
        result.reconnected
          ? `🎙 讲解员「${name}」已回到讲解席`
          : `🎙 ${name} 坐上讲解席（本局不参赛）`
      );
      appendSessionEvent(game, "presence", {
        action: result.reconnected ? "guide_rejoin" : "guide_join",
        playerId: result.guide.id,
        phase: game.phase,
        globalRound: game.globalRound,
      });
      socket.emit("guideJoined", {
        roomId,
        guideId: result.guide.id,
        name: result.guide.name,
        reconnectToken: result.guide.reconnectToken,
      });
      broadcastUpdate(io, game);
      broadcastRoomList(io);
      return reply({ ok: true, roomId, guideId: result.guide.id, name: result.guide.name });
    }
  );

  /** 开局前起身回玩家座位 */
  socket.on("leaveGuideSeat", () => {
    if (rejectStaleClient(socket)) return;
    const roomId = getGuideRoomId(socket);
    if (!roomId) return;
    const game = rooms[roomId];
    if (!game) return;
    if (game.phase !== "ROOM_WAITING") {
      socket.emit("error", "对局已开始，讲解员不能离开讲解席");
      return;
    }
    if (!releaseGuideSeat(game, socket.id)) return;
    delete socket.data.guideRoomId;
    socket.leave(roomId);
    game.logs.push("🎙 讲解员离开了讲解席");
    socket.emit("guideLeft");
    broadcastUpdate(io, game);
    broadcastRoomList(io);
  });

  /** 同步教程（D4）：只有讲解员能开始与翻页，玩家跟随同一页 */
  socket.on("guideStartTutorial", () => {
    const game = guideRoomForSocket(socket);
    if (!game) return;
    if (game.phase !== "ERA_INTRO" && game.phase !== "ROOM_WAITING") return;
    game.tutorialEntryPhase = game.phase;
    game.phase = "TUTORIAL";
    game.tutorialStep = 0;
    game.logs.push("🎓 讲解员开启了新手教程，全员同步");
    broadcastUpdate(io, game);
  });

  socket.on("guideTutorialNext", () => {
    const game = guideRoomForSocket(socket);
    if (!game || game.phase !== "TUTORIAL") return;
    const next = Math.min((game.tutorialStep || 0) + 1, TUTORIAL_MAX_STEP);
    if (next === game.tutorialStep) return;
    game.tutorialStep = next;
    game.logs.push(`🎓 教程进度：第 ${next + 1} 页`);
    broadcastUpdate(io, game);
  });

  socket.on("guideTutorialPrev", () => {
    const game = guideRoomForSocket(socket);
    if (!game || game.phase !== "TUTORIAL") return;
    const prev = Math.max(0, (game.tutorialStep || 0) - 1);
    if (prev === game.tutorialStep) return;
    game.tutorialStep = prev;
    game.logs.push(`🎓 教程进度：第 ${prev + 1} 页`);
    broadcastUpdate(io, game);
  });

  socket.on("guideTutorialEnd", () => {
    const game = guideRoomForSocket(socket);
    if (!game || game.phase !== "TUTORIAL") return;
    finishTutorialExit(game);
    game.logs.push("🎓 讲解员结束了新手教程");
    broadcastUpdate(io, game);
  });

  /** 掉线处理投票（G4）：本人 / AI / 讲解员不投票 */
  socket.on(
    "dropoutVoteCast",
    (
      { voteId, choice } = {} as { voteId?: unknown; choice?: unknown },
      ack?: (res: { ok: boolean; error?: string }) => void
    ) => {
      const reply = typeof ack === "function" ? ack : () => {};
      const roomId = getRoomId(socket);
      const game = roomId ? rooms[roomId] : undefined;
      if (!game) return reply({ ok: false, error: "当前房间不存在" });
      // 讲解员不在 players 里，但「房主决定」模式下由房主与讲解员投票
      const me = controllerOfSocket(game, socket.id);
      if (!me) return reply({ ok: false, error: "只有本房在线真人可以参与决定" });
      const cleanId = String(voteId ?? "");
      const cleanChoice = choice === "ai" || choice === "rebalance" || choice === "wait" ? choice : null;
      if (!cleanId || !cleanChoice) return reply({ ok: false, error: "参数无效" });
      if (!allow(`dropout-vote:${socket.id}`, 20, 60_000)) {
        return reply({ ok: false, error: "操作过于频繁，请稍后再试" });
      }
      const res = castDropoutVote(game, cleanId, me.id, cleanChoice);
      if (!res.ok) return reply({ ok: false, error: res.message });
      if (res.resolved) {
        const done = resolveDropoutVote(game, res.vote, cleanChoice, Date.now(), me.name);
        if (done) announceDropoutResult(io, game, done.vote);
        syncAfterDropoutResolution(io, game);
      }
      broadcastUpdate(io, game);
      return reply({ ok: true });
    }
  );

  /** 首页/对局大厅查询本机缓存的对局是否仍可继续（含是否处于暂停状态） */
  socket.on(
    "checkSessionStatus",
    ({ roomId, playerName }: { roomId?: string; playerName?: string } = {}) => {
      if (!allow(`session-status:${socket.id}`, 30, 60_000)) return;
      const cleanRoom = String(roomId ?? "").trim().slice(0, MAX_ROOM_ID_LENGTH);
      const cleanName = String(playerName ?? "").trim().slice(0, MAX_PLAYER_NAME_LENGTH);
      const game = cleanRoom ? rooms[cleanRoom] : undefined;
      const player =
        game && cleanName
          ? game.players.find((p) => !isAiPlayer(p) && p.name === cleanName)
          : undefined;
      const exists = Boolean(game && player);
      const canResume = Boolean(exists && game && game.phase !== "GAME_OVER");
      const humans = game ? game.players.filter((p) => !isAiPlayer(p)) : [];
      socket.emit("sessionStatus", {
        roomId: cleanRoom,
        playerName: cleanName,
        exists,
        roomExists: Boolean(game),
        canResume,
        phase: game?.phase ?? null,
        paused: typeof game?.gamePausedAt === "number",
        pausedByName: game?.gamePausedByName ?? null,
        currentEra: game?.currentEra ?? null,
        roundInEra: game?.roundInEra ?? null,
        globalRound: game?.globalRound ?? null,
        humanCount: humans.length,
        onlineHumanCount: humans.filter((p) => p.connected).length,
      });
    }
  );

  /** 房主（或任意玩家）新建房间前先要一个未占用的房号 */
  socket.on("requestRoomCode", () => {
    if (rejectStaleClient(socket)) return;
    if (!allow(`room-code:${socket.id}`, 10, 60_000)) {
      socket.emit("error", "操作过于频繁，请稍后再试");
      return;
    }
    socket.emit("roomCode", { roomId: generateRoomCode() });
  });

  socket.on("leaveGame", () => {
    performLeaveGame(io, socket);
    broadcastOnlinePlayers(io);
  });

  /** 暂存对局并返回首页：保留 reconnectToken 以便下次点「继续上次对局」无缝重连 */
  socket.on("suspendToLobby", ({ pauseIfActive }: { pauseIfActive?: boolean } = {}) => {
    const revokedBySuspend = onlinePresence.revokeInvitesBySocket(socket.id);
    notifyRevokedInvites(io, revokedBySuspend, "inviter_left");
    const roomId = getRoomId(socket);
    if (!roomId || !rooms[roomId]) {
      leaveAllGameRooms(socket);
      socket.emit("suspendedToLobby");
      broadcastOnlinePlayers(io);
      return;
    }
    const game = rooms[roomId];
    const player = game.players.find((p) => p.socketId === socket.id);
    if (player) {
      if (
        pauseIfActive &&
        game.gamePausedAt == null &&
        PAUSABLE_PHASES.has(game.phase) &&
        canPlayerControlPause(game, player)
      ) {
        pauseGameByPlayer(game, player);
      }
      player.connected = false;
      player.socketId = undefined;
      game.lastActivityAt = Date.now();
      appendSessionEvent(
        game,
        "presence",
        presencePayload(game, "suspend_to_lobby", player.id),
        player.id
      );
      syncPauseOnHumanOffline(game);
    }
    leaveAllGameRooms(socket);
    socket.emit("suspendedToLobby");
    broadcastUpdate(io, game);
    broadcastRoomList(io);
    broadcastOnlinePlayers(io);
  });

  /** 同步在线约局可见性与身份（默认关闭，登录持久化、游客本会话生效） */
  socket.on(
    "presenceSync",
    ({
      playerAuthToken,
      guestName,
      guestVisible,
      subscribe,
    }: {
      playerAuthToken?: string;
      guestName?: unknown;
      guestVisible?: unknown;
      subscribe?: boolean;
    } = {}) => {
      if (socket.data.isSuperAdmin) return;
      if (!allow(`presence:${socket.id}`, 40, 60_000)) return;
      const verified = verifyPlayerToken(playerAuthToken);
      if (verified?.id) socket.data.accountId = verified.id;
      else delete socket.data.accountId;
      const res = onlinePresence.syncConnection({
        socketId: socket.id,
        accountId: verified?.id,
        guestName,
        guestVisible,
        subscribe,
        ip: clientIp(socket),
      });
      notifyRevokedInvites(io, res.revoked, "inviter_left");
      if (!res.ok) {
        socket.emit("presenceError", { message: res.message || "无法开启在线可见" });
        emitOnlinePlayersToSocket(socket);
        emitOfficialMessagesToSocket(socket);
        return;
      }
      emitOnlinePlayersToSocket(socket);
      emitOfficialMessagesToSocket(socket);
      if (res.changed) {
        broadcastOnlinePlayers(io);
      }
    }
  );

  /** 拉取当前在线可见玩家列表并订阅后续变化 */
  socket.on("requestOnlinePlayers", () => {
    if (socket.data.isSuperAdmin) return;
    if (!allow(`presence-list:${socket.id}`, 30, 60_000)) return;
    onlinePresence.setSubscribed(socket.id, true, clientIp(socket));
    emitOnlinePlayersToSocket(socket);
  });

  /** 面板关闭或进入对局后取消在线花名册推送 */
  socket.on("unsubscribeOnlinePlayers", () => {
    onlinePresence.setSubscribed(socket.id, false);
  });

  /** 在大厅直接点「邀请」：先校验目标与频率，再原子建房并发送邀请 */
  socket.on(
    "createRoomAndInvite",
    ({
      name,
      playerAuthToken,
      targetPresenceId,
    }: {
      name?: unknown;
      playerAuthToken?: string;
      targetPresenceId?: string;
    } = {}) => {
      if (socket.data.isSuperAdmin) return;
      if (rejectStaleClient(socket)) return;
      const cleanTarget =
        typeof targetPresenceId === "string" ? targetPresenceId.trim() : "";
      if (!cleanTarget) {
        socket.emit("roomInviteError", { message: "未指定邀请对象" });
        return;
      }
      const verifiedAccount = verifyPlayerToken(playerAuthToken);
      const rawName = verifiedAccount
        ? typeof name === "string" && name.trim()
          ? name
          : verifiedAccount.nickname
        : name;
      const nick = validateNickname(rawName);
      if (!nick.ok) {
        socket.emit("roomInviteError", {
          message: nick.message,
          targetPresenceId: cleanTarget,
        });
        return;
      }
      if (!allowInviteAction(socket, !verifiedAccount, verifiedAccount?.id)) {
        socket.emit("roomInviteError", {
          message: "发送邀请太频繁了，稍后再试",
          targetPresenceId: cleanTarget,
        });
        return;
      }

      const ip = clientIp(socket);
      const syncRes = onlinePresence.syncConnection({
        socketId: socket.id,
        accountId: verifiedAccount?.id,
        ...(!verifiedAccount ? { guestName: nick.nickname } : {}),
        ip,
      });
      notifyRevokedInvites(io, syncRes.revoked, "inviter_left");

      const canRes = onlinePresence.canInviteTarget({
        fromSocketId: socket.id,
        targetPresenceId: cleanTarget,
        rooms,
      });
      if (!canRes.ok) {
        socket.emit("roomInviteError", {
          message: canRes.message,
          targetPresenceId: cleanTarget,
        });
        return;
      }
      if (!allow(`invite-recv:${canRes.target.identityKey}`, 5, 60_000)) {
        socket.emit("roomInviteError", {
          message: "对方刚收到不少邀请，请稍后再试",
          targetPresenceId: cleanTarget,
        });
        return;
      }
      if (Object.keys(rooms).length >= MAX_ROOMS) {
        socket.emit("roomInviteError", {
          message: "服务器房间已满，请稍后再试",
          targetPresenceId: cleanTarget,
        });
        return;
      }
      const gate = canCreateRoom(rooms, ip);
      if (!gate.ok) {
        socket.emit("roomInviteError", {
          message: gate.message,
          targetPresenceId: cleanTarget,
        });
        return;
      }

      if (socket.data.gameRoomId) {
        const detached = detachClaimedPlayer(socket);
        if (detached) broadcastUpdate(io, detached);
      }

      const roomId = generateRoomCode();
      const game = createInitialGame(roomId, []);
      game.createdByIp = ip;
      rooms[roomId] = game;

      leaveAllGameRooms(socket);
      socket.join(roomId);
      socket.data.gameRoomId = roomId;

      const newPlayer = createHumanPlayer(nick.nickname, socket.id, verifiedAccount);
      game.players.push(newPlayer);
      syncEnergyAfterRosterChange(game, newPlayer);
      game.logs.push(`👤 玩家 ${newPlayer.name} 加入游戏`);
      appendSessionEvent(
        game,
        "presence",
        presencePayload(game, "join", newPlayer.id),
        newPlayer.id
      );
      syncChatGroupsOnRosterChange(game);
      ensureRoomOwner(game, newPlayer.id);
      reconcileAiSeats(game);
      game.lastActivityAt = Date.now();
      armAutoHostStart(game);

      socket.emit("roomInviteAccepted", { roomId, playerName: newPlayer.name });
      emitPlayerJoinSideEffects(socket, game, newPlayer);
      broadcastUpdate(io, game);
      broadcastRoomList(io);

      const invRes = onlinePresence.createRoomInvite({
        fromSocketId: socket.id,
        fromRoomId: roomId,
        targetPresenceId: cleanTarget,
        rooms,
      });
      if (!invRes.ok) {
        socket.emit("roomInviteError", {
          message: invRes.message,
          targetPresenceId: cleanTarget,
        });
        broadcastOnlinePlayers(io);
        return;
      }

      const payload = buildIncomingInvitePayload(invRes.invite);
      for (const targetSid of invRes.targetSocketIds) {
        const targetSocket = io.sockets.sockets.get(targetSid);
        if (targetSocket && !targetSocket.data.isSuperAdmin) {
          targetSocket.emit("roomInviteReceived", payload);
        }
      }
      socket.emit("roomInviteSent", {
        inviteId: invRes.invite.inviteId,
        targetPresenceId: cleanTarget,
        targetName: invRes.invite.toName,
        cooldownUntil: invRes.cooldownUntil,
      });
      socket.emit("playerNotify", {
        type: "invite",
        message: `✅ 已创建房间 ${roomId} 并向 ${invRes.invite.toName} 发出邀请`,
      });
      emitOnlinePlayersToSocket(socket);
      broadcastOnlinePlayers(io);
    }
  );

  /** 向大厅空闲或等待开局中的玩家发送房间邀请 */
  socket.on(
    "sendRoomInvite",
    ({ targetPresenceId }: { targetPresenceId?: string } = {}) => {
      if (socket.data.isSuperAdmin) return;
      if (rejectStaleClient(socket)) return;
      const cleanTarget = typeof targetPresenceId === "string" ? targetPresenceId.trim() : "";
      if (!cleanTarget) {
        socket.emit("roomInviteError", { message: "未指定邀请对象" });
        return;
      }
      const ip = clientIp(socket);
      const identity = onlinePresence.getConnectionIdentity(socket.id);
      if (!allowInviteAction(socket, identity ? identity.isGuest : true, identity?.accountId)) {
        socket.emit("roomInviteError", {
          message: "发送邀请太频繁了，稍后再试",
          targetPresenceId: cleanTarget,
        });
        return;
      }
      const preCheck = onlinePresence.canInviteTarget({
        fromSocketId: socket.id,
        targetPresenceId: cleanTarget,
        rooms,
        fromRoomId: getRoomId(socket),
        fromIp: ip,
      });
      if (preCheck.ok && !allow(`invite-recv:${preCheck.target.identityKey}`, 5, 60_000)) {
        socket.emit("roomInviteError", {
          message: "对方刚收到不少邀请，请稍后再试",
          targetPresenceId: cleanTarget,
        });
        return;
      }
      const res = onlinePresence.createRoomInvite({
        fromSocketId: socket.id,
        fromRoomId: getRoomId(socket),
        targetPresenceId: cleanTarget,
        rooms,
        fromIp: ip,
      });
      if (!res.ok) {
        socket.emit("roomInviteError", {
          message: res.message,
          targetPresenceId: cleanTarget,
        });
        return;
      }
      const payload = buildIncomingInvitePayload(res.invite);
      for (const targetSid of res.targetSocketIds) {
        const targetSocket = io.sockets.sockets.get(targetSid);
        if (targetSocket && !targetSocket.data.isSuperAdmin) {
          targetSocket.emit("roomInviteReceived", payload);
        }
      }
      socket.emit("roomInviteSent", {
        inviteId: res.invite.inviteId,
        targetPresenceId: cleanTarget,
        targetName: res.invite.toName,
        cooldownUntil: res.cooldownUntil,
      });
      emitOnlinePlayersToSocket(socket);
    }
  );

  /** 主动撤回自己发出的邀请 */
  socket.on("cancelRoomInvite", ({ inviteId }: { inviteId?: string } = {}) => {
    if (socket.data.isSuperAdmin) return;
    if (rejectStaleClient(socket)) return;
    if (!allow(`invite-cancel:${socket.id}`, 20, 60_000)) return;
    const cleanId = typeof inviteId === "string" ? inviteId.trim() : "";
    if (!cleanId) return;
    const res = onlinePresence.cancelRoomInvite({
      inviteId: cleanId,
      requesterSocketId: socket.id,
    });
    if (!res.ok) {
      socket.emit("roomInviteError", { message: res.message });
      return;
    }
    notifyRevokedInvites(
      io,
      [
        {
          invite: res.invite,
          targetSocketIds: res.targetSocketIds,
          inviterSocketIds: res.inviterSocketIds,
        },
      ],
      "cancelled"
    );
  });

  /** 本次在线屏蔽某位邀请人（不暴露拉黑给对方） */
  socket.on("blockInviteSender", ({ inviteId }: { inviteId?: string } = {}) => {
    if (socket.data.isSuperAdmin) return;
    if (rejectStaleClient(socket)) return;
    if (!allow(`invite-block:${socket.id}`, 20, 60_000)) return;
    const cleanId = typeof inviteId === "string" ? inviteId.trim() : "";
    if (!cleanId) return;
    const res = onlinePresence.blockSenderByInvite({
      inviteId: cleanId,
      responderSocketId: socket.id,
    });
    if (!res.ok) {
      socket.emit("roomInviteError", { message: res.message });
      return;
    }
    for (const sid of res.responderSocketIds) {
      const s = io.sockets.sockets.get(sid);
      if (!s || s.data.isSuperAdmin) continue;
      for (const dismissedId of res.dismissedInviteIds) {
        s.emit("roomInviteCancelled", {
          inviteId: dismissedId,
          reason: "resolved_elsewhere",
        });
      }
      emitOnlinePlayersToSocket(s);
    }
    for (const inviterSid of res.inviterSocketIds) {
      const inviterSocket = io.sockets.sockets.get(inviterSid);
      if (inviterSocket && !inviterSocket.data.isSuperAdmin) {
        inviterSocket.emit("playerNotify", {
          type: "invite",
          message: `${res.responderName} 暂不方便加入`,
        });
        inviterSocket.emit("roomInviteStatusUpdate", {
          inviteId: res.invite.inviteId,
          status: "declined",
          targetName: res.responderName,
        });
        emitOnlinePlayersToSocket(inviterSocket);
      }
    }
  });

  /** 解除对某位玩家的单人屏蔽 */
  socket.on("unblockInviteSender", ({ targetPresenceId }: { targetPresenceId?: string } = {}) => {
    if (socket.data.isSuperAdmin) return;
    if (!allow(`invite-block:${socket.id}`, 20, 60_000)) return;
    const cleanTarget = typeof targetPresenceId === "string" ? targetPresenceId.trim() : "";
    if (!cleanTarget) return;
    const res = onlinePresence.unblockSender({
      socketId: socket.id,
      targetPresenceId: cleanTarget,
    });
    if (res.ok) {
      emitOnlinePlayersToSocket(socket);
    }
  });

  /** 响应收到的房间邀请（接受时一步到位原子核验并入房） */
  socket.on(
    "respondRoomInvite",
    ({
      inviteId,
      accept,
      desiredName,
      playerAuthToken,
    }: {
      inviteId?: string;
      accept?: boolean;
      desiredName?: unknown;
      playerAuthToken?: string;
    } = {}) => {
      if (socket.data.isSuperAdmin) return;
      if (rejectStaleClient(socket)) return;
      if (!allow(`invite-resp:${socket.id}`, 20, 60_000)) {
        socket.emit("roomInviteError", { message: "操作过于频繁，请稍后再试" });
        return;
      }
      const cleanId = typeof inviteId === "string" ? inviteId.trim() : "";
      if (!cleanId) return;

      if (!accept) {
        const res = onlinePresence.declineRoomInvite({
          inviteId: cleanId,
          responderSocketId: socket.id,
        });
        if (!res.ok) {
          socket.emit("roomInviteError", {
            message: res.message,
            inviteId: cleanId,
            dismiss: true,
          });
          return;
        }
        for (const otherSid of res.responderOtherSocketIds) {
          const other = io.sockets.sockets.get(otherSid);
          if (other && !other.data.isSuperAdmin) {
            other.emit("roomInviteCancelled", {
              inviteId: cleanId,
              reason: "resolved_elsewhere",
            });
          }
        }
        for (const inviterSid of res.inviterSocketIds) {
          const inviterSocket = io.sockets.sockets.get(inviterSid);
          if (inviterSocket && !inviterSocket.data.isSuperAdmin) {
            inviterSocket.emit("playerNotify", {
              type: "invite",
              message: `${res.responderName} 暂不方便加入`,
            });
            inviterSocket.emit("roomInviteStatusUpdate", {
              inviteId: cleanId,
              status: "declined",
              targetName: res.responderName,
            });
            emitOnlinePlayersToSocket(inviterSocket);
          }
        }
        return;
      }

      const peek = onlinePresence.peekInviteForResponder({
        inviteId: cleanId,
        responderSocketId: socket.id,
        rooms,
      });
      if (!peek.ok) {
        socket.emit("roomInviteError", {
          message: peek.message,
          inviteId: cleanId,
          dismiss: true,
        });
        return;
      }

      const targetGame = rooms[peek.invite.roomId];
      if (!targetGame) {
        socket.emit("roomInviteError", {
          message: "房间已解散",
          inviteId: cleanId,
          dismiss: true,
        });
        return;
      }

      const currentRoomId = getRoomId(socket);
      const currentGame = currentRoomId ? rooms[currentRoomId] : undefined;
      if (currentRoomId && currentRoomId !== targetGame.roomId && currentGame) {
        if (currentGame.phase !== "ROOM_WAITING") {
          socket.emit("roomInviteError", { message: "你当前正在对局中，无法切换房间" });
          return;
        }
      }

      const verifiedAccount = verifyPlayerToken(playerAuthToken);
      const currentSeat = currentGame?.players.find((p) => p.socketId === socket.id);
      const rawCandidateName = verifiedAccount
        ? verifiedAccount.nickname || verifiedAccount.username
        : onlinePresence.getGuestName(socket.id) ||
          currentSeat?.name ||
          (typeof desiredName === "string" ? desiredName : "");
      const nickCheck = validateNickname(rawCandidateName);
      if (!nickCheck.ok) {
        socket.emit("roomInviteError", {
          message: "先设置一个合法昵称再加入房间",
        });
        return;
      }

      let finalName = nickCheck.nickname;
      let renamedFrom: string | undefined;
      const existingSameName = targetGame.players.find((p) => p.name === finalName);
      let reclaimSeat =
        existingSameName &&
        !isAiPlayer(existingSameName) &&
        verifiedAccount &&
        existingSameName.accountId === verifiedAccount.id
          ? existingSameName
          : undefined;
      if (existingSameName && !reclaimSeat) {
        const disambiguated = disambiguateNickname(finalName, targetGame);
        if (!disambiguated) {
          socket.emit("roomInviteError", {
            message: "目标房间已有同名玩家，请改名后再加入",
          });
          return;
        }
        renamedFrom = finalName;
        finalName = disambiguated;
      }

      if (!reclaimSeat && targetGame.players.length >= MAX_SEATS) {
        const hasAiToReplace = targetGame.players.some((p) => isAiPlayer(p));
        if (!hasAiToReplace) {
          socket.emit("roomInviteError", {
            message: "房间已满 6 人",
            inviteId: cleanId,
            dismiss: true,
          });
          return;
        }
      }

      // 所有前置核验通过：消费邀请并原子执行退旧房 + 入新房
      const consumed = onlinePresence.consumeInvite(cleanId, socket.id);
      for (const otherSid of consumed.responderOtherSocketIds) {
        const other = io.sockets.sockets.get(otherSid);
        if (other && !other.data.isSuperAdmin) {
          other.emit("roomInviteCancelled", {
            inviteId: cleanId,
            reason: "resolved_elsewhere",
          });
        }
      }

      if (currentRoomId && currentRoomId !== targetGame.roomId && currentGame) {
        performLeaveGame(io, socket);
      } else if (socket.data.gameRoomId && socket.data.gameRoomId !== targetGame.roomId) {
        const detached = detachClaimedPlayer(socket);
        if (detached) broadcastUpdate(io, detached);
      }

      if (reclaimSeat?.connected && reclaimSeat.socketId && reclaimSeat.socketId !== socket.id) {
        const oldSocket = io.sockets.sockets.get(reclaimSeat.socketId);
        if (oldSocket) {
          oldSocket.leave(targetGame.roomId);
          delete oldSocket.data.gameRoomId;
          delete oldSocket.data.playerId;
          oldSocket.emit("sessionReplaced", { message: "你的身份已在其他页面登录" });
          emitOfficialMessagesToSocket(oldSocket);
        }
      }

      if (!reclaimSeat && targetGame.players.length >= MAX_SEATS) {
        const lastAi = [...targetGame.players].reverse().find((p) => isAiPlayer(p));
        if (lastAi && removeAiPlayer(targetGame, lastAi.id)) {
          if (targetGame.aiSeats != null && targetGame.aiSeats > 0) {
            targetGame.aiSeats = Math.max(0, targetGame.aiSeats - 1);
          }
          targetGame.logs.push(`🤖 受邀玩家进房，AI「${lastAi.name}」让出座位`);
        }
      }

      leaveAllGameRooms(socket);
      socket.join(targetGame.roomId);
      socket.data.gameRoomId = targetGame.roomId;

      let joinedPlayer: Player;
      if (reclaimSeat) {
        if (verifiedAccount && !reclaimSeat.accountId) {
          reclaimSeat.accountId = verifiedAccount.id;
          reclaimSeat.accountUsername = verifiedAccount.username;
        }
        if (reclaimSeat.accountId) {
          reclaimSeat.equippedTag = buildEquippedTagView(reclaimSeat.accountId);
        }
        const rejoining = !reclaimSeat.connected;
        bindPlayerSocket(io, targetGame, reclaimSeat, socket, { rejoining });
        appendSessionEvent(
          targetGame,
          "presence",
          presencePayload(targetGame, rejoining ? "rejoin" : "reconnect", reclaimSeat.id),
          reclaimSeat.id
        );
        joinedPlayer = reclaimSeat;
      } else {
        const newPlayer = createHumanPlayer(finalName, socket.id, verifiedAccount);
        targetGame.players.push(newPlayer);
        syncEnergyAfterRosterChange(targetGame, newPlayer);
        targetGame.logs.push(`👤 玩家 ${newPlayer.name} 接受邀请加入房间`);
        appendSessionEvent(
          targetGame,
          "presence",
          presencePayload(targetGame, "join", newPlayer.id),
          newPlayer.id
        );
        joinedPlayer = newPlayer;
      }

      syncChatGroupsOnRosterChange(targetGame);
      ensureRoomOwner(targetGame, joinedPlayer.id);
      const humansAfter = targetGame.players.filter((p) => !isAiPlayer(p)).length;
      if (targetGame.targetSeats != null && humansAfter > targetGame.targetSeats) {
        targetGame.targetSeats = Math.min(MAX_SEATS, humansAfter);
      }
      reconcileAiSeats(targetGame);
      targetGame.lastActivityAt = Date.now();
      armAutoHostStart(targetGame);

      // 先下发 roomInviteAccepted 保存本地会话，再发 playerJoined 写入重连凭证
      socket.emit("roomInviteAccepted", {
        roomId: targetGame.roomId,
        playerName: joinedPlayer.name,
        ...(renamedFrom ? { renamedFrom } : {}),
      });
      emitPlayerJoinSideEffects(socket, targetGame, joinedPlayer);
      broadcastUpdate(io, targetGame);

      if (renamedFrom) {
        socket.emit("playerNotify", {
          type: "invite",
          message: `房间内已有同名玩家，已为你使用昵称「${joinedPlayer.name}」加入`,
        });
      }
      for (const inviterSid of consumed.inviterSocketIds) {
        const inviterSocket = io.sockets.sockets.get(inviterSid);
        if (inviterSocket && !inviterSocket.data.isSuperAdmin) {
          inviterSocket.emit("playerNotify", {
            type: "invite",
            message: `🎉 ${joinedPlayer.name} 已接受邀请加入房间`,
          });
          inviterSocket.emit("roomInviteStatusUpdate", {
            inviteId: cleanId,
            status: "accepted",
            targetName: joinedPlayer.name,
          });
          emitOnlinePlayersToSocket(inviterSocket);
        }
      }
      if (humansAfter >= MAX_SEATS) {
        revokeRoomInvites(io, targetGame.roomId, "room_full");
      }
      syncRecruitAfterRoomChange(io, targetGame);
      broadcastRoomList(io);
      broadcastOnlinePlayers(io);
    }
  );

  /** 玩家主动暂停对局（房主 / 讲解员；房主掉线时在场真人也可操作） */
  socket.on("playerPauseGame", () => {
    if (rejectStaleClient(socket)) return;
    const roomId = getRoomId(socket);
    const game = roomId ? rooms[roomId] : undefined;
    if (!game) return;
    const actor = controllerOfSocket(game, socket.id);
    if (!actor) return;
    const result = pauseGameByPlayer(game, actor);
    if (!result.ok) {
      socket.emit("error", result.message);
      return;
    }
    appendSessionEvent(
      game,
      "game_pause",
      {
        action: "pause",
        phase: game.phase,
        globalRound: game.globalRound,
        currentEra: game.currentEra,
        roundInEra: game.roundInEra,
        byGuide: actor.isGuide,
      },
      actor.id
    );
    broadcastUpdate(io, game);
    io.to(game.roomId).emit("playerNotify", {
      type: "system_host",
      message: actor.isGuide
        ? `⏸ 讲解员 ${actor.name} 暂停了游戏`
        : `⏸ ${actor.name} 暂停了对局`,
    });
  });

  /** 玩家恢复已暂停的对局 */
  socket.on("playerResumeGame", () => {
    if (rejectStaleClient(socket)) return;
    const roomId = getRoomId(socket);
    const game = roomId ? rooms[roomId] : undefined;
    if (!game) return;
    const actor = controllerOfSocket(game, socket.id);
    if (!actor) return;
    const result = resumeGameByPlayer(game, actor);
    if (!result.ok) {
      socket.emit("error", result.message);
      return;
    }
    appendSessionEvent(
      game,
      "game_pause",
      {
        action: "resume",
        pausedDeltaMs: result.pausedDeltaMs,
        phase: game.phase,
        globalRound: game.globalRound,
        currentEra: game.currentEra,
        roundInEra: game.roundInEra,
        byGuide: actor.isGuide,
      },
      actor.id
    );
    tryAdvancePhase(game);
    broadcastUpdate(io, game);
    io.to(game.roomId).emit("playerNotify", {
      type: "system_host",
      message: actor.isGuide
        ? `▶️ 讲解员 ${actor.name} 继续了游戏`
        : `▶️ ${actor.name} 恢复了对局`,
    });
    if (AI_BOT_ENABLED) {
      void handleAIPhase(game, io);
    }
  });

  /** 已入房但未收到状态时拉取全量（与 joinGame 后 gameUpdate 一致） */
  socket.on("requestGameState", () => {
    const roomId = getRoomId(socket);
    if (!roomId || !rooms[roomId]) return;
    const game = rooms[roomId];
    emitSerializedGameUpdate(socket, game);
  });

  // === 自助开局（产品版：不需要主持人） ===
  // 房主在等待房选目标人数、AI 人数/难度并直接开局；管理端仍可覆盖。
  socket.on("playerUpdateRoom", ({ aiSeats, targetSeats, aiDifficulty, fillAi, ownerOnlyInvite, dropoutPolicy } = {} as {
    aiSeats?: number;
    targetSeats?: number;
    aiDifficulty?: string;
    fillAi?: boolean;
    ownerOnlyInvite?: boolean;
    dropoutPolicy?: string;
  }) => {
    if (rejectStaleClient(socket)) return;
    const roomId = getRoomId(socket);
    const game = roomId ? rooms[roomId] : undefined;
    if (!game) return;
    const controller = controllerOfSocket(game, socket.id);
    if (!controller) return;
    if (!canControlRoom(controller)) {
      socket.emit("error", "只有房主或讲解员可以设置对局");
      return;
    }
    if (game.phase !== "ROOM_WAITING") {
      socket.emit("error", "对局已经开始，不能再改设置");
      return;
    }
    const humans = game.players.filter((p) => !isAiPlayer(p)).length;
    if (targetSeats != null) {
      const minTarget = Math.max(MIN_PLAYERS_TO_START, humans);
      const nextTarget = Math.max(minTarget, Math.min(MAX_SEATS, Math.floor(Number(targetSeats) || MAX_SEATS)));
      game.targetSeats = nextTarget;
      if (game.aiSeats != null && humans + game.aiSeats > nextTarget) {
        game.aiSeats = Math.max(0, nextTarget - humans);
      }
    }
    if (fillAi === true) {
      const desiredTarget = Math.max(
        MIN_PLAYERS_TO_START,
        Math.min(MAX_SEATS, game.targetSeats ?? MAX_SEATS)
      );
      game.targetSeats = desiredTarget;
      game.aiSeats = Math.max(0, desiredTarget - humans);
    } else if (aiSeats != null) {
      const seatCap = Math.max(humans, Math.min(MAX_SEATS, game.targetSeats ?? MAX_SEATS));
      const maxAi = Math.max(0, Math.min(5, seatCap - humans));
      game.aiSeats = Math.max(0, Math.min(maxAi, Math.floor(Number(aiSeats) || 0)));
    }
    if (typeof aiDifficulty === "string" && aiDifficulty) {
      game.aiDifficulty = normalizeDifficulty(aiDifficulty);
      for (const p of game.players) {
        if (isAiPlayer(p)) p.aiDifficulty = game.aiDifficulty;
      }
    }
    if (typeof ownerOnlyInvite === "boolean") {
      game.ownerOnlyInvite = ownerOnlyInvite;
    }
    if (dropoutPolicy === "vote" || dropoutPolicy === "host") {
      if (game.dropoutPolicy !== dropoutPolicy) {
        game.dropoutPolicy = dropoutPolicy;
        game.logs.push(
          dropoutPolicy === "host"
            ? "🗳 掉线处理改为「房主决定」（开局后锁定）"
            : "🗳 掉线处理改为「大家投票」（开局后锁定）"
        );
      }
    }
    const synced = syncAiSeatsToRoom(game);
    if (!synced.ok) socket.emit("error", synced.message ?? "AI 补位失败");
    armAutoHostStart(game);
    syncRecruitAfterRoomChange(io, game);
    broadcastUpdate(io, game);
    broadcastRoomList(io);
  });

  /** 本房任意真人（含讲解员）在等待房给某位 AI 随机换名或自定义名字 */
  socket.on(
    "playerRenameAi",
    (
      payload: { playerId?: unknown; mode?: unknown; name?: unknown; expectedRevision?: unknown } = {},
      ack?: (res: { ok: boolean; playerId?: string; name?: string; error?: string }) => void
    ) => {
      const replyErr = (error: string) => {
        if (typeof ack === "function") ack({ ok: false, error });
        else socket.emit("error", error);
      };
      if (rejectStaleClient(socket)) {
        replyErr("客户端版本已更新，请刷新页面后重试");
        return;
      }
      if (!allow(`rename-ai:${socket.id}`, 40, 60_000)) {
        replyErr("操作过于频繁，请稍后再试");
        return;
      }
      const roomId = getRoomId(socket);
      const game = roomId ? rooms[roomId] : undefined;
      if (!game) {
        replyErr("当前房间不存在");
        return;
      }
      const actor = controllerOfSocket(game, socket.id);
      if (!actor) {
        replyErr("未找到玩家座位");
        return;
      }
      if (game.phase !== "ROOM_WAITING") {
        replyErr("对局已开始，不能再改 AI 名字");
        return;
      }
      const playerId = typeof payload?.playerId === "string" ? payload.playerId.trim() : "";
      const mode = payload?.mode === "custom" ? "custom" : payload?.mode === "reroll" ? "reroll" : null;
      if (!playerId || !mode) {
        replyErr("参数无效，请重试");
        return;
      }
      const lockError = aiEditLockBlocker(game, playerId, actor.id);
      if (lockError) {
        replyErr(lockError);
        return;
      }
      if (payload?.expectedRevision != null) {
        const expected = Number(payload.expectedRevision);
        if (Number.isFinite(expected) && expected !== (game.aiRosterRevision ?? 0)) {
          replyErr("刚被其他人改过了，请看一下最新的名字再改");
          return;
        }
      }
      const res = renameAiPlayer(game, playerId, {
        mode,
        name: typeof payload.name === "string" ? payload.name : undefined,
      });
      if (!res.ok) {
        replyErr(res.error);
        return;
      }
      game.aiRosterRevision = (game.aiRosterRevision ?? 0) + 1;
      releaseAiEditLock(game, res.player.id);
      game.lastActivityAt = Date.now();
      game.logs.push(`🔧 ${actor.name} 把 AI 改名为「${res.newName}」`);
      broadcastUpdate(io, game);
      broadcastRoomList(io);
      if (typeof ack === "function") {
        ack({ ok: true, playerId: res.player.id, name: res.newName });
      }
    }
  );

  /** 点开某个 AI 的改名框时先占 30 秒编辑锁，别人看到「xxx 正在修改」 */
  socket.on(
    "acquireAiEditLock",
    (
      { playerId } = {} as { playerId?: unknown },
      ack?: (res: { ok: boolean; error?: string; until?: number }) => void
    ) => {
      const reply = typeof ack === "function" ? ack : () => {};
      const roomId = getRoomId(socket);
      const game = roomId ? rooms[roomId] : undefined;
      if (!game) return reply({ ok: false, error: "当前房间不存在" });
      const actor = controllerOfSocket(game, socket.id);
      if (!actor) return reply({ ok: false, error: "未找到玩家座位" });
      if (game.phase !== "ROOM_WAITING") {
        return reply({ ok: false, error: "对局已开始，不能再改 AI" });
      }
      const cleanId = String(playerId ?? "");
      const target = game.players.find((p) => p.id === cleanId && isAiPlayer(p));
      if (!target) return reply({ ok: false, error: "找不到该 AI 玩家" });
      const blocker = aiEditLockBlocker(game, cleanId, actor.id);
      if (blocker) return reply({ ok: false, error: blocker });
      if (!game.aiEditLocks) game.aiEditLocks = {};
      const until = Date.now() + AI_EDIT_LOCK_MS;
      game.aiEditLocks[cleanId] = { holderId: actor.id, holderName: actor.name, until };
      broadcastUpdate(io, game);
      return reply({ ok: true, until });
    }
  );

  socket.on("releaseAiEditLock", ({ playerId } = {} as { playerId?: unknown }) => {
    const roomId = getRoomId(socket);
    const game = roomId ? rooms[roomId] : undefined;
    if (!game) return;
    const actor = controllerOfSocket(game, socket.id);
    if (!actor) return;
    const cleanId = String(playerId ?? "");
    if (game.aiEditLocks?.[cleanId]?.holderId === actor.id) {
      delete game.aiEditLocks[cleanId];
      broadcastUpdate(io, game);
    }
  });

  /**
   * 踢人（D3）：等待房直接移出；局中改成 AI 接管，座位与财富不丢。
   */
  socket.on(
    "playerKickPlayer",
    (
      { targetPlayerId } = {} as { targetPlayerId?: unknown },
      ack?: (res: { ok: boolean; error?: string }) => void
    ) => {
      const reply = typeof ack === "function" ? ack : () => {};
      if (rejectStaleClient(socket)) return reply({ ok: false, error: CLIENT_UPDATE_MESSAGE });
      const roomId = getRoomId(socket);
      const game = roomId ? rooms[roomId] : undefined;
      if (!game) return reply({ ok: false, error: "当前房间不存在" });
      const actor = controllerOfSocket(game, socket.id);
      if (!actor || !canControlRoom(actor)) {
        return reply({ ok: false, error: "只有房主或讲解员可以踢人" });
      }
      const cleanId = String(targetPlayerId ?? "");
      const target = game.players.find((p) => p.id === cleanId);
      if (!target) return reply({ ok: false, error: "找不到该玩家" });
      if (!actor.isGuide && target.id === actor.id) {
        return reply({ ok: false, error: "不能踢自己" });
      }
      if (!allow(`kick-player:${socket.id}`, 10, 60_000)) {
        return reply({ ok: false, error: "操作过于频繁，请稍后再试" });
      }

      if (game.phase === "ROOM_WAITING") {
        const idx = game.players.findIndex((p) => p.id === target.id);
        if (idx < 0) return reply({ ok: false, error: "找不到该玩家" });
        game.players.splice(idx, 1);
        game.readyPlayers.delete(target.id);
        ensureRoomOwner(game);
        syncChatGroupsOnRosterChange(game);
        syncEnergyAfterRosterChange(game);
        appendSessionEvent(
          game,
          "presence",
          presencePayload(game, "kick", target.id),
          target.id
        );
        game.logs.push(`🚪 ${actor.name} 把 ${target.name} 移出了房间`);
        detachKickedPlayerSocket(io, game.roomId, target.socketId);
        broadcastUpdate(io, game);
        broadcastRoomList(io);
        broadcastOnlinePlayers(io);
        return reply({ ok: true });
      }

      // 局中：座位保留，改成 AI 接管
      if (isAiPlayer(target)) return reply({ ok: false, error: "AI 座位不能这样移出" });
      const kickedSocketId = target.socketId;
      target.connected = false;
      target.ready = false;
      target.socketId = undefined;
      target.offlineSince = Date.now();
      target.aiTakeover = true;
      target.kickedFromSeat = true;
      target.aiTakeoverStartedAt = Date.now();
      target.aiTakeoverRounds = target.aiTakeoverRounds ?? 0;
      game.readyPlayers.delete(target.id);
      appendSessionEvent(
        game,
        "presence",
        presencePayload(game, "kick_ai_takeover", target.id),
        target.id
      );
      game.logs.push(`🚪 ${actor.name} 把 ${target.name} 移出对局，座位由 AI 接管`);
      detachKickedPlayerSocket(io, game.roomId, kickedSocketId);
      syncAfterDropoutResolution(io, game);
      return reply({ ok: true });
    }
  );

  socket.on(
    "playerPublishRecruit",
    ({
      message,
      tags,
      playerAuthToken,
    }: { message?: unknown; tags?: unknown; playerAuthToken?: string } = {}) => {
      if (rejectStaleClient(socket)) return;
      if (!allow(`recruit-pub:${socket.id}`, 12, 60_000)) {
        socket.emit("recruitActionResult", {
          ok: false,
          action: "publish",
          message: "操作过于频繁，请稍后再试",
        });
        return;
      }
      const roomId = getRoomId(socket);
      const game = roomId ? rooms[roomId] : undefined;
      if (!game) return;
      const me = game.players.find((p) => p.socketId === socket.id);
      if (me && !me.accountId && typeof playerAuthToken === "string") {
        const verified = verifyPlayerToken(playerAuthToken);
        if (verified) {
          me.accountId = verified.id;
          me.accountUsername = verified.username;
          me.equippedTag = buildEquippedTagView(verified.id);
          socket.data.accountId = verified.id;
        }
      }
      const res = publishRoomRecruitment(game, me, { message, tags });
      if (!res.ok) {
        socket.emit("recruitActionResult", {
          ok: false,
          action: "publish",
          message: res.message,
        });
        return;
      }
      broadcastUpdate(io, game);
      broadcastPublicRecruitRooms(io);
      socket.emit("recruitActionResult", {
        ok: true,
        action: "publish",
        message: "已发布到公开招人看板",
      });
    }
  );

  socket.on("playerCloseRecruit", () => {
    if (rejectStaleClient(socket)) return;
    const roomId = getRoomId(socket);
    const game = roomId ? rooms[roomId] : undefined;
    if (!game) return;
    const me = game.players.find((p) => p.socketId === socket.id);
    const res = closeRoomRecruitment(game, me);
    if (!res.ok) {
      socket.emit("recruitActionResult", {
        ok: false,
        action: "close",
        message: res.message,
      });
      return;
    }
    broadcastUpdate(io, game);
    broadcastPublicRecruitRooms(io);
    socket.emit("recruitActionResult", {
      ok: true,
      action: "close",
      message: "已撤下本房招人公告",
    });
  });

  socket.on(
    "playerSummonIdlePlayers",
    ({ playerAuthToken }: { playerAuthToken?: string } = {}) => {
      if (rejectStaleClient(socket)) return;
      if (!allow(`recruit-summon:${socket.id}`, 6, 60_000)) {
        socket.emit("recruitActionResult", {
          ok: false,
          action: "summon",
          message: "操作过于频繁，请稍后再试",
        });
        return;
      }
      const roomId = getRoomId(socket);
      const game = roomId ? rooms[roomId] : undefined;
      if (!game) return;
      const me = game.players.find((p) => p.socketId === socket.id);
      if (me && !me.accountId && typeof playerAuthToken === "string") {
        const verified = verifyPlayerToken(playerAuthToken);
        if (verified) {
          me.accountId = verified.id;
          me.accountUsername = verified.username;
          me.equippedTag = buildEquippedTagView(verified.id);
          socket.data.accountId = verified.id;
        }
      }
      const perm = canManageRoomRecruitment(game, me);
      if (!perm.ok) {
        socket.emit("recruitActionResult", {
          ok: false,
          action: "summon",
          message: perm.message,
        });
        return;
      }
      const now = Date.now();
      reconcileRoomRecruitment(game, now);
      if (!game.recruitment) {
        broadcastPublicRecruitRooms(io);
        socket.emit("recruitActionResult", {
          ok: false,
          action: "summon",
          message: "请先发布公开招人公告，再一键召唤空闲玩家",
        });
        return;
      }
      const cd = checkSummonCooldown(game, now);
      if (!cd.ok) {
        socket.emit("recruitActionResult", {
          ok: false,
          action: "summon",
          message: cd.message,
        });
        return;
      }

      const res = onlinePresence.summonIdlePlayersForRoom({
        fromSocketId: socket.id,
        fromRoomId: roomId,
        rooms,
        fromIp: clientIp(socket),
        recruitMessage: game.recruitment.message,
        recruitTags: game.recruitment.tags,
        now,
      });
      if (!res.ok) {
        socket.emit("recruitActionResult", {
          ok: false,
          action: "summon",
          message: res.message,
        });
        return;
      }

      for (const item of res.sent) {
        const payload = buildIncomingInvitePayload(item.invite);
        for (const targetSid of item.targetSocketIds) {
          const targetSocket = io.sockets.sockets.get(targetSid);
          if (targetSocket && !targetSocket.data.isSuperAdmin) {
            targetSocket.emit("roomInviteReceived", payload);
          }
        }
      }

      if (res.sent.length > 0) {
        game.recruitment.lastSummonAt = now;
        broadcastUpdate(io, game);
        emitOnlinePlayersToSocket(socket);
        broadcastOnlinePlayers(io);
        socket.emit("recruitActionResult", {
          ok: true,
          action: "summon",
          sentCount: res.sent.length,
          message: `已向 ${res.sent.length} 位公开在线的空闲玩家发出召集邀请`,
        });
      } else {
        socket.emit("recruitActionResult", {
          ok: true,
          action: "summon",
          sentCount: 0,
          message: "当前大厅暂无可召唤的公开空闲玩家，你的房间已挂在「正在招人」看板上",
        });
      }
    }
  );

  socket.on("playerStartGame", async () => {
    if (rejectStaleClient(socket)) return;
    const roomId = getRoomId(socket);
    const game = roomId ? rooms[roomId] : undefined;
    if (!game) return;
    const actor = controllerOfSocket(game, socket.id);
    if (!actor) return;
    if (!canControlRoom(actor)) {
      socket.emit("error", "只有房主或讲解员可以开始对局");
      return;
    }
    if (game.phase !== "ROOM_WAITING") {
      socket.emit("error", "对局已经开始了");
      return;
    }
    if (!allow(`player-start:${socket.id}`, 5, 30_000)) {
      socket.emit("error", "操作过于频繁，请稍后再试");
      return;
    }
    const filled = ensureAiSeatsFilled(game);
    if (!filled.ok) {
      socket.emit("error", filled.message);
      broadcastUpdate(io, game);
      return;
    }
    if (filled.added > 0) broadcastUpdate(io, game);
    if (AI_CONFIG.strictAgent) {
      const preflight = await verifyAiAgents(game);
      applyAiPreflightToGame(game, preflight);
      broadcastUpdate(io, game);
      if (!preflight.ok) {
        // 结构化失败信息：房主可直接在等待房换模型（见 playerFixAiModel）
        socket.emit("aiPreflightBlocked", {
          at: preflight.at,
          failures: preflight.failures.map((f) => ({
            playerId: f.playerId,
            name: f.name,
            slot: f.slot,
            model: f.model,
            reason: f.reason ?? "模型连接检测失败",
            hint: f.hint ?? "换一个可用模型后重试。",
            message: f.message,
          })),
          alternatives: preflight.alternatives ?? [],
        });
        socket.emit(
          "error",
          `AI 玩家还没准备好：${preflight.failures
            .map((f) => `${f.name}（${f.reason ?? f.message}）`)
            .join("；")}`
        );
        return;
      }
    }
    // await 期间阶段可能被自动主持推进，必须重新校验
    if (!rooms[game.roomId] || game.phase !== "ROOM_WAITING") return;
    const result = startGameNow(io, game, "player");
    if (!result.ok) {
      socket.emit("error", result.message);
    } else {
      revokeRoomInvites(io, game.roomId, "room_started");
      syncRecruitAfterRoomChange(io, game);
    }
    broadcastRoomList(io);
    broadcastOnlinePlayers(io);
  });

  /**
   * 预检失败后，房主在等待房一键把某个 AI 换成可用模型。
   * 这样模型下架/欠费时不必等管理员，也不会把房主卡死在「开始对局」。
   */
  socket.on(
    "playerFixAiModel",
    async (
      { playerId, model, expectedRevision } = {} as {
        playerId?: string;
        model?: string;
        expectedRevision?: number;
      },
      ack?: (res: unknown) => void
    ) => {
      const reply = typeof ack === "function" ? ack : () => {};
      const roomId = getRoomId(socket);
      const game = roomId ? rooms[roomId] : undefined;
      if (!game) return reply({ ok: false, error: "当前房间不存在或已关闭" });
      const actor = controllerOfSocket(game, socket.id);
      if (!actor) {
        return reply({ ok: false, error: "只有本房玩家可以更换 AI 模型" });
      }
      if (game.phase !== "ROOM_WAITING") {
        return reply({ ok: false, error: "对局已开始，不能更换 AI 模型" });
      }
      if (!allow(`ai-fix:${socket.id}`, 10, 60_000)) {
        return reply({ ok: false, error: "操作过于频繁，请稍后再试" });
      }
      const lockError = aiEditLockBlocker(game, String(playerId ?? ""), actor.id);
      if (lockError) return reply({ ok: false, error: lockError });
      if (expectedRevision != null) {
        const expected = Number(expectedRevision);
        if (Number.isFinite(expected) && expected !== (game.aiRosterRevision ?? 0)) {
          return reply({ ok: false, error: "刚被其他人改过了，请看一下最新配置再换" });
        }
      }
      const target = game.players.find((p) => p.id === String(playerId ?? "") && isAiPlayer(p));
      if (!target) return reply({ ok: false, error: "找不到该 AI 玩家" });
      const cleanModel = String(model ?? "").trim().slice(0, 120);
      if (!cleanModel) return reply({ ok: false, error: "请选择一个要换成的模型" });
      if (/[\s\r\n<>]/.test(cleanModel)) {
        return reply({ ok: false, error: "模型名称包含非法字符" });
      }
      // 只允许换到目录里真实存在的模型，避免房主把座位写成随意字符串
      const catalog = getProductAiModelCatalog();
      const allowed = new Set<string>([
        ...catalog.suggestedModels,
        ...catalog.defaultSeatModels,
        ...(catalog.defaultModel ? [catalog.defaultModel] : []),
      ]);
      if (allowed.size > 0 && !allowed.has(cleanModel)) {
        return reply({ ok: false, error: "该模型不在可选列表内，请从建议里选择" });
      }
      const health = getModelHealth(cleanModel);
      if (health && !health.ok) {
        return reply({
          ok: false,
          error: `${cleanModel} 最近一次检测不可用（${health.title ?? "未知原因"}），换一个试试。`,
        });
      }
      const res = setAiPlayerModel(game, target.id, cleanModel);
      if (!res.ok) return reply({ ok: false, error: res.error });
      game.aiRosterRevision = (game.aiRosterRevision ?? 0) + 1;
      releaseAiEditLock(game, target.id);
      game.logs.push(`🔧 ${actor.name} 把 AI「${target.name}」的模型换成 ${cleanModel}`);
      broadcastUpdate(io, game);

      const preflight = await verifyAiAgents(game, { force: true });
      applyAiPreflightToGame(game, preflight);
      broadcastUpdate(io, game);
      if (!preflight.ok) {
        return reply({
          ok: false,
          error: `换成 ${cleanModel} 后仍未通过检测：${preflight.failures
            .map((f) => f.reason ?? f.message)
            .join("；")}`,
        });
      }
      return reply({ ok: true, model: cleanModel, name: target.name });
    }
  );

  /** 终局后当前房间内玩家（含未登录游客）拉取本局玩家视角完整复盘 */
  socket.on("playerRequestSessionReplay", (ack?: (res: unknown) => void) => {
    if (typeof ack !== "function") return;
    if (rejectStaleClient(socket)) {
      ack({ ok: false, error: "客户端版本已更新，请刷新页面后重试" });
      return;
    }
    const roomId = getRoomId(socket);
    const game = roomId ? rooms[roomId] : undefined;
    if (!game) {
      ack({ ok: false, error: "当前房间不存在或已关闭" });
      return;
    }
    const me = game.players.find((p) => p.socketId === socket.id);
    if (!me || isAiPlayer(me)) {
      ack({ ok: false, error: "仅本局真人玩家可查看复盘" });
      return;
    }
    if (game.phase !== "GAME_OVER") {
      ack({ ok: false, error: "本局尚未结束，暂不可查看完整复盘" });
      return;
    }
    if (!allow(`player-replay:${socket.id}`, 15, 60_000)) {
      ack({ ok: false, error: "请求过于频繁，请稍后再试" });
      return;
    }
    try {
      const detail = game.sessionId ? getSessionById(game.sessionId) : null;
      const snapshot =
        (game.sessionId ? getSessionSnapshot(game.sessionId) : null) ??
        buildSessionExport(game);
      const totalWealth = game.players.reduce((sum, p) => sum + p.wealth, 0);
      const fullReplay = buildProductSessionReplay(snapshot, {
        sessionId: detail?.sessionId ?? game.sessionId ?? game.roomId,
        communityName: detail?.communityName ?? game.communityName ?? "未命名社区",
        communityWealth: detail?.communityWealth ?? Math.round(totalWealth),
        completedAt: detail?.completedAt ?? Date.now(),
        eraTheme: detail?.eraTheme ?? game.currentEraCard?.name ?? null,
      });
      const replay = filterReplayForPerspective(fullReplay, {
        role: "player",
        viewerPlayerId: me.id,
        revealMode: "werewolf",
      });
      ack({ ok: true, replay });
    } catch (err) {
      console.error("[playerRequestSessionReplay] failed:", err);
      ack({ ok: false, error: "生成本局复盘失败，请稍后重试" });
    }
  });

  /** 终局后再开一局：房主或讲解员把房间重置回等待房，其他人自动跟随 */
  socket.on("playerRematch", () => {
    if (rejectStaleClient(socket)) return;
    const roomId = getRoomId(socket);
    const game = roomId ? rooms[roomId] : undefined;
    if (!game) return;
    const actor = controllerOfSocket(game, socket.id);
    if (!actor) return;
    if (!canControlRoom(actor)) {
      socket.emit("error", "只有房主或讲解员可以再开一局");
      return;
    }
    if (game.phase !== "GAME_OVER" && game.phase !== "COMMUNITY_NAMING") {
      socket.emit("error", "本局还没结束");
      return;
    }
    resetGameSession(game);
    resetAutoHostState(game.roomId);
    // 讲解员重开时房主不变；房主重开时房主仍是自己
    if (!actor.isGuide) game.roomOwnerId = actor.id;
    armAutoHostStart(game);
    syncRecruitAfterRoomChange(io, game);
    broadcastUpdate(io, game);
    broadcastRoomList(io);
    broadcastOnlinePlayers(io);
  });

  /**
   * 没有主持人时的兜底：AI 模型卡住导致倒计时暂停，房主可让这些 AI 直接过掉本轮。
   * 这是显式的「跳过」动作，不是本地策略代打；日志与结算都会记录。
   */
  socket.on("playerUnstickAi", () => {
    if (rejectStaleClient(socket)) return;
    const roomId = getRoomId(socket);
    const game = roomId ? rooms[roomId] : undefined;
    if (!game) return;
    const actor = controllerOfSocket(game, socket.id);
    if (!actor) return;
    if (!canControlRoom(actor)) {
      socket.emit("error", "只有房主或讲解员可以跳过卡住的 AI");
      return;
    }
    let forced = 0;
    for (const p of game.players) {
      if (!isAiPlayer(p) || p.ready) continue;
      clearAiFailure(game, p.id, io);
      if (togglePlayerReady(game, p.id)) forced += 1;
    }
    if (forced > 0) {
      game.logs.push(`👑 ${actor.name} 让 ${forced} 名 AI 直接过掉本轮（模型响应超时）`);
      appendSessionEvent(game, "ai_action", {
        kind: "owner_skip_ai",
        phase: game.phase,
        globalRound: game.globalRound,
        count: forced,
      });
      tryAdvancePhase(game);
      syncRecruitAfterRoomChange(io, game);
      broadcastUpdate(io, game);
    } else {
      socket.emit("error", "当前没有卡住的 AI");
    }
  });

  // === Admin ===
  socket.on("adminAuthenticate", ({ token }: { token?: string }) => {
    console.log("[admin] authenticate request socket=%s", socket.id);
    if (rejectStaleClient(socket)) return;
    if (!allow(`admin-auth:${socket.id}`, 5, 60_000)) {
      socket.emit("adminAuthFailed", { message: "尝试过于频繁，请稍后再试" });
      return;
    }
    if (!verifyAdminToken(token)) {
      console.log("[admin] authenticate rejected (invalid token)");
      socket.data.isSuperAdmin = false;
      socket.leave("super_admin_room");
      setTimeout(() => {
        socket.emit("adminAuthFailed", { message: "密钥无效" });
      }, 400);
      return;
    }
    console.log("[admin] authenticate ok socket=%s", socket.id);
    socket.data.isSuperAdmin = true;
    const adminPresenceRemoved = onlinePresence.removeSocket(socket.id);
    notifyRevokedInvites(io, adminPresenceRemoved.revoked, "inviter_left");
    if (adminPresenceRemoved.changed) broadcastOnlinePlayers(io);
    socket.join("super_admin_room");
    socket.emit("adminAuthOk");
    socket.emit("adminFeatures", {
      aiPlayers: AI_BOT_ENABLED,
      // 产品版开局固定补满 6 席；保留字段兼容旧管理端
      aiAutofill: AI_BOT_ENABLED,
      groupChat: GROUP_CHAT_ENABLED,
    });
    broadcastRoomList(io, socket);
  });

  socket.on("adminSpectate", ({ targetRoomId }) => {
    if (!socket.data.isSuperAdmin) return;
    const rid = String(targetRoomId ?? "").trim().slice(0, MAX_ROOM_ID_LENGTH);
    const game = rooms[rid];
    if (!game) {
      socket.emit("error", "房间不存在或已解散");
      return;
    }
    const detached = detachClaimedPlayer(socket);
    leaveAllGameRooms(socket);
    if (detached) broadcastUpdate(io, detached);
    socket.join(rid);
    socket.data.gameRoomId = rid;
    emitSerializedGameUpdate(socket, game);
  });

  socket.on("adminLeaveRoom", ({ roomId }) => {
    if (!socket.data.isSuperAdmin) return;
    const detached = detachClaimedPlayer(socket);
    socket.leave(roomId);
    delete socket.data.gameRoomId;
    if (detached) broadcastUpdate(io, detached);
    broadcastRoomList(io, socket);
  });

  socket.on("adminStartTutorial", ({ roomId }) => {
      if (!socket.data.isSuperAdmin) return;
      const game = rooms[roomId];
      if (game && (game.phase === "ERA_INTRO" || game.phase === "ROOM_WAITING")) {
          game.tutorialEntryPhase = game.phase;
          game.phase = "TUTORIAL";
          game.tutorialStep = 0;
          game.logs.push("🎓 上帝开启了新手教程");
          broadcastUpdate(io, game);
      }
  });

  socket.on("adminTutorialNext", ({ roomId }) => {
      if (!socket.data.isSuperAdmin) return;
      const game = rooms[roomId];
      if (game && game.phase === "TUTORIAL") {
          const next = Math.min((game.tutorialStep || 0) + 1, TUTORIAL_MAX_STEP);
          if (next === game.tutorialStep) return;
          game.tutorialStep = next;
          game.logs.push(`🎓 教程进度：第 ${next + 1} 页`);
          broadcastUpdate(io, game);
      }
  });

  socket.on("adminTutorialPrev", ({ roomId }) => {
      if (!socket.data.isSuperAdmin) return;
      const game = rooms[roomId];
      if (game && game.phase === "TUTORIAL") {
          const prev = Math.max(0, (game.tutorialStep || 0) - 1);
          if (prev === game.tutorialStep) return;
          game.tutorialStep = prev;
          game.logs.push(`🎓 教程进度：第 ${prev + 1} 页`);
          broadcastUpdate(io, game);
      }
  });

  socket.on("adminEndTutorial", ({ roomId }) => {
      if (!socket.data.isSuperAdmin) return;
      const game = rooms[roomId];
      if (game && game.phase === "TUTORIAL") {
          finishTutorialExit(game);
          game.logs.push("🎓 上帝结束了新手教程");
          broadcastUpdate(io, game);
      }
  });

  socket.on("adminStartGame", async ({ roomId }) => {
    if (!socket.data.isSuperAdmin) return;
    const game = rooms[roomId];
    if (!game) return;

    if (
      game.phase === "ROOM_WAITING" ||
      game.phase === "ERA_INTRO" ||
      game.phase === "TUTORIAL"
    ) {
      // 等待房先补满 6 席，再检测模型；否则预检会漏掉刚补入的 AI
      if (game.phase === "ROOM_WAITING") {
        const filled = ensureAiSeatsFilled(game);
        if (!filled.ok) {
          socket.emit("error", filled.message);
          broadcastUpdate(io, game);
          return;
        }
        if (filled.added > 0) broadcastUpdate(io, game);
      }
      if (AI_CONFIG.strictAgent) {
        const preflight = await verifyAiAgents(game);
        applyAiPreflightToGame(game, preflight);
        broadcastUpdate(io, game);
        socket.emit("adminAiPreflight", preflight);
        if (!preflight.ok) {
          socket.emit(
            "error",
            `严格 Agent 模式：${preflight.failures
              .map((f) => `${f.name}（${f.message}）`)
              .join("；")}`
          );
          return;
        }
      }
      // await 预检期间阶段可能已被自动主持推进，必须重新校验，避免把 ERA_INTRO 当成开局
      if (
        !rooms[roomId] ||
        (game.phase !== "ROOM_WAITING" &&
          game.phase !== "ERA_INTRO" &&
          game.phase !== "TUTORIAL")
      ) {
        return;
      }
      const result = startGameNow(io, game, "admin");
      if (!result.ok) {
        socket.emit("error", result.message);
      } else {
        revokeRoomInvites(io, game.roomId, "room_started");
        syncRecruitAfterRoomChange(io, game);
        broadcastOnlinePlayers(io);
      }
    } else {
      socket.emit("error", "当前阶段不能开局；本局已结束时请先重置房间");
    }
  });

  socket.on("adminSetAutoHost", ({ roomId, enabled } = {} as {
    roomId?: string;
    enabled?: boolean;
  }) => {
    if (!socket.data.isSuperAdmin) return;
    const game = rooms[String(roomId ?? "")];
    if (!game) return;
    game.autoHostEnabled = enabled === true;
    resetAutoHostState(game.roomId);
    if (!game.autoHostEnabled) {
      game.autoStartAt = undefined;
      game.autoHostNextActionAt = undefined;
    } else {
      armAutoHostStart(game);
    }
    game.logs.push(
      game.autoHostEnabled ? "🤖 系统自动主持已开启" : "🖐 系统自动主持已关闭（主持手动控场）"
    );
    broadcastUpdate(io, game);
  });

  socket.on("adminKickPlayer", ({ roomId, targetPlayerId }) => {
    if (!socket.data.isSuperAdmin) return;
    const game = rooms[roomId];
    if (!game) return;
    const playerIndex = game.players.findIndex(p => p.id === targetPlayerId);
    if (playerIndex !== -1) {
      const [removed] = game.players.splice(playerIndex, 1);
      ensureRoomOwner(game);
      appendSessionEvent(
        game,
        "presence",
        presencePayload(game, "kick", removed.id),
        removed.id
      );
      detachKickedPlayerSocket(io, roomId, removed.socketId);
      if (removed.socketId) {
        const revoked = onlinePresence.revokeInvitesBySocket(removed.socketId);
        notifyRevokedInvites(io, revoked, "inviter_left");
      }
      if (removed.isAI) {
        clearAiFailure(game, removed.id, io);
        forgetAiPlayer(game.roomId, removed.id);
      }
      syncEnergyAfterRosterChange(game);
      syncChatGroupsOnRosterChange(game);
      tryAdvancePhase(game);
      syncRecruitAfterRoomChange(io, game);
      broadcastUpdate(io, game);
      broadcastRoomList(io);
      broadcastOnlinePlayers(io);
      void handleAIPhase(game, io);
    }
  });

  socket.on("cancelDeviceClaim", () => {
    const pending = socket.data.pendingDeviceClaim as { roomId: string } | undefined;
    if (!pending) return;
    const game = rooms[pending.roomId];
    if (game && removeDeviceClaimBySocket(game, socket.id)) {
      broadcastUpdate(io, game);
    }
    delete socket.data.pendingDeviceClaim;
    socket.emit("deviceClaimCancelled");
  });

  socket.on("adminReleasePlayerClaim", ({ roomId, targetPlayerId }) => {
    if (!socket.data.isSuperAdmin) return;
    const game = rooms[roomId];
    if (!game) return;
    const player = game.players.find((p) => p.id === targetPlayerId);
    if (!player || player.isAI) {
      socket.emit("error", "找不到该玩家");
      return;
    }
    const claim = findDeviceClaimByPlayer(game, targetPlayerId);
    if (!claim) {
      socket.emit("error", "没有待认领的新设备");
      return;
    }
    const waitSocket = io.sockets.sockets.get(claim.socketId);
    if (!waitSocket) {
      removeDeviceClaimByPlayer(game, targetPlayerId);
      broadcastUpdate(io, game);
      socket.emit("error", "待认领连接已断开，请让玩家重新加入");
      return;
    }

    if (player.socketId && player.socketId !== claim.socketId) {
      const oldSocket = io.sockets.sockets.get(player.socketId);
      if (oldSocket) {
        oldSocket.leave(roomId);
        delete oldSocket.data.gameRoomId;
        oldSocket.emit("sessionReplaced", { message: "你的身份已在其他设备登录" });
      }
    }

    const rejoining = !player.connected;
    leaveAllGameRooms(waitSocket);
    waitSocket.join(roomId);
    waitSocket.data.gameRoomId = roomId;
    delete waitSocket.data.pendingDeviceClaim;
    player.reconnectToken = issueReconnectToken();
    bindPlayerSocket(io, game, player, waitSocket, { rejoining });
    takeDeviceClaimForPlayer(game, targetPlayerId, claim.socketId);

    appendSessionEvent(
      game,
      "presence",
      presencePayload(game, "rejoin", player.id),
      player.id
    );
    game.logs.push(`🔑 主持已允许 ${player.name} 用新设备进入`);
    emitPlayerJoinSideEffects(waitSocket, game, player);
    broadcastUpdate(io, game);
    broadcastRoomList(io);
  });

  socket.on("adminUnlockPlayer", ({ roomId, targetPlayerId }) => {
    if (!socket.data.isSuperAdmin) return;
    const game = rooms[roomId];
    if (!game) return;

    const result = adminUnlockPlayer(game, targetPlayerId);
    if (!result.ok) {
      const messages: Record<typeof result.reason, string> = {
        not_found: "解锁失败：找不到该玩家",
        not_ready: "解锁失败：该玩家未处于已锁定状态",
        wrong_phase: "倒计时已结束或已进入结算，无法解锁",
        timer_closed: "倒计时已结束或已进入结算，无法解锁",
        ai_player: "无法解锁 AI 玩家",
      };
      socket.emit("error", messages[result.reason]);
      return;
    }

    const unlocked = game.players.find((p) => p.id === targetPlayerId);
    if (unlocked?.socketId) {
      io.to(unlocked.socketId).emit("playerNotify", {
        message: "主持人允许你修改已提交的投资方案，精力已退回，请调整后重新提交。",
      });
    }
    broadcastUpdate(io, game);
  });

  function parseProjectAdjustAction(body: {
    kind?: string;
    projectId?: unknown;
    playerId?: string;
    delta?: unknown;
  }): ProjectAdjustAction | null {
    const projectId = Number(body.projectId);
    if (!Number.isFinite(projectId)) return null;
    if (body.kind === "withdraw") return { kind: "withdraw", projectId };
    if (body.kind === "stake") {
      const delta = Number(body.delta);
      const playerId = typeof body.playerId === "string" ? body.playerId.trim() : "";
      if (!playerId || !Number.isSafeInteger(delta) || delta === 0) return null;
      return { kind: "stake", projectId, playerId, delta };
    }
    return null;
  }

  socket.on("adminPreviewProjectAdjust", (body) => {
    if (!socket.data.isSuperAdmin) return;
    const roomId = getRoomId(socket);
    if (!roomId || !rooms[roomId]) return;
    const game = rooms[roomId];
    const action = parseProjectAdjustAction(body ?? {});
    if (!action) {
      socket.emit("error", "无效的调整参数");
      return;
    }
    const preview = previewAdminProjectAdjust(game, action);
    socket.emit("adminProjectAdjustPreview", {
      roomId,
      hostRevision: game.hostRevision ?? 0,
      ...preview,
    });
  });

  socket.on("adminCommitProjectAdjust", (body) => {
    if (!socket.data.isSuperAdmin) return;
    const roomId = getRoomId(socket);
    if (!roomId || !rooms[roomId]) return;
    const game = rooms[roomId];
    const action = parseProjectAdjustAction(body ?? {});
    const expectedRevision = Number(body?.expectedRevision);
    if (!action || !Number.isFinite(expectedRevision)) {
      socket.emit("error", "无效的调整参数");
      return;
    }
    const result = commitAdminProjectAdjust(game, action, expectedRevision);
    if (!result.ok) {
      socket.emit("error", result.message ?? "提交失败");
      return;
    }
    const entry = game.adminProjectAdjustments?.[game.adminProjectAdjustments.length - 1];
    if (entry && result.preview) {
      const msg = notifyMessageForAdjust(game, entry, result.preview);
      if (entry.kind === "stake" && msg) {
        const target = game.players.find((p) => p.id === entry.playerId);
        if (target?.socketId) {
          io.to(target.socketId).emit("playerNotify", { message: msg });
        }
      } else if (entry.kind === "withdraw" && result.preview.refundsEnergy) {
        for (const [pid, refund] of Object.entries(result.preview.refundsEnergy)) {
          if (refund <= 0) continue;
          const target = game.players.find((p) => p.id === pid);
          const proj = result.preview.projectName ?? String(entry.projectId);
          if (target?.socketId) {
            io.to(target.socketId).emit("playerNotify", {
              message: `主持已将「${proj}」撤场，本轮 ${refund} 精力已退回`,
            });
          }
        }
      }
    }
    broadcastUpdate(io, game);
  });

  socket.on("adminUndoProjectAdjust", (body) => {
    if (!socket.data.isSuperAdmin) return;
    const roomId = getRoomId(socket);
    if (!roomId || !rooms[roomId]) return;
    const game = rooms[roomId];
    const expectedRevision = Number(body?.expectedRevision);
    if (!Number.isFinite(expectedRevision)) {
      socket.emit("error", "无效参数");
      return;
    }
    const result = undoAdminProjectAdjust(game, expectedRevision);
    if (!result.ok) {
      socket.emit("error", result.message ?? "撤销失败");
      return;
    }
    broadcastUpdate(io, game);
  });

  socket.on("adminInvestmentTimer", ({ roomId, action }) => {
    if (!socket.data.isSuperAdmin) return;
    const game = rooms[roomId];
    if (!game) return;
    if (game.phase !== "INVESTMENT") {
      socket.emit("error", "仅投资阶段可控制倒计时");
      return;
    }
    if (action === "pause") {
      const result = pauseInvestmentDeadline(game);
      if (!result.ok) {
        socket.emit("error", result.message);
        return;
      }
      game.logs.push("⏸ 主持人暂停了投资倒计时");
      appendSessionEvent(game, "investment_timer", {
        action: "pause",
        remainingMs: getInvestmentRemainingMs(game),
        globalRound: game.globalRound,
        currentEra: game.currentEra,
        roundInEra: game.roundInEra,
      });
    } else if (action === "resume") {
      const result = resumeInvestmentDeadline(game);
      if (!result.ok) {
        socket.emit("error", result.message);
        return;
      }
      game.logs.push("▶️ 主持人继续了投资倒计时");
      appendSessionEvent(game, "investment_timer", {
        action: "resume",
        remainingMs: getInvestmentRemainingMs(game),
        globalRound: game.globalRound,
        currentEra: game.currentEra,
        roundInEra: game.roundInEra,
      });
    } else if (action === "reset") {
      startInvestmentDeadline(game);
      game.logs.push(
        `🔄 主持人重置了投资倒计时（${formatActionDeadlineClock(game)}）`
      );
      appendSessionEvent(game, "investment_timer", {
        action: "reset",
        remainingMs: getInvestmentRemainingMs(game),
        globalRound: game.globalRound,
        currentEra: game.currentEra,
        roundInEra: game.roundInEra,
      });
    } else {
      socket.emit("error", "无效的倒计时操作");
      return;
    }
    broadcastUpdate(io, game);
  });

  socket.on("adminDissolveRoom", ({ roomId }) => {
    if (!socket.data.isSuperAdmin) return;
    if (rooms[roomId]) {
        if (rooms[roomId].isLabExperiment) {
          stopActiveLabRun("管理员在房间内手动终止了本场实验");
        }
        const memberIds = io.sockets.adapter.rooms.get(roomId);
        const dissolvedMemberSockets: Socket[] = [];
        if (memberIds) {
          for (const socketId of memberIds) {
            const s = io.sockets.sockets.get(socketId);
            if (s && s.data.gameRoomId === roomId) {
              delete s.data.gameRoomId;
              delete s.data.playerId;
              if (!s.data.isSuperAdmin) dissolvedMemberSockets.push(s);
            }
          }
        }
        io.to(roomId).emit("roomDissolved");
        revokeRoomInvites(io, roomId, "room_dissolved");
        const hadRecruit = Boolean(rooms[roomId].recruitment);
        delete rooms[roomId];
        if (revokeRoomScopedMessages(roomId)) {
          notifyAdminsOfficialMessagesChanged(io);
        }
        if (hadRecruit) {
          broadcastPublicRecruitRooms(io);
        }
        for (const s of dissolvedMemberSockets) {
          emitOfficialMessagesToSocket(s);
        }
        markRoomDissolved(roomId);
        forgetAiRoom(roomId);
        resetAutoHostState(roomId);
        broadcastRoomList(io);
        broadcastOnlinePlayers(io);
    }
  });

  socket.on("adminClearRoomRecruit", ({ roomId }) => {
    if (!socket.data.isSuperAdmin) return;
    const game = rooms[roomId];
    if (!game) return;
    if (clearRoomRecruitment(game)) {
      broadcastUpdate(io, game);
      broadcastPublicRecruitRooms(io);
    }
  });

  socket.on("adminSkipPhase", ({ roomId, targetPhase }) => {
    if (!socket.data.isSuperAdmin) return;
    const game = rooms[roomId];
    if (!game) return;

    if (targetPhase) {
        if (typeof targetPhase !== "string" || !JUMPABLE_PHASES.has(targetPhase)) {
          socket.emit("error", `阶段 ${targetPhase} 不可跳转`);
          return;
        }
        const nextPhase = targetPhase as Phase;
        const prevPhase = game.phase;
        // 结算只能在投资阶段收口，避免跳过/重复派发财富
        if (nextPhase === "SETTLEMENT") {
          if (game.phase !== "INVESTMENT") {
            socket.emit("error", "只能从投资阶段进入结算；需要重算请使用「强制结算」");
            return;
          }
          clearActionDeadline(game);
          forceSubmitPendingInvestments(game, "admin_force");
          tryAdvancePhase(game);
          resetAutoHostState(game.roomId);
          game.autoHostNextActionAt = undefined;
          broadcastUpdate(io, game);
          void handleAIPhase(game, io);
          return;
        }
        // 不允许从结算/拍卖退回投资，否则会带着旧 baseline 重复结算
        if (
          nextPhase === "INVESTMENT" &&
          game.phase !== "ERA_INTRO" &&
          game.phase !== "TUTORIAL" &&
          game.phase !== "ROOM_WAITING" &&
          game.phase !== "INVESTMENT"
        ) {
          socket.emit("error", "不能从当前阶段退回投资；请先重置本局");
          return;
        }
        // 已结束/已命名的局必须先开新局，否则会带着旧 communityName 回到命名阶段永久卡死
        if (game.phase === "GAME_OVER" || (game.phase === "COMMUNITY_NAMING" && game.communityName)) {
          resetGameSession(game);
          resetAllReady(game);
          game.logs.push("⏭️ 已结束的本局已重置，准备进入新阶段");
        }
        if (nextPhase === "ERA_INTRO" && needsSessionReset(game)) {
          resetGameSession(game);
          game.phase = "ERA_INTRO";
          applyRoundEnergy(game, { relock: true });
          resetAllReady(game);
          game.logs.push(`⏭️ 上帝强制跳转至 [${nextPhase}]（已重置局内状态）`);
        } else if (nextPhase === "ROOM_WAITING") {
          resetGameSession(game);
          resetAllReady(game);
          game.logs.push(`⏭️ 上帝强制跳转至 [${nextPhase}]（已重置局内状态）`);
        } else {
          if (nextPhase === "INVESTMENT" || nextPhase === "BUFF_USAGE") {
            // 道具已并入投资阶段；旧「道具使用」跳转一并落到 INVESTMENT
            game.phase = "INVESTMENT";
            ensureProjectsDrawnForEra(game);
            clearActionDeadline(game);
            startInvestmentDeadline(game);
            resetAllReady(game);
            game.logs.push(
              nextPhase === "BUFF_USAGE"
                ? "⏭️ 上帝强制跳转至 [INVESTMENT]（道具已并入投资）"
                : "⏭️ 上帝强制跳转至 [INVESTMENT]"
            );
          } else {
            game.phase = nextPhase;
            if (nextPhase === "AUCTION") beginAuctionSession(game);
            if (nextPhase === "ERA_INTRO" && game.energyTableSize == null) {
              applyRoundEnergy(game, { relock: true });
            }
            game.logs.push(`⏭️ 上帝强制跳转至 [${nextPhase}]`);
          }
        }
        resetAutoHostState(game.roomId);
        game.autoHostNextActionAt = undefined;
        recordPhaseChange(game, prevPhase, game.phase, "adminSkipPhase");
        if (prevPhase === "ROOM_WAITING" && game.phase !== "ROOM_WAITING") {
          revokeRoomInvites(io, game.roomId, "room_started");
        }
        if (prevPhase !== game.phase) {
          broadcastOnlinePlayers(io);
        }
        broadcastUpdate(io, game);
        void handleAIPhase(game, io);
        return;
    }

    if (game.phase === "GAME_OVER") {
      socket.emit("error", "本局已结束，请先开始新一局");
      return;
    }
    if (game.phase === "AUCTION") {
      if (!endAuctionSession(game)) {
        socket.emit("error", "当前没有可结束的拍卖");
        return;
      }
      resetAutoHostState(game.roomId);
      game.autoHostNextActionAt = undefined;
      broadcastUpdate(io, game);
      return;
    }
    if (game.phase === "COMMUNITY_NAMING") {
      const fallback = sanitizeCommunityName(`社区-${game.roomId}`) || "未命名社区";
      void finalizeCommunityName(io, game, fallback, "adminSkipPhase");
      return;
    }

    if (game.phase === "BUFF_USAGE") {
      clearActionDeadline(game);
    }
    if (game.phase === "INVESTMENT") {
      clearActionDeadline(game);
      forceSubmitPendingInvestments(game, "admin_force");
    } else {
      game.players.forEach((p) => {
        p.ready = true;
        game.readyPlayers.add(p.id);
      });
    }
    tryAdvancePhase(game);
    resetAutoHostState(game.roomId);
    game.autoHostNextActionAt = undefined;
    syncAutoAuctionDeadline(game);
    broadcastUpdate(io, game);
    void handleAIPhase(game, io);
  });

  socket.on("adminForceSettle", ({ roomId }) => {
    if (!socket.data.isSuperAdmin) return;
    const game = rooms[roomId];
    if (game && game.phase === "INVESTMENT") {
       clearActionDeadline(game);
       forceSubmitPendingInvestments(game, "admin_force");
       tryAdvancePhase(game);
       resetAutoHostState(game.roomId);
       game.autoHostNextActionAt = undefined;
       broadcastUpdate(io, game);
       void handleAIPhase(game, io);
    }
  });

  // 拍卖：改正在拍的卡 / 确认成交 / 跳过 / 玩家出价
  socket.on("adminSetAuctionFocus", ({ roomId, cardId }) => {
    if (!socket.data.isSuperAdmin) return;
    const game = rooms[roomId];
    if (!game || game.phase !== "AUCTION") {
      socket.emit("error", "现在不能改正在拍的卡");
      return;
    }
    const prev = game.auctionFocusCardId;
    const result = setAuctionFocusCard(game, cardId == null || cardId === "" ? null : cardId);
    if (!result.ok) {
      socket.emit("error", result.message);
      return;
    }
    if (game.auctionFocusCardId) {
      game.logs.push(`📌 改成正在拍：[${game.auctionFocusCardId}]`);
    } else {
      game.logs.push(`📌 已取消正在拍的卡`);
    }
    appendSessionEvent(game, "auction_lot_changed", {
      fromCardId: prev ?? null,
      toCardId: game.auctionFocusCardId ?? null,
    });
    syncAutoAuctionDeadline(game);
    broadcastUpdate(io, game);
    void handleAIPhase(game, io);
  });

  socket.on("adminHammerAuction", ({ roomId, expectedBidId, expectedAmount, expectedPlayerId }) => {
    if (!socket.data.isSuperAdmin) return;
    const game = rooms[roomId];
    if (!game) {
      socket.emit("error", "房间不存在");
      return;
    }
    const result = hammerAuctionLot(game, {
      expectedBidId: typeof expectedBidId === "string" ? expectedBidId : undefined,
      expectedAmount: typeof expectedAmount === "number" ? expectedAmount : undefined,
      expectedPlayerId: typeof expectedPlayerId === "string" ? expectedPlayerId : undefined,
    });
    if (!result.ok) {
      socket.emit("error", result.message);
      return;
    }
    appendSessionEvent(game, "auction_lot_sold", {
      cardId: result.cardId,
      playerId: result.playerId,
      cost: result.cost,
      nextFocusId: game.auctionFocusCardId ?? null,
    });
    syncAutoAuctionDeadline(game);
    broadcastUpdate(io, game);
    io.to(game.roomId).emit("playerNotify", {
      type: "auction_sold",
      message: formatAuctionSoldMessage(game, {
        cardId: result.cardId,
        playerId: result.playerId,
        cost: result.cost,
        source: "hammer",
      }),
    });
    void handleAIPhase(game, io);
  });

  socket.on("adminPassAuction", ({ roomId }) => {
    if (!socket.data.isSuperAdmin) return;
    const game = rooms[roomId];
    if (!game) {
      socket.emit("error", "房间不存在");
      return;
    }
    const result = passAuctionLot(game);
    if (!result.ok) {
      socket.emit("error", result.message);
      return;
    }
    appendSessionEvent(game, "auction_lot_passed", {
      cardId: result.cardId,
      nextFocusId: result.nextFocusId ?? null,
    });
    syncAutoAuctionDeadline(game);
    broadcastUpdate(io, game);
    void handleAIPhase(game, io);
  });

  socket.on("adminProposeBuff", () => {
    socket.emit("error", "已改为玩家出价、主持确认成交，请使用「确认成交」");
  });

  socket.on("playerRespondAuction", () => {
    socket.emit("error", "已改为公开加价，无需再确认支付弹窗");
  });

  socket.on("playerPlaceAuctionBid", (payload?: { amount?: unknown }) => {
    const roomId = getRoomId(socket);
    if (!roomId || !rooms[roomId]) {
      socket.emit("error", "不在房间内，无法出价（请刷新后重新进入）");
      return;
    }
    const game = rooms[roomId];
    if (rejectIfGamePaused(socket, game)) return;
    const player = game.players.find((p) => p.socketId === socket.id);
    if (!player) {
      socket.emit("error", "身份未绑定，无法出价（请刷新后重新进入）");
      return;
    }
    if (!allow(`auctionBid:${player.id}`, 30, 60_000)) {
      socket.emit("error", "出价过于频繁，请稍后再试");
      return;
    }
    const amount = payload?.amount;
    const result = placeAuctionBid(game, player.id, amount);
    if (!result.ok) {
      socket.emit("error", result.message);
      return;
    }
    appendSessionEvent(
      game,
      "auction_bid_placed",
      {
        bidId: result.bid.bidId,
        cardId: result.bid.cardId,
        amount: result.bid.amount,
        availableWealthAtBid: result.bid.availableWealthAtBid,
        bidToAvailableRatio: result.bid.bidToAvailableRatio,
      },
      player.id
    );
    if (result.outbidPlayerId) {
      const target = game.players.find((p) => p.id === result.outbidPlayerId);
      if (target?.socketId) {
        io.to(target.socketId).emit("playerNotify", {
          type: "auction",
          message: `有人出得比你高：现在最高价 ${result.bid.amount}`,
        });
      }
    }
    syncAutoAuctionDeadline(game);
    broadcastUpdate(io, game);
    void handleAIPhase(game, io);
  });

  socket.on("adminRevokeAuctionCard", ({ roomId, cardId }) => {
    if (!socket.data.isSuperAdmin) return;
    const game = rooms[roomId];
    if (!game || game.phase !== "AUCTION") {
      socket.emit("error", "仅拍卖阶段可撤销发放");
      return;
    }
    if (typeof cardId !== "string" || !cardId) {
      socket.emit("error", "道具无效");
      return;
    }
    const result = revokeAuctionGrant(game, cardId);
    if (!result.ok) {
      socket.emit("error", result.message);
      return;
    }
    const target = game.players.find((p) => p.id === result.playerId);
    if (result.kind === "pending") {
      if (target?.socketId) {
        io.to(target.socketId).emit("auctionOfferCancelled", {
          offerId: result.offerId,
          cardId,
        });
      }
      game.logs.push(
        `↩️ 上帝撤回了 [${cardId}] 的待确认报价（${target?.name ?? result.playerId}）`
      );
      appendSessionEvent(game, "auction_offer_cancelled", {
        cardId,
        playerId: result.playerId,
        offerId: result.offerId,
      });
    } else {
      game.logs.push(
        `↩️ 上帝撤销了 [${cardId}] 的成交（${target?.name ?? result.playerId}，退还 ${result.cost} 财富）`
      );
      appendSessionEvent(game, "auction_revoked", {
        cardId,
        playerId: result.playerId,
        costRefunded: result.cost,
      });
    }
    broadcastUpdate(io, game);
  });

  socket.on("adminEndAuction", ({ roomId }) => {
      if (!socket.data.isSuperAdmin) return;
      const game = rooms[roomId];
      if (game && game.phase === "AUCTION") {
          const prevPhase = game.phase;
          clearAuctionOffers(game);
          // 保留 auctionBids / auctionCompletedDeals 供导出；仅作废未落槌出价
          if (!endAuctionSession(game)) return;
          recordPhaseChange(game, prevPhase, game.phase, "adminEndAuction");
          io.to(game.roomId).emit("auctionOffersCleared");
          broadcastUpdate(io, game);
          void handleAIPhase(game, io);
      }
  });

  socket.on("adminRateSocial", ({ roomId, targetPlayerId, rank }) => {
      if (!socket.data.isSuperAdmin) return;
      const game = rooms[roomId];
      if (!game) return;
      const player = game.players.find(p => p.id === targetPlayerId);
      if (player) {
          const ratedAt = Date.now();
          player.socialRank = rank;
          player.socialRankSource = "admin";
          player.socialRankReason = "管理员手动评定";
          game.logs.push(`📝 上帝给 ${player.name} 社交评分: ${rank}`);
          appendSessionEvent(game, "social_rated", {
            targetPlayerId,
            rank,
            ratedAt,
          });
          if (game.phase === "GAME_OVER" || game.players.some((p) => Boolean(p.analysisResult))) {
            analyzeGamePersona(game);
          }
          broadcastUpdate(io, game);
      }
  });

  // 上帝手动开奖（修正用；正常流程由线上随机自动开奖）
  socket.on("adminSettleLottery", ({ roomId, targetPlayerId, amount }) => {
      if (!socket.data.isSuperAdmin) return;
      const game = rooms[roomId];
      if (!game) return;
      if (game.phase !== "INVESTMENT" && game.phase !== "BUFF_USAGE") {
        socket.emit("error", "彩票只能在投资阶段开奖");
        return;
      }

      const proposed = proposeLotterySettle(game, targetPlayerId, amount);
      if (!proposed.ok) {
          socket.emit("error", proposed.message);
          return;
      }
      const { offer, replaced, player } = proposed;
      if (replaced && player.socketId) {
        io.to(player.socketId).emit("lotteryOfferCancelled", { offerId: replaced.offerId });
      }
      if (player.socketId) {
        io.to(player.socketId).emit("lotterySettleRequest", {
          offerId: offer.offerId,
          amount: offer.amount,
          roll: offer.roll ?? null,
          source: offer.source ?? "manual",
          drawnAt: offer.drawnAt ?? null,
        });
      }
      game.logs.push(`🎲 上帝向 ${player.name} 发起彩票开奖确认：${offer.amount} 财富`);
      appendSessionEvent(game, "lottery_offered", {
        targetPlayerId,
        amount: offer.amount,
        offerId: offer.offerId,
        source: offer.source ?? "manual",
      });
      broadcastUpdate(io, game);
  });

  // 线上随机开奖：掷骰 → 玩家确认领取
  socket.on("adminDrawLottery", ({ roomId, targetPlayerId }) => {
    if (!socket.data.isSuperAdmin) return;
    const game = rooms[roomId];
    if (!game) return;
    if (game.phase !== "INVESTMENT" && game.phase !== "BUFF_USAGE") {
      socket.emit("error", "彩票只能在投资阶段开奖");
      return;
    }
    void createRandomLotteryOffer(game, targetPlayerId)
      .then((result) => {
        if (!result.ok) {
          socket.emit("error", result.message);
          return;
        }
        const { offer, replaced, player, draw } = result;
        if (replaced && player.socketId) {
          io.to(player.socketId).emit("lotteryOfferCancelled", { offerId: replaced.offerId });
        }
        if (player.socketId) {
          io.to(player.socketId).emit("lotterySettleRequest", {
            offerId: offer.offerId,
            amount: offer.amount,
            roll: offer.roll ?? null,
            source: offer.source ?? draw.source,
            drawnAt: offer.drawnAt ?? draw.drawnAt,
          });
        }
        game.logs.push(
          `🎲 线上随机开奖：${player.name} 掷出 ${draw.roll} 点，奖金 ${offer.amount} 财富`
        );
        appendSessionEvent(game, "lottery_drawn", {
          targetPlayerId,
          amount: offer.amount,
          roll: offer.roll ?? null,
          source: offer.source ?? draw.source,
          actor: "admin",
        });
        broadcastUpdate(io, game);
        tryAdvancePhase(game);
      })
      .catch((error) => {
        console.error("[lottery] random draw failed:", error);
        socket.emit("error", "线上随机开奖失败，请稍后重试");
        tryAdvancePhase(game);
      });
  });

  socket.on("playerRespondLottery", (data) => {
      const roomId = getRoomId(socket);
      if (!roomId || !rooms[roomId]) return;
      const game = rooms[roomId];
      const player = game.players.find(p => p.socketId === socket.id);
      if (!player) return;

      const accept = data?.accept === true;
      if (!accept) {
          // 线上随机结果不可拒绝，否则等于免费重摇；需要作废只能由主持撤回
          socket.emit("error", "线上随机开奖结果不可拒绝；如需作废请联系主持");
          return;
      }
      if (accept) {
          const settled = acceptLotteryOffer(game, player.id, data?.offerId);
          if (!settled.ok) {
              socket.emit("error", settled.message);
              return;
          }
          game.logs.push(
            `🎲 彩票开奖！${settled.player.name} 确认领取 ${settled.creditedAmount} 财富${
              settled.roll ? `（骰子 ${settled.roll}）` : ""
            }`
          );
          if (settled.visibility === "public") {
            const rollText =
              typeof settled.roll === "number" ? `掷出 ${settled.roll} 点` : "已开奖";
            io.to(roomId).emit("playerNotify", {
              type: "lottery",
              message: `🎲 ${settled.player.name} 公开开奖【彩票】：${rollText}`,
            });
          }
          appendSessionEvent(
            game,
            "lottery_settled",
            {
              targetPlayerId: settled.player.id,
              enteredAmount: settled.enteredAmount,
              creditedAmount: settled.creditedAmount,
              goldApplied: settled.goldApplied,
              roll: settled.roll ?? null,
              source: settled.source ?? "server",
              visibility: settled.visibility,
              accepted: true,
            },
            settled.player.id
          );
      }
      broadcastUpdate(io, game);
  });

  socket.on("adminRevokeLottery", ({ roomId, targetPlayerId }) => {
      if (!socket.data.isSuperAdmin) return;
      const game = rooms[roomId];
      if (!game) return;
      if (typeof targetPlayerId !== "string" || !targetPlayerId) {
          socket.emit("error", "玩家无效");
          return;
      }
      const result = revokeLotteryGrant(game, targetPlayerId);
      if (!result.ok) {
          socket.emit("error", result.message);
          return;
      }
      const target = game.players.find((p) => p.id === result.playerId);
      if (result.kind === "pending") {
          if (target?.socketId) {
              io.to(target.socketId).emit("lotteryOfferCancelled", { offerId: result.offerId });
          }
          game.logs.push(
            `↩️ 上帝撤回了 ${target?.name ?? result.playerId} 的彩票待确认开奖`
          );
          appendSessionEvent(game, "lottery_offer_cancelled", {
            playerId: result.playerId,
            offerId: result.offerId,
          });
      } else {
          game.logs.push(
            `↩️ 上帝撤回了 ${target?.name ?? result.playerId} 的彩票开奖（回滚 ${result.amount} 财富）`
          );
          appendSessionEvent(game, "lottery_revoked", {
            playerId: result.playerId,
            amountReversed: result.amount,
          });
      }
      broadcastUpdate(io, game);
  });

  socket.on("adminAdjustWealth", ({ roomId, targetPlayerId, delta }) => {
    if (!socket.data.isSuperAdmin) return;
    const game = rooms[roomId];
    if (!game) return;
    const proposed = proposeWealthAdjust(game, targetPlayerId, delta);
    if (!proposed.ok) {
      socket.emit("error", proposed.message);
      return;
    }
    const { offer, replaced, player } = proposed;
    if (replaced && player.socketId) {
      io.to(player.socketId).emit("wealthAdjustCancelled", { offerId: replaced.offerId });
    }
    const signed = offer.delta > 0 ? `+${offer.delta}` : String(offer.delta);
    game.logs.push(`💰 上帝向 ${player.name} 发起财富调整确认：${signed}`);
    appendSessionEvent(game, "admin_wealth_offered", {
      targetPlayerId: player.id,
      delta: offer.delta,
      offerId: offer.offerId,
    });
    broadcastUpdate(io, game);
  });

  socket.on("playerRespondWealthAdjust", (data) => {
    const roomId = getRoomId(socket);
    if (!roomId || !rooms[roomId]) return;
    const game = rooms[roomId];
    const player = game.players.find((p) => p.socketId === socket.id);
    if (!player) return;

    const accept = data?.accept === true;
    const claimed = claimWealthAdjustResponse(game, player.id, data?.offerId, accept);
    if (!claimed.ok) {
      socket.emit("error", claimed.message);
      return;
    }
    const signed = claimed.delta > 0 ? `+${claimed.delta}` : String(claimed.delta);
    if (accept) {
      game.logs.push(
        `💰 ${player.name} 确认财富调整 ${signed}（当前 ${claimed.wealthAfter}）`
      );
      appendSessionEvent(
        game,
        "admin_wealth_adjust",
        {
          playerId: player.id,
          delta: claimed.delta,
          wealthAfter: claimed.wealthAfter,
          accepted: true,
        },
        player.id
      );
    } else {
      game.logs.push(`🚫 ${player.name} 拒绝了财富调整 ${signed}`);
      appendSessionEvent(
        game,
        "admin_wealth_offer_cancelled",
        { playerId: player.id, delta: claimed.delta, declined: true },
        player.id
      );
    }
    broadcastUpdate(io, game);
  });

  socket.on("adminRevokeWealthAdjust", ({ roomId, targetPlayerId }) => {
    if (!socket.data.isSuperAdmin) return;
    const game = rooms[roomId];
    if (!game) return;
    const result = revokeWealthAdjustOffer(game, targetPlayerId);
    if (!result.ok) {
      socket.emit("error", result.message);
      return;
    }
    const target = game.players.find((p) => p.id === result.playerId);
    if (target?.socketId) {
      io.to(target.socketId).emit("wealthAdjustCancelled", { offerId: result.offerId });
    }
    game.logs.push(
      `↩️ 上帝撤回了 ${target?.name ?? result.playerId} 的财富调整待确认`
    );
    appendSessionEvent(game, "admin_wealth_offer_cancelled", {
      playerId: result.playerId,
      offerId: result.offerId,
      delta: result.delta,
    });
    broadcastUpdate(io, game);
  });

  socket.on("adminAdjustPlayerCard", ({ roomId, targetPlayerId, cardId, action, inventoryIndex }) => {
    if (!socket.data.isSuperAdmin) return;
    const game = rooms[roomId];
    if (!game) return;
    const result = adminAdjustPlayerCard(
      game,
      targetPlayerId,
      cardId,
      action,
      inventoryIndex
    );
    if (!result.ok) {
      socket.emit("error", result.message);
      return;
    }
    const { player, cardName, action: act, cardId: resolvedCardId } = result;
    if (act === "add") {
      game.logs.push(
        `🎴 上帝补发「${cardName}」给 ${player.name}（未经过拍卖，不扣财富）`
      );
    } else {
      game.logs.push(
        `🎴 上帝从 ${player.name} 手牌收回「${cardName}」（拍卖记录不变）`
      );
    }
    appendSessionEvent(game, "admin_card_adjust", {
      targetPlayerId: player.id,
      cardId: resolvedCardId,
      action: act,
    });
    broadcastUpdate(io, game);
  });

  // === AI 玩家（产品级） ===
  // 主持可添加/移除 AI、补满座位、查看当前 AI 列表。
  // AI 由服务端托管；严格模式下未配置/未连通模型会拒绝添加与开局，不会偷偷用本地策略。
  socket.on("adminAddAI", ({ roomId, persona, difficulty, name, model, diverseModels } = {} as {
    roomId?: string;
    persona?: string;
    difficulty?: string;
    name?: string;
    model?: string;
    diverseModels?: boolean;
  }) => {
    if (!socket.data.isSuperAdmin) return;
    if (!AI_BOT_ENABLED) {
      socket.emit("error", "AI 玩家功能已关闭");
      return;
    }
    const game = rooms[roomId ?? ""];
    if (!game) {
      socket.emit("error", "房间不存在");
      return;
    }
    const result = addAiPlayer(game, { persona, difficulty, name, model, diverseModels });
    if (!result.ok) {
      socket.emit("error", result.error);
      return;
    }
    broadcastUpdate(io, game);
    if (AI_CONFIG.strictAgent) {
      void verifyAiAgents(game, { force: true }).then((preflight) => {
        applyAiPreflightToGame(game, preflight);
        broadcastUpdate(io, game);
        socket.emit("adminAiPreflight", preflight);
      });
    }
    void handleAIPhase(game, io);
  });

  socket.on("adminRemoveAI", ({ roomId, targetPlayerId } = {} as {
    roomId?: string;
    targetPlayerId?: string;
  }) => {
    if (!socket.data.isSuperAdmin) return;
    const game = rooms[roomId ?? ""];
    if (!game) return;
    const targetId = String(targetPlayerId ?? "");
    clearAiFailure(game, targetId, io);
    if (!removeAiPlayer(game, targetId)) {
      socket.emit("error", "找不到该 AI 玩家");
      return;
    }
    forgetAiPlayer(game.roomId, targetId);
    tryAdvancePhase(game);
    broadcastUpdate(io, game);
    void handleAIPhase(game, io);
  });

  socket.on("adminFillAI", ({ roomId, target, persona, difficulty, model, diverseModels } = {} as {
    roomId?: string;
    target?: number;
    persona?: string;
    difficulty?: string;
    model?: string;
    diverseModels?: boolean;
  }) => {
    if (!socket.data.isSuperAdmin) return;
    if (!AI_BOT_ENABLED) {
      socket.emit("error", "AI 玩家功能已关闭");
      return;
    }
    const game = rooms[roomId ?? ""];
    if (!game) {
      socket.emit("error", "房间不存在");
      return;
    }
    const added = fillAiPlayers(game, Number(target) || 6, {
      persona,
      difficulty,
      model,
      diverseModels,
    });
    if (added === 0) {
      socket.emit(
        "error",
        AI_CONFIG.strictAgent
          ? "补位失败：没有空位 / AI 已达上限，或严格 Agent 模式下该座位未配置模型（先填 AI_PLAYER_n_API_KEY 并运行 npm run check-ai）"
          : "没有空位或 AI 已达上限"
      );
      return;
    }
    game.logs.push(`🤖 自动补入 ${added} 名 AI 玩家`);
    broadcastUpdate(io, game);
    if (AI_CONFIG.strictAgent) {
      void verifyAiAgents(game, { force: true }).then((preflight) => {
        applyAiPreflightToGame(game, preflight);
        broadcastUpdate(io, game);
        socket.emit("adminAiPreflight", preflight);
      });
    }
    void handleAIPhase(game, io);
  });

  socket.on("adminGetAiRoster", ({ roomId } = {} as { roomId?: string }) => {
    if (!socket.data.isSuperAdmin) return;
    const game = rooms[roomId ?? ""];
    if (!game) return;
    socket.emit("adminAiRoster", aiRosterSummary(game));
  });

  socket.on("adminGetAiModelCatalog", () => {
    if (!socket.data.isSuperAdmin) return;
    socket.emit("adminAiModelCatalog", getProductAiModelCatalog());
  });

  /** 管理端模型健康巡检：可带 force 立即巡检一次。 */
  socket.on(
    "adminModelHealth",
    async ({ force } = {} as { force?: boolean }, ack?: (res: unknown) => void) => {
      if (!socket.data.isSuperAdmin) return;
      if (!allow(`admin-health:${socket.id}`, 6, 60_000)) return;
      if (force) await sweepModelHealth();
      const snapshot = getModelHealthSnapshot();
      if (typeof ack === "function") ack(snapshot);
      else socket.emit("adminModelHealthSnapshot", snapshot);
    }
  );

  socket.on("adminSetAiModel", ({ roomId, targetPlayerId, model } = {} as {
    roomId?: string;
    targetPlayerId?: string;
    model?: string;
  }) => {
    if (!socket.data.isSuperAdmin) return;
    const game = rooms[roomId ?? ""];
    if (!game) return;
    const res = setAiPlayerModel(game, String(targetPlayerId ?? ""), String(model ?? ""));
    if (!res.ok) {
      socket.emit("error", res.error);
      return;
    }
    broadcastUpdate(io, game);
    if (AI_CONFIG.strictAgent) {
      void verifyAiAgents(game, { force: true }).then((preflight) => {
        applyAiPreflightToGame(game, preflight);
        broadcastUpdate(io, game);
        socket.emit("adminAiPreflight", preflight);
      });
    }
  });

  socket.on("adminApplyDiverseAiModels", ({ roomId, models } = {} as {
    roomId?: string;
    models?: string[];
  }) => {
    if (!socket.data.isSuperAdmin) return;
    const game = rooms[roomId ?? ""];
    if (!game) return;
    const catalog = getProductAiModelCatalog();
    const pool =
      Array.isArray(models) && models.length > 0
        ? models.map((m) => String(m ?? "").trim()).filter(Boolean)
        : catalog.defaultSeatModels;
    const ais = game.players
      .filter((p) => isAiPlayer(p))
      .sort((a, b) => (a.aiSlot ?? 99) - (b.aiSlot ?? 99));
    if (ais.length === 0 || pool.length === 0) return;
    let updated = 0;
    ais.forEach((ai, idx) => {
      const targetModel = pool[idx % pool.length];
      if (!targetModel) return;
      const res = setAiPlayerModel(game, ai.id, targetModel);
      if (res.ok) updated += 1;
    });
    if (updated > 0) {
      game.logs.push(`🎲 管理员为 ${updated} 名 AI 分配了不同模型阵容`);
      broadcastUpdate(io, game);
      if (AI_CONFIG.strictAgent) {
        void verifyAiAgents(game, { force: true }).then((preflight) => {
          applyAiPreflightToGame(game, preflight);
          broadcastUpdate(io, game);
          socket.emit("adminAiPreflight", preflight);
        });
      }
    }
  });

  socket.on("adminSetAiTokenBudget", ({ roomId, tokenBudgetPerGame } = {} as {
    roomId?: string;
    tokenBudgetPerGame?: number;
  }) => {
    if (!socket.data.isSuperAdmin) return;
    const game = rooms[roomId ?? ""];
    if (!game) return;
    const raw = Number(tokenBudgetPerGame);
    if (!Number.isFinite(raw) || raw < 0) {
      socket.emit("error", "额度上限须为非负整数（0 表示不限）");
      return;
    }
    const nextBudget = raw === 0 ? 0 : Math.max(50_000, Math.min(100_000_000, Math.trunc(raw)));
    game.aiTokenBudgetPerGame = nextBudget;
    game.logs.push(
      nextBudget === 0
        ? "♾️ 管理员将本房间 AI 单局消耗上限设为不限"
        : `📊 管理员将本房间 AI 单局消耗上限设为 ${Math.round(nextBudget / 10_000)} 万/位`
    );
    broadcastUpdate(io, game);
  });

  // 严格 Agent 模式：开局前 / 修复配置后检测模型连通性
  socket.on("adminAiPreflight", async ({ roomId } = {} as { roomId?: string }) => {
    if (!socket.data.isSuperAdmin) return;
    const game = rooms[roomId ?? ""];
    if (!game) {
      socket.emit("error", "房间不存在");
      return;
    }
    const result = await verifyAiAgents(game, { force: true });
    applyAiPreflightToGame(game, result);
    broadcastUpdate(io, game);
    socket.emit("adminAiPreflight", result);
    io.to(game.roomId).emit(
      "playerNotify",
      result.ok
        ? { type: "ai_preflight", message: "AI 模型连接检测通过" }
        : {
            type: "ai_preflight",
            message: `AI 模型连接异常：${result.failures
              .map((f) => f.name)
              .join("、")}`,
          }
    );
  });

  // 重试某个 AI（或全部）：清除故障标记，必要时重测连通性，再重新驱动该阶段
  socket.on("adminRetryAI", ({ roomId, targetPlayerId } = {} as {
    roomId?: string;
    targetPlayerId?: string;
  }) => {
    if (!socket.data.isSuperAdmin) return;
    const game = rooms[roomId ?? ""];
    if (!game) return;
    const targets = targetPlayerId
      ? [targetPlayerId]
      : Object.keys(game.aiFailures ?? {});
    if (targets.length === 0) {
      socket.emit("error", "当前没有需要重试的 AI");
      return;
    }
    const needsPreflight =
      game.phase === "ROOM_WAITING" ||
      game.phase === "ERA_INTRO" ||
      targets.some((id) => {
        const kind = game.aiFailures?.[id]?.kind;
        return kind === "preflight" || kind === "not_configured";
      });
    for (const id of targets) clearAiFailure(game, id, io);
    broadcastUpdate(io, game);
    if (AI_CONFIG.strictAgent && needsPreflight) {
      void verifyAiAgents(game, { force: true }).then((preflight) => {
        applyAiPreflightToGame(game, preflight);
        broadcastUpdate(io, game);
        socket.emit("adminAiPreflight", preflight);
        if (preflight.ok) void handleAIPhase(game, io);
      });
      socket.emit("adminAiRetry", { message: `正在重新检测 ${targets.length} 个 AI 的模型连接...` });
      return;
    }
    void handleAIPhase(game, io);
    socket.emit("adminAiRetry", { message: `已重新驱动 ${targets.length} 个 AI，请观察是否恢复` });
  });

  // 人工兜底：强制某 AI 准备（不替它做投资/出价，只解除阶段等待）
  socket.on("adminForceAiReady", ({ roomId, targetPlayerId } = {} as {
    roomId?: string;
    targetPlayerId?: string;
  }) => {
    if (!socket.data.isSuperAdmin) return;
    const game = rooms[roomId ?? ""];
    if (!game) return;
    const player = game.players.find(
      (p) => p.id === targetPlayerId && isAiPlayer(p)
    );
    if (!player) {
      socket.emit("error", "找不到该 AI 玩家");
      return;
    }
    clearAiFailure(game, player.id, io);
    if (!player.ready && togglePlayerReady(game, player.id)) {
      game.logs.push(`👑 主持强制 AI「${player.name}」准备`);
      tryAdvancePhase(game);
    }
    broadcastUpdate(io, game);
  });

  // 人工兜底：延长投资/道具倒计时（默认 2 分钟）
  socket.on("adminExtendDeadline", ({ roomId, minutes } = {} as {
    roomId?: string;
    minutes?: number;
  }) => {
    if (!socket.data.isSuperAdmin) return;
    const game = rooms[roomId ?? ""];
    if (!game) return;
    if (game.phase !== "INVESTMENT" && game.phase !== "BUFF_USAGE") {
      socket.emit("error", "仅在投资/道具阶段可延长倒计时");
      return;
    }
    if (typeof game.investmentEndsAt !== "number") {
      socket.emit("error", "当前没有进行中的倒计时");
      return;
    }
    const addMs =
      Math.min(10, Math.max(1, Number(minutes) || 2)) * 60_000;
    game.investmentEndsAt += addMs;
    game.logs.push(`⏱️ 主持延长倒计时 ${Math.round(addMs / 60_000)} 分钟`);
    broadcastUpdate(io, game);
  });

  // 人工兜底：一键移除全部 AI（保留真人继续）
  socket.on("adminRemoveAllAI", ({ roomId } = {} as { roomId?: string }) => {
    if (!socket.data.isSuperAdmin) return;
    const game = rooms[roomId ?? ""];
    if (!game) return;
    const aiIds = game.players.filter((p) => isAiPlayer(p)).map((p) => p.id);
    let removed = 0;
    for (const id of aiIds) {
      clearAiFailure(game, id, io);
      if (removeAiPlayer(game, id)) {
        forgetAiPlayer(game.roomId, id);
        removed += 1;
      }
    }
    if (removed === 0) {
      socket.emit("error", "当前没有 AI 玩家");
      return;
    }
    game.logs.push(`👑 主持移除了 ${removed} 名 AI 玩家`);
    tryAdvancePhase(game);
    broadcastUpdate(io, game);
  });

  socket.on("adminStartAutoPlay", async ({ roomId: _roomId, iterations } = {} as {
    roomId?: string;
    iterations?: number;
  }) => {
    if (!socket.data.isSuperAdmin) return;
    if (!AI_BOT_ENABLED) {
      socket.emit("error", "AI 玩家功能已关闭");
      return;
    }
    // 无真人观战的离线调优：保留原有能力，结果只写后端日志
    socket.emit("info", `开始全自动调优 (迭代 ${iterations} 次)，请查看后端控制台日志`);
    import("../ai/autoTuner.js").then((module) => {
      module.runAutoTuningSession(iterations || 5);
    });
  });

  // === Player ===
  socket.on("playerReady", () => {
    const roomId = getRoomId(socket);
    if (!roomId || !rooms[roomId]) return;
    const game = rooms[roomId];
    if (rejectIfGamePaused(socket, game)) return;
    if (game.phase === "ROOM_WAITING") return;
    // 只有「时代介绍 / 结算」靠 ready 推进；投资阶段的 ready 由提交投资触发，
    // 不能允许客户端直接把自己标成已提交却不落投资。
    if (game.phase !== "ERA_INTRO" && game.phase !== "SETTLEMENT") return;
    const player = game.players.find(p => p.socketId === socket.id);
    if (!player) return;
    if (!togglePlayerReady(game, player.id)) return;
    appendSessionEvent(
      game,
      "player_ready",
      {
        phase: game.phase,
        globalRound: game.globalRound,
        currentEra: game.currentEra,
        roundInEra: game.roundInEra,
      },
      player.id
    );
    tryAdvancePhase(game);
    broadcastUpdate(io, game);
  });

  socket.on("syncInvestmentDraft", ({ investment }) => {
    const roomId = getRoomId(socket);
    if (!roomId || !rooms[roomId]) return;
    const game = rooms[roomId];
    if (game.phase !== "BUFF_USAGE" && game.phase !== "INVESTMENT") return;
    const player = game.players.find((p) => p.socketId === socket.id);
    if (!player) return;
    if (game.phase === "INVESTMENT" && player.ready) return;
    player.investmentDraft = sanitizeInvestments(game, player, investment ?? {});
  });

  socket.on("submitInvestment", ({ investment }) => {
    const roomId = getRoomId(socket);
    if (!roomId || !rooms[roomId]) return;
    const game = rooms[roomId];
    if (rejectIfGamePaused(socket, game)) return;
    if (game.phase !== "INVESTMENT") return;
    const player = game.players.find(p => p.socketId === socket.id);
    if (!player || player.ready) return;
    const sanitized = sanitizeInvestments(game, player, investment ?? {});
    if (!applyInvestments(game, player.id, sanitized, "player")) {
      socket.emit("error", "投资方案无效（精力不足或超出限制）");
      return;
    }
    togglePlayerReady(game, player.id);
    wakeAiOpeningWindowIfHumansReady(game, io);
    tryAdvancePhase(game);
    broadcastUpdate(io, game);
  });

  socket.on("playerSkipAllLockedGrace", () => {
    const roomId = getRoomId(socket);
    if (!roomId || !rooms[roomId]) return;
    const game = rooms[roomId];
    if (rejectIfGamePaused(socket, game)) return;
    const player = game.players.find((p) => p.socketId === socket.id);
    if (!player) return;
    const result = skipAllLockedGrace(game, player.id, io);
    if (!result.ok) {
      socket.emit("error", result.reason);
    }
  });

  socket.on("unlockOwnInvestment", () => {
    const roomId = getRoomId(socket);
    if (!roomId || !rooms[roomId]) return;
    const game = rooms[roomId];
    if (rejectIfGamePaused(socket, game)) return;
    const player = game.players.find((p) => p.socketId === socket.id);
    if (!player) return;

    const result = unlockSubmittedInvestment(game, player.id);
    if (!result.ok) {
      const messages: Record<typeof result.reason, string> = {
        not_found: "解锁失败：玩家不存在",
        not_ready: "你尚未锁定投资",
        wrong_phase: "当前阶段无法解锁",
        timer_closed: "倒计时已结束，无法解锁",
        ai_player: "无法解锁",
      };
      socket.emit("error", messages[result.reason]);
      return;
    }

    game.autoHostNextActionAt = undefined;
    socket.emit("playerNotify", {
      type: "investment",
      message: "已解锁投资方案，精力已退回，请调整后重新提交。",
    });
    broadcastUpdate(io, game);
  });

  socket.on("createTransaction", ({ toId, amount, note, clientTempId }) => {
    const roomId = getRoomId(socket);
    if (!roomId || !rooms[roomId]) return;
    const game = rooms[roomId];
    if (rejectIfGamePaused(socket, game)) return;
    if (game.phase === "ROOM_WAITING" || game.phase === "ERA_INTRO" || game.phase === "TUTORIAL") {
      socket.emit("error", "当前阶段无法发送私信或转账");
      return;
    }
    const sender = game.players.find(p => p.socketId === socket.id);
    const receiver = game.players.find(p => p.id === toId);
    // 严格一对一：单条记录仅绑定发送方与唯一接收方
    if (!sender || !receiver || sender.id === receiver.id) {
      socket.emit("error", "无法发送：目标玩家无效");
      return;
    }
    if (!allow(`tx:${sender.id}`, 20, 60_000)) {
      socket.emit("error", "发送过于频繁，请稍后再试");
      return;
    }
    pruneSettledTransactions(game);
    if (pendingCountFrom(game, sender.id) >= MAX_PENDING_PER_SENDER) {
      socket.emit("error", "未完成的转账过多，请等待对方确认");
      return;
    }

    const amt = Math.floor(Number(amount) || 0);
    const trimmed = normalizeNoteInput(note);
    const message = sanitizeTransactionNote(note);
    // 人本 AI：私信/转账留言同样扫描危机信号。原文不投递给对方、不进入 AI 观察，
    // 只给发送者固定安全回复，并记录类别（不记录原文）。
    let outboundNote = message;
    let safetyBlocked = false;
    if (AI_SAFETY_ENABLED && message) {
      const safetyScan = detectCrisisSignals(message);
      if (safetyScan.risk) {
        safetyBlocked = true;
        const at = Date.now();
        game.safetyCrisisUntil = Math.max(
          game.safetyCrisisUntil ?? 0,
          at + SAFETY_CRISIS_WINDOW_MS
        );
        appendSessionEvent(
          game,
          "safety_crisis_detected",
          {
            source: "private_message",
            categories: safetyScan.categories,
            messageId: typeof clientTempId === "string" ? clientTempId.slice(0, 64) : null,
          },
          sender.id
        );
        if (at - (game.lastSafetyNoticeAt ?? 0) >= SAFETY_REPLY_COOLDOWN_MS) {
          game.lastSafetyNoticeAt = at;
          game.lastAiSafetyReplyAt = at;
        }
        socket.emit("playerNotify", { type: "safety", message: CRISIS_REPLY });
        outboundNote = "（因安全原因，本条私信内容未发送）";
      }
    }
    const tempId =
      typeof clientTempId === "string" && clientTempId.length > 0 && clientTempId.length <= 64
        ? clientTempId
        : undefined;

    if (amt === 0) {
      if (!trimmed) {
        socket.emit("error", "私信内容不能为空");
        return;
      }
      const tx = {
        id: Math.random().toString(),
        fromId: sender.id,
        fromName: sender.name,
        toId: receiver.id,
        toName: receiver.name,
        amount: 0,
        note: outboundNote,
        status: "accepted" as const,
        timestamp: Date.now(),
        clientTempId: tempId,
      };
      game.transactions.push(tx);
      appendSessionEvent(game, "transaction_created", { txId: tx.id, ...tx }, sender.id);
      pruneSettledTransactions(game);
      broadcastUpdate(io, game);
      if (receiver.socketId) {
        const preview = truncateNotePreview(outboundNote, 48);
        io.to(receiver.socketId).emit("playerNotify", {
          type: "chat",
          message: `${sender.name}：${preview}`,
        });
      }
      // AI 收信人：异步回一句；失败不影响游戏、不暂停阶段。
      if (receiver.isAI && !safetyBlocked) {
        void handleAiDirectMessage(
          game,
          receiver,
          sender.id,
          { id: tx.id, note: outboundNote },
          io
        );
      }
      return;
    }

    if (amt <= 0) {
      socket.emit("error", "转账金额无效");
      return;
    }
    const available = playerAvailableWealth(game, sender);
    if (amt > available) {
      socket.emit(
        "error",
        `可用财富不足，无法转账（可用 ${available}${formatPlayerHoldSuffix(game, sender.id)}）`
      );
      return;
    }

    const tx = {
      id: Math.random().toString(),
      fromId: sender.id,
      fromName: sender.name,
      toId: receiver.id,
      toName: receiver.name,
      amount: amt,
      note: outboundNote,
      status: "pending" as const,
      timestamp: Date.now(),
      clientTempId: tempId,
    };
    game.transactions.push(tx);
    appendSessionEvent(game, "transaction_created", { txId: tx.id, ...tx }, sender.id);
    pruneSettledTransactions(game);
    broadcastUpdate(io, game);
    if (receiver.socketId) {
      io.to(receiver.socketId).emit("playerNotify", {
        type: "transfer",
        message: `${sender.name} 向你转账 ${amt}（待确认）`,
      });
    }
    if (receiver.isAI && !safetyBlocked) {
      void handleAIPhase(game, io);
    }
  });

  socket.on("createChatGroup", ({ memberIds, name }) => {
    if (!GROUP_CHAT_ENABLED) {
      socket.emit("error", GROUP_CHAT_DISABLED_MESSAGE);
      return;
    }
    const roomId = getRoomId(socket);
    if (!roomId || !rooms[roomId]) return;
    const game = rooms[roomId];
    const player = game.players.find((p) => p.socketId === socket.id);
    if (!player) return;
    if (!allow(`cg:${player.id}`, 5, 60_000)) {
      socket.emit("error", "操作过于频繁，请稍后再试");
      return;
    }
    const ids = Array.isArray(memberIds) ? memberIds.filter((id) => typeof id === "string") : [];
    const result = createCustomChatGroup(game, player.id, ids, name);
    if (!result.ok) {
      socket.emit("error", result.error);
      return;
    }
    appendSessionEvent(game, "chat_group_created", { groupId: result.group.id, name: result.group.name }, player.id);
    broadcastUpdate(io, game);
    handleAiGroupCreated(game, result.group, player.id, io);
  });

  socket.on("addChatGroupMembers", ({ groupId, memberIds }) => {
    if (!GROUP_CHAT_ENABLED) {
      socket.emit("error", GROUP_CHAT_DISABLED_MESSAGE);
      return;
    }
    const roomId = getRoomId(socket);
    if (!roomId || !rooms[roomId]) return;
    const game = rooms[roomId];
    const player = game.players.find((p) => p.socketId === socket.id);
    if (!player) return;
    if (typeof groupId !== "string") return;
    if (!allow(`cg-add:${player.id}`, 10, 60_000)) {
      socket.emit("error", "操作过于频繁，请稍后再试");
      return;
    }
    const ids = Array.isArray(memberIds) ? memberIds.filter((id) => typeof id === "string") : [];
    const result = addChatGroupMembers(game, player.id, groupId, ids);
    if (!result.ok) {
      socket.emit("error", result.error);
      return;
    }
    broadcastUpdate(io, game);
  });

  socket.on("leaveChatGroup", ({ groupId }) => {
    if (!GROUP_CHAT_ENABLED) {
      socket.emit("error", GROUP_CHAT_DISABLED_MESSAGE);
      return;
    }
    const roomId = getRoomId(socket);
    if (!roomId || !rooms[roomId]) return;
    const game = rooms[roomId];
    const player = game.players.find((p) => p.socketId === socket.id);
    if (!player || typeof groupId !== "string") return;
    if (!allow(`cg-leave:${player.id}`, 10, 60_000)) {
      socket.emit("error", "操作过于频繁，请稍后再试");
      return;
    }
    const result = leaveChatGroup(game, player.id, groupId);
    if (!result.ok) {
      socket.emit("error", result.error);
      return;
    }
    broadcastUpdate(io, game);
  });

  socket.on("sendGroupMessage", ({ groupId, text, clientTempId }) => {
    if (!GROUP_CHAT_ENABLED) {
      socket.emit("error", GROUP_CHAT_DISABLED_MESSAGE);
      return;
    }
    const roomId = getRoomId(socket);
    if (!roomId || !rooms[roomId]) return;
    const game = rooms[roomId];
    const sender = game.players.find((p) => p.socketId === socket.id);
    if (!sender || typeof groupId !== "string") return;
    if (!allow(`grp:${sender.id}`, 20, 60_000)) {
      socket.emit("error", "发送过于频繁，请稍后再试");
      return;
    }
    const result = sendGroupChatMessage(game, sender.id, groupId, text, clientTempId);
    if (!result.ok) {
      socket.emit("error", result.error);
      return;
    }

    // 人本 AI：危机信号优先于游戏。由服务端统一发固定安全回复，
    // 不让任何模型（或无人值守房间）自由处理。
    let safetyBlocked = false;
    if (AI_SAFETY_ENABLED) {
      const safetyScan = detectCrisisSignals(result.message.text);
      if (safetyScan.risk) {
        safetyBlocked = true;
        const at = Date.now();
        game.safetyCrisisUntil = Math.max(
          game.safetyCrisisUntil ?? 0,
          at + SAFETY_CRISIS_WINDOW_MS
        );
        // 只记录类别与消息 ID，不落原文，保护隐私
        appendSessionEvent(
          game,
          "safety_crisis_detected",
          {
            source: "player_chat",
            categories: safetyScan.categories,
            messageId: result.message.id,
          },
          sender.id
        );
        if (at - (game.lastSafetyNoticeAt ?? 0) >= SAFETY_REPLY_COOLDOWN_MS) {
          game.lastSafetyNoticeAt = at;
          // 系统提示已经给出固定回复，同一窗口内不让 AI 再重复一遍
          game.lastAiSafetyReplyAt = at;
          const notice: GroupMessage = {
            id: `safety-${at.toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
            groupId,
            fromId: SAFETY_NOTICE_FROM_ID,
            fromName: SAFETY_NOTICE_FROM_NAME,
            text: CRISIS_REPLY,
            timestamp: at,
          };
          (game.groupMessages ??= []).push(notice);
          game.logs.push(
            "⚠️ 安全提示：检测到危机信号，已发送求助资源；AI 暂停闲聊 10 分钟"
          );
        }
        if (sender.socketId) {
          io.to(sender.socketId).emit("playerNotify", {
            type: "safety",
            message: CRISIS_REPLY,
          });
        }
      }
    }

    const group = game.chatGroups?.find((g) => g.id === groupId);
    appendSessionEvent(
      game,
      "group_message",
      { groupId, messageId: result.message.id, fromId: sender.id },
      sender.id
    );
    broadcastUpdate(io, game);
    for (const targetId of result.notifyTargets) {
      const target = game.players.find((p) => p.id === targetId);
      if (!target?.socketId) continue;
      io.to(target.socketId).emit("playerNotify", {
        type: "chat",
        message: `${group?.name ?? "群聊"} · ${sender.name}：${result.preview}`,
      });
    }
    if (!safetyBlocked) {
      handleAiGroupMessage(game, groupId, sender.id, result.message.text, io);
    }
  });

  socket.on("respondTransaction", ({ txId, accept }) => {
    const roomId = getRoomId(socket);
    if (!roomId || !rooms[roomId]) return;
    const game = rooms[roomId];
    if (rejectIfGamePaused(socket, game)) return;
    const tx = game.transactions.find(t => t.id === txId);
    const player = game.players.find(p => p.socketId === socket.id);
    if (!tx || !player) return;
    const resolved = resolvePendingTransfer(game, txId, player.id, accept === true);
    if (!resolved.ok) return;
    appendSessionEvent(
      game,
      "transaction_resolved",
      { txId, accept, status: resolved.status, amount: resolved.amount },
      player.id
    );
    pruneSettledTransactions(game);
    broadcastUpdate(io, game);

    const sender = game.players.find((p) => p.id === tx.fromId);
    if (sender?.socketId && tx.amount > 0) {
      const verb =
        resolved.status === "accepted" ? "已接收你的转账" : "已退回你的转账";
      io.to(sender.socketId).emit("playerNotify", {
        type: "transfer",
        message: `${player.name} ${verb} ${resolved.amount}`,
      });
    }
  });

  socket.on(
    "fetchTransactionHistory",
    ({ roomId: reqRoomId, beforeTimestamp, beforeId, limit, viewAsPlayerId }) => {
      const roomId = getRoomId(socket);
      if (!roomId || !rooms[roomId] || reqRoomId !== roomId) return;
      const game = rooms[roomId];
      const isSuperAdmin = socket.data.isSuperAdmin === true;
      let viewerPlayerId: string | null = null;
      let isGodView = false;
      if (isSuperAdmin) {
        const raw =
          typeof viewAsPlayerId === "string" ? viewAsPlayerId.trim() : "";
        if (raw && isValidHumanPerspectiveTarget(game, raw)) {
          viewerPlayerId = raw;
          isGodView = false;
        } else {
          isGodView = true;
        }
      } else {
        const player = game.players.find((p) => p.socketId === socket.id);
        if (!player) return;
        viewerPlayerId = player.id;
      }

      const ts = Number(beforeTimestamp);
      const id = typeof beforeId === "string" ? beforeId : "";
      if (!Number.isFinite(ts) || !id) {
        socket.emit("error", "无效的历史游标");
        return;
      }

      const visible = visibleTransactionsForViewer(
        game.transactions,
        viewerPlayerId,
        isGodView
      );
      const pageLimit = clampHistoryPageLimit(limit);
      const { transactions, hasMore } = fetchTransactionHistoryPage(
        visible,
        { timestamp: ts, id },
        pageLimit
      );
      socket.emit("transactionHistoryPage", {
        roomId,
        transactions,
        hasMore,
        total: visible.length,
      });
    }
  );

  socket.on("performCoffee", () => {
    const roomId = getRoomId(socket);
    if (!roomId || !rooms[roomId]) return;
    const game = rooms[roomId];
    if (rejectIfGamePaused(socket, game)) return;
    const player = game.players.find(p => p.socketId === socket.id);
    if (!player) return;
    if (game.phase !== "BUFF_USAGE" && game.phase !== "INVESTMENT") {
      socket.emit("error", "当前阶段无法购买咖啡");
      return;
    }
    if (player.ready && game.phase === "INVESTMENT") {
      socket.emit("error", "已提交投资，无法购买咖啡");
      return;
    }
    const result = purchaseCoffee(game, player);
    if (!result.ok) {
      socket.emit("error", result.message);
      return;
    }
    broadcastUpdate(io, game);
    const cups = player.coffeePurchasesThisRound ?? 1;
    socket.emit("playerNotify", {
      type: "coffee",
      message: `咖啡购买成功（本轮第 ${cups} 杯） · -${COFFEE_WEALTH_COST}💰 +${COFFEE_ENERGY_GAIN}⚡`,
    });
  });

  socket.on("cancelCoffee", ({ count }: { count?: number }) => {
    const roomId = getRoomId(socket);
    if (!roomId || !rooms[roomId]) return;
    const game = rooms[roomId];
    if (rejectIfGamePaused(socket, game)) return;
    const player = game.players.find((p) => p.socketId === socket.id);
    if (!player) return;
    if (game.phase !== "BUFF_USAGE" && game.phase !== "INVESTMENT") {
      socket.emit("error", "当前阶段无法退订咖啡");
      return;
    }
    if (player.ready && game.phase === "INVESTMENT") {
      socket.emit("error", "已提交投资，无法退订咖啡");
      return;
    }
    const n = Math.floor(Number(count));
    const result = refundCoffee(game, player, n);
    if (!result.ok) {
      socket.emit("error", result.message);
      return;
    }
    broadcastUpdate(io, game);
    const remaining = player.coffeePurchasesThisRound ?? 0;
    socket.emit("playerNotify", {
      type: "coffee",
      message: `咖啡退订成功（${n} 杯） · +${n * COFFEE_WEALTH_COST}💰 −${n * COFFEE_ENERGY_GAIN}⚡ · 本轮剩余 ${remaining} 杯`,
    });
  });

  socket.on("useBuffCard", (data) => {
    const roomId = getRoomId(socket);
    if (!roomId || !rooms[roomId]) return;
    const game = rooms[roomId];
    if (rejectIfGamePaused(socket, game)) return;
    const player = game.players.find(p => p.socketId === socket.id);
    if (!player) return;

    const cardId = typeof data?.cardId === "string" ? data.cardId : "";
    if (!cardId) {
      socket.emit("error", "未指定道具卡");
      return;
    }

    // 强买强卖：仅拍卖阶段
    if (cardId === FORCE_BUY_CARD_ID) {
      if (game.phase !== "AUCTION") {
        socket.emit("error", "强买强卖仅可在拍卖阶段使用");
        return;
      }
      const result = useForceBuyCard(game, player.id);
      if (result.success) {
        for (const cancelled of result.cancelledOffers ?? []) {
          const target = game.players.find((p) => p.id === cancelled.playerId);
          if (target?.socketId) {
            io.to(target.socketId).emit("auctionOfferCancelled", {
              offerId: cancelled.offerId,
              cardId: cancelled.cardId,
            });
          }
        }
        syncAutoAuctionDeadline(game);
        broadcastUpdate(io, game);
        void handleAIPhase(game, io);
        socket.emit("playerNotify", { type: "buff", message: result.msg });
        if (result.auctionSold) {
          socket.to(roomId).emit("playerNotify", {
            type: "auction_sold",
            message: formatAuctionSoldMessage(game, result.auctionSold),
          });
        }
      } else {
        socket.emit("error", result.msg);
      }
      return;
    }

    // 道具可在投资阶段使用（未锁定前）；兼容遗留 BUFF_USAGE
    if (game.phase !== "BUFF_USAGE" && game.phase !== "INVESTMENT") {
      socket.emit("error", "当前阶段不能使用道具卡");
      return;
    }
    if (player.ready) {
      socket.emit("error", "已锁定投资，无法再使用道具卡");
      return;
    }
    const clientActionServerMs =
      typeof data?.clientActionServerMs === "number" && Number.isFinite(data.clientActionServerMs)
        ? data.clientActionServerMs
        : undefined;
    if (isInvestmentBuffLockoutActive(game, Date.now(), clientActionServerMs)) {
      socket.emit("error", "最后 2 分钟不能使用道具卡");
      return;
    }
    const lotteryVisibility =
      cardId === "buff_lottery"
        ? data?.visibility === "private"
          ? ("private" as const)
          : ("public" as const)
        : undefined;
    const result = useBuffCard(game, player.id, cardId, {
      ...data,
      ...(lotteryVisibility ? { visibility: lotteryVisibility } : {}),
    });
    if (result.success) {
      if (!player.usedCards) player.usedCards = [];
      player.usedCards.push(cardId);
      broadcastUpdate(io, game);
      socket.emit("playerNotify", { type: "buff", message: result.msg });
      // 彩票：打出后立刻线上随机掷骰，玩家看到骰子动画后确认领取
      if (cardId === "buff_lottery") {
        void createRandomLotteryOffer(game, player.id)
          .then((drawResult) => {
            if (!drawResult.ok) return;
            const { offer, draw } = drawResult;
            socket.emit("lotterySettleRequest", {
              offerId: offer.offerId,
              amount: offer.amount,
              roll: offer.roll ?? null,
              source: offer.source ?? draw.source,
              drawnAt: offer.drawnAt ?? draw.drawnAt,
            });
            game.logs.push(
              `🎲 线上随机开奖：${player.name} 掷出 ${draw.roll} 点，奖金 ${offer.amount} 财富`
            );
            appendSessionEvent(game, "lottery_drawn", {
              targetPlayerId: player.id,
              amount: offer.amount,
              roll: offer.roll ?? null,
              source: offer.source ?? draw.source,
              actor: "player",
            });
            broadcastUpdate(io, game);
            // 如果玩家已锁定、其他人都 ready，draw 完成后再推一次阶段
            tryAdvancePhase(game);
          })
          .catch((error) => {
            console.error("[lottery] random draw failed:", error);
            tryAdvancePhase(game);
          });
      }
      if (result.notifyTargetId && result.notifyTargetMsg) {
        const target = game.players.find((p) => p.id === result.notifyTargetId);
        if (target?.socketId && target.id !== player.id) {
          io.to(target.socketId).emit("playerNotify", {
            type: result.investmentAutoUnlocked ? "investment" : "buff_hit",
            message: result.notifyTargetMsg,
          });
        }
        if (result.investmentAutoUnlocked && target && isAiPlayer(target)) {
          void handleAIPhase(game, io);
        }
      }
    } else {
      socket.emit("error", result.msg);
    }
  });

  socket.on("ackSlackHit", (payload?: { hitId?: unknown }) => {
    const roomId = getRoomId(socket);
    if (!roomId || !rooms[roomId]) return;
    const game = rooms[roomId];
    const player = game.players.find((p) => p.socketId === socket.id);
    if (!player) return;
    if (!ackSlackHit(game, player.id, payload?.hitId)) {
      socket.emit("error", "摸鱼提示已失效，请刷新后重试");
      return;
    }
    broadcastUpdate(io, game);
  });

  socket.on("ackLighterBurn", (payload?: { noticeId?: unknown }) => {
    const roomId = getRoomId(socket);
    if (!roomId || !rooms[roomId]) return;
    const game = rooms[roomId];
    const player = game.players.find((p) => p.socketId === socket.id);
    if (!player) return;
    if (!ackLighterBurnNotice(game, player.id, payload?.noticeId)) {
      socket.emit("error", "打火机烧毁提示已失效，请刷新后重试");
      return;
    }
    broadcastUpdate(io, game);
  });

  socket.on("submitCommunityName", ({ name }) => {
    const roomId = getRoomId(socket);
    if (!roomId || !rooms[roomId]) return;
    const game = rooms[roomId];
    if (rejectIfGamePaused(socket, game)) return;

    if (game.phase !== "COMMUNITY_NAMING") {
      socket.emit("error", "当前阶段不能为社区命名");
      return;
    }
    if (game.communityName) {
      socket.emit("error", "社区已命名，请勿重复提交");
      return;
    }

    const player = game.players.find((p) => p.socketId === socket.id);
    if (!player) return;

    const namer = getCommunityNamer(game);
    if (!namer || player.id !== namer.id) {
      socket.emit("error", "仅当前在线的首富可为社区命名");
      return;
    }

    const communityName = sanitizeCommunityName(name);
    if (!communityName) {
      socket.emit("error", "请输入有效的社区名称");
      return;
    }

    void finalizeCommunityName(io, game, communityName, "player");
  });

  socket.on("adminSubmitCommunityName", ({ roomId, name }) => {
    if (!socket.data.isSuperAdmin) return;
    const game = rooms[roomId];
    if (!game) return;
    if (game.phase !== "COMMUNITY_NAMING") {
      socket.emit("error", "当前阶段不能为社区命名");
      return;
    }
    if (game.communityName) {
      socket.emit("error", "社区已命名，请勿重复提交");
      return;
    }
    const communityName = sanitizeCommunityName(name);
    if (!communityName) {
      socket.emit("error", "请输入有效的社区名称");
      return;
    }
    void finalizeCommunityName(io, game, communityName, "admin");
  });

  socket.on("disconnect", () => {
    const presenceRemoved = onlinePresence.removeSocket(socket.id);
    notifyRevokedInvites(io, presenceRemoved.revoked, "inviter_left");
    for (const game of Object.values(rooms)) {
      if (removeDeviceClaimBySocket(game, socket.id)) {
        delete socket.data.pendingDeviceClaim;
        broadcastUpdate(io, game);
      }
    }
    const boundRoom = socket.data.gameRoomId as string | undefined;
    if (boundRoom && rooms[boundRoom]) {
      const game = rooms[boundRoom];
      const player = game.players.find((p) => p.socketId === socket.id);
      if (player) {
        player.connected = false;
        player.offlineSince = Date.now();
        syncEnergyAfterRosterChange(game);
        appendSessionEvent(
          game,
          "presence",
          presencePayload(game, "disconnect", player.id),
          player.id
        );
        syncPauseOnHumanOffline(game);
        tryAdvancePhase(game);
        syncRecruitAfterRoomChange(io, game);
        broadcastUpdate(io, game);
      }
      broadcastOnlinePlayers(io);
      return;
    }
    // 讲解员断线：保留讲解席等重连，不算离线真人，不触发掉线处理
    const guideRoomId = getGuideRoomId(socket);
    if (guideRoomId && rooms[guideRoomId]) {
      const game = rooms[guideRoomId];
      if (markGuideOffline(game, socket.id)) {
        appendSessionEvent(game, "presence", {
          action: "guide_disconnect",
          playerId: game.guide?.id ?? "",
          phase: game.phase,
          globalRound: game.globalRound,
        });
        delete socket.data.guideRoomId;
        broadcastUpdate(io, game);
        broadcastRoomList(io);
      }
      return;
    }
    let touchedRoom = false;
    for (const game of Object.values(rooms)) {
      const player = game.players.find((p) => p.socketId === socket.id);
      if (player) {
        touchedRoom = true;
        player.connected = false;
        player.offlineSince = Date.now();
        syncEnergyAfterRosterChange(game);
        appendSessionEvent(
          game,
          "presence",
          presencePayload(game, "disconnect", player.id),
          player.id
        );
        syncPauseOnHumanOffline(game);
        tryAdvancePhase(game);
        syncRecruitAfterRoomChange(io, game);
        broadcastUpdate(io, game);
      }
    }
    if (presenceRemoved.changed || touchedRoom) {
      broadcastOnlinePlayers(io);
    }
  });
}

function getRoomId(socket: Socket): string | undefined {
  const bound = socket.data.gameRoomId;
  if (typeof bound === "string" && bound) return bound;
  // 讲解员不在 players 里，房间号单独存，但控场事件与玩家共用同一套处理
  const guideBound = socket.data.guideRoomId;
  if (typeof guideBound === "string" && guideBound) return guideBound;
  return undefined;
}

const AI_EDIT_LOCK_MS = 30_000;

/** 某个 AI 是否被别人锁住（D3：点开改名框后 30 秒内只有持有人能提交） */
function aiEditLockBlocker(
  game: GameState,
  playerId: string,
  actorId: string
): string | null {
  const lock = game.aiEditLocks?.[playerId];
  if (!lock) return null;
  if (lock.until <= Date.now()) {
    delete game.aiEditLocks![playerId];
    return null;
  }
  if (lock.holderId === actorId) return null;
  return `${lock.holderName} 正在修改，请稍等`;
}

function releaseAiEditLock(game: GameState, playerId: string): void {
  if (game.aiEditLocks) delete game.aiEditLocks[playerId];
}

/** 讲解员房间号（讲解员不在 players 里，单独存） */
function getGuideRoomId(socket: Socket): string | undefined {
  const bound = socket.data.guideRoomId;
  if (typeof bound === "string" && bound) return bound;
  return undefined;
}

/** 当前连接确实是本房讲解员时才返回房间 */
function guideRoomForSocket(socket: Socket): GameState | undefined {
  const roomId = getGuideRoomId(socket);
  if (!roomId) return undefined;
  const game = rooms[roomId];
  if (!game) return undefined;
  if (!isGuideSocket(game, socket.id)) return undefined;
  return game;
}

/** 掉线处理结果写进公开动态、会话流水与玩家提示 */
function announceDropoutResult(
  io: Server,
  game: GameState,
  vote: NonNullable<GameState["dropoutVotes"]>[number]
): void {
  const label =
    vote.result === "rebalance"
      ? "精力重新分配"
      : vote.result === "wait"
        ? "再等等"
        : "AI 接管";
  const text = `🗳 ${vote.targetName} 的座位：${label}${vote.mode === "host" ? "（房主决定）" : ""}`;
  game.logs.push(text);
  appendSessionEvent(game, "presence", {
    action: "dropout_resolved",
    targetPlayerId: vote.targetPlayerId,
    result: vote.result,
    mode: vote.mode,
    phase: game.phase,
    globalRound: game.globalRound,
  });
  game.publicFeed = [
    ...(game.publicFeed ?? []),
    {
      id: `feed_${vote.id}`,
      round: game.globalRound,
      era: game.currentEra,
      phase: game.phase,
      kind: "system" as const,
      text,
      timestamp: Date.now(),
    },
  ].slice(-80);
  io.to(game.roomId).emit("playerNotify", { type: "system_host", message: text });
}

/** 掉线处理生效后：AI 接管要立刻接手当前阶段 */
function syncAfterDropoutResolution(io: Server, game: GameState): void {
  broadcastUpdate(io, game);
  if (AI_BOT_ENABLED) void handleAIPhase(game, io);
}

/** 定时扫描（index.ts 每 5 秒调用）：到点的卡片出结果，新掉线座位开卡片 */
export function runDropoutSweep(io: Server, game: GameState): boolean {
  const { opened, resolved } = sweepDropoutVotes(game);
  if (opened.length === 0 && resolved.length === 0) return false;
  for (const vote of resolved) announceDropoutResult(io, game, vote);
  broadcastUpdate(io, game);
  if (AI_BOT_ENABLED) void handleAIPhase(game, io);
  return true;
}