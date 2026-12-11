import { createRequire } from "node:module";

const require = createRequire("d:/workspace/光阴对赌新新新/frontend/package.json");
const { io } = require("socket.io-client");

const URL = process.env.SMOKE_URL || "http://127.0.0.1:4100";
const ROOM = "SMK" + Math.floor(Math.random() * 900 + 100);
const results = [];
const ok = (name, pass, extra = "") => {
  results.push({ name, pass, extra });
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${extra ? "  " + extra : ""}`);
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function connect(name) {
  const socket = io(URL, { transports: ["websocket"], forceNew: true });
  socket.__name = name;
  socket.__game = null;
  socket.on("gameUpdate", (game) => {
    socket.__game = game;
  });
  socket.on("error", (msg) => console.log(`[${name}] error: ${msg}`));
  socket.on("playerNotify", (p) => console.log(`[${name}] notify:`, p?.message ?? p));
  socket.on("playerKicked", (p) => {
    socket.__kicked = p?.message ?? "kicked";
  });
  socket.on("guideJoined", (p) => {
    socket.__guideJoined = p;
  });
  return new Promise((resolve) => socket.on("connect", () => resolve(socket)));
}

const emitAck = (socket, event, payload) =>
  new Promise((resolve) => socket.emit(event, payload, (res) => resolve(res)));

const sockets = [];
try {
  const names = ["甲", "乙", "丙", "丁"];
  for (const n of names) {
    const s = await connect(n);
    s.emit("joinGame", { roomId: ROOM, name: n });
    sockets.push(s);
    await wait(500);
  }
  await wait(400);
  const [a, b, c, d] = sockets;
  ok("4 名真人进房", a.__game?.players?.length === 4, `players=${a.__game?.players?.length}`);

  // 甲坐讲解席
  const seat = await emitAck(a, "takeGuideSeat", { roomId: ROOM, name: "甲" });
  await wait(500);
  ok("坐讲解席成功", seat?.ok === true, JSON.stringify(seat));
  ok("讲解员收到讲解视角", a.__game?.isGuideView === true && Boolean(a.__game?.guideId));
  ok("讲解席不在玩家列表里", a.__game?.players?.every((p) => p.name !== "甲"), `players=${a.__game?.players?.map((p) => p.name).join(",")}`);
  ok("其他玩家看到讲解员", b.__game?.guide?.name === "甲", JSON.stringify(b.__game?.guide));

  // 第二个人坐讲解席应被拒绝
  const seat2 = await emitAck(b, "takeGuideSeat", { roomId: ROOM, name: "乙" });
  ok("一局只能一个讲解员", seat2?.ok === false, seat2?.error ?? "");

  // 讲解员改掉线策略
  a.emit("playerUpdateRoom", { dropoutPolicy: "host" });
  await wait(300);
  ok("讲解员可改掉线策略", b.__game?.dropoutPolicy === "host", String(b.__game?.dropoutPolicy));

  // 讲解员踢人
  const targetId = b.__game?.players?.find((p) => p.name === "丁")?.id;
  const kick = await emitAck(a, "playerKickPlayer", { targetPlayerId: targetId });
  await wait(600);
  ok("讲解员可踢人", kick?.ok === true && d.__kicked, `${kick?.error ?? ""} kicked=${d.__kicked ?? ""}`);
  ok("被踢的人收到移出提示", Boolean(d.__kicked));
  ok("房间只剩 2 名真人", c.__game?.players?.length === 2, `players=${c.__game?.players?.length}`);

  // 讲解员离开
  a.emit("leaveGuideSeat");
  await wait(400);
  ok("讲解员可以起身", b.__game?.guide == null);
} catch (err) {
  console.error("smoke failed:", err);
  results.push({ name: "exception", pass: false, extra: String(err) });
} finally {
  for (const s of sockets) s.close();
  const failed = results.filter((r) => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length === 0 ? 0 : 1);
}
