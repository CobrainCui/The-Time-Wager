import React, { useEffect, useState } from "react";
import {
  changePlayerPassword,
  clearPlayerAuthToken,
  fetchCurrentPlayerProfile,
  fetchMySessionReplay,
  fetchMySessions,
  getPlayerAuthToken,
  setEquippedTag,
  setOnlineDiscoverable,
  updatePlayerNickname,
  type AccountMatchStats,
  type PlayerAccount,
  type PlayerHistorySessionItem,
} from "../api/playerAuth";
import { socket } from "../socket";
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
} from "../components/PlayerTagBadge";
import { SessionReplayView } from "../components/replay/SessionReplayView";
import type { SessionReplayReport } from "../components/replay/replayTypes";
import { PasswordInput } from "../components/PasswordInput";
import { ConfirmDialog } from "../components/ConfirmDialog";

export type ExhibitionTab = "exhibition" | "history" | "settings";

interface Props {
  account: PlayerAccount | null;
  tagImages?: Record<string, number>;
  initialTab?: ExhibitionTab;
  onAccountUpdated: (account: PlayerAccount) => void;
  onLoggedOut: () => void;
  onRequestLogin: (tab?: "login" | "register", notice?: string) => void;
  onBackHome: () => void;
  onGoPlay: () => void;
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

export const PlayerExhibitionPage: React.FC<Props> = ({
  account,
  tagImages,
  initialTab = "exhibition",
  onAccountUpdated,
  onLoggedOut,
  onRequestLogin,
  onBackHome,
  onGoPlay,
}) => {
  const [activeTab, setActiveTab] = useState<ExhibitionTab>(initialTab);
  const [stats, setStats] = useState<AccountMatchStats | null>(null);
  const [sessions, setSessions] = useState<PlayerHistorySessionItem[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(() => Boolean(account));
  const [error, setError] = useState<string | null>(null);
  const [equipBusyId, setEquipBusyId] = useState<string | null>(null);
  const [selectedTag, setSelectedTag] = useState<TagDetailSelection | null>(null);

  const [activeReplay, setActiveReplay] = useState<{
    sessionId: string;
    report: SessionReplayReport;
  } | null>(null);
  const [loadingReplayId, setLoadingReplayId] = useState<string | null>(null);

  const [nicknameInput, setNicknameInput] = useState(account?.nickname ?? "");
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileFeedback, setProfileFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [pwdSaving, setPwdSaving] = useState(false);
  const [pwdFeedback, setPwdFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [privacyBusy, setPrivacyBusy] = useState(false);
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "auto" });
  }, []);

  useEffect(() => {
    if (!account) return;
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
  }, [account?.id]);

  const handleToggleEquip = async (tagId: string) => {
    if (!account || equipBusyId) return;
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

  const handleTogglePrivacy = async () => {
    if (!account || privacyBusy) return;
    setPrivacyBusy(true);
    try {
      const updated = await setOnlineDiscoverable(!account.onlineDiscoverable);
      onAccountUpdated(updated);
      socket.emit("presenceSync", {
        playerAuthToken: getPlayerAuthToken() ?? undefined,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "设置失败，请重试");
    } finally {
      setPrivacyBusy(false);
    }
  };

  const openReplay = async (item: PlayerHistorySessionItem) => {
    setError(null);
    setLoadingReplayId(item.sessionId);
    try {
      const data = await fetchMySessionReplay(item.sessionId);
      setActiveReplay({ sessionId: item.sessionId, report: data.replay });
      window.scrollTo({ top: 0, behavior: "auto" });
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
      <div className="exhibition-replay-page">
        <SessionReplayView
          report={activeReplay.report}
          audience="player"
          backLabel="返回个人展馆"
          onBack={() => {
            setActiveReplay(null);
            window.scrollTo({ top: 0, behavior: "auto" });
          }}
        />
      </div>
    );
  }

  const tagCounts = account?.tagCounts ?? {};
  const unlockedCount = account ? TAG_CATALOG.filter((t) => (tagCounts[t.id] ?? 0) > 0).length : 0;
  const progressPct = Math.round((unlockedCount / TAG_CATALOG.length) * 100);

  const renderTagCard = (def: TagDefinition) => {
    const isGuest = !account;
    const count = tagCounts[def.id] ?? 0;
    const unlocked = isGuest ? true : count > 0;
    const tier: 1 | 2 | 3 = !isGuest && def.category === "fun" && count > 0 ? computeFunTagTier(count) : 1;
    const displayName = resolveTagDisplayName(def, tier);
    const nextReq = !isGuest && def.category === "fun" ? nextTierThreshold(count) : null;
    const isEquipped = account?.equippedTagId === def.id;

    const openDetail = () =>
      setSelectedTag({
        id: def.id,
        ownerName: account?.nickname,
        accountCount: account ? count : undefined,
      });

    return (
      <article
        key={def.id}
        className={`exhibition-tag-card${def.category === "serious" ? " is-serious" : " is-fun"}${
          isEquipped ? " is-equipped" : ""
        }${!unlocked ? " is-locked" : ""}`}
        onClick={openDetail}
        style={
          {
            "--tag-accent": def.color,
          } as React.CSSProperties
        }
      >
        <div className="exhibition-tag-card-head">
          <TagIconArtwork
            tag={{
              id: def.id,
              category: def.category,
              displayName,
              color: def.color,
              icon: def.icon,
            }}
            tagImages={tagImages}
            boxSize={76}
            locked={!isGuest && count <= 0}
          />
          <div className="exhibition-tag-meta">
            <div className="exhibition-tag-title-row">
              <strong className="exhibition-tag-name">{displayName}</strong>
              {!isGuest && count > 0 && def.category === "fun" && (
                <span className="exhibition-tag-tier">{tierLabel(tier)}</span>
              )}
              {isEquipped && <span className="exhibition-tag-equipped-pill">★ 招牌中</span>}
            </div>
            <div className="exhibition-tag-sub">
              {isGuest
                ? def.category === "serious"
                  ? "认真策略称号"
                  : "娱乐进化称号 · 可升至三阶"
                : count > 0
                  ? def.category === "fun" && nextReq
                    ? `已获 ${count} 次 · 距${nextReq === 3 ? "二阶" : "三阶"} ${count}/${nextReq}`
                    : `已获 ${count} 次${def.category === "fun" ? "（已满阶）" : ""}`
                  : "尚未解锁"}
            </div>
          </div>
        </div>

        <p className="exhibition-tag-desc">
          {isGuest
            ? `达成条件：${def.conditionSummary}`
            : count > 0
              ? def.blurb
              : `解锁条件：${def.conditionSummary}`}
        </p>

        <div className="exhibition-tag-actions">
          <button
            type="button"
            className="btn btn-secondary exhibition-tag-btn"
            onClick={(e) => {
              e.stopPropagation();
              openDetail();
            }}
          >
            查看详情
          </button>
          {isGuest ? (
            <button
              type="button"
              className="btn btn-ghost exhibition-tag-btn"
              onClick={(e) => {
                e.stopPropagation();
                onRequestLogin("login", `登录后打完一局即可点亮「${def.name}」等专属称号`);
              }}
            >
              登录解锁
            </button>
          ) : count > 0 ? (
            <button
              type="button"
              className={`btn exhibition-tag-btn ${isEquipped ? "btn-primary" : "btn-ghost"}`}
              disabled={equipBusyId === def.id}
              onClick={(e) => {
                e.stopPropagation();
                void handleToggleEquip(def.id);
              }}
            >
              {equipBusyId === def.id ? "保存中…" : isEquipped ? "★ 已佩戴招牌" : "设为招牌"}
            </button>
          ) : (
            <span className="exhibition-tag-locked-hint">🔒 待解锁</span>
          )}
        </div>
      </article>
    );
  };

  return (
    <div className="exhibition-page">
      <div className="lobby-glow" aria-hidden />
      <header className="subpage-topbar">
        <div className="subpage-topbar-inner">
          <button type="button" className="subpage-back-btn" onClick={onBackHome}>
            ← 返回首页
          </button>
          <div className="subpage-topbar-title">
            <span aria-hidden>🏛️</span>
            <span>个人展馆</span>
          </div>
          <div className="subpage-topbar-right">
            {!account && (
              <button
                type="button"
                className="lobby-account-btn lobby-account-btn--primary"
                onClick={() => onRequestLogin("login")}
              >
                登录 / 注册
              </button>
            )}
            <button type="button" className="subpage-play-cta" onClick={onGoPlay}>
              开始对弈 →
            </button>
          </div>
        </div>
      </header>

      <main className="exhibition-main">
        {/* 顶部荣誉名片 / 游客预览引导 */}
        {account ? (
          <section className="exhibition-hero-card">
            <div className="exhibition-hero-identity">
              <div className="exhibition-hero-name-group">
                <span className="exhibition-hero-eyebrow">玩家荣誉殿堂</span>
                <div className="exhibition-hero-name-row">
                  <h1>{account.nickname}</h1>
                  <em>@{account.username}</em>
                </div>
              </div>
              <div className="exhibition-hero-equipped">
                <span className="exhibition-hero-equipped-label">当前佩戴招牌</span>
                {account.equippedTag ? (
                  <PlayerTagBadge
                    tag={toBadgeVisualInput(account.equippedTag)}
                    tagImages={tagImages}
                    size="md"
                    onClick={() => void handleToggleEquip(account.equippedTag!.id)}
                    title="点击卸下当前佩戴的招牌称号"
                  />
                ) : (
                  <span className="exhibition-hero-unequipped">
                    未佩戴（在下方点「设为招牌」即可展示给全房间玩家）
                  </span>
                )}
              </div>
            </div>

            <div className="exhibition-stat-grid">
              <div className="exhibition-stat-box">
                <span>总对局数</span>
                <strong>{stats?.totalGames ?? sessions.length}</strong>
              </div>
              <div className="exhibition-stat-box is-gold">
                <span>首富次数</span>
                <strong>{stats?.wins ?? 0}</strong>
              </div>
              <div className="exhibition-stat-box is-emerald">
                <span>前排上榜</span>
                <strong>{stats?.topFinishes ?? 0}</strong>
              </div>
              <div className="exhibition-stat-box is-sky">
                <span>单局最高财富</span>
                <strong>{stats?.bestWealth ?? "—"}</strong>
              </div>
              <div className="exhibition-stat-box is-violet">
                <span>已收集称号</span>
                <strong>
                  {unlockedCount} <small>/ {TAG_CATALOG.length}</small>
                </strong>
                <div className="exhibition-stat-progress" aria-hidden>
                  <div style={{ width: `${progressPct}%` }} />
                </div>
              </div>
            </div>
          </section>
        ) : (
          <section className="exhibition-guest-banner">
            <div className="exhibition-guest-copy">
              <span className="exhibition-hero-eyebrow">游客预览模式</span>
              <h1>先逛一逛 21 枚称号图鉴</h1>
              <p>
                不用登录也能翻看全部称号造型、趣味点评与解锁条件。登录后打完对局，即可永久保存历史战绩、点亮专属徽章，并把喜欢的称号设为招牌！
              </p>
            </div>
            <div className="exhibition-guest-actions">
              <button
                type="button"
                className="btn btn-gold"
                onClick={() =>
                  onRequestLogin("login", "登录后即可点亮个人展馆、保存历史战绩与佩戴招牌称号")
                }
              >
                立即登录 / 注册
              </button>
            </div>
          </section>
        )}

        {/* 三标签导航 */}
        <div className="exhibition-tabs" role="tablist" aria-label="个人展馆分区">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "exhibition"}
            className={activeTab === "exhibition" ? "is-active" : ""}
            onClick={() => setActiveTab("exhibition")}
          >
            🏛️ {account ? `荣誉展馆 (${unlockedCount}/${TAG_CATALOG.length})` : `称号图鉴 (${TAG_CATALOG.length})`}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "history"}
            className={activeTab === "history" ? "is-active" : ""}
            onClick={() => setActiveTab("history")}
          >
            📜 历史场次{account ? ` (${sessions.length})` : ""}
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

        {activeTab === "exhibition" && (
          <div className="exhibition-tab-panel">
            {account && unlockedCount === 0 && (
              <div className="exhibition-empty-tip">
                ✨ 新账号刚起步！只要登录状态下打完第一局，系统就会自动为你颁发专属称号，解锁后可设为「招牌」在全房间展示。
              </div>
            )}

            <section className="exhibition-section">
              <div className="exhibition-section-head">
                <h2 style={{ color: "#93c5fd" }}>认真策略称号（6 枚）</h2>
                <span>单局按最高顺位至多颁发 1 枚</span>
              </div>
              <div className="exhibition-tag-grid">{SERIOUS_TAGS.map(renderTagCard)}</div>
            </section>

            <section className="exhibition-section">
              <div className="exhibition-section-head">
                <h2 style={{ color: "#f9a8d4" }}>娱乐整活称号（15 枚）</h2>
                <span>累计获颁 1 / 3 / 6 次升至一阶 / 二阶 / 三阶</span>
              </div>
              <div className="exhibition-tag-grid">{FUN_TAGS.map(renderTagCard)}</div>
            </section>
          </div>
        )}

        {activeTab === "history" && (
          <div className="exhibition-tab-panel">
            {!account ? (
              <div className="exhibition-login-gate">
                <h3>登录后自动保存每一场对局记录</h3>
                <p>
                  登录玩家账号后，每打完第 8 轮，系统都会把你的最终排名、财富曲线、斩获称号与完整复盘保存进这里。
                </p>
                <button
                  type="button"
                  className="btn btn-gold"
                  onClick={() => onRequestLogin("login", "登录后即可查看名下所有历史战绩与复盘")}
                >
                  登录 / 注册查看战绩
                </button>
              </div>
            ) : sessionsLoading ? (
              <div className="player-history-empty">正在加载你参与过的场次…</div>
            ) : sessions.length === 0 ? (
              <div className="player-history-empty">
                <p style={{ fontSize: "1.12rem", fontWeight: 700, color: "var(--color-text-primary)", marginBottom: "0.5rem" }}>
                  你当前账号下还没有已归档的完整对局
                </p>
                <p style={{ color: "var(--color-text-secondary)", marginBottom: "1.35rem" }}>
                  登录后开局打完第 8 轮，系统会自动把每一局战绩、复盘与称号存入这里。
                </p>
                <button type="button" className="btn btn-primary" onClick={onGoPlay}>
                  去开一局
                </button>
              </div>
            ) : (
              <ul className="exhibition-history-list">
                {sessions.map((item) => (
                  <li key={item.sessionId} className="exhibition-history-card">
                    <div className="player-history-card-head">
                      <div>
                        <strong>{item.communityName}</strong>
                        <span>房间 {item.roomId}</span>
                      </div>
                      <time>{formatDateTime(item.completedAt)}</time>
                    </div>
                    <div className="exhibition-history-metrics">
                      <span>身份：<strong>{item.myNameInGame}</strong></span>
                      <span>名次：<strong>第 {item.myRank ?? "—"} / {item.playerCount} 名</strong></span>
                      <span>财富：<strong>{item.myWealth}</strong></span>
                      <span>对局：{formatMode(item)}</span>
                      {item.eraTheme && <span>时代：{item.eraTheme}</span>}
                    </div>
                    {item.myMatchTags && item.myMatchTags.length > 0 && (
                      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", marginTop: "0.25rem" }}>
                        {item.myMatchTags.map((t) => (
                          <PlayerTagBadge
                            key={t.id}
                            tag={toBadgeVisualInput(t)}
                            tagImages={tagImages}
                            size="sm"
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
                          className="btn btn-primary"
                          disabled={loadingReplayId === item.sessionId}
                          onClick={() => void openReplay(item)}
                        >
                          {loadingReplayId === item.sessionId ? "正在加载复盘…" : "查看完整复盘"}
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
          <div className="exhibition-tab-panel">
            {!account ? (
              <div className="exhibition-login-gate">
                <h3>当前为游客浏览状态</h3>
                <p>登录后可在此修改你的默认游戏昵称、更改账号密码或管理登录状态。</p>
                <button
                  type="button"
                  className="btn btn-gold"
                  onClick={() => onRequestLogin("login")}
                >
                  立即登录 / 注册
                </button>
              </div>
            ) : (
              <div className="exhibition-settings-grid">
                <form className="exhibition-settings-card player-auth-form" onSubmit={(e) => void handleSaveNickname(e)}>
                  <h3>修改默认昵称</h3>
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
                  <button type="submit" className="btn btn-primary" style={{ alignSelf: "flex-start" }} disabled={profileSaving}>
                    {profileSaving ? "保存中…" : "保存默认昵称"}
                  </button>
                </form>

                <form className="exhibition-settings-card player-auth-form" onSubmit={(e) => void handleChangePassword(e)}>
                  <h3>修改登录密码</h3>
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
                  <button type="submit" className="btn btn-secondary" style={{ alignSelf: "flex-start" }} disabled={pwdSaving}>
                    {pwdSaving ? "修改中…" : "确认修改密码"}
                  </button>
                </form>

                <div className="exhibition-settings-privacy">
                  <div>
                    <strong>在线约局可见</strong>
                    <p>
                      {account.onlineDiscoverable
                        ? "别人能看到你在线并邀你进局"
                        : "默认关闭，开启后可被邀进局"}
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={Boolean(account.onlineDiscoverable)}
                    disabled={privacyBusy}
                    className={`online-switch${account.onlineDiscoverable ? " is-on" : ""}`}
                    onClick={() => void handleTogglePrivacy()}
                  >
                    <span className="online-switch-thumb" />
                  </button>
                </div>

                <div className="exhibition-settings-logout">
                  <div>
                    <strong>切换或退出账号</strong>
                    <p>退出后仍可作为游客自由游览图鉴或开局，随时重新登录恢复档案。</p>
                  </div>
                  <button
                    type="button"
                    className="btn btn-danger"
                    onClick={() => setLogoutConfirmOpen(true)}
                  >
                    退出登录
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </main>

      <TagDetailModal
        selection={selectedTag}
        tagImages={tagImages}
        isEquipped={selectedTag && account ? account.equippedTagId === selectedTag.id : false}
        equipBusy={selectedTag ? equipBusyId === selectedTag.id : false}
        onToggleEquip={account ? (tagId) => void handleToggleEquip(tagId) : undefined}
        onClose={() => setSelectedTag(null)}
      />

      <ConfirmDialog
        open={logoutConfirmOpen}
        title="确认退出登录吗？"
        message="退出后将切回游客身份，想保存战绩或佩戴招牌需要重新登录。"
        confirmText="确认退出"
        cancelText="暂不退出"
        danger
        onConfirm={() => {
          setLogoutConfirmOpen(false);
          clearPlayerAuthToken();
          onLoggedOut();
        }}
        onCancel={() => setLogoutConfirmOpen(false)}
      />
    </div>
  );
};
