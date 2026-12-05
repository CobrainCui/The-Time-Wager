import React, { useState } from "react";
import { uiRem } from "../utils/typography";
import { GameState, Player } from "../types";
import { socket } from "../socket";
import { isAiPlayer } from "../utils/isAiPlayer";
import {
  Chart as ChartJS,
  RadialLinearScale,
  PointElement,
  LineElement,
  BarElement,
  Filler,
  Tooltip,
  Legend,
  CategoryScale,
  LinearScale,
  Title,
} from "chart.js";
import { Radar, Line, Bar } from "react-chartjs-2";
import { buildPdfProjectParticipationChart } from "../utils/gameOverPdf";
import { CommunityLeaderboard } from "../components/CommunityLeaderboard";
import {
  buildPdfProjectBarChartData,
  PDF_PROJECT_BAR_COLORS,
} from "../utils/playerManualPdfCharts";
import { normalizePersonaScores } from "../utils/personaReport";
import {
  buildGameOverRadarDataset,
  PersonaBehaviorProfile,
} from "../components/PersonaReportSections";
import {
  PlayerTagBadge,
  TagDetailModal,
  toBadgeVisualInput,
  type TagDetailSelection,
} from "../components/PlayerTagBadge";
import { tierLabel } from "../config/tagCatalog";
import { FeedbackWall } from "../components/feedback/FeedbackWall";
import {
  getOwnedReviewForSession,
  type FeedbackGameContext,
  type FeedbackItem,
} from "../api/feedback";

ChartJS.register(
  RadialLinearScale,
  PointElement,
  LineElement,
  BarElement,
  Filler,
  Tooltip,
  Legend,
  CategoryScale,
  LinearScale,
  Title
);

/** 玩家端统一使用平台琥珀金图表色（人格判定与 PDF 导出暂对玩家端隐藏） */
const REPORT_ACCENT = "#e5b85c";

interface Props {
  game: GameState;
  me?: Player;
  /** 保留入参以兼容上层调用（当前对玩家端隐藏人格立绘） */
  personaImages?: Record<string, number>;
  tagImages?: Record<string, number>;
  /** 主持嵌入：只展示公开排行，不展示个人统计块 */
  embed?: boolean;
}

export const GameOver: React.FC<Props> = ({ game, me, tagImages = {}, embed = false }) => {
  const [selectedTag, setSelectedTag] = useState<TagDetailSelection | null>(null);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [feedbackMode, setFeedbackMode] = useState<"list" | "write">("list");
  const [feedbackInitialRating, setFeedbackInitialRating] = useState(0);
  const [hoverStar, setHoverStar] = useState(0);
  const [mySavedReview, setMySavedReview] = useState<FeedbackItem | null>(null);
  const [editingReview, setEditingReview] = useState<FeedbackItem | null>(null);
  /** 房主不在线时，任何在线真人都可以重开一局 */
  const roomOwner = game.players.find((p) => p.id === game.roomOwnerId);
  const canRematch = Boolean(me) && (!roomOwner || roomOwner.id === me!.id || !roomOwner.connected);

  const sortedPlayers = [...game.players].sort((a, b) => b.wealth - a.wealth);
  // AI 与真人平权：社区总财富按全部座位统计，AI 也可以成为首富。
  const totalWealth = game.players.reduce((s, p) => s + p.wealth, 0);
  const myResult = me?.analysisResult;
  const humanCount = game.players.filter((p) => !isAiPlayer(p)).length;
  const aiCount = game.players.length - humanCount;
  const modeLabel =
    humanCount <= 1
      ? `单人 + ${aiCount}名AI`
      : aiCount > 0
        ? `${humanCount}真人 + ${aiCount}AI`
        : `${humanCount}人真人局`;
  const feedbackGameContext: FeedbackGameContext = {
    modeLabel,
    humanCount,
    aiCount,
  };
  const sessionKey = `${game.roomId}_${game.communityName ?? ""}_${totalWealth}`;
  const ownedSessionReview = getOwnedReviewForSession(sessionKey);
  const hasReviewedMatch = Boolean(mySavedReview || ownedSessionReview);

  const openQuickRate = (star: number) => {
    setEditingReview(null);
    setFeedbackInitialRating(star);
    setFeedbackMode("write");
    setFeedbackOpen(true);
  };

  const openFeedbackList = () => {
    setEditingReview(null);
    setFeedbackInitialRating(0);
    setFeedbackMode("list");
    setFeedbackOpen(true);
  };

  const openEditOwnReview = () => {
    if (mySavedReview) {
      setEditingReview(mySavedReview);
      setFeedbackInitialRating(mySavedReview.rating);
      setFeedbackMode("write");
    } else {
      setEditingReview(null);
      setFeedbackInitialRating(0);
      setFeedbackMode("list");
    }
    setFeedbackOpen(true);
  };

  const normalizedScores = myResult ? normalizePersonaScores(myResult.scores) : null;
  const wealthHistory = me?.wealthHistory?.length ? me.wealthHistory : [me?.wealth ?? 0];

  const radarData =
    me && normalizedScores
      ? buildGameOverRadarDataset(normalizedScores, REPORT_ACCENT)
      : null;

  const lineData = {
    labels: wealthHistory.map((_, i) => `R${i}`),
    datasets: [
      {
        label: "财富曲线",
        data: wealthHistory,
        borderColor: REPORT_ACCENT,
        backgroundColor: "rgba(229, 184, 92, 0.14)",
        borderWidth: 3,
        pointRadius: 2,
        pointBackgroundColor: REPORT_ACCENT,
        tension: 0.35,
        fill: true,
      },
    ],
  };

  const projectParticipation = me ? buildPdfProjectParticipationChart(game, me) : null;
  const projectBarData = projectParticipation
    ? buildPdfProjectBarChartData(projectParticipation)
    : null;
  const barMaxCount = projectParticipation
    ? Math.max(
        projectParticipation.unfinished.length,
        projectParticipation.completed.length,
        projectParticipation.exploded.length,
        1
      )
    : 1;
  const barStepSize = barMaxCount <= 4 ? 1 : barMaxCount <= 8 ? 2 : Math.ceil(barMaxCount / 4);

  const rankBadge = (i: number) => {
    if (i === 0) return { bg: "#f59e0b", color: "#000", text: "🥇" };
    if (i === 1) return { bg: "#94a3b8", color: "#000", text: "🥈" };
    if (i === 2) return { bg: "#cd7c32", color: "#fff", text: "🥉" };
    return { bg: "#1f2937", color: "#6b7280", text: `${i + 1}` };
  };

  return (
    <div className="gameover-page" style={{ minHeight: "100vh", background: "#070b14", padding: "2rem 1rem", overflowY: "auto" }}>
      <div style={{ position: "fixed", inset: 0, pointerEvents: "none", background: "radial-gradient(ellipse at 30% 20%, rgba(245,158,11,0.06) 0%, transparent 50%), radial-gradient(ellipse at 70% 80%, rgba(168,85,247,0.06) 0%, transparent 50%)" }} />

      <div style={{ maxWidth: "800px", margin: "0 auto", position: "relative" }}>
        <div className="gameover-head animate-slideDown" style={{ textAlign: "center", marginBottom: "3rem" }}>
          <h1
            style={{
              fontSize: "clamp(2.5rem, 10vw, 4.5rem)",
              fontWeight: 900,
              background: "linear-gradient(135deg, #f59e0b, #ef4444, #a855f7)",
              WebkitBackgroundClip: "text",
              WebkitTextFillColor: "transparent",
              backgroundClip: "text",
              lineHeight: 1,
              marginBottom: "0.75rem",
              letterSpacing: "-0.03em",
            }}
          >
            GAME OVER
          </h1>
          <h2 style={{ fontSize: uiRem(1.15), fontWeight: 700, color: "white" }}>
            社区：{game.communityName || "未命名"}
          </h2>
        </div>

        <div
          style={{
            background: "rgba(245,158,11,0.06)",
            border: "1px solid rgba(245,158,11,0.25)",
            borderRadius: "1.25rem",
            padding: "2rem",
            textAlign: "center",
            marginBottom: "2rem",
            boxShadow: "0 0 40px rgba(245,158,11,0.1)",
          }}
        >
          <div style={{ fontSize: uiRem(0.75), fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.2em", color: "var(--color-text-muted)", marginBottom: "0.75rem" }}>
            本社区总财富
          </div>
          <div style={{ fontFamily: "var(--font-mono)", fontSize: "clamp(2.5rem, 12vw, 4rem)", fontWeight: 900, color: "#fbbf24", lineHeight: 1 }}>
            {totalWealth}
          </div>
        </div>

        <CommunityLeaderboard
          entries={game.globalLeaderboard ?? []}
          highlightName={game.communityName}
        />

        <div
          style={{
            background: "var(--color-bg-card)",
            border: "1px solid var(--color-border)",
            borderRadius: "1.25rem",
            overflow: "hidden",
            marginBottom: "2rem",
          }}
        >
          <div style={{ padding: "1rem 1.5rem", borderBottom: "1px solid var(--color-border)" }}>
            <h3 style={{ fontWeight: 700, color: "white", fontSize: uiRem(1) }}>🏆 个人排行榜</h3>
          </div>
          {sortedPlayers.map((p, i) => {
            const badge = rankBadge(i);
            const isMe = p.id === me?.id;
            return (
              <div
                key={p.id}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: "0.75rem",
                  padding: "1rem 1.5rem",
                  borderBottom: "1px solid rgba(255,255,255,0.04)",
                  background: isMe ? "rgba(245,158,11,0.04)" : "transparent",
                  flexWrap: "wrap",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", flexWrap: "wrap", minWidth: 0 }}>
                  <span style={{ width: "2rem", height: "2rem", borderRadius: "50%", background: badge.bg, color: badge.color, display: "flex", alignItems: "center", justifyContent: "center", fontSize: uiRem(0.85), fontWeight: 800, flexShrink: 0 }}>
                    {badge.text}
                  </span>
                  <span style={{ fontWeight: isMe ? 700 : 500, fontSize: uiRem(1), color: isMe ? "#fbbf24" : "white" }}>
                    {p.name}
                  </span>
                  {isAiPlayer(p) && (
                    <span style={{ fontSize: uiRem(0.62), fontWeight: 700, padding: "0.15rem 0.45rem", borderRadius: "9999px", background: "rgba(56,189,248,0.12)", color: "#7dd3fc", border: "1px solid rgba(56,189,248,0.3)" }}>
                      AI
                    </span>
                  )}
                  {p.matchTags && p.matchTags.length > 0 && (
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "0.35rem" }}>
                      {p.matchTags.map((tag) => (
                        <PlayerTagBadge
                          key={tag.id}
                          tag={toBadgeVisualInput(tag)}
                          tagImages={tagImages}
                          size="xs"
                          onClick={() => setSelectedTag({ id: tag.id, ownerName: p.name, awarded: tag })}
                        />
                      ))}
                    </div>
                  )}
                </div>
                <span style={{ fontFamily: "var(--font-mono)", fontWeight: 800, fontSize: uiRem(1.25), color: isMe ? "#fbbf24" : "var(--color-text-secondary)", marginLeft: "auto" }}>
                  {p.wealth}
                </span>
              </div>
            );
          })}
        </div>

        {!embed && me && (
          <div style={{ marginBottom: "2rem" }}>
            {me.matchTags && me.matchTags.length > 0 && (
              <div
                style={{
                  background: "var(--color-bg-card)",
                  border: "1px solid rgba(250, 204, 21, 0.28)",
                  borderRadius: "1.25rem",
                  padding: "1.15rem 1.25rem",
                  marginBottom: "1rem",
                }}
              >
                <div
                  style={{
                    fontSize: uiRem(0.76),
                    fontWeight: 800,
                    letterSpacing: "0.08em",
                    color: "#fde68a",
                    marginBottom: "0.75rem",
                  }}
                >
                  🏅 本局斩获称号
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: "0.65rem" }}>
                  {me.matchTags.map((tag) => (
                    <div
                      key={tag.id}
                      onClick={() => setSelectedTag({ id: tag.id, ownerName: me.name, awarded: tag })}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setSelectedTag({ id: tag.id, ownerName: me.name, awarded: tag });
                        }
                      }}
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: "0.38rem",
                        padding: "0.75rem 0.9rem",
                        borderRadius: tag.category === "serious" ? "0.65rem" : "1rem",
                        background: `linear-gradient(135deg, ${tag.color}18, rgba(15, 23, 42, 0.65))`,
                        border: `1px solid ${tag.color}55`,
                        cursor: "pointer",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                        <PlayerTagBadge tag={toBadgeVisualInput(tag)} tagImages={tagImages} size="md" />
                        {tag.upgraded && (
                          <span style={{ fontSize: uiRem(0.75), color: "#fde047", fontWeight: 700 }}>
                            ✨ 升级！已进阶至{tierLabel(tag.tier)}
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: uiRem(0.84), color: "#f1f5f9", lineHeight: 1.5 }}>
                        {tag.blurb}
                      </div>
                      <div style={{ fontSize: uiRem(0.76), color: "#bae6fd" }}>
                        依据：{tag.evidence}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* 1. 行为六维雷达图与各维度倾向 */}
            {normalizedScores && radarData && (
              <div
                style={{
                  background: "var(--color-bg-card)",
                  border: "1px solid var(--color-border)",
                  borderRadius: "1.25rem",
                  padding: "1.5rem",
                  display: "flex",
                  flexDirection: "column",
                  gap: "0.75rem",
                  marginBottom: "1rem",
                }}
              >
                <div style={{ fontSize: uiRem(0.74), fontWeight: 700, letterSpacing: "0.15em", textTransform: "uppercase", color: "var(--color-text-muted)" }}>
                  🧭 本局行为六维雷达图
                </div>
                <PersonaBehaviorProfile
                  scores={normalizedScores}
                  game={game}
                  meId={me.id}
                  accent={REPORT_ACCENT}
                />
                <div style={{ height: "240px", marginTop: "0.75rem" }} aria-label="行为六维雷达图">
                  <Radar
                    data={radarData}
                    options={{
                      responsive: true,
                      maintainAspectRatio: false,
                      plugins: { legend: { display: false } },
                      scales: {
                        r: {
                          min: 0,
                          max: 100,
                          ticks: { display: false },
                          pointLabels: { font: { size: 11 }, color: "#cbd5e1" },
                          grid: { color: "rgba(255,255,255,0.08)" },
                          angleLines: { color: "rgba(255,255,255,0.08)" },
                        },
                      },
                    }}
                  />
                </div>
              </div>
            )}

            {/* 2. 本局财富变化曲线 */}
            <div style={{ background: "var(--color-bg-card)", border: "1px solid var(--color-border)", borderRadius: "1.25rem", padding: "1.25rem", marginBottom: "1rem" }}>
              <div style={{ fontSize: uiRem(0.74), fontWeight: 700, letterSpacing: "0.15em", textTransform: "uppercase", color: "var(--color-text-muted)", marginBottom: "0.75rem" }}>
                📈 财富曲线
              </div>
              <div style={{ height: "180px" }} aria-label="本局财富变化曲线">
                <Line
                  data={lineData}
                  options={{
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: { legend: { display: false } },
                    scales: {
                      x: { ticks: { color: "#94a3b8", font: { size: 11 } }, grid: { display: false } },
                      y: { ticks: { color: "#94a3b8", font: { size: 11 } }, grid: { color: "rgba(255,255,255,0.06)" } },
                    },
                  }}
                />
              </div>
            </div>

            {/* 3. 三色项目结局柱状图 */}
            {projectParticipation && projectBarData && (
              <div style={{ background: "var(--color-bg-card)", border: "1px solid var(--color-border)", borderRadius: "1.25rem", padding: "1.25rem", marginBottom: "1rem" }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "0.5rem", marginBottom: "0.85rem" }}>
                  <div style={{ fontSize: uiRem(0.74), fontWeight: 700, letterSpacing: "0.15em", textTransform: "uppercase", color: "var(--color-text-muted)" }}>
                    📊 参与项目结局统计
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "0.55rem", fontSize: uiRem(0.78), fontWeight: 700 }}>
                    <span style={{ color: "#93c5fd" }}>
                      ● 未完成 {projectParticipation.unfinished.length}
                    </span>
                    <span style={{ color: "#6ee7b7" }}>
                      ● 恰好完成 {projectParticipation.completed.length}
                    </span>
                    <span style={{ color: "#fca5a5" }}>
                      ● 投资失败 {projectParticipation.exploded.length}
                    </span>
                  </div>
                </div>
                <div style={{ height: "190px" }} aria-label="参与项目三种结局三色柱状图">
                  <Bar
                    data={projectBarData}
                    options={{
                      responsive: true,
                      maintainAspectRatio: false,
                      plugins: { legend: { display: false } },
                      scales: {
                        x: {
                          ticks: { color: "#e2e8f0", font: { size: 12, weight: 700 } },
                          grid: { display: false },
                        },
                        y: {
                          beginAtZero: true,
                          max: barMaxCount,
                          ticks: {
                            stepSize: barStepSize,
                            color: "#94a3b8",
                            font: { size: 11 },
                            precision: 0,
                          },
                          grid: { color: "rgba(255,255,255,0.06)" },
                        },
                      },
                    }}
                  />
                </div>
                {(projectParticipation.unfinished.length > 0 ||
                  projectParticipation.completed.length > 0 ||
                  projectParticipation.exploded.length > 0) && (
                  <div style={{ marginTop: "0.85rem", display: "flex", flexDirection: "column", gap: "0.35rem", fontSize: uiRem(0.8), color: "var(--color-text-secondary)" }}>
                    {projectParticipation.completed.length > 0 && (
                      <div>
                        <strong style={{ color: PDF_PROJECT_BAR_COLORS[1] }}>恰好完成：</strong>
                        {projectParticipation.completed.join("、")}
                      </div>
                    )}
                    {projectParticipation.unfinished.length > 0 && (
                      <div>
                        <strong style={{ color: PDF_PROJECT_BAR_COLORS[0] }}>未完成：</strong>
                        {projectParticipation.unfinished.join("、")}
                      </div>
                    )}
                    {projectParticipation.exploded.length > 0 && (
                      <div>
                        <strong style={{ color: PDF_PROJECT_BAR_COLORS[2] }}>投资失败：</strong>
                        {projectParticipation.exploded.join("、")}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {!embed && (
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "0.75rem" }}>
            <div style={{ display: "flex", justifyContent: "center", gap: "1rem", flexWrap: "wrap", width: "100%" }}>
              {canRematch && (
                <button
                  onClick={() => socket.emit("playerRematch")}
                  className="btn"
                  type="button"
                  title="同一房间回到等待房，重新选人数和难度"
                  style={{
                    background: "rgba(255,255,255,0.06)",
                    border: "1px solid var(--color-border)",
                    color: "var(--color-text-primary)",
                    minWidth: "10rem",
                  }}
                >
                  🔄 再来一局
                </button>
              )}
            </div>

            <div className="gameover-feedback-card">
              {hasReviewedMatch ? (
                <>
                  <div className="gameover-feedback-title">✓ 已提交本局评价，感谢你的反馈</div>
                  <div className="gameover-feedback-actions">
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{
                        background: "rgba(255,255,255,0.06)",
                        border: "1px solid var(--color-border)",
                        color: "var(--color-text-primary)",
                      }}
                      onClick={openFeedbackList}
                    >
                      查看玩家口碑
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{
                        background: "rgba(201,151,58,0.14)",
                        border: "1px solid rgba(201,151,58,0.45)",
                        color: "var(--color-gold)",
                      }}
                      onClick={openEditOwnReview}
                    >
                      {mySavedReview ? "修改我的评价" : "查看 / 修改"}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="gameover-feedback-title">这局玩得怎么样？点星星留下真实评价</div>
                  <div
                    className="gameover-feedback-stars"
                    role="group"
                    aria-label="为本局打 1 到 5 星"
                    onMouseLeave={() => setHoverStar(0)}
                  >
                    {[1, 2, 3, 4, 5].map((star) => (
                      <button
                        key={star}
                        type="button"
                        className={`gameover-feedback-star${hoverStar >= star ? " is-lit" : ""}`}
                        aria-label={`打 ${star} 星并写评价`}
                        onMouseEnter={() => setHoverStar(star)}
                        onFocus={() => setHoverStar(star)}
                        onBlur={() => setHoverStar(0)}
                        onClick={() => openQuickRate(star)}
                      >
                        ★
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    className="gameover-feedback-wall-link"
                    onClick={openFeedbackList}
                  >
                    看看其他玩家怎么评 →
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      <TagDetailModal
        selection={selectedTag}
        tagImages={tagImages}
        onClose={() => setSelectedTag(null)}
      />

      {!embed && (
        <FeedbackWall
          open={feedbackOpen}
          onClose={() => setFeedbackOpen(false)}
          source="game_over"
          initialMode={feedbackMode}
          initialRating={feedbackInitialRating}
          gameContext={feedbackGameContext}
          sessionKey={sessionKey}
          initialEditItem={editingReview}
          onReviewSaved={(item) => setMySavedReview(item)}
        />
      )}
    </div>
  );
};
