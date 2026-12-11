const SESSION_KEY = "gydd_game_session";

export type GameSession = {
  roomId: string;
  playerName: string;
  reconnectToken?: string;
  suspended?: boolean;
};

export function saveGameSession(roomId: string, playerName: string): void {
  const prev = loadGameSession();
  const next: GameSession = {
    roomId: roomId.trim(),
    playerName: playerName.trim(),
    suspended: false,
  };
  if (prev && prev.roomId === next.roomId && prev.playerName === next.playerName && prev.reconnectToken) {
    next.reconnectToken = prev.reconnectToken;
  }
  localStorage.setItem(SESSION_KEY, JSON.stringify(next));
}

export function saveReconnectToken(reconnectToken: string): void {
  const session = loadGameSession();
  if (!session) return;
  localStorage.setItem(SESSION_KEY, JSON.stringify({ ...session, reconnectToken, suspended: false }));
}

export function markGameSessionSuspended(suspended: boolean): void {
  const session = loadGameSession();
  if (!session) return;
  localStorage.setItem(SESSION_KEY, JSON.stringify({ ...session, suspended }));
}

export function clearGameSession(): void {
  localStorage.removeItem(SESSION_KEY);
}

export function loadGameSession(): GameSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as GameSession;
    if (typeof parsed.roomId === "string" && typeof parsed.playerName === "string") {
      const roomId = parsed.roomId.trim();
      const playerName = parsed.playerName.trim();
      const reconnectToken =
        typeof parsed.reconnectToken === "string" && parsed.reconnectToken ? parsed.reconnectToken : undefined;
      const suspended = parsed.suspended === true;
      if (roomId && playerName) return { roomId, playerName, reconnectToken, suspended };
    }
  } catch {
    /* ignore */
  }
  return null;
}

/** 讲解席凭证：刷新页面 / 断线后自动回到讲解席（D2） */
const GUIDE_SESSION_KEY = "gydd_guide_session";

export type GuideSession = {
  roomId: string;
  guideName: string;
  guideId?: string;
  reconnectToken?: string;
  suspended?: boolean;
};

export function saveGuideSession(input: GuideSession): void {
  const next: GuideSession = {
    roomId: input.roomId.trim(),
    guideName: input.guideName.trim(),
    guideId: input.guideId,
    reconnectToken: input.reconnectToken,
  };
  if (!next.roomId || !next.guideName) return;
  localStorage.setItem(GUIDE_SESSION_KEY, JSON.stringify(next));
}

export function loadGuideSession(): GuideSession | null {
  try {
    const raw = localStorage.getItem(GUIDE_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as GuideSession;
    if (typeof parsed.roomId === "string" && typeof parsed.guideName === "string") {
      return {
        roomId: parsed.roomId.trim(),
        guideName: parsed.guideName.trim(),
        guideId: typeof parsed.guideId === "string" ? parsed.guideId : undefined,
        reconnectToken:
          typeof parsed.reconnectToken === "string" && parsed.reconnectToken
            ? parsed.reconnectToken
            : undefined,
      };
    }
  } catch {
    /* ignore */
  }
  return null;
}

export function clearGuideSession(): void {
  localStorage.removeItem(GUIDE_SESSION_KEY);
}

/** 讲解员「回首页」但没真离席：自动重连时跳过，首页给「回到讲解席」入口 */
export function markGuideSessionSuspended(suspended: boolean): void {
  const session = loadGuideSession();
  if (!session) return;
  localStorage.setItem(GUIDE_SESSION_KEY, JSON.stringify({ ...session, suspended }));
}

export function isGuideSessionSuspended(): boolean {
  try {
    const raw = localStorage.getItem(GUIDE_SESSION_KEY);
    return raw ? (JSON.parse(raw) as { suspended?: boolean }).suspended === true : false;
  } catch {
    return false;
  }
}

/** 玩家主动「离开房间」后记下去向，首页据此显示「回到房间」 */
const RETURN_ROOM_KEY = "gydd_return_room";

export type ReturnRoom = { roomId: string; playerName: string };

export function saveReturnRoom(roomId: string, playerName: string): void {
  const r = roomId.trim();
  const n = playerName.trim();
  if (!r || !n) return;
  localStorage.setItem(RETURN_ROOM_KEY, JSON.stringify({ roomId: r, playerName: n }));
}

export function loadReturnRoom(): ReturnRoom | null {
  try {
    const raw = localStorage.getItem(RETURN_ROOM_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as ReturnRoom;
    if (typeof p.roomId === "string" && typeof p.playerName === "string" && p.roomId && p.playerName) {
      return { roomId: p.roomId, playerName: p.playerName };
    }
  } catch {
    /* ignore */
  }
  return null;
}

export function clearReturnRoom(): void {
  localStorage.removeItem(RETURN_ROOM_KEY);
}
