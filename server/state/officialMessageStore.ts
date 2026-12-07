import fs from "fs";
import { writeJsonAtomic } from "../util/atomicJson.js";

export type OfficialMessageScope = "global" | "room" | "account";
export type OfficialMessageLevel = "normal" | "urgent";
export type OfficialMessageKind =
  | "announcement"
  | "maintenance"
  | "room_notice"
  | "direct"
  | "feedback_reply";
export type OfficialMessageReaction = "ack" | "like" | "dislike";
export type OfficialMessageActionType =
  | "none"
  | "open_feedback"
  | "go_play"
  | "open_exhibition";
export type OfficialMessageEffectiveStatus = "active" | "expired" | "revoked";

export const OFFICIAL_MESSAGE_TITLE_MAX = 60;
export const OFFICIAL_MESSAGE_CONTENT_MAX = 1000;
export const OFFICIAL_MESSAGE_MAX_ENTRIES = 300;
export const OFFICIAL_MESSAGE_REACTION_LIST_MAX = 5000;
export const OFFICIAL_MESSAGE_INBOX_HISTORY_MS = 14 * 24 * 60 * 60 * 1000;

export interface OfficialMessageRecord {
  id: string;
  scope: OfficialMessageScope;
  level: OfficialMessageLevel;
  kind: OfficialMessageKind;
  title: string;
  content: string;
  targetRoomId?: string;
  targetPlayerId?: string;
  targetPlayerName?: string;
  targetAccountId?: string;
  targetAccountLabel?: string;
  popupInLobby: boolean;
  bannerPinned: boolean;
  allowReactions: boolean;
  actionType: OfficialMessageActionType;
  sourceFeedbackId?: string;
  createdAt: number;
  updatedAt: number;
  expiresAt: number | null;
  revokedAt: number | null;
  readBy: string[];
  ackBy: string[];
  likeBy: string[];
  dislikeBy: string[];
}

export interface OfficialMessageViewerContext {
  viewerKey: string;
  accountId?: string;
  roomId?: string;
  playerId?: string;
}

export interface PlayerOfficialMessageView {
  id: string;
  scope: OfficialMessageScope;
  level: OfficialMessageLevel;
  kind: OfficialMessageKind;
  title: string;
  content: string;
  targetRoomId?: string;
  targetPlayerId?: string;
  popupInLobby: boolean;
  bannerPinned: boolean;
  allowReactions: boolean;
  actionType: OfficialMessageActionType;
  createdAt: number;
  updatedAt: number;
  expiresAt: number | null;
  isExpired: boolean;
  isRead: boolean;
  myReactions: OfficialMessageReaction[];
}

export interface AdminOfficialMessageStats {
  readCount: number;
  ackCount: number;
  likeCount: number;
  dislikeCount: number;
}

export interface AdminOfficialMessageView {
  id: string;
  scope: OfficialMessageScope;
  level: OfficialMessageLevel;
  kind: OfficialMessageKind;
  title: string;
  content: string;
  targetRoomId?: string;
  targetPlayerId?: string;
  targetPlayerName?: string;
  targetAccountId?: string;
  targetAccountLabel?: string;
  popupInLobby: boolean;
  bannerPinned: boolean;
  allowReactions: boolean;
  actionType: OfficialMessageActionType;
  sourceFeedbackId?: string;
  createdAt: number;
  updatedAt: number;
  expiresAt: number | null;
  revokedAt: number | null;
  effectiveStatus: OfficialMessageEffectiveStatus;
  stats: AdminOfficialMessageStats;
}

type OfficialMessagesFile = { entries: OfficialMessageRecord[] };

const VALID_SCOPES = new Set<OfficialMessageScope>(["global", "room", "account"]);
const VALID_LEVELS = new Set<OfficialMessageLevel>(["normal", "urgent"]);
const VALID_KINDS = new Set<OfficialMessageKind>([
  "announcement",
  "maintenance",
  "room_notice",
  "direct",
  "feedback_reply",
]);
const VALID_ACTIONS = new Set<OfficialMessageActionType>([
  "none",
  "open_feedback",
  "go_play",
  "open_exhibition",
]);

let persistPath: string | null = null;
let persistDisabled = false;
let entries: OfficialMessageRecord[] = [];
/** 已触发过过期广播的消息 ID，避免 tick 重复通知 */
const sweptExpiredIds = new Set<string>();

export function initOfficialMessagePersistence(filePath: string): void {
  persistPath = filePath;
  persistDisabled = false;
  entries = [];
  sweptExpiredIds.clear();
  loadFromDisk();
  sortEntries();
  const bootNow = Date.now();
  for (const entry of entries) {
    if (entry.expiresAt != null && bootNow >= entry.expiresAt) {
      sweptExpiredIds.add(entry.id);
    }
  }
}

function loadFromDisk(): void {
  if (!persistPath || !fs.existsSync(persistPath)) return;
  try {
    const raw = fs.readFileSync(persistPath, "utf-8");
    const parsed = JSON.parse(raw) as Partial<OfficialMessagesFile> | null;
    if (!parsed || !Array.isArray(parsed.entries)) {
      persistDisabled = true;
      console.error("OfficialMessage store parse: missing entries array; refusing further writes");
      return;
    }
    entries = parsed.entries
      .map(normalizeLoadedEntry)
      .filter((entry): entry is OfficialMessageRecord => entry != null);
  } catch (err) {
    persistDisabled = true;
    console.error("Failed to load official messages store; refusing further writes:", err);
  }
}

function persistToDisk(): void {
  if (!persistPath || persistDisabled) return;
  try {
    writeJsonAtomic(persistPath, { entries });
  } catch (err) {
    console.error("Failed to persist official messages:", err);
  }
}

function sanitizeSingleLine(raw: unknown, maxLen: number): string {
  if (typeof raw !== "string") return "";
  return Array.from(
    raw
      .replace(/[\r\n\u0000-\u001F\u007F-\u009F]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
  )
    .slice(0, maxLen)
    .join("")
    .trim();
}

function sanitizeMultiline(raw: unknown, maxLen: number): string {
  if (typeof raw !== "string") return "";
  const capped = Array.from(raw).slice(0, maxLen).join("");
  return capped
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F-\u009F]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function sanitizeViewerKey(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (trimmed.length < 4 || trimmed.length > 100) return null;
  if (!/^[a-zA-Z0-9_.:-]+$/.test(trimmed)) return null;
  return trimmed;
}

function normalizeViewerKeyList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const val of raw) {
    const key = sanitizeViewerKey(val);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(key);
    if (out.length >= OFFICIAL_MESSAGE_REACTION_LIST_MAX) break;
  }
  return out;
}

function normalizeScope(raw: unknown): OfficialMessageScope | null {
  return typeof raw === "string" && VALID_SCOPES.has(raw as OfficialMessageScope)
    ? (raw as OfficialMessageScope)
    : null;
}

function normalizeLevel(raw: unknown): OfficialMessageLevel {
  return raw === "urgent" ? "urgent" : "normal";
}

function normalizeKind(
  raw: unknown,
  scope: OfficialMessageScope,
  level: OfficialMessageLevel
): OfficialMessageKind {
  if (typeof raw === "string" && VALID_KINDS.has(raw as OfficialMessageKind)) {
    return raw as OfficialMessageKind;
  }
  if (scope === "room") return "room_notice";
  if (scope === "account") return "direct";
  return level === "urgent" ? "maintenance" : "announcement";
}

function normalizeActionType(raw: unknown): OfficialMessageActionType {
  return typeof raw === "string" && VALID_ACTIONS.has(raw as OfficialMessageActionType)
    ? (raw as OfficialMessageActionType)
    : "none";
}

function normalizeOptionalId(raw: unknown, maxLen = 64): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim().slice(0, maxLen);
  return trimmed || undefined;
}

function normalizeRoomId(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim().slice(0, 48);
  return trimmed || undefined;
}

function normalizeTimestamp(raw: unknown): number | null {
  if (raw == null || raw === "") return null;
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) return null;
  return Math.floor(raw);
}

function normalizeLoadedEntry(value: unknown): OfficialMessageRecord | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.id !== "string" || !raw.id.trim()) return null;
  const scope = normalizeScope(raw.scope);
  if (!scope) return null;
  const level = normalizeLevel(raw.level);
  const title = sanitizeSingleLine(raw.title, OFFICIAL_MESSAGE_TITLE_MAX);
  const content = sanitizeMultiline(raw.content, OFFICIAL_MESSAGE_CONTENT_MAX);
  if (!title || !content) return null;

  const targetRoomId = scope === "room" ? normalizeRoomId(raw.targetRoomId) : undefined;
  if (scope === "room" && !targetRoomId) return null;

  const targetAccountId = scope === "account" ? normalizeOptionalId(raw.targetAccountId, 80) : undefined;
  if (scope === "account" && !targetAccountId) return null;

  const createdAt =
    typeof raw.createdAt === "number" && Number.isFinite(raw.createdAt) ? raw.createdAt : Date.now();
  const updatedAt =
    typeof raw.updatedAt === "number" && Number.isFinite(raw.updatedAt) ? raw.updatedAt : createdAt;

  return {
    id: raw.id.trim(),
    scope,
    level,
    kind: normalizeKind(raw.kind, scope, level),
    title,
    content,
    ...(targetRoomId ? { targetRoomId } : {}),
    ...(scope === "room" && normalizeOptionalId(raw.targetPlayerId, 80)
      ? { targetPlayerId: normalizeOptionalId(raw.targetPlayerId, 80) }
      : {}),
    ...(scope === "room" && sanitizeSingleLine(raw.targetPlayerName, 32)
      ? { targetPlayerName: sanitizeSingleLine(raw.targetPlayerName, 32) }
      : {}),
    ...(targetAccountId ? { targetAccountId } : {}),
    ...(scope === "account" && sanitizeSingleLine(raw.targetAccountLabel, 64)
      ? { targetAccountLabel: sanitizeSingleLine(raw.targetAccountLabel, 64) }
      : {}),
    popupInLobby: scope !== "room" && raw.popupInLobby === true,
    bannerPinned: typeof raw.bannerPinned === "boolean" ? raw.bannerPinned : level === "urgent",
    allowReactions: typeof raw.allowReactions === "boolean" ? raw.allowReactions : true,
    actionType: normalizeActionType(raw.actionType),
    ...(normalizeOptionalId(raw.sourceFeedbackId, 80)
      ? { sourceFeedbackId: normalizeOptionalId(raw.sourceFeedbackId, 80) }
      : {}),
    createdAt,
    updatedAt,
    expiresAt: normalizeTimestamp(raw.expiresAt),
    revokedAt: normalizeTimestamp(raw.revokedAt),
    readBy: normalizeViewerKeyList(raw.readBy),
    ackBy: normalizeViewerKeyList(raw.ackBy),
    likeBy: normalizeViewerKeyList(raw.likeBy),
    dislikeBy: normalizeViewerKeyList(raw.dislikeBy),
  };
}

function sortEntries(): void {
  entries.sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt);
}

function createId(): string {
  let id = "";
  do {
    const rand = Math.random().toString(36).slice(2, 8).padEnd(6, "0");
    id = `om_${Date.now().toString(36)}_${rand}`;
  } while (entries.some((item) => item.id === id));
  return id;
}

export function getEffectiveStatus(
  record: OfficialMessageRecord,
  now = Date.now()
): OfficialMessageEffectiveStatus {
  if (record.revokedAt != null) return "revoked";
  if (record.expiresAt != null && now >= record.expiresAt) return "expired";
  return "active";
}

function isExpired(record: OfficialMessageRecord, now: number): boolean {
  return record.expiresAt != null && now >= record.expiresAt;
}

function matchesViewerScope(
  record: OfficialMessageRecord,
  viewer: OfficialMessageViewerContext
): boolean {
  if (record.scope === "global") return true;
  if (record.scope === "room") {
    if (!viewer.roomId || viewer.roomId !== record.targetRoomId) return false;
    if (record.targetPlayerId && viewer.playerId !== record.targetPlayerId) return false;
    return true;
  }
  if (record.scope === "account") {
    return Boolean(viewer.accountId && viewer.accountId === record.targetAccountId);
  }
  return false;
}

export function isVisibleToViewer(
  record: OfficialMessageRecord,
  viewer: OfficialMessageViewerContext,
  now = Date.now()
): boolean {
  if (record.revokedAt != null) return false;
  if (!matchesViewerScope(record, viewer)) return false;

  if (isExpired(record, now)) {
    // 房间喊话与紧急维护通知过期后立刻退出玩家端，避免挂着旧维护提示或旧房间喊话
    if (record.scope === "room") return false;
    if (record.level === "urgent" && record.kind === "maintenance") return false;
    // 普通全服/个人消息保留 14 天历史在消息箱供查阅
    if (record.expiresAt != null && now - record.expiresAt >= OFFICIAL_MESSAGE_INBOX_HISTORY_MS) {
      return false;
    }
  }
  return true;
}

export function toPlayerView(
  record: OfficialMessageRecord,
  viewer: OfficialMessageViewerContext,
  now = Date.now()
): PlayerOfficialMessageView {
  const expired = isExpired(record, now);
  const viewerKey = sanitizeViewerKey(viewer.viewerKey) ?? "";
  const myReactions: OfficialMessageReaction[] = [];
  if (viewerKey) {
    if (record.ackBy.includes(viewerKey)) myReactions.push("ack");
    if (record.likeBy.includes(viewerKey)) myReactions.push("like");
    if (record.dislikeBy.includes(viewerKey)) myReactions.push("dislike");
  }

  return {
    id: record.id,
    scope: record.scope,
    level: record.level,
    kind: record.kind,
    title: record.title,
    content: record.content,
    ...(record.targetRoomId ? { targetRoomId: record.targetRoomId } : {}),
    ...(record.targetPlayerId ? { targetPlayerId: record.targetPlayerId } : {}),
    popupInLobby: !expired && record.popupInLobby,
    bannerPinned: !expired && record.bannerPinned,
    allowReactions: record.allowReactions,
    actionType: record.actionType,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    expiresAt: record.expiresAt,
    isExpired: expired,
    isRead: viewerKey ? record.readBy.includes(viewerKey) : false,
    myReactions,
  };
}

export function toAdminView(
  record: OfficialMessageRecord,
  now = Date.now()
): AdminOfficialMessageView {
  return {
    id: record.id,
    scope: record.scope,
    level: record.level,
    kind: record.kind,
    title: record.title,
    content: record.content,
    ...(record.targetRoomId ? { targetRoomId: record.targetRoomId } : {}),
    ...(record.targetPlayerId ? { targetPlayerId: record.targetPlayerId } : {}),
    ...(record.targetPlayerName ? { targetPlayerName: record.targetPlayerName } : {}),
    ...(record.targetAccountId ? { targetAccountId: record.targetAccountId } : {}),
    ...(record.targetAccountLabel ? { targetAccountLabel: record.targetAccountLabel } : {}),
    popupInLobby: record.popupInLobby,
    bannerPinned: record.bannerPinned,
    allowReactions: record.allowReactions,
    actionType: record.actionType,
    ...(record.sourceFeedbackId ? { sourceFeedbackId: record.sourceFeedbackId } : {}),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    expiresAt: record.expiresAt,
    revokedAt: record.revokedAt,
    effectiveStatus: getEffectiveStatus(record, now),
    stats: {
      readCount: record.readBy.length,
      ackCount: record.ackBy.length,
      likeCount: record.likeBy.length,
      dislikeCount: record.dislikeBy.length,
    },
  };
}

function pruneOverflow(now: number): void {
  while (entries.length > OFFICIAL_MESSAGE_MAX_ENTRIES) {
    let victim = -1;
    // 优先清理最旧的已撤回或已过期记录
    for (let i = entries.length - 1; i >= 0; i--) {
      if (getEffectiveStatus(entries[i], now) !== "active") {
        victim = i;
        break;
      }
    }
    if (victim === -1) victim = entries.length - 1;
    entries.splice(victim, 1);
  }
}

function parseExpiresAt(
  rawExpiresAt: unknown,
  rawTtlMinutes: unknown,
  now: number
): { ok: true; expiresAt: number | null } | { ok: false; error: string } {
  if (rawExpiresAt === null) return { ok: true, expiresAt: null };
  if (typeof rawExpiresAt === "number") {
    if (!Number.isFinite(rawExpiresAt) || rawExpiresAt <= now) {
      return { ok: false, error: "过期时间必须晚于当前时间" };
    }
    return { ok: true, expiresAt: Math.floor(rawExpiresAt) };
  }
  if (typeof rawTtlMinutes === "number" && Number.isFinite(rawTtlMinutes)) {
    if (rawTtlMinutes <= 0) return { ok: true, expiresAt: null };
    const ms = Math.min(365 * 24 * 60, Math.max(1, Math.round(rawTtlMinutes))) * 60_000;
    return { ok: true, expiresAt: now + ms };
  }
  return { ok: true, expiresAt: null };
}

export function createOfficialMessage(
  input: unknown,
  now = Date.now()
): { ok: true; entry: OfficialMessageRecord } | { ok: false; error: string } {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, error: "参数格式有误" };
  }
  const raw = input as Record<string, unknown>;
  const scope = normalizeScope(raw.scope);
  if (!scope) {
    return { ok: false, error: "发送范围无效" };
  }
  const level = normalizeLevel(raw.level);
  const title = sanitizeSingleLine(raw.title, OFFICIAL_MESSAGE_TITLE_MAX);
  const content = sanitizeMultiline(raw.content, OFFICIAL_MESSAGE_CONTENT_MAX);
  if (!title) return { ok: false, error: "请填写消息标题" };
  if (!content) return { ok: false, error: "请填写消息正文" };

  const targetRoomId = scope === "room" ? normalizeRoomId(raw.targetRoomId) : undefined;
  if (scope === "room" && !targetRoomId) {
    return { ok: false, error: "请选择目标房间" };
  }
  const targetAccountId = scope === "account" ? normalizeOptionalId(raw.targetAccountId, 80) : undefined;
  if (scope === "account" && !targetAccountId) {
    return { ok: false, error: "请选择目标玩家账号" };
  }

  const expiryRes = parseExpiresAt(raw.expiresAt, raw.ttlMinutes, now);
  if (!expiryRes.ok) return expiryRes;

  const targetPlayerId = scope === "room" ? normalizeOptionalId(raw.targetPlayerId, 80) : undefined;
  const targetPlayerName =
    scope === "room" && targetPlayerId
      ? sanitizeSingleLine(raw.targetPlayerName, 32) || undefined
      : undefined;
  const targetAccountLabel =
    scope === "account"
      ? sanitizeSingleLine(raw.targetAccountLabel, 64) || undefined
      : undefined;

  const record: OfficialMessageRecord = {
    id: createId(),
    scope,
    level,
    kind: normalizeKind(raw.kind, scope, level),
    title,
    content,
    ...(targetRoomId ? { targetRoomId } : {}),
    ...(targetPlayerId ? { targetPlayerId } : {}),
    ...(targetPlayerName ? { targetPlayerName } : {}),
    ...(targetAccountId ? { targetAccountId } : {}),
    ...(targetAccountLabel ? { targetAccountLabel } : {}),
    popupInLobby: scope !== "room" && raw.popupInLobby === true,
    bannerPinned:
      typeof raw.bannerPinned === "boolean" ? raw.bannerPinned : level === "urgent",
    allowReactions: typeof raw.allowReactions === "boolean" ? raw.allowReactions : true,
    actionType: normalizeActionType(raw.actionType),
    ...(normalizeOptionalId(raw.sourceFeedbackId, 80)
      ? { sourceFeedbackId: normalizeOptionalId(raw.sourceFeedbackId, 80) }
      : {}),
    createdAt: now,
    updatedAt: now,
    expiresAt: expiryRes.expiresAt,
    revokedAt: null,
    readBy: [],
    ackBy: [],
    likeBy: [],
    dislikeBy: [],
  };

  entries.unshift(record);
  sortEntries();
  pruneOverflow(now);
  persistToDisk();
  return { ok: true, entry: { ...record } };
}

export function updateOfficialMessage(
  id: string,
  patch: unknown,
  now = Date.now()
): { ok: true; entry: OfficialMessageRecord } | { ok: false; statusCode: number; error: string } {
  const entry = entries.find((item) => item.id === id);
  if (!entry) return { ok: false, statusCode: 404, error: "消息不存在" };
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
    return { ok: false, statusCode: 400, error: "参数格式有误" };
  }
  const raw = patch as Record<string, unknown>;

  if (raw.title !== undefined) {
    const title = sanitizeSingleLine(raw.title, OFFICIAL_MESSAGE_TITLE_MAX);
    if (!title) return { ok: false, statusCode: 400, error: "消息标题不能为空" };
    entry.title = title;
  }
  if (raw.content !== undefined) {
    const content = sanitizeMultiline(raw.content, OFFICIAL_MESSAGE_CONTENT_MAX);
    if (!content) return { ok: false, statusCode: 400, error: "消息正文不能为空" };
    entry.content = content;
  }
  if (raw.level !== undefined) {
    entry.level = normalizeLevel(raw.level);
    if (raw.bannerPinned === undefined) {
      entry.bannerPinned = entry.level === "urgent";
    }
  }
  if (typeof raw.kind === "string" && VALID_KINDS.has(raw.kind as OfficialMessageKind)) {
    entry.kind = raw.kind as OfficialMessageKind;
  }
  if (typeof raw.popupInLobby === "boolean") {
    entry.popupInLobby = entry.scope !== "room" && raw.popupInLobby;
  }
  if (typeof raw.bannerPinned === "boolean") {
    entry.bannerPinned = raw.bannerPinned;
  }
  if (typeof raw.allowReactions === "boolean") {
    entry.allowReactions = raw.allowReactions;
  }
  if (raw.actionType !== undefined) {
    entry.actionType = normalizeActionType(raw.actionType);
  }
  if (raw.expiresAt !== undefined || raw.ttlMinutes !== undefined) {
    const expiryRes = parseExpiresAt(raw.expiresAt, raw.ttlMinutes, now);
    if (!expiryRes.ok) {
      return { ok: false, statusCode: 400, error: expiryRes.error };
    }
    entry.expiresAt = expiryRes.expiresAt;
    if (entry.expiresAt == null || entry.expiresAt > now) {
      sweptExpiredIds.delete(entry.id);
    }
  }
  if (raw.restore === true) {
    entry.revokedAt = null;
  }

  entry.updatedAt = now;
  sortEntries();
  persistToDisk();
  return { ok: true, entry: { ...entry } };
}

export function revokeOfficialMessage(
  id: string,
  now = Date.now()
): { ok: true; entry: OfficialMessageRecord } | { ok: false } {
  const entry = entries.find((item) => item.id === id);
  if (!entry) return { ok: false };
  if (entry.revokedAt == null) {
    entry.revokedAt = now;
    entry.updatedAt = now;
    sortEntries();
    persistToDisk();
  }
  return { ok: true, entry: { ...entry } };
}

export function deleteOfficialMessage(id: string): boolean {
  const idx = entries.findIndex((item) => item.id === id);
  if (idx === -1) return false;
  entries.splice(idx, 1);
  sweptExpiredIds.delete(id);
  persistToDisk();
  return true;
}

export function upsertFeedbackReplyNotification(
  params: {
    feedbackId: string;
    targetAccountId: string;
    targetAccountLabel?: string;
    replyContent: string;
    originalSnippet?: string;
  },
  now = Date.now()
): { ok: true; entry: OfficialMessageRecord; created: boolean } | { ok: false; error: string } {
  const feedbackId = normalizeOptionalId(params.feedbackId, 80);
  const targetAccountId = normalizeOptionalId(params.targetAccountId, 80);
  const replyClean = sanitizeMultiline(params.replyContent, 600);
  if (!feedbackId || !targetAccountId || !replyClean) {
    return { ok: false, error: "参数不完整" };
  }

  const snippet = sanitizeSingleLine(params.originalSnippet ?? "", 40);
  const bodyLines = snippet
    ? [`你的评价「${snippet}」收到了开发者回复：`, "", replyClean]
    : ["你的玩家评价收到了开发者回复：", "", replyClean];
  const content = sanitizeMultiline(bodyLines.join("\n"), OFFICIAL_MESSAGE_CONTENT_MAX);

  const existing = entries.find(
    (item) =>
      item.scope === "account" &&
      item.kind === "feedback_reply" &&
      item.sourceFeedbackId === feedbackId &&
      item.targetAccountId === targetAccountId
  );

  if (existing) {
    existing.title = "开发者回复了你的评价";
    existing.content = content;
    if (params.targetAccountLabel) {
      existing.targetAccountLabel = sanitizeSingleLine(params.targetAccountLabel, 64);
    }
    existing.revokedAt = null;
    existing.expiresAt = null;
    existing.updatedAt = now;
    existing.readBy = [];
    existing.ackBy = [];
    existing.likeBy = [];
    existing.dislikeBy = [];
    sortEntries();
    persistToDisk();
    return { ok: true, entry: { ...existing }, created: false };
  }

  const created = createOfficialMessage(
    {
      scope: "account",
      level: "normal",
      kind: "feedback_reply",
      title: "开发者回复了你的评价",
      content,
      targetAccountId,
      targetAccountLabel: params.targetAccountLabel,
      popupInLobby: false,
      bannerPinned: false,
      allowReactions: true,
      actionType: "open_feedback",
      sourceFeedbackId: feedbackId,
    },
    now
  );
  if (!created.ok) return created;
  return { ok: true, entry: created.entry, created: true };
}

export function listMessagesForViewer(
  viewer: OfficialMessageViewerContext,
  now = Date.now()
): PlayerOfficialMessageView[] {
  const visible = entries
    .filter((entry) => isVisibleToViewer(entry, viewer, now))
    .map((entry) => toPlayerView(entry, viewer, now));

  visible.sort((a, b) => {
    const aBanner = a.bannerPinned && !a.isExpired ? 1 : 0;
    const bBanner = b.bannerPinned && !b.isExpired ? 1 : 0;
    if (aBanner !== bBanner) return bBanner - aBanner;
    return b.updatedAt - a.updatedAt || b.createdAt - a.createdAt;
  });

  return visible.slice(0, 60);
}

export function listMessagesForAdmin(
  query: {
    scope?: unknown;
    status?: unknown;
    roomId?: unknown;
    q?: unknown;
    offset?: unknown;
    limit?: unknown;
  } = {},
  now = Date.now()
): {
  items: AdminOfficialMessageView[];
  total: number;
  hasMore: boolean;
  counts: { all: number; active: number; expired: number; revoked: number };
} {
  const scopeFilter = normalizeScope(query.scope);
  const statusFilter =
    query.status === "active" || query.status === "expired" || query.status === "revoked"
      ? (query.status as OfficialMessageEffectiveStatus)
      : "all";
  const roomFilter = normalizeRoomId(query.roomId);
  const q = typeof query.q === "string" ? query.q.trim().toLowerCase() : "";
  const offset =
    typeof query.offset === "number" && Number.isFinite(query.offset)
      ? Math.max(0, Math.floor(query.offset))
      : Math.max(0, parseInt(String(query.offset ?? "0"), 10) || 0);
  const rawLimit =
    typeof query.limit === "number" && Number.isFinite(query.limit)
      ? query.limit
      : parseInt(String(query.limit ?? "50"), 10);
  const limit = Number.isFinite(rawLimit)
    ? Math.min(100, Math.max(1, Math.floor(rawLimit)))
    : 50;

  let active = 0;
  let expired = 0;
  let revoked = 0;
  for (const item of entries) {
    const st = getEffectiveStatus(item, now);
    if (st === "active") active += 1;
    else if (st === "expired") expired += 1;
    else revoked += 1;
  }

  const filtered = entries.filter((item) => {
    if (scopeFilter && item.scope !== scopeFilter) return false;
    if (roomFilter && item.targetRoomId !== roomFilter) return false;
    if (statusFilter !== "all" && getEffectiveStatus(item, now) !== statusFilter) return false;
    if (q) {
      const haystacks = [
        item.title,
        item.content,
        item.targetRoomId ?? "",
        item.targetPlayerName ?? "",
        item.targetAccountLabel ?? "",
      ];
      if (!haystacks.some((h) => h.toLowerCase().includes(q))) return false;
    }
    return true;
  });

  const total = filtered.length;
  const items = filtered.slice(offset, offset + limit).map((item) => toAdminView(item, now));

  return {
    items,
    total,
    hasMore: offset + items.length < total,
    counts: {
      all: entries.length,
      active,
      expired,
      revoked,
    },
  };
}

function appendUniqueKey(list: string[], key: string): boolean {
  if (list.includes(key)) return false;
  if (list.length >= OFFICIAL_MESSAGE_REACTION_LIST_MAX) {
    list.shift();
  }
  list.push(key);
  return true;
}

export function markMessagesRead(
  ids: unknown,
  viewer: OfficialMessageViewerContext,
  now = Date.now()
): { changed: boolean; markedIds: string[] } {
  const viewerKey = sanitizeViewerKey(viewer.viewerKey);
  if (!viewerKey || !Array.isArray(ids) || ids.length === 0) {
    return { changed: false, markedIds: [] };
  }
  const cleanIds = new Set(
    ids
      .filter((x): x is string => typeof x === "string")
      .map((x) => x.trim())
      .filter(Boolean)
      .slice(0, 60)
  );
  if (cleanIds.size === 0) return { changed: false, markedIds: [] };

  let changed = false;
  const markedIds: string[] = [];
  for (const entry of entries) {
    if (!cleanIds.has(entry.id)) continue;
    if (!isVisibleToViewer(entry, viewer, now)) continue;
    if (appendUniqueKey(entry.readBy, viewerKey)) {
      changed = true;
    }
    markedIds.push(entry.id);
  }
  if (changed) persistToDisk();
  return { changed, markedIds };
}

export function toggleMessageReaction(
  id: string,
  reaction: unknown,
  viewer: OfficialMessageViewerContext,
  now = Date.now()
):
  | { ok: true; item: PlayerOfficialMessageView; changed: boolean }
  | { ok: false; statusCode: number; error: string } {
  const viewerKey = sanitizeViewerKey(viewer.viewerKey);
  if (!viewerKey) {
    return { ok: false, statusCode: 400, error: "缺少有效访客标识" };
  }
  if (reaction !== "ack" && reaction !== "like" && reaction !== "dislike") {
    return { ok: false, statusCode: 400, error: "反馈类型无效" };
  }
  const entry = entries.find((item) => item.id === id);
  if (!entry || !isVisibleToViewer(entry, viewer, now)) {
    return { ok: false, statusCode: 404, error: "消息不存在或已下线" };
  }
  if (!entry.allowReactions) {
    return { ok: false, statusCode: 400, error: "该消息未开启反馈按钮" };
  }

  const list =
    reaction === "ack"
      ? entry.ackBy
      : reaction === "like"
        ? entry.likeBy
        : entry.dislikeBy;
  const idx = list.indexOf(viewerKey);
  if (idx >= 0) {
    list.splice(idx, 1);
  } else {
    appendUniqueKey(list, viewerKey);
    // 赞与踩互斥：点赞时清除踩，点踩时清除赞
    if (reaction === "like") {
      const dIdx = entry.dislikeBy.indexOf(viewerKey);
      if (dIdx >= 0) entry.dislikeBy.splice(dIdx, 1);
    } else if (reaction === "dislike") {
      const lIdx = entry.likeBy.indexOf(viewerKey);
      if (lIdx >= 0) entry.likeBy.splice(lIdx, 1);
    }
  }
  appendUniqueKey(entry.readBy, viewerKey);
  persistToDisk();

  return {
    ok: true,
    item: toPlayerView(entry, viewer, now),
    changed: true,
  };
}

export function sweepExpiredOfficialMessages(now = Date.now()): boolean {
  let newlyExpired = false;
  for (const entry of entries) {
    if (entry.revokedAt != null) continue;
    if (entry.expiresAt != null && now >= entry.expiresAt) {
      if (!sweptExpiredIds.has(entry.id)) {
        sweptExpiredIds.add(entry.id);
        newlyExpired = true;
      }
    }
  }
  return newlyExpired;
}

export function revokeRoomScopedMessages(roomId: string, now = Date.now()): boolean {
  const cleanRoomId = normalizeRoomId(roomId);
  if (!cleanRoomId) return false;
  let changed = false;
  for (const entry of entries) {
    if (
      entry.scope === "room" &&
      entry.targetRoomId === cleanRoomId &&
      entry.revokedAt == null &&
      (entry.expiresAt == null || entry.expiresAt > now)
    ) {
      entry.revokedAt = now;
      entry.updatedAt = now;
      changed = true;
    }
  }
  if (changed) {
    sortEntries();
    persistToDisk();
  }
  return changed;
}

export function getOfficialMessageById(id: string): OfficialMessageRecord | undefined {
  const entry = entries.find((item) => item.id === id);
  return entry ? { ...entry } : undefined;
}

/** 仅测试使用 */
export function resetOfficialMessageStoreForTests(): void {
  entries = [];
  persistPath = null;
  persistDisabled = false;
  sweptExpiredIds.clear();
}
