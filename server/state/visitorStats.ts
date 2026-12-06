import fs from "fs";
import { writeJsonAtomic } from "../util/atomicJson.js";
import { isAiPlayer } from "../util/isAiPlayer.js";
import type { Player } from "./gameState.js";

/**
 * 访客与漏斗统计（含游客）。
 *
 * 隐私：只存浏览器本地随机生成的匿名 ID，不存 IP、昵称、聊天内容。
 * 阶段：来访 → 进过房间 → 开过局 → 打完整局。
 * 一个浏览器 = 一位访客（换浏览器/清缓存会被算成新访客，所以是估算值）。
 */

const VISITOR_ID_RE = /^[A-Za-z0-9_-]{12,64}$/;
const MAX_VISITORS = 200_000;
const MAX_DAYS = 400;
const PRUNE_BATCH = 10_000;
const REVISIT_GAP_MS = 30 * 60 * 1000;
const PERSIST_DEBOUNCE_MS = 30_000;
const DAY_SET_CAP = 50_000;
const PLAYER_KEY_CAP = 20_000;
/** 固定按北京时间切天，避免服务器时区不同导致"今天"错位 */
const TZ_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

type VisitorRec = {
  firstSeenAt: number;
  lastSeenAt: number;
  /** 间隔超过 30 分钟再次进入算一次新的访问 */
  visits: number;
  /** 是否以登录账号进过房间（不保存账号 ID，保持匿名） */
  registered?: boolean;
  joinedAt?: number;
  startedAt?: number;
  completedAt?: number;
  gamesStarted: number;
  gamesCompleted: number;
};

type DayRec = { v: Set<string>; j: Set<string>; s: Set<string>; c: Set<string>; peak: number };

type StatsFile = {
  version: 1;
  trackingSince: number;
  peak: { count: number; at: number };
  visitors: Record<string, VisitorRec>;
  days: Record<string, { v: string[]; j: string[]; s: string[]; c: string[]; peak: number }>;
};

let persistPath: string | null = null;
let persistDisabled = false;
let persistTimer: NodeJS.Timeout | null = null;
let trackingSince = Date.now();
let peak = { count: 0, at: 0 };
const visitors = new Map<string, VisitorRec>();
const days = new Map<string, DayRec>();
/** 在线连接：socketId → visitorId（无 ID 的连接记 null，只参与在线人数） */
const liveSockets = new Map<string, string | null>();
/** `${roomId}|${playerId}` → visitorId，开局/结算时据此找回访客（玩家中途断线也能算） */
const playerVisitor = new Map<string, string>();

export function dayKey(ts: number): string {
  return new Date(ts + TZ_OFFSET_MS).toISOString().slice(0, 10);
}

function addCapped(set: Set<string>, id: string): void {
  if (set.has(id) || set.size < DAY_SET_CAP) set.add(id);
}

function dayRec(key: string): DayRec {
  let d = days.get(key);
  if (!d) {
    d = { v: new Set(), j: new Set(), s: new Set(), c: new Set(), peak: 0 };
    days.set(key, d);
    if (days.size > MAX_DAYS) {
      const oldest = [...days.keys()].sort()[0];
      if (oldest) days.delete(oldest);
    }
  }
  return d;
}

export function resetVisitorStatsForTest(): void {
  visitors.clear();
  days.clear();
  liveSockets.clear();
  playerVisitor.clear();
  peak = { count: 0, at: 0 };
  trackingSince = Date.now();
  persistPath = null;
  persistDisabled = false;
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
}

export function initVisitorStatsPersistence(filePath: string): void {
  persistPath = filePath;
  persistDisabled = false;
  if (!fs.existsSync(filePath)) return;
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf-8")) as StatsFile;
    if (!parsed || typeof parsed.visitors !== "object" || typeof parsed.days !== "object") {
      persistDisabled = true;
      console.error("Visitor stats parse: unexpected shape; refusing further writes");
      return;
    }
    visitors.clear();
    days.clear();
    for (const [id, rec] of Object.entries(parsed.visitors)) {
      if (!VISITOR_ID_RE.test(id) || !rec || typeof rec.firstSeenAt !== "number") continue;
      if (visitors.size >= MAX_VISITORS) break;
      const num = (x: unknown, d: number) => (typeof x === "number" && Number.isFinite(x) ? x : d);
      visitors.set(id, {
        firstSeenAt: rec.firstSeenAt,
        lastSeenAt: num(rec.lastSeenAt, rec.firstSeenAt),
        visits: num(rec.visits, 1),
        registered: rec.registered === true,
        joinedAt: typeof rec.joinedAt === "number" ? rec.joinedAt : undefined,
        startedAt: typeof rec.startedAt === "number" ? rec.startedAt : undefined,
        completedAt: typeof rec.completedAt === "number" ? rec.completedAt : undefined,
        gamesStarted: num(rec.gamesStarted, 0),
        gamesCompleted: num(rec.gamesCompleted, 0),
      });
    }
    for (const [k, d] of Object.entries(parsed.days)) {
      days.set(k, {
        v: new Set(d.v ?? []),
        j: new Set(d.j ?? []),
        s: new Set(d.s ?? []),
        c: new Set(d.c ?? []),
        peak: typeof d.peak === "number" ? d.peak : 0,
      });
    }
    if (typeof parsed.trackingSince === "number") trackingSince = parsed.trackingSince;
    if (parsed.peak && typeof parsed.peak.count === "number") peak = parsed.peak;
  } catch (err) {
    persistDisabled = true;
    console.error("Visitor stats parse failed; refusing further writes:", err);
  }
}

function persistNow(): void {
  if (!persistPath || persistDisabled) return;
  try {
    const out: StatsFile = {
      version: 1,
      trackingSince,
      peak,
      visitors: Object.fromEntries(visitors),
      days: Object.fromEntries(
        [...days].map(([k, d]) => [
          k,
          { v: [...d.v], j: [...d.j], s: [...d.s], c: [...d.c], peak: d.peak },
        ])
      ),
    };
    writeJsonAtomic(persistPath, out);
  } catch (err) {
    console.error("Visitor stats persist failed:", err);
  }
}

/** 立即落盘（进程退出前/测试用） */
export function flushVisitorStats(): void {
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  persistNow();
}

function schedulePersist(): void {
  if (!persistPath || persistDisabled || persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    persistNow();
  }, PERSIST_DEBOUNCE_MS);
  persistTimer.unref?.();
}

function pruneVisitorsIfNeeded(): void {
  // 超出 5% 余量才一次性清掉最旧的一批，平时不排序
  if (visitors.size <= MAX_VISITORS + PRUNE_BATCH) return;
  const sorted = [...visitors.entries()].sort((a, b) => a[1].lastSeenAt - b[1].lastSeenAt);
  for (const [id] of sorted.slice(0, visitors.size - MAX_VISITORS)) visitors.delete(id);
}

export function isValidVisitorId(id: unknown): id is string {
  return typeof id === "string" && VISITOR_ID_RE.test(id);
}

export function onSocketConnect(socketId: string, rawVisitorId: unknown, now = Date.now()): void {
  const vid = isValidVisitorId(rawVisitorId) ? rawVisitorId : null;
  liveSockets.set(socketId, vid);

  const dk = dayKey(now);
  const day = dayRec(dk);
  const live = liveSockets.size;
  if (live > day.peak) day.peak = live;
  if (live > peak.count) peak = { count: live, at: now };

  if (vid) {
    const rec = visitors.get(vid);
    if (!rec) {
      visitors.set(vid, {
        firstSeenAt: now,
        lastSeenAt: now,
        visits: 1,
        gamesStarted: 0,
        gamesCompleted: 0,
      });
      pruneVisitorsIfNeeded();
    } else {
      if (now - rec.lastSeenAt > REVISIT_GAP_MS) rec.visits += 1;
      rec.lastSeenAt = now;
    }
    addCapped(day.v, vid);
  }
  schedulePersist();
}

export function onSocketDisconnect(socketId: string, now = Date.now()): void {
  const vid = liveSockets.get(socketId);
  liveSockets.delete(socketId);
  if (vid) {
    const rec = visitors.get(vid);
    if (rec) rec.lastSeenAt = now;
  }
  schedulePersist();
}

/** 真人成功入座（含重连）时调用 */
export function recordRoomJoined(
  socketId: string,
  roomId: string,
  playerId: string,
  hasAccount: boolean,
  now = Date.now()
): void {
  const vid = liveSockets.get(socketId);
  if (!vid) return;
  const rec = visitors.get(vid);
  if (!rec) return;
  const pkey = `${roomId}|${playerId}`;
  if (!playerVisitor.has(pkey) && playerVisitor.size >= PLAYER_KEY_CAP) {
    const first = playerVisitor.keys().next().value;
    if (first !== undefined) playerVisitor.delete(first);
  }
  playerVisitor.set(pkey, vid);
  if (hasAccount) rec.registered = true;
  if (!rec.joinedAt) rec.joinedAt = now;
  rec.lastSeenAt = now;
  const day = dayRec(dayKey(now));
  addCapped(day.v, vid);
  addCapped(day.j, vid);
  schedulePersist();
}

type GameLike = { roomId: string; players: Player[] };

function markStage(game: GameLike, stage: "started" | "completed", now: number): void {
  try {
    markStageUnsafe(game, stage, now);
  } catch (err) {
    console.error("Visitor stats markStage failed:", err);
  }
}

function markStageUnsafe(game: GameLike, stage: "started" | "completed", now: number): void {
  const day = dayRec(dayKey(now));
  for (const p of game.players) {
    if (isAiPlayer(p)) continue;
    const vid = playerVisitor.get(`${game.roomId}|${p.id}`);
    if (!vid) continue;
    const rec = visitors.get(vid);
    if (!rec) continue;
    // 进房记录可能因重启丢失：开局/打完的人一定进过房
    if (!rec.joinedAt) rec.joinedAt = now;
    addCapped(day.v, vid);
    addCapped(day.j, vid);
    if (p.accountId) rec.registered = true;
    if (stage === "started") {
      if (!rec.startedAt) rec.startedAt = now;
      rec.gamesStarted += 1;
      addCapped(day.s, vid);
    } else {
      if (!rec.startedAt) rec.startedAt = now;
      if (!rec.completedAt) rec.completedAt = now;
      rec.gamesCompleted += 1;
      addCapped(day.s, vid);
      addCapped(day.c, vid);
    }
  }
  schedulePersist();
}

export function recordGameStarted(game: GameLike, now = Date.now()): void {
  markStage(game, "started", now);
}

export function recordGameCompleted(game: GameLike, now = Date.now()): void {
  markStage(game, "completed", now);
}

function unionSize(keys: string[], pick: (d: DayRec) => Set<string>): number {
  const u = new Set<string>();
  for (const k of keys) {
    const d = days.get(k);
    if (d) for (const id of pick(d)) u.add(id);
  }
  return u.size;
}

function lastDayKeys(n: number, now: number): string[] {
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i--) out.push(dayKey(now - i * DAY_MS));
  return out;
}

export type FunnelCounts = { visited: number; joined: number; started: number; completed: number };

function funnelOf(ids: Iterable<VisitorRec>): FunnelCounts {
  const f: FunnelCounts = { visited: 0, joined: 0, started: 0, completed: 0 };
  for (const r of ids) {
    f.visited += 1;
    if (r.joinedAt) f.joined += 1;
    if (r.startedAt) f.started += 1;
    if (r.completedAt) f.completed += 1;
  }
  return f;
}

export function getVisitorSummary(now = Date.now()) {
  const all = [...visitors.values()];
  const guests = all.filter((r) => !r.registered);
  const registered = all.filter((r) => r.registered);

  const activeDaysByVisitor = new Map<string, number>();
  for (const d of days.values()) {
    for (const id of d.v) activeDaysByVisitor.set(id, (activeDaysByVisitor.get(id) ?? 0) + 1);
  }
  let returning = 0;
  for (const n of activeDaysByVisitor.values()) if (n >= 2) returning += 1;

  const todayKeys = lastDayKeys(1, now);
  const week = lastDayKeys(7, now);
  const funnelWindow = (keys: string[]): FunnelCounts => ({
    visited: unionSize(keys, (d) => d.v),
    joined: unionSize(keys, (d) => d.j),
    started: unionSize(keys, (d) => d.s),
    completed: unionSize(keys, (d) => d.c),
  });

  const trend = lastDayKeys(14, now).map((k) => {
    const d = days.get(k);
    return {
      date: k,
      visited: d?.v.size ?? 0,
      joined: d?.j.size ?? 0,
      started: d?.s.size ?? 0,
      completed: d?.c.size ?? 0,
      peakOnline: d?.peak ?? 0,
    };
  });

  const totalVisits = all.reduce((s, r) => s + r.visits, 0);
  const gamesStartedSum = all.reduce((s, r) => s + r.gamesStarted, 0);
  const gamesCompletedSum = all.reduce((s, r) => s + r.gamesCompleted, 0);

  return {
    trackingSince,
    liveNow: liveSockets.size,
    peakOnline: peak,
    totals: {
      visitors: all.length,
      guests: guests.length,
      registered: registered.length,
      returning,
      totalVisits,
      avgVisitsPerVisitor: all.length > 0 ? Math.round((totalVisits / all.length) * 10) / 10 : 0,
      gamesStartedSum,
      gamesCompletedSum,
    },
    funnel: {
      allTime: funnelOf(all),
      guests: funnelOf(guests),
      registered: funnelOf(registered),
      today: funnelWindow(todayKeys),
      last7d: funnelWindow(week),
    },
    trend,
  };
}
