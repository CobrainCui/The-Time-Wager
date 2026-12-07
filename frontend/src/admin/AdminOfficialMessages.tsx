import React, { useCallback, useEffect, useMemo, useState } from "react";
import { uiRem } from "../utils/typography";
import { socket } from "../socket";
import {
  fetchAdminPlayerAccounts,
  type AdminPlayerAccountItem,
} from "./adminAccountsApi";
import {
  createAdminOfficialMessage,
  deleteAdminOfficialMessage,
  fetchAdminOfficialMessages,
  revokeAdminOfficialMessage,
  updateAdminOfficialMessage,
  type AdminOfficialMessageItem,
  type OfficialMessageEffectiveStatus,
} from "./adminMessagesApi";
import type {
  OfficialMessageActionType,
  OfficialMessageKind,
  OfficialMessageLevel,
  OfficialMessageScope,
} from "../api/officialMessages";

interface RoomSummary {
  roomId: string;
  playerCount: number;
  phase: string;
}

interface Props {
  activeRooms: RoomSummary[];
  onBack: () => void;
}

type ExpiryPreset = "15m" | "30m" | "1h" | "3h" | "24h" | "never" | "custom";

const STATUS_FILTERS: Array<{ value: "all" | OfficialMessageEffectiveStatus; label: string }> = [
  { value: "all", label: "全部" },
  { value: "active", label: "生效中" },
  { value: "expired", label: "已过期" },
  { value: "revoked", label: "已撤回" },
];

const SCOPE_LABELS: Record<OfficialMessageScope, string> = {
  global: "全服",
  room: "指定房间",
  account: "指定账号",
};

const STATUS_STYLE: Record<
  OfficialMessageEffectiveStatus,
  { label: string; bg: string; color: string; border: string }
> = {
  active: {
    label: "生效中",
    bg: "rgba(16,185,129,0.16)",
    color: "#6ee7b7",
    border: "rgba(16,185,129,0.45)",
  },
  expired: {
    label: "已过期",
    bg: "rgba(148,163,184,0.16)",
    color: "#cbd5e1",
    border: "rgba(148,163,184,0.35)",
  },
  revoked: {
    label: "已撤回",
    bg: "rgba(239,68,68,0.16)",
    color: "#fca5a5",
    border: "rgba(239,68,68,0.4)",
  },
};

function formatDateTime(ts: number | null): string {
  if (!ts) return "永不过期";
  return new Date(ts).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function toDatetimeLocalValue(ts: number | null): string {
  if (!ts) return "";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const AdminOfficialMessages: React.FC<Props> = ({ activeRooms, onBack }) => {
  // 表单状态
  const [editingId, setEditingId] = useState<string | null>(null);
  const [scope, setScope] = useState<OfficialMessageScope>("global");
  const [level, setLevel] = useState<OfficialMessageLevel>("normal");
  const [kind, setKind] = useState<OfficialMessageKind>("announcement");
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [targetRoomId, setTargetRoomId] = useState("");
  const [targetAccountId, setTargetAccountId] = useState("");
  const [accountSearch, setAccountSearch] = useState("");
  const [accounts, setAccounts] = useState<AdminPlayerAccountItem[]>([]);
  const [popupInLobby, setPopupInLobby] = useState(false);
  const [bannerPinned, setBannerPinned] = useState(false);
  const [allowReactions, setAllowReactions] = useState(true);
  const [actionType, setActionType] = useState<OfficialMessageActionType>("none");
  const [expiryPreset, setExpiryPreset] = useState<ExpiryPreset>("never");
  const [customExpiry, setCustomExpiry] = useState("");

  // 列表状态
  const [statusFilter, setStatusFilter] = useState<"all" | OfficialMessageEffectiveStatus>("all");
  const [scopeFilter, setScopeFilter] = useState<"all" | OfficialMessageScope>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [items, setItems] = useState<AdminOfficialMessageItem[]>([]);
  const [counts, setCounts] = useState({ all: 0, active: 0, expired: 0, revoked: 0 });
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadMessages = useCallback(async () => {
    try {
      const res = await fetchAdminOfficialMessages({
        status: statusFilter,
        scope: scopeFilter,
        q: searchQuery.trim() || undefined,
        limit: 80,
      });
      setItems(res.items);
      setCounts(res.counts);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载消息失败");
    } finally {
      setLoading(false);
    }
  }, [scopeFilter, searchQuery, statusFilter]);

  useEffect(() => {
    let cancelled = false;
    fetchAdminOfficialMessages({
      status: statusFilter,
      scope: scopeFilter,
      q: searchQuery.trim() || undefined,
      limit: 80,
    })
      .then((res) => {
        if (cancelled) return;
        setItems(res.items);
        setCounts(res.counts);
        setError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "加载消息失败");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [scopeFilter, searchQuery, statusFilter]);

  useEffect(() => {
    fetchAdminPlayerAccounts("")
      .then(setAccounts)
      .catch(() => {
        /* ignore */
      });
  }, []);

  useEffect(() => {
    const onChanged = () => {
      void loadMessages();
    };
    socket.on("adminOfficialMessagesChanged", onChanged);
    return () => {
      socket.off("adminOfficialMessagesChanged", onChanged);
    };
  }, [loadMessages]);

  const filteredAccounts = useMemo(() => {
    const q = accountSearch.trim().toLowerCase();
    if (!q) return accounts;
    return accounts.filter(
      (a) =>
        a.nickname.toLowerCase().includes(q) || a.username.toLowerCase().includes(q)
    );
  }, [accounts, accountSearch]);

  const resetForm = () => {
    setEditingId(null);
    setScope("global");
    setLevel("normal");
    setKind("announcement");
    setTitle("");
    setContent("");
    setTargetRoomId("");
    setTargetAccountId("");
    setPopupInLobby(false);
    setBannerPinned(false);
    setAllowReactions(true);
    setActionType("none");
    setExpiryPreset("never");
    setCustomExpiry("");
  };

  const applyTemplate = (tpl: "maintenance" | "update" | "incident") => {
    setEditingId(null);
    setScope("global");
    if (tpl === "maintenance") {
      setLevel("urgent");
      setKind("maintenance");
      setBannerPinned(true);
      setPopupInLobby(false);
      setAllowReactions(true);
      setExpiryPreset("30m");
      setActionType("none");
      setTitle("停服更新预告");
      setContent(
        "服务器将于【今晚 XX:XX】进行停服更新，预计耗时约【XX 分钟】。\n重启期间未结束的对局无法保留进度，请大家尽量在维护前打完当前对局，或等更新完成后再开新局，感谢理解！"
      );
    } else if (tpl === "update") {
      setLevel("normal");
      setKind("announcement");
      setBannerPinned(false);
      setPopupInLobby(true);
      setAllowReactions(true);
      setExpiryPreset("never");
      setActionType("open_feedback");
      setTitle("版本更新已完成");
      setContent(
        "本次维护更新已完成，服务器现已恢复开放！\n本次主要更新内容：\n1. 【填写更新点 1】\n2. 【填写更新点 2】\n欢迎体验新版本，有任何建议都可以在「玩家评价」里告诉我们～"
      );
    } else {
      setLevel("urgent");
      setKind("maintenance");
      setBannerPinned(true);
      setPopupInLobby(false);
      setAllowReactions(true);
      setExpiryPreset("1h");
      setActionType("none");
      setTitle("临时问题提醒");
      setContent(
        "我们发现一处临时异常，正在加紧排查中，如果遇到卡顿或异常可以先暂停对局稍等片刻（如需重启我们会提前另发通知）。"
      );
    }
  };

  const resolveExpiryPayload = (): { expiresAt?: number | null; ttlMinutes?: number } => {
    switch (expiryPreset) {
      case "15m":
        return { ttlMinutes: 15 };
      case "30m":
        return { ttlMinutes: 30 };
      case "1h":
        return { ttlMinutes: 60 };
      case "3h":
        return { ttlMinutes: 180 };
      case "24h":
        return { ttlMinutes: 24 * 60 };
      case "custom": {
        if (!customExpiry) return { expiresAt: null };
        const ts = new Date(customExpiry).getTime();
        return Number.isFinite(ts) ? { expiresAt: ts } : { expiresAt: null };
      }
      default:
        return { expiresAt: null };
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setToast(null);
    const expiry = resolveExpiryPayload();
    if (expiryPreset === "custom" && (!expiry.expiresAt || expiry.expiresAt <= Date.now())) {
      setError("自定义过期时间必须晚于当前时间");
      return;
    }

    setSubmitting(true);
    try {
      if (editingId) {
        await updateAdminOfficialMessage(editingId, {
          title,
          content,
          level,
          kind,
          popupInLobby: scope !== "room" && popupInLobby,
          bannerPinned,
          allowReactions,
          actionType,
          ...expiry,
        });
        setToast("消息已更新并实时同步给在线玩家");
      } else {
        await createAdminOfficialMessage({
          scope,
          level,
          kind:
            scope === "room"
              ? "room_notice"
              : scope === "account"
                ? "direct"
                : kind,
          title,
          content,
          ...(scope === "room" ? { targetRoomId } : {}),
          ...(scope === "account" ? { targetAccountId } : {}),
          popupInLobby: scope !== "room" && popupInLobby,
          bannerPinned,
          allowReactions,
          actionType,
          ...expiry,
        });
        setToast("消息已发布并实时推送");
      }
      resetForm();
      await loadMessages();
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作失败");
    } finally {
      setSubmitting(false);
    }
  };

  const startEdit = (item: AdminOfficialMessageItem) => {
    setEditingId(item.id);
    setScope(item.scope);
    setLevel(item.level);
    setKind(item.kind);
    setTitle(item.title);
    setContent(item.content);
    setTargetRoomId(item.targetRoomId ?? "");
    setTargetAccountId(item.targetAccountId ?? "");
    setPopupInLobby(item.popupInLobby);
    setBannerPinned(item.bannerPinned);
    setAllowReactions(item.allowReactions);
    setActionType(item.actionType);
    if (item.expiresAt) {
      setExpiryPreset("custom");
      setCustomExpiry(toDatetimeLocalValue(item.expiresAt));
    } else {
      setExpiryPreset("never");
      setCustomExpiry("");
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleRevoke = async (item: AdminOfficialMessageItem) => {
    setBusyId(item.id);
    setError(null);
    setToast(null);
    try {
      await revokeAdminOfficialMessage(item.id);
      setToast(`已撤回「${item.title}」，在线玩家端已立即移除`);
      await loadMessages();
    } catch (err) {
      setError(err instanceof Error ? err.message : "撤回失败");
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (item: AdminOfficialMessageItem) => {
    if (!window.confirm(`确定彻底删除记录「${item.title}」？`)) return;
    setBusyId(item.id);
    setError(null);
    setToast(null);
    try {
      await deleteAdminOfficialMessage(item.id);
      if (editingId === item.id) resetForm();
      setToast("记录已删除");
      await loadMessages();
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除失败");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div style={{ minHeight: "100vh", background: "#070b14", padding: "2rem 1.5rem", color: "#e2e8f0" }}>
      <div style={{ maxWidth: "1140px", margin: "0 auto" }}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
            flexWrap: "wrap",
            gap: "1rem",
            marginBottom: "1.5rem",
          }}
        >
          <div>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={onBack}
              style={{ marginBottom: "0.5rem" }}
            >
              ← 返回管理控制台
            </button>
            <h1 style={{ margin: 0, fontSize: "1.95rem", fontWeight: 900, color: "#fbbf24" }}>
              📢 官方消息中心
            </h1>
            <p style={{ margin: "0.25rem 0 0", color: "var(--color-text-muted)", fontSize: uiRem(0.85) }}>
              发布全服停服/更新公告、向指定房间或账号发送通知，并实时查看玩家已读与反馈数
            </p>
          </div>
        </div>

        {toast && (
          <div
            style={{
              marginBottom: "1rem",
              padding: "0.7rem 1rem",
              borderRadius: "0.8rem",
              background: "rgba(16,185,129,0.14)",
              border: "1px solid rgba(16,185,129,0.4)",
              color: "#6ee7b7",
              fontSize: uiRem(0.86),
            }}
          >
            {toast}
          </div>
        )}
        {error && (
          <div
            style={{
              marginBottom: "1rem",
              padding: "0.7rem 1rem",
              borderRadius: "0.8rem",
              background: "rgba(239,68,68,0.14)",
              border: "1px solid rgba(239,68,68,0.4)",
              color: "#fca5a5",
              fontSize: uiRem(0.86),
            }}
          >
            {error}
          </div>
        )}

        {/* 发布 / 编辑面板 */}
        <form
          onSubmit={(e) => void handleSubmit(e)}
          style={{
            background: "var(--color-bg-card)",
            border: "1px solid var(--color-border)",
            borderRadius: "1.1rem",
            padding: "1.25rem 1.35rem",
            marginBottom: "1.5rem",
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: "0.6rem",
              marginBottom: "1rem",
            }}
          >
            <strong style={{ fontSize: uiRem(1.02), color: "#fde68a" }}>
              {editingId ? "✏️ 编辑官方消息" : "✍️ 新建官方消息"}
            </strong>
            <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => applyTemplate("maintenance")}
              >
                ⚠️ 停服维护预告
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => applyTemplate("update")}
              >
                ✨ 更新完成公告
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => applyTemplate("incident")}
              >
                🔧 临时故障提醒
              </button>
              {editingId && (
                <button type="button" className="btn btn-ghost btn-sm" onClick={resetForm}>
                  取消编辑
                </button>
              )}
            </div>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
              gap: "0.85rem",
              marginBottom: "0.9rem",
            }}
          >
            <div>
              <div style={{ fontSize: uiRem(0.78), color: "var(--color-text-muted)", marginBottom: "0.35rem" }}>
                发送范围
              </div>
              <div style={{ display: "flex", gap: "0.35rem" }}>
                {(["global", "room", "account"] as OfficialMessageScope[]).map((s) => (
                  <button
                    key={s}
                    type="button"
                    disabled={Boolean(editingId)}
                    onClick={() => {
                      setScope(s);
                      if (s === "room") setPopupInLobby(false);
                    }}
                    className={`btn btn-sm ${scope === s ? "btn-primary" : "btn-ghost"}`}
                    style={{ flex: 1 }}
                  >
                    {SCOPE_LABELS[s]}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div style={{ fontSize: uiRem(0.78), color: "var(--color-text-muted)", marginBottom: "0.35rem" }}>
                紧急程度与展现方式
              </div>
              <div style={{ display: "flex", gap: "0.35rem" }}>
                <button
                  type="button"
                  onClick={() => {
                    setLevel("normal");
                    setBannerPinned(false);
                    if (kind === "maintenance") setKind("announcement");
                  }}
                  className={`btn btn-sm ${level === "normal" ? "btn-primary" : "btn-ghost"}`}
                  style={{ flex: 1 }}
                >
                  普通（消息箱）
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLevel("urgent");
                    setBannerPinned(true);
                    if (scope === "global") setKind("maintenance");
                  }}
                  className={`btn btn-sm ${level === "urgent" ? "btn-gold" : "btn-ghost"}`}
                  style={{ flex: 1 }}
                >
                  紧急（顶部横幅）
                </button>
              </div>
            </div>

            <div>
              <div style={{ fontSize: uiRem(0.78), color: "var(--color-text-muted)", marginBottom: "0.35rem" }}>
                自动过期时间
              </div>
              <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap" }}>
                {(
                  [
                    ["15m", "15分"],
                    ["30m", "30分"],
                    ["1h", "1小时"],
                    ["3h", "3小时"],
                    ["24h", "24小时"],
                    ["never", "永久"],
                    ["custom", "自选"],
                  ] as Array<[ExpiryPreset, string]>
                ).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setExpiryPreset(val)}
                    className={`btn btn-sm ${expiryPreset === val ? "btn-primary" : "btn-ghost"}`}
                    style={{ padding: "0.25rem 0.55rem", fontSize: uiRem(0.75) }}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {expiryPreset === "custom" && (
                <input
                  type="datetime-local"
                  className="input"
                  value={customExpiry}
                  onChange={(e) => setCustomExpiry(e.target.value)}
                  style={{ marginTop: "0.45rem", fontSize: uiRem(0.8) }}
                />
              )}
            </div>
          </div>

          {!editingId && scope === "room" && (
            <div style={{ marginBottom: "0.9rem" }}>
              <label
                style={{
                  display: "block",
                  fontSize: uiRem(0.78),
                  color: "var(--color-text-muted)",
                  marginBottom: "0.3rem",
                }}
              >
                选择目标活跃房间（也可以直接进房间观战页顶部用快捷喊话，还能精确到单个玩家）
              </label>
              <select
                className="input"
                value={targetRoomId}
                onChange={(e) => setTargetRoomId(e.target.value)}
                required
              >
                <option value="">-- 请选择活跃房间 --</option>
                {activeRooms.map((r) => (
                  <option key={r.roomId} value={r.roomId}>
                    {r.roomId}（{r.playerCount}/6 人 · {r.phase}）
                  </option>
                ))}
              </select>
            </div>
          )}

          {!editingId && scope === "account" && (
            <div
              style={{
                marginBottom: "0.9rem",
                display: "grid",
                gridTemplateColumns: "1fr 1.5fr",
                gap: "0.6rem",
              }}
            >
              <input
                type="text"
                className="input"
                value={accountSearch}
                onChange={(e) => setAccountSearch(e.target.value)}
                placeholder="筛选玩家昵称或用户名…"
              />
              <select
                className="input"
                value={targetAccountId}
                onChange={(e) => setTargetAccountId(e.target.value)}
                required
              >
                <option value="">-- 请选择玩家账号（共 {filteredAccounts.length} 个）--</option>
                {filteredAccounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.nickname} (@{acc.username})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div style={{ display: "flex", flexDirection: "column", gap: "0.7rem" }}>
            <input
              type="text"
              className="input"
              maxLength={60}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="输入消息标题（如：今晚 22:00 停服维护通知，最多 60 字）"
              required
            />
            <textarea
              className="input"
              rows={3}
              maxLength={1000}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="输入正文内容（支持换行，最多 1000 字）…"
              style={{ resize: "vertical" }}
              required
            />
          </div>

          <div
            style={{
              marginTop: "0.85rem",
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "0.85rem",
            }}
          >
            <div style={{ display: "flex", flexWrap: "wrap", gap: "1rem", fontSize: uiRem(0.82) }}>
              {scope !== "room" && (
                <label style={{ display: "inline-flex", alignItems: "center", gap: "0.38rem", cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={popupInLobby}
                    onChange={(e) => setPopupInLobby(e.target.checked)}
                  />
                  <span>首页进入时弹一次大窗（不打扰对局中玩家）</span>
                </label>
              )}
              <label style={{ display: "inline-flex", alignItems: "center", gap: "0.38rem", cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={bannerPinned}
                  onChange={(e) => setBannerPinned(e.target.checked)}
                />
                <span>顶部常驻细横幅</span>
              </label>
              <label style={{ display: "inline-flex", alignItems: "center", gap: "0.38rem", cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={allowReactions}
                  onChange={(e) => setAllowReactions(e.target.checked)}
                />
                <span>开启「收到 / 👍 / 👎」反馈按钮</span>
              </label>
              {scope !== "room" && (
                <label style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem" }}>
                  <span style={{ color: "var(--color-text-muted)" }}>附带按钮：</span>
                  <select
                    className="input"
                    value={actionType}
                    onChange={(e) => setActionType(e.target.value as OfficialMessageActionType)}
                    style={{ width: "auto", padding: "0.22rem 0.5rem", fontSize: uiRem(0.78) }}
                  >
                    <option value="none">无</option>
                    <option value="open_feedback">去玩家评价墙</option>
                    <option value="go_play">去开始对弈</option>
                    <option value="open_exhibition">去个人展馆</option>
                  </select>
                </label>
              )}
            </div>

            <button type="submit" className="btn btn-gold" disabled={submitting}>
              {submitting ? "发送中…" : editingId ? "保存修改并同步" : "立即发布"}
            </button>
          </div>
        </form>

        {/* 筛选条 */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "0.75rem",
            marginBottom: "1rem",
          }}
        >
          <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>
            {STATUS_FILTERS.map((f) => (
              <button
                key={f.value}
                type="button"
                className={`btn btn-sm ${statusFilter === f.value ? "btn-primary" : "btn-ghost"}`}
                onClick={() => setStatusFilter(f.value)}
              >
                {f.label} ({counts[f.value]})
              </button>
            ))}
          </div>

          <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
            <select
              className="input"
              value={scopeFilter}
              onChange={(e) => setScopeFilter(e.target.value as "all" | OfficialMessageScope)}
              style={{ width: "auto" }}
            >
              <option value="all">全部范围</option>
              <option value="global">全服</option>
              <option value="room">指定房间</option>
              <option value="account">指定账号</option>
            </select>
            <input
              type="text"
              className="input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜索标题、正文、房号或账号…"
              style={{ minWidth: "14rem" }}
            />
          </div>
        </div>

        {/* 消息列表 */}
        {loading ? (
          <div style={{ textAlign: "center", padding: "3rem", color: "var(--color-text-muted)" }}>
            正在加载官方消息…
          </div>
        ) : items.length === 0 ? (
          <div
            style={{
              textAlign: "center",
              padding: "3rem",
              color: "var(--color-text-muted)",
              border: "2px dashed var(--color-border)",
              borderRadius: "1rem",
            }}
          >
            暂无符合条件的官方消息
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: "0.85rem" }}>
            {items.map((item) => {
              const st = STATUS_STYLE[item.effectiveStatus];
              const isBusy = busyId === item.id;
              return (
                <div
                  key={item.id}
                  style={{
                    background: "var(--color-bg-card)",
                    border: "1px solid var(--color-border)",
                    borderRadius: "1rem",
                    padding: "1rem 1.2rem",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "flex-start",
                      flexWrap: "wrap",
                      gap: "0.65rem",
                      marginBottom: "0.45rem",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap" }}>
                      <span
                        style={{
                          padding: "0.15rem 0.55rem",
                          borderRadius: "999px",
                          fontSize: uiRem(0.72),
                          fontWeight: 800,
                          background: st.bg,
                          color: st.color,
                          border: `1px solid ${st.border}`,
                        }}
                      >
                        {st.label}
                      </span>
                      <span
                        style={{
                          padding: "0.15rem 0.55rem",
                          borderRadius: "999px",
                          fontSize: uiRem(0.72),
                          fontWeight: 700,
                          background: "rgba(99,102,241,0.16)",
                          color: "#c7d2fe",
                        }}
                      >
                        {item.scope === "global"
                          ? "🌍 全服"
                          : item.scope === "room"
                            ? `🚪 房间 ${item.targetRoomId}${item.targetPlayerName ? ` → ${item.targetPlayerName}` : "（全体）"}`
                            : `👤 ${item.targetAccountLabel || item.targetAccountId}`}
                      </span>
                      {item.level === "urgent" && (
                        <span
                          style={{
                            padding: "0.15rem 0.5rem",
                            borderRadius: "999px",
                            fontSize: uiRem(0.72),
                            fontWeight: 800,
                            background: "rgba(245,158,11,0.18)",
                            color: "#fde68a",
                          }}
                        >
                          ⚠️ 紧急横幅
                        </span>
                      )}
                      {item.popupInLobby && (
                        <span style={{ fontSize: uiRem(0.72), color: "#93c5fd" }}>[首页弹一次]</span>
                      )}
                      {item.kind === "feedback_reply" && (
                        <span style={{ fontSize: uiRem(0.72), color: "#fbcfe8" }}>[评价回复自动通知]</span>
                      )}
                    </div>

                    <div style={{ fontSize: uiRem(0.76), color: "var(--color-text-muted)" }}>
                      更新于 {formatDateTime(item.updatedAt)} · 过期：{formatDateTime(item.expiresAt)}
                    </div>
                  </div>

                  <h3 style={{ margin: "0 0 0.35rem", fontSize: uiRem(1.02), fontWeight: 800, color: "#f8fafc" }}>
                    {item.title}
                  </h3>
                  <p
                    style={{
                      margin: "0 0 0.75rem",
                      whiteSpace: "pre-wrap",
                      lineHeight: 1.55,
                      color: "#cbd5e1",
                      fontSize: uiRem(0.86),
                    }}
                  >
                    {item.content}
                  </p>

                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      flexWrap: "wrap",
                      gap: "0.75rem",
                      paddingTop: "0.6rem",
                      borderTop: "1px solid rgba(255,255,255,0.06)",
                    }}
                  >
                    <div style={{ display: "flex", gap: "1rem", fontSize: uiRem(0.82), color: "#94a3b8" }}>
                      <span>👁 已读 <strong style={{ color: "#f8fafc" }}>{item.stats.readCount}</strong></span>
                      <span>✅ 收到 <strong style={{ color: "#6ee7b7" }}>{item.stats.ackCount}</strong></span>
                      <span>👍 赞 <strong style={{ color: "#fde68a" }}>{item.stats.likeCount}</strong></span>
                      <span>👎 踩 <strong style={{ color: "#fca5a5" }}>{item.stats.dislikeCount}</strong></span>
                    </div>

                    <div style={{ display: "flex", gap: "0.45rem" }}>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        disabled={isBusy}
                        onClick={() => startEdit(item)}
                      >
                        编辑
                      </button>
                      {item.effectiveStatus === "active" && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          style={{
                            background: "rgba(245,158,11,0.18)",
                            border: "1px solid rgba(245,158,11,0.45)",
                            color: "#fde68a",
                          }}
                          disabled={isBusy}
                          onClick={() => void handleRevoke(item)}
                        >
                          一键撤回
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        disabled={isBusy}
                        onClick={() => void handleDelete(item)}
                      >
                        删除
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
