import { adminApiUrl, adminAuthHeaders } from "./adminFetch";

export interface AdminPlayerAccountItem {
  id: string;
  username: string;
  nickname: string;
  createdAt: number;
  updatedAt: number;
  lastLoginAt: number;
  gamesPlayed: number;
}

export async function fetchAdminPlayerAccounts(q = ""): Promise<AdminPlayerAccountItem[]> {
  const qs = q.trim() ? `?q=${encodeURIComponent(q.trim())}` : "";
  const res = await fetch(adminApiUrl(`/api/admin/player-accounts${qs}`), {
    headers: adminAuthHeaders(),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || "获取玩家账号失败");
  }
  const data = (await res.json()) as { items: AdminPlayerAccountItem[] };
  return data.items ?? [];
}

export async function resetAdminPlayerPassword(
  accountId: string,
  newPassword: string
): Promise<void> {
  const res = await fetch(
    adminApiUrl(`/api/admin/player-accounts/${encodeURIComponent(accountId)}/reset-password`),
    {
      method: "POST",
      headers: adminAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ newPassword }),
    }
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || "重置密码失败");
  }
}
