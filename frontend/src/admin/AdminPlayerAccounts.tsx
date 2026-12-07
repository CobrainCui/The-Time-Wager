import React, { useCallback, useEffect, useState } from "react";
import { uiRem } from "../utils/typography";
import { AdminUserStatsPanel } from "./AdminUserStatsPanel";
import {
  type AdminPlayerAccountItem,
  fetchAdminPlayerAccounts,
  resetAdminPlayerPassword,
} from "./adminAccountsApi";
import { createAdminOfficialMessage } from "./adminMessagesApi";
import type { OfficialMessageLevel } from "../api/officialMessages";

interface Props {
  onBack: () => void;
}

function formatTs(ts: number): string {
  if (!ts) return "—";
  return new Date(ts).toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export const AdminPlayerAccounts: React.FC<Props> = ({ onBack }) => {
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<AdminPlayerAccountItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [resetTarget, setResetTarget] = useState<AdminPlayerAccountItem | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [busyReset, setBusyReset] = useState(false);
  const [msgTarget, setMsgTarget] = useState<AdminPlayerAccountItem | null>(null);
  const [msgTitle, setMsgTitle] = useState("管理员通知");
  const [msgContent, setMsgContent] = useState("");
  const [msgLevel, setMsgLevel] = useState<OfficialMessageLevel>("normal");
  const [busyMsg, setBusyMsg] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const load = useCallback(async (q: string) => {
    setLoading(true);
    setError(null);
    try {
      const list = await fetchAdminPlayerAccounts(q);
      setItems(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchAdminPlayerAccounts("")
      .then((list) => {
        if (!cancelled) setItems(list);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "加载失败");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    setBusyReset(true);
    setError(null);
    setToast(null);
    try {
      await resetAdminPlayerPassword(resetTarget.id, newPassword);
      setToast(`已为账号 @${resetTarget.username} 重置密码`);
      setResetTarget(null);
      setNewPassword("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "重置密码失败");
    } finally {
      setBusyReset(false);
    }
  };

  const handleSendMessageSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!msgTarget || busyMsg) return;
    setBusyMsg(true);
    setError(null);
    setToast(null);
    try {
      await createAdminOfficialMessage({
        scope: "account",
        kind: "direct",
        level: msgLevel,
        bannerPinned: msgLevel === "urgent",
        title: msgTitle,
        content: msgContent,
        targetAccountId: msgTarget.id,
        allowReactions: true,
      });
      setToast(`已向 @${msgTarget.username} 发送官方消息`);
      setMsgTarget(null);
      setMsgContent("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "发送消息失败");
    } finally {
      setBusyMsg(false);
    }
  };

  return (
    <div style={{ minHeight: "100vh", background: "#070b14", padding: "2rem 1.5rem", color: "#e2e8f0" }}>
      <div style={{ maxWidth: "1120px", margin: "0 auto" }}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "1rem",
            marginBottom: "1.5rem",
          }}
        >
          <div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={onBack} style={{ marginBottom: "0.5rem" }}>
              ← 返回管理控制台
            </button>
            <h1 style={{ margin: 0, fontSize: "1.9rem", fontWeight: 900, color: "#fbbf24" }}>
              用户量与玩家账号
            </h1>
            <p style={{ margin: "0.25rem 0 0", color: "var(--color-text-muted)", fontSize: uiRem(0.85) }}>
              无短信验证码场景下，可在玩家忘记密码时为其重置密码（下方列表共 {items.length} 个账号）
            </p>
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void load(query);
            }}
            style={{ display: "flex", gap: "0.5rem" }}
          >
            <input
              className="input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索用户名或昵称"
              style={{ minWidth: "14rem" }}
            />
            <button type="submit" className="btn btn-primary btn-sm">
              搜索
            </button>
          </form>
        </div>

        <AdminUserStatsPanel />

        {toast && (
          <div
            style={{
              marginBottom: "1rem",
              padding: "0.65rem 1rem",
              borderRadius: "0.75rem",
              background: "rgba(16,185,129,0.14)",
              border: "1px solid rgba(16,185,129,0.4)",
              color: "#6ee7b7",
              fontSize: uiRem(0.85),
            }}
          >
            {toast}
          </div>
        )}
        {error && (
          <div
            style={{
              marginBottom: "1rem",
              padding: "0.65rem 1rem",
              borderRadius: "0.75rem",
              background: "rgba(239,68,68,0.14)",
              border: "1px solid rgba(239,68,68,0.4)",
              color: "#fca5a5",
              fontSize: uiRem(0.85),
            }}
          >
            {error}
          </div>
        )}

        <div
          style={{
            background: "var(--color-bg-card)",
            border: "1px solid var(--color-border)",
            borderRadius: "1rem",
            overflowX: "auto",
          }}
        >
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: uiRem(0.85) }}>
            <thead>
              <tr style={{ borderBottom: "1px solid var(--color-border)", color: "var(--color-text-muted)" }}>
                <th style={{ padding: "0.8rem 1rem", textAlign: "left" }}>用户名</th>
                <th style={{ padding: "0.8rem 1rem", textAlign: "left" }}>默认昵称</th>
                <th style={{ padding: "0.8rem 1rem", textAlign: "right" }}>已完赛场次</th>
                <th style={{ padding: "0.8rem 1rem", textAlign: "left" }}>最近登录</th>
                <th style={{ padding: "0.8rem 1rem", textAlign: "left" }}>注册时间</th>
                <th style={{ padding: "0.8rem 1rem", textAlign: "right" }}>操作</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={6} style={{ padding: "2rem", textAlign: "center", color: "var(--color-text-muted)" }}>
                    正在加载…
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ padding: "2rem", textAlign: "center", color: "var(--color-text-muted)" }}>
                    暂无匹配的注册账号
                  </td>
                </tr>
              ) : (
                items.map((acc) => (
                  <tr key={acc.id} style={{ borderBottom: "1px solid rgba(255,255,255,0.06)" }}>
                    <td style={{ padding: "0.75rem 1rem", fontFamily: "var(--font-mono)", fontWeight: 700, color: "#f8fafc" }}>
                      @{acc.username}
                    </td>
                    <td style={{ padding: "0.75rem 1rem" }}>{acc.nickname}</td>
                    <td style={{ padding: "0.75rem 1rem", textAlign: "right", fontFamily: "var(--font-mono)" }}>
                      {acc.gamesPlayed}
                    </td>
                    <td style={{ padding: "0.75rem 1rem", color: "var(--color-text-muted)" }}>
                      {formatTs(acc.lastLoginAt)}
                    </td>
                    <td style={{ padding: "0.75rem 1rem", color: "var(--color-text-muted)" }}>
                      {formatTs(acc.createdAt)}
                    </td>
                    <td style={{ padding: "0.75rem 1rem", textAlign: "right", whiteSpace: "nowrap" }}>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ marginRight: "0.4rem" }}
                        onClick={() => {
                          setMsgTarget(acc);
                          setMsgTitle("管理员通知");
                          setMsgContent("");
                          setMsgLevel("normal");
                          setError(null);
                          setToast(null);
                        }}
                      >
                        发消息
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => {
                          setResetTarget(acc);
                          setNewPassword("");
                          setError(null);
                          setToast(null);
                        }}
                      >
                        重置密码
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {resetTarget && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="重置玩家密码"
          onClick={() => setResetTarget(null)}
        >
          <div
            className="modal-box"
            onClick={(e) => e.stopPropagation()}
            style={{ maxWidth: "24rem", textAlign: "left" }}
          >
            <h3 style={{ margin: "0 0 0.5rem", color: "white" }}>
              重置 @{resetTarget.username} 的密码
            </h3>
            <p style={{ margin: "0 0 0.85rem", fontSize: uiRem(0.82), color: "var(--color-text-muted)" }}>
              默认昵称：{resetTarget.nickname}。重置后，该玩家旧登录态会立即失效，请把新密码告知玩家。
            </p>
            <form onSubmit={(e) => void handleResetSubmit(e)} style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
              <input
                type="text"
                className="input"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="输入新密码（6–64 位）"
                maxLength={64}
                required
              />
              <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.5rem" }}>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setResetTarget(null)}>
                  取消
                </button>
                <button type="submit" className="btn btn-primary btn-sm" disabled={busyReset}>
                  {busyReset ? "处理中…" : "确认重置"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {msgTarget && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="发送官方私信"
          onClick={() => setMsgTarget(null)}
        >
          <div
            className="modal-box"
            onClick={(e) => e.stopPropagation()}
            style={{ maxWidth: "28rem", textAlign: "left" }}
          >
            <h3 style={{ margin: "0 0 0.45rem", color: "white" }}>
              给 @{msgTarget.username}（{msgTarget.nickname}）发消息
            </h3>
            <p style={{ margin: "0 0 0.85rem", fontSize: uiRem(0.82), color: "var(--color-text-muted)" }}>
              对方在线时立即收到，离线则会保留在对方的官方消息箱里。
            </p>
            <form onSubmit={(e) => void handleSendMessageSubmit(e)} style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
              <select
                className="input"
                value={msgLevel}
                onChange={(e) => setMsgLevel(e.target.value as OfficialMessageLevel)}
              >
                <option value="normal">普通私信（进入官方消息箱）</option>
                <option value="urgent">紧急提醒（额外在顶部显示横幅）</option>
              </select>
              <input
                type="text"
                className="input"
                value={msgTitle}
                onChange={(e) => setMsgTitle(e.target.value)}
                placeholder="消息标题（最多 60 字）"
                maxLength={60}
                required
              />
              <textarea
                className="input"
                rows={4}
                value={msgContent}
                onChange={(e) => setMsgContent(e.target.value)}
                placeholder="输入私信正文…"
                maxLength={1000}
                required
              />
              <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.5rem" }}>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMsgTarget(null)}>
                  取消
                </button>
                <button type="submit" className="btn btn-gold btn-sm" disabled={busyMsg}>
                  {busyMsg ? "发送中…" : "发送消息"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
