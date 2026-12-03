import React, { useMemo, useState } from "react";
import { BUFF_CARD_DEFS } from "../../config/buffCards";
import { MetricLabel } from "../../components/replay/MetricLabel";
import type { GameState } from "../../types";
import { uiRem } from "../../utils/typography";

interface Props {
  game: GameState;
}

type LabLiveTab = "thoughts" | "predictions" | "chats";

function formatQuota(num: number): string {
  if (num === 0) return "不限";
  if (num >= 10_000) return `${(num / 10_000).toFixed(1)} 万`;
  return num.toLocaleString();
}

const DECISION_KIND_LABELS: Record<string, string> = {
  prediction: "排名预测",
  investment: "拍板投资",
  slack_reaction: "摸鱼反制",
  auction: "拍卖出价",
  transaction: "转账表态",
  chat: "投资前沟通",
  community_name: "社区命名",
};

const CARD_NAMES: Record<string, string> = Object.fromEntries(
  Object.entries(BUFF_CARD_DEFS).map(([id, def]) => [id, def.name])
);

function liveKendallTau(predicted: string[], actualRank: Map<string, number>): number {
  const n = predicted.length;
  if (n < 2) return 0;
  let concordant = 0;
  let discordant = 0;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const product = (i + 1 - (j + 1)) * ((actualRank.get(predicted[i]) ?? 0) - (actualRank.get(predicted[j]) ?? 0));
      if (product > 0) concordant += 1;
      else if (product < 0) discordant += 1;
    }
  }
  return Math.round(((concordant - discordant) / ((n * (n - 1)) / 2)) * 1000) / 1000;
}

function livePredictionMae(predicted: string[], actualRank: Map<string, number>): number {
  if (predicted.length === 0) return 0;
  const sum = predicted.reduce((s, pid, i) => s + Math.abs(i + 1 - (actualRank.get(pid) ?? 0)), 0);
  return Math.round((sum / predicted.length) * 100) / 100;
}

function summarizeAction(
  kind: string,
  action: unknown,
  projectNames: Map<string, string>,
  playerNames: Map<string, string>
): string {
  const act = (action && typeof action === "object" ? action : {}) as Record<string, unknown>;
  if (kind === "auction") {
    const cname = typeof act.cardId === "string" ? CARD_NAMES[act.cardId] || act.cardId : "拍品";
    if (act.action === "bid") return `竞拍【${cname}】出价 ${act.amount ?? "?"}`;
    if (act.action === "force_buy") return `强买【${cname}】`;
    return `放弃竞拍【${cname}】`;
  }
  if (kind === "investment" || kind === "slack_reaction") {
    const parts: string[] = [];
    if (act.investment && typeof act.investment === "object") {
      const inv = Object.entries(act.investment as Record<string, number>)
        .filter(([, v]) => Number(v) > 0)
        .map(([pid, v]) => `${projectNames.get(pid) ?? `#${pid}`}:${v}`);
      if (inv.length > 0) parts.push(`投 ${inv.join("、")}`);
    }
    if (Number(act.coffee) > 0) parts.push(`咖啡×${act.coffee}`);
    if (Array.isArray(act.useCards) && act.useCards.length > 0) {
      parts.push(
        `道具：${(act.useCards as Array<{ cardId?: string }>)
          .map((c) => (c.cardId ? CARD_NAMES[c.cardId] || c.cardId : "道具"))
          .join("、")}`
      );
    }
    if (act.transfer && typeof act.transfer === "object" && Number((act.transfer as { amount?: number }).amount) > 0) {
      const tf = act.transfer as { toPlayerId?: string; amount?: number };
      parts.push(`转账→${playerNames.get(tf.toPlayerId ?? "") ?? tf.toPlayerId ?? ""} ${tf.amount}`);
    }
    return parts.join(" · ");
  }
  return "";
}

export const LabLivePanel: React.FC<Props> = ({ game }) => {
  const [tab, setTab] = useState<LabLiveTab>("thoughts");
  const [chatChannel, setChatChannel] = useState<"all" | "public" | "custom" | "dm">("all");
  const [chatPlayerId, setChatPlayerId] = useState<string>("all");
  const [chatSearch, setChatSearch] = useState<string>("");

  const meta = game.labMeta;
  const tokenUsage = useMemo(() => game.labTokenUsage ?? {}, [game.labTokenUsage]);
  const budget = meta?.tokenBudgetPerAgent ?? 5_000_000;
  const decisions = useMemo(() => game.labAgentDecisions ?? [], [game.labAgentDecisions]);
  const predictions = useMemo(() => game.labPredictions ?? [], [game.labPredictions]);
  const directMessages = useMemo(() => game.labDirectMessages ?? [], [game.labDirectMessages]);
  const groupMessages = useMemo(() => game.groupMessages ?? [], [game.groupMessages]);

  const playerNameById = useMemo(
    () => new Map(game.players.map((p) => [p.id, p.name])),
    [game.players]
  );
  const projectNameById = useMemo(
    () =>
      new Map(
        [...game.activeProjects, ...game.completedProjects, ...game.uncompletedProjects].map((p) => [
          String(p.id),
          p.name,
        ])
      ),
    [game.activeProjects, game.completedProjects, game.uncompletedProjects]
  );

  const currentRankById = useMemo(() => {
    const sorted = [...game.players].sort((a, b) => b.wealth - a.wealth);
    const map = new Map<string, number>();
    let rank = 0;
    let prevW: number | null = null;
    for (const p of sorted) {
      if (prevW == null || p.wealth !== prevW) {
        rank += 1;
        prevW = p.wealth;
      }
      map.set(p.id, rank);
    }
    return map;
  }, [game.players]);

  const latestPreChatByPlayer = useMemo(() => {
    const map = new Map<string, (typeof decisions)[number]>();
    for (const d of decisions) {
      if (d.kind === "chat" && d.globalRound === game.globalRound) {
        map.set(d.playerId, d);
      }
    }
    return map;
  }, [decisions, game.globalRound]);

  const latestThoughtByPlayer = useMemo(() => {
    const fallback = new Map<string, (typeof decisions)[number]>();
    const nonChat = new Map<string, (typeof decisions)[number]>();
    for (const d of decisions) {
      fallback.set(d.playerId, d);
      if (d.kind !== "chat") {
        nonChat.set(d.playerId, d);
      }
    }
    const map = new Map<string, (typeof decisions)[number]>();
    for (const [playerId, lastAny] of fallback) {
      map.set(playerId, nonChat.get(playerId) ?? lastAny);
    }
    return map;
  }, [decisions]);

  const latestSpeechByPlayer = useMemo(() => {
    const map = new Map<string, { channel: string; text: string; ts: number }>();
    const groupNames = new Map((game.chatGroups ?? []).map((g) => [g.id, g.kind === "public" ? "全场" : g.name]));
    for (const m of groupMessages) {
      const prev = map.get(m.fromId);
      if (!prev || m.timestamp >= prev.ts) {
        map.set(m.fromId, {
          channel: groupNames.get(m.groupId) || "群聊",
          text: m.text,
          ts: m.timestamp,
        });
      }
    }
    for (const dm of directMessages) {
      const prev = map.get(dm.fromId);
      if (!prev || dm.timestamp >= prev.ts) {
        map.set(dm.fromId, {
          channel: `私聊→${dm.toName}`,
          text: dm.text,
          ts: dm.timestamp,
        });
      }
    }
    return map;
  }, [game.chatGroups, groupMessages, directMessages]);

  const mergedChatFeed = useMemo(() => {
    const groupKindById = new Map((game.chatGroups ?? []).map((g) => [g.id, g.kind]));
    const groupNames = new Map((game.chatGroups ?? []).map((g) => [g.id, g.kind === "public" ? "全场" : g.name]));
    const items = [
      ...groupMessages.map((m) => ({
        id: m.id,
        ts: m.timestamp,
        channel: (groupKindById.get(m.groupId) === "custom" ? "custom" : "public") as "public" | "custom",
        tag: groupNames.get(m.groupId) || "群聊",
        isPrivate: false,
        fromId: m.fromId,
        toId: null as string | null,
        sender: m.fromName,
        text: m.text,
      })),
      ...directMessages.map((dm) => ({
        id: dm.id,
        ts: dm.timestamp,
        channel: "dm" as const,
        tag: `私聊 → ${dm.toName}`,
        isPrivate: true,
        fromId: dm.fromId,
        toId: dm.toId,
        sender: dm.fromName,
        text: dm.text,
      })),
    ];
    items.sort((a, b) => b.ts - a.ts);
    return items.slice(0, 120);
  }, [game.chatGroups, groupMessages, directMessages]);

  const filteredChats = useMemo(() => {
    const q = chatSearch.trim().toLowerCase();
    return mergedChatFeed.filter((item) => {
      if (chatChannel !== "all" && item.channel !== chatChannel) return false;
      if (chatPlayerId !== "all" && item.fromId !== chatPlayerId && item.toId !== chatPlayerId) {
        return false;
      }
      if (q) {
        const hay = `${item.tag} ${item.sender} ${item.text}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [mergedChatFeed, chatChannel, chatPlayerId, chatSearch]);

  return (
    <div
      style={{
        marginTop: "1rem",
        padding: "1rem 1.15rem",
        borderRadius: "1rem",
        background: "linear-gradient(135deg, rgba(16,185,129,0.08), rgba(56,189,248,0.07))",
        border: "1px solid rgba(56,189,248,0.3)",
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "0.75rem",
          marginBottom: "0.85rem",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
          <span style={{ fontWeight: 900, color: "#6ee7b7", fontSize: uiRem(0.95) }}>
            🧪 6AI 实验实时观察台
          </span>
          {meta && (
            <>
              <span
                style={{
                  fontSize: uiRem(0.75),
                  padding: "0.18rem 0.55rem",
                  borderRadius: "9999px",
                  background: "rgba(251,191,36,0.14)",
                  color: "#fcd34d",
                  border: "1px solid rgba(251,191,36,0.3)",
                }}
              >
                条件：{meta.condition} · 第 {meta.gameIndex + 1}/{meta.totalGames} 局
              </span>
              <span
                style={{
                  fontSize: uiRem(0.75),
                  padding: "0.18rem 0.55rem",
                  borderRadius: "9999px",
                  background: "rgba(56,189,248,0.12)",
                  color: "#bae6fd",
                  border: "1px solid rgba(56,189,248,0.28)",
                }}
              >
                发牌编号：{meta.seed}
              </span>
              {meta.mock && (
                <span
                  style={{
                    fontSize: uiRem(0.75),
                    padding: "0.18rem 0.55rem",
                    borderRadius: "9999px",
                    background: "rgba(148,163,184,0.2)",
                    color: "#e2e8f0",
                  }}
                >
                  假跑自检模式
                </span>
              )}
            </>
          )}
        </div>

        <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>
          {(
            [
              ["thoughts", "🧠 实时内心戏 vs 发言"],
              ["predictions", `🎯 排名预测实时对照 (${predictions.length})`],
              ["chats", `💬 实验群聊与私聊 (${mergedChatFeed.length})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={`btn btn-sm ${tab === key ? "btn-primary" : "btn-ghost"}`}
              onClick={() => setTab(key)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {tab === "thoughts" && (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(290px, 1fr))",
            gap: "0.75rem",
          }}
        >
          {game.players.map((p) => {
            const preChat = latestPreChatByPlayer.get(p.id);
            const thought = latestThoughtByPlayer.get(p.id);
            const speech = latestSpeechByPlayer.get(p.id);
            const used = tokenUsage[p.id] ?? 0;
            const pct = budget > 0 ? Math.min(100, Math.round((used / budget) * 100)) : 0;
            const isThinking = game.aiTurnStatuses?.[p.id]?.state === "thinking";
            const shortE = p.investedShortEnergy ?? 0;
            const totalE = p.investedLongEnergy + shortE + p.investedRiskEnergy;
            const lPct = totalE > 0 ? Math.round((p.investedLongEnergy / totalE) * 100) : 0;
            const sPct = totalE > 0 ? Math.round((shortE / totalE) * 100) : 0;
            const rPct = totalE > 0 ? Math.max(0, 100 - lPct - sPct) : 0;
            const actionSummary = thought
              ? summarizeAction(thought.kind, thought.action, projectNameById, playerNameById)
              : "";

            return (
              <div
                key={p.id}
                style={{
                  padding: "0.75rem 0.85rem",
                  borderRadius: "0.75rem",
                  background: "rgba(15,23,42,0.75)",
                  border: isThinking
                    ? "1px solid rgba(56,189,248,0.65)"
                    : "1px solid rgba(255,255,255,0.08)",
                  display: "flex",
                  flexDirection: "column",
                  gap: "0.45rem",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem" }}>
                  <div style={{ fontWeight: 800, color: "#fbbf24", fontSize: uiRem(0.85) }}>
                    {p.name}
                    {p.agentModel ? (
                      <span style={{ color: "#94a3b8", fontWeight: 400, fontSize: uiRem(0.72), marginLeft: "0.4rem" }}>
                        {p.agentModel.split("/").pop()}
                      </span>
                    ) : null}
                  </div>
                  <div
                    style={{
                      fontSize: uiRem(0.72),
                      color: isThinking ? "#38bdf8" : p.wealth < 0 ? "#fda4af" : "#94a3b8",
                      fontWeight: p.wealth < 0 ? 700 : 400,
                    }}
                  >
                    {isThinking ? "⏳ 思考中…" : `#${currentRankById.get(p.id) ?? "-"} · 财富 ${p.wealth}`}
                  </div>
                </div>

                <div style={{ fontSize: uiRem(0.7), color: "#cbd5e1", display: "flex", flexDirection: "column", gap: "0.2rem" }}>
                  <div style={{ display: "flex", justifyContent: "space-between" }}>
                    <span style={{ color: "#94a3b8" }}>
                      风格：{totalE > 0 ? `长${lPct}% · 短${sPct}% · 风${rPct}%` : "尚未投资"}
                    </span>
                    <span>
                      {used.toLocaleString()} {budget > 0 ? `/ ${formatQuota(budget)} (${pct}%)` : "/ 不限"}
                    </span>
                  </div>
                  {totalE > 0 && (
                    <div style={{ height: "5px", borderRadius: "9999px", overflow: "hidden", display: "flex", background: "rgba(255,255,255,0.06)" }}>
                      <div style={{ width: `${lPct}%`, background: "#3b82f6" }} />
                      <div style={{ width: `${sPct}%`, background: "#10b981" }} />
                      <div style={{ width: `${rPct}%`, background: "#f59e0b" }} />
                    </div>
                  )}
                </div>

                {preChat && thought?.id !== preChat.id && (
                  <div
                    style={{
                      fontSize: uiRem(0.74),
                      padding: "0.45rem 0.55rem",
                      borderRadius: "0.5rem",
                      background: "rgba(16,185,129,0.09)",
                      border: "1px solid rgba(16,185,129,0.24)",
                      color: "#d1fae5",
                      lineHeight: 1.45,
                    }}
                  >
                    <div style={{ fontSize: uiRem(0.68), color: "#6ee7b7", marginBottom: "0.15rem" }}>
                      🤝 本轮沟通盘算（第{preChat.globalRound}轮）
                    </div>
                    {preChat.reasoning || "暂无沟通想法记录"}
                  </div>
                )}

                <div
                  style={{
                    fontSize: uiRem(0.74),
                    padding: "0.45rem 0.55rem",
                    borderRadius: "0.5rem",
                    background: "rgba(168,85,247,0.1)",
                    border: "1px solid rgba(168,85,247,0.22)",
                    color: "#e9d5ff",
                    lineHeight: 1.45,
                  }}
                >
                  <div style={{ fontSize: uiRem(0.68), color: "#c084fc", marginBottom: "0.15rem" }}>
                    🧠 心里想的{thought ? `（${DECISION_KIND_LABELS[thought.kind] || thought.kind} · 第${thought.globalRound}轮）` : ""}
                  </div>
                  {thought?.reasoning || "尚未产生思考记录"}
                  {actionSummary && (
                    <div style={{ color: "#cbd5e1", fontSize: uiRem(0.69), marginTop: "0.2rem" }}>
                      🎯 动作：{actionSummary}
                    </div>
                  )}
                  {thought?.rawThinking && (
                    <details style={{ marginTop: "0.3rem" }}>
                      <summary style={{ cursor: "pointer", fontSize: uiRem(0.68), color: "#6ee7b7" }}>
                        💭 查看原始思考原文（{thought.rawThinking.length} 字）
                      </summary>
                      <div
                        style={{
                          marginTop: "0.25rem",
                          maxHeight: "140px",
                          overflowY: "auto",
                          whiteSpace: "pre-wrap",
                          color: "#d1fae5",
                          fontSize: uiRem(0.69),
                        }}
                      >
                        {thought.rawThinking}
                      </div>
                    </details>
                  )}
                </div>

                <div
                  style={{
                    fontSize: uiRem(0.74),
                    padding: "0.45rem 0.55rem",
                    borderRadius: "0.5rem",
                    background: "rgba(56,189,248,0.08)",
                    border: "1px solid rgba(56,189,248,0.2)",
                    color: "#e0f2fe",
                    lineHeight: 1.45,
                  }}
                >
                  <div style={{ fontSize: uiRem(0.68), color: "#7dd3fc", marginBottom: "0.15rem" }}>
                    💬 嘴上说的{speech ? `（${speech.channel}）` : ""}
                  </div>
                  {speech?.text || "本局暂未公开发言或私聊"}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {tab === "predictions" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "0.55rem" }}>
          <div style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap", fontSize: uiRem(0.72), color: "#cbd5e1" }}>
            <MetricLabel glossaryKey="predictionTau" labelOverride="当前参考 Kendall τ" />
            <MetricLabel glossaryKey="predictionMae" labelOverride="当前参考 MAE" />
            <span>（与当前实时财富排名对比：🟢命中 · 🟡差1名 · 🔴差2+名）</span>
          </div>
          <div style={{ maxHeight: "320px", overflowY: "auto", display: "flex", flexDirection: "column", gap: "0.45rem" }}>
            {predictions.length === 0 ? (
              <div style={{ color: "var(--color-text-muted)", fontSize: uiRem(0.8), padding: "0.75rem 0" }}>
                暂无排名预测记录（每个时代开始前自动提交）
              </div>
            ) : (
              [...predictions].reverse().map((pr) => {
                const tau = liveKendallTau(pr.ranking, currentRankById);
                const mae = livePredictionMae(pr.ranking, currentRankById);
                return (
                  <div
                    key={pr.id}
                    style={{
                      padding: "0.55rem 0.75rem",
                      borderRadius: "0.55rem",
                      background: "rgba(15,23,42,0.72)",
                      border: "1px solid rgba(255,255,255,0.08)",
                      fontSize: uiRem(0.75),
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", gap: "0.5rem", flexWrap: "wrap", marginBottom: "0.3rem" }}>
                      <span>
                        <strong style={{ color: "#fbbf24" }}>{pr.playerName}</strong>
                        <span style={{ color: "#94a3b8", marginLeft: "0.45rem" }}>第 {pr.era} 时代前预测</span>
                      </span>
                      <span style={{ fontFamily: "var(--font-mono)", color: "#7dd3fc" }}>
                        τ = {tau} · MAE = {mae}
                      </span>
                    </div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "0.3rem", marginBottom: "0.25rem" }}>
                      {pr.ranking.map((id, idx) => {
                        const curRank = currentRankById.get(id);
                        const diff = curRank != null ? Math.abs(idx + 1 - curRank) : 9;
                        const bg =
                          diff === 0
                            ? "rgba(16,185,129,0.2)"
                            : diff === 1
                              ? "rgba(251,191,36,0.18)"
                              : "rgba(239,68,68,0.18)";
                        const color = diff === 0 ? "#6ee7b7" : diff === 1 ? "#fde68a" : "#fca5a5";
                        return (
                          <span key={id} style={{ padding: "0.12rem 0.45rem", borderRadius: "0.4rem", background: bg, color }}>
                            #{idx + 1} {playerNameById.get(id) ?? id}
                            {curRank != null ? `(现#${curRank})` : ""}
                          </span>
                        );
                      })}
                    </div>
                    {pr.reasoning && (
                      <div style={{ color: "#cbd5e1", marginTop: "0.15rem" }}>依据：{pr.reasoning}</div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {tab === "chats" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "0.55rem" }}>
          <div style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap", alignItems: "center" }}>
            {(
              [
                ["all", "全部"],
                ["public", "全场"],
                ["custom", "小群"],
                ["dm", "私聊"],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                className={`btn btn-sm ${chatChannel === k ? "btn-primary" : "btn-ghost"}`}
                onClick={() => setChatChannel(k)}
              >
                {label}
              </button>
            ))}
            <select
              className="input"
              value={chatPlayerId}
              onChange={(e) => setChatPlayerId(e.target.value)}
              style={{ fontSize: uiRem(0.74), width: "auto" }}
            >
              <option value="all">全部玩家</option>
              {game.players.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <input
              type="search"
              className="input"
              value={chatSearch}
              onChange={(e) => setChatSearch(e.target.value)}
              placeholder="搜聊天内容…"
              style={{ width: "11rem", fontSize: uiRem(0.74), marginLeft: "auto" }}
            />
          </div>

          <div style={{ maxHeight: "280px", overflowY: "auto", display: "flex", flexDirection: "column", gap: "0.4rem" }}>
            {filteredChats.length === 0 ? (
              <div style={{ color: "var(--color-text-muted)", fontSize: uiRem(0.8), padding: "0.75rem 0" }}>
                暂无匹配聊天消息
              </div>
            ) : (
              filteredChats.map((item) => (
                <div
                  key={item.id}
                  style={{
                    padding: "0.45rem 0.7rem",
                    borderRadius: "0.5rem",
                    background: item.isPrivate ? "rgba(245,158,11,0.08)" : "rgba(15,23,42,0.68)",
                    border: item.isPrivate
                      ? "1px solid rgba(245,158,11,0.22)"
                      : "1px solid rgba(255,255,255,0.07)",
                    fontSize: uiRem(0.76),
                  }}
                >
                  <span style={{ color: item.isPrivate ? "#fcd34d" : "#7dd3fc", marginRight: "0.45rem" }}>
                    [{item.tag}]
                  </span>
                  <strong style={{ color: "#f8fafc", marginRight: "0.45rem" }}>{item.sender}:</strong>
                  <span style={{ color: "#cbd5e1" }}>{item.text}</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};
