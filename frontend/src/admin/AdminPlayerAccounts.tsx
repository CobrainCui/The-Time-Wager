import React, { useCallback, useEffect, useState } from "react";
import { uiRem } from "../utils/typography";
import {
  type AdminPlayerAccountItem,
  fetchAdminPlayerAccounts,
  resetAdminPlayerPassword,
} from "./adminAccountsApi";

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

const DAY_MS = 24 * 60 * 60 * 1000;

/** 用户量统计：基于「全部账号」（不受搜索框影响） */
function computeUserStats(all: AdminPlayerAccountItem[]) {
  const now = Date.now();
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  return {
    total: all.length,
    newToday: all.filter((a) => a.createdAt >= todayStart.getTime()).length,
    new7d: all.filter((a) => a.createdAt >= now - 7 * DAY_MS).length,
    active7d: all.filter((a) => a.lastLoginAt >= now - 7 * DAY_MS).length,
    played: all.filter((a) => a.gamesPlayed > 0).length,
  };
}

export const AdminPlayerAccounts: React.FC<Props> = ({ onBack }) => {
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<AdminPlayerAccountItem[]>([]);
  const [allItems, setAllItems] = useState<AdminPlayerAccountItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [resetTarget, setResetTarget] = useState<AdminPlayerAccountItem | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [busyReset, setBusyReset] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const load = useCallback(async (q: string) => {
    setLoading(true);
    setError(null);
    try {
      const list = await fetchAdminPlayerAccounts(q);
      setItems(list);
      if (!q.trim()) setAllItems(list);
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
        if (!cancelled) {
          setItems(list);
          setAllItems(list);
        }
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
              玩家账号管理
            </h1>
            <p style={{ margin: "0.25rem 0 0", color: "var(--color-text-muted)", fontSize: uiRem(0.85) }}>
              无短信验证码场景下，可在玩家忘记密码时为其重置密码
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

        {(() => {
          const s = computeUserStats(allItems);
          const cards: { label: string; value: number; hint: string }[] = [
            { label: "注册用户总数", value: s.total, hint: "累计注册账号（不含未登录的游客）" },
            { label: "今日新增", value: s.newToday, hint: "今天 0 点起注册" },
            { label: "近 7 天新增", value: s.new7d, hint: "最近 7 天注册" },
            { label: "近 7 天活跃", value: s.active7d, hint: "最近 7 天登录过" },
            { label: "玩过至少 1 局", value: s.played, hint: "有完赛记录的账号" },
          ];
          return (
            <div
              aria-label="用户量统计"
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(10rem, 1fr))",
                gap: "0.75rem",
                marginBottom: "1.25rem",
              }}
            >
              {cards.map((c) => (
                <div
                  key={c.label}
                  style={{
                    background: "var(--color-bg-card)",
                    border: "1px solid var(--color-border)",
                    borderRadius: "0.85rem",
                    padding: "0.8rem 1rem",
                  }}
                >
                  <div style={{ fontSize: uiRem(0.8), color: "var(--color-text-muted)" }}>{c.label}</div>
                  <div style={{ fontSize: uiRem(1.8), fontWeight: 900, color: "#fbbf24", fontFamily: "var(--font-mono)" }}>
                    {c.value}
                  </div>
                  <div style={{ fontSize: uiRem(0.72), color: "var(--color-text-muted)" }}>{c.hint}</div>
                </div>
              ))}
            </div>
          );
        })()}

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
                    <td style={{ padding: "0.75rem 1rem", textAlign: "right" }}>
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
    </div>
  );
};
