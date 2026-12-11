import { useCallback, useEffect, useRef, useState } from "react";
import { socket } from "./socket";
import { GameState } from "./types";
import GameRoom from "./GameRoom";
import { DeviceClaimWait } from "./views/DeviceClaimWait";
import { Lobby } from "./views/Lobby";
import { handleServerClientUpdateRequired } from "./bootstrapAppUpdate";
import {
  clearGameSession,
  clearGuideSession,
  clearReturnRoom,
  isGuideSessionSuspended,
  loadGameSession,
  loadGuideSession,
  markGameSessionSuspended,
  markGuideSessionSuspended,
  saveGameSession,
  saveGuideSession,
  saveReconnectToken,
  saveReturnRoom,
} from "./gameSession";
import GuideView from "./views/GuideView";
import {
  fetchCurrentPlayer,
  fetchTagImageVersions,
  getPlayerAuthToken,
} from "./api/playerAuth";
import { ConnectionGate } from "./components/ConnectionGate";
import { useSocketConnection } from "./hooks/useSocketConnection";
import { ConfirmDialog } from "./components/ConfirmDialog";
import {
  RoomInviteToast,
  type IncomingRoomInvite,
} from "./components/RoomInviteToast";
import { loadGuestOnlineVisible } from "./components/OnlinePlayersPanel";
import { isAiPlayer } from "./utils/isAiPlayer";
import { useOfficialMessages } from "./hooks/useOfficialMessages";
import {
  OfficialInboxModal,
  OfficialLobbyPopup,
  OfficialUrgentBanner,
} from "./components/OfficialMessagesLayer";
import { FeedbackWall } from "./components/feedback/FeedbackWall";
import type { OfficialMessageActionType } from "./api/officialMessages";

function tryRejoinFromSession() {
  const session = loadGameSession();
  if (!session?.reconnectToken || session.suspended) return;
  socket.emit("joinGame", {
    roomId: session.roomId,
    name: session.playerName,
    reconnectToken: session.reconnectToken,
    playerAuthToken: getPlayerAuthToken() ?? undefined,
  });
}

/** 刷新 / 断线后自动回到讲解席（D2） */
function tryRejoinGuideSeat() {
  const session = loadGuideSession();
  if (!session || isGuideSessionSuspended()) return;
  socket.emit(
    "takeGuideSeat",
    {
      roomId: session.roomId,
      name: session.guideName,
      guideId: session.guideId,
      reconnectToken: session.reconnectToken,
    },
    (res?: { ok?: boolean; error?: string }) => {
      if (res && res.ok === false) clearGuideSession();
    }
  );
}

function loadCachedPlayerNickname(): string {
  try {
    return (localStorage.getItem("gydd_nickname") || "").trim();
  } catch {
    return "";
  }
}

function syncInitialPresence(fallbackAccountNick = "") {
  const token = getPlayerAuthToken() ?? undefined;
  const nick = loadCachedPlayerNickname() || fallbackAccountNick;
  socket.emit("presenceSync", {
    playerAuthToken: token,
    guestName: nick,
    ...(!token ? { guestVisible: loadGuestOnlineVisible() && Boolean(nick) } : {}),
  });
}

function App() {
  const { connected, everConnected, error: connectError, retry: retryConnect } = useSocketConnection();
  const [game, setGame] = useState<GameState | null>(null);
  const [myPlayerId, setMyPlayerId] = useState<string>("");
  const [projectImages, setProjectImages] = useState<Record<number, number>>({});
  const [eraImages, setEraImages] = useState<Record<string, number>>({});
  const [buffImages, setBuffImages] = useState<Record<string, number>>({});
  const [personaImages, setPersonaImages] = useState<Record<string, number>>({});
  const [tagImages, setTagImages] = useState<Record<string, number>>({});
  const [playerNotify, setPlayerNotify] = useState<{ seq: number; text: string } | null>(null);
  const [systemNotice, setSystemNotice] = useState<{ title: string; message: string } | null>(null);
  const [deviceClaimWait, setDeviceClaimWait] = useState<{
    roomId: string;
    playerName: string;
  } | null>(null);
  const [incomingInvites, setIncomingInvites] = useState<IncomingRoomInvite[]>([]);
  const [inviteAcceptBusy, setInviteAcceptBusy] = useState(false);
  const [pendingAcceptConfirm, setPendingAcceptConfirm] = useState<{
    invite: IncomingRoomInvite;
    title: string;
    message: string;
  } | null>(null);
  const [authVersion, setAuthVersion] = useState(0);
  const [officialInboxOpen, setOfficialInboxOpen] = useState(false);
  const [officialFeedbackOpen, setOfficialFeedbackOpen] = useState(false);
  const [isGuideView, setIsGuideView] = useState(false);

  const gameRef = useRef<GameState | null>(null);
  /** 讲解员点「回到玩家位」后，等 guideLeft 回来再以原昵称入座 */
  const returnToPlayerRef = useRef<{ roomId: string; name: string } | null>(null);
  const myPlayerIdRef = useRef<string>("");
  const inviteAcceptBusyRef = useRef(false);
  const inviteAcceptTimerRef = useRef<number | null>(null);
  const accountNickRef = useRef("");

  useEffect(() => {
    gameRef.current = game;
    myPlayerIdRef.current = myPlayerId;
    inviteAcceptBusyRef.current = inviteAcceptBusy;
  }, [game, myPlayerId, inviteAcceptBusy]);

  useEffect(() => {
    if (!playerNotify) return;
    const t = window.setTimeout(() => setPlayerNotify(null), 6000);
    return () => window.clearTimeout(t);
  }, [playerNotify?.seq]);

  useEffect(() => {
    const onConnect = () => {
      syncInitialPresence(accountNickRef.current);
      if (loadGuideSession() && !isGuideSessionSuspended()) tryRejoinGuideSeat();
      else tryRejoinFromSession();
    };

    const clearInviteBusy = () => {
      if (inviteAcceptTimerRef.current != null) {
        window.clearTimeout(inviteAcceptTimerRef.current);
        inviteAcceptTimerRef.current = null;
      }
      setInviteAcceptBusy(false);
    };
    const onGameUpdate = (newGame: GameState) => {
      // 讲解员「回首页」期间服务端仍会推送，别把人拽回讲解界面
      if (newGame?.isGuideView && isGuideSessionSuspended()) return;
      if (newGame?.isGuideView) setIsGuideView(true);
      setGame(newGame);
    };
    const onGuideJoined = (payload: {
      roomId?: string;
      guideId?: string;
      name?: string;
      reconnectToken?: string;
    }) => {
      if (!payload?.roomId || !payload?.name) return;
      setIsGuideView(true);
      setDeviceClaimWait(null);
      clearGameSession();
      saveGuideSession({
        roomId: payload.roomId,
        guideName: payload.name,
        guideId: payload.guideId,
        reconnectToken: payload.reconnectToken,
      });
    };
    const onGuideLeft = () => {
      setIsGuideView(false);
      clearGuideSession();
      setGame(null);
      const back = returnToPlayerRef.current;
      returnToPlayerRef.current = null;
      if (back) {
        // 回到玩家位：以原昵称回到同一房间的等待室
        saveGameSession(back.roomId, back.name);
        socket.emit("joinGame", {
          roomId: back.roomId,
          name: back.name,
          playerAuthToken: getPlayerAuthToken() ?? undefined,
        });
      }
    };
    const onPlayerJoined = ({ playerId, reconnectToken }: { playerId: string; reconnectToken?: string }) => {
      setDeviceClaimWait(null);
      clearInviteBusy();
      setMyPlayerId(playerId);
      clearReturnRoom();
      markGameSessionSuspended(false);
      if (reconnectToken) saveReconnectToken(reconnectToken);
    };
    const onDeviceClaimPending = (payload: {
      roomId?: string;
      playerName?: string;
    }) => {
      const roomId = payload?.roomId?.trim();
      const playerName = payload?.playerName?.trim();
      if (!roomId || !playerName) return;
      setDeviceClaimWait({ roomId, playerName });
      setGame(null);
      setMyPlayerId("");
    };
    const onDeviceClaimCancelled = () => setDeviceClaimWait(null);
    const onDeviceClaimSuperseded = ({ message }: { message?: string }) => {
      setSystemNotice({
        title: "认领请求已失效",
        message: message || "认领请求已失效，请重新加入。",
      });
      setDeviceClaimWait(null);
    };
    const onSessionReplaced = ({ message }: { message?: string }) => {
      setSystemNotice({
        title: "登录状态已转移",
        message: message || "你的身份已在其他页面登录。",
      });
      clearGameSession();
      setGame(null);
      setMyPlayerId("");
    };
    const onRoomDissolved = () => {
      setSystemNotice({
        title: "房间已解散",
        message: "⚠️ 房间已被管理员解散。",
      });
      clearGameSession();
      setGame(null);
      setMyPlayerId("");
    };
    const onClientUpdateRequired = () => {
      handleServerClientUpdateRequired("player");
    };
    const onError = (msg: string) => {
      // 用页内提示代替阻塞式 alert：玩家在读规则/拖动分配时不会被打断
      clearInviteBusy();
      setPlayerNotify({ seq: Date.now(), text: String(msg || "操作失败，请重试") });
    };
    const onPlayerKicked = ({ message }: { message?: string }) => {
      setSystemNotice({
        title: "已移出房间",
        message: message || "你已被移出房间。",
      });
      clearGameSession();
      setGame(null);
      setMyPlayerId("");
    };
    const onPlayerNotify = (
      payload: { type?: string; message?: string; msg?: string } | string
    ) => {
      if (typeof payload !== "string") {
        const t = payload?.type;
        if (t === "chat" || t === "transfer") return;
      }
      const text =
        typeof payload === "string"
          ? payload
          : payload?.message || payload?.msg || "";
      if (text) setPlayerNotify({ seq: Date.now(), text });
    };
    const onSyncImages = (images: Record<number, number>) => setProjectImages(images);
    const onSyncEraImages = (images: Record<string, number>) => setEraImages(images);
    const onSyncBuffImages = (images: Record<string, number>) => setBuffImages(images);
    const onSyncPersonaImages = (images: Record<string, number>) => setPersonaImages(images);
    const onSyncTagImages = (images: Record<string, number>) => setTagImages(images);

    const onRoomInviteReceived = (payload: IncomingRoomInvite) => {
      const curGame = gameRef.current;
      if (curGame && curGame.phase !== "ROOM_WAITING") return;
      if (!payload?.inviteId || !payload?.roomId) return;
      setIncomingInvites((prev) => {
        const filtered = prev.filter((item) => item.inviteId !== payload.inviteId);
        return [...filtered, payload].slice(-3);
      });
    };
    const onRoomInviteCancelled = (payload: { inviteId?: string; reason?: string }) => {
      const id = payload?.inviteId;
      if (!id) return;
      setIncomingInvites((prev) => prev.filter((item) => item.inviteId !== id));
      setPendingAcceptConfirm((cur) => (cur?.invite.inviteId === id ? null : cur));
      if (inviteAcceptBusyRef.current) {
        clearInviteBusy();
      }
    };
    const onRoomInviteAccepted = ({
      roomId,
      playerName,
    }: {
      roomId?: string;
      playerName?: string;
    }) => {
      clearInviteBusy();
      if (!roomId) return;
      const curGame = gameRef.current;
      const curMe = curGame?.players.find((p) => p.id === myPlayerIdRef.current);
      const token = getPlayerAuthToken();
      const resolvedName =
        playerName ||
        curMe?.name ||
        (token ? accountNickRef.current : "") ||
        loadCachedPlayerNickname() ||
        "玩家";
      saveGameSession(roomId, resolvedName);
      setIncomingInvites((prev) => prev.filter((item) => item.roomId !== roomId));
      setPendingAcceptConfirm(null);
    };
    const onRoomInviteError = (payload: {
      message?: string;
      targetPresenceId?: string;
      inviteId?: string;
      dismiss?: boolean;
    }) => {
      const wasAccepting = inviteAcceptBusyRef.current;
      clearInviteBusy();
      if (payload?.dismiss && payload?.inviteId) {
        setIncomingInvites((prev) => prev.filter((item) => item.inviteId !== payload.inviteId));
        setPendingAcceptConfirm((cur) =>
          cur?.invite.inviteId === payload.inviteId ? null : cur
        );
      }
      if (wasAccepting && payload?.message) {
        setPlayerNotify({ seq: Date.now(), text: payload.message });
      }
    };

    let cancelled = false;
    fetchCurrentPlayer()
      .then((acc) => {
        if (cancelled || !acc) return;
        accountNickRef.current = acc.nickname;
        if (socket.connected) syncInitialPresence(acc.nickname);
      })
      .catch(() => {
        /* ignore */
      });
    fetchTagImageVersions()
      .then((versions) => {
        if (!cancelled && Object.keys(versions).length > 0) {
          setTagImages((prev) => ({ ...versions, ...prev }));
        }
      })
      .catch(() => {
        /* ignore */
      });

    socket.on("connect", onConnect);
    socket.on("gameUpdate", onGameUpdate);
    socket.on("guideJoined", onGuideJoined);
    socket.on("guideLeft", onGuideLeft);
    socket.on("playerJoined", onPlayerJoined);
    socket.on("deviceClaimPending", onDeviceClaimPending);
    socket.on("deviceClaimCancelled", onDeviceClaimCancelled);
    socket.on("deviceClaimSuperseded", onDeviceClaimSuperseded);
    socket.on("roomDissolved", onRoomDissolved);
    socket.on("clientUpdateRequired", onClientUpdateRequired);
    socket.on("error", onError);
    socket.on("playerKicked", onPlayerKicked);
    socket.on("sessionReplaced", onSessionReplaced);
    socket.on("playerNotify", onPlayerNotify);
    socket.on("syncProjectImages", onSyncImages);
    socket.on("syncEraImages", onSyncEraImages);
    socket.on("syncBuffImages", onSyncBuffImages);
    socket.on("syncPersonaImages", onSyncPersonaImages);
    socket.on("syncTagImages", onSyncTagImages);
    socket.on("roomInviteReceived", onRoomInviteReceived);
    socket.on("roomInviteCancelled", onRoomInviteCancelled);
    socket.on("roomInviteAccepted", onRoomInviteAccepted);
    socket.on("roomInviteError", onRoomInviteError);

    if (socket.connected) {
      syncInitialPresence(accountNickRef.current);
      if (loadGuideSession() && !isGuideSessionSuspended()) tryRejoinGuideSeat();
      else tryRejoinFromSession();
    }

    return () => {
      cancelled = true;
      socket.off("connect", onConnect);
      socket.off("gameUpdate", onGameUpdate);
      socket.off("guideJoined", onGuideJoined);
      socket.off("guideLeft", onGuideLeft);
      socket.off("playerJoined", onPlayerJoined);
      socket.off("deviceClaimPending", onDeviceClaimPending);
      socket.off("deviceClaimCancelled", onDeviceClaimCancelled);
      socket.off("deviceClaimSuperseded", onDeviceClaimSuperseded);
      socket.off("roomDissolved", onRoomDissolved);
      socket.off("clientUpdateRequired", onClientUpdateRequired);
      socket.off("error", onError);
      socket.off("playerKicked", onPlayerKicked);
      socket.off("sessionReplaced", onSessionReplaced);
      socket.off("playerNotify", onPlayerNotify);
      socket.off("syncProjectImages", onSyncImages);
      socket.off("syncEraImages", onSyncEraImages);
      socket.off("syncBuffImages", onSyncBuffImages);
      socket.off("syncPersonaImages", onSyncPersonaImages);
      socket.off("syncTagImages", onSyncTagImages);
      if (inviteAcceptTimerRef.current != null) {
        window.clearTimeout(inviteAcceptTimerRef.current);
        inviteAcceptTimerRef.current = null;
      }
      socket.off("roomInviteReceived", onRoomInviteReceived);
      socket.off("roomInviteCancelled", onRoomInviteCancelled);
      socket.off("roomInviteAccepted", onRoomInviteAccepted);
      socket.off("roomInviteError", onRoomInviteError);
    };
  }, []);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== "visible" || !loadGameSession()) return;
      if (!socket.connected) return;
      socket.emit("requestGameState");
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

  const handleExitRoom = () => {
    // 离开≠退出：记下房号，首页给「回到房间」入口
    const session = loadGameSession();
    const roomId = gameRef.current?.roomId ?? session?.roomId;
    const name = session?.playerName;
    if (roomId && name) saveReturnRoom(roomId, name);
    socket.emit("leaveGame");
    clearGameSession();
    setGame(null);
    setMyPlayerId("");
  };

  /** 讲解员开局前回到玩家位：起身后自动以原昵称入座同一房间 */
  const handleGuideBackToPlayer = () => {
    const session = loadGuideSession();
    const roomId = gameRef.current?.roomId ?? session?.roomId;
    const name = session?.guideName;
    if (!roomId || !name) return;
    returnToPlayerRef.current = { roomId, name };
    socket.emit("leaveGuideSeat");
  };

  /** 讲解员回首页但不离席：保留讲解席，首页给「回到讲解席」入口 */
  const handleExitGuide = () => {
    returnToPlayerRef.current = null;
    markGuideSessionSuspended(true);
    setIsGuideView(false);
    setGame(null);
    setMyPlayerId("");
  };

  const handleSuspendToLobby = () => {    markGameSessionSuspended(true);
    socket.emit("suspendToLobby", { pauseIfActive: true });
    setGame(null);
    setMyPlayerId("");
    setPlayerNotify({
      seq: Date.now(),
      text: "⏸ 对局已暂停并暂存，可随时在首页点「继续上次对局」回到当前进度",
    });
  };

  const submitAcceptInvite = useCallback((invite: IncomingRoomInvite) => {
    setPendingAcceptConfirm(null);
    setInviteAcceptBusy(true);
    if (inviteAcceptTimerRef.current != null) {
      window.clearTimeout(inviteAcceptTimerRef.current);
    }
    inviteAcceptTimerRef.current = window.setTimeout(() => {
      setInviteAcceptBusy(false);
      inviteAcceptTimerRef.current = null;
    }, 10000);
    const token = getPlayerAuthToken();
    socket.emit("respondRoomInvite", {
      inviteId: invite.inviteId,
      accept: true,
      desiredName:
        (token ? accountNickRef.current : "") || loadCachedPlayerNickname() || undefined,
      playerAuthToken: token ?? undefined,
    });
  }, []);

  const handleAcceptInvite = useCallback(
    (invite: IncomingRoomInvite) => {
      const curGame = gameRef.current;
      if (curGame && curGame.phase === "ROOM_WAITING") {
        const otherHumans = curGame.players.filter(
          (p) => !isAiPlayer(p) && p.id !== myPlayerIdRef.current
        );
        if (curGame.roomOwnerId === myPlayerIdRef.current && otherHumans.length > 0) {
          setPendingAcceptConfirm({
            invite,
            title: "确认离开当前房间？",
            message: `你是当前房间（${curGame.roomId}）的房主，房内还有 ${otherHumans.length} 位玩家正在等你开局。接受邀请将退出当前房间并把房主移交他人。`,
          });
          return;
        }
      } else if (!curGame) {
        const saved = loadGameSession();
        if (saved?.suspended && saved.roomId !== invite.roomId) {
          setPendingAcceptConfirm({
            invite,
            title: "替换暂存的对局入口？",
            message: `你本机暂存了一局在房间 ${saved.roomId} 的对局。加入新房间会替换首页「继续上次对局」的快捷入口，确定继续吗？`,
          });
          return;
        }
      }
      submitAcceptInvite(invite);
    },
    [submitAcceptInvite]
  );

  const handleDeclineInvite = useCallback((invite: IncomingRoomInvite) => {
    socket.emit("respondRoomInvite", { inviteId: invite.inviteId, accept: false });
    setIncomingInvites((prev) => prev.filter((item) => item.inviteId !== invite.inviteId));
    setPendingAcceptConfirm((cur) => (cur?.invite.inviteId === invite.inviteId ? null : cur));
  }, []);

  const handleBlockSender = useCallback((invite: IncomingRoomInvite) => {
    socket.emit("blockInviteSender", { inviteId: invite.inviteId });
    setIncomingInvites((prev) =>
      prev.filter(
        (item) =>
          item.inviteId !== invite.inviteId &&
          (!invite.fromPresenceId || item.fromPresenceId !== invite.fromPresenceId)
      )
    );
    setPendingAcceptConfirm((cur) => (cur?.invite.inviteId === invite.inviteId ? null : cur));
    setPlayerNotify({ seq: Date.now(), text: "本次在线将不再接收 TA 的邀请" });
  }, []);

  const handleInviteExpired = useCallback((inviteId: string) => {
    setIncomingInvites((prev) => prev.filter((item) => item.inviteId !== inviteId));
    setPendingAcceptConfirm((cur) => (cur?.invite.inviteId === inviteId ? null : cur));
  }, []);

  const me = game?.players.find((p) => p.id === myPlayerId);
  const inGame = Boolean(game && me);

  const {
    messages: officialMessages,
    unreadCount: officialUnreadCount,
    activeBanners: officialBanners,
    pendingLobbyPopup,
    latestRoomNotice,
    markRead: markOfficialRead,
    dismissLobbyPopup,
    toggleReaction: toggleOfficialReaction,
    dismissLatestRoomNotice,
  } = useOfficialMessages({
    inGame,
    roomId: game?.roomId,
    playerId: myPlayerId || undefined,
    authVersion,
  });

  const handleOfficialAction = useCallback(
    (actionType: OfficialMessageActionType) => {
      if (actionType === "none") return;
      if (actionType === "open_feedback") {
        setOfficialFeedbackOpen(true);
        return;
      }
      if (gameRef.current && myPlayerIdRef.current) return;
      window.dispatchEvent(
        new CustomEvent("gydd:lobby-action", { detail: { type: actionType } })
      );
    },
    []
  );

  const notifyToast = playerNotify ? (
    <div className="player-notify-toast" role="status" aria-live="polite">
      {playerNotify.text}
    </div>
  ) : null;

  return (
    <ConnectionGate
      connected={connected}
      everConnected={everConnected}
      error={connectError}
      onRetry={retryConnect}
      variant="player"
    >
      <OfficialUrgentBanner
        banners={officialBanners}
        inGame={inGame}
        onAck={(id) => void toggleOfficialReaction(id, "ack")}
        onOpenInbox={() => setOfficialInboxOpen(true)}
      />
      {!game && !deviceClaimWait && (
        <OfficialLobbyPopup
          message={pendingLobbyPopup}
          onDismiss={(id) => void dismissLobbyPopup(id)}
          onReact={(id, reaction) => void toggleOfficialReaction(id, reaction)}
          onAction={handleOfficialAction}
        />
      )}
      <OfficialInboxModal
        open={officialInboxOpen}
        messages={officialMessages}
        inGame={inGame}
        onClose={() => setOfficialInboxOpen(false)}
        onMarkRead={(ids) => void markOfficialRead(ids)}
        onReact={(id, reaction) => void toggleOfficialReaction(id, reaction)}
        onAction={handleOfficialAction}
      />
      <FeedbackWall
        open={officialFeedbackOpen}
        onClose={() => setOfficialFeedbackOpen(false)}
        source={inGame ? "game_over" : "lobby"}
      />
      {inGame && latestRoomNotice && (
        <div className="official-room-notice-toast" role="status" aria-live="polite">
          <span className="official-room-notice-toast__tag">📣 主持消息</span>
          <span className="official-room-notice-toast__text">{latestRoomNotice.title}</span>
          <button
            type="button"
            className="official-room-notice-toast__btn"
            onClick={() => {
              dismissLatestRoomNotice();
              setOfficialInboxOpen(true);
            }}
          >
            查看
          </button>
          <button
            type="button"
            className="official-room-notice-toast__close"
            aria-label="关闭提醒"
            onClick={dismissLatestRoomNotice}
          >
            ✕
          </button>
        </div>
      )}
      <RoomInviteToast
        invites={!game || game.phase === "ROOM_WAITING" ? incomingInvites : []}
        currentRoomId={game?.roomId}
        tagImages={tagImages}
        acceptBusy={inviteAcceptBusy}
        onAccept={handleAcceptInvite}
        onDecline={handleDeclineInvite}
        onBlockSender={handleBlockSender}
        onExpired={handleInviteExpired}
      />
      <ConfirmDialog
        open={!!pendingAcceptConfirm}
        title={pendingAcceptConfirm?.title ?? ""}
        message={pendingAcceptConfirm?.message ?? ""}
        confirmText="确认加入"
        cancelText="先不去了"
        onConfirm={() => {
          if (pendingAcceptConfirm) submitAcceptInvite(pendingAcceptConfirm.invite);
        }}
        onCancel={() => setPendingAcceptConfirm(null)}
      />
      <ConfirmDialog
        open={!!systemNotice}
        title={systemNotice?.title ?? ""}
        message={systemNotice?.message ?? ""}
        confirmText="我知道了"
        hideCancel
        onConfirm={() => setSystemNotice(null)}
        onCancel={() => setSystemNotice(null)}
      />
      {deviceClaimWait ? (
        <>
          {notifyToast}
          <DeviceClaimWait
            roomId={deviceClaimWait.roomId}
            playerName={deviceClaimWait.playerName}
            onCancel={() => setDeviceClaimWait(null)}
          />
        </>
      ) : game && isGuideView ? (
        <>
          {notifyToast}
          <GuideView game={game} onExit={handleExitGuide} onBackToPlayer={handleGuideBackToPlayer} />
        </>
      ) : game && me ? (
        <>
          {notifyToast}
          <GameRoom
            game={game}
            myPlayerId={myPlayerId}
            projectImages={projectImages}
            eraImages={eraImages}
            buffImages={buffImages}
            personaImages={personaImages}
            tagImages={tagImages}
            onExit={handleExitRoom}
            onSuspendToLobby={handleSuspendToLobby}
            officialUnreadCount={officialUnreadCount}
            onOpenOfficialInbox={() => setOfficialInboxOpen(true)}
          />
        </>
      ) : (
        <>
          {notifyToast}
          <Lobby
            tagImages={tagImages}
            officialUnreadCount={officialUnreadCount}
            onOpenOfficialInbox={() => setOfficialInboxOpen(true)}
            onAuthChanged={() => setAuthVersion((v) => v + 1)}
          />
        </>
      )}
    </ConnectionGate>
  );
}

export default App;
