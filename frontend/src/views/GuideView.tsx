import { useEffect, useMemo, useRef, useState } from "react";
import { socket } from "../socket";
import type { GameState, Player } from "../types";
import { DropoutVoteCard } from "../components/DropoutVoteCard";
import { isAiPlayer } from "../utils/isAiPlayer";
import { AdminAiObserverPanel } from "../components/admin/AdminAiObserverPanel";
import { AdminTutorialHostSection } from "../components/admin/AdminTutorialHostSection";

const PHASE_LABELS: Record<string, string> = {
  ROOM_WAITING: "等待房",
  ERA_INTRO: "时代介绍",
  TUTORIAL: "新手教程",
  AUCTION: "拍卖",
  BUFF_USAGE: "道具",
  INVESTMENT: "投资",
  SETTLEMENT: "结算",
  COMMUNITY_NAMING: "社区命名",
  GAME_OVER: "终局",
};

const DIFFICULTY_LABELS: Record<string, string> = {
  easy: "休闲",
  normal: "标准",
  hard: "困难",
};

function useCountdown(endsAt: number | undefined, serverNow: number | undefined) {
  const [now, setNow] = useState(Date.now());
  const offsetRef = useRef(0);
  const lastServerNow = useRef<number | undefined>(undefined);
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  // 只在收到新的服务端时间时校准一次偏移，否则每次渲染都会抵消掉走过的时间
  if (serverNow && serverNow !== lastServerNow.current) {
    lastServerNow.current = serverNow;
    offsetRef.current = serverNow - Date.now();
  }
  if (typeof endsAt !== "number") return null;
  return Math.max(0, endsAt - (now + offsetRef.current));
}

function formatMs(ms: number): string {
  const total = Math.ceil(ms / 1000);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

function aiStatusText(game: GameState, player: Player): string {
  const status = game.aiTurnStatuses?.[player.id];
  if (player.ready) return "✓ 已提交";
  if (!status) return "—";
  if (status.state !== "thinking") {
    return status.stage === "fallback" ? "保守方案" : "✓ 已提交";
  }
  const elapsed = status.startedAt ? Math.max(0, Math.round((Date.now() - status.startedAt) / 1000)) : 0;
  if (status.stage === "retrying") return `卡住了，已重试 · ${elapsed}s`;
  return `思考中 · ${elapsed}s`;
}

/**
 * 讲解员面板：按阶段只突出当前要做的事，其余信息收起。
 * - 教程中：幻灯片 + 主持提示（与 Admin 同款，翻页/结束）
 * - 等待房：房间设置 + 开始对局
 * - 对局中：玩家监控 + AI 观察
 * - 明细（结算、投资、拍卖、手牌、AI 推理、规则卡）默认收起，投屏不露底。
 */
export default function GuideView({
  game,
  onExit,
  onBackToPlayer,
}: {
  game: GameState;
  /** 回首页：讲解席保留，首页有「回到讲解席」 */
  onExit: () => void;
  /** 开局前回到玩家位（起身并以原昵称入座同一房间） */
  onBackToPlayer: () => void;
}) {
  const remainMs = useCountdown(
    game.phase === "INVESTMENT" ? game.investmentEndsAt : game.phase === "AUCTION" ? game.autoHostNextActionAt : undefined,
    game.serverNow
  );
  const [diffHelpOpen, setDiffHelpOpen] = useState(false);
  const humans = useMemo(() => game.players.filter((p) => !isAiPlayer(p)), [game.players]);
  const aiSeats = useMemo(() => game.players.filter((p) => isAiPlayer(p)), [game.players]);
  const isWaiting = game.phase === "ROOM_WAITING";
  const isTutorial = game.phase === "TUTORIAL";
  const targetSeats = game.targetSeats ?? 6;
  const aiCount = game.aiSeats ?? aiSeats.length;
  const paused = typeof game.gamePausedAt === "number";
  const canPause = ["ERA_INTRO", "AUCTION", "BUFF_USAGE", "INVESTMENT", "SETTLEMENT", "COMMUNITY_NAMING"].includes(
    game.phase
  );
  const feed = (game.publicFeed ?? []).slice(-6).reverse();
  const settlement = game.lastSettlement;
  const vote = game.dropoutVote ?? null;
  const canVote = Boolean(vote) && (vote?.mode === "host" || false);
  const submittedCount = game.players.filter((p) => aiStatusText(game, p).startsWith("✓")).length;

  const kick = (player: Player) => {
    if (!window.confirm(`把 ${player.name} 移出房间？局中会由 AI 接管其座位。`)) return;
    socket.emit("playerKickPlayer", { targetPlayerId: player.id }, (res?: { ok?: boolean; error?: string }) => {
      if (res && res.ok === false && res.error) window.alert(res.error);
    });
  };

  return (
    <div className="guide-view">
      <header className="guide-topbar">
        <div className="guide-topbar-main">
          <span className="guide-badge">🎙 讲解员</span>
          <strong>
            房间 {game.roomId} · 第 {game.currentEra} 时代 · 第 {game.globalRound} 轮 ·{" "}
            {PHASE_LABELS[game.phase] ?? game.phase}
          </strong>
          {remainMs != null && <span className="guide-timer">{formatMs(remainMs)}</span>}
        </div>
        <div className="guide-topbar-actions">
          {canPause && (
            <button
              type="button"
              className="guide-btn"
              onClick={() => socket.emit(paused ? "playerResumeGame" : "playerPauseGame")}
            >
              {paused ? "▶️ 继续" : "⏸ 暂停"}
            </button>
          )}
          {(game.phase === "ROOM_WAITING" || game.phase === "ERA_INTRO") && (
            <button type="button" className="guide-btn" onClick={() => socket.emit("guideStartTutorial")}>
              📖 开始讲解教程
            </button>
          )}
          {isWaiting && (
            <button
              type="button"
              className="guide-btn"
              onClick={() => {
                if (window.confirm("回到玩家位？你会以原昵称作为玩家进入这个房间的等待室。")) onBackToPlayer();
              }}
            >
              🎮 回到玩家位
            </button>
          )}
          <button type="button" className="guide-btn guide-btn--ghost" onClick={onExit}>
            回首页（讲解席保留）
          </button>
        </div>
      </header>

      <div className="guide-strip" aria-label="全场概览">
        <span>
          真人在线 <b>{humans.filter((p) => p.connected).length}/{humans.length}</b>
        </span>
        <span>
          AI 席位 <b>{aiSeats.length}</b>
        </span>
        <span>
          已提交 <b>{submittedCount}/{game.players.length}</b>
        </span>
        <span>
          场上项目 <b>{game.activeProjects.length}</b>
        </span>
      </div>

      {paused && <div className="guide-paused">⏸ 对局已暂停{game.gamePausedByName ? `（${game.gamePausedByName}）` : ""}</div>}

      <DropoutVoteCard vote={vote} canVote={canVote} />

      {isTutorial && (
        <AdminTutorialHostSection
          game={game}
          onPrev={() => socket.emit("guideTutorialPrev")}
          onNext={() => socket.emit("guideTutorialNext")}
          onFinish={() => socket.emit("guideTutorialEnd")}
        />
      )}

      {isWaiting && (
        <section className="guide-card">
          <h3>开局前设置</h3>
          <div className="guide-setup-row">
            <span>本局人数</span>
            <div className="guide-seg">
              {[4, 5, 6].map((count) => (
                <button
                  key={count}
                  type="button"
                  className={targetSeats === count ? "is-active" : ""}
                  disabled={humans.length > count}
                  onClick={() => socket.emit("playerUpdateRoom", { targetSeats: count })}
                >
                  {count} 人
                </button>
              ))}
            </div>
          </div>
          <div className="guide-setup-row">
            <span>AI 数量</span>
            <div className="guide-seg">
              <button type="button" onClick={() => socket.emit("playerUpdateRoom", { aiSeats: Math.max(0, aiCount - 1) })}>
                −
              </button>
              <b>{aiCount}</b>
              <button type="button" onClick={() => socket.emit("playerUpdateRoom", { aiSeats: Math.min(5, aiCount + 1) })}>
                ＋
              </button>
            </div>
          </div>
          <div className="guide-setup-row">
            <span>
              AI 难度
              <button type="button" className="guide-link" onClick={() => setDiffHelpOpen((v) => !v)}>
                ⓘ 说明
              </button>
            </span>
            <div className="guide-seg">
              {(["easy", "normal", "hard"] as const).map((level) => (
                <button
                  key={level}
                  type="button"
                  className={(game.aiDifficulty ?? "normal") === level ? "is-active" : ""}
                  onClick={() => socket.emit("playerUpdateRoom", { aiDifficulty: level })}
                >
                  {DIFFICULTY_LABELS[level]}
                </button>
              ))}
            </div>
          </div>
          {diffHelpOpen && (
            <p className="guide-help">
              难度越高 AI 想得越久，这是目前大模型的速度限制。休闲最多约 40 秒，标准最多约 1 分钟，困难最多约 70 秒。
            </p>
          )}
          <div className="guide-setup-row">
            <span>有人掉线久了怎么办（开局后锁定）</span>
            <div className="guide-seg">
              <button
                type="button"
                className={(game.dropoutPolicy ?? "vote") === "vote" ? "is-active" : ""}
                onClick={() => socket.emit("playerUpdateRoom", { dropoutPolicy: "vote" })}
              >
                大家投票
              </button>
              <button
                type="button"
                className={game.dropoutPolicy === "host" ? "is-active" : ""}
                onClick={() => socket.emit("playerUpdateRoom", { dropoutPolicy: "host" })}
              >
                房主决定
              </button>
            </div>
          </div>
          <button
            type="button"
            className="guide-btn guide-btn--primary guide-start"
            disabled={game.players.length < 4}
            onClick={() => socket.emit("playerStartGame")}
          >
            开始对局（{game.players.length} 席）
          </button>
        </section>
      )}

      <section className="guide-card">
        <h3>玩家监控</h3>
        <table className="guide-table guide-table--monitor">
          <thead>
            <tr>
              <th>玩家</th>
              <th>财富</th>
              <th>精力</th>
              <th>状态</th>
              <th>在线</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {game.players.map((p) => {
              const online = p.connected ? "● 在线" : p.aiTakeover ? "AI 代打" : p.seatFrozen ? "已冻结" : "○ 离线";
              const status = aiStatusText(game, p);
              return (
                <tr key={p.id} className={p.connected || isAiPlayer(p) ? "" : "is-offline"}>
                  <td>
                    {p.name}
                    {isAiPlayer(p) && <em className="guide-tag">AI</em>}
                    {p.id === game.roomOwnerId && <em className="guide-tag">房主</em>}
                  </td>
                  <td>{p.wealth}</td>
                  <td>{p.energy ?? "—"}</td>
                  <td>
                    <span className={`guide-chip${status.startsWith("✓") ? " is-done" : status === "—" ? "" : " is-busy"}`}>
                      {status}
                    </span>
                  </td>
                  <td>{online}</td>
                  <td>
                    {!isAiPlayer(p) && !p.connected && (
                      <button type="button" className="guide-link" onClick={() => kick(p)}>
                        移出 / 换 AI
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      <section className="guide-card">
        <h3>公开动态</h3>
        {feed.length === 0 ? (
          <p className="guide-help">暂无动态。</p>
        ) : (
          <ul className="guide-feed">
            {feed.map((item) => (
              <li key={item.id}>{item.text}</li>
            ))}
          </ul>
        )}
      </section>

      <details className="guide-card guide-fold">
        <summary>▸ AI 观察（内心戏与实际决策对照）</summary>
        <AdminAiObserverPanel game={game} />
      </details>

      <details className="guide-card guide-fold">
        <summary>▸ 更多明细（默认收起，投屏前别展开）</summary>
        <div className="guide-panels">
          {settlement && (
            <details className="guide-card">
              <summary>本轮结算明细（第 {settlement.round} 轮）</summary>
              <table className="guide-table">
                <thead>
                  <tr>
                    <th>项目</th>
                    <th>类型</th>
                    <th>结果</th>
                  </tr>
                </thead>
                <tbody>
                  {settlement.results.map((r, idx) => (
                    <tr key={`${r.projectId}-${idx}`}>
                      <td>{r.name}</td>
                      <td>{r.type}</td>
                      <td>{r.isExploded ? "💥 投爆" : `本轮投入 ${r.totalInvested}`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          )}

          <details className="guide-card">
            <summary>本轮投资明细</summary>
            <table className="guide-table">
              <thead>
                <tr>
                  <th>玩家</th>
                  <th>剩余精力</th>
                  <th>本轮投入</th>
                </tr>
              </thead>
              <tbody>
                {game.players.map((p) => (
                  <tr key={p.id}>
                    <td>{p.name}</td>
                    <td>{p.energy}</td>
                    <td>
                      {Object.entries(p.investment ?? {})
                        .map(([pid, amount]) => {
                          const project = game.activeProjects.find((x) => String(x.id) === pid);
                          return `${project?.name ?? `项目${pid}`} ${amount}`;
                        })
                        .join(" · ") || "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>

          <details className="guide-card">
            <summary>拍卖出价明细</summary>
            {(game.auctionBids ?? []).length === 0 ? (
              <p className="guide-help">本场还没有出价。</p>
            ) : (
              <table className="guide-table">
                <thead>
                  <tr>
                    <th>玩家</th>
                    <th>出价</th>
                    <th>出价时财富</th>
                  </tr>
                </thead>
                <tbody>
                  {(game.auctionBids ?? []).slice(-20).map((bid) => (
                    <tr key={bid.bidId}>
                      <td>{bid.playerName}</td>
                      <td>{bid.amount}</td>
                      <td>{bid.wealthAtBid}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </details>

          <details className="guide-card">
            <summary>手牌</summary>
            <ul className="guide-hands">
              {game.players.map((p) => (
                <li key={p.id}>
                  <strong>{p.name}</strong>
                  <span>手牌：{(p.inventory ?? []).join("、") || "无"}</span>
                  <span>已用：{(p.usedCards ?? []).join("、") || "无"}</span>
                </li>
              ))}
            </ul>
          </details>

          <details className="guide-card">
            <summary>AI 推理</summary>
            {(game.aiDecisions ?? []).length === 0 ? (
              <p className="guide-help">本局暂时没有 AI 决策记录。</p>
            ) : (
              <ul className="guide-reasoning">
                {(game.aiDecisions ?? [])
                  .slice(-12)
                  .reverse()
                  .map((d) => (
                    <li key={d.id}>
                      <strong>
                        {d.playerName} · {PHASE_LABELS[d.phase] ?? d.phase}
                      </strong>
                      <p>{d.reasoning}</p>
                    </li>
                  ))}
              </ul>
            )}
          </details>

          <details className="guide-card">
            <summary>规则卡速查（可投屏讲）</summary>
            <p className="guide-help">
              超额扣罚、历史收益追回、结算拆账的讲法见《规则卡》文档（docs/待审/超额与追回规则卡.md）。正式上线后这里会直接显示规则卡。
            </p>
          </details>
        </div>
      </details>
    </div>
  );
}
