import { BACKEND_URL } from "../socket";
import type { AwardedPlayerTag, EquippedTagView } from "../types";
import type { SessionReplayReport } from "../components/replay/replayTypes";

const PLAYER_AUTH_TOKEN_KEY = "gydd_player_auth_token";

export interface AccountMatchStats {
  totalGames: number;
  wins: number;
  topFinishes: number;
  bestWealth: number | null;
}

export interface PlayerAccount {
  id: string;
  username: string;
  nickname: string;
  createdAt: number;
  updatedAt: number;
  lastLoginAt: number;
  tagCounts?: Record<string, number>;
  tagLastEarnedAt?: Record<string, number>;
  equippedTagId?: string | null;
  equippedTag?: EquippedTagView | null;
  onlineDiscoverable?: boolean;
}

export interface PlayerHistorySessionItem {
  sessionId: string;
  roomId: string;
  communityName: string;
  communityWealth: number;
  playerCount: number;
  aiPlayerCount: number;
  humanPlayerCount: number;
  sessionStartedAt: number | null;
  completedAt: number;
  eraTheme: string | null;
  topPlayer: { name: string; wealth: number };
  myPlayerId?: string;
  myNameInGame: string;
  myWealth: number;
  myRank: number | null;
  myFatePersona: string;
  myGeneCode: string;
  myMatchTags?: AwardedPlayerTag[];
  hasSnapshot: boolean;
}

export function getPlayerAuthToken(): string | null {
  try {
    return localStorage.getItem(PLAYER_AUTH_TOKEN_KEY) || null;
  } catch {
    return null;
  }
}

export function savePlayerAuthToken(token: string): void {
  try {
    localStorage.setItem(PLAYER_AUTH_TOKEN_KEY, token);
  } catch {
    /* ignore */
  }
}

export function clearPlayerAuthToken(): void {
  try {
    localStorage.removeItem(PLAYER_AUTH_TOKEN_KEY);
  } catch {
    /* ignore */
  }
}

async function parseErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string };
    if (typeof body?.error === "string" && body.error.trim()) return body.error;
  } catch {
    /* ignore */
  }
  return fallback;
}

function authHeaders(extra?: Record<string, string>): HeadersInit {
  const token = getPlayerAuthToken();
  return {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(extra ?? {}),
  };
}

export async function registerPlayer(input: {
  username: string;
  password: string;
  nickname: string;
}): Promise<{ account: PlayerAccount; token: string }> {
  const res = await fetch(`${BACKEND_URL}/api/player/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, "注册失败，请重试"));
  const data = (await res.json()) as { account: PlayerAccount; token: string };
  savePlayerAuthToken(data.token);
  return data;
}

export async function loginPlayer(input: {
  username: string;
  password: string;
}): Promise<{ account: PlayerAccount; token: string }> {
  const res = await fetch(`${BACKEND_URL}/api/player/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, "登录失败，请检查用户名和密码"));
  const data = (await res.json()) as { account: PlayerAccount; token: string };
  savePlayerAuthToken(data.token);
  return data;
}

export async function fetchCurrentPlayerProfile(): Promise<{
  account: PlayerAccount;
  stats: AccountMatchStats;
} | null> {
  const token = getPlayerAuthToken();
  if (!token) return null;
  const res = await fetch(`${BACKEND_URL}/api/player/me`, {
    headers: authHeaders(),
  });
  if (res.status === 401) {
    clearPlayerAuthToken();
    return null;
  }
  if (!res.ok) throw new Error(await parseErrorMessage(res, "读取账号状态失败"));
  const data = (await res.json()) as { account: PlayerAccount; stats?: AccountMatchStats };
  return {
    account: data.account,
    stats: data.stats ?? { totalGames: 0, wins: 0, topFinishes: 0, bestWealth: null },
  };
}

export async function fetchCurrentPlayer(): Promise<PlayerAccount | null> {
  const profile = await fetchCurrentPlayerProfile();
  return profile?.account ?? null;
}

export async function setEquippedTag(tagId: string | null): Promise<PlayerAccount> {
  const res = await fetch(`${BACKEND_URL}/api/player/equipped-tag`, {
    method: "PATCH",
    headers: authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ tagId }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, "切换佩戴招牌失败"));
  const data = (await res.json()) as { account: PlayerAccount };
  return data.account;
}

export async function setOnlineDiscoverable(onlineDiscoverable: boolean): Promise<PlayerAccount> {
  const res = await fetch(`${BACKEND_URL}/api/player/privacy`, {
    method: "PATCH",
    headers: authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ onlineDiscoverable }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, "更新在线可见设置失败"));
  const data = (await res.json()) as { account: PlayerAccount };
  return data.account;
}

export async function fetchTagImageVersions(): Promise<Record<string, number>> {
  const res = await fetch(`${BACKEND_URL}/api/tag-images`);
  if (!res.ok) return {};
  const data = (await res.json()) as { versions?: Record<string, number> };
  return data.versions ?? {};
}

export async function updatePlayerNickname(nickname: string): Promise<PlayerAccount> {
  const res = await fetch(`${BACKEND_URL}/api/player/profile`, {
    method: "PATCH",
    headers: authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify({ nickname }),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, "修改默认昵称失败"));
  const data = (await res.json()) as { account: PlayerAccount };
  return data.account;
}

export async function changePlayerPassword(input: {
  currentPassword: string;
  newPassword: string;
}): Promise<PlayerAccount> {
  const res = await fetch(`${BACKEND_URL}/api/player/change-password`, {
    method: "POST",
    headers: authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(input),
  });
  if (!res.ok) throw new Error(await parseErrorMessage(res, "修改密码失败"));
  const data = (await res.json()) as { account: PlayerAccount; token: string };
  if (data.token) savePlayerAuthToken(data.token);
  return data.account;
}

export async function fetchMySessions(): Promise<PlayerHistorySessionItem[]> {
  const res = await fetch(`${BACKEND_URL}/api/player/sessions`, {
    headers: authHeaders(),
  });
  if (res.status === 401) {
    clearPlayerAuthToken();
    throw new Error("登录状态已失效，请重新登录");
  }
  if (!res.ok) throw new Error(await parseErrorMessage(res, "获取历史场次失败"));
  const data = (await res.json()) as { items: PlayerHistorySessionItem[] };
  return data.items ?? [];
}

export async function fetchMySessionReplay(sessionId: string): Promise<{
  replay: SessionReplayReport;
  myPlayerId: string | null;
  myNameInGame: string;
}> {
  const res = await fetch(
    `${BACKEND_URL}/api/player/sessions/${encodeURIComponent(sessionId)}/replay`,
    { headers: authHeaders() }
  );
  if (!res.ok) throw new Error(await parseErrorMessage(res, "加载对局复盘失败"));
  return (await res.json()) as {
    replay: SessionReplayReport;
    myPlayerId: string | null;
    myNameInGame: string;
  };
}
