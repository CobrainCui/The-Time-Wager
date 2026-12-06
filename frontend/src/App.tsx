import { useCallback, useEffect, useRef, useState } from "react";
import { socket } from "./socket";
import { GameState } from "./types";
import GameRoom from "./GameRoom";
import { DeviceClaimWait } from "./views/DeviceClaimWait";
import { Lobby } from "./views/Lobby";
import { handleServerClientUpdateRequired } from "./bootstrapAppUpdate";
import {
  clearGameSession,
  loadGameSession,
  markGameSessionSuspended,
  saveGameSession,
  saveReconnectToken,
} from "./gameSession";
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
  const [incomingInvite, setIncomingInvite] = useState<IncomingRoomInvite | null>(null);
  const [inviteAcceptBusy, setInviteAcceptBusy] = useState(false);

  const gameRef = useRef<GameState | null>(null);
  const myPlayerIdRef = useRef<string>("");
  const inviteAcceptBusyRef = useRef(false);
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
      tryRejoinFromSession();
    };

    const onGameUpdate = (newGame: GameState) => setGame(newGame);
    const onPlayerJoined = ({ playerId, reconnectToken }: { playerId: string; reconnectToken?: string }) => {
      setDeviceClaimWait(null);
      setInviteAcceptBusy(false);
      setIncomingInvite(null);
      setMyPlayerId(playerId);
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
      setIncomingInvite(payload);
    };
    const onRoomInviteAccepted = ({ roomId }: { roomId?: string }) => {
      if (!roomId) {
        setInviteAcceptBusy(false);
        return;
      }
      const curGame = gameRef.current;
      const curMe = curGame?.players.find((p) => p.id === myPlayerIdRef.current);
      const resolvedName =
        curMe?.name ||
        accountNickRef.current ||
        loadCachedPlayerNickname() ||
        `玩家${Math.floor(1000 + Math.random() * 9000)}`;
      saveGameSession(roomId, resolvedName);
      const session = loadGameSession();
      socket.emit("joinGame", {
        roomId,
        name: resolvedName,
        reconnectToken: session?.roomId === roomId ? session.reconnectToken : undefined,
        playerAuthToken: getPlayerAuthToken() ?? undefined,
      });
    };
    const onRoomInviteError = (payload: { message?: string; targetPresenceId?: string }) => {
      if (inviteAcceptBusyRef.current) {
        setInviteAcceptBusy(false);
        setIncomingInvite(null);
        if (payload?.message) {
          setPlayerNotify({ seq: Date.now(), text: payload.message });
        }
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
    socket.on("roomInviteAccepted", onRoomInviteAccepted);
    socket.on("roomInviteError", onRoomInviteError);

    if (socket.connected) {
      syncInitialPresence(accountNickRef.current);
      tryRejoinFromSession();
    }

    return () => {
      cancelled = true;
      socket.off("connect", onConnect);
      socket.off("gameUpdate", onGameUpdate);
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
      socket.off("roomInviteReceived", onRoomInviteReceived);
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
    socket.emit("leaveGame");
    clearGameSession();
    setGame(null);
    setMyPlayerId("");
  };

  const handleSuspendToLobby = () => {
    markGameSessionSuspended(true);
    socket.emit("suspendToLobby", { pauseIfActive: true });
    setGame(null);
    setMyPlayerId("");
    setPlayerNotify({
      seq: Date.now(),
      text: "⏸ 对局已暂停并暂存，可随时在首页点「继续上次对局」回到当前进度",
    });
  };

  const handleAcceptInvite = useCallback((invite: IncomingRoomInvite) => {
    setInviteAcceptBusy(true);
    socket.emit("respondRoomInvite", { inviteId: invite.inviteId, accept: true });
  }, []);

  const handleDeclineInvite = useCallback((invite: IncomingRoomInvite) => {
    socket.emit("respondRoomInvite", { inviteId: invite.inviteId, accept: false });
    setIncomingInvite(null);
  }, []);

  const handleInviteExpired = useCallback((inviteId: string) => {
    setIncomingInvite((cur) => (cur?.inviteId === inviteId ? null : cur));
  }, []);

  const me = game?.players.find((p) => p.id === myPlayerId);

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
      <RoomInviteToast
        invite={!game || game.phase === "ROOM_WAITING" ? incomingInvite : null}
        tagImages={tagImages}
        acceptBusy={inviteAcceptBusy}
        onAccept={handleAcceptInvite}
        onDecline={handleDeclineInvite}
        onExpired={handleInviteExpired}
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
          />
        </>
      ) : (
        <>
          {notifyToast}
          <Lobby tagImages={tagImages} />
        </>
      )}
    </ConnectionGate>
  );
}

export default App;
