import React, { useEffect, useState } from "react";
import { useServerClockSkewRef } from "../hooks/useServerClockSkewRef";
import type { AiTurnStatus, Player } from "../types";

/**
 * 局中 AI 等待进度（投资 / 拍卖共用）。
 * 只显示进度，不显示 AI 想怎么做；数据来自服务端 aiTurnStatuses。
 */
export interface AiTurnProgressProps {
  statuses?: Record<string, AiTurnStatus>;
  players: Player[];
  serverNow?: number;
  difficulty?: "easy" | "normal" | "hard";
  /** 该阶段最坏等待（毫秒）：服务端未下发 maxWaitMs 时用它兜底 */
  fallbackMaxWaitMs: number;
  /**
   * ready：投资类阶段，AI 交完会标「已准备」，按准备状态算完成数；
   * status：拍卖阶段，AI 不标准备，只在有 AI 正在想时显示，按本拍品的思考状态算。
   */
  mode?: "ready" | "status";
  className?: string;
}

const DIFFICULTY_LABEL: Record<"easy" | "normal" | "hard", string> = {
  easy: "休闲",
  normal: "标准",
  hard: "困难",
};

function waitLabel(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds <= 40) return `${seconds} 秒`;
  if (seconds <= 60) return "1 分钟";
  return `${Math.round(seconds / 10) * 10} 秒`;
}

export const AiTurnProgress: React.FC<AiTurnProgressProps> = ({
  statuses,
  players,
  serverNow,
  difficulty,
  fallbackMaxWaitMs,
  mode = "ready",
  className,
}) => {
  const skewRef = useServerClockSkewRef(serverNow);
  const [tick, setTick] = useState(0);

  const aiPlayers = players.filter((p) =>
    mode === "status" ? p.isAI && Boolean(statuses?.[p.id]) : p.isAI
  );
  const isDone = (p: Player) =>
    mode === "status" ? statuses?.[p.id]?.state !== "thinking" : p.ready;
  const allReady = aiPlayers.length > 0 && aiPlayers.every(isDone);

  useEffect(() => {
    if (aiPlayers.length === 0 || allReady) return;
    const timer = setInterval(() => setTick((n) => n + 1), 500);
    return () => clearInterval(timer);
  }, [aiPlayers.length, allReady]);

  if (aiPlayers.length === 0 || allReady) return null;
  void tick;

  const now = Date.now() + skewRef.current;
  const maxWaitMs = Math.max(
    fallbackMaxWaitMs,
    ...Object.values(statuses ?? {}).map((s) => s.maxWaitMs ?? 0)
  );
  const done = aiPlayers.filter(isDone).length;

  return (
    <div className={`ai-turn-progress${className ? ` ${className}` : ""}`} role="status" aria-live="polite">
      <div className="ai-turn-progress-head">
        <span aria-hidden>⏳</span>
        <span>
          等待 AI（{done}/{aiPlayers.length} 已完成）
          {difficulty ? ` · ${DIFFICULTY_LABEL[difficulty]}难度` : ""}，最多约 {waitLabel(maxWaitMs)}
        </span>
      </div>
      <ul className="ai-turn-progress-list">
        {aiPlayers.map((p) => {
          const status = statuses?.[p.id];
          const elapsedMs = status?.startedAt ? Math.max(0, now - status.startedAt) : 0;
          const percent = maxWaitMs > 0 ? Math.min(100, Math.round((elapsedMs / maxWaitMs) * 100)) : 0;
          let text = "准备中";
          const pDone = isDone(p);
          if (pDone || status?.state === "idle") {
            text = status?.stage === "fallback" ? "✓ 已按保守方案提交" : "✓ 已提交";
          } else if (status?.stage === "retrying") {
            text = "刚才卡住了，已重新发起";
          } else if (status?.state === "thinking") {
            text = "思考中";
          }
          const showBar = !pDone && status?.state === "thinking";
          return (
            <li key={p.id} className="ai-turn-progress-row">
              <span className={`ai-turn-progress-name${pDone ? " is-done" : ""}`}>
                {p.name}
              </span>
              <span className={`ai-turn-progress-text${pDone ? " is-done" : ""}`}>
                {text}
                {showBar ? ` · ${Math.round(elapsedMs / 1000)} 秒` : ""}
              </span>
              <span className="ai-turn-progress-bar" aria-hidden>
                <span style={{ width: `${percent}%` }} />
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
};
