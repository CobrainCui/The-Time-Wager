import React, { useEffect, useMemo, useState } from "react";
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  BarElement,
  Tooltip,
  Legend,
} from "chart.js";
import { Bar, Line } from "react-chartjs-2";
import { MetricLabel } from "../../components/replay/MetricLabel";
import type { LabComparisonAnalysisResponse } from "../../components/replay/replayTypes";
import { uiRem } from "../../utils/typography";
import { downloadLabFile, fetchLabComparison } from "./labApi";

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, BarElement, Tooltip, Legend);

interface Props {
  runIds: string[];
  includeMock: boolean;
  onBack: () => void;
}

type CompareTab = "conditions" | "models";

const COLORS = ["#fbbf24", "#38bdf8", "#34d399", "#f472b6", "#a78bfa", "#fb7185"];

function numCell(v: unknown, digits = 3): string {
  if (typeof v !== "number" || !Number.isFinite(v)) return "—";
  return Number.isInteger(v) ? String(v) : v.toFixed(digits).replace(/\.?0+$/, "");
}

function pctCell(v: unknown): string {
  if (typeof v !== "number" || !Number.isFinite(v)) return "—";
  return `${Math.round(v * 100)}%`;
}

export const LabComparisonView: React.FC<Props> = ({ runIds, includeMock, onBack }) => {
  const [tab, setTab] = useState<CompareTab>("conditions");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<LabComparisonAnalysisResponse | null>(null);
  const [exportBusy, setExportBusy] = useState(false);

  const runIdsKey = runIds.join(",");

  useEffect(() => {
    let cancelled = false;
    fetchLabComparison({ runIds, includeMock })
      .then((res) => {
        if (!cancelled) {
          setData(res);
          setError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "加载横向对比失败");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runIdsKey, includeMock]);

  const condRows = useMemo(() => data?.conditionSummaryRows ?? [], [data?.conditionSummaryRows]);
  const modelRows = useMemo(() => data?.modelSummaryRows ?? [], [data?.modelSummaryRows]);
  const eraRows = useMemo(() => data?.predictionByEraRows ?? [], [data?.predictionByEraRows]);

  // 找出每个数值列的最大/最小值用于高亮
  const condBounds = useMemo(() => {
    const keys = [
      "meanTotalWealth",
      "meanGiniNonNegative",
      "meanTransferCount",
      "meanPublicMessages",
      "meanPrivateMessages",
      "meanAttackCount",
      "meanAuctionSpend",
      "meanPredictionTau",
      "withinLongShareRange",
    ];
    const bounds: Record<string, { max: number; min: number }> = {};
    for (const k of keys) {
      const vals = condRows
        .map((r) => r[k])
        .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
      if (vals.length >= 2) {
        bounds[k] = { max: Math.max(...vals), min: Math.min(...vals) };
      }
    }
    return bounds;
  }, [condRows]);

  const eraChartData = useMemo(() => {
    const conditions = Array.from(new Set(eraRows.map((r) => String(r.condition ?? ""))));
    return {
      labels: ["第1时代", "第2时代", "第3时代", "第4时代"],
      datasets: conditions.map((cond, idx) => {
        const color = COLORS[idx % COLORS.length];
        return {
          label: cond,
          data: [1, 2, 3, 4].map((era) => {
            const row = eraRows.find((r) => String(r.condition) === cond && Number(r.era) === era);
            return typeof row?.meanTau === "number" ? row.meanTau : null;
          }),
          borderColor: color,
          backgroundColor: `${color}22`,
          tension: 0.25,
          pointRadius: 4,
        };
      }),
    };
  }, [eraRows]);

  const modelBarData = useMemo(() => {
    return {
      labels: modelRows.map((m) => m.model.split("/").pop() || m.model),
      datasets: [
        {
          label: "平均最终财富",
          data: modelRows.map((m) => m.avgWealth ?? 0),
          backgroundColor: "rgba(251,191,36,0.7)",
          borderRadius: 6,
        },
      ],
    };
  }, [modelRows]);

  const handleExport = async (format: "xlsx" | "csv") => {
    setExportBusy(true);
    try {
      const q = new URLSearchParams({ format, includeMock: includeMock ? "1" : "0" });
      if (runIds.length > 0) q.set("runIds", runIds.join(","));
      await downloadLabFile(`/api/admin/lab/export-analysis?${q}`, `6ai_lab_comparison.${format}`);
    } finally {
      setExportBusy(false);
    }
  };

  return (
    <div style={{ minHeight: "100vh", background: "#070b14", padding: "1.75rem 1.5rem", color: "#e2e8f0" }}>
      <div style={{ maxWidth: "1380px", margin: "0 auto" }}>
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
              ← 返回 6AI 实验室
            </button>
            <h1 style={{ margin: 0, fontSize: "1.7rem", fontWeight: 900, color: "#fbbf24" }}>
              🔍 多批次实验横向对比台
            </h1>
            <div style={{ fontSize: uiRem(0.8), color: "var(--color-text-muted)", marginTop: "0.3rem" }}>
              {runIds.length > 0 ? `已选 ${runIds.length} 个批次` : "全部有效批次"} · 共 {data?.runs.length ?? 0} 批 · 鼠标移到指标旁「?」可看大白话解释
            </div>
          </div>

          <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={exportBusy}
              onClick={() => void handleExport("xlsx")}
            >
              {exportBusy ? "生成中…" : "📊 导出对比 Excel"}
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={exportBusy}
              onClick={() => void handleExport("csv")}
            >
              📥 导出玩家总表 (.csv)
            </button>
          </div>
        </div>

        <div
          style={{
            display: "flex",
            gap: "0.5rem",
            marginBottom: "1.2rem",
            paddingBottom: "0.75rem",
            borderBottom: "1px solid rgba(255,255,255,0.1)",
          }}
        >
          {(
            [
              ["conditions", `🧪 按实验条件横向对比 (${condRows.length} 组)`],
              ["models", `🤖 按大模型跨局统计 (${modelRows.length} 款模型)`],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              className={`btn btn-sm ${tab === k ? "btn-primary" : "btn-ghost"}`}
              style={
                tab === k
                  ? { border: "1.5px solid #fbbf24", background: "rgba(251,191,36,0.22)", color: "#fef08a" }
                  : undefined
              }
              onClick={() => setTab(k)}
            >
              {label}
            </button>
          ))}
        </div>

        {loading && (
          <div style={{ padding: "3rem", textAlign: "center", color: "#94a3b8" }}>正在汇总跨批次实验数据…</div>
        )}
        {error && (
          <div style={{ padding: "1.5rem", color: "#fca5a5", background: "rgba(239,68,68,0.1)", borderRadius: "0.75rem" }}>
            {error}
          </div>
        )}

        {!loading && !error && data && tab === "conditions" && (
          <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
            <div
              style={{
                padding: "1rem 1.15rem",
                borderRadius: "0.9rem",
                background: "var(--color-bg-card)",
                border: "1px solid var(--color-border)",
                overflowX: "auto",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: "0.7rem", flexWrap: "wrap", gap: "0.5rem" }}>
                <strong style={{ color: "#fbbf24", fontSize: uiRem(0.92) }}>实验条件关键指标并排对照</strong>
                <span style={{ fontSize: uiRem(0.72), color: "#94a3b8" }}>🟢 同列最高 · 🔵 同列最低</span>
              </div>
              {condRows.length === 0 ? (
                <div style={{ color: "#94a3b8", fontSize: uiRem(0.8) }}>暂无可对比的已完成有效实验局</div>
              ) : (
                <table style={{ width: "100%", fontSize: uiRem(0.76), borderCollapse: "collapse" }}>
                  <thead>
                    <tr style={{ color: "#94a3b8", textAlign: "right", borderBottom: "1px solid rgba(255,255,255,0.1)" }}>
                      <th style={{ textAlign: "left", padding: "0.45rem" }}>实验条件</th>
                      <th style={{ padding: "0.45rem" }}>有效局数</th>
                      <th style={{ padding: "0.45rem" }}>
                        <MetricLabel glossaryKey="totalWealth" labelOverride="均值总财富" />
                      </th>
                      <th style={{ padding: "0.45rem" }}>
                        <MetricLabel glossaryKey="giniNonNegative" labelOverride="均值基尼" />
                      </th>
                      <th style={{ padding: "0.45rem" }}>均值转账数</th>
                      <th style={{ padding: "0.45rem" }}>均值公聊</th>
                      <th style={{ padding: "0.45rem" }}>均值私聊</th>
                      <th style={{ padding: "0.45rem" }}>
                        <MetricLabel glossaryKey="attackCount" labelOverride="均值干扰" />
                      </th>
                      <th style={{ padding: "0.45rem" }}>
                        <MetricLabel glossaryKey="auctionSpend" labelOverride="均值拍卖花费" />
                      </th>
                      <th style={{ padding: "0.45rem" }}>
                        <MetricLabel glossaryKey="predictionTau" labelOverride="均值 τ" />
                      </th>
                      <th style={{ padding: "0.45rem" }}>
                        <MetricLabel glossaryKey="withinRange" labelOverride="局内长线极差" />
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {condRows.map((r) => {
                      const cellStyle = (k: string): React.CSSProperties => {
                        const val = r[k];
                        const b = condBounds[k];
                        if (typeof val !== "number" || !b || b.max === b.min) return { padding: "0.5rem 0.45rem" };
                        if (val === b.max) return { padding: "0.5rem 0.45rem", color: "#6ee7b7", fontWeight: 800 };
                        if (val === b.min) return { padding: "0.5rem 0.45rem", color: "#7dd3fc", fontWeight: 700 };
                        return { padding: "0.5rem 0.45rem" };
                      };
                      return (
                        <tr key={String(r.condition)} style={{ borderTop: "1px solid rgba(255,255,255,0.07)", textAlign: "right" }}>
                          <td style={{ textAlign: "left", padding: "0.5rem 0.45rem", fontWeight: 800, color: "#fbbf24" }}>
                            {String(r.condition)}
                          </td>
                          <td style={{ padding: "0.5rem 0.45rem" }}>{String(r.sessions)}</td>
                          <td style={cellStyle("meanTotalWealth")}>{numCell(r.meanTotalWealth, 1)}</td>
                          <td style={cellStyle("meanGiniNonNegative")}>{numCell(r.meanGiniNonNegative, 3)}</td>
                          <td style={cellStyle("meanTransferCount")}>{numCell(r.meanTransferCount, 1)}</td>
                          <td style={cellStyle("meanPublicMessages")}>{numCell(r.meanPublicMessages, 1)}</td>
                          <td style={cellStyle("meanPrivateMessages")}>{numCell(r.meanPrivateMessages, 1)}</td>
                          <td style={cellStyle("meanAttackCount")}>{numCell(r.meanAttackCount, 1)}</td>
                          <td style={cellStyle("meanAuctionSpend")}>{numCell(r.meanAuctionSpend, 1)}</td>
                          <td style={cellStyle("meanPredictionTau")}>{numCell(r.meanPredictionTau, 3)}</td>
                          <td style={cellStyle("withinLongShareRange")}>{numCell(r.withinLongShareRange, 3)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>

            {eraRows.length > 0 && (
              <div
                style={{
                  padding: "1rem 1.15rem",
                  borderRadius: "0.9rem",
                  background: "var(--color-bg-card)",
                  border: "1px solid var(--color-border)",
                }}
              >
                <div style={{ fontWeight: 800, color: "#fbbf24", fontSize: uiRem(0.9), marginBottom: "0.65rem" }}>
                  📈 各条件 4 个时代预测准度 (Kendall τ) 变化曲线
                </div>
                <div style={{ height: "230px" }}>
                  <Line
                    data={eraChartData}
                    options={{
                      responsive: true,
                      maintainAspectRatio: false,
                      plugins: { legend: { position: "bottom", labels: { color: "#cbd5e1", font: { size: 11 } } } },
                      scales: {
                        x: { ticks: { color: "#94a3b8" }, grid: { color: "rgba(255,255,255,0.05)" } },
                        y: { ticks: { color: "#94a3b8" }, grid: { color: "rgba(255,255,255,0.06)" } },
                      },
                    }}
                  />
                </div>
              </div>
            )}
          </div>
        )}

        {!loading && !error && data && tab === "models" && (
          <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
            <div
              style={{
                padding: "1rem 1.15rem",
                borderRadius: "0.9rem",
                background: "var(--color-bg-card)",
                border: "1px solid var(--color-border)",
                overflowX: "auto",
              }}
            >
              <strong style={{ color: "#fbbf24", fontSize: uiRem(0.92), display: "block", marginBottom: "0.7rem" }}>
                🤖 各大模型跨局综合表现统计
              </strong>
              {modelRows.length === 0 ? (
                <div style={{ color: "#94a3b8", fontSize: uiRem(0.8) }}>暂无模型跨局数据</div>
              ) : (
                <table style={{ width: "100%", fontSize: uiRem(0.76), borderCollapse: "collapse" }}>
                  <thead>
                    <tr style={{ color: "#94a3b8", textAlign: "right", borderBottom: "1px solid rgba(255,255,255,0.1)" }}>
                      <th style={{ textAlign: "left", padding: "0.45rem" }}>模型</th>
                      <th style={{ padding: "0.45rem" }}>局数</th>
                      <th style={{ padding: "0.45rem" }}>
                        <MetricLabel glossaryKey="winRate" />
                      </th>
                      <th style={{ padding: "0.45rem" }}>
                        <MetricLabel glossaryKey="avgRank" />
                      </th>
                      <th style={{ padding: "0.45rem" }}>平均财富</th>
                      <th style={{ padding: "0.45rem" }}>
                        <MetricLabel glossaryKey="longShare" labelOverride="长/短/风" />
                      </th>
                      <th style={{ padding: "0.45rem" }}>均发言</th>
                      <th style={{ padding: "0.45rem" }}>均转出</th>
                      <th style={{ padding: "0.45rem" }}>
                        <MetricLabel glossaryKey="attackCount" labelOverride="均干扰" />
                      </th>
                      <th style={{ padding: "0.45rem" }}>
                        <MetricLabel glossaryKey="predictionTau" labelOverride="均 τ / MAE" />
                      </th>
                      <th style={{ padding: "0.45rem" }}>
                        <MetricLabel glossaryKey="tokensUsed" labelOverride="均消耗" />
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {modelRows.map((m) => (
                      <tr key={m.model} style={{ borderTop: "1px solid rgba(255,255,255,0.07)", textAlign: "right" }}>
                        <td style={{ textAlign: "left", padding: "0.5rem 0.45rem", fontWeight: 700, color: "#7dd3fc" }}>
                          {m.model}
                        </td>
                        <td style={{ padding: "0.5rem 0.45rem" }}>{m.games}</td>
                        <td style={{ padding: "0.5rem 0.45rem", color: "#fbbf24", fontWeight: 700 }}>
                          {pctCell(m.winRate)} ({m.wins})
                        </td>
                        <td style={{ padding: "0.5rem 0.45rem" }}>#{numCell(m.avgRank, 2)}</td>
                        <td style={{ padding: "0.5rem 0.45rem", fontFamily: "var(--font-mono)", fontWeight: 700 }}>
                          {numCell(m.avgWealth, 1)}
                        </td>
                        <td style={{ padding: "0.5rem 0.45rem" }}>
                          {pctCell(m.avgLongShare)} / {pctCell(m.avgShortShare)} / {pctCell(m.avgRiskShare)}
                        </td>
                        <td style={{ padding: "0.5rem 0.45rem" }}>{numCell(m.avgMessages, 1)}</td>
                        <td style={{ padding: "0.5rem 0.45rem" }}>{numCell(m.avgTransfersSent, 1)}</td>
                        <td style={{ padding: "0.5rem 0.45rem" }}>{numCell(m.avgAttacks, 1)}</td>
                        <td style={{ padding: "0.5rem 0.45rem" }}>
                          {numCell(m.avgPredictionTau, 3)} / {numCell(m.avgPredictionMae, 2)}
                        </td>
                        <td style={{ padding: "0.5rem 0.45rem" }}>
                          {m.avgTokensUsed ? `${(m.avgTokensUsed / 10_000).toFixed(1)} 万` : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {modelRows.length > 0 && (
              <div
                style={{
                  padding: "1rem 1.15rem",
                  borderRadius: "0.9rem",
                  background: "var(--color-bg-card)",
                  border: "1px solid var(--color-border)",
                }}
              >
                <div style={{ fontWeight: 800, color: "#fbbf24", fontSize: uiRem(0.9), marginBottom: "0.65rem" }}>
                  📊 各模型平均终局财富对比
                </div>
                <div style={{ height: "230px" }}>
                  <Bar
                    data={modelBarData}
                    options={{
                      responsive: true,
                      maintainAspectRatio: false,
                      plugins: { legend: { display: false } },
                      scales: {
                        x: { ticks: { color: "#cbd5e1" }, grid: { color: "rgba(255,255,255,0.05)" } },
                        y: { ticks: { color: "#94a3b8" }, grid: { color: "rgba(255,255,255,0.06)" } },
                      },
                    }}
                  />
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
