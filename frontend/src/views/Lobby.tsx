import React, { useEffect, useState } from "react";
import { socket } from "../socket";
import { clearGameSession, loadGameSession, saveGameSession } from "../gameSession";
import { LobbyTutorial } from "./LobbyTutorial";
import { RuleAgentChat } from "../components/ruleAgent/RuleAgentChat";
import { FeedbackWall } from "../components/feedback/FeedbackWall";
import { PlayerAuthModal } from "../components/PlayerAuthModal";
import { PlayerExhibitionModal, type ExhibitionTab } from "../components/PlayerExhibitionModal";
import { PlayerTagBadge, toBadgeVisualInput } from "../components/PlayerTagBadge";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { InlineToast, useInlineToast } from "../components/InlineToast";
import {
  clearPlayerAuthToken,
  fetchCurrentPlayer,
  getPlayerAuthToken,
  type PlayerAccount,
} from "../api/playerAuth";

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

interface Props {
  /** 预留：大厅不再依赖对局状态 */
  game?: unknown;
  tagImages?: Record<string, number>;
}

/**
 * 首页（进入房间之前）。
 * 设计取舍：一名新玩家打开网页时只需要回答一个问题——「叫什么名字」，
 * 然后点一个按钮就能开局。房号 / 人数 / 难度全部后置。
 */
export const Lobby: React.FC<Props> = ({ tagImages = {} }) => {
  const stored = loadGameSession();
  const invitedRoom = normalizeRoomCode(
    new URLSearchParams(window.location.search).get("room") || ""
  );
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
  const [openHistoryAfterAuth, setOpenHistoryAfterAuth] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [exhibitionTab, setExhibitionTab] = useState<ExhibitionTab>("exhibition");
  const [hasStoredSession, setHasStoredSession] = useState(() => Boolean(stored));
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const { toast, showToast, clearToast } = useInlineToast(3800);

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
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const clearBusy = () => setBusy(null);
    socket.on("playerJoined", clearBusy);
    socket.on("deviceClaimPending", clearBusy);
    socket.on("error", clearBusy);
    return () => {
      socket.off("playerJoined", clearBusy);
      socket.off("deviceClaimPending", clearBusy);
      socket.off("error", clearBusy);
    };
  }, []);

  useEffect(() => {
    const onError = (msg: string) => setError(String(msg || "加入失败，请重试"));
    socket.on("error", onError);
    return () => {
      socket.off("error", onError);
    };
  }, []);

  const cleanName = name.trim();

  const joinRoom = (targetRoom: string, playerName = cleanName) => {
    const room = normalizeRoomCode(targetRoom);
    if (!room || !playerName) return;
    setError(null);
    saveNickname(playerName);
    saveGameSession(room, playerName);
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
    });
  };

  /** 主操作：向服务端要一个未占用的房号，然后直接进房 */
  const startNewGame = () => {
    if (!cleanName) {
      setError("先填一个昵称，其他玩家会用它称呼你");
      return;
    }
    setBusy("create");
    setError(null);
    const onCode = (payload: { roomId?: string }) => {
      socket.off("roomCode", onCode);
      if (!payload?.roomId) {
        setBusy(null);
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
      setBusy((b) => (b === "create" ? null : b));
    }, 6000);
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
    if (!stored) return;
    setBusy("join");
    setName(stored.playerName);
    setRoomId(stored.roomId);
    joinRoom(stored.roomId, stored.playerName);
  };

  const clearLocalSession = () => {
    clearGameSession();
    setHasStoredSession(false);
    setRoomId("");
    setError(null);
  };

  const openLoginModal = (tab: "login" | "register" = "login", notice: string | null = null, thenHistory = false) => {
    setAuthInitialTab(tab);
    setAuthNotice(notice);
    setOpenHistoryAfterAuth(thenHistory);
    setAuthModalOpen(true);
  };

  const openExhibition = (tab: ExhibitionTab = "exhibition") => {
    if (!account) {
      openLoginModal("login", "登录后即可开启个人展馆、查看历史战绩与佩戴招牌称号", true);
      return;
    }
    setExhibitionTab(tab);
    setHistoryOpen(true);
  };

  const handleOpenHistory = () => openExhibition("exhibition");

  const handleQuickLogout = () => {
    setLogoutConfirmOpen(true);
  };

  const confirmQuickLogout = () => {
    setLogoutConfirmOpen(false);
    clearPlayerAuthToken();
    setAccount(null);
    showToast("已退出登录，当前为游客模式", "info");
  };

  return (
    <>
      {tutorialOpen && <LobbyTutorial playerName={name} onClose={() => setTutorialOpen(false)} />}
      <div className="lobby-page">
        <div className="lobby-glow" aria-hidden />
        <main className="lobby-shell">
          <section className="lobby-hero">
            <div className="lobby-eyebrow">多人实时决策桌游</div>
            <h1 className="lobby-title">光阴对弈</h1>
            <div className="lobby-subtitle">TIME GAMBIT</div>
            <p className="lobby-pitch">
              四个时代，八轮下注。
              <br />
              用有限的精力，押出你的一生。
            </p>
            <ul className="lobby-points">
              <li>
                <span className="lobby-point-icon" aria-hidden>🤖</span>
                <span>
                  <strong>可单人，也可多人联机</strong>
                  <em>默认等待朋友进房，也可在准备界面一键补齐 AI 陪玩。</em>
                </span>
              </li>
              <li>
                <span className="lobby-point-icon" aria-hidden>👥</span>
                <span>
                  <strong>4–6 人灵活开局</strong>
                  <em>进房后左上角复制房间号或邀请链接，4/5/6 人局均已自动平衡。</em>
                </span>
              </li>
              <li>
                <span className="lobby-point-icon" aria-hidden>⏱</span>
                <span>
                  <strong>约 30 分钟一局</strong>
                  <em>每轮只需拖动分配精力，其余交给系统推进。</em>
                </span>
              </li>
            </ul>
            <button type="button" className="lobby-tutorial-link" onClick={() => setTutorialOpen(true)}>
              📖 3 分钟看懂怎么玩
            </button>
          </section>

          <section className="lobby-card">
            <div className="lobby-account-bar">
              {account ? (
                <>
                  <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap", minWidth: 0 }}>
                    <button
                      type="button"
                      className="lobby-account-pill"
                      onClick={() => openExhibition("settings")}
                      title="管理账号与修改默认昵称/密码"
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
                  </div>
                  <div className="lobby-account-actions">
                    <button
                      type="button"
                      className="lobby-account-btn lobby-account-btn--history"
                      onClick={handleOpenHistory}
                    >
                      🏛️ 个人展馆
                    </button>
                    <button
                      type="button"
                      className="lobby-account-btn lobby-account-btn--logout"
                      onClick={handleQuickLogout}
                    >
                      退出
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <span className="lobby-guest-badge">游客模式（可直接开局）</span>
                  <div className="lobby-account-actions">
                    <button
                      type="button"
                      className="lobby-account-btn lobby-account-btn--primary"
                      onClick={() => openLoginModal("login", null, false)}
                    >
                      玩家登录 / 注册
                    </button>
                    <button
                      type="button"
                      className="lobby-account-btn lobby-account-btn--history"
                      onClick={handleOpenHistory}
                    >
                      🏛️ 个人展馆
                    </button>
                  </div>
                </>
              )}
            </div>

            <label className="lobby-field">
              <span>{account ? "本局昵称（可修改为临时昵称）" : "你的昵称"}</span>
              <input
                className="input"
                value={name}
                onChange={(e) => setName(e.target.value.slice(0, 12))}
                onKeyDown={(e) => {
                  if (e.key === "Enter") startNewGame();
                }}
                placeholder="例如：阿弈"
                aria-label="昵称"
                maxLength={12}
                autoComplete="nickname"
              />
            </label>

            {hasStoredSession && stored && (
              <button type="button" className="lobby-resume" onClick={resumeSession} disabled={busy !== null}>
                <span>继续上次对局</span>
                <span className="lobby-resume-code">{stored.roomId}</span>
              </button>
            )}

            <button
              type="button"
              className="btn btn-primary lobby-primary"
              onClick={startNewGame}
              disabled={busy !== null}
              title={cleanName ? undefined : "先填一个昵称再开始"}
            >
              {busy === "create" ? "正在创建房间…" : busy === "join" ? "正在进入…" : "开始一局"}
            </button>
            <p className="lobby-hint">
              可单人开局，也可邀朋友联机同房；进房后，所有人均可在准备界面左上角查看房间号或一键分享邀请。
            </p>

            <div className="lobby-divider" role="separator">
              <span>或加入朋友的房间</span>
            </div>

            <div className="lobby-join-row">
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
                className="btn btn-secondary lobby-join-btn"
                onClick={joinExisting}
                disabled={!cleanName || !roomId || busy !== null}
                title={
                  !cleanName
                    ? "请先在上方填写昵称"
                    : !roomId
                      ? "请输入 4–6 位房间号"
                      : "加入该房间"
                }
              >
                加入房间
              </button>
            </div>
            {(!cleanName || !normalizeRoomCode(roomId)) && (
              <p className="lobby-join-hint">
                {!cleanName
                  ? "💡 请先在上方输入你的昵称，即可开局或加入房间"
                  : "输入朋友发来的房间号后，即可点击右侧「加入房间」"}
              </p>
            )}

            {error && (
              <p className="lobby-error" role="alert">
                {error}
              </p>
            )}

            <div className="lobby-footer-links">
              <button type="button" onClick={() => setTutorialOpen(true)}>
                玩法说明
              </button>
              <span aria-hidden>·</span>
              <button type="button" onClick={() => setFeedbackOpen(true)}>
                玩家评价
              </button>
              {hasStoredSession && (
                <>
                  <span aria-hidden>·</span>
                  <button type="button" onClick={clearLocalSession}>
                    清除本机记录
                  </button>
                </>
              )}
            </div>
          </section>
        </main>
        <p className="lobby-footnote">无需下载 · 手机与电脑都能玩 · 无需主持人</p>
      </div>
      <RuleAgentChat />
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
          setOpenHistoryAfterAuth(false);
        }}
        onAuthenticated={(acc, mode) => {
          setAccount(acc);
          setName(acc.nickname);
          showToast(
            mode === "register"
              ? `🎉 注册成功！欢迎你，${acc.nickname}`
              : `👋 欢迎回来，${acc.nickname}`,
            "success"
          );
          if (openHistoryAfterAuth) {
            setOpenHistoryAfterAuth(false);
            setHistoryOpen(true);
          }
        }}
        onLoggedOut={() => {
          setAccount(null);
        }}
      />
      <PlayerExhibitionModal
        open={historyOpen}
        account={account}
        tagImages={tagImages}
        initialTab={exhibitionTab}
        onAccountUpdated={(acc) => {
          setAccount(acc);
          setName((prev) => (prev.trim() ? prev : acc.nickname));
        }}
        onLoggedOut={() => setAccount(null)}
        onClose={() => setHistoryOpen(false)}
      />
      <ConfirmDialog
        open={logoutConfirmOpen}
        title="确认退出登录吗？"
        message="退出后将切回游客模式，再次打开个人展馆或记录个人战绩需要重新登录。"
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
