import React, { useState } from "react";
import type { GameState } from "../types";
import { GameOver } from "../views/GameOver";
import archiveSnapshot from "./archiveGameOverSnapshot.json";

const PREVIEW_GAME = archiveSnapshot as unknown as GameState;

export const ArchiveGameOverPreview: React.FC = () => {
  const sorted = [...PREVIEW_GAME.players].sort((a, b) => b.wealth - a.wealth);
  // 仅本地开发预览用：默认选“周野”，顶部方便切换观察 6 种性格数据
  const defaultIdx = Math.max(
    0,
    sorted.findIndex((p) => p.name === "周野")
  );
  const [selectedId, setSelectedId] = useState<string>(sorted[defaultIdx]?.id ?? sorted[0]?.id ?? "");
  const me = sorted.find((p) => p.id === selectedId) ?? sorted[0];

  return (
    <div>
      <div
        style={{
          position: "sticky",
          top: 0,
          zIndex: 50,
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          gap: "0.45rem",
          padding: "0.55rem 1rem",
          background: "rgba(7, 11, 20, 0.95)",
          borderBottom: "1px solid rgba(251, 191, 36, 0.25)",
          backdropFilter: "blur(8px)",
          fontSize: "0.84rem",
          color: "#cbd5e1",
        }}
      >
        <strong style={{ color: "#fbbf24", marginRight: "0.25rem" }}>
          [仅本地预览] 切换测试视角（正式对局中玩家不可切换）：
        </strong>
        {sorted.map((p) => {
          const active = p.id === me?.id;
          return (
            <button
              key={p.id}
              type="button"
              className={`btn btn-sm ${active ? "btn-primary" : "btn-ghost"}`}
              onClick={() => setSelectedId(p.id)}
            >
              {p.name}（{p.analysisResult?.primaryPersona}）
            </button>
          );
        })}
      </div>
      <GameOver game={PREVIEW_GAME} me={me} personaImages={{}} tagImages={{}} />
    </div>
  );
};
