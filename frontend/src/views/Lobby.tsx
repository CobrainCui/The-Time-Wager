import React, { useCallback, useEffect, useRef, useState } from "react";
import { socket } from "../socket";
import {
  clearGameSession,
  loadGameSession,
  markGameSessionSuspended,
  saveGameSession,
} from "../gameSession";
import { LobbyTutorial } from "./LobbyTutorial";
import { PlayerExhibitionPage, type ExhibitionTab } from "./PlayerExhibitionPage";
import { FeedbackWall } from "../components/feedback/FeedbackWall";
import { PlayerAuthModal } from "../components/PlayerAuthModal";
import { PlayerTagBadge, toBadgeVisualInput } from "../components/PlayerTagBadge";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { InlineToast, useInlineToast } from "../components/InlineToast";
import { OfficialInboxTrigger } from "../components/OfficialMessagesLayer";
import {
  OnlinePlayersPanel,
  loadGuestOnlineVisible,
  saveGuestOnlineVisible,
} from "../components/OnlinePlayersPanel";
import { fetchFeedback, type FeedbackSummary } from "../api/feedback";
import { TAG_CATALOG } from "../config/tagCatalog";
import {
  clearPlayerAuthToken,
  fetchCurrentPlayer,
  getPlayerAuthToken,
  setOnlineDiscoverable,
  type PlayerAccount,
} from "../api/playerAuth";

type LobbyView = "home" | "play" | "exhibition";

interface SessionStatusPayload {
  roomId: string;
  playerName: string;
  exists: boolean;
  canResume: boolean;
  phase: string | null;
  paused: boolean;
  pausedByName: string | null;
  currentEra: number | null;
  roundInEra: number | null;
  globalRound: number | null;
  humanCount: number;
  onlineHumanCount: number;
}

const NICKNAME_KEY = "gydd_nickname";

function loadNickname(): string {
  try {
    return localStorage.getItem(NICKNAME_KEY) || "";
  } catch {
    return "";
  }
}

function saveNickname(value: string): void {
  try {
    localStorage.setItem(NICKNAME_KEY, value);
  } catch {
    /* ignore */
  }
}

function normalizeRoomCode(raw: string): string {
  return raw.replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 6);
}

const PHASE_LABEL: Record<string, string> = {
  ROOM_WAITING: "准备中",
  ERA_INTRO: "时代介绍",
  TUTORIAL: "教程中",
  AUCTION: "拍卖中",
  BUFF_USAGE: "道具阶段",
  INVESTMENT: "投资中",
  SETTLEMENT: "结算中",
  COMMUNITY_NAMING: "社区命名",
};

interface Props {
  /** 预留：大厅不再依赖对局状态 */
  game?: unknown;
  tagImages?: Record<string, number>;
  officialUnreadCount?: number;
  onOpenOfficialInbox?: () => void;
  onAuthChanged?: () => void;
}

/** 中央天平徽记 */
const ScaleEmblem: React.FC = () => (
  <svg
    className="lobby-scale-emblem"
    width="52"
    height="52"
    viewBox="0 0 64 64"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    <defs>
      <linearGradient id="gyScaleGold" x1="12" y1="8" x2="52" y2="56" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#fff3c4" />
        <stop offset="48%" stopColor="#e5b85c" />
        <stop offset="100%" stopColor="#b07d22" />
      </linearGradient>
    </defs>
    <path d="M32 10V50" stroke="url(#gyScaleGold)" strokeWidth="2.6" strokeLinecap="round" />
    <path d="M21 52H43" stroke="url(#gyScaleGold)" strokeWidth="2.8" strokeLinecap="round" />
    <path d="M14 21H50" stroke="url(#gyScaleGold)" strokeWidth="2.4" strokeLinecap="round" />
    <circle cx="32" cy="10" r="2.8" fill="#fde68a" />
    <path d="M14 21L8.5 34.5H19.5L14 21Z" stroke="url(#gyScaleGold)" strokeWidth="1.9" strokeLinejoin="round" />
    <path d="M8 34.5C8.8 38.2 11.2 40 14 40C16.8 40 19.2 38.2 20 34.5H8Z" fill="url(#gyScaleGold)" fillOpacity="0.88" />
    <path d="M50 21L44.5 34.5H55.5L50 21Z" stroke="url(#gyScaleGold)" strokeWidth="1.9" strokeLinejoin="round" />
    <path d="M44 34.5C44.8 38.2 47.2 40 50 40C52.8 40 55.2 38.2 56 34.5H44Z" fill="url(#gyScaleGold)" fillOpacity="0.88" />
  </svg>
);

export const Lobby: React.FC<Props> = ({
  tagImages = {},
  officialUnreadCount = 0,
  onOpenOfficialInbox,
  onAuthChanged,
}) => {
  const invitedRoom = normalizeRoomCode(
    new URLSearchParams(window.location.search).get("room") || ""
  );
  const [stored, setStored] = useState(() => loadGameSession());
  const [view, setView] = useState<LobbyView>(() => (invitedRoom ? "play" : "home"));
  const [name, setName] = useState(() => stored?.playerName || loadNickname());
  const [roomId, setRoomId] = useState(() => invitedRoom || stored?.roomId || "");
  const [busy, setBusy] = useState<"create" | "join" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tutorialOpen, setTutorialOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [account, setAccount] = useState<PlayerAccount | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authInitialTab, setAuthInitialTab] = useState<"login" | "register">("login");
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [exhibitionTab, setExhibitionTab] = useState<ExhibitionTab>("exhibition");
  const [sessionStatus, setSessionStatus] = useState<SessionStatusPayload | null>(null);
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const [feedbackSummary, setFeedbackSummary] = useState<FeedbackSummary | null>(null);
  const [busyInviteTarget, setBusyInviteTarget] = useState<string | null>(null);
  const [guestDiscoverable, setGuestDiscoverable] = useState<boolean>(() => loadGuestOnlineVisible());
  const [privacyQuickBusy, setPrivacyQuickBusy] = useState(false);
  const busyInviteTargetRef = useRef<string | null>(null);
  const inviteCreateTimerRef = useRef<number | null>(null);
  const nicknameInputRef = useRef<HTMLInputElement>(null);
  const { toast, showToast, clearToast } = useInlineToast(3800);

  useEffect(() => {
    busyInviteTargetRef.current = busyInviteTarget;
  }, [busyInviteTarget]);

  const navigateTo = useCallback((nextView: LobbyView, replace = false) => {
    setError(null);
    setView(nextView);
    try {
      const state = { lobbyView: nextView };
      if (replace) {
        window.history.replaceState(state, "");
      } else if (window.history.state?.lobbyView !== nextView) {
        window.history.pushState(state, "");
      }
    } catch {
      /* ignore history API restrictions */
    }
  }, []);

  useEffect(() => {
    try {
      window.history.replaceState({ lobbyView: invitedRoom ? "play" : "home" }, "");
    } catch {
      /* ignore */
    }
    const onPopState = (e: PopStateEvent) => {
      const next = e.state?.lobbyView as LobbyView | undefined;
      setError(null);
      if (next === "play" || next === "exhibition" || next === "home") {
        setView(next);
      } else {
        setView("home");
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [invitedRoom]);

  useEffect(() => {
    let cancelled = false;
    fetchCurrentPlayer()
      .then((acc) => {
        if (cancelled || !acc) return;
        setAccount(acc);
        setName((prev) => (prev.trim() ? prev : acc.nickname));
      })
      .catch(() => {
        /* ignore transient fetch failure on lobby mount */
      });
    fetchFeedback({ limit: 1 })
      .then((page) => {
        if (!cancelled && page.count > 0) {
          setFeedbackSummary({ count: page.count, average: page.average });
        }
      })
      .catch(() => {
        /* ignore transient feedback fetch failure */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // 向服务端核验本机缓存的对局是否仍可继续（含是否处于暂停状态）
  useEffect(() => {
    const queryStatus = () => {
      const current = loadGameSession();
      setStored(current);
      if (!current) {
        setSessionStatus(null);
        return;
      }
      if (socket.connected) {
        socket.emit("checkSessionStatus", {
          roomId: current.roomId,
          playerName: current.playerName,
        });
      }
    };

    const onSessionStatus = (payload: SessionStatusPayload) => {
      const current = loadGameSession();
      if (!current || payload.roomId !== current.roomId || payload.playerName !== current.playerName) {
        return;
      }
      if (!payload.canResume) {
        clearGameSession();
        setStored(null);
        setSessionStatus(null);
        return;
      }
      setSessionStatus(payload);
    };

    socket.on("connect", queryStatus);
    socket.on("sessionStatus", onSessionStatus);
    queryStatus();

    return () => {
      socket.off("connect", queryStatus);
      socket.off("sessionStatus", onSessionStatus);
    };
  }, [view]);

  useEffect(() => {
    const clearBusy = () => {
      if (inviteCreateTimerRef.current != null) {
        window.clearTimeout(inviteCreateTimerRef.current);
        inviteCreateTimerRef.current = null;
      }
      setBusy(null);
      setBusyInviteTarget(null);
    };
    const onJoined = () => {
      clearBusy();
    };
    const onError = (msg: string) => {
      clearBusy();
      setError(String(msg || "加入失败，请重试"));
    };
    const onInviteError = (payload: { message?: string; targetPresenceId?: string }) => {
      const wasLobbyCreate = Boolean(busyInviteTargetRef.current);
      clearBusy();
      if (wasLobbyCreate && payload?.message) {
        setError(payload.message);
      }
    };
    const onOnlineList = (payload: { selfVisible?: boolean }) => {
      if (typeof payload?.selfVisible !== "boolean") return;
      if (!getPlayerAuthToken()) {
        setGuestDiscoverable(payload.selfVisible);
      } else {
        setAccount((prev) =>
          prev && prev.onlineDiscoverable !== payload.selfVisible
            ? { ...prev, onlineDiscoverable: payload.selfVisible }
            : prev
        );
      }
    };
    socket.on("playerJoined", onJoined);
    socket.on("deviceClaimPending", clearBusy);
    socket.on("error", onError);
    socket.on("roomInviteError", onInviteError);
    socket.on("onlinePlayersUpdate", onOnlineList);
    return () => {
      if (inviteCreateTimerRef.current != null) {
        window.clearTimeout(inviteCreateTimerRef.current);
        inviteCreateTimerRef.current = null;
      }
      socket.off("playerJoined", onJoined);
      socket.off("deviceClaimPending", clearBusy);
      socket.off("error", onError);
      socket.off("roomInviteError", onInviteError);
      socket.off("onlinePlayersUpdate", onOnlineList);
    };
  }, []);

  const cleanName = name.trim();

  const joinRoom = (targetRoom: string, playerName = cleanName, opts?: { autoResume?: boolean }) => {
    const room = normalizeRoomCode(targetRoom);
    if (!room || !playerName) return;
    setError(null);
    saveNickname(playerName);
    saveGameSession(room, playerName);
    setStored(loadGameSession());
    const session = loadGameSession();
    const reconnectToken =
      session?.roomId === room && session?.playerName === playerName
        ? session.reconnectToken
        : undefined;
    socket.emit("joinGame", {
      roomId: room,
      name: playerName,
      reconnectToken,
      playerAuthToken: getPlayerAuthToken() ?? undefined,
      ...(opts?.autoResume ? { autoResume: true } : {}),
    });
  };

  /** 主操作：向服务端要一个未占用的房号，然后直接进房 */
  const startNewGame = () => {
    if (!cleanName) {
      setBusyInviteTarget(null);
      setError("先填一个昵称，其他玩家会用它称呼你");
      return;
    }
    setBusy("create");
    setError(null);
    const onCode = (payload: { roomId?: string }) => {
      socket.off("roomCode", onCode);
      if (!payload?.roomId) {
        setBusy(null);
        setBusyInviteTarget(null);
        setError("创建房间失败，请重试");
        return;
      }
      setBusy("join");
      joinRoom(payload.roomId);
    };
    socket.on("roomCode", onCode);
    socket.emit("requestRoomCode");
    window.setTimeout(() => {
      socket.off("roomCode", onCode);
      setBusy((b) => {
        if (b === "create") {
          setBusyInviteTarget(null);
          return null;
        }
        return b;
      });
    }, 6000);
  };

  const handleInviteFromLobby = (targetPresenceId: string) => {
    if (!cleanName) {
      setError("先填个昵称再邀请");
      nicknameInputRef.current?.focus();
      return;
    }
    if (busy !== null) return;
    setError(null);
    saveNickname(cleanName);
    setBusy("create");
    setBusyInviteTarget(targetPresenceId);
    if (inviteCreateTimerRef.current != null) {
      window.clearTimeout(inviteCreateTimerRef.current);
    }
    inviteCreateTimerRef.current = window.setTimeout(() => {
      setBusy(null);
      setBusyInviteTarget(null);
      inviteCreateTimerRef.current = null;
    }, 7000);
    socket.emit("createRoomAndInvite", {
      name: cleanName,
      playerAuthToken: getPlayerAuthToken() ?? undefined,
      targetPresenceId,
    });
  };

  const joinExisting = () => {
    if (!cleanName) {
      setError("先填一个昵称，其他玩家会用它称呼你");
      return;
    }
    if (!normalizeRoomCode(roomId)) {
      setError("请输入房间号");
      return;
    }
    setBusy("join");
    joinRoom(roomId);
  };

  const resumeSession = () => {
    const current = loadGameSession();
    if (!current) return;
    markGameSessionSuspended(false);
    setBusy("join");
    setName(current.playerName);
    setRoomId(current.roomId);
    joinRoom(current.roomId, current.playerName, { autoResume: true });
  };

  const clearLocalSession = () => {
    clearGameSession();
    setStored(null);
    setSessionStatus(null);
    if (!invitedRoom) setRoomId("");
    setError(null);
  };

  const openLoginModal = (tab: "login" | "register" = "login", notice: string | null = null) => {
    setAuthInitialTab(tab);
    setAuthNotice(notice);
    setAuthModalOpen(true);
  };

  const openExhibition = useCallback(
    (tab: ExhibitionTab = "exhibition") => {
      setExhibitionTab(tab);
      navigateTo("exhibition");
    },
    [navigateTo]
  );

  useEffect(() => {
    const onLobbyAction = (event: Event) => {
      const detail = (event as CustomEvent<{ type?: string }>).detail;
      if (detail?.type === "go_play") {
        navigateTo("play");
      } else if (detail?.type === "open_exhibition") {
        openExhibition("exhibition");
      } else if (detail?.type === "open_feedback") {
        setFeedbackOpen(true);
      }
    };
    window.addEventListener("gydd:lobby-action", onLobbyAction);
    return () => window.removeEventListener("gydd:lobby-action", onLobbyAction);
  }, [navigateTo, openExhibition]);

  const confirmQuickLogout = () => {
    setLogoutConfirmOpen(false);
    clearPlayerAuthToken();
    saveGuestOnlineVisible(false);
    setGuestDiscoverable(false);
    setAccount(null);
    socket.emit("presenceSync", { guestName: name.trim(), guestVisible: false });
    onAuthChanged?.();
    showToast("已退出登录，当前为游客模式", "info");
  };

  const isOnlineVisible = account
    ? Boolean(account.onlineDiscoverable)
    : guestDiscoverable && Boolean(cleanName);

  const handleQuickHideOnline = async () => {
    if (privacyQuickBusy) return;
    if (account) {
      setPrivacyQuickBusy(true);
      try {
        const updated = await setOnlineDiscoverable(false);
        setAccount(updated);
        socket.emit("presenceSync", {
          playerAuthToken: getPlayerAuthToken() ?? undefined,
        });
        showToast("已切回隐身，不会再收到公开邀请", "info");
      } catch (err) {
        showToast(err instanceof Error ? err.message : "切换隐身失败", "error");
      } finally {
        setPrivacyQuickBusy(false);
      }
      return;
    }
    saveGuestOnlineVisible(false);
    setGuestDiscoverable(false);
    socket.emit("presenceSync", { guestName: cleanName, guestVisible: false });
    showToast("已切回隐身，不会再收到公开邀请", "info");
  };

  const unlockedCount = account
    ? TAG_CATALOG.filter((t) => ((account.tagCounts ?? {})[t.id] ?? 0) > 0).length
    : 0;

  const canShowResume = Boolean(stored && (sessionStatus === null ? stored.suspended || Boolean(stored.reconnectToken) : sessionStatus.canResume));
  const resumeMetaText = sessionStatus
    ? `${sessionStatus.paused ? "⏸ 已暂停" : PHASE_LABEL[sessionStatus.phase ?? ""] || "进行中"}${
        sessionStatus.currentEra && sessionStatus.phase !== "ROOM_WAITING"
          ? ` · 第 ${sessionStatus.currentEra} 时代 第 ${sessionStatus.globalRound ?? 1} 轮`
          : ""
      }`
    : stored?.suspended
      ? "⏸ 已暂停"
      : "继续对局";

  const renderTopAccountBar = () => (
    <div className="lobby-topbar-account">
      {onOpenOfficialInbox && (
        <OfficialInboxTrigger
          variant="lobby"
          unreadCount={officialUnreadCount}
          onClick={onOpenOfficialInbox}
        />
      )}
      {isOnlineVisible && (
        <button
          type="button"
          className="lobby-online-pill"
          disabled={privacyQuickBusy}
          onClick={() => void handleQuickHideOnline()}
          title="你当前处于「公开在线」状态，点击可一键切回隐身"
        >
          <span className="lobby-online-pill-dot" aria-hidden />
          <span>公开在线</span>
        </button>
      )}
      {account ? (
        <>
          <button
            type="button"
            className="lobby-account-pill"
            onClick={() => openExhibition("settings")}
            title="打开个人展馆与账号设置"
          >
            <span aria-hidden>👤</span>
            <span>{account.nickname}</span>
            <em>@{account.username}</em>
          </button>
          {account.equippedTag && (
            <PlayerTagBadge
              tag={toBadgeVisualInput(account.equippedTag)}
              tagImages={tagImages}
              size="xs"
              onClick={() => openExhibition("exhibition")}
              title="当前佩戴招牌称号，点击打开个人展馆更换"
            />
          )}
          <button
            type="button"
            className="lobby-account-btn lobby-account-btn--logout"
            onClick={() => setLogoutConfirmOpen(true)}
          >
            退出
          </button>
        </>
      ) : (
        <button
          type="button"
          className="lobby-account-btn lobby-account-btn--primary"
          onClick={() => openLoginModal("login", null)}
        >
          登录 / 注册
        </button>
      )}
    </div>
  );

  return (
    <>
      {tutorialOpen && <LobbyTutorial playerName={name} onClose={() => setTutorialOpen(false)} />}

      {view === "exhibition" ? (
        <PlayerExhibitionPage
          key={`${account?.id ?? "guest"}:${exhibitionTab}`}
          account={account}
          tagImages={tagImages}
          initialTab={exhibitionTab}
          onAccountUpdated={(acc) => {
            setAccount(acc);
            setName((prev) => (prev.trim() ? prev : acc.nickname));
          }}
          onLoggedOut={() => {
            saveGuestOnlineVisible(false);
            setGuestDiscoverable(false);
            setAccount(null);
            socket.emit("presenceSync", {
              guestName: name.trim(),
              guestVisible: false,
            });
            onAuthChanged?.();
          }}
          onRequestLogin={(tab = "login", notice) => openLoginModal(tab, notice ?? null)}
          onBackHome={() => navigateTo("home")}
          onGoPlay={() => navigateTo("play")}
        />
      ) : view === "play" ? (
        <div className="playhall-page">
          <div className="lobby-art-bg" aria-hidden="true" />
          <div className="lobby-art-scrim" aria-hidden="true" />

          <header className="subpage-topbar">
            <div className="subpage-topbar-inner">
              <button type="button" className="subpage-back-btn" onClick={() => navigateTo("home")}>
                ← 返回首页
              </button>
              <div className="subpage-topbar-title">
                <span>开始对弈</span>
              </div>
              <div className="subpage-topbar-right">
                {renderTopAccountBar()}
              </div>
            </div>
          </header>

          <main className="playhall-two-col">
            <section className={`playhall-unified-card${invitedRoom ? " is-invited" : ""}`}>
              {canShowResume && stored && (
                <div className="playhall-resume-inline">
                  <div className="playhall-resume-info">
                    <span className="playhall-resume-badge">{resumeMetaText}</span>
                    <strong>{stored.roomId}</strong>
                    <span>{stored.playerName}</span>
                  </div>
                  <div className="playhall-resume-actions">
                    <button
                      type="button"
                      className="btn btn-gold"
                      onClick={resumeSession}
                      disabled={busy !== null}
                    >
                      {busy === "join" ? "正在返回…" : "▶ 继续上次对局"}
                    </button>
                    <button
                      type="button"
                      className="playhall-clear-btn"
                      onClick={clearLocalSession}
                      disabled={busy !== null}
                    >
                      清除
                    </button>
                  </div>
                </div>
              )}

              <div className="playhall-unified-section">
                <div className="playhall-unified-label-row">
                  <label htmlFor="playhall-nickname" className="playhall-unified-label">
                    你的昵称
                  </label>
                  {account?.equippedTag && (
                    <PlayerTagBadge
                      tag={toBadgeVisualInput(account.equippedTag)}
                      tagImages={tagImages}
                      size="sm"
                      onClick={() => openExhibition("exhibition")}
                    />
                  )}
                </div>
                <input
                  ref={nicknameInputRef}
                  id="playhall-nickname"
                  className="input playhall-unified-input"
                  value={name}
                  onChange={(e) => setName(e.target.value.slice(0, 12))}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      if (invitedRoom) joinExisting();
                      else startNewGame();
                    }
                  }}
                  placeholder="起个名字（1–12 字）"
                  maxLength={12}
                  autoComplete="nickname"
                />
              </div>

              <button
                type="button"
                className="btn btn-primary playhall-create-btn"
                onClick={startNewGame}
                disabled={busy !== null}
                title={cleanName ? undefined : "先填一个昵称再开始"}
              >
                {busy === "create"
                  ? "正在创建房间…"
                  : busy === "join"
                    ? "正在进入…"
                    : "创建新房间"}
              </button>

              <div className="lobby-divider" role="separator">
                <span>{invitedRoom ? `已填入好友房号 ${invitedRoom}` : "或加入好友房间"}</span>
              </div>

              <div className="playhall-join-box">
                <input
                  className="input input-mono lobby-join-input"
                  value={roomId}
                  onChange={(e) => setRoomId(normalizeRoomCode(e.target.value))}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") joinExisting();
                  }}
                  placeholder="输入房间号"
                  aria-label="房间号"
                  maxLength={6}
                  autoCapitalize="characters"
                  spellCheck={false}
                />
                <button
                  type="button"
                  className="btn btn-secondary playhall-join-btn"
                  onClick={joinExisting}
                  disabled={!cleanName || !normalizeRoomCode(roomId) || busy !== null}
                >
                  {busy === "join" ? "正在加入…" : "加入房间"}
                </button>
              </div>

              {error && (
                <p className="lobby-error" role="alert">
                  {error}
                </p>
              )}
            </section>

            <section className="playhall-online-card" aria-label="在线玩家">
              <OnlinePlayersPanel
                account={account}
                guestName={name}
                tagImages={tagImages}
                mode="lobby"
                onAccountUpdated={(acc) => setAccount(acc)}
                onRequireGuestName={(msg) => {
                  setError(msg);
                  nicknameInputRef.current?.focus();
                }}
                onInviteFromLobby={handleInviteFromLobby}
                busyInviteTarget={busyInviteTarget}
              />
            </section>
          </main>
        </div>
      ) : (
        <div className="lobby-home-page">
          <div className="lobby-art-bg" aria-hidden="true" />
          <div className="lobby-art-scrim" aria-hidden="true" />

          <header className="lobby-topbar lobby-topbar--right">
            {renderTopAccountBar()}
          </header>

          <main className="lobby-stage">
            <ScaleEmblem />
            <h1 className="lobby-hero-title">
              <span className="lobby-hero-title-text" data-text="光阴对弈">
                光阴对弈
              </span>
            </h1>
            <div className="lobby-subtitle">TIME GAMBIT</div>
            <p className="lobby-pitch">
              四个时代，八轮下注。用有限的精力，押出你的一生。
            </p>

            {canShowResume && stored && (
              <button
                type="button"
                className="lobby-resume-banner"
                onClick={resumeSession}
                disabled={busy !== null}
              >
                <div className="lobby-resume-banner-left">
                  <span className="lobby-resume-pill">{resumeMetaText}</span>
                  <strong>继续上次对局</strong>
                  <em>{stored.playerName}</em>
                </div>
                <div className="lobby-resume-banner-right">
                  <span className="lobby-resume-code">{stored.roomId}</span>
                  <span aria-hidden>→</span>
                </div>
              </button>
            )}

            <div className="lobby-quad-grid">
              <button
                type="button"
                className="lobby-quad-tile is-primary"
                onClick={() => navigateTo("play")}
              >
                <span className="lobby-quad-icon" aria-hidden>⚔️</span>
                <span className="lobby-quad-label">开始对弈</span>
              </button>

              <button
                type="button"
                className="lobby-quad-tile"
                onClick={() => openExhibition("exhibition")}
              >
                <span className="lobby-quad-icon" aria-hidden>🏛️</span>
                <span className="lobby-quad-label">个人展馆</span>
                {account && (
                  <span className="lobby-quad-badge">
                    {unlockedCount}/{TAG_CATALOG.length}
                  </span>
                )}
              </button>

              <button
                type="button"
                className="lobby-quad-tile"
                onClick={() => setTutorialOpen(true)}
              >
                <span className="lobby-quad-icon" aria-hidden>📖</span>
                <span className="lobby-quad-label">玩法教程</span>
              </button>

              <button
                type="button"
                className="lobby-quad-tile"
                onClick={() => setFeedbackOpen(true)}
              >
                <span className="lobby-quad-icon" aria-hidden>💬</span>
                <span className="lobby-quad-label">玩家评价</span>
                {feedbackSummary && feedbackSummary.count > 0 && (
                  <span className="lobby-quad-badge">
                    {feedbackSummary.count >= 3
                      ? `★ ${feedbackSummary.average.toFixed(1)}`
                      : `${feedbackSummary.count} 条`}
                  </span>
                )}
              </button>
            </div>

            {error && (
              <p className="lobby-error lobby-home-error" role="alert">
                {error}
              </p>
            )}
          </main>
        </div>
      )}

      <FeedbackWall
        open={feedbackOpen}
        onClose={() => setFeedbackOpen(false)}
        source="lobby"
      />
      <PlayerAuthModal
        open={authModalOpen}
        account={account}
        initialTab={authInitialTab}
        notice={authNotice}
        onClose={() => {
          setAuthModalOpen(false);
        }}
        onAuthenticated={(acc, mode) => {
          setAccount(acc);
          setName(acc.nickname);
          socket.emit("presenceSync", {
            playerAuthToken: getPlayerAuthToken() ?? undefined,
          });
          onAuthChanged?.();
          showToast(
            mode === "register"
              ? `🎉 注册成功！欢迎你，${acc.nickname}`
              : `👋 欢迎回来，${acc.nickname}`,
            "success"
          );
        }}
        onLoggedOut={() => {
          saveGuestOnlineVisible(false);
          setGuestDiscoverable(false);
          setAccount(null);
          socket.emit("presenceSync", {
            guestName: name.trim(),
            guestVisible: false,
          });
          onAuthChanged?.();
        }}
      />
      <ConfirmDialog
        open={logoutConfirmOpen}
        title="确认退出登录吗？"
        message="退出后将切回游客模式，再次记录战绩或佩戴招牌需要重新登录。"
        confirmText="确认退出"
        cancelText="暂不退出"
        danger
        onConfirm={confirmQuickLogout}
        onCancel={() => setLogoutConfirmOpen(false)}
      />
      <InlineToast toast={toast} onClose={clearToast} />
    </>
  );
};
