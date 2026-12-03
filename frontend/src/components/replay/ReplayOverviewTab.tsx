import React, { useMemo } from "react";
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Tooltip,
  Legend,
} from "chart.js";
import { Line } from "react-chartjs-2";
import { uiRem } from "../../utils/typography";
import { MetricLabel } from "./MetricLabel";
import type { SessionReplayReport } from "./replayTypes";

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Tooltip, Legend);

interface Props {
  report: SessionReplayReport;
  onJumpToRound: (globalRound: number) => void;
  onTrackPlayer: (playerId: string) => void;
}

const LINE_COLORS = ["#fbbf24", "#38bdf8", "#34d399", "#f472b6", "#a78bfa", "#fb7185"];

const INTERACTION_MODE_LABELS: Record<string, string> = {
  guided_two_step: "温和协商 · 先聊后投",
  free_two_step: "自由语气 · 先聊后投",
  free_one_step: "彻底放手 · 一步直出",
};

const THINKING_MODE_LABELS: Record<string, string> = {
  fast: "极速直答（关长思考）",
  moderate: "适度思考（推荐）",
  deep: "深度长思考",
};

function formatQuota(n: number | undefined): string {
  const num = Number(n ?? 0);
  if (num >= 10_000) return `${(num / 10_000).toFixed(1)} 万`;
  return num.toLocaleString();
}

export const ReplayOverviewTab: React.FC<Props> = ({
  report,
  onJumpToRound,
  onTrackPlayer,
}) => {
  const { metrics, players, highlights, interactionMatrix } = report;
  const g = metrics.game;

  const leader = players[0];
  const mostSocial = [...metrics.players].sort(
    (a, b) =>
      b.publicMessages +
      b.customGroupMessages +
      b.privateMessages -
      (a.publicMessages + a.customGroupMessages + a.privateMessages)
  )[0];
  const mostAttack = [...metrics.players].sort((a, b) => b.attacksInitiated - a.attacksInitiated)[0];
  const bestPredictor = [...metrics.players]
    .filter((p) => p.predictionTau != null)
    .sort((a, b) => (b.predictionTau ?? -2) - (a.predictionTau ?? -2))[0];

  const maxHistoryLen = useMemo(() => {
    let m = 1;
    for (const p of players) m = Math.max(m, p.wealthHistory.length);
    return m;
  }, [players]);

  const wealthChartData = useMemo(() => {
    const labels = Array.from({ length: maxHistoryLen }, (_, idx) =>
      idx === 0 ? "开局" : `第${idx}轮`
    );
    return {
      labels,
      datasets: players.map((p, idx) => {
        const color = LINE_COLORS[idx % LINE_COLORS.length];
        return {
          label: `${p.name} (${p.isAI ? "AI" : "真人"})`,
          data: p.wealthHistory,
          borderColor: color,
          backgroundColor: `${color}22`,
          borderWidth: p.isAI ? 2 : 3,
          borderDash: p.isAI && report.mode === "product" ? [5, 4] : undefined,
          pointRadius: 3,
          tension: 0.25,
        };
      }),
    };
  }, [players, maxHistoryLen, report.mode]);

  const wealthChartOptions = useMemo(
    () => ({
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          position: "bottom" as const,
          labels: { color: "#cbd5e1", boxWidth: 12, font: { size: 11 } },
        },
      },
      scales: {
        x: {
          ticks: { color: "#94a3b8", font: { size: 11 } },
          grid: { color: "rgba(255,255,255,0.05)" },
        },
        y: {
          ticks: { color: "#94a3b8", font: { size: 11 } },
          grid: { color: "rgba(255,255,255,0.06)" },
        },
      },
    }),
    []
  );

  const matrixLookup = useMemo(() => {
    const map = new Map<string, (typeof interactionMatrix)[number]>();
    for (const cell of interactionMatrix) {
      map.set(`${cell.fromId}->${cell.toId}`, cell);
    }
    return map;
  }, [interactionMatrix]);

  const exp = report.meta.experiment;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1.1rem" }}>
      {/* 1. 核心战报指标卡（术语 + ? 悬停大白话 + 精确数值） */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
          gap: "0.75rem",
        }}
      >
        <div
          style={{
            padding: "0.9rem 1rem",
            borderRadius: "0.85rem",
            background: "linear-gradient(135deg, rgba(251,191,36,0.12), rgba(245,158,11,0.04))",
            border: "1px solid rgba(251,191,36,0.3)",
          }}
        >
          <div style={{ fontSize: uiRem(0.76), color: "#fde68a" }}>
            <MetricLabel glossaryKey="totalWealth" />
          </div>
          <div
            style={{
              fontSize: uiRem(1.45),
              fontWeight: 900,
              color: "#fbbf24",
              fontFamily: "var(--font-mono)",
              marginTop: "0.25rem",
            }}
          >
            {g.totalWealth.toLocaleString()}
          </div>
          <div style={{ fontSize: uiRem(0.72), color: "#cbd5e1", marginTop: "0.2rem" }}>
            首富：{leader ? `${leader.name} (${leader.wealth})` : "—"}
          </div>
        </div>

        <div
          style={{
            padding: "0.9rem 1rem",
            borderRadius: "0.85rem",
            background: "var(--color-bg-card)",
            border: "1px solid var(--color-border)",
          }}
        >
          <div style={{ fontSize: uiRem(0.76), color: "#94a3b8" }}>
            <MetricLabel glossaryKey="giniNonNegative" />
          </div>
          <div
            style={{
              fontSize: uiRem(1.35),
              fontWeight: 800,
              color: "#f8fafc",
              fontFamily: "var(--font-mono)",
              marginTop: "0.25rem",
            }}
          >
            {g.giniNonNegative}
          </div>
          <div style={{ fontSize: uiRem(0.72), color: "#cbd5e1", marginTop: "0.2rem" }}>
            <MetricLabel glossaryKey="wealthRange" />：{g.wealthRange}（
            {g.giniNonNegative >= 0.35 ? "分化较大" : g.giniNonNegative >= 0.2 ? "中等分化" : "较均衡"}）
          </div>
        </div>

        <div
          style={{
            padding: "0.9rem 1rem",
            borderRadius: "0.85rem",
            background: "var(--color-bg-card)",
            border: "1px solid var(--color-border)",
          }}
        >
          <div style={{ fontSize: uiRem(0.76), color: "#94a3b8" }}>
            <MetricLabel glossaryKey="transferReciprocity" />
          </div>
          <div
            style={{
              fontSize: uiRem(1.35),
              fontWeight: 800,
              color: "#6ee7b7",
              fontFamily: "var(--font-mono)",
              marginTop: "0.25rem",
            }}
          >
            {Math.round(g.transferReciprocity * 100)}%
          </div>
          <div style={{ fontSize: uiRem(0.72), color: "#cbd5e1", marginTop: "0.2rem" }}>
            转账 {g.transferCount} 笔（总额 {g.transferVolume}）· 话痨王：
            {mostSocial ? mostSocial.name : "—"}
          </div>
        </div>

        <div
          style={{
            padding: "0.9rem 1rem",
            borderRadius: "0.85rem",
            background: "var(--color-bg-card)",
            border: "1px solid var(--color-border)",
          }}
        >
          <div style={{ fontSize: uiRem(0.76), color: "#94a3b8" }}>
            {report.mode === "lab" ? (
              <MetricLabel glossaryKey="predictionTau" labelOverride="平均 Kendall τ" />
            ) : (
              <MetricLabel glossaryKey="attackCount" />
            )}
          </div>
          <div
            style={{
              fontSize: uiRem(1.35),
              fontWeight: 800,
              color: "#7dd3fc",
              fontFamily: "var(--font-mono)",
              marginTop: "0.25rem",
            }}
          >
            {report.mode === "lab"
              ? g.meanPredictionTau ?? "—"
              : `${g.attackCount} 次`}
          </div>
          <div style={{ fontSize: uiRem(0.72), color: "#cbd5e1", marginTop: "0.2rem" }}>
            {report.mode === "lab"
              ? `名次 MAE：${g.meanPredictionMae ?? "—"} · 最准：${bestPredictor ? bestPredictor.name : "—"}`
              : `拍卖花费 ${g.auctionSpend} · 最爱搞事：${mostAttack && mostAttack.attacksInitiated > 0 ? `${mostAttack.name}(${mostAttack.attacksInitiated}次)` : "无"}`}
          </div>
        </div>
      </div>

      {/* 2. 产品版专属：真人 vs AI 速览对照 */}
      {metrics.humanVsAi && (
        <div
          style={{
            padding: "0.9rem 1.1rem",
            borderRadius: "0.9rem",
            background: "linear-gradient(135deg, rgba(56,189,248,0.08), rgba(168,85,247,0.06))",
            border: "1px solid rgba(56,189,248,0.28)",
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: "0.5rem",
              marginBottom: "0.65rem",
            }}
          >
            <strong style={{ color: "#7dd3fc", fontSize: uiRem(0.92) }}>
              ⚖️ 真人玩家 vs AI 玩家对照速览
            </strong>
            <span style={{ fontSize: uiRem(0.74), color: "#94a3b8" }}>
              真人 {metrics.humanVsAi.human.count} 名 · AI {metrics.humanVsAi.ai.count} 名
            </span>
          </div>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", fontSize: uiRem(0.78), borderCollapse: "collapse" }}>
              <thead>
                <tr style={{ color: "#94a3b8", textAlign: "right" }}>
                  <th style={{ textAlign: "left", padding: "0.35rem" }}>阵营</th>
                  <th style={{ padding: "0.35rem" }}>平均财富</th>
                  <th style={{ padding: "0.35rem" }}>
                    <MetricLabel glossaryKey="avgRank" />
                  </th>
                  <th style={{ padding: "0.35rem" }}>
                    <MetricLabel glossaryKey="longShare" />
                  </th>
                  <th style={{ padding: "0.35rem" }}>
                    <MetricLabel glossaryKey="riskShare" />
                  </th>
                  <th style={{ padding: "0.35rem" }}>人均发言</th>
                  <th style={{ padding: "0.35rem" }}>人均转出</th>
                  <th style={{ padding: "0.35rem" }}>人均干扰</th>
                  <th style={{ padding: "0.35rem" }}>人均拍卖花费</th>
                </tr>
              </thead>
              <tbody>
                {[
                  { label: "🧑 真人阵营", color: "#fbbf24", data: metrics.humanVsAi.human },
                  { label: "🤖 AI 阵营", color: "#7dd3fc", data: metrics.humanVsAi.ai },
                ].map((row) => (
                  <tr key={row.label} style={{ borderTop: "1px solid rgba(255,255,255,0.07)", textAlign: "right" }}>
                    <td style={{ textAlign: "left", padding: "0.45rem 0.35rem", fontWeight: 800, color: row.color }}>
                      {row.label} ({row.data.count})
                    </td>
                    <td style={{ padding: "0.45rem 0.35rem", fontFamily: "var(--font-mono)", fontWeight: 700 }}>
                      {row.data.avgWealth}
                    </td>
                    <td style={{ padding: "0.45rem 0.35rem" }}>#{row.data.avgRank}</td>
                    <td style={{ padding: "0.45rem 0.35rem" }}>{Math.round(row.data.avgLongShare * 100)}%</td>
                    <td style={{ padding: "0.45rem 0.35rem" }}>{Math.round(row.data.avgRiskShare * 100)}%</td>
                    <td style={{ padding: "0.45rem 0.35rem" }}>{row.data.avgMessages}</td>
                    <td style={{ padding: "0.45rem 0.35rem" }}>{row.data.avgTransfersSent}</td>
                    <td style={{ padding: "0.45rem 0.35rem" }}>{row.data.avgAttacksInitiated}</td>
                    <td style={{ padding: "0.45rem 0.35rem" }}>{row.data.avgAuctionSpend}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 3. 本局高光时刻（自动提炼，点击跳到对应轮次） */}
      <div
        style={{
          padding: "0.95rem 1.1rem",
          borderRadius: "0.9rem",
          background: "var(--color-bg-card)",
          border: "1px solid var(--color-border)",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "0.65rem" }}>
          <strong style={{ color: "#fbbf24", fontSize: uiRem(0.92) }}>⚡ 本局高光时刻</strong>
          <span style={{ fontSize: uiRem(0.72), color: "#94a3b8" }}>点击任意高光直接跳到那一轮看详情</span>
        </div>
        {highlights.length === 0 ? (
          <div style={{ fontSize: uiRem(0.78), color: "#94a3b8" }}>本局进程平稳，暂无明显转折事件记录</div>
        ) : (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: "0.55rem" }}>
            {highlights.map((hl) => (
              <button
                key={hl.id}
                type="button"
                onClick={() => onJumpToRound(hl.globalRound)}
                style={{
                  textAlign: "left",
                  padding: "0.55rem 0.75rem",
                  borderRadius: "0.65rem",
                  background: "rgba(15,23,42,0.75)",
                  border: "1px solid rgba(255,255,255,0.09)",
                  color: "#e2e8f0",
                  cursor: "pointer",
                }}
              >
                <div style={{ fontSize: uiRem(0.74), fontWeight: 800, color: "#fde68a" }}>
                  {hl.title} →
                </div>
                <div style={{ fontSize: uiRem(0.74), color: "#cbd5e1", marginTop: "0.18rem", lineHeight: 1.4 }}>
                  {hl.detail}
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* 4. 三张直观小图：8 轮财富折线 + 投资风格三色条 + 互动矩阵 */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))",
          gap: "1rem",
        }}
      >
        {/* 图1：财富走势 */}
        <div
          style={{
            padding: "1rem 1.1rem",
            borderRadius: "0.9rem",
            background: "var(--color-bg-card)",
            border: "1px solid var(--color-border)",
          }}
        >
          <div style={{ fontWeight: 800, color: "#fbbf24", fontSize: uiRem(0.9), marginBottom: "0.6rem" }}>
            📈 8 轮全员财富走势
          </div>
          <div style={{ height: "250px" }}>
            <Line data={wealthChartData} options={wealthChartOptions} />
          </div>
        </div>

        {/* 图2：投资风格三色比例条 */}
        <div
          style={{
            padding: "1rem 1.1rem",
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
              gap: "0.4rem",
              marginBottom: "0.7rem",
            }}
          >
            <strong style={{ color: "#fbbf24", fontSize: uiRem(0.9) }}>🎯 投资风格三色分布</strong>
            <div style={{ display: "flex", gap: "0.65rem", fontSize: uiRem(0.7), color: "#cbd5e1" }}>
              <span>🟦 长期</span>
              <span>🟩 短期</span>
              <span>🟧 风险</span>
            </div>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: "0.6rem" }}>
            {metrics.players.map((p) => {
              const l = Math.round(p.longShare * 100);
              const s = Math.round(p.shortShare * 100);
              const r = Math.max(0, 100 - l - s);
              const hasInv = p.totalInvestedEnergy > 0;
              return (
                <div key={p.playerId}>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      fontSize: uiRem(0.75),
                      marginBottom: "0.2rem",
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => onTrackPlayer(p.playerId)}
                      style={{
                        background: "none",
                        border: "none",
                        padding: 0,
                        color: p.isAI ? "#7dd3fc" : "#fbbf24",
                        fontWeight: 700,
                        cursor: "pointer",
                      }}
                    >
                      #{p.finalRank} {p.name} {p.isAI ? "🤖" : "🧑"}
                    </button>
                    <span style={{ color: "#94a3b8", fontFamily: "var(--font-mono)" }}>
                      {hasInv ? `长${l}% · 短${s}% · 风${r}%` : "无投入"}
                    </span>
                  </div>
                  <div
                    style={{
                      height: "10px",
                      borderRadius: "9999px",
                      background: "rgba(255,255,255,0.06)",
                      overflow: "hidden",
                      display: "flex",
                    }}
                  >
                    {hasInv && (
                      <>
                        <div style={{ width: `${l}%`, background: "#3b82f6" }} title={`长期 ${l}%`} />
                        <div style={{ width: `${s}%`, background: "#10b981" }} title={`短期 ${s}%`} />
                        <div style={{ width: `${r}%`, background: "#f59e0b" }} title={`风险 ${r}%`} />
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* 图3：全桌互动与冲突矩阵 */}
      <div
        style={{
          padding: "1rem 1.1rem",
          borderRadius: "0.9rem",
          background: "var(--color-bg-card)",
          border: "1px solid var(--color-border)",
          overflowX: "auto",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "0.5rem",
            marginBottom: "0.65rem",
          }}
        >
          <strong style={{ color: "#fbbf24", fontSize: uiRem(0.9) }}>🤝 全桌社交与冲突关系矩阵</strong>
          <span style={{ fontSize: uiRem(0.72), color: "#94a3b8" }}>
            行=发起人，列=接收人 · 💰转账次数 · 💬私聊条数 · ⚡道具针对次数
          </span>
        </div>
        <table style={{ width: "100%", fontSize: uiRem(0.73), borderCollapse: "collapse" }}>
          <thead>
            <tr>
              <th style={{ textAlign: "left", padding: "0.4rem", color: "#94a3b8" }}>发起 \ 对象</th>
              {players.map((col) => (
                <th key={col.id} style={{ padding: "0.4rem", textAlign: "center", color: "#cbd5e1" }}>
                  {col.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {players.map((row) => (
              <tr key={row.id} style={{ borderTop: "1px solid rgba(255,255,255,0.06)" }}>
                <td style={{ padding: "0.45rem 0.4rem", fontWeight: 700, color: row.isAI ? "#7dd3fc" : "#fbbf24" }}>
                  {row.name}
                </td>
                {players.map((col) => {
                  if (row.id === col.id) {
                    return (
                      <td key={col.id} style={{ textAlign: "center", color: "#475569", padding: "0.4rem" }}>
                        —
                      </td>
                    );
                  }
                  const c = matrixLookup.get(`${row.id}->${col.id}`);
                  const hasAny = c && (c.transferCount > 0 || c.privateMsgCount > 0 || c.attackCount > 0);
                  return (
                    <td
                      key={col.id}
                      style={{
                        textAlign: "center",
                        padding: "0.4rem",
                        background: c?.attackCount
                          ? "rgba(239,68,68,0.09)"
                          : c?.transferCount
                            ? "rgba(16,185,129,0.08)"
                            : undefined,
                      }}
                      title={
                        hasAny
                          ? `${row.name} → ${col.name}：转账 ${c.transferCount} 笔(共${c.transferAmount}) · 私聊 ${c.privateMsgCount} 条 · 道具干扰 ${c.attackCount} 次`
                          : "无直接交互"
                      }
                    >
                      {!hasAny ? (
                        <span style={{ color: "#475569" }}>·</span>
                      ) : (
                        <div style={{ display: "inline-flex", gap: "0.25rem", flexWrap: "wrap", justifyContent: "center" }}>
                          {c.transferCount > 0 && (
                            <span style={{ color: "#6ee7b7" }}>💰{c.transferCount}</span>
                          )}
                          {c.privateMsgCount > 0 && (
                            <span style={{ color: "#fde68a" }}>💬{c.privateMsgCount}</span>
                          )}
                          {c.attackCount > 0 && (
                            <span style={{ color: "#fca5a5" }}>⚡{c.attackCount}</span>
                          )}
                        </div>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* 实验室配置快照（可折叠） */}
      {report.mode === "lab" && exp && (
        <details
          style={{
            padding: "0.9rem 1.1rem",
            borderRadius: "0.9rem",
            background: "var(--color-bg-card)",
            border: "1px solid var(--color-border)",
          }}
        >
          <summary style={{ cursor: "pointer", fontWeight: 800, color: "#fbbf24", fontSize: uiRem(0.88) }}>
            ⚙️ 本局实验参数与规则开关快照（点击展开）
          </summary>
          <div style={{ marginTop: "0.65rem", fontSize: uiRem(0.78), lineHeight: 1.75, color: "#cbd5e1" }}>
            <div>
              交互流程：
              {INTERACTION_MODE_LABELS[String(exp.interactionMode ?? "guided_two_step")] || "温和协商 · 先聊后投"}
              {" · "}思考深度：
              {THINKING_MODE_LABELS[String(exp.thinkingMode ?? "moderate")] || "适度思考"}
              {" · "}单 AI 预算：{formatQuota(Number(exp.tokenBudgetPerAgent ?? 0))}
            </div>
            <div>
              沟通开关：公聊 {exp.publicChatEnabled === false ? "关" : "开"} · 私聊{" "}
              {exp.privateChatEnabled === false ? "关" : "开"} · 小群{" "}
              {exp.customGroupsEnabled === false ? "关" : "开"} · 转账{" "}
              {exp.transferEnabled === false ? "关" : "开"} · 拍卖{" "}
              {exp.auctionEnabled === false ? "关" : "开"} · 道具{" "}
              {exp.buffCardsEnabled === false ? "关" : "开"} · 咖啡{" "}
              {exp.coffeeEnabled === false ? "关" : "开"}
            </div>
            {typeof exp.customSystemPrompt === "string" && exp.customSystemPrompt.trim() && (
              <pre
                style={{
                  marginTop: "0.5rem",
                  padding: "0.65rem",
                  borderRadius: "0.55rem",
                  background: "rgba(15,23,42,0.8)",
                  whiteSpace: "pre-wrap",
                  fontFamily: "inherit",
                  fontSize: uiRem(0.74),
                }}
              >
                {exp.customSystemPrompt}
              </pre>
            )}
          </div>
        </details>
      )}
    </div>
  );
};
