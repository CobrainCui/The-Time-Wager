import React, { useEffect, useMemo, useRef, useState } from "react";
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
  inMyRoom: boolean;
  equippedTag: EquippedTagView | null;
}

export interface OutgoingInviteItem {
  inviteId: string;
  targetPresenceId: string;
  targetName: string;
  roomId: string;
  expiresAt: number;
}

export interface BlockedPlayerItem {
  presenceId: string;
  name: string;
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
  mode?: "lobby" | "waiting";
  keepSubscribed?: boolean;
  inviteDisabledReason?: string | null;
  headerExtra?: React.ReactNode;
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
  mode = "lobby",
  keepSubscribed = false,
  inviteDisabledReason = null,
  headerExtra,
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
  const [outgoingInvites, setOutgoingInvites] = useState<OutgoingInviteItem[]>([]);
  const [blockedPlayers, setBlockedPlayers] = useState<BlockedPlayerItem[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [invitableOnly, setInvitableOnly] = useState(false);
  const [blockedExpanded, setBlockedExpanded] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [selectedTag, setSelectedTag] = useState<TagDetailSelection | null>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const hasAccountRef = useRef(Boolean(account));
  const latestGuestNameRef = useRef(guestName);
  const lastSyncKeyRef = useRef<string>("");

  useEffect(() => {
    hasAccountRef.current = Boolean(account);
    latestGuestNameRef.current = guestName;
  }, [account, guestName]);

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
    }, 3800);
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
      cooldowns?: Record<string, number>;
      outgoingInvites?: OutgoingInviteItem[];
      blockedPlayers?: BlockedPlayerItem[];
    }) => {
      if (Array.isArray(payload?.players)) {
        setPlayers(payload.players);
      }
      if (payload?.cooldowns && typeof payload.cooldowns === "object") {
        setCooldowns(payload.cooldowns);
      }
      if (Array.isArray(payload?.outgoingInvites)) {
        setOutgoingInvites(payload.outgoingInvites);
      }
      if (Array.isArray(payload?.blockedPlayers)) {
        setBlockedPlayers(payload.blockedPlayers);
      }
      if (!hasAccountRef.current && typeof payload?.selfVisible === "boolean") {
        setGuestVisible(payload.selfVisible);
        saveGuestOnlineVisible(payload.selfVisible);
      }
      setNowMs(Date.now());
    };
    const onPresenceError = (payload: { message?: string }) => {
      setToggleBusy(false);
      if (payload?.message) showNotice(payload.message);
    };
    const onInviteSent = (payload: {
      inviteId?: string;
      targetPresenceId?: string;
      targetName?: string;
      cooldownUntil?: number;
    }) => {
      if (payload?.targetPresenceId && typeof payload.cooldownUntil === "number") {
        setCooldowns((prev) => ({
          ...prev,
          [payload.targetPresenceId!]: payload.cooldownUntil!,
        }));
        setNowMs(Date.now());
      }
      showNotice(payload?.targetName ? `已向 ${payload.targetName} 发出邀请` : "邀请已发出");
    };
    const onInviteStatusUpdate = (payload: {
      inviteId?: string;
      status?: string;
      targetName?: string;
    }) => {
      if (payload?.inviteId) {
        setOutgoingInvites((prev) => prev.filter((item) => item.inviteId !== payload.inviteId));
      }
      const target = payload?.targetName || "对方";
      if (payload?.status === "accepted") {
        showNotice(`🎉 ${target} 已接受邀请加入房间`);
      } else if (payload?.status === "declined") {
        showNotice(`${target} 暂不方便加入`);
      } else if (payload?.status === "expired") {
        showNotice(`发给 ${target} 的邀请已超时`);
      } else if (payload?.status === "cancelled") {
        showNotice(`已撤回对 ${target} 的邀请`);
      }
    };
    const onInviteError = (payload: { message?: string }) => {
      if (payload?.message) showNotice(payload.message);
    };
    const onReconnect = () => {
      lastSyncKeyRef.current = "";
      const latestGuest = latestGuestNameRef.current.trim();
      const hasAcc = hasAccountRef.current;
      const guestOn = !hasAcc && loadGuestOnlineVisible() && Boolean(latestGuest);
      socket.emit("presenceSync", {
        playerAuthToken: getPlayerAuthToken() ?? undefined,
        guestName: latestGuest,
        ...(!hasAcc ? { guestVisible: guestOn } : {}),
        subscribe: true,
      });
      socket.emit("requestOnlinePlayers");
    };

    socket.on("connect", onReconnect);
    socket.on("onlinePlayersUpdate", onList);
    socket.on("presenceError", onPresenceError);
    socket.on("roomInviteSent", onInviteSent);
    socket.on("roomInviteStatusUpdate", onInviteStatusUpdate);
    socket.on("roomInviteError", onInviteError);

    socket.emit("requestOnlinePlayers");

    return () => {
      socket.off("connect", onReconnect);
      socket.off("onlinePlayersUpdate", onList);
      socket.off("presenceError", onPresenceError);
      socket.off("roomInviteSent", onInviteSent);
      socket.off("roomInviteStatusUpdate", onInviteStatusUpdate);
      socket.off("roomInviteError", onInviteError);
      if (!keepSubscribed) {
        socket.emit("unsubscribeOnlinePlayers");
      }
    };
  }, [keepSubscribed]);

  // 同步当前身份（登录或游客），游客输入昵称时 400ms 防抖避免每打一字就全服广播
  useEffect(() => {
    const cleanGuest = guestName.trim();
    const guestOn = !account && loadGuestOnlineVisible() && Boolean(cleanGuest);
    const syncKey = `${account?.id ?? ""}|${account?.onlineDiscoverable ? 1 : 0}|${cleanGuest}|${guestOn ? 1 : 0}`;
    if (syncKey === lastSyncKeyRef.current) return;

    const emitSync = () => {
      lastSyncKeyRef.current = syncKey;
      if (!account && guestOn && cleanGuest) {
        try {
          localStorage.setItem("gydd_nickname", cleanGuest);
        } catch {
          /* ignore */
        }
      }
      socket.emit("presenceSync", {
        playerAuthToken: getPlayerAuthToken() ?? undefined,
        guestName: cleanGuest,
        ...(!account ? { guestVisible: guestOn } : {}),
        subscribe: true,
      });
    };

    if (account) {
      emitSync();
      return;
    }

    const timer = window.setTimeout(emitSync, 400);
    return () => window.clearTimeout(timer);
  }, [account?.id, account?.onlineDiscoverable, guestName, account]);

  const hasTimerNeed =
    Object.values(cooldowns).some((t) => t > nowMs) ||
    outgoingInvites.some((inv) => inv.expiresAt > nowMs);
  useEffect(() => {
    if (!hasTimerNeed) return;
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
      setOutgoingInvites((prev) => {
        const next = prev.filter((inv) => inv.expiresAt > now);
        return next.length === prev.length ? prev : next;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [hasTimerNeed]);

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
    if (cleanGuest) {
      try {
        localStorage.setItem("gydd_nickname", cleanGuest);
      } catch {
        /* ignore */
      }
    }
    saveGuestOnlineVisible(next);
    setGuestVisible(next);
    lastSyncKeyRef.current = `||${cleanGuest}|${next ? 1 : 0}`;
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

  const handleCancelInvite = (inviteId: string) => {
    socket.emit("cancelRoomInvite", { inviteId });
  };

  const handleUnblock = (targetPresenceId: string) => {
    socket.emit("unblockInviteSender", { targetPresenceId });
  };

  const outgoingByTarget = useMemo(() => {
    const map = new Map<string, OutgoingInviteItem>();
    for (const inv of outgoingInvites) {
      if (inv.expiresAt > nowMs) {
        map.set(inv.targetPresenceId, inv);
      }
    }
    return map;
  }, [outgoingInvites, nowMs]);

  const filteredPlayers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return players.filter((p) => {
      if (invitableOnly && (p.status === "playing" || p.inMyRoom)) return false;
      if (q && !p.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [players, searchQuery, invitableOnly]);

  const invitableTotal = useMemo(
    () => players.filter((p) => p.status !== "playing" && !p.inMyRoom).length,
    [players]
  );

  return (
    <div className="online-panel">
      <div className="online-panel-head">
        <div className="online-panel-title-wrap">
          <h3 className="online-panel-title">在线玩家</h3>
          <span className="online-panel-count">
            {players.length} 人可见{invitableTotal > 0 ? ` · ${invitableTotal} 可邀` : ""}
          </span>
        </div>
        <div className="online-panel-head-actions">
          <button
            type="button"
            className="online-refresh-btn"
            onClick={() => socket.emit("requestOnlinePlayers")}
            title="刷新列表"
            aria-label="刷新在线玩家列表"
          >
            ↻ 刷新
          </button>
          {headerExtra}
        </div>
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

      {inviteDisabledReason && (
        <div className="online-notice" role="status">
          {inviteDisabledReason}
        </div>
      )}

      {notice && (
        <div className="online-notice" role="status">
          {notice}
        </div>
      )}

      {players.length > 0 && (
        <div className="online-filter-bar">
          {players.length >= 6 && (
            <input
              type="search"
              className="online-search-input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜昵称…"
              aria-label="搜索在线玩家"
            />
          )}
          <button
            type="button"
            className={`online-filter-chip${invitableOnly ? " is-active" : ""}`}
            onClick={() => setInvitableOnly((v) => !v)}
          >
            {invitableOnly ? "✓ 仅看可邀" : "只看可邀"}
          </button>
        </div>
      )}

      {players.length === 0 ? (
        <div className="online-empty">暂时没人公开在线</div>
      ) : filteredPlayers.length === 0 ? (
        <div className="online-empty">没有符合条件的在线玩家</div>
      ) : (
        <ul className="online-list">
          {filteredPlayers.map((p) => {
            const activeOutgoing = outgoingByTarget.get(p.presenceId);
            const until = cooldowns[p.presenceId] ?? 0;
            const remainSec = until > nowMs ? Math.ceil((until - nowMs) / 1000) : 0;
            const outgoingSec = activeOutgoing
              ? Math.max(0, Math.ceil((activeOutgoing.expiresAt - nowMs) / 1000))
              : 0;
            const isBusy = busyInviteTarget === p.presenceId;
            const disabled =
              Boolean(inviteDisabledReason) ||
              p.inMyRoom ||
              p.status === "playing" ||
              remainSec > 0 ||
              isBusy;

            let btnText = "邀请";
            if (p.inMyRoom) btnText = "同房中";
            else if (p.status === "playing") btnText = "对局中";
            else if (isBusy) btnText = "创建中…";
            else if (remainSec > 0) btnText = `冷却 ${remainSec}s`;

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

                {activeOutgoing ? (
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost online-cancel-btn"
                    onClick={() => handleCancelInvite(activeOutgoing.inviteId)}
                    title={`等待对方回应（剩 ${outgoingSec}s），点击撤回`}
                  >
                    撤回 {outgoingSec}s
                  </button>
                ) : (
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
                )}
              </li>
            );
          })}
        </ul>
      )}

      {blockedPlayers.length > 0 && (
        <div className="online-blocked-wrap">
          <button
            type="button"
            className="online-blocked-toggle"
            onClick={() => setBlockedExpanded((v) => !v)}
          >
            <span>本次已屏蔽 {blockedPlayers.length} 人</span>
            <span>{blockedExpanded ? "收起 ▲" : "管理 ▼"}</span>
          </button>
          {blockedExpanded && (
            <ul className="online-blocked-list">
              {blockedPlayers.map((b) => (
                <li key={b.presenceId} className="online-blocked-item">
                  <span>{b.name}</span>
                  <button
                    type="button"
                    className="online-unblock-btn"
                    onClick={() => handleUnblock(b.presenceId)}
                  >
                    解除屏蔽
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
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
