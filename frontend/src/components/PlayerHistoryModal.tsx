import React, { useEffect, useState } from "react";
import {
  fetchMySessionReplay,
  fetchMySessions,
  type PlayerAccount,
  type PlayerHistorySessionItem,
} from "../api/playerAuth";
import { SessionReplayView } from "./replay/SessionReplayView";
import type { SessionReplayReport } from "./replay/replayTypes";

interface Props {
  open: boolean;
  account: PlayerAccount | null;
  onClose: () => void;
}

function formatDateTime(ts: number): string {
  return new Date(ts).toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatMode(item: PlayerHistorySessionItem): string {
  if (item.aiPlayerCount === 0) return `${item.humanPlayerCount} 名真人`;
  if (item.humanPlayerCount <= 1) return `单人 + ${item.aiPlayerCount} AI`;
  return `${item.humanPlayerCount} 真人 + ${item.aiPlayerCount} AI`;
}

const PlayerHistoryModalBody: React.FC<{
  account: PlayerAccount;
  onClose: () => void;
}> = ({ account, onClose }) => {
  const [items, setItems] = useState<PlayerHistorySessionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeReplay, setActiveReplay] = useState<{
    sessionId: string;
    report: SessionReplayReport;
  } | null>(null);
  const [loadingReplayId, setLoadingReplayId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchMySessions()
      .then((list) => {
        if (!cancelled) setItems(list);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "读取历史记录失败");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [account.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (activeReplay) setActiveReplay(null);
        else onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeReplay, onClose]);

  const openReplay = async (item: PlayerHistorySessionItem) => {
    setError(null);
    setLoadingReplayId(item.sessionId);
    try {
      const data = await fetchMySessionReplay(item.sessionId);
      setActiveReplay({ sessionId: item.sessionId, report: data.replay });
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载复盘失败");
    } finally {
      setLoadingReplayId(null);
    }
  };

  if (activeReplay) {
    return (
      <div className="player-history-replay-overlay" role="dialog" aria-modal="true" aria-label="对局复盘">
        <SessionReplayView
          report={activeReplay.report}
          audience="player"
          backLabel="返回我的历史场次"
          onBack={() => setActiveReplay(null)}
        />
      </div>
    );
  }

  return (
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="我的历史场次记录"
      onClick={onClose}
    >
      <div
        className="modal-box player-history-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="player-history-header">
          <div>
            <h2>我的历史战绩</h2>
            <p>
              账号 @{account.username} · 共 {items.length} 场已完赛对局
            </p>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            关闭
          </button>
        </div>

        {error && <p className="lobby-error" role="alert">{error}</p>}

        {loading ? (
          <div className="player-history-empty">正在读取历史场次…</div>
        ) : items.length === 0 ? (
          <div className="player-history-empty">
            还没有记录在案的对局。
            <br />
            登录状态下完整打完一局游戏，战绩和详细复盘就会自动存放在这里。
          </div>
        ) : (
          <ul className="player-history-list">
            {items.map((item) => (
              <li key={item.sessionId} className="player-history-card">
                <div className="player-history-card-top">
                  <div>
                    <strong className="player-history-community">{item.communityName}</strong>
                    <span className="player-history-meta">
                      {formatDateTime(item.completedAt)} · 房号 {item.roomId} · {formatMode(item)}
                    </span>
                  </div>
                  <div className="player-history-rank">
                    {item.myRank != null ? `第 ${item.myRank} 名` : "已完赛"}
                  </div>
                </div>
                <div className="player-history-card-body">
                  <span>本场昵称：{item.myNameInGame}</span>
                  <span>
                    我的财富：<strong>{item.myWealth}</strong>
                  </span>
                  {item.myFatePersona && (
                    <span>
                      人格：{item.myFatePersona}
                      {item.myGeneCode ? `（${item.myGeneCode}）` : ""}
                    </span>
                  )}
                  {item.eraTheme && <span>时代：{item.eraTheme}</span>}
                </div>
                <div className="player-history-card-foot">
                  <span className="player-history-top-player">
                    本场首富：{item.topPlayer.name}（{item.topPlayer.wealth}）
                  </span>
                  {item.hasSnapshot && (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={loadingReplayId === item.sessionId}
                      onClick={() => void openReplay(item)}
                    >
                      {loadingReplayId === item.sessionId ? "载入中…" : "查看复盘 →"}
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};

export const PlayerHistoryModal: React.FC<Props> = ({ open, account, onClose }) => {
  if (!open || !account) return null;
  return <PlayerHistoryModalBody key={account.id} account={account} onClose={onClose} />;
};
