import React, { useMemo, useState } from "react";
import { uiRem } from "../../utils/typography";
import type { SessionReplayReport } from "./replayTypes";

interface Props {
  report: SessionReplayReport;
  selectedPlayerId: string;
  onSelectPlayerId: (id: string) => void;
  focusedRound: number | null;
  audience?: "admin" | "player";
}

export const ReplayStorylineTab: React.FC<Props> = ({
  report,
  selectedPlayerId,
  onSelectPlayerId,
  focusedRound,
  audience = "admin",
}) => {
  const isPlayerAudience = audience === "player";
  const [roleFilter, setRoleFilter] = useState<"all" | "ai" | "human">("all");
  const [eraFilter, setEraFilter] = useState<number>(0);
  const [keyOnly, setKeyOnly] = useState<boolean>(false);
  const [searchText, setSearchText] = useState<string>("");
  const [collapsedRounds, setCollapsedRounds] = useState<Record<number, boolean>>({});
  const [expandAllThinking, setExpandAllThinking] = useState<boolean>(false);
  const [expandedThinkingIds, setExpandedThinkingIds] = useState<Record<string, boolean>>({});
  const [copiedNotice, setCopiedNotice] = useState(false);

  const hasHumans = report.players.some((p) => !p.isAI);
  const hasAis = report.players.some((p) => p.isAI);
  const isMixed = hasHumans && hasAis;

  const q = searchText.trim().toLowerCase();

  const filteredRounds = useMemo(() => {
    return report.rounds
      .filter((r) => (eraFilter > 0 ? r.era === eraFilter : true))
      .map((r) => {
        const entries = r.entries.filter((e) => {
          if (selectedPlayerId !== "all" && e.playerId !== selectedPlayerId) return false;
          if (roleFilter === "ai" && !e.isAI) return false;
          if (roleFilter === "human" && e.isAI) return false;
          if (keyOnly && !e.isKeyEvent) return false;
          if (q) {
            const haystack = [
              e.playerName,
              e.kindLabel,
              e.reasoning ?? "",
              e.rawThinking ?? "",
              ...e.actionLines,
              ...e.speechLines.map((s) => `${s.channelLabel} ${s.text}`),
            ]
              .join("\n")
              .toLowerCase();
            if (!haystack.includes(q)) return false;
          }
          return true;
        });
        return { ...r, entries };
      })
      .filter((r) => r.entries.length > 0 || (r.settlement && selectedPlayerId === "all" && !q && !keyOnly));
  }, [report.rounds, eraFilter, selectedPlayerId, roleFilter, keyOnly, q]);

  const totalVisibleEntries = useMemo(
    () => filteredRounds.reduce((sum, r) => sum + r.entries.length, 0),
    [filteredRounds]
  );

  const handleCopyFiltered = async () => {
    const blocks: string[] = [];
    for (const r of filteredRounds) {
      blocks.push(`=== 时代 ${r.era} · 第 ${r.globalRound} 轮 ===`);
      for (const e of r.entries) {
        const lines = [
          `[${e.isAI ? "AI" : "真人"}] ${e.playerName}${!isPlayerAudience && e.model ? ` (${e.model})` : ""} · ${e.kindLabel}`,
          ...e.actionLines.map((a) => `  行动：${a}`),
          ...e.speechLines.map((s) => `  发言(${s.channelLabel})：「${s.text}」`),
          e.reasoning ? `  盘算：${e.reasoning}` : "",
          e.rawThinking ? `  原始思考：\n${e.rawThinking}` : "",
        ].filter(Boolean);
        blocks.push(lines.join("\n"));
      }
      if (r.settlement) {
        blocks.push(
          `  结算盈亏：${r.settlement.playerGains
            .map((g) => `${g.playerName} ${g.totalGain >= 0 ? `+${g.totalGain}` : g.totalGain}`)
            .join(" | ")}`
        );
      }
    }
    try {
      await navigator.clipboard.writeText(blocks.join("\n\n"));
      setCopiedNotice(true);
      window.setTimeout(() => setCopiedNotice(false), 2000);
    } catch {
      alert("浏览器未允许写入剪贴板，请直接下载 Excel 或 JSON 档案。");
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.9rem" }}>
      {!report.meta.hasAiDecisions && hasAis && (
        <div
          style={{
            padding: "0.65rem 0.9rem",
            borderRadius: "0.7rem",
            background: "rgba(245,158,11,0.1)",
            border: "1px solid rgba(245,158,11,0.3)",
            color: "#fde68a",
            fontSize: uiRem(0.76),
          }}
        >
          💡 本局属于历史旧档，未存下 AI 的内心思考文字，下方已自动为您还原所有玩家的实际行动、发言与每轮结算盈亏。新打的对局将完整记录 AI 内心戏。
        </div>
      )}

      {/* 玩家单人追踪栏 */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(165px, 1fr))",
          gap: "0.55rem",
        }}
      >
        <button
          type="button"
          onClick={() => onSelectPlayerId("all")}
          style={{
            textAlign: "left",
            padding: "0.65rem 0.8rem",
            borderRadius: "0.75rem",
            background: selectedPlayerId === "all" ? "rgba(251,191,36,0.18)" : "var(--color-bg-card)",
            border: selectedPlayerId === "all" ? "1.5px solid #fbbf24" : "1px solid var(--color-border)",
            color: "#e2e8f0",
            cursor: "pointer",
          }}
        >
          <div style={{ fontWeight: 800, color: "#fbbf24", fontSize: uiRem(0.84) }}>👥 全部玩家同框</div>
          <div style={{ fontSize: uiRem(0.72), color: "#94a3b8", marginTop: "0.2rem" }}>
            共 {report.players.length} 人 · 按轮次对照
          </div>
        </button>

        {report.players.map((p) => {
          const isSel = selectedPlayerId === p.id;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => onSelectPlayerId(p.id)}
              style={{
                textAlign: "left",
                padding: "0.65rem 0.8rem",
                borderRadius: "0.75rem",
                background: isSel ? "rgba(251,191,36,0.18)" : "var(--color-bg-card)",
                border: isSel ? "1.5px solid #fbbf24" : "1px solid var(--color-border)",
                color: "#e2e8f0",
                cursor: "pointer",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.3rem" }}>
                <strong style={{ color: p.isAI ? "#7dd3fc" : "#fbbf24", fontSize: uiRem(0.84) }}>
                  {p.name}
                </strong>
                <span style={{ fontSize: uiRem(0.7), color: p.wealth < 0 ? "#fda4af" : "#cbd5e1" }}>
                  #{p.rank} · {p.wealth}
                </span>
              </div>
              <div style={{ fontSize: uiRem(0.68), color: "#94a3b8", marginTop: "0.18rem" }}>
                {p.isAI ? `🤖 AI${!isPlayerAudience && p.model ? ` · ${p.model.split("/").pop()}` : ""}` : "🧑 真人玩家"}
              </div>
            </button>
          );
        })}
      </div>

      {/* 筛选与快捷工具栏 */}
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: "0.55rem",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "0.75rem 0.9rem",
          borderRadius: "0.75rem",
          background: "var(--color-bg-card)",
          border: "1px solid var(--color-border)",
        }}
      >
        <div style={{ display: "flex", gap: "0.35rem", flexWrap: "wrap", alignItems: "center" }}>
          {isMixed && (
            <>
              {(
                [
                  ["all", "全部阵营"],
                  ["ai", "只看 AI"],
                  ["human", "只看真人"],
                ] as const
              ).map(([rk, label]) => (
                <button
                  key={rk}
                  type="button"
                  className={`btn btn-sm ${roleFilter === rk ? "btn-primary" : "btn-ghost"}`}
                  onClick={() => setRoleFilter(rk)}
                >
                  {label}
                </button>
              ))}
              <span style={{ color: "#475569", margin: "0 0.2rem" }}>|</span>
            </>
          )}

          {[0, 1, 2, 3, 4].map((era) => (
            <button
              key={era}
              type="button"
              className={`btn btn-sm ${eraFilter === era ? "btn-primary" : "btn-ghost"}`}
              onClick={() => setEraFilter(era)}
            >
              {era === 0 ? "全部时代" : `第${era}代`}
            </button>
          ))}

          <button
            type="button"
            className={`btn btn-sm ${keyOnly ? "btn-primary" : "btn-ghost"}`}
            style={
              keyOnly
                ? { background: "rgba(251,191,36,0.22)", border: "1px solid #fbbf24", color: "#fef08a" }
                : undefined
            }
            onClick={() => setKeyOnly((v) => !v)}
          >
            {keyOnly ? "⭐ 已开启只看重点" : "☆ 只看重点决策"}
          </button>
        </div>

        <div style={{ display: "flex", gap: "0.45rem", flexWrap: "wrap", alignItems: "center" }}>
          <input
            type="search"
            className="input"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="搜人名/关键词/道具…"
            style={{ width: "12.5rem", fontSize: uiRem(0.76) }}
          />
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setExpandAllThinking((v) => !v)}
          >
            {expandAllThinking ? "🔽 收起思维链" : "💭 展开思维链"}
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void handleCopyFiltered()}>
            {copiedNotice ? "✅ 已复制" : "📋 复制文字"}
          </button>
        </div>
      </div>

      <div style={{ fontSize: uiRem(0.74), color: "#94a3b8" }}>
        共显示 {filteredRounds.length} 个轮次 · {totalVisibleEntries} 条行为与思考记录
      </div>

      {/* 按轮次展示故事线 */}
      {filteredRounds.length === 0 ? (
        <div
          style={{
            padding: "2.5rem",
            textAlign: "center",
            color: "#94a3b8",
            border: "1px dashed var(--color-border)",
            borderRadius: "0.85rem",
          }}
        >
          当前筛选条件下暂无记录
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: "0.85rem" }}>
          {filteredRounds.map((round) => {
            const isFocused = focusedRound === round.globalRound;
            const isCollapsed = isFocused ? false : Boolean(collapsedRounds[round.globalRound]);
            return (
              <div
                key={round.globalRound}
                id={`replay-round-${round.globalRound}`}
                style={{
                  borderRadius: "0.9rem",
                  background: "var(--color-bg-card)",
                  border: isFocused
                    ? "1.5px solid #fbbf24"
                    : "1px solid var(--color-border)",
                  overflow: "hidden",
                }}
              >
                {/* 轮次标题条 */}
                <button
                  type="button"
                  onClick={() =>
                    setCollapsedRounds((prev) => ({
                      ...prev,
                      [round.globalRound]: !isCollapsed,
                    }))
                  }
                  style={{
                    width: "100%",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    padding: "0.75rem 1rem",
                    background: "rgba(15,23,42,0.7)",
                    border: "none",
                    borderBottom: isCollapsed ? "none" : "1px solid rgba(255,255,255,0.07)",
                    color: "#f8fafc",
                    cursor: "pointer",
                    textAlign: "left",
                    gap: "0.5rem",
                    flexWrap: "wrap",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: "0.55rem" }}>
                    <span
                      style={{
                        padding: "0.16rem 0.55rem",
                        borderRadius: "9999px",
                        background: "rgba(251,191,36,0.18)",
                        color: "#fde68a",
                        fontWeight: 800,
                        fontSize: uiRem(0.76),
                      }}
                    >
                      时代 {round.era} · 第 {round.globalRound} 轮
                    </span>
                    <span style={{ fontSize: uiRem(0.75), color: "#94a3b8" }}>
                      {round.entries.length} 条动态
                      {round.settlement?.highlights?.length
                        ? ` · ${round.settlement.highlights.join(" / ")}`
                        : ""}
                    </span>
                  </div>
                  <span style={{ fontSize: uiRem(0.74), color: "#94a3b8" }}>
                    {isCollapsed ? "展开 ▼" : "收起 ▲"}
                  </span>
                </button>

                {!isCollapsed && (
                  <div style={{ padding: "0.85rem 1rem", display: "flex", flexDirection: "column", gap: "0.6rem" }}>
                    {round.entries.map((entry) => {
                      const isRawOpen = expandAllThinking || Boolean(expandedThinkingIds[entry.id]);
                      return (
                        <div
                          key={entry.id}
                          style={{
                            padding: "0.7rem 0.85rem",
                            borderRadius: "0.7rem",
                            background: entry.isAI ? "rgba(15,23,42,0.65)" : "rgba(251,191,36,0.05)",
                            border: entry.isKeyEvent
                              ? "1px solid rgba(56,189,248,0.28)"
                              : "1px solid rgba(255,255,255,0.07)",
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
                            <div style={{ display: "flex", alignItems: "center", gap: "0.4rem", flexWrap: "wrap" }}>
                              <span
                                style={{
                                  fontSize: uiRem(0.68),
                                  padding: "0.1rem 0.42rem",
                                  borderRadius: "9999px",
                                  background: entry.isAI
                                    ? "rgba(56,189,248,0.16)"
                                    : "rgba(251,191,36,0.18)",
                                  color: entry.isAI ? "#7dd3fc" : "#fde68a",
                                  fontWeight: 700,
                                }}
                              >
                                {entry.isAI ? "🤖 AI" : "🧑 真人"}
                              </span>
                              <strong style={{ color: "#f8fafc", fontSize: uiRem(0.84) }}>
                                {entry.playerName}
                              </strong>
                              <span
                                style={{
                                  fontSize: uiRem(0.68),
                                  padding: "0.1rem 0.45rem",
                                  borderRadius: "0.4rem",
                                  background: "rgba(148,163,184,0.16)",
                                  color: "#cbd5e1",
                                }}
                              >
                                {entry.kindLabel}
                              </span>
                              {!isPlayerAudience && entry.model && (
                                <span style={{ fontSize: uiRem(0.68), color: "#94a3b8" }}>
                                  {entry.model.split("/").pop()}
                                </span>
                              )}
                            </div>
                            {!isPlayerAudience && (
                              <span style={{ fontSize: uiRem(0.68), color: "#94a3b8" }}>
                                {entry.tokensUsed ? `消耗 ${entry.tokensUsed.toLocaleString()}` : ""}
                                {entry.latencyMs ? ` · ${(entry.latencyMs / 1000).toFixed(1)}s` : ""}
                              </span>
                            )}
                          </div>

                          {/* 实际行动 */}
                          {entry.actionLines.length > 0 && (
                            <div
                              style={{
                                fontSize: uiRem(0.76),
                                color: "#e2e8f0",
                                padding: "0.38rem 0.6rem",
                                borderRadius: "0.45rem",
                                background: "rgba(2,6,23,0.45)",
                                marginBottom: "0.35rem",
                                lineHeight: 1.5,
                              }}
                            >
                              {entry.actionLines.map((line, i) => (
                                <div key={i}>🎯 {line}</div>
                              ))}
                            </div>
                          )}

                          {/* 嘴上发言 */}
                          {entry.speechLines.length > 0 && (
                            <div
                              style={{
                                display: "flex",
                                flexDirection: "column",
                                gap: "0.25rem",
                                marginBottom: entry.reasoning ? "0.35rem" : 0,
                              }}
                            >
                              {entry.speechLines.map((sp, i) => (
                                <div
                                  key={i}
                                  style={{
                                    fontSize: uiRem(0.76),
                                    padding: "0.38rem 0.6rem",
                                    borderRadius: "0.45rem",
                                    background:
                                      sp.channel === "dm"
                                        ? "rgba(245,158,11,0.09)"
                                        : sp.channel === "custom"
                                          ? "rgba(16,185,129,0.09)"
                                          : "rgba(56,189,248,0.09)",
                                    color:
                                      sp.channel === "dm"
                                        ? "#fde68a"
                                        : sp.channel === "custom"
                                          ? "#a7f3d0"
                                          : "#bae6fd",
                                  }}
                                >
                                  💬 [{sp.channelLabel}] 「{sp.text}」
                                </div>
                              ))}
                            </div>
                          )}

                          {/* AI 心里盘算 */}
                          {entry.reasoning && (
                            <div
                              style={{
                                fontSize: uiRem(0.76),
                                padding: "0.42rem 0.6rem",
                                borderRadius: "0.45rem",
                                background: "rgba(168,85,247,0.1)",
                                border: "1px solid rgba(168,85,247,0.22)",
                                color: "#f3e8ff",
                                lineHeight: 1.5,
                              }}
                            >
                              <strong style={{ color: "#d8b4fe" }}>🧠 心里盘算：</strong>
                              {entry.reasoning}
                            </div>
                          )}

                          {/* 可展开思维链全文 */}
                          {entry.rawThinking && (
                            <div style={{ marginTop: "0.35rem" }}>
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                style={{ fontSize: uiRem(0.72), color: "#6ee7b7" }}
                                onClick={() =>
                                  setExpandedThinkingIds((prev) => ({
                                    ...prev,
                                    [entry.id]: !isRawOpen,
                                  }))
                                }
                              >
                                {isRawOpen
                                  ? `🔽 收起原始思考（${entry.rawThinking.length} 字）`
                                  : `💭 查看完整原始思考过程（${entry.rawThinking.length} 字）`}
                              </button>
                              {isRawOpen && (
                                <pre
                                  style={{
                                    marginTop: "0.3rem",
                                    padding: "0.65rem 0.8rem",
                                    borderRadius: "0.5rem",
                                    background: "rgba(2,6,23,0.92)",
                                    border: "1px solid rgba(16,185,129,0.28)",
                                    color: "#d1fae5",
                                    fontSize: uiRem(0.73),
                                    lineHeight: 1.55,
                                    whiteSpace: "pre-wrap",
                                    wordBreak: "break-word",
                                    fontFamily: "inherit",
                                    maxHeight: "340px",
                                    overflowY: "auto",
                                  }}
                                >
                                  {entry.rawThinking}
                                </pre>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}

                    {/* 本轮结算盈亏总览 */}
                    {round.settlement && (
                      <div
                        style={{
                          padding: "0.6rem 0.8rem",
                          borderRadius: "0.6rem",
                          background: "rgba(16,185,129,0.08)",
                          border: "1px solid rgba(16,185,129,0.22)",
                          fontSize: uiRem(0.75),
                        }}
                      >
                        <div style={{ fontWeight: 800, color: "#6ee7b7", marginBottom: "0.35rem" }}>
                          📊 第 {round.globalRound} 轮结算盈亏
                        </div>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.45rem" }}>
                          {round.settlement.playerGains.map((g) => (
                            <span
                              key={g.playerId}
                              title={g.projectsSummary.join("；") || "本轮无项目收益"}
                              style={{
                                padding: "0.2rem 0.5rem",
                                borderRadius: "0.45rem",
                                background: "rgba(15,23,42,0.7)",
                                border: "1px solid rgba(255,255,255,0.08)",
                                color:
                                  g.totalGain > 0
                                    ? "#6ee7b7"
                                    : g.totalGain < 0
                                      ? "#fda4af"
                                      : "#94a3b8",
                              }}
                            >
                              {g.playerName}:{" "}
                              <strong>{g.totalGain >= 0 ? `+${g.totalGain}` : g.totalGain}</strong>
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
