import { createRequire } from "node:module";
const require = createRequire("d:/workspace/光阴对赌新新新/frontend/package.json");
const { io } = require("socket.io-client");
const ROOM = "TUT002";
for (const n of ["甲", "乙", "丙"]) {
  const s = io("http://127.0.0.1:3001", { transports: ["websocket"], forceNew: true });
  s.on("connect", () => s.emit("joinGame", { roomId: ROOM, name: n }));
}
console.log("player bots up, room", ROOM);
setInterval(() => {}, 1000);
