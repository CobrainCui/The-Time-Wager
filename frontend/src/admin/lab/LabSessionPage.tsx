import React, { useEffect, useState } from "react";
import { SessionReplayView } from "../../components/replay/SessionReplayView";
import type { SessionReplayReport } from "../../components/replay/replayTypes";
import { uiRem } from "../../utils/typography";
import { downloadLabFile, fetchLabSessionReplay } from "./labApi";
import type { LabSessionListItem } from "./LabTypes";

interface Props {
  session: LabSessionListItem;
  onBack: () => void;
}

export const LabSessionPage: React.FC<Props> = ({ session, onBack }) => {
  const [fetched, setFetched] = useState<{
    sessionId: string;
    report: SessionReplayReport | null;
    error: string | null;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchLabSessionReplay(session.sessionId)
      .then((report) => {
        if (!cancelled) setFetched({ sessionId: session.sessionId, report, error: null });
      })
      .catch((e) => {
        if (!cancelled) {
          setFetched({
            sessionId: session.sessionId,
            report: null,
            error: e instanceof Error ? e.message : "加载档案失败",
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [session.sessionId]);

  const loading = fetched?.sessionId !== session.sessionId;
  const report = fetched?.sessionId === session.sessionId ? fetched.report : null;
  const error = fetched?.sessionId === session.sessionId ? fetched.error : null;

  if (loading) {
    return (
      <div style={{ minHeight: "100vh", background: "#070b14", padding: "3rem", textAlign: "center", color: "#94a3b8" }}>
        正在生成 6AI 全景复盘战报…
      </div>
    );
  }

  if (error || !report) {
    return (
      <div style={{ minHeight: "100vh", background: "#070b14", padding: "2rem 1.5rem", color: "#e2e8f0" }}>
        <div style={{ maxWidth: "860px", margin: "0 auto" }}>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onBack} style={{ marginBottom: "1rem" }}>
            ← 返回 6AI 实验室
          </button>
          <div
            style={{
              padding: "1.5rem",
              color: "#fca5a5",
              background: "rgba(239,68,68,0.1)",
              borderRadius: "0.75rem",
              fontSize: uiRem(0.88),
            }}
          >
            {error || "无法加载该实验档案"}
          </div>
        </div>
      </div>
    );
  }

  return (
    <SessionReplayView
      report={report}
      backLabel="返回 6AI 实验室"
      onBack={onBack}
      onDownload={(format) =>
        downloadLabFile(
          `/api/admin/lab/sessions/${encodeURIComponent(session.sessionId)}/export?format=${format}`,
          `${session.condition}_${session.sessionId.slice(0, 8)}.${format}`
        )
      }
    />
  );
};
