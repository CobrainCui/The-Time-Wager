import React, { useEffect, useRef, useState } from "react";
import { socket } from "../socket";
import type { EquippedTagView } from "../types";
import {
  getPlayerAuthToken,
  setOnlineDiscoverable,
  type PlayerAccount,
} from "../api/playerAuth";
import {
  PlayerTagBadge,
  TagDetailModal,
  toBadgeVisualInput,
  type TagDetailSelection,
} from "./PlayerTagBadge";

export interface OnlinePlayerItem {
  presenceId: string;
  name: string;
  isGuest: boolean;
  status: "idle" | "waiting" | "playing";
  roomId?: string;
  equippedTag: EquippedTagView | null;
}

const GUEST_VISIBLE_KEY = "gydd_guest_online_visible";

export function loadGuestOnlineVisible(): boolean {
  try {
    return sessionStorage.getItem(GUEST_VISIBLE_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveGuestOnlineVisible(visible: boolean): void {
  try {
    if (visible) {
      sessionStorage.setItem(GUEST_VISIBLE_KEY, "1");
    } else {
      sessionStorage.removeItem(GUEST_VISIBLE_KEY);
    }
  } catch {
    /* ignore */
  }
}

interface OnlinePlayersPanelProps {
  account: PlayerAccount | null;
  guestName: string;
  tagImages?: Record<string, number>;
  currentRoomId?: string;
  mode?: "lobby" | "waiting";
  onAccountUpdated?: (acc: PlayerAccount) => void;
  onRequireGuestName?: (msg: string) => void;
  onInviteFromLobby?: (targetPresenceId: string) => void;
  busyInviteTarget?: string | null;
}

const STATUS_TEXT: Record<OnlinePlayerItem["status"], string> = {
  idle: "空闲",
  waiting: "等开局",
  playing: "对局中",
};

export const OnlinePlayersPanel: React.FC<OnlinePlayersPanelProps> = ({
  account,
  guestName,
  tagImages = {},
  currentRoomId,
  mode = "lobby",
  onAccountUpdated,
  onRequireGuestName,
  onInviteFromLobby,
  busyInviteTarget = null,
}) => {
  const [players, setPlayers] = useState<OnlinePlayerItem[]>([]);
  const [guestVisible, setGuestVisible] = useState<boolean>(() => loadGuestOnlineVisible());
  const [toggleBusy, setToggleBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [cooldowns, setCooldowns] = useState<Record<string, number>>({});
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [selectedTag, setSelectedTag] = useState<TagDetailSelection | null>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const hasAccountRef = useRef(Boolean(account));
  useEffect(() => {
    hasAccountRef.current = Boolean(account);
  }, [account]);

  const selfVisible = account
    ? Boolean(account.onlineDiscoverable)
    : guestVisible && Boolean(guestName.trim());

  const showNotice = (msg: string) => {
    setNotice(msg);
    if (noticeTimerRef.current != null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setNotice(null);
      noticeTimerRef.current = null;
    }, 3500);
  };

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current != null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const onList = (payload: {
      players?: OnlinePlayerItem[];
      selfVisible?: boolean;
    }) => {
      if (Array.isArray(payload?.players)) {
        setPlayers(payload.players);
      }
      if (!hasAccountRef.current && typeof payload?.selfVisible === "boolean") {
        setGuestVisible(payload.selfVisible);
        saveGuestOnlineVisible(payload.selfVisible);
      }
    };
    const onPresenceError = (payload: { message?: string }) => {
      setToggleBusy(false);
      if (payload?.message) showNotice(payload.message);
    };
    const onInviteSent = (payload: {
      targetPresenceId?: string;
      cooldownUntil?: number;
    }) => {
      if (payload?.targetPresenceId && typeof payload.cooldownUntil === "number") {
        setCooldowns((prev) => ({
          ...prev,
          [payload.targetPresenceId!]: payload.cooldownUntil!,
        }));
        setNowMs(Date.now());
      }
      showNotice("邀请已发出");
    };
    const onInviteError = (payload: { message?: string }) => {
      if (payload?.message) showNotice(payload.message);
    };

    socket.on("onlinePlayersUpdate", onList);
    socket.on("presenceError", onPresenceError);
    socket.on("roomInviteSent", onInviteSent);
    socket.on("roomInviteError", onInviteError);

    socket.emit("requestOnlinePlayers");

    return () => {
      socket.off("onlinePlayersUpdate", onList);
      socket.off("presenceError", onPresenceError);
      socket.off("roomInviteSent", onInviteSent);
      socket.off("roomInviteError", onInviteError);
    };
  }, []);

  // 同步当前身份（登录或游客）与大厅昵称
  useEffect(() => {
    const cleanGuest = guestName.trim();
    const guestOn = !account && loadGuestOnlineVisible() && Boolean(cleanGuest);
    socket.emit("presenceSync", {
      playerAuthToken: getPlayerAuthToken() ?? undefined,
      guestName: cleanGuest,
      ...(!account ? { guestVisible: guestOn } : {}),
      subscribe: true,
    });
  }, [account?.id, account?.onlineDiscoverable, guestName, account]);

  const hasActiveCooldown = Object.values(cooldowns).some((t) => t > nowMs);
  useEffect(() => {
    if (!hasActiveCooldown) return;
    const id = window.setInterval(() => {
      const now = Date.now();
      setNowMs(now);
      setCooldowns((prev) => {
        let changed = false;
        const next: Record<string, number> = {};
        for (const [k, until] of Object.entries(prev)) {
          if (until > now) next[k] = until;
          else changed = true;
        }
        return changed ? next : prev;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [hasActiveCooldown]);

  const handleToggleVisibility = async () => {
    if (toggleBusy) return;
    const next = !selfVisible;

    if (account) {
      setToggleBusy(true);
      try {
        const updated = await setOnlineDiscoverable(next);
        onAccountUpdated?.(updated);
        socket.emit("presenceSync", {
          playerAuthToken: getPlayerAuthToken() ?? undefined,
          subscribe: true,
        });
      } catch (err) {
        showNotice(err instanceof Error ? err.message : "设置失败，请重试");
      } finally {
        setToggleBusy(false);
      }
      return;
    }

    const cleanGuest = guestName.trim();
    if (next && !cleanGuest) {
      onRequireGuestName?.("先填个昵称再开启");
      showNotice("先填个昵称才能开启");
      return;
    }
    saveGuestOnlineVisible(next);
    setGuestVisible(next);
    socket.emit("presenceSync", {
      guestName: cleanGuest,
      guestVisible: next,
      subscribe: true,
    });
  };

  const handleInvite = (target: OnlinePlayerItem) => {
    if (mode === "lobby" && onInviteFromLobby) {
      onInviteFromLobby(target.presenceId);
      return;
    }
    socket.emit("sendRoomInvite", { targetPresenceId: target.presenceId });
  };

  return (
    <div className="online-panel">
      <div className="online-panel-head">
        <div className="online-panel-title-wrap">
          <h3 className="online-panel-title">在线玩家</h3>
          <span className="online-panel-count">{players.length} 人可见</span>
        </div>
        <button
          type="button"
          className="online-refresh-btn"
          onClick={() => socket.emit("requestOnlinePlayers")}
          title="刷新列表"
          aria-label="刷新在线玩家列表"
        >
          ↻ 刷新
        </button>
      </div>

      <div className={`online-visibility-bar${selfVisible ? " is-on" : ""}`}>
        <div className="online-visibility-meta">
          <span className="online-visibility-dot" aria-hidden />
          <div>
            <strong>{selfVisible ? "公开在线" : "当前隐身"}</strong>
            <span>{selfVisible ? "别人可以邀你开局" : "开启后可被邀进局"}</span>
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={selfVisible}
          disabled={toggleBusy}
          className={`online-switch${selfVisible ? " is-on" : ""}`}
          onClick={() => void handleToggleVisibility()}
        >
          <span className="online-switch-thumb" />
        </button>
      </div>

      {notice && (
        <div className="online-notice" role="status">
          {notice}
        </div>
      )}

      {players.length === 0 ? (
        <div className="online-empty">暂时没人公开在线</div>
      ) : (
        <ul className="online-list">
          {players.map((p) => {
            const sameRoom = Boolean(
              currentRoomId && p.status === "waiting" && p.roomId === currentRoomId
            );
            const until = cooldowns[p.presenceId] ?? 0;
            const remainSec = until > nowMs ? Math.ceil((until - nowMs) / 1000) : 0;
            const isBusy = busyInviteTarget === p.presenceId;
            const disabled =
              sameRoom || p.status === "playing" || remainSec > 0 || isBusy;

            let btnText = "邀请";
            if (sameRoom) btnText = "同房中";
            else if (p.status === "playing") btnText = "对局中";
            else if (isBusy) btnText = "创建中…";
            else if (remainSec > 0) btnText = `已邀 ${remainSec}s`;

            return (
              <li key={p.presenceId} className="online-item">
                <div className="online-item-main">
                  <div className="online-item-top">
                    <span className="online-item-name">{p.name}</span>
                    <span
                      className={`online-role-badge ${
                        p.isGuest ? "is-guest" : "is-account"
                      }`}
                    >
                      {p.isGuest ? "游客" : "已登录"}
                    </span>
                    <span className={`online-status-pill is-${p.status}`}>
                      {STATUS_TEXT[p.status]}
                    </span>
                  </div>
                  {p.equippedTag && (
                    <div className="online-item-tag">
                      <PlayerTagBadge
                        tag={toBadgeVisualInput(p.equippedTag)}
                        tagImages={tagImages}
                        size="xs"
                        onClick={() =>
                          setSelectedTag({
                            id: p.equippedTag!.id,
                            ownerName: p.name,
                            tier: p.equippedTag!.tier,
                          })
                        }
                      />
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  className={`btn btn-sm ${
                    disabled ? "btn-secondary" : "btn-gold"
                  } online-invite-btn`}
                  disabled={disabled}
                  onClick={() => handleInvite(p)}
                >
                  {btnText}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <TagDetailModal
        selection={selectedTag}
        tagImages={tagImages}
        variant="brief"
        onClose={() => setSelectedTag(null)}
      />
    </div>
  );
};
