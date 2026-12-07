import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { socket } from "../socket";
import { getPlayerAuthToken } from "../api/playerAuth";
import {
  fetchOfficialMessages,
  hasSeenLobbyPopup,
  markLobbyPopupSeen,
  markOfficialMessagesRead,
  toggleOfficialMessageReaction,
  type OfficialMessageReaction,
  type PlayerOfficialMessage,
} from "../api/officialMessages";

interface UseOfficialMessagesOptions {
  inGame: boolean;
  roomId?: string;
  playerId?: string;
  authVersion: number;
}

export function useOfficialMessages({
  inGame,
  roomId,
  playerId,
  authVersion,
}: UseOfficialMessagesOptions) {
  const [messages, setMessages] = useState<PlayerOfficialMessage[]>([]);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [seenPopupsVersion, setSeenPopupsVersion] = useState(0);
  const [latestRoomNotice, setLatestRoomNotice] = useState<PlayerOfficialMessage | null>(null);

  const inGameRef = useRef(inGame);
  const roomIdRef = useRef(roomId);
  const playerIdRef = useRef(playerId);
  const knownIdsRef = useRef<Set<string>>(new Set());
  const initialSyncDoneRef = useRef(false);
  const roomNoticeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    inGameRef.current = inGame;
    roomIdRef.current = roomId;
    playerIdRef.current = playerId;
  }, [inGame, roomId, playerId]);

  const applySyncedMessages = useCallback((incoming: PlayerOfficialMessage[]) => {
    setMessages(incoming);
    setNowMs(Date.now());

    // 若在对局中新收到「房间普通喊话」，在右上角给一条温和的非阻塞提醒（紧急横幅本来就会在顶栏亮出）
    if (initialSyncDoneRef.current && inGameRef.current) {
      const freshRoomNormal = incoming.find(
        (m) =>
          m.scope === "room" &&
          !m.bannerPinned &&
          !m.isExpired &&
          !m.isRead &&
          !knownIdsRef.current.has(m.id)
      );
      if (freshRoomNormal) {
        setLatestRoomNotice(freshRoomNormal);
        if (roomNoticeTimerRef.current != null) {
          window.clearTimeout(roomNoticeTimerRef.current);
        }
        roomNoticeTimerRef.current = window.setTimeout(() => {
          setLatestRoomNotice(null);
          roomNoticeTimerRef.current = null;
        }, 9000);
      }
    }
    knownIdsRef.current = new Set(incoming.map((m) => m.id));
    initialSyncDoneRef.current = true;
  }, []);

  const refresh = useCallback(async () => {
    try {
      const res = await fetchOfficialMessages(roomIdRef.current, playerIdRef.current);
      applySyncedMessages(res.messages);
    } catch {
      /* ignore transient fetch failure */
    }
  }, [applySyncedMessages]);

  useEffect(() => {
    const onSync = (payload: { messages?: PlayerOfficialMessage[] }) => {
      if (Array.isArray(payload?.messages)) {
        applySyncedMessages(payload.messages);
      }
    };
    const onConnect = () => {
      socket.emit("requestOfficialMessages", {
        playerAuthToken: getPlayerAuthToken() ?? undefined,
      });
    };

    socket.on("officialMessagesSync", onSync);
    socket.on("connect", onConnect);

    if (socket.connected) {
      onConnect();
    } else {
      void refresh();
    }

    return () => {
      socket.off("officialMessagesSync", onSync);
      socket.off("connect", onConnect);
      if (roomNoticeTimerRef.current != null) {
        window.clearTimeout(roomNoticeTimerRef.current);
        roomNoticeTimerRef.current = null;
      }
    };
  }, [applySyncedMessages, refresh]);

  // 登录态或进出房间变化时立即同步个人/房间视角消息
  useEffect(() => {
    if (socket.connected) {
      socket.emit("requestOfficialMessages", {
        playerAuthToken: getPlayerAuthToken() ?? undefined,
      });
    } else {
      void refresh();
    }
  }, [authVersion, roomId, playerId, refresh]);

  // 本地 10 秒刷新一次当前时间，确保过期横幅到点自动消失
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 10_000);
    return () => window.clearInterval(timer);
  }, []);

  const computedMessages = useMemo(() => {
    return messages.filter((m) => {
      const expired = m.isExpired || (m.expiresAt != null && nowMs >= m.expiresAt);
      if (expired && (m.scope === "room" || (m.level === "urgent" && m.kind === "maintenance"))) {
        return false;
      }
      return true;
    }).map((m) => {
      const expired = m.isExpired || (m.expiresAt != null && nowMs >= m.expiresAt);
      return expired && !m.isExpired
        ? { ...m, isExpired: true, bannerPinned: false, popupInLobby: false }
        : m;
    });
  }, [messages, nowMs]);

  const unreadCount = useMemo(
    () => computedMessages.filter((m) => !m.isRead && !m.isExpired).length,
    [computedMessages]
  );

  const activeBanners = useMemo(
    () => computedMessages.filter((m) => m.bannerPinned && !m.isExpired),
    [computedMessages]
  );

  const pendingLobbyPopup = useMemo(() => {
    if (inGame) return null;
    void seenPopupsVersion;
    return (
      computedMessages.find(
        (m) => m.popupInLobby && !m.isExpired && !m.isRead && !hasSeenLobbyPopup(m.id)
      ) ?? null
    );
  }, [computedMessages, inGame, seenPopupsVersion]);

  const markRead = useCallback(async (ids: string[]) => {
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    setMessages((prev) =>
      prev.map((m) => (idSet.has(m.id) ? { ...m, isRead: true } : m))
    );
    await markOfficialMessagesRead(ids, roomIdRef.current, playerIdRef.current);
  }, []);

  const dismissLobbyPopup = useCallback(
    async (id: string) => {
      markLobbyPopupSeen(id);
      setSeenPopupsVersion((v) => v + 1);
      await markRead([id]);
    },
    [markRead]
  );

  const toggleReaction = useCallback(
    async (id: string, reaction: OfficialMessageReaction) => {
      // 乐观更新
      setMessages((prev) =>
        prev.map((m) => {
          if (m.id !== id) return m;
          const exists = m.myReactions.includes(reaction);
          let nextReactions: OfficialMessageReaction[];
          if (exists) {
            nextReactions = m.myReactions.filter((r) => r !== reaction);
          } else {
            // 赞与踩互斥
            const opposite =
              reaction === "like" ? "dislike" : reaction === "dislike" ? "like" : null;
            const base = opposite
              ? m.myReactions.filter((r) => r !== opposite)
              : m.myReactions;
            nextReactions = [...base, reaction];
          }
          return { ...m, isRead: true, myReactions: nextReactions };
        })
      );
      if (pendingLobbyPopup?.id === id) {
        markLobbyPopupSeen(id);
        setSeenPopupsVersion((v) => v + 1);
      }
      const updated = await toggleOfficialMessageReaction(
        id,
        reaction,
        roomIdRef.current,
        playerIdRef.current
      );
      if (updated) {
        setMessages((prev) => prev.map((m) => (m.id === id ? updated : m)));
      }
    },
    [pendingLobbyPopup?.id]
  );

  const dismissLatestRoomNotice = useCallback(() => {
    if (roomNoticeTimerRef.current != null) {
      window.clearTimeout(roomNoticeTimerRef.current);
      roomNoticeTimerRef.current = null;
    }
    setLatestRoomNotice(null);
  }, []);

  return {
    messages: computedMessages,
    unreadCount,
    activeBanners,
    pendingLobbyPopup,
    latestRoomNotice: inGame ? latestRoomNotice : null,
    markRead,
    dismissLobbyPopup,
    toggleReaction,
    dismissLatestRoomNotice,
    refresh,
  };
}
