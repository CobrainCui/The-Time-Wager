import { io } from "../frontend/node_modules/socket.io-client/build/esm/index.js";

const URL = "http://localhost:3001";
const roomId = "QA" + Math.random().toString(36).slice(2, 6).toUpperCase();
const name = "流程验证";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);

const player = io(URL, { transports: ["websocket"], reconnection: false });
const admin = io(URL, { transports: ["websocket"], reconnection: false });
let game = null;
let me = null;
let lastPhase = "";
let readySent = new Set();
let submitted = new Set();

admin.on("connect", () => admin.emit("adminAuthenticate", { token: "local-test-admin" }));
admin.on("adminAuthOk", () => {
  log("admin ok");
  admin.emit("adminSpectate", { targetRoomId: roomId });
});
admin.on("gameUpdate", (g) => {
  if (g.roomId === roomId) game = g;
});

player.on("connect", () => player.emit("joinGame", { roomId, name }));
player.on("playerJoined", () => log("playerJoined"));
player.on("gameUpdate", (g) => {
  game = g;
  me = g.players.find((p) => p.name === name) ?? me;
  const key = `${g.phase}:${g.currentEra}:${g.globalRound}`;
  if (key !== lastPhase) {
    lastPhase = key;
    log("phase", key, "players", g.players.map((p) => `${p.name}${p.isAI ? "(AI)" : ""}${p.ready ? "✓" : ""}`).join(","), "paused", g.aiDeadlinePaused === true);
  }
  if (g.phase === "ROOM_WAITING" && g.roomOwnerId === me?.id && !submitted.has("start")) {
    submitted.add("start");
    setTimeout(() => player.emit("playerStartGame"), 800);
  }
  if (g.phase === "INVESTMENT" && me && !me.ready && !submitted.has(key)) {
    submitted.add(key);
    const p = g.activeProjects?.[0] ?? g.projects?.[0];
    const energy = me.energy ?? 0;
    setTimeout(() => {
      log("submitInvestment", p?.id, Math.min(energy, 5));
      player.emit("submitInvestment", { investment: p ? { [p.id]: Math.min(energy, 5) } : {} });
    }, 600);
  }
});

await sleep(1000);
log("room", roomId);

// 1. intro 停留：等 15s 确认没有自动进入投资
const waitPhase = async (predicate, timeoutMs, label) => {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (game && predicate(game)) return true;
    await sleep(300);
  }
  log("TIMEOUT waiting", label, "phase", game?.phase);
  return false;
};

await waitPhase((g) => g.phase === "ERA_INTRO", 30_000, "ERA_INTRO");
log("era intro 停留 15 秒（不点继续）...");
await sleep(15_000);
log("15s 后 phase =", game?.phase, "autoHostNextActionAt =", game?.autoHostNextActionAt ?? null);
console.log("CHECK_NO_INTRO_AUTO_ADVANCE", game?.phase === "ERA_INTRO");

// 玩家手动点继续后才进入投资
log("playerReady (intro)");
player.emit("playerReady");
await waitPhase((g) => g.phase === "INVESTMENT", 20_000, "INVESTMENT after ready");
log("已进入投资阶段");

// 2. 全员锁定后 15 秒仍应停留在投资阶段
await waitPhase((g) => g.players.filter((p) => p.connected).every((p) => p.ready), 60_000, "all ready");
log("全员已锁定，等待 15 秒观察是否自动结算...");
await sleep(15_000);
log("15s 后 phase =", game?.phase, "paused =", game?.aiDeadlinePaused === true);
console.log("CHECK_NO_INVEST_AUTO_SETTLE", game?.phase === "INVESTMENT" && game?.aiDeadlinePaused !== true);

// 3. 管理员强制结算应可以推进（模拟主持人操作）
log("adminForceSettle");
admin.emit("adminForceSettle", { roomId });
const settled = await waitPhase((g) => g.phase === "SETTLEMENT", 20_000, "SETTLEMENT after admin force");
console.log("CHECK_ADMIN_FORCE_SETTLE", settled);

// 4. 结算页停留 15 秒仍不自动推进
if (settled) {
  log("结算页停留 15 秒（不点继续）...");
  await sleep(15_000);
  log("15s 后 phase =", game?.phase);
  console.log("CHECK_NO_SETTLEMENT_AUTO_ADVANCE", game?.phase === "SETTLEMENT");
  if (game?.phase === "SETTLEMENT") {
    log("playerReady (settlement)");
    player.emit("playerReady");
    await waitPhase((g) => g.phase === "ERA_INTRO", 20_000, "next ERA_INTRO");
    log("已进入下一轮", game?.phase, game?.globalRound);
  }
}

player.disconnect();
admin.disconnect();
process.exit(0);
