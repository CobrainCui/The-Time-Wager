/**
 * 生产环境功能验证：AI 投资响应速度 / aiDeadlinePaused / AI 私信回复 / 阶段推进
 *
 * 用法:
 *   ADMIN_TOKEN=xxx node scratch/qa-prod-fixes.mjs
 *   （可选 PROD_URL、QA_SECONDS=300）
 *
 * 只创建 1 个隔离房间（随机 QAGAME####），测试结束主动断开。
 * 不读取 .env，不打印管理员密钥。
 */
import { io } from "../frontend/node_modules/socket.io-client/build/esm/index.js";

const URL = process.env.PROD_URL || "https://guangyinduidu.com";
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || "";
const DURATION_MS = Math.max(60, Number(process.env.QA_SECONDS || 300)) * 1000;
const ROOM_ID = "QAGAME" + String(1000 + Math.floor(Math.random() * 9000));
const NAME = "QA真人" + String(100 + Math.floor(Math.random() * 900));
const AI_SEATS = Math.max(3, Number(process.env.QA_AI_SEATS || 3));
const START_AT = Date.now();

function wall(ms = Date.now()) {
  return new Date(ms).toISOString().slice(11, 23);
}
function elapsed(ms = Date.now()) {
  return ((ms - START_AT) / 1000).toFixed(2).padStart(7);
}
function log(tag, ...args) {
  console.log(`[${elapsed()}s][${tag}]`, ...args);
}

let buildId = "prod-smoke";
try {
  const r = await fetch(URL + "/version.json", { signal: AbortSignal.timeout(5000) });
  if (r.ok) {
    const j = await r.json();
    if (j && typeof j.buildId === "string" && j.buildId) buildId = j.buildId;
  }
} catch {
  /* 版本文件不可用时沿用 prod-smoke；服务端未配置校验也能连 */
}
log("init", `target=${URL} room=${ROOM_ID} name=${NAME} aiSeats=${AI_SEATS} buildId=${buildId} duration=${DURATION_MS / 1000}s`);

// ---------------------------------------------------------------------------
// 状态
// ---------------------------------------------------------------------------
let game = null;
let me = null;
let adminGame = null;
let firstUpdateAt = null;
let lastUpdateAt = null;

let startRequested = false;
let startAttempts = 0;
let startLastSentAt = 0;

const submittedRounds = new Set();
const readyEmitted = new Set();
const roundState = new Map(); // phaseKey -> { phaseStart, submitAt, submitted }
const prevReady = new Map();
const readyRecords = new Map(); // `${phaseKey}:${aiId}` -> record
const phaseLog = [];
const errors = [];
const playerNotifies = [];
const stallNotifies = [];
const pauseEvents = [];
const failureSnapshots = [];
const adminLogFindings = [];
const seenAdminLogs = new Set();
let lastFailureJson = "";
let pausedActive = false;

const txSeen = new Set();
const txLog = [];
let dmSentAt = null;
let dmTarget = null;
let dmReply = null;
let dmFallbackUsed = false;

let adminConnected = false;
let adminAuthed = false;
let spectateTimer = null;
let adminGameAt = null;
let auctionBidSeen = new Set();

let finished = false;

function phaseKey(g) {
  return `${g.phase}:${g.currentEra}:${g.globalRound}:${g.roundInEra}`;
}
function shortKey(g) {
  return `${g.phase}:E${g.currentEra}R${g.roundInEra}`;
}
function summarize(g) {
  if (!g) return "无状态";
  const ais = g.players.filter((p) => p.isAI);
  const aiReady = ais.filter((p) => p.ready).length;
  return [
    `${shortKey(g)}`,
    `玩家=${g.players.length}(AI ${ais.length})`,
    `AI ready ${aiReady}/${ais.length}`,
    `我ready=${g.players.find((p) => p.id === me?.id)?.ready ?? "?"}`,
    `结束=${g.investmentEndsAt ? new Date(g.investmentEndsAt).toISOString().slice(11, 19) : "-"}`,
  ].join(" ");
}

// ---------------------------------------------------------------------------
// 客户端
// ---------------------------------------------------------------------------
const player = io(URL, {
  transports: ["websocket"],
  path: "/socket.io/",
  timeout: 20000,
  reconnection: false,
  auth: { clientBuildId: buildId },
});

const admin = io(URL, {
  transports: ["websocket"],
  path: "/socket.io/",
  timeout: 20000,
  reconnection: false,
  auth: { clientBuildId: buildId },
});

// ---------------------------------------------------------------------------
// 玩家事件
// ---------------------------------------------------------------------------
player.on("connect", () => {
  log("player", `已连接 socket=${player.id}，加入房间 ${ROOM_ID}`);
  player.emit("joinGame", { roomId: ROOM_ID, name: NAME });
});
player.on("connect_error", (e) => {
  errors.push({ at: Date.now(), source: "player.connect_error", message: e?.message ?? String(e) });
  log("player", "connect_error:", e?.message);
});
player.on("disconnect", (reason) => log("player", "disconnect:", reason));
player.on("error", (msg) => {
  errors.push({ at: Date.now(), source: "player.error", message: String(msg) });
  log("player", "server error:", String(msg));
});
player.on("playerJoined", () => log("player", "playerJoined"));
player.on("deviceClaimPending", () => log("player", "deviceClaimPending"));

player.on("playerNotify", (p) => {
  const entry = { at: Date.now(), type: p?.type, message: p?.message };
  playerNotifies.push(entry);
  if (p?.type === "ai_stalled") {
    stallNotifies.push(entry);
    log("❌BANNER", `收到 AI 超时/暂停横幅: ${p?.message}`);
  } else if (p?.type === "chat") {
    // 私信回复也会走 chat 通知；投资阶段的群聊噪音只记条数
    if (dmSentAt && typeof p?.message === "string" && p.message.startsWith(`${dmTarget?.name}：`)) {
      log("dm", `玩家 socket 收到私信回复通知: ${String(p.message).slice(0, 100)}`);
    }
  } else if (p?.type === "safety") {
    log("notify", `安全提示: ${p?.message}`);
  }
});

player.on("gameUpdate", (g) => {
  const now = Date.now();
  lastUpdateAt = now;
  if (firstUpdateAt == null) firstUpdateAt = now;

  const prevKey = game ? phaseKey(game) : null;
  game = g;
  me = g.players.find((p) => p.id === me?.id) || g.players.find((p) => p.name === NAME) || me;

  const key = phaseKey(g);
  if (key !== prevKey) {
    const entry = {
      at: now,
      key,
      short: shortKey(g),
      players: g.players.map((p) => `${p.name}${p.isAI ? "(AI)" : ""}`),
    };
    phaseLog.push(entry);
    roundState.set(key, { phaseStart: now, submitAt: null, submitted: false });
    log("阶段", `${shortKey(g)} -> ${g.phase}`, `玩家: ${entry.players.join(", ")}`);
    onPhaseEntered(g, key, now);
  }

  // 准备状态跃迁（记录 AI ready 时长）
  for (const p of g.players) {
    const was = prevReady.get(p.id);
    const isReady = p.ready === true;
    if (was === false && isReady && p.isAI) onAiReady(g, p, key, now);
    prevReady.set(p.id, isReady);
  }

  // 交易 / 私信
  for (const tx of g.transactions ?? []) {
    if (txSeen.has(tx.id)) continue;
    txSeen.add(tx.id);
    const rec = {
      at: now,
      serverTimestamp: tx.timestamp,
      id: tx.id,
      fromId: tx.fromId,
      fromName: tx.fromName,
      toId: tx.toId,
      toName: tx.toName,
      amount: tx.amount,
      note: String(tx.note ?? "").slice(0, 100),
      status: tx.status,
    };
    txLog.push(rec);
    if (tx.amount === 0) {
      log("私信", `${rec.fromName} -> ${rec.toName}: ${rec.note} [${rec.status}]`);
    } else {
      log("转账", `${rec.fromName} -> ${rec.toName}: ${rec.amount} [${rec.status}]`);
    }
    if (
      !dmReply &&
      dmSentAt &&
      dmTarget &&
      tx.fromId === dmTarget.id &&
      tx.toId === me?.id &&
      Number(tx.amount) === 0
    ) {
      dmReply = {
        at: now,
        latencyMs: now - dmSentAt,
        fromId: tx.fromId,
        fromName: tx.fromName,
        note: rec.note,
        txId: tx.id,
      };
      log("dm", `✅ AI 回复私信：${rec.fromName} 用了 ${(dmReply.latencyMs / 1000).toFixed(2)}s，内容="${rec.note}"`);
    }
  }

  maybeStart(g);
  maybeRespondReady(g, key);
  maybeSubmitInvestment(g, key);
  maybeSendDm(g);
});

// ---------------------------------------------------------------------------
// 玩家动作
// ---------------------------------------------------------------------------
function maybeStart(g) {
  if (g.phase !== "ROOM_WAITING" || !me || startRequested) return;
  const owner = g.players.find((p) => p.id === g.roomOwnerId);
  if (!owner || owner.id !== me.id) return;
  startRequested = true;
  startAttempts += 1;
  log("start", `房主设置 AI 座位=${AI_SEATS}（normal）`);
  player.emit("playerUpdateRoom", { aiSeats: AI_SEATS, aiDifficulty: "normal" });
  setTimeout(() => {
    if (!startRequested || game?.phase !== "ROOM_WAITING") return;
    startLastSentAt = Date.now();
    log("start", "发送 playerStartGame");
    player.emit("playerStartGame");
  }, 1200);
}

function onPhaseEntered(g, key, now) {
  if (g.phase === "ERA_INTRO" || g.phase === "SETTLEMENT") {
    if (readyEmitted.has(key)) return;
    readyEmitted.add(key);
    setTimeout(() => {
      if (!game || phaseKey(game) !== key) return;
      log("ready", `真人点击准备好了（${shortKey(game)}）`);
      player.emit("playerReady");
    }, 450);
  }
  if (g.phase === "AUCTION") {
    log("auction", `拍卖开始 focus=${g.auctionFocusCardId ?? "-"} 当前卡数=${g.auctionCards?.length ?? "?"}`);
  }
  if (g.phase === "INVESTMENT") {
    const aiCount = g.players.filter((p) => p.isAI).length;
    log("invest", `投资阶段开始，AI=${aiCount}，投资截止=${g.investmentEndsAt ? wall(g.investmentEndsAt) : "-"}`);
  }
}

function maybeRespondReady(g, key) {
  // 时代介绍/结算阶段之外不能 ready；投资阶段的 ready 由提交投资触发
  if (g.phase !== "ERA_INTRO" && g.phase !== "SETTLEMENT") return;
  if (!me || me.ready) return;
  if (readyEmitted.has(key)) return;
  // 正常情况下 onPhaseEntered 已安排；这里兜底（例如错过阶段切换）
  readyEmitted.add(key);
  setTimeout(() => {
    if (!game || phaseKey(game) !== key) return;
    log("ready", `真人点击准备好了（兜底，${shortKey(game)}）`);
    player.emit("playerReady");
  }, 450);
}

function maybeSubmitInvestment(g, key) {
  if (g.phase !== "INVESTMENT" || !me) return;
  const rs = roundState.get(key);
  if (!rs || rs.submitted || submittedRounds.has(key)) return;
  submittedRounds.add(key);
  rs.submitted = true;

  const projects = g.activeProjects ?? [];
  const short = projects.find((p) => p.type === "short" && Number(p.maxEnergy ?? 1) > 0);
  const myEnergy = Number(me.energy ?? 0);
  const investment = {};
  if (short && myEnergy > 0) {
    const cap = Math.max(1, Number(short.maxEnergy ?? myEnergy));
    investment[short.id] = Math.min(myEnergy, cap);
  }
  setTimeout(() => {
    if (!game || phaseKey(game) !== key) {
      log("invest", `跳过提交：阶段已变化（${shortKey(game ?? {})}）`);
      return;
    }
    const liveMe = game.players.find((p) => p.id === me?.id);
    const rsLive = roundState.get(key);
    if (!liveMe || !rsLive || rsLive.submitAt) return;
    rsLive.submitAt = Date.now();
    log(
      "invest",
      `真人在阶段开始 ${((rsLive.submitAt - rsLive.phaseStart) / 1000).toFixed(2)}s 后提交投资`,
      JSON.stringify(investment),
      `精力=${liveMe.energy}`
    );
    // 提交瞬间已经 ready 的 AI：记为 0 秒（AI 先于真人完成）
    for (const p of game.players) {
      if (!p.isAI || !p.ready) continue;
      const recKey = `${key}:${p.id}`;
      const existing = readyRecords.get(recKey);
      if (existing) {
        if (existing.submitAt == null) {
          existing.submitAt = rsLive.submitAt;
          existing.fromSubmitMs = 0;
          existing.alreadyReadyAtSubmit = true;
        }
        continue;
      }
      readyRecords.set(recKey, {
        phaseKey: key,
        short: shortKey(game),
        aiId: p.id,
        aiName: p.name,
        readyAt: rsLive.submitAt,
        submitAt: rsLive.submitAt,
        fromSubmitMs: 0,
        fromPhaseStartMs: rsLive.submitAt - rsLive.phaseStart,
        alreadyReadyAtSubmit: true,
      });
      log("ai-ready", `${p.name}: 真人提交时已 ready（阶段开始后 ${((rsLive.submitAt - rsLive.phaseStart) / 1000).toFixed(2)}s）`);
    }
    player.emit("submitInvestment", { investment });
  }, 500);
}

function maybeSendDm(g) {
  if (dmSentAt || !me) return;
  // 拍卖阶段持续时间足够长，AI 回复不会因为阶段切换被丢弃
  if (g.phase === "AUCTION") {
    sendDm(g, "auction");
    return;
  }
  // 兜底：运行到 60% 仍未到拍卖，则在投资阶段发送（会与 AI 决策并发，结果单独标注）
  if (Date.now() - START_AT > DURATION_MS * 0.6 && g.phase === "INVESTMENT") {
    dmFallbackUsed = true;
    sendDm(g, "investment-fallback");
  }
}

function sendDm(g, where) {
  const ai = g.players.find((p) => p.isAI && p.connected !== false);
  if (!ai) return;
  dmSentAt = Date.now();
  dmTarget = { id: ai.id, name: ai.name };
  log(
    "dm",
    `向在线 AI「${ai.name}」发送 0 元私信（阶段=${g.phase}, 来源=${where}）`
  );
  player.emit("createTransaction", {
    toId: ai.id,
    amount: 0,
    note: "你好，我是来验证线上环境的真人玩家，收到请简短回复一句。",
    clientTempId: "qa-dm-" + Date.now(),
  });
}

function onAiReady(g, p, key, now) {
  if (g.phase !== "INVESTMENT") return;
  const recKey = `${key}:${p.id}`;
  if (readyRecords.has(recKey)) return;
  const rs = roundState.get(key);
  const submitAt = rs?.submitAt ?? null;
  const rec = {
    phaseKey: key,
    short: shortKey(g),
    aiId: p.id,
    aiName: p.name,
    readyAt: now,
    submitAt,
    fromSubmitMs: submitAt ? now - submitAt : null,
    fromPhaseStartMs: rs?.phaseStart ? now - rs.phaseStart : null,
    alreadyReadyAtSubmit: false,
  };
  readyRecords.set(recKey, rec);
  if (submitAt) {
    const slow = rec.fromSubmitMs > 15000 ? " ⚠️>15s" : "";
    log(
      "ai-ready",
      `${p.name}: 真人提交后 ${(rec.fromSubmitMs / 1000).toFixed(2)}s ready` +
        `（阶段开始后 ${((rec.fromPhaseStartMs ?? 0) / 1000).toFixed(2)}s）${slow}`
    );
  } else {
    log("ai-ready", `${p.name}: 在真人提交前 ready（阶段开始后 ${((rec.fromPhaseStartMs ?? 0) / 1000).toFixed(2)}s）`);
  }
}

// ---------------------------------------------------------------------------
// 管理员事件
// ---------------------------------------------------------------------------
admin.on("connect", () => {
  adminConnected = true;
  log("admin", "已连接，发送 adminAuthenticate");
  if (ADMIN_TOKEN) admin.emit("adminAuthenticate", { token: ADMIN_TOKEN });
  else log("admin", "未提供 ADMIN_TOKEN，跳过管理员验证");
});
admin.on("connect_error", (e) => {
  errors.push({ at: Date.now(), source: "admin.connect_error", message: e?.message ?? String(e) });
  log("admin", "connect_error:", e?.message);
});
admin.on("disconnect", (reason) => log("admin", "disconnect:", reason));
admin.on("adminAuthOk", () => {
  adminAuthed = true;
  log("admin", "✅ 管理员登录成功，准备 spectate");
  startSpectateRetry();
});
admin.on("adminAuthFailed", (p) => {
  errors.push({ at: Date.now(), source: "admin.adminAuthFailed", message: p?.message ?? "" });
  log("admin", "❌ 管理员登录失败:", JSON.stringify(p));
});
admin.on("adminAiPreflight", (p) => log("admin", "AI 预检:", JSON.stringify(p)));
admin.on("error", (msg) => {
  const m = String(msg);
  if (!adminGameAt) {
    if (!/房间不存在/.test(m)) log("admin", "error:", m);
  } else {
    log("admin", "error:", m);
  }
  if (!adminGameAt) return;
});
admin.on("gameUpdate", (g) => {
  adminGame = g;
  if (!adminGameAt) {
    adminGameAt = Date.now();
    log("admin", `✅ 已 spectate 房间，进入上帝视角（AI 数=${g.players.filter((p) => p.isAI).length}）`);
  }
  const now = Date.now();

  // 1) aiDeadlinePaused
  if (g.aiDeadlinePaused === true) {
    if (!pausedActive) {
      pausedActive = true;
      const ev = {
        at: now,
        phase: g.phase,
        era: g.currentEra,
        round: g.globalRound,
        failures: g.aiFailures ?? {},
        investmentTimerPausedAt: g.investmentTimerPausedAt ?? null,
      };
      pauseEvents.push(ev);
      log("❌PAUSE", `aiDeadlinePaused=true phase=${g.phase}`, JSON.stringify(Object.values(ev.failures).map((f) => `${f.name}: ${f.message}`)));
    }
  } else if (pausedActive) {
    pausedActive = false;
    log("pause", "aiDeadlinePaused 已恢复 false");
  }

  // 2) AI 故障
  const failures = g.aiFailures ?? {};
  const json = JSON.stringify(failures);
  if (json !== "{}" && json !== lastFailureJson) {
    lastFailureJson = json;
    const snapshot = {
      at: now,
      phase: g.phase,
      era: g.currentEra,
      round: g.globalRound,
      failures: Object.values(failures).map((f) => ({
        playerId: f.playerId,
        name: f.name,
        phase: f.phase,
        message: f.message,
        kind: f.kind,
      })),
    };
    failureSnapshots.push(snapshot);
    log(
      "❌AI-FAIL",
      `admin 看到 AI 故障 phase=${g.phase}:`,
      snapshot.failures.map((f) => `${f.name}=${f.message}`).join(" | ")
    );
  } else if (json === "{}") {
    lastFailureJson = "";
  }

  // 3) 服务端日志中的异常关键词
  for (const line of g.logs ?? []) {
    if (seenAdminLogs.has(line)) continue;
    seenAdminLogs.add(line);
    if (/模型失败|超时|暂停|AI 故障|\bAI\b.*失败|异常|报错|error/i.test(line)) {
      adminLogFindings.push({ at: now, line });
      log("admin-log", line);
    }
  }

  // 4) 拍卖出价（上帝视角）
  for (const bid of g.auctionBids ?? []) {
    if (auctionBidSeen.has(bid.id)) continue;
    auctionBidSeen.add(bid.id);
    log("auction-bid", `${bid.playerName ?? bid.playerId} 出价 ${bid.amount} on ${bid.cardId} [${bid.status}]`);
  }
});

function startSpectateRetry() {
  if (spectateTimer) return;
  const trySpectate = () => {
    if (!adminAuthed || adminGameAt) {
      if (adminGameAt) clearInterval(spectateTimer);
      return;
    }
    admin.emit("adminSpectate", { targetRoomId: ROOM_ID });
  };
  trySpectate();
  spectateTimer = setInterval(trySpectate, 1500);
}

// ---------------------------------------------------------------------------
// 周期状态 & 结束
// ---------------------------------------------------------------------------
const statusTimer = setInterval(() => {
  if (!game) {
    log("状态", "尚未收到 gameUpdate");
    return;
  }
  const pauses = game.aiDeadlinePaused === true ? "paused=true" : "";
  log("状态", summarize(game), pauses, adminGame ? `admin=${shortKey(adminGame)}` : "admin=未连上");
}, 15000);

function finalSummary() {
  if (finished) return;
  finished = true;
  clearInterval(statusTimer);
  if (spectateTimer) clearInterval(spectateTimer);

  const aiReadyAll = [...readyRecords.values()];
  const measured = aiReadyAll.filter((r) => r.fromSubmitMs != null);
  const slow = measured.filter((r) => r.fromSubmitMs > 15000);
  const maxLatency = measured.reduce((m, r) => Math.max(m, r.fromSubmitMs), 0);

  const finalPlayers = game?.players?.map((p) => ({
    name: p.name,
    isAI: !!p.isAI,
    model: p.aiModelLabel ?? null,
    ready: !!p.ready,
  }));

  const summary = {
    roomId: ROOM_ID,
    buildId,
    durationSec: Number(((Date.now() - START_AT) / 1000).toFixed(1)),
    finalPhase: game?.phase ?? null,
    finalEra: game?.currentEra ?? null,
    finalRound: game?.globalRound ?? null,
    phasesVisited: phaseLog.map((p) => p.short),
    phaseLog,
    players: finalPlayers,
    aiCountAtFirstUpdate: game ? game.players.filter((p) => p.isAI).length : null,
    aiReadyRecords: aiReadyAll,
    aiReadyMeasuredCount: measured.length,
    aiReadyMaxMs: maxLatency,
    aiReadySlowOver15s: slow,
    aiDeadlinePausedEvents: pauseEvents,
    aiFailureSnapshots: failureSnapshots,
    aiStallBannerCount: stallNotifies.length,
    aiStallBanners: stallNotifies,
    serverErrors: errors,
    serverAdminLogFindings: adminLogFindings,
    dm: {
      sentAt: dmSentAt ? new Date(dmSentAt).toISOString() : null,
      target: dmTarget,
      fallbackUsed: dmFallbackUsed,
      reply: dmReply,
      zeroAmountTransactions: txLog.filter((t) => t.amount === 0),
    },
    auctionBidsSeen: auctionBidSeen.size,
    adminSpectateOk: !!adminGameAt,
    txCount: txLog.length,
    lastUpdateAgeSec: lastUpdateAt ? Number(((Date.now() - lastUpdateAt) / 1000).toFixed(1)) : null,
  };

  log("结束", "================ 最终结果 ================");
  log("结束", `房间=${ROOM_ID} 最终阶段=${summary.finalPhase} E${summary.finalEra}R${summary.finalRound}`);
  log("结束", `阶段轨迹: ${summary.phasesVisited.join(" -> ")}`);
  log("结束", `AI ready 测量 ${summary.aiReadyMeasuredCount} 条，最大 ${(maxLatency / 1000).toFixed(2)}s，>15s ${slow.length} 条`);
  log("结束", `aiDeadlinePaused 事件 ${pauseEvents.length} 次；AI 故障快照 ${failureSnapshots.length} 次；AI 超时横幅 ${stallNotifies.length} 次`);
  log("结束", `管理员 spectate=${summary.adminSpectateOk ? "成功" : "失败"}`);
  if (dmTarget) {
    log(
      "结束",
      dmReply
        ? `私信：发给 ${dmTarget.name}，${(dmReply.latencyMs / 1000).toFixed(2)}s 后收到 0 元回复「${dmReply.note}」`
        : `私信：发给 ${dmTarget.name}，未在测试窗口内观察到 0 元回复`
    );
  } else {
    log("结束", "私信：未发送（未进入可发送阶段）");
  }
  if (errors.length) log("结束", `服务端/连接错误 ${errors.length} 条:`, JSON.stringify(errors.slice(0, 10)));
  console.log("[SUMMARY_JSON]" + JSON.stringify(summary));

  try {
    player.disconnect();
    admin.disconnect();
  } catch {
    /* ignore */
  }
  setTimeout(() => process.exit(0), 300);
}

// 硬截止
setTimeout(finalSummary, DURATION_MS);

// 连接层看门狗：如果 25 秒内没有 gameUpdate，也输出结论
setTimeout(() => {
  if (!game) {
    log("状态", "警告：25 秒内没有收到任何 gameUpdate");
  }
}, 25000);

process.on("uncaughtException", (e) => {
  log("fatal", "uncaughtException:", e?.stack ?? String(e));
  errors.push({ at: Date.now(), source: "uncaughtException", message: String(e?.message ?? e) });
  finalSummary();
});
process.on("unhandledRejection", (e) => {
  log("fatal", "unhandledRejection:", e?.stack ?? String(e));
});
