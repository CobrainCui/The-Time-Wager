import test from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import {
  dayKey,
  flushVisitorStats,
  getVisitorSummary,
  initVisitorStatsPersistence,
  onSocketConnect,
  onSocketDisconnect,
  recordGameCompleted,
  recordGameStarted,
  recordRoomJoined,
  resetVisitorStatsForTest,
} from "./visitorStats.js";
import type { Player } from "./gameState.js";

const A = "visitor-aaaaaaaaaaaa";
const B = "visitor-bbbbbbbbbbbb";
const C = "visitor-cccccccccccc";
const NOW = Date.UTC(2026, 11, 6, 4, 0, 0);

function human(id: string, accountId?: string): Player {
  return { id, name: `P_${id}`, accountId } as unknown as Player;
}
function ai(id: string): Player {
  return { id, name: "🤖bot", isAI: true } as unknown as Player;
}

test("visitor funnel separates browsing, joining, starting and completing (guests included)", () => {
  resetVisitorStatsForTest();
  onSocketConnect("s1", A, NOW);
  onSocketConnect("s2", B, NOW);
  onSocketConnect("s3", C, NOW);
  onSocketConnect("s4", "bad id!", NOW); // 非法 ID：只算在线，不算访客

  recordRoomJoined("s1", "R1", "p1", false, NOW);
  recordRoomJoined("s2", "R1", "p2", true, NOW);
  const game = { roomId: "R1", players: [human("p1"), human("p2", "acc-2"), ai("ai_1")] };
  recordGameStarted(game, NOW);
  recordGameCompleted(game, NOW);

  const s = getVisitorSummary(NOW);
  assert.equal(s.totals.visitors, 3);
  assert.equal(s.liveNow, 4);
  assert.equal(s.peakOnline.count, 4);
  assert.deepEqual(s.funnel.allTime, { visited: 3, joined: 2, started: 2, completed: 2 });
  assert.equal(s.totals.guests, 2); // A 与 C 没有账号
  assert.equal(s.totals.registered, 1);
  assert.deepEqual(s.funnel.today, { visited: 3, joined: 2, started: 2, completed: 2 });
  assert.equal(s.trend.at(-1)?.date, dayKey(NOW));
  assert.equal(s.trend.at(-1)?.completed, 2);
});

test("browse-only visitor is not counted as joined; reconnect within 30min is one visit", () => {
  resetVisitorStatsForTest();
  onSocketConnect("s1", A, NOW);
  onSocketDisconnect("s1", NOW + 1000);
  onSocketConnect("s2", A, NOW + 60_000);
  onSocketDisconnect("s2", NOW + 61_000);
  onSocketConnect("s3", A, NOW + 3 * 60 * 60 * 1000);

  const s = getVisitorSummary(NOW + 3 * 60 * 60 * 1000);
  assert.equal(s.totals.visitors, 1);
  assert.equal(s.totals.totalVisits, 2);
  assert.equal(s.funnel.allTime.joined, 0);
  assert.equal(s.liveNow, 1);
});

test("returning visitors are those active on 2+ days; persistence round-trips", () => {
  resetVisitorStatsForTest();
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "vstats-")), "visitor_stats.json");
  initVisitorStatsPersistence(file);
  onSocketConnect("s1", A, NOW);
  onSocketConnect("s2", A, NOW + 24 * 60 * 60 * 1000);
  onSocketConnect("s3", B, NOW + 24 * 60 * 60 * 1000);
  flushVisitorStats();

  resetVisitorStatsForTest();
  initVisitorStatsPersistence(file);
  const s = getVisitorSummary(NOW + 24 * 60 * 60 * 1000);
  assert.equal(s.totals.visitors, 2);
  assert.equal(s.totals.returning, 1);
  assert.equal(s.funnel.last7d.visited, 2);
  assert.equal(s.funnel.today.visited, 2);
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
});
