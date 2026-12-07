import React, { useEffect, useState } from "react";
import {
  changePlayerPassword,
  clearPlayerAuthToken,
  fetchCurrentPlayerProfile,
  fetchMySessionReplay,
  fetchMySessions,
  setEquippedTag,
  updatePlayerNickname,
  type AccountMatchStats,
  type PlayerAccount,
  type PlayerHistorySessionItem,
} from "../api/playerAuth";
import {
  FUN_TAGS,
  SERIOUS_TAGS,
  TAG_CATALOG,
  computeFunTagTier,
  nextTierThreshold,
  resolveTagDisplayName,
  tierLabel,
  type TagDefinition,
} from "../config/tagCatalog";
import {
  PlayerTagBadge,
  TagDetailModal,
  TagIconArtwork,
  toBadgeVisualInput,
  type TagDetailSelection,
} from "./PlayerTagBadge";
import { SessionReplayView } from "./replay/SessionReplayView";
import type { SessionReplayReport } from "./replay/replayTypes";
import { PasswordInput } from "./PasswordInput";
import { ConfirmDialog } from "./ConfirmDialog";

export type ExhibitionTab = "exhibition" | "history" | "settings";

interface Props {
  open: boolean;
  account: PlayerAccount | null;
  tagImages?: Record<string, number>;
  initialTab?: ExhibitionTab;
  onAccountUpdated: (account: PlayerAccount) => void;
  onLoggedOut: () => void;
  onClose: () => void;
}

function formatDateTime(ts: number): string {
  return new Date(ts).toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatMode(item: PlayerHistorySessionItem): string {
  if (item.aiPlayerCount === 0) return `${item.humanPlayerCount} 名真人`;
  if (item.humanPlayerCount <= 1) return `单人 + ${item.aiPlayerCount} AI`;
  return `${item.humanPlayerCount} 真人 + ${item.aiPlayerCount} AI`;
}

const PlayerExhibitionModalBody: React.FC<{
  account: PlayerAccount;
  tagImages?: Record<string, number>;
  initialTab: ExhibitionTab;
  onAccountUpdated: (account: PlayerAccount) => void;
  onLoggedOut: () => void;
  onClose: () => void;
}> = ({ account, tagImages, initialTab, onAccountUpdated, onLoggedOut, onClose }) => {
  const [activeTab, setActiveTab] = useState<ExhibitionTab>(initialTab);
  const [stats, setStats] = useState<AccountMatchStats | null>(null);
  const [sessions, setSessions] = useState<PlayerHistorySessionItem[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [equipBusyId, setEquipBusyId] = useState<string | null>(null);
  const [selectedTag, setSelectedTag] = useState<TagDetailSelection | null>(null);

  const [activeReplay, setActiveReplay] = useState<{
    sessionId: string;
    report: SessionReplayReport;
  } | null>(null);
  const [loadingReplayId, setLoadingReplayId] = useState<string | null>(null);

  // Settings tab state
  const [nicknameInput, setNicknameInput] = useState(account.nickname);
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileFeedback, setProfileFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [pwdSaving, setPwdSaving] = useState(false);
  const [pwdFeedback, setPwdFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchCurrentPlayerProfile()
      .then((res) => {
        if (cancelled || !res) return;
        setStats(res.stats);
        onAccountUpdated(res.account);
      })
      .catch(() => {
        /* ignore profile refresh error */
      });
    fetchMySessions()
      .then((list) => {
        if (!cancelled) setSessions(list);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "读取历史记录失败");
      })
      .finally(() => {
        if (!cancelled) setSessionsLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (logoutConfirmOpen) setLogoutConfirmOpen(false);
      else if (selectedTag) setSelectedTag(null);
      else if (activeReplay) setActiveReplay(null);
      else onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [logoutConfirmOpen, selectedTag, activeReplay, onClose]);

  const handleToggleEquip = async (tagId: string) => {
    if (equipBusyId) return;
    setError(null);
    setEquipBusyId(tagId);
    try {
      const nextId = account.equippedTagId === tagId ? null : tagId;
      const updated = await setEquippedTag(nextId);
      onAccountUpdated(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "切换佩戴招牌失败");
    } finally {
      setEquipBusyId(null);
    }
  };

  const openReplay = async (item: PlayerHistorySessionItem) => {
    setError(null);
    setLoadingReplayId(item.sessionId);
    try {
      const data = await fetchMySessionReplay(item.sessionId);
      setActiveReplay({ sessionId: item.sessionId, report: data.replay });
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载复盘失败");
    } finally {
      setLoadingReplayId(null);
    }
  };

  const handleSaveNickname = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileFeedback(null);
    setProfileSaving(true);
    try {
      const updated = await updatePlayerNickname(nicknameInput.trim());
      onAccountUpdated(updated);
      setProfileFeedback({ type: "ok", text: "默认昵称已更新" });
    } catch (err) {
      setProfileFeedback({
        type: "err",
        text: err instanceof Error ? err.message : "保存失败",
      });
    } finally {
      setProfileSaving(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwdFeedback(null);
    if (newPassword !== confirmPassword) {
      setPwdFeedback({ type: "err", text: "两次输入的新密码不一致" });
      return;
    }
    setPwdSaving(true);
    try {
      const updated = await changePlayerPassword({ currentPassword, newPassword });
      onAccountUpdated(updated);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPwdFeedback({ type: "ok", text: "密码已修改，本设备登录状态已同步续期" });
    } catch (err) {
      setPwdFeedback({
        type: "err",
        text: err instanceof Error ? err.message : "修改密码失败",
      });
    } finally {
      setPwdSaving(false);
    }
  };

  if (activeReplay) {
    return (
      <div className="player-history-replay-overlay" role="dialog" aria-modal="true" aria-label="对局复盘">
        <SessionReplayView
          report={activeReplay.report}
          audience="player"
          backLabel="返回个人展馆"
          onBack={() => setActiveReplay(null)}
        />
      </div>
    );
  }

  const tagCounts = account.tagCounts ?? {};
  const unlockedCount = TAG_CATALOG.filter((t) => (tagCounts[t.id] ?? 0) > 0).length;

  const renderTagCard = (def: TagDefinition) => {
    const count = tagCounts[def.id] ?? 0;
    const unlocked = count > 0;
    const tier: 1 | 2 | 3 = def.category === "fun" && unlocked ? computeFunTagTier(count) : 1;
    const displayName = resolveTagDisplayName(def, tier);
    const nextReq = def.category === "fun" ? nextTierThreshold(count) : null;
    const isEquipped = account.equippedTagId === def.id;

    return (
      <div
        key={def.id}
        style={{
          background: unlocked
            ? `linear-gradient(145deg, ${def.color}1a, rgba(15, 23, 42, 0.85))`
            : "rgba(15, 23, 42, 0.45)",
          border: isEquipped
            ? `1.5px solid ${def.color}`
            : `1px solid ${unlocked ? `${def.color}55` : "rgba(255, 255, 255, 0.08)"}`,
          borderRadius: def.category === "serious" ? "0.65rem" : "1.05rem",
          padding: "0.75rem",
          display: "flex",
          flexDirection: "column",
          gap: "0.55rem",
          position: "relative",
        }}
      >
        <button
          type="button"
          onClick={() =>
            setSelectedTag({
              id: def.id,
              ownerName: account.nickname,
              accountCount: count,
            })
          }
          style={{
            display: "flex",
            alignItems: "center",
            gap: "0.65rem",
            background: "transparent",
            border: "none",
            padding: 0,
            textAlign: "left",
            cursor: "pointer",
            color: "inherit",
            width: "100%",
          }}
        >
          <TagIconArtwork
            tag={{
              id: def.id,
              category: def.category,
              displayName,
              color: def.color,
              icon: def.icon,
            }}
            tagImages={tagImages}
            boxSize={44}
            locked={!unlocked}
          />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: "flex", alignItems: "center", gap: "0.35rem", flexWrap: "wrap" }}>
              <strong
                style={{
                  fontSize: "0.9rem",
                  color: unlocked ? "#f8fafc" : "var(--color-text-muted)",
                }}
              >
                {displayName}
              </strong>
              {unlocked && def.category === "fun" && (
                <span
                  style={{
                    fontSize: "0.66rem",
                    padding: "0.06rem 0.36rem",
                    borderRadius: "999px",
                    background: `${def.color}28`,
                    color: def.color,
                    fontWeight: 700,
                  }}
                >
                  {tierLabel(tier)}
                </span>
              )}
            </div>
            <div style={{ fontSize: "0.72rem", color: "var(--color-text-muted)", marginTop: "0.18rem" }}>
              {unlocked
                ? def.category === "fun" && nextReq
                  ? `已获 ${count} 次 · 距${nextReq === 3 ? "二阶" : "三阶"} ${count}/${nextReq}`
                  : `已获 ${count} 次${def.category === "fun" ? "（满阶）" : ""}`
                : "尚未解锁"}
            </div>
          </div>
        </button>

        <div
          style={{
            fontSize: "0.74rem",
            color: unlocked ? "var(--color-text-secondary)" : "var(--color-text-muted)",
            lineHeight: 1.45,
          }}
        >
          {unlocked ? def.blurb : `解锁条件：${def.conditionSummary}`}
        </div>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: "auto", paddingTop: "0.25rem", gap: "0.45rem" }}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            style={{ fontSize: "0.82rem", padding: "0.3rem 0.65rem" }}
            onClick={() =>
              setSelectedTag({
                id: def.id,
                ownerName: account.nickname,
                accountCount: count,
              })
            }
          >
            查看详情
          </button>
          {unlocked ? (
            <button
              type="button"
              className={`btn btn-sm ${isEquipped ? "btn-primary" : "btn-ghost"}`}
              style={{ fontSize: "0.82rem", padding: "0.3rem 0.72rem" }}
              disabled={equipBusyId === def.id}
              onClick={() => void handleToggleEquip(def.id)}
            >
              {equipBusyId === def.id ? "保存中…" : isEquipped ? "★ 已佩戴招牌" : "设为招牌"}
            </button>
          ) : (
            <span style={{ fontSize: "0.8rem", color: "var(--color-text-muted)" }}>🔒 待解锁</span>
          )}
        </div>
      </div>
    );
  };

  return (
    <div
      className="modal-overlay player-auth-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="个人展馆"
      onClick={onClose}
    >
      <div
        className="modal-box player-auth-modal player-history-modal"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: "840px", maxHeight: "90vh", display: "flex", flexDirection: "column" }}
      >
        <div className="player-auth-head">
          <div className="player-auth-title-row">
            <span className="player-auth-badge">🏛️ 个人展馆</span>
            <h3>
              {account.nickname} <em>@{account.username}</em>
            </h3>
          </div>
          <button
            type="button"
            className="modal-close-btn"
            onClick={onClose}
            aria-label="关闭"
          >
            ✕
          </button>
        </div>

        {/* 个人名片与招牌摘要 */}
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "0.75rem",
            padding: "0.85rem 1rem",
            borderRadius: "0.85rem",
            background: "rgba(15, 23, 42, 0.65)",
            border: "1px solid var(--color-border)",
            marginBottom: "0.85rem",
          }}
        >
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.75rem 1.25rem", fontSize: "0.9rem", color: "var(--color-text-secondary)" }}>
            <span>
              对局数：<strong style={{ color: "#fff" }}>{stats?.totalGames ?? sessions.length}</strong>
            </span>
            <span>
              首富次数：<strong style={{ color: "#fbbf24" }}>{stats?.wins ?? 0}</strong>
            </span>
            <span>
              前排上榜：<strong style={{ color: "#34d399" }}>{stats?.topFinishes ?? 0}</strong>
            </span>
            <span>
              单局最高财富：<strong style={{ color: "#38bdf8" }}>{stats?.bestWealth ?? "—"}</strong>
            </span>
            <span>
              已收集称号：<strong style={{ color: "#c084fc" }}>{unlockedCount} / {TAG_CATALOG.length}</strong>
            </span>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", fontSize: "0.86rem" }}>
            <span style={{ color: "var(--color-text-muted)" }}>佩戴招牌：</span>
            {account.equippedTag ? (
              <PlayerTagBadge
                tag={toBadgeVisualInput(account.equippedTag)}
                tagImages={tagImages}
                size="sm"
                onClick={() => void handleToggleEquip(account.equippedTag!.id)}
                title="点击卸下当前佩戴的招牌称号"
              />
            ) : (
              <span style={{ color: "var(--color-text-secondary)" }}>未佩戴（解锁后可点「设为招牌」）</span>
            )}
          </div>
        </div>

        {/* 展馆三标签页 */}
        <div className="player-auth-tabs player-auth-tabs--three" role="tablist" style={{ marginBottom: "0.9rem" }}>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "exhibition"}
            className={activeTab === "exhibition" ? "is-active" : ""}
            onClick={() => setActiveTab("exhibition")}
          >
            🏛️ 荣誉展馆 ({unlockedCount}/{TAG_CATALOG.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "history"}
            className={activeTab === "history" ? "is-active" : ""}
            onClick={() => setActiveTab("history")}
          >
            📜 历史场次 ({sessions.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "settings"}
            className={activeTab === "settings" ? "is-active" : ""}
            onClick={() => setActiveTab("settings")}
          >
            ⚙️ 账号设置
          </button>
        </div>

        {error && <div className="player-auth-error">{error}</div>}

        <div style={{ flex: 1, overflowY: "auto", paddingRight: "0.2rem" }}>
          {activeTab === "exhibition" && (
            <div style={{ display: "flex", flexDirection: "column", gap: "1.25rem", paddingBottom: "0.5rem" }}>
              {unlockedCount === 0 && (
                <div className="player-auth-notice" style={{ marginBottom: 0 }}>
                  ✨ 新账号刚起步！只要登录状态下打完第一局，系统就会自动为你颁发专属称号，解锁后可设为「招牌」在全房间展示。
                </div>
              )}
              <div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: "0.65rem", flexWrap: "wrap", gap: "0.4rem" }}>
                  <h4 style={{ margin: 0, fontSize: "1.02rem", color: "#93c5fd" }}>
                    认真策略称号（6 枚 · 方形荣耀徽章）
                  </h4>
                  <span style={{ fontSize: "0.82rem", color: "var(--color-text-muted)" }}>
                    单局按最高顺位至多颁发 1 枚
                  </span>
                </div>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fill, minmax(225px, 1fr))",
                    gap: "0.7rem",
                  }}
                >
                  {SERIOUS_TAGS.map(renderTagCard)}
                </div>
              </div>

              <div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: "0.65rem", flexWrap: "wrap", gap: "0.4rem" }}>
                  <h4 style={{ margin: 0, fontSize: "1.02rem", color: "#f9a8d4" }}>
                    娱乐整活称号（15 枚 · 圆角进化徽章）
                  </h4>
                  <span style={{ fontSize: "0.82rem", color: "var(--color-text-muted)" }}>
                    累计获颁 1 / 3 / 6 次升至一阶 / 二阶 / 三阶
                  </span>
                </div>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fill, minmax(225px, 1fr))",
                    gap: "0.7rem",
                  }}
                >
                  {FUN_TAGS.map(renderTagCard)}
                </div>
              </div>
            </div>
          )}

          {activeTab === "history" && (
            <div className="player-history-body" style={{ overflowY: "visible" }}>
              {sessionsLoading ? (
                <div className="player-history-empty">正在加载你参与过的场次…</div>
              ) : sessions.length === 0 ? (
                <div className="player-history-empty">
                  <p style={{ fontSize: "1.05rem", fontWeight: 700, color: "var(--color-text-primary)", marginBottom: "0.45rem" }}>
                    你当前账号下还没有已归档的完整对局
                  </p>
                  <p style={{ color: "var(--color-text-secondary)", marginBottom: "1.2rem" }}>
                    登录后开局打完第 8 轮，系统会自动把每一局战绩、复盘与称号存入这里。
                  </p>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={onClose}
                  >
                    回到大厅，开启第一局
                  </button>
                </div>
              ) : (
                <ul className="player-history-list">
                  {sessions.map((item) => (
                    <li key={item.sessionId} className="player-history-card">
                      <div className="player-history-card-head">
                        <div>
                          <strong>{item.communityName}</strong>
                          <span>房间 {item.roomId}</span>
                        </div>
                        <time>{formatDateTime(item.completedAt)}</time>
                      </div>
                      <div className="player-history-card-body">
                        <span>身份：<strong>{item.myNameInGame}</strong></span>
                        <span>名次：<strong>第 {item.myRank ?? "—"} / {item.playerCount} 名</strong></span>
                        <span>财富：<strong>{item.myWealth}</strong></span>
                        <span>对局：{formatMode(item)}</span>
                        {item.myFatePersona && <span>人格：{item.myFatePersona}</span>}
                        {item.eraTheme && <span>时代：{item.eraTheme}</span>}
                      </div>
                      {item.myMatchTags && item.myMatchTags.length > 0 && (
                        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem", marginTop: "0.15rem" }}>
                          {item.myMatchTags.map((t) => (
                            <PlayerTagBadge
                              key={t.id}
                              tag={toBadgeVisualInput(t)}
                              tagImages={tagImages}
                              size="xs"
                              onClick={() =>
                                setSelectedTag({
                                  id: t.id,
                                  ownerName: item.myNameInGame,
                                  awarded: t,
                                  accountCount: tagCounts[t.id] ?? 1,
                                })
                              }
                            />
                          ))}
                        </div>
                      )}
                      <div className="player-history-card-foot">
                        <span className="player-history-top-player">
                          本局首富：{item.topPlayer.name}（{item.topPlayer.wealth}）
                        </span>
                        {item.hasSnapshot ? (
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            disabled={loadingReplayId === item.sessionId}
                            onClick={() => void openReplay(item)}
                          >
                            {loadingReplayId === item.sessionId ? "正在加载复盘…" : "查看复盘"}
                          </button>
                        ) : (
                          <span className="player-history-no-snapshot">无完整快照</span>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {activeTab === "settings" && (
            <div style={{ display: "flex", flexDirection: "column", gap: "1.1rem", paddingBottom: "0.5rem" }}>
              <form className="player-auth-form" onSubmit={(e) => void handleSaveNickname(e)}>
                <div style={{ fontSize: "0.96rem", fontWeight: 700, color: "#faf4e1" }}>修改默认昵称</div>
                <label className="player-auth-field">
                  <span>新默认昵称</span>
                  <input
                    type="text"
                    className="input"
                    value={nicknameInput}
                    maxLength={12}
                    placeholder="1–12 个字"
                    onChange={(e) => setNicknameInput(e.target.value)}
                  />
                </label>
                {profileFeedback && (
                  <div className={profileFeedback.type === "ok" ? "player-auth-success" : "player-auth-error"}>
                    {profileFeedback.text}
                  </div>
                )}
                <button type="submit" className="btn btn-primary btn-sm" style={{ alignSelf: "flex-start" }} disabled={profileSaving}>
                  {profileSaving ? "保存中…" : "保存默认昵称"}
                </button>
              </form>

              <div className="player-auth-divider" />

              <form className="player-auth-form" onSubmit={(e) => void handleChangePassword(e)}>
                <div style={{ fontSize: "0.96rem", fontWeight: 700, color: "#faf4e1" }}>修改登录密码</div>
                <label className="player-auth-field">
                  <span>当前密码</span>
                  <PasswordInput
                    value={currentPassword}
                    autoComplete="current-password"
                    placeholder="输入当前使用的密码"
                    onChange={(e) => setCurrentPassword(e.target.value)}
                  />
                </label>
                <label className="player-auth-field">
                  <span>新密码</span>
                  <PasswordInput
                    value={newPassword}
                    autoComplete="new-password"
                    placeholder="至少 6 位"
                    onChange={(e) => setNewPassword(e.target.value)}
                  />
                  {newPassword.length > 0 && newPassword.length < 6 && (
                    <em className="player-field-hint player-field-hint--warn">
                      还差 {6 - newPassword.length} 位（至少 6 位）
                    </em>
                  )}
                </label>
                <label className="player-auth-field">
                  <span>确认新密码</span>
                  <PasswordInput
                    value={confirmPassword}
                    autoComplete="new-password"
                    placeholder="再输入一遍新密码"
                    onChange={(e) => setConfirmPassword(e.target.value)}
                  />
                  {confirmPassword.length > 0 && (
                    <em className={`player-field-hint ${newPassword === confirmPassword ? "player-field-hint--ok" : "player-field-hint--warn"}`}>
                      {newPassword === confirmPassword ? "✓ 两次新密码一致" : "两次输入的新密码不一致"}
                    </em>
                  )}
                </label>
                {pwdFeedback && (
                  <div className={pwdFeedback.type === "ok" ? "player-auth-success" : "player-auth-error"}>
                    {pwdFeedback.text}
                  </div>
                )}
                <button type="submit" className="btn btn-secondary btn-sm" style={{ alignSelf: "flex-start" }} disabled={pwdSaving}>
                  {pwdSaving ? "修改中…" : "确认修改密码"}
                </button>
              </form>

              <div className="player-auth-divider" />
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" }}>
                <span style={{ fontSize: "0.86rem", color: "var(--color-text-secondary)" }}>
                  退出后可继续以游客身份游玩
                </span>
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={() => setLogoutConfirmOpen(true)}
                >
                  退出登录
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      <TagDetailModal
        selection={selectedTag}
        tagImages={tagImages}
        isEquipped={selectedTag ? account.equippedTagId === selectedTag.id : false}
        equipBusy={selectedTag ? equipBusyId === selectedTag.id : false}
        onToggleEquip={(tagId) => void handleToggleEquip(tagId)}
        onClose={() => setSelectedTag(null)}
      />

      <ConfirmDialog
        open={logoutConfirmOpen}
        title="确认退出登录吗？"
        message="退出后将切回游客身份，想再次打开个人展馆或保存战绩需要重新登录。"
        confirmText="确认退出"
        cancelText="暂不退出"
        danger
        onConfirm={() => {
          setLogoutConfirmOpen(false);
          clearPlayerAuthToken();
          onLoggedOut();
          onClose();
        }}
        onCancel={() => setLogoutConfirmOpen(false)}
      />
    </div>
  );
};

export const PlayerExhibitionModal: React.FC<Props> = ({
  open,
  account,
  tagImages,
  initialTab = "exhibition",
  onAccountUpdated,
  onLoggedOut,
  onClose,
}) => {
  if (!open || !account) return null;
  return (
    <PlayerExhibitionModalBody
      key={`${account.id}:${initialTab}`}
      account={account}
      tagImages={tagImages}
      initialTab={initialTab}
      onAccountUpdated={onAccountUpdated}
      onLoggedOut={onLoggedOut}
      onClose={onClose}
    />
  );
};
