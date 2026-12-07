import { BACKEND_URL } from "../socket";
import { getPlayerAuthToken } from "./playerAuth";
import { loadGameSession } from "../gameSession";

export type OfficialMessageScope = "global" | "room" | "account";
export type OfficialMessageLevel = "normal" | "urgent";
export type OfficialMessageKind =
  | "announcement"
  | "maintenance"
  | "room_notice"
  | "direct"
  | "feedback_reply";
export type OfficialMessageReaction = "ack" | "like" | "dislike";
export type OfficialMessageActionType =
  | "none"
  | "open_feedback"
  | "go_play"
  | "open_exhibition";

export interface PlayerOfficialMessage {
  id: string;
  scope: OfficialMessageScope;
  level: OfficialMessageLevel;
  kind: OfficialMessageKind;
  title: string;
  content: string;
  targetRoomId?: string;
  targetPlayerId?: string;
  popupInLobby: boolean;
  bannerPinned: boolean;
  allowReactions: boolean;
  actionType: OfficialMessageActionType;
  createdAt: number;
  updatedAt: number;
  expiresAt: number | null;
  isExpired: boolean;
  isRead: boolean;
  myReactions: OfficialMessageReaction[];
}

const VISITOR_ID_KEY = "gy_visitor_id";
const SEEN_POPUPS_KEY = "gydd_seen_official_popups_v1";

export function getOfficialVisitorId(): string {
  try {
    let id = window.localStorage.getItem(VISITOR_ID_KEY);
    if (id && /^[A-Za-z0-9_-]{12,64}$/.test(id)) return id;
    id =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `v${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
    window.localStorage.setItem(VISITOR_ID_KEY, id);
    return id;
  } catch {
    return "";
  }
}

function readSeenPopupIds(): string[] {
  try {
    const raw = window.localStorage.getItem(SEEN_POPUPS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === "string" && x.length > 0)
      : [];
  } catch {
    return [];
  }
}

export function hasSeenLobbyPopup(id: string): boolean {
  return readSeenPopupIds().includes(id);
}

export function markLobbyPopupSeen(id: string): void {
  if (!id) return;
  try {
    const list = readSeenPopupIds().filter((x) => x !== id);
    list.push(id);
    window.localStorage.setItem(SEEN_POPUPS_KEY, JSON.stringify(list.slice(-100)));
  } catch {
    /* ignore storage errors */
  }
}

function buildViewerHeaders(extra?: HeadersInit): HeadersInit {
  const headers: Record<string, string> = {};
  const token = getPlayerAuthToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const visitorId = getOfficialVisitorId();
  if (visitorId) headers["X-Visitor-Id"] = visitorId;
  const session = loadGameSession();
  if (session?.reconnectToken) {
    headers["X-Reconnect-Token"] = session.reconnectToken;
  }
  if (extra) {
    new Headers(extra).forEach((v, k) => {
      headers[k] = v;
    });
  }
  return headers;
}

export async function fetchOfficialMessages(
  roomId?: string,
  playerId?: string
): Promise<{ messages: PlayerOfficialMessage[]; serverNow: number }> {
  const params = new URLSearchParams();
  if (roomId) params.set("roomId", roomId);
  if (playerId) params.set("playerId", playerId);
  const qs = params.toString();
  const res = await fetch(
    `${BACKEND_URL}/api/official-messages${qs ? `?${qs}` : ""}`,
    {
      headers: buildViewerHeaders(),
      cache: "no-store",
    }
  );
  if (!res.ok) throw new Error("获取官方消息失败");
  const data = (await res.json()) as {
    messages?: PlayerOfficialMessage[];
    serverNow?: number;
  };
  return {
    messages: Array.isArray(data.messages) ? data.messages : [],
    serverNow: typeof data.serverNow === "number" ? data.serverNow : Date.now(),
  };
}

export async function markOfficialMessagesRead(
  ids: string[],
  roomId?: string,
  playerId?: string
): Promise<string[]> {
  if (ids.length === 0) return [];
  const res = await fetch(`${BACKEND_URL}/api/official-messages/read`, {
    method: "POST",
    headers: buildViewerHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({
      ids,
      ...(roomId ? { roomId } : {}),
      ...(playerId ? { playerId } : {}),
    }),
  });
  if (!res.ok) return [];
  const data = (await res.json()) as { markedIds?: string[] };
  return Array.isArray(data.markedIds) ? data.markedIds : [];
}

export async function toggleOfficialMessageReaction(
  id: string,
  reaction: OfficialMessageReaction,
  roomId?: string,
  playerId?: string
): Promise<PlayerOfficialMessage | null> {
  const res = await fetch(
    `${BACKEND_URL}/api/official-messages/${encodeURIComponent(id)}/react`,
    {
      method: "POST",
      headers: buildViewerHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        reaction,
        ...(roomId ? { roomId } : {}),
        ...(playerId ? { playerId } : {}),
      }),
    }
  );
  if (!res.ok) return null;
  const data = (await res.json()) as { item?: PlayerOfficialMessage };
  return data.item ?? null;
}
