import React, { useMemo, useState } from "react";
import { uiRem } from "../../utils/typography";
import { FATE_SKETCH_PERSONA_COLORS } from "../../config/personaConfig";
import { MetricLabel } from "./MetricLabel";
import type { ReplayPlayerMetrics, SessionReplayReport } from "./replayTypes";

interface Props {
  report: SessionReplayReport;
  onTrackPlayer: (playerId: string) => void;
  audience?: "admin" | "player";
}

type SortKey = "rank" | "wealth" | "longShare" | "messages" | "transfers" | "predictionTau";

function formatQuota(n: number): string {
  if (n >= 10_000) return `${(n / 10_000).toFixed(1)} 万`;
  return n.toLocaleString();
}

export const ReplayMetricsTableTab: React.FC<Props> = ({
  report,
  onTrackPlayer,
  audience = "admin",
}) => {
  const isPlayerAudience = audience === "player";
  const [sortKey, setSortKey] = useState<SortKey>("rank");

  const sortedPlayers = useMemo(() => {
    const list = [...report.metrics.players];
    list.sort((a: ReplayPlayerMetrics, b: ReplayPlayerMetrics) => {
      if (sortKey === "rank") return a.finalRank - b.finalRank;
      if (sortKey === "wealth") return b.finalWealth - a.finalWealth;
      if (sortKey === "longShare") return b.longShare - a.longShare;
      if (sortKey === "messages") {
        return (
          b.publicMessages +
          b.customGroupMessages +
          b.privateMessages -
          (a.publicMessages + a.customGroupMessages + a.privateMessages)
        );
      }
      if (sortKey === "transfers") return b.transfersSent - a.transfersSent;
      return (b.predictionTau ?? -2) - (a.predictionTau ?? -2);
    });
    return list;
  }, [report.metrics.players, sortKey]);

  return (
    <div
      style={{
        padding: "1rem 1.15rem",
        borderRadius: "0.9rem",
        background: "var(--color-bg-card)",
        border: "1px solid var(--color-border)",
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "0.6rem",
          marginBottom: "0.85rem",
        }}
      >
        <strong style={{ color: "#fbbf24", fontSize: uiRem(0.95) }}>
          📋 玩家成绩与行为全指标表
        </strong>
        <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap", alignItems: "center" }}>
          <span style={{ fontSize: uiRem(0.74), color: "#94a3b8" }}>排序：</span>
          {(
            [
              ["rank", "名次"],
              ["wealth", "财富"],
              ["longShare", "长线占比"],
              ["messages", "发言数"],
              ["transfers", "转出次数"],
              ...(report.mode === "lab" ? ([["predictionTau", "预测准度"]] as const) : []),
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              className={`btn btn-sm ${sortKey === k ? "btn-primary" : "btn-ghost"}`}
              onClick={() => setSortKey(k)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", fontSize: uiRem(0.76), borderCollapse: "collapse" }}>
          <thead>
            <tr style={{ color: "#94a3b8", textAlign: "right", borderBottom: "1px solid rgba(255,255,255,0.1)" }}>
              <th style={{ textAlign: "left", padding: "0.45rem" }}>玩家 / 身份</th>
              <th style={{ padding: "0.45rem" }}>名次 / 财富</th>
              <th style={{ textAlign: "left", padding: "0.45rem" }}>最终人格</th>
              <th style={{ textAlign: "left", padding: "0.45rem" }}>
                <MetricLabel glossaryKey="socialRank" labelOverride="社交评级" />
              </th>
              <th style={{ padding: "0.45rem" }}>
                <MetricLabel glossaryKey="longShare" labelOverride="长/短/风" />
              </th>
              <th style={{ padding: "0.45rem" }}>转出/转入</th>
              <th style={{ padding: "0.45rem" }}>
                <MetricLabel glossaryKey="transferReturnRate" />
              </th>
              <th style={{ padding: "0.45rem" }}>公/小群/私聊</th>
              <th style={{ padding: "0.45rem" }}>
                <MetricLabel glossaryKey="outDegree" labelOverride="出度/入度" />
              </th>
              <th style={{ padding: "0.45rem" }}>
                <MetricLabel glossaryKey="attackCount" labelOverride="攻/被攻" />
              </th>
              <th style={{ padding: "0.45rem" }}>
                <MetricLabel glossaryKey="auctionSpend" labelOverride="拍买/花费" />
              </th>
              {report.mode === "lab" && (
                <th style={{ padding: "0.45rem" }}>
                  <MetricLabel glossaryKey="predictionTau" labelOverride="τ / MAE" />
                </th>
              )}
              {!isPlayerAudience && (
                <th style={{ padding: "0.45rem" }}>
                  <MetricLabel glossaryKey="tokensUsed" />
                </th>
              )}
              <th style={{ padding: "0.45rem" }}>操作</th>
            </tr>
          </thead>
          <tbody>
            {sortedPlayers.map((p) => (
              <tr
                key={p.playerId}
                style={{ borderTop: "1px solid rgba(255,255,255,0.06)", textAlign: "right" }}
              >
                <td style={{ textAlign: "left", padding: "0.5rem 0.45rem" }}>
                  <div style={{ fontWeight: 700, color: p.isAI ? "#7dd3fc" : "#fbbf24" }}>
                    {p.name} {p.isAI ? "🤖" : "🧑"}
                  </div>
                  <div style={{ fontSize: uiRem(0.68), color: "#94a3b8" }}>
                    {p.isAI ? (isPlayerAudience ? "AI 玩家" : p.model || "AI 玩家") : "真人玩家"}
                  </div>
                </td>
                <td style={{ padding: "0.5rem 0.45rem", fontFamily: "var(--font-mono)" }}>
                  <span style={{ color: "#94a3b8", marginRight: "0.3rem" }}>#{p.finalRank}</span>
                  <strong style={{ color: p.finalWealth < 0 ? "#fda4af" : "#f8fafc" }}>
                    {p.finalWealth}
                  </strong>
                </td>
                <td style={{ textAlign: "left", padding: "0.5rem 0.45rem" }}>
                  {p.fatePersona ? (
                    <span
                      style={{
                        color: FATE_SKETCH_PERSONA_COLORS[p.fatePersona] || "#93c5fd",
                        fontWeight: 700,
                      }}
                    >
                      {p.fatePersona}
                    </span>
                  ) : (
                    <span style={{ color: "#64748b" }}>—</span>
                  )}
                </td>
                <td
                  style={{ textAlign: "left", padding: "0.5rem 0.45rem" }}
                  title={
                    p.socialScore != null
                      ? `存在感 ${p.socialPresenceScore ?? p.socialScore} · 综合 ${p.socialScore}分${
                          p.socialObjectiveScore != null
                            ? `（实际互动 ${p.socialObjectiveScore}${
                                p.socialChatScore != null ? ` / 聊天质量 ${p.socialChatScore}` : ""
                              }）`
                            : ""
                        }${
                          p.socialGoodwill != null && p.socialScheming != null
                            ? ` · 真诚共赢 ${p.socialGoodwill} / 攻心设局 ${p.socialScheming}`
                            : ""
                        }${p.uniquePartners != null ? ` · 联结 ${p.uniquePartners} 人` : ""}${
                          p.socialRankReason ? ` · ${p.socialRankReason}` : ""
                        }`
                      : p.socialRankReason || undefined
                  }
                >
                  <strong style={{ color: "#fbbf24", marginRight: "0.35rem" }}>
                    {p.socialRank ?? "—"}
                    {p.socialScore != null ? ` · ${p.socialScore}分` : ""}
                  </strong>
                  <span style={{ fontSize: uiRem(0.7), color: "#cbd5e1" }}>
                    {p.socialRankReason || ""}
                  </span>
                </td>
                <td style={{ padding: "0.5rem 0.45rem", fontFamily: "var(--font-mono)" }}>
                  {Math.round(p.longShare * 100)}% / {Math.round(p.shortShare * 100)}% /{" "}
                  {Math.round(p.riskShare * 100)}%
                </td>
                <td style={{ padding: "0.5rem 0.45rem" }}>
                  {p.transfersSent}({p.transferAmountSent}) / {p.transfersReceived}({p.transferAmountReceived})
                </td>
                <td style={{ padding: "0.5rem 0.45rem" }}>
                  {Math.round(p.transferReturnRate * 100)}%
                </td>
                <td style={{ padding: "0.5rem 0.45rem" }}>
                  {p.publicMessages} / {p.customGroupMessages} / {p.privateMessages}
                </td>
                <td style={{ padding: "0.5rem 0.45rem" }}>
                  {p.outDegree} / {p.inDegree}
                </td>
                <td style={{ padding: "0.5rem 0.45rem" }}>
                  <span style={{ color: p.attacksInitiated > 0 ? "#fca5a5" : undefined }}>
                    {p.attacksInitiated}
                  </span>{" "}
                  / {p.attacksReceived}
                </td>
                <td style={{ padding: "0.5rem 0.45rem" }}>
                  {p.auctionWins} 次 / {p.auctionSpend}
                </td>
                {report.mode === "lab" && (
                  <td style={{ padding: "0.5rem 0.45rem", fontFamily: "var(--font-mono)" }}>
                    {p.predictionTau ?? "—"} / {p.predictionMae ?? "—"}
                  </td>
                )}
                {!isPlayerAudience && (
                  <td style={{ padding: "0.5rem 0.45rem" }}>
                    {p.tokensUsed > 0 ? formatQuota(p.tokensUsed) : "—"}
                  </td>
                )}
                <td style={{ padding: "0.5rem 0.45rem" }}>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => onTrackPlayer(p.playerId)}
                  >
                    追踪 Ta →
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
