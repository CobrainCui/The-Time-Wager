import { io } from "../frontend/node_modules/socket.io-client/build/esm/index.js";

const URL = "http://localhost:3001";
const roomId = "DS" + Math.random().toString(36).slice(2, 5).toUpperCase();
const name = "解散验证";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(...a);

const p1 = io(URL, { transports: ["websocket"], reconnection: false });
let token = "";
p1.on("connect", () => p1.emit("joinGame", { roomId, name }));
p1.on("playerJoined", (payload) => {
  token = payload?.reconnectToken ?? "";
  log("joined, token present:", Boolean(token));
});
p1.on("error", (e) => log("p1 error", e));

await sleep(1200);

const admin = io(URL, { transports: ["websocket"], reconnection: false });
let lastRoomList = null;
admin.on("adminRoomList", (list) => (lastRoomList = list));
admin.on("connect", () => admin.emit("adminAuthenticate", { token: "local-test-admin" }));
admin.on("adminAuthOk", () => {
  log("admin ok, dissolve", roomId);
  admin.emit("adminDissolveRoom", { roomId });
});
p1.on("roomDissolved", () => log("p1 got roomDissolved"));

await sleep(1200);

const p2 = io(URL, { transports: ["websocket"], reconnection: false });
let rejoinError = "";
let rejoinJoined = false;
p2.on("connect", () => p2.emit("joinGame", { roomId, name, reconnectToken: token }));
p2.on("error", (e) => (rejoinError = String(e)));
p2.on("playerJoined", () => (rejoinJoined = true));

await sleep(1200);
console.log("REJOIN_BLOCKED", !rejoinJoined && rejoinError.includes("解散"), JSON.stringify(rejoinError));

const p3 = io(URL, { transports: ["websocket"], reconnection: false });
let freshError = "";
let freshJoined = false;
p3.on("connect", () => p3.emit("joinGame", { roomId, name: "新玩家" }));
p3.on("error", (e) => (freshError = String(e)));
p3.on("playerJoined", () => (freshJoined = true));
await sleep(1200);
console.log("FRESH_JOIN_BLOCKED", !freshJoined && freshError.includes("解散"), JSON.stringify(freshError));

// 管理员房间列表不应出现该房
console.log(
  "ROOM_NOT_LISTED",
  Array.isArray(lastRoomList) && !lastRoomList.some((r) => r.roomId === roomId),
  JSON.stringify(lastRoomList?.map((r) => r.roomId))
);

p1.disconnect();
p2.disconnect();
p3.disconnect();
admin.disconnect();
process.exit(0);
