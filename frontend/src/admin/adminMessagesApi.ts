import { adminApiUrl, adminAuthHeaders } from "./adminFetch";
import type {
  OfficialMessageActionType,
  OfficialMessageKind,
  OfficialMessageLevel,
  OfficialMessageScope,
} from "../api/officialMessages";

export type OfficialMessageEffectiveStatus = "active" | "expired" | "revoked";

export interface AdminOfficialMessageItem {
  id: string;
  scope: OfficialMessageScope;
  level: OfficialMessageLevel;
  kind: OfficialMessageKind;
  title: string;
  content: string;
  targetRoomId?: string;
  targetPlayerId?: string;
  targetPlayerName?: string;
  targetAccountId?: string;
  targetAccountLabel?: string;
  popupInLobby: boolean;
  bannerPinned: boolean;
  allowReactions: boolean;
  actionType: OfficialMessageActionType;
  sourceFeedbackId?: string;
  createdAt: number;
  updatedAt: number;
  expiresAt: number | null;
  revokedAt: number | null;
  effectiveStatus: OfficialMessageEffectiveStatus;
  stats: {
    readCount: number;
    ackCount: number;
    likeCount: number;
    dislikeCount: number;
  };
}

export interface AdminOfficialMessagesResponse {
  items: AdminOfficialMessageItem[];
  total: number;
  hasMore: boolean;
  counts: {
    all: number;
    active: number;
    expired: number;
    revoked: number;
  };
}

export interface CreateOfficialMessagePayload {
  scope: OfficialMessageScope;
  level: OfficialMessageLevel;
  kind?: OfficialMessageKind;
  title: string;
  content: string;
  targetRoomId?: string;
  targetPlayerId?: string;
  targetAccountId?: string;
  popupInLobby?: boolean;
  bannerPinned?: boolean;
  allowReactions?: boolean;
  actionType?: OfficialMessageActionType;
  expiresAt?: number | null;
  ttlMinutes?: number;
}

export interface UpdateOfficialMessagePayload {
  title?: string;
  content?: string;
  level?: OfficialMessageLevel;
  kind?: OfficialMessageKind;
  popupInLobby?: boolean;
  bannerPinned?: boolean;
  allowReactions?: boolean;
  actionType?: OfficialMessageActionType;
  expiresAt?: number | null;
  ttlMinutes?: number;
  restore?: boolean;
}

async function parseError(res: Response, fallback: string): Promise<Error> {
  const body = await res.json().catch(() => ({}));
  return new Error((body as { error?: string }).error || fallback);
}

export async function fetchAdminOfficialMessages(params?: {
  scope?: string;
  status?: string;
  roomId?: string;
  q?: string;
  offset?: number;
  limit?: number;
}): Promise<AdminOfficialMessagesResponse> {
  const sp = new URLSearchParams();
  if (params?.scope && params.scope !== "all") sp.set("scope", params.scope);
  if (params?.status && params.status !== "all") sp.set("status", params.status);
  if (params?.roomId) sp.set("roomId", params.roomId);
  if (params?.q) sp.set("q", params.q);
  if (params?.offset != null) sp.set("offset", String(params.offset));
  if (params?.limit != null) sp.set("limit", String(params.limit));
  const qs = sp.toString();
  const res = await fetch(
    adminApiUrl(`/api/admin/official-messages${qs ? `?${qs}` : ""}`),
    { headers: adminAuthHeaders() }
  );
  if (!res.ok) throw await parseError(res, "获取官方消息列表失败");
  return (await res.json()) as AdminOfficialMessagesResponse;
}

export async function createAdminOfficialMessage(
  payload: CreateOfficialMessagePayload
): Promise<AdminOfficialMessageItem> {
  const res = await fetch(adminApiUrl("/api/admin/official-messages"), {
    method: "POST",
    headers: adminAuthHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw await parseError(res, "发布消息失败");
  const data = (await res.json()) as { item: AdminOfficialMessageItem };
  return data.item;
}

export async function updateAdminOfficialMessage(
  id: string,
  payload: UpdateOfficialMessagePayload
): Promise<AdminOfficialMessageItem> {
  const res = await fetch(
    adminApiUrl(`/api/admin/official-messages/${encodeURIComponent(id)}`),
    {
      method: "PATCH",
      headers: adminAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok) throw await parseError(res, "更新消息失败");
  const data = (await res.json()) as { item: AdminOfficialMessageItem };
  return data.item;
}

export async function revokeAdminOfficialMessage(
  id: string
): Promise<AdminOfficialMessageItem> {
  const res = await fetch(
    adminApiUrl(`/api/admin/official-messages/${encodeURIComponent(id)}/revoke`),
    {
      method: "POST",
      headers: adminAuthHeaders(),
    }
  );
  if (!res.ok) throw await parseError(res, "撤回消息失败");
  const data = (await res.json()) as { item: AdminOfficialMessageItem };
  return data.item;
}

export async function deleteAdminOfficialMessage(id: string): Promise<void> {
  const res = await fetch(
    adminApiUrl(`/api/admin/official-messages/${encodeURIComponent(id)}`),
    {
      method: "DELETE",
      headers: adminAuthHeaders(),
    }
  );
  if (!res.ok) throw await parseError(res, "删除消息失败");
}
