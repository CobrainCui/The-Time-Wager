import crypto from "node:crypto";
import fs from "node:fs";
import { writeJsonAtomic } from "../util/atomicJson.js";
import { SAFETY_NOTICE_FROM_NAME } from "../ai/aiSafety.js";
import { maskForbiddenText } from "../logic/forbiddenText.js";
import {
  EquippedTagView,
  TAG_BY_ID,
  computeFunTagTier,
  isAllowedTagImageId,
  resolveTagDisplayName,
} from "../logic/tagCatalog.js";

export interface PlayerAccountRecord {
  id: string;
  username: string;
  usernameLower: string;
  nickname: string;
  passwordSalt: string;
  passwordHash: string;
  passwordVersion: number;
  createdAt: number;
  updatedAt: number;
  lastLoginAt: number;
  tagCounts?: Record<string, number>;
  tagLastEarnedAt?: Record<string, number>;
  equippedTagId?: string | null;
  onlineDiscoverable?: boolean;
}

export interface PublicPlayerAccount {
  id: string;
  username: string;
  nickname: string;
  createdAt: number;
  updatedAt: number;
  lastLoginAt: number;
  tagCounts: Record<string, number>;
  tagLastEarnedAt: Record<string, number>;
  equippedTagId: string | null;
  equippedTag: EquippedTagView | null;
  onlineDiscoverable: boolean;
}

type AccountsFile = {
  tokenSecret: string;
  accounts: PlayerAccountRecord[];
};

const TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const USERNAME_REGEX = /^[\u4e00-\u9fa5A-Za-z0-9_.-]{3,16}$/;

let persistPath: string | null = null;
let persistDisabled = false;
let tokenSecret: string = crypto.randomBytes(32).toString("hex");
const accountsById = new Map<string, PlayerAccountRecord>();
const accountIdByUsernameLower = new Map<string, string>();

export function initPlayerAuthPersistence(filePath: string): void {
  persistPath = filePath;
  persistDisabled = false;
  accountsById.clear();
  accountIdByUsernameLower.clear();
  loadFromDisk();
}

function loadFromDisk(): void {
  if (!persistPath || !fs.existsSync(persistPath)) {
    tokenSecret = crypto.randomBytes(32).toString("hex");
    persistToDisk();
    return;
  }
  try {
    const raw = fs.readFileSync(persistPath, "utf-8");
    const parsed = JSON.parse(raw) as Partial<AccountsFile>;
    if (typeof parsed.tokenSecret === "string" && parsed.tokenSecret.length >= 32) {
      tokenSecret = parsed.tokenSecret;
    } else {
      tokenSecret = crypto.randomBytes(32).toString("hex");
    }
    if (!Array.isArray(parsed.accounts)) {
      persistDisabled = true;
      console.error("Player accounts parse: missing accounts array; refusing further writes");
      return;
    }
    for (const acc of parsed.accounts) {
      if (!acc?.id || typeof acc.username !== "string" || typeof acc.usernameLower !== "string") {
        continue;
      }
      accountsById.set(acc.id, acc);
      accountIdByUsernameLower.set(acc.usernameLower, acc.id);
    }
  } catch (err) {
    persistDisabled = true;
    console.error("Failed to load player accounts; refusing further writes:", err);
  }
}

function persistToDisk(): void {
  if (!persistPath || persistDisabled) return;
  try {
    const accounts = [...accountsById.values()].sort((a, b) => b.createdAt - a.createdAt);
    writeJsonAtomic(persistPath, { tokenSecret, accounts });
  } catch (err) {
    console.error("Failed to persist player accounts:", err);
  }
}

export function buildEquippedTagViewFromAccount(
  acc: Pick<PlayerAccountRecord, "equippedTagId" | "tagCounts"> | undefined
): EquippedTagView | null {
  if (!acc?.equippedTagId) return null;
  const def = TAG_BY_ID[acc.equippedTagId];
  if (!def) return null;
  const count = acc.tagCounts?.[acc.equippedTagId] ?? 0;
  if (count <= 0) return null;
  const tier: 1 | 2 | 3 = def.category === "fun" ? computeFunTagTier(count) : 1;
  return {
    id: def.id,
    category: def.category,
    displayName: resolveTagDisplayName(def, tier, false),
    color: def.color,
    icon: def.icon,
    tier,
  };
}

export function buildEquippedTagView(accountId: string | undefined): EquippedTagView | null {
  if (!accountId) return null;
  return buildEquippedTagViewFromAccount(accountsById.get(accountId));
}

export function getAccountTagCounts(accountId: string): Record<string, number> {
  const acc = accountsById.get(accountId);
  return acc?.tagCounts ? { ...acc.tagCounts } : {};
}

function toPublicAccount(acc: PlayerAccountRecord): PublicPlayerAccount {
  return {
    id: acc.id,
    username: acc.username,
    nickname: acc.nickname,
    createdAt: acc.createdAt,
    updatedAt: acc.updatedAt,
    lastLoginAt: acc.lastLoginAt,
    tagCounts: acc.tagCounts ? { ...acc.tagCounts } : {},
    tagLastEarnedAt: acc.tagLastEarnedAt ? { ...acc.tagLastEarnedAt } : {},
    equippedTagId: acc.equippedTagId ?? null,
    equippedTag: buildEquippedTagViewFromAccount(acc),
    onlineDiscoverable: Boolean(acc.onlineDiscoverable),
  };
}

export function getPublicPlayerAccount(accountId: string): PublicPlayerAccount | null {
  const acc = accountsById.get(accountId);
  return acc ? toPublicAccount(acc) : null;
}

export function validateUsername(raw: unknown): { ok: true; username: string } | { ok: false; message: string } {
  const username = typeof raw === "string" ? raw.trim() : "";
  if (!USERNAME_REGEX.test(username)) {
    return {
      ok: false,
      message: "用户名需为 3–16 位，仅支持中文、字母、数字或 _ . -",
    };
  }
  return { ok: true, username };
}

export function validatePassword(raw: unknown): { ok: true; password: string } | { ok: false; message: string } {
  const password = typeof raw === "string" ? raw : "";
  if (password.length < 6 || password.length > 64) {
    return { ok: false, message: "密码长度需为 6–64 位" };
  }
  return { ok: true, password };
}

export function validateNickname(raw: unknown): { ok: true; nickname: string } | { ok: false; message: string } {
  const cleaned =
    typeof raw === "string"
      ? raw.replace(/[\u200B-\u200D\uFEFF\u0000-\u001F\u007F]/g, "").trim()
      : "";
  const nickname = cleaned;
  if (nickname.length < 1 || nickname.length > 12) {
    return { ok: false, message: "昵称需为 1–12 个字符" };
  }
  if (
    nickname.startsWith("🤖") ||
    /^AI[_-]/i.test(nickname) ||
    /^AI\d+$/i.test(nickname) ||
    nickname === SAFETY_NOTICE_FROM_NAME
  ) {
    return { ok: false, message: "该昵称使用系统保留词，请更换昵称" };
  }
  if (maskForbiddenText(nickname) !== nickname) {
    return { ok: false, message: "昵称包含不适宜内容，请更换昵称" };
  }
  return { ok: true, nickname };
}

function hashPassword(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64).toString("hex");
}

function verifyPasswordHash(password: string, salt: string, expectedHash: string): boolean {
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHash, "hex");
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

type TokenPayload = {
  sub: string;
  pwv: number;
  iat: number;
  exp: number;
};

function signPlayerToken(acc: PlayerAccountRecord, now = Date.now()): string {
  const payload: TokenPayload = {
    sub: acc.id,
    pwv: acc.passwordVersion,
    iat: now,
    exp: now + TOKEN_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf-8").toString("base64url");
  const sig = crypto.createHmac("sha256", tokenSecret).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifyPlayerToken(
  token: string | undefined,
  now = Date.now()
): PublicPlayerAccount | null {
  if (!token || typeof token !== "string") return null;
  const trimmed = token.trim();
  const dot = trimmed.indexOf(".");
  if (dot <= 0 || dot === trimmed.length - 1) return null;
  const encoded = trimmed.slice(0, dot);
  const sig = trimmed.slice(dot + 1);
  const expectedSig = crypto.createHmac("sha256", tokenSecret).update(encoded).digest("base64url");
  const sigBuf = Buffer.from(sig, "utf-8");
  const expectedBuf = Buffer.from(expectedSig, "utf-8");
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf-8")) as Partial<TokenPayload>;
    if (
      typeof parsed.sub !== "string" ||
      typeof parsed.pwv !== "number" ||
      typeof parsed.exp !== "number"
    ) {
      return null;
    }
    if (now > parsed.exp) return null;
    const acc = accountsById.get(parsed.sub);
    if (!acc || acc.passwordVersion !== parsed.pwv) return null;
    return toPublicAccount(acc);
  } catch {
    return null;
  }
}

export function registerPlayerAccount(input: {
  username: unknown;
  password: unknown;
  nickname: unknown;
}):
  | { ok: true; account: PublicPlayerAccount; token: string }
  | { ok: false; status: number; message: string } {
  const u = validateUsername(input.username);
  if (!u.ok) return { ok: false, status: 400, message: u.message };
  const p = validatePassword(input.password);
  if (!p.ok) return { ok: false, status: 400, message: p.message };
  const n = validateNickname(input.nickname);
  if (!n.ok) return { ok: false, status: 400, message: n.message };

  const usernameLower = u.username.toLowerCase();
  if (accountIdByUsernameLower.has(usernameLower)) {
    return { ok: false, status: 409, message: "该用户名已被注册，请更换用户名" };
  }

  const now = Date.now();
  const salt = crypto.randomBytes(16).toString("hex");
  const record: PlayerAccountRecord = {
    id: crypto.randomUUID(),
    username: u.username,
    usernameLower,
    nickname: n.nickname,
    passwordSalt: salt,
    passwordHash: hashPassword(p.password, salt),
    passwordVersion: 1,
    createdAt: now,
    updatedAt: now,
    lastLoginAt: now,
  };
  accountsById.set(record.id, record);
  accountIdByUsernameLower.set(record.usernameLower, record.id);
  persistToDisk();
  return {
    ok: true,
    account: toPublicAccount(record),
    token: signPlayerToken(record, now),
  };
}

export function loginPlayerAccount(input: {
  username: unknown;
  password: unknown;
}):
  | { ok: true; account: PublicPlayerAccount; token: string }
  | { ok: false; status: number; message: string } {
  const username = typeof input.username === "string" ? input.username.trim() : "";
  const password = typeof input.password === "string" ? input.password : "";
  if (!username || !password) {
    return { ok: false, status: 400, message: "请输入用户名和密码" };
  }
  const id = accountIdByUsernameLower.get(username.toLowerCase());
  const acc = id ? accountsById.get(id) : undefined;
  if (!acc || !verifyPasswordHash(password, acc.passwordSalt, acc.passwordHash)) {
    return { ok: false, status: 401, message: "用户名或密码不正确" };
  }
  const now = Date.now();
  acc.lastLoginAt = now;
  persistToDisk();
  return {
    ok: true,
    account: toPublicAccount(acc),
    token: signPlayerToken(acc, now),
  };
}

export function updatePlayerNickname(
  accountId: string,
  rawNickname: unknown
): { ok: true; account: PublicPlayerAccount } | { ok: false; status: number; message: string } {
  const acc = accountsById.get(accountId);
  if (!acc) return { ok: false, status: 404, message: "账号不存在" };
  const n = validateNickname(rawNickname);
  if (!n.ok) return { ok: false, status: 400, message: n.message };
  acc.nickname = n.nickname;
  acc.updatedAt = Date.now();
  persistToDisk();
  return { ok: true, account: toPublicAccount(acc) };
}

export function changePlayerPassword(
  accountId: string,
  currentPassword: unknown,
  newPassword: unknown
):
  | { ok: true; account: PublicPlayerAccount; token: string }
  | { ok: false; status: number; message: string } {
  const acc = accountsById.get(accountId);
  if (!acc) return { ok: false, status: 404, message: "账号不存在" };
  const cur = typeof currentPassword === "string" ? currentPassword : "";
  if (!verifyPasswordHash(cur, acc.passwordSalt, acc.passwordHash)) {
    return { ok: false, status: 401, message: "原密码不正确" };
  }
  const p = validatePassword(newPassword);
  if (!p.ok) return { ok: false, status: 400, message: p.message };

  const now = Date.now();
  const salt = crypto.randomBytes(16).toString("hex");
  acc.passwordSalt = salt;
  acc.passwordHash = hashPassword(p.password, salt);
  acc.passwordVersion += 1;
  acc.updatedAt = now;
  persistToDisk();
  return {
    ok: true,
    account: toPublicAccount(acc),
    token: signPlayerToken(acc, now),
  };
}

export function listPlayerAccountsForAdmin(q?: string): PublicPlayerAccount[] {
  const needle = (q ?? "").trim().toLowerCase();
  let list = [...accountsById.values()];
  if (needle) {
    list = list.filter(
      (a) =>
        a.usernameLower.includes(needle) ||
        a.nickname.toLowerCase().includes(needle) ||
        a.id.toLowerCase().includes(needle)
    );
  }
  list.sort((a, b) => b.lastLoginAt - a.lastLoginAt || b.createdAt - a.createdAt);
  return list.map(toPublicAccount);
}

export function adminResetPlayerPassword(
  accountId: string,
  newPassword: unknown
): { ok: true; account: PublicPlayerAccount } | { ok: false; status: number; message: string } {
  const acc = accountsById.get(accountId);
  if (!acc) return { ok: false, status: 404, message: "账号不存在" };
  const p = validatePassword(newPassword);
  if (!p.ok) return { ok: false, status: 400, message: p.message };

  const now = Date.now();
  const salt = crypto.randomBytes(16).toString("hex");
  acc.passwordSalt = salt;
  acc.passwordHash = hashPassword(p.password, salt);
  acc.passwordVersion += 1;
  acc.updatedAt = now;
  persistToDisk();
  return { ok: true, account: toPublicAccount(acc) };
}

export function recordAccountMatchTags(accountId: string, tagIds: string[]): void {
  const acc = accountsById.get(accountId);
  if (!acc || tagIds.length === 0) return;
  const uniqueIds = [...new Set(tagIds)].filter((id) => isAllowedTagImageId(id));
  if (uniqueIds.length === 0) return;
  if (!acc.tagCounts) acc.tagCounts = {};
  if (!acc.tagLastEarnedAt) acc.tagLastEarnedAt = {};
  const now = Date.now();
  for (const id of uniqueIds) {
    acc.tagCounts[id] = (acc.tagCounts[id] ?? 0) + 1;
    acc.tagLastEarnedAt[id] = now;
  }
  acc.updatedAt = now;
  persistToDisk();
}

export function setAccountEquippedTag(
  accountId: string,
  rawTagId: unknown
): { ok: true; account: PublicPlayerAccount } | { ok: false; status: number; message: string } {
  const acc = accountsById.get(accountId);
  if (!acc) return { ok: false, status: 404, message: "账号不存在" };

  if (rawTagId === null || rawTagId === "" || rawTagId === undefined) {
    acc.equippedTagId = null;
    acc.updatedAt = Date.now();
    persistToDisk();
    return { ok: true, account: toPublicAccount(acc) };
  }

  const tagId = typeof rawTagId === "string" ? rawTagId.trim() : "";
  if (!isAllowedTagImageId(tagId)) {
    return { ok: false, status: 400, message: "无效的称号 ID" };
  }
  const earnedCount = acc.tagCounts?.[tagId] ?? 0;
  if (earnedCount <= 0) {
    return { ok: false, status: 400, message: "尚未解锁该称号，无法设为招牌佩戴" };
  }
  acc.equippedTagId = tagId;
  acc.updatedAt = Date.now();
  persistToDisk();
  return { ok: true, account: toPublicAccount(acc) };
}

export function setAccountOnlineDiscoverable(
  accountId: string,
  rawEnabled: unknown
): { ok: true; account: PublicPlayerAccount } | { ok: false; status: number; message: string } {
  const acc = accountsById.get(accountId);
  if (!acc) return { ok: false, status: 404, message: "账号不存在" };
  if (typeof rawEnabled !== "boolean") {
    return { ok: false, status: 400, message: "参数格式不正确" };
  }
  acc.onlineDiscoverable = rawEnabled;
  acc.updatedAt = Date.now();
  persistToDisk();
  return { ok: true, account: toPublicAccount(acc) };
}
