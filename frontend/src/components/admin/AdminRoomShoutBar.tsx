import React, { useCallback, useEffect, useState } from "react";
import { uiRem } from "../../utils/typography";
import { socket } from "../../socket";
import type { Player } from "../../types";
import {
  createAdminOfficialMessage,
  fetchAdminOfficialMessages,
  revokeAdminOfficialMessage,
  type AdminOfficialMessageItem,
} from "../../admin/adminMessagesApi";
import type { OfficialMessageLevel } from "../../api/officialMessages";

interface Props {
  roomId: string;
  humanPlayers: Player[];
}

export const AdminRoomShoutBar: React.FC<Props> = ({ roomId, humanPlayers }) => {
  const [targetPlayerId, setTargetPlayerId] = useState("");
  const [level, setLevel] = useState<OfficialMessageLevel>("normal");
  const [content, setContent] = useState("");
  const [sending, setSending] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [history, setHistory] = useState<AdminOfficialMessageItem[]>([]);

  const loadHistory = useCallback(async () => {
    try {
      const res = await fetchAdminOfficialMessages({
        scope: "room",
        roomId,
        limit: 10,
      });
      setHistory(res.items);
    } catch {
      /* ignore transient fetch failure */
    }
  }, [roomId]);

  useEffect(() => {
    let cancelled = false;
    fetchAdminOfficialMessages({
      scope: "room",
      roomId,
      limit: 10,
    })
      .then((res) => {
        if (!cancelled) setHistory(res.items);
      })
      .catch(() => {
        /* ignore transient fetch failure */
      });
    return () => {
      cancelled = true;
    };
  }, [roomId]);

  useEffect(() => {
    const onChanged = () => {
      void loadHistory();
    };
    socket.on("adminOfficialMessagesChanged", onChanged);
    return () => {
      socket.off("adminOfficialMessagesChanged", onChanged);
    };
  }, [loadHistory]);

  const effectiveTargetPlayerId = humanPlayers.some((p) => p.id === targetPlayerId)
    ? targetPlayerId
    : "";

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = content.trim();
    if (!clean || sending) return;
    setSending(true);
    setFeedback(null);
    try {
      await createAdminOfficialMessage({
        scope: "room",
        kind: "room_notice",
        level,
        bannerPinned: level === "urgent",
        title: level === "urgent" ? "本房主持紧急提醒" : "本房主持消息",
        content: clean,
        targetRoomId: roomId,
        ...(effectiveTargetPlayerId ? { targetPlayerId: effectiveTargetPlayerId } : {}),
        ttlMinutes: 60,
        allowReactions: true,
      });
      setContent("");
      setFeedback({ kind: "ok", text: "已发送给目标玩家" });
      await loadHistory();
    } catch (err) {
      setFeedback({
        kind: "err",
        text: err instanceof Error ? err.message : "发送失败",
      });
    } finally {
      setSending(false);
    }
  };

  const handleRevoke = async (id: string) => {
    try {
      await revokeAdminOfficialMessage(id);
      await loadHistory();
    } catch (err) {
      setFeedback({
        kind: "err",
        text: err instanceof Error ? err.message : "撤回失败",
      });
    }
  };

  const activeCount = history.filter((item) => item.effectiveStatus === "active").length;

  return (
    <div
      style={{
        marginTop: "0.75rem",
        padding: "0.75rem 1rem",
        borderRadius: "0.9rem",
        background: "rgba(245,158,11,0.06)",
        border: "1px solid rgba(245,158,11,0.24)",
      }}
    >
      <form
        onSubmit={(e) => void handleSend(e)}
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: "0.55rem",
          alignItems: "center",
        }}
      >
        <span style={{ fontWeight: 800, color: "#fcd34d", fontSize: uiRem(0.84) }}>
          📣 本房快捷喊话
        </span>
        <select
          className="input"
          aria-label="喊话对象"
          value={effectiveTargetPlayerId}
          onChange={(e) => setTargetPlayerId(e.target.value)}
          style={{ width: "auto", padding: "0.32rem 0.55rem", fontSize: uiRem(0.8) }}
        >
          <option value="">本房全部真人（{humanPlayers.length}）</option>
          {humanPlayers.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
              {p.connected ? "" : " · 离线"}
            </option>
          ))}
        </select>
        <select
          className="input"
          aria-label="喊话级别"
          value={level}
          onChange={(e) => setLevel(e.target.value as OfficialMessageLevel)}
          style={{ width: "auto", padding: "0.32rem 0.55rem", fontSize: uiRem(0.8) }}
        >
          <option value="normal">普通提醒</option>
          <option value="urgent">顶部紧急条</option>
        </select>
        <input
          type="text"
          className="input"
          value={content}
          onChange={(e) => setContent(e.target.value)}
          maxLength={300}
          placeholder="输入要发给本房（或指定玩家）的提示，回车即发…"
          style={{ flex: 1, minWidth: "13rem", padding: "0.35rem 0.65rem", fontSize: uiRem(0.82) }}
        />
        <button
          type="submit"
          className="btn btn-gold btn-sm"
          disabled={!content.trim() || sending}
        >
          {sending ? "发送中…" : "发送"}
        </button>
        {history.length > 0 && (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setHistoryOpen((v) => !v)}
          >
            {historyOpen ? "收起记录" : `本房记录 (${activeCount}/${history.length})`}
          </button>
        )}
        {feedback && (
          <span
            style={{
              fontSize: uiRem(0.76),
              color: feedback.kind === "ok" ? "#6ee7b7" : "#fca5a5",
            }}
          >
            {feedback.text}
          </span>
        )}
      </form>

      {historyOpen && history.length > 0 && (
        <div
          style={{
            marginTop: "0.65rem",
            paddingTop: "0.65rem",
            borderTop: "1px solid rgba(255,255,255,0.08)",
            display: "flex",
            flexDirection: "column",
            gap: "0.45rem",
          }}
        >
          {history.map((item) => (
            <div
              key={item.id}
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: "0.5rem",
                fontSize: uiRem(0.78),
                color: item.effectiveStatus === "active" ? "#e2e8f0" : "#94a3b8",
              }}
            >
              <span>
                <strong>{item.level === "urgent" ? "⚠️" : "💬"}</strong>{" "}
                <span style={{ color: "#fde68a" }}>
                  [{item.targetPlayerName || "本房全体"}]
                </span>{" "}
                {item.content}
              </span>
              <span style={{ display: "inline-flex", alignItems: "center", gap: "0.6rem" }}>
                <span style={{ color: "#94a3b8" }}>
                  👁 {item.stats.readCount} · ✅ {item.stats.ackCount} · 👍 {item.stats.likeCount} · 👎 {item.stats.dislikeCount}
                </span>
                {item.effectiveStatus === "active" ? (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ padding: "0.12rem 0.45rem", fontSize: uiRem(0.72) }}
                    onClick={() => void handleRevoke(item.id)}
                  >
                    撤回
                  </button>
                ) : (
                  <span style={{ fontSize: uiRem(0.72) }}>
                    {item.effectiveStatus === "revoked" ? "已撤回" : "已过期"}
                  </span>
                )}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
