/// <reference types="vite/client" />
import io from "socket.io-client";
import { APP_BUILD_ID } from "./appBuildId";

/** 开发与生产均走当前站点同源，由 Vite / Nginx 反代到 Node */
export const BACKEND_URL = "";

/**
 * 匿名访客号：浏览器本地随机生成，只用于后台统计「多少个不同的人来过/打过」。
 * 不含任何个人信息；管理端页面不上报，避免把管理员算成访客。
 */
function getVisitorId(): string | undefined {
  try {
    const host = window.location.hostname;
    const path = window.location.pathname;
    if (host.startsWith("admin.") || /admin/i.test(path)) return undefined;
    const KEY = "gy_visitor_id";
    let id = window.localStorage.getItem(KEY);
    if (!id || !/^[A-Za-z0-9_-]{12,64}$/.test(id)) {
      id =
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `v${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
      window.localStorage.setItem(KEY, id);
    }
    return id;
  } catch {
    return undefined;
  }
}

const VISITOR_ID = getVisitorId();

export const socket = io(BACKEND_URL, {
  transports: ["websocket", "polling"],
  autoConnect: true,
  path: "/socket.io/",
  auth: {
    clientBuildId: APP_BUILD_ID,
    visitorId: VISITOR_ID,
  },
});

socket.on("connect", () => {
  socket.auth = { clientBuildId: APP_BUILD_ID, visitorId: VISITOR_ID };
  console.log("Socket connected:", socket.id);
});

socket.on("disconnect", () => {
  console.log("Socket disconnected");
});
