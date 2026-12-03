import React, { useEffect, useState } from "react";
import { SessionReplayView } from "../components/replay/SessionReplayView";
import type { SessionReplayReport } from "../components/replay/replayTypes";
import { uiRem } from "../utils/typography";
import { adminApiUrl, adminAuthHeaders } from "./adminFetch";
import type { SessionListItem } from "./sessionTypes";

interface Props {
  session: SessionListItem;
  onBack: () => void;
}

async function downloadProductExport(sessionId: string, format: "xlsx" | "json") {
  const res = await fetch(
    adminApiUrl(`/api/admin/sessions/${encodeURIComponent(sessionId)}/export?format=${format}`),
    { headers: adminAuthHeaders() }
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error ?? res.statusText);
  }
  const blob = await res.blob();
  const cd = res.headers.get("Content-Disposition") ?? "";
  const match = /filename\*=UTF-8''([^;]+)/i.exec(cd);
  const filename = match ? decodeURIComponent(match[1]) : `session_${sessionId.slice(0, 8)}.${format}`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export const ProductSessionPage: React.FC<Props> = ({ session, onBack }) => {
  const [state, setState] = useState<{
    sessionId: string;
    report: SessionReplayReport | null;
    error: string | null;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(adminApiUrl(`/api/admin/sessions/${encodeURIComponent(session.sessionId)}/replay`), {
      headers: adminAuthHeaders(),
    })
      .then(async (res) => {
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          throw new Error((err as { error?: string }).error || `加载失败 (${res.status})`);
        }
        return (await res.json()) as SessionReplayReport;
      })
      .then((report) => {
        if (!cancelled) setState({ sessionId: session.sessionId, report, error: null });
      })
      .catch((err) => {
        if (!cancelled) {
          setState({
            sessionId: session.sessionId,
            report: null,
            error: err instanceof Error ? err.message : "加载复盘失败",
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [session.sessionId]);

  const loading = state?.sessionId !== session.sessionId;
  const report = state?.sessionId === session.sessionId ? state.report : null;
  const error = state?.sessionId === session.sessionId ? state.error : null;

  if (loading) {
    return (
      <div style={{ minHeight: "100vh", background: "#070b14", padding: "3rem", color: "#94a3b8", textAlign: "center" }}>
        正在生成全景复盘战报…
      </div>
    );
  }

  if (error || !report) {
    return (
      <div style={{ minHeight: "100vh", background: "#070b14", padding: "2rem 1.5rem", color: "#e2e8f0" }}>
        <div style={{ maxWidth: "760px", margin: "0 auto" }}>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onBack} style={{ marginBottom: "1rem" }}>
            ← 返回历史场次
          </button>
          <div
            style={{
              padding: "1.5rem",
              borderRadius: "0.85rem",
              background: "rgba(239,68,68,0.1)",
              border: "1px solid rgba(239,68,68,0.35)",
              color: "#fca5a5",
              fontSize: uiRem(0.88),
            }}
          >
            {error || "无法载入本场复盘数据（可能是仅含榜单迁移数据的旧场次）"}
          </div>
        </div>
      </div>
    );
  }

  return (
    <SessionReplayView
      report={report}
      backLabel="返回历史场次"
      onBack={onBack}
      onDownload={(format) => downloadProductExport(session.sessionId, format)}
    />
  );
};
