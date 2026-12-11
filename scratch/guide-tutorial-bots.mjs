import { createRequire } from "node:module";
const require = createRequire("d:/workspace/光阴对赌新新新/frontend/package.json");
const { io } = require("socket.io-client");
const ROOM = "TUT001";
const URL = "http://127.0.0.1:3001";
for (const n of ["甲", "乙", "丙"]) {
  const s = io(URL, { transports: ["websocket"], forceNew: true });
  s.on("connect", () => s.emit("joinGame", { roomId: ROOM, name: n }));
}
const g = io(URL, { transports: ["websocket"], forceNew: true });
g.on("connect", () => {
  g.emit("takeGuideSeat", { roomId: ROOM, name: "讲师" }, (res) => {
    console.log("GUIDE", JSON.stringify(res));
    g.emit("guideStartTutorial");
  });
});
console.log("bots up, room", ROOM);
setInterval(() => {}, 1000);
