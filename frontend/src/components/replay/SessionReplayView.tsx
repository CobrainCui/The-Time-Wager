import React, { useState } from "react";
import { uiRem } from "../../utils/typography";
import { ReplayCommsAndPredictionsTab } from "./ReplayCommsAndPredictionsTab";
import { ReplayMetricsTableTab } from "./ReplayMetricsTableTab";
import { ReplayOverviewTab } from "./ReplayOverviewTab";
import { ReplayStorylineTab } from "./ReplayStorylineTab";
import type { SessionReplayReport } from "./replayTypes";

type ReplayTab = "overview" | "storyline" | "metrics" | "comms";

interface Props {
  report: SessionReplayReport;
  backLabel: string;
  onBack: () => void;
  onDownload?: (format: "xlsx" | "json") => Promise<void>;
  /** admin：全量运维视角；player：玩家视角（隐藏发牌号、质检、算力、底层模型与导出） */
  audience?: "admin" | "player";
}

function formatDateTime(ts: number | null): string {
  if (!ts) return "—";
  return new Date(ts).toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatDuration(start: number | null, end: number | null): string {
  if (!start || !end || end <= start) return "—";
  const mins = Math.round((end - start) / 60_000);
  if (mins < 1) return "不足 1 分钟";
  if (mins < 60) return `${mins} 分钟`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h} 小时 ${m} 分` : `${h} 小时`;
}

export const SessionReplayView: React.FC<Props> = ({
  report,
  backLabel,
  onBack,
  onDownload,
  audience = "admin",
}) => {
  const isPlayerAudience = audience === "player";
  const [tab, setTab] = useState<ReplayTab>("overview");
  const [selectedPlayerId, setSelectedPlayerId] = useState<string>("all");
  const [focusedRound, setFocusedRound] = useState<number | null>(null);
  const [busyDownload, setBusyDownload] = useState<"xlsx" | "json" | null>(null);

  const handleDownload = async (format: "xlsx" | "json") => {
    if (!onDownload) return;
    setBusyDownload(format);
    try {
      await onDownload(format);
    } finally {
      setBusyDownload(null);
    }
  };

  const handleJumpToRound = (globalRound: number) => {
    setFocusedRound(globalRound);
    setSelectedPlayerId("all");
    setTab("storyline");
    window.setTimeout(() => {
      document.getElementById(`replay-round-${globalRound}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 60);
  };

  const handleTrackPlayer = (playerId: string) => {
    setSelectedPlayerId(playerId);
    setFocusedRound(null);
    setTab("storyline");
  };

  const totalActions = report.rounds.reduce((s, r) => s + r.entries.length, 0);

  return (
    <div style={{ minHeight: "100vh", background: "#070b14", padding: "1.75rem 1.5rem", color: "#e2e8f0" }}>
      <div style={{ maxWidth: "1380px", margin: "0 auto" }}>
        {/* 顶栏 */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
            flexWrap: "wrap",
            gap: "1rem",
            marginBottom: "1.15rem",
          }}
        >
          <div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={onBack} style={{ marginBottom: "0.55rem" }}>
              ← {backLabel}
            </button>
            <div style={{ display: "flex", alignItems: "center", gap: "0.6rem", flexWrap: "wrap" }}>
              <h1 style={{ margin: 0, fontSize: "1.7rem", fontWeight: 900, color: "#fbbf24" }}>
                {report.meta.communityName}
              </h1>
              <span
                style={{
                  fontSize: uiRem(0.72),
                  padding: "0.18rem 0.55rem",
                  borderRadius: "9999px",
                  background: "rgba(56,189,248,0.16)",
                  color: "#7dd3fc",
                  fontWeight: 700,
                }}
              >
                {report.mode === "lab" ? "🧪 6AI 实验室复盘" : "🎮 正式对局复盘"}
              </span>
              {!isPlayerAudience && report.meta.qc && (
                <span
                  style={{
                    fontSize: uiRem(0.72),
                    padding: "0.18rem 0.55rem",
                    borderRadius: "9999px",
                    background: report.meta.qc.valid ? "rgba(16,185,129,0.16)" : "rgba(239,68,68,0.16)",
                    color: report.meta.qc.valid ? "#6ee7b7" : "#fca5a5",
                    fontWeight: 700,
                  }}
                >
                  {report.meta.qc.valid ? "✅ 体检通过" : "❌ 未通过体检"}
                </span>
              )}
            </div>
            <div style={{ fontSize: uiRem(0.8), color: "var(--color-text-muted)", marginTop: "0.35rem" }}>
              房间 {report.meta.roomId}
              {!isPlayerAudience && report.meta.condition ? ` · 条件：${report.meta.condition}` : ""}
              {!isPlayerAudience && report.meta.seed != null ? ` · 发牌号 ${report.meta.seed}` : ""}
              {report.meta.eraTheme ? ` · 时代主题：${report.meta.eraTheme}` : ""}
              {" · "}时长：{formatDuration(report.meta.sessionStartedAt, report.meta.completedAt)}
              {" · "}完成于 {formatDateTime(report.meta.completedAt)}
              {isPlayerAudience ? " · 已公开 AI 内心推演与公开战况，其他真人私聊已隐藏" : ""}
            </div>
          </div>

          {!isPlayerAudience && onDownload && (
            <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={busyDownload !== null}
                onClick={() => void handleDownload("xlsx")}
              >
                {busyDownload === "xlsx" ? "生成中…" : "📊 下载精装 Excel"}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={busyDownload !== null}
                onClick={() => void handleDownload("json")}
              >
                {busyDownload === "json" ? "生成中…" : "📄 下载 JSON 原始档"}
              </button>
            </div>
          )}
        </div>

        {/* 4 页签导航 */}
        <div
          style={{
            display: "flex",
            gap: "0.5rem",
            flexWrap: "wrap",
            marginBottom: "1.2rem",
            paddingBottom: "0.75rem",
            borderBottom: "1px solid rgba(255,255,255,0.1)",
          }}
        >
          {(
            [
              ["overview", "⚡ 10秒战报总览"],
              ["storyline", `🎬 回合故事线 (${totalActions} 步)`],
              ["metrics", "📋 完整成绩与指标"],
              [
                "comms",
                report.predictions.length > 0
                  ? `💬 沟通与排名预测 (${report.chats.length} / ${report.predictions.length})`
                  : `💬 完整沟通记录 (${report.chats.length})`,
              ],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={`btn btn-sm ${tab === key ? "btn-primary" : "btn-ghost"}`}
              style={
                tab === key
                  ? {
                      border: "1.5px solid #fbbf24",
                      background: "rgba(251,191,36,0.22)",
                      color: "#fef08a",
                    }
                  : undefined
              }
              onClick={() => setTab(key)}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === "overview" && (
          <ReplayOverviewTab
            report={report}
            onJumpToRound={handleJumpToRound}
            onTrackPlayer={handleTrackPlayer}
          />
        )}

        {tab === "storyline" && (
          <ReplayStorylineTab
            report={report}
            selectedPlayerId={selectedPlayerId}
            onSelectPlayerId={setSelectedPlayerId}
            focusedRound={focusedRound}
            audience={audience}
          />
        )}

        {tab === "metrics" && (
          <ReplayMetricsTableTab report={report} onTrackPlayer={handleTrackPlayer} audience={audience} />
        )}

        {tab === "comms" && <ReplayCommsAndPredictionsTab report={report} />}
      </div>
    </div>
  );
};
