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

export interface FunnelCounts {
  visited: number;
  joined: number;
  started: number;
  completed: number;
}

export interface AdminUserStats {
  generatedAt: number;
  visitors: {
    trackingSince: number;
    liveNow: number;
    peakOnline: { count: number; at: number };
    totals: {
      visitors: number;
      guests: number;
      registered: number;
      returning: number;
      totalVisits: number;
      avgVisitsPerVisitor: number;
      gamesStartedSum: number;
      gamesCompletedSum: number;
    };
    funnel: {
      allTime: FunnelCounts;
      guests: FunnelCounts;
      registered: FunnelCounts;
      today: FunnelCounts;
      last7d: FunnelCounts;
    };
    trend: Array<FunnelCounts & { date: string; peakOnline: number }>;
  };
  accounts: {
    total: number;
    newToday: number;
    new7d: number;
    active7d: number;
    played: number;
    repeatPlayers: number;
    neverPlayed: number;
  };
  games: {
    totalCompleted: number;
    completedToday: number;
    completed7d: number;
    avgDurationMinutes: number;
    avgHumanPlayers: number;
    soloHumanGames: number;
    multiHumanGames: number;
  };
}

export async function fetchAdminUserStats(): Promise<AdminUserStats> {
  const res = await fetch(adminApiUrl("/api/admin/user-stats"), { headers: adminAuthHeaders() });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || "获取用户量数据失败");
  }
  return (await res.json()) as AdminUserStats;
}
