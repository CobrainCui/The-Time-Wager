import React, { useMemo, useState } from "react";
import { Line } from "react-chartjs-2";
import { uiRem } from "../../utils/typography";
import { MetricLabel } from "./MetricLabel";
import type { SessionReplayReport } from "./replayTypes";

interface Props {
  report: SessionReplayReport;
}

export const ReplayCommsAndPredictionsTab: React.FC<Props> = ({ report }) => {
  const [channelFilter, setChannelFilter] = useState<"all" | "public" | "custom" | "dm">("all");
  const [playerFilter, setPlayerFilter] = useState<string>("all");
  const [searchText, setSearchText] = useState<string>("");

  const actualRankById = useMemo(
    () => new Map(report.players.map((p) => [p.id, p.rank])),
    [report.players]
  );

  const eraCurveData = useMemo(() => {
    const eras = [1, 2, 3, 4];
    const avgTauByEra = eras.map((era) => {
      const rows = report.predictions.filter((p) => p.era === era && p.tau != null);
      if (rows.length === 0) return null;
      return Math.round((rows.reduce((s, r) => s + (r.tau ?? 0), 0) / rows.length) * 1000) / 1000;
    });
    const avgMaeByEra = eras.map((era) => {
      const rows = report.predictions.filter((p) => p.era === era && p.mae != null);
      if (rows.length === 0) return null;
      return Math.round((rows.reduce((s, r) => s + (r.mae ?? 0), 0) / rows.length) * 1000) / 1000;
    });
    return {
      labels: eras.map((e) => `第${e}时代`),
      datasets: [
        {
          label: "平均 Kendall τ (越高越准)",
          data: avgTauByEra,
          borderColor: "#34d399",
          backgroundColor: "rgba(52,211,153,0.18)",
          tension: 0.25,
          pointRadius: 4,
        },
        {
          label: "平均名次 MAE (越低越准)",
          data: avgMaeByEra,
          borderColor: "#fbbf24",
          backgroundColor: "rgba(251,191,36,0.18)",
          tension: 0.25,
          pointRadius: 4,
        },
      ],
    };
  }, [report.predictions]);

  const q = searchText.trim().toLowerCase();
  const filteredChats = useMemo(() => {
    return report.chats.filter((c) => {
      if (channelFilter !== "all" && c.channel !== channelFilter) return false;
      if (playerFilter !== "all" && c.fromId !== playerFilter && c.toId !== playerFilter) return false;
      if (q) {
        const txt = `${c.fromName} ${c.toName ?? ""} ${c.tag} ${c.text}`.toLowerCase();
        if (!txt.includes(q)) return false;
      }
      return true;
    });
  }, [report.chats, channelFilter, playerFilter, q]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1.1rem" }}>
      {/* 实验室排名预测对照 */}
      {report.predictions.length > 0 && (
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
              gap: "0.5rem",
              marginBottom: "0.75rem",
            }}
          >
            <strong style={{ color: "#fbbf24", fontSize: uiRem(0.95) }}>
              🎯 4 时代排名预测 vs 真实名次对照
            </strong>
            <div style={{ display: "flex", gap: "0.75rem", fontSize: uiRem(0.72), color: "#cbd5e1" }}>
              <MetricLabel glossaryKey="predictionTau" />
              <MetricLabel glossaryKey="predictionMae" />
              <span>🟢猜中 · 🟡差1名 · 🔴差2+名</span>
            </div>
          </div>

          <div style={{ height: "200px", marginBottom: "1rem" }}>
            <Line
              data={eraCurveData}
              options={{
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                  legend: { position: "bottom", labels: { color: "#cbd5e1", font: { size: 11 } } },
                },
                scales: {
                  x: { ticks: { color: "#94a3b8" }, grid: { color: "rgba(255,255,255,0.05)" } },
                  y: { ticks: { color: "#94a3b8" }, grid: { color: "rgba(255,255,255,0.06)" } },
                },
              }}
            />
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: "0.55rem" }}>
            {report.predictions.map((pr) => (
              <div
                key={pr.id}
                style={{
                  padding: "0.6rem 0.8rem",
                  borderRadius: "0.65rem",
                  background: "rgba(15,23,42,0.7)",
                  border: "1px solid rgba(255,255,255,0.07)",
                  fontSize: uiRem(0.75),
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    flexWrap: "wrap",
                    gap: "0.4rem",
                    marginBottom: "0.35rem",
                  }}
                >
                  <div>
                    <span style={{ color: "#fde68a", fontWeight: 700, marginRight: "0.4rem" }}>
                      [第{pr.era}时代]
                    </span>
                    <strong style={{ color: "#7dd3fc" }}>{pr.playerName}</strong>
                  </div>
                  <div style={{ fontFamily: "var(--font-mono)", color: "#cbd5e1" }}>
                    τ = <strong>{pr.tau ?? "—"}</strong> · MAE = <strong>{pr.mae ?? "—"}</strong>
                  </div>
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem", marginBottom: "0.3rem" }}>
                  {pr.ranking.map((pid, idx) => {
                    const actual = actualRankById.get(pid);
                    const diff = actual != null ? Math.abs(idx + 1 - actual) : 9;
                    const bg =
                      diff === 0
                        ? "rgba(16,185,129,0.2)"
                        : diff === 1
                          ? "rgba(251,191,36,0.18)"
                          : "rgba(239,68,68,0.18)";
                    const color = diff === 0 ? "#6ee7b7" : diff === 1 ? "#fde68a" : "#fca5a5";
                    return (
                      <span
                        key={pid}
                        style={{
                          padding: "0.14rem 0.48rem",
                          borderRadius: "0.4rem",
                          background: bg,
                          color,
                        }}
                      >
                        猜#{idx + 1} {pr.rankingNames[idx] ?? pid}
                        {actual != null ? `(实#${actual})` : ""}
                      </span>
                    );
                  })}
                </div>
                {pr.reasoning && (
                  <div style={{ color: "#94a3b8", lineHeight: 1.45 }}>依据：{pr.reasoning}</div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 完整沟通时间线 */}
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
            marginBottom: "0.75rem",
          }}
        >
          <strong style={{ color: "#fbbf24", fontSize: uiRem(0.95) }}>
            💬 完整沟通时间线 ({filteredChats.length} / {report.chats.length} 条)
          </strong>
          <input
            type="search"
            className="input"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="搜索发言内容…"
            style={{ width: "13rem", fontSize: uiRem(0.76) }}
          />
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", marginBottom: "0.75rem" }}>
          {(
            [
              ["all", "全部频道"],
              ["public", "公开群聊"],
              ["custom", "自建小群"],
              ["dm", "私聊/转账留言"],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              className={`btn btn-sm ${channelFilter === k ? "btn-primary" : "btn-ghost"}`}
              onClick={() => setChannelFilter(k)}
            >
              {label}
            </button>
          ))}
          <span style={{ color: "#475569", alignSelf: "center" }}>|</span>
          <button
            type="button"
            className={`btn btn-sm ${playerFilter === "all" ? "btn-primary" : "btn-ghost"}`}
            onClick={() => setPlayerFilter("all")}
          >
            全部玩家
          </button>
          {report.players.map((p) => (
            <button
              key={p.id}
              type="button"
              className={`btn btn-sm ${playerFilter === p.id ? "btn-primary" : "btn-ghost"}`}
              onClick={() => setPlayerFilter(p.id)}
            >
              {p.name}
            </button>
          ))}
        </div>

        {filteredChats.length === 0 ? (
          <div style={{ padding: "2rem", textAlign: "center", color: "#94a3b8", fontSize: uiRem(0.8) }}>
            当前筛选下无聊天记录
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: "0.4rem", maxHeight: "520px", overflowY: "auto" }}>
            {filteredChats.map((item) => (
              <div
                key={item.id}
                style={{
                  padding: "0.48rem 0.7rem",
                  borderRadius: "0.5rem",
                  background:
                    item.channel === "dm"
                      ? "rgba(245,158,11,0.08)"
                      : item.channel === "custom"
                        ? "rgba(16,185,129,0.08)"
                        : "rgba(15,23,42,0.7)",
                  border:
                    item.channel === "dm"
                      ? "1px solid rgba(245,158,11,0.22)"
                      : item.channel === "custom"
                        ? "1px solid rgba(16,185,129,0.22)"
                        : "1px solid rgba(255,255,255,0.06)",
                  fontSize: uiRem(0.78),
                  color: item.channel === "dm" ? "#fde68a" : "#e2e8f0",
                }}
              >
                <span
                  style={{
                    fontSize: uiRem(0.7),
                    color: "#94a3b8",
                    marginRight: "0.45rem",
                  }}
                >
                  第{item.globalRound}轮
                </span>
                <span
                  style={{
                    color:
                      item.channel === "dm"
                        ? "#fbbf24"
                        : item.channel === "custom"
                          ? "#6ee7b7"
                          : "#7dd3fc",
                    fontWeight: 700,
                    marginRight: "0.45rem",
                  }}
                >
                  [{item.tag}]
                </span>
                <strong>{item.fromName}</strong>
                {item.toName ? <span> → <strong>{item.toName}</strong></span> : null}
                <span>：{item.text}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
