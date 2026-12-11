import { io } from "../frontend/node_modules/socket.io-client/build/esm/index.js";

const URL = "http://localhost:3001";
const roomId = "QA" + Math.random().toString(36).slice(2, 6).toUpperCase();
const name = "兜底验证";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);

const sock = io(URL, { transports: ["websocket"], reconnection: false });
let game = null;
let me = null;
let startSent = false;
let readySent = false;
let submitted = false;
let finalized = false;

sock.on("connect", () => sock.emit("joinGame", { roomId, name }));
sock.on("gameUpdate", (g) => {
  game = g;
  me = g.players.find((p) => p.name === name) ?? me;
  if (g.phase === "ROOM_WAITING" && g.roomOwnerId === me?.id && !startSent) {
    startSent = true;
    setTimeout(() => sock.emit("playerStartGame"), 500);
  }
  if (g.phase === "ERA_INTRO" && !readySent) {
    readySent = true;
    setTimeout(() => sock.emit("playerReady"), 300);
  }
  if (g.phase === "INVESTMENT" && !submitted) {
    submitted = true;
    const p = g.activeProjects?.[0] ?? g.projects?.[0];
    setTimeout(() => sock.emit("submitInvestment", { investment: p ? { [p.id]: 5 } : {} }), 300);
  }
});

const check = async () => {
  const end = Date.now() + 90_000;
  let lastLogCount = 0;
  while (Date.now() < end) {
    if (!game || game.phase !== "INVESTMENT") {
      await sleep(300);
      continue;
    }
    const ais = game.players.filter((p) => p.isAI && p.connected);
    const ready = ais.filter((p) => p.ready).length;
    if (game.logs?.length > lastLogCount) {
      for (const line of game.logs.slice(lastLogCount)) log("log:", line);
      lastLogCount = game.logs.length;
    }
    if (ready === ais.length && ais.length > 0) {
      await sleep(3000);
      const paused = game.aiDeadlinePaused === true;
      const failures = Object.values(game.aiFailures ?? {});
      console.log("RESULT", JSON.stringify({
        aiCount: ais.length,
        aiReady: ready,
        phase: game.phase,
        paused,
        failures: failures.map((f) => f.message),
        ms: Date.now() - t0,
      }));
      finalized = true;
      return;
    }
    await sleep(500);
  }
  console.log("RESULT", JSON.stringify({
    aiCount: game?.players.filter((p) => p.isAI).length ?? 0,
    aiReady: game?.players.filter((p) => p.isAI && p.ready).length ?? 0,
    phase: game?.phase,
    paused: game?.aiDeadlinePaused === true,
    failures: Object.values(game?.aiFailures ?? {}).map((f) => f.message),
    timedOut: true,
  }));
  finalized = true;
};

await check();
sock.disconnect();
process.exit(0);
