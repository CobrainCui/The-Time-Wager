import React, { useEffect, useState } from "react";
import { GameState, Player } from "../types";
import { socket } from "../socket";
import { isAiPlayer } from "../utils/isAiPlayer";
import {
  FATE_SKETCH_PERSONA_COLORS,
  getFateSketchPlayerDesc,
} from "../config/personaConfig";
import {
  getPersonaDefaultImageSrc,
  getPersonaImageDisplay,
  getPersonaImageSlug,
} from "../utils/gameImageDisplay";
import {
  Chart as ChartJS,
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
import { Line, Bar } from "react-chartjs-2";
import { buildPdfProjectParticipationChart } from "../utils/gameOverPdf";
import { CommunityLeaderboard } from "../components/CommunityLeaderboard";
import {
  buildPdfProjectBarChartData,
  PDF_PROJECT_BAR_COLORS,
} from "../utils/playerManualPdfCharts";
import { PersonaSecondaryHints } from "../components/PersonaReportSections";
import { PersonaSpectrumPanel } from "../components/PersonaSpectrumPanel";
import { PersonaPortraitImage } from "../components/PersonaPortraitImage";
import { PersonaTypeModal } from "../components/PersonaTypeModal";
import {
  PlayerTagBadge,
  TagDetailModal,
  TagIconArtwork,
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
import { getPlayerAuthToken } from "../api/playerAuth";
import { SessionReplayView } from "../components/replay/SessionReplayView";
import type { SessionReplayReport } from "../components/replay/replayTypes";

ChartJS.register(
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

const REPORT_ACCENT = "#e5b85c";

type ReviewTab = "persona" | "wealth" | "leaderboard";

interface Props {
  game: GameState;
  me?: Player;
  personaImages?: Record<string, number>;
  tagImages?: Record<string, number>;
  /** 主持嵌入：只展示公开排行，不展示个人统计块 */
  embed?: boolean;
}

export const GameOver: React.FC<Props> = ({
  game,
  me,
  personaImages = {},
  tagImages = {},
  embed = false,
}) => {
  const [selectedTag, setSelectedTag] = useState<TagDetailSelection | null>(null);
  const [personaModalName, setPersonaModalName] = useState<string | null>(null);
  const [reviewTab, setReviewTab] = useState<ReviewTab>(() =>
    embed ? "leaderboard" : "persona"
  );
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [feedbackMode, setFeedbackMode] = useState<"list" | "write">("list");
  const [feedbackInitialRating, setFeedbackInitialRating] = useState(0);
  const [hoverStar, setHoverStar] = useState(0);
  const [mySavedReview, setMySavedReview] = useState<FeedbackItem | null>(null);
  const [editingReview, setEditingReview] = useState<FeedbackItem | null>(null);
  const [replayReport, setReplayReport] = useState<SessionReplayReport | null>(null);
  const [replayLoading, setReplayLoading] = useState(false);
  const [replayError, setReplayError] = useState<string | null>(null);

  useEffect(() => {
    if (!replayReport) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setReplayReport(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [replayReport]);

  const openCurrentMatchReplay = () => {
    if (replayLoading) return;
    setReplayError(null);
    setReplayLoading(true);
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      setReplayLoading(false);
      setReplayError("载入完整复盘超时，请稍后再试");
    }, 12_000);
    socket.emit(
      "playerRequestSessionReplay",
      (res?: { ok?: boolean; replay?: SessionReplayReport; error?: string }) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        setReplayLoading(false);
        if (res?.ok && res.replay) {
          setReplayReport(res.replay);
        } else {
          setReplayError(res?.error || "暂时无法载入本局完整复盘");
        }
      }
    );
  };

  /** 房主不在线时，任何在线真人都可以重开一局 */
  const roomOwner = game.players.find((p) => p.id === game.roomOwnerId);
  const canRematch =
    Boolean(me) && (!roomOwner || roomOwner.id === me!.id || !roomOwner.connected);

  const sortedPlayers = [...game.players].sort((a, b) => b.wealth - a.wealth);
  // AI 与真人平权：社区总财富按全部座位统计，AI 也可以成为首富。
  const totalWealth = game.players.reduce((s, p) => s + p.wealth, 0);
  const leaderboard = game.globalLeaderboard ?? [];
  const communityRankIdx = game.communityName
    ? leaderboard.findIndex((e) => e.name === game.communityName)
    : -1;
  const communityRank = communityRankIdx >= 0 ? communityRankIdx + 1 : null;

  const myResult = me?.analysisResult;
  const myPersonaName = myResult?.primaryPersona ?? "";
  const myPersonaColor = myPersonaName
    ? FATE_SKETCH_PERSONA_COLORS[myPersonaName] || REPORT_ACCENT
    : REPORT_ACCENT;
  const myPersonaDisplay = myPersonaName
    ? getPersonaImageDisplay(myPersonaName, personaImages)
    : null;
  const myPersonaFallbackSrc = myPersonaName
    ? getPersonaDefaultImageSrc(getPersonaImageSlug(myPersonaName))
    : undefined;
  const myPersonaDesc = myPersonaName
    ? getFateSketchPlayerDesc(myPersonaName, myResult?.primaryPersonaDesc)
    : "";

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
    ...(myPersonaName ? { personaName: myPersonaName } : {}),
  };
  const sessionKey = `${game.roomId}_${game.communityName ?? ""}_${totalWealth}`;
  const ownedSessionReview = getOwnedReviewForSession(sessionKey);
  const hasReviewedMatch = Boolean(mySavedReview || ownedSessionReview);
  const isLoggedIn = Boolean(getPlayerAuthToken());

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

  const jumpToLeaderboard = () => {
    setReviewTab("leaderboard");
    window.setTimeout(() => {
      document
        .getElementById("gameover-review-section")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 30);
  };

  const wealthHistory = me?.wealthHistory?.length
    ? me.wealthHistory
    : [me?.wealth ?? 0];

  const lineData = {
    labels: wealthHistory.map((_, i) => `R${i}`),
    datasets: [
      {
        label: "财富",
        data: wealthHistory,
        borderColor: REPORT_ACCENT,
        backgroundColor: "rgba(229, 184, 92, 0.14)",
        borderWidth: 3,
        pointRadius: 2.5,
        pointBackgroundColor: REPORT_ACCENT,
        tension: 0.35,
        fill: true,
      },
    ],
  };

  const projectParticipation = me
    ? buildPdfProjectParticipationChart(game, me)
    : null;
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
  const barStepSize =
    barMaxCount <= 4 ? 1 : barMaxCount <= 8 ? 2 : Math.ceil(barMaxCount / 4);

  const rankBadge = (i: number) => {
    if (i === 0) return { bg: "#f59e0b", color: "#000", text: "🥇" };
    if (i === 1) return { bg: "#94a3b8", color: "#000", text: "🥈" };
    if (i === 2) return { bg: "#cd7c32", color: "#fff", text: "🥉" };
    return { bg: "#1f2937", color: "#94a3b8", text: `${i + 1}` };
  };

  const myTags = me?.matchTags ?? [];
  const showShowcase = !embed && me && (myResult || myTags.length > 0);

  return (
    <div
      className="gameover-page"
      style={{
        minHeight: "100vh",
        background: "#070b14",
        padding: "1.35rem 1rem 4.5rem",
        overflowY: "auto",
      }}
    >
      <div
        style={{
          position: "fixed",
          inset: 0,
          pointerEvents: "none",
          background:
            "radial-gradient(ellipse at 30% 18%, rgba(245,158,11,0.06) 0%, transparent 50%), radial-gradient(ellipse at 70% 80%, rgba(168,85,247,0.06) 0%, transparent 50%)",
        }}
      />

      <div className="gameover-container">
        {/* 第一层：顶部精简成绩条 */}
        <header className="gameover-compact-head animate-slideDown">
          <div className="gameover-compact-left">
            <span className="gameover-eyebrow">GAME OVER</span>
            <h1 className="gameover-community-name">
              {game.communityName || "未命名社区"}
            </h1>
          </div>
          <div className="gameover-compact-right">
            <div className="gameover-wealth-chip">
              <span>社区总财富</span>
              <strong>{totalWealth}</strong>
            </div>
            {communityRank !== null && (
              <button
                type="button"
                className="gameover-rank-pill"
                onClick={jumpToLeaderboard}
                title="点击查看全服社区榜"
              >
                全服第 {communityRank} 名 ›
              </button>
            )}
          </div>
        </header>

        {/* 第二层：🏆 本局个人排行榜（首屏直达胜负） */}
        <section className="gameover-rank-card" aria-label="个人排行榜">
          <div className="gameover-card-head">
            <h3>🏆 个人排行榜</h3>
          </div>
          <div>
            {sortedPlayers.map((p, i) => {
              const badge = rankBadge(i);
              const isMe = !embed && p.id === me?.id;
              const pPersona = p.analysisResult?.primaryPersona;
              const pColor = pPersona
                ? FATE_SKETCH_PERSONA_COLORS[pPersona] || "#60a5fa"
                : "#60a5fa";
              return (
                <div
                  key={p.id}
                  className={`gameover-rank-row${isMe ? " is-me" : ""}`}
                >
                  <div className="gameover-rank-identity">
                    <span
                      className="gameover-rank-num"
                      style={{ background: badge.bg, color: badge.color }}
                    >
                      {badge.text}
                    </span>
                    <span
                      className="gameover-rank-name"
                      style={{
                        fontWeight: isMe ? 800 : 600,
                        color: isMe ? "#fbbf24" : "#f8fafc",
                      }}
                    >
                      {p.name}
                    </span>
                    {isAiPlayer(p) && (
                      <span className="gameover-ai-chip">AI</span>
                    )}
                    {p.equippedTag && (
                      <PlayerTagBadge
                        tag={toBadgeVisualInput(p.equippedTag)}
                        tagImages={tagImages}
                        size="xs"
                        onClick={() =>
                          setSelectedTag({
                            id: p.equippedTag!.id,
                            ownerName: p.name,
                            tier: p.equippedTag!.tier,
                          })
                        }
                      />
                    )}
                    {pPersona && (
                      <button
                        type="button"
                        className="gameover-persona-chip"
                        onClick={() => setPersonaModalName(pPersona)}
                        style={{
                          background: `${pColor}1e`,
                          color: pColor,
                          borderColor: `${pColor}55`,
                        }}
                        title={`查看「${pPersona}」详情`}
                      >
                        {pPersona}
                      </button>
                    )}
                  </div>
                  <span
                    className="gameover-rank-wealth"
                    style={{ color: isMe ? "#fbbf24" : "var(--color-text-secondary)" }}
                  >
                    {p.wealth}
                  </span>
                </div>
              );
            })}
          </div>
        </section>

        {/* 第三层：✨ 我的本局画像（6类人格轻卡 + 本局斩获称号） */}
        {showShowcase && (
          <section
            className={`gameover-showcase-grid${
              myResult && myTags.length > 0 ? " has-both" : ""
            }`}
            aria-label="我的本局画像"
          >
            {myResult && myPersonaDisplay && (
              <div
                className="gameover-persona-card"
                style={{ borderColor: `${myPersonaColor}55` }}
              >
                <button
                  type="button"
                  className="gameover-persona-thumb gameover-persona-thumb-btn"
                  onClick={() => setPersonaModalName(myPersonaName)}
                  aria-label={`查看「${myPersonaName}」立绘大图`}
                  title="点击查看大图"
                >
                  <PersonaPortraitImage
                    src={myPersonaDisplay.src}
                    alt={myPersonaName}
                    fallbackSrc={
                      myPersonaDisplay.source === "custom"
                        ? myPersonaFallbackSrc
                        : undefined
                    }
                    borderColor={`${myPersonaColor}55`}
                  />
                </button>
                <div className="gameover-persona-info">
                  <div className="gameover-persona-head-row">
                    <div>
                      <div className="gameover-persona-kicker">本局人格</div>
                      <button
                        type="button"
                        className="gameover-persona-name-btn"
                        onClick={() => setPersonaModalName(myPersonaName)}
                        style={{ color: myPersonaColor }}
                      >
                        {myPersonaName}
                      </button>
                    </div>
                    <button
                      type="button"
                      className="gameover-persona-more"
                      onClick={() => setPersonaModalName(myPersonaName)}
                    >
                      看大图 ›
                    </button>
                  </div>
                  {myPersonaDesc && (
                    <p className="gameover-persona-desc">{myPersonaDesc}</p>
                  )}
                  <div className="gameover-persona-secondary-wrap">
                    <PersonaSecondaryHints
                      result={myResult}
                      onOpenPersona={(name) => setPersonaModalName(name)}
                    />
                  </div>
                </div>
              </div>
            )}

            {myTags.length > 0 && (
              <div className="gameover-tags-card">
                <div className="gameover-tags-kicker">🏅 本局称号</div>
                <div className="gameover-tags-list">
                  {myTags.map((tag) => {
                    const tierSuffix =
                      tag.category === "fun" && tag.tier && tag.tier >= 2
                        ? `·${tierLabel(tag.tier)}`
                        : "";
                    return (
                      <div
                        key={tag.id}
                        onClick={() =>
                          setSelectedTag({
                            id: tag.id,
                            ownerName: me!.name,
                            awarded: tag,
                          })
                        }
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            setSelectedTag({
                              id: tag.id,
                              ownerName: me!.name,
                              awarded: tag,
                            });
                          }
                        }}
                        className="gameover-tag-item"
                        style={{
                          borderRadius:
                            tag.category === "serious" ? "0.75rem" : "1rem",
                          background: `linear-gradient(135deg, ${tag.color}18, rgba(15, 23, 42, 0.72))`,
                          borderColor: `${tag.color}55`,
                        }}
                      >
                        <div className="gameover-tag-artwork-wrap">
                          <TagIconArtwork
                            tag={toBadgeVisualInput(tag)}
                            tagImages={tagImages}
                            boxSize={74}
                          />
                        </div>
                        <div className="gameover-tag-body">
                          <div className="gameover-tag-item-head">
                            <span
                              className="gameover-tag-title"
                              style={{
                                borderColor: `${tag.color}88`,
                                background: `linear-gradient(135deg, ${tag.color}28, rgba(15, 23, 42, 0.85))`,
                              }}
                            >
                              {tag.displayName}
                              {tierSuffix && (
                                <span style={{ color: tag.color, marginLeft: "0.2rem" }}>
                                  {tierSuffix}
                                </span>
                              )}
                            </span>
                            {tag.upgraded && (
                              <span className="gameover-tag-upgrade">
                                ✨ 升至{tierLabel(tag.tier)}
                              </span>
                            )}
                          </div>
                          <div className="gameover-tag-blurb">{tag.blurb}</div>
                          <div className="gameover-tag-evidence">
                            依据：{tag.evidence}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </section>
        )}

        {/* 第四层：⭐ 评价 + 🔄 再来一局（黄金操作带） */}
        {!embed && (
          <section className="gameover-action-zone" aria-label="本局操作">
            <div className="gameover-feedback-card is-prominent">
              {hasReviewedMatch ? (
                <>
                  <div className="gameover-feedback-title">
                    ✓ 已评价，谢谢！
                  </div>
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
                      查看口碑
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{
                        background: "rgba(201,151,58,0.16)",
                        border: "1px solid rgba(201,151,58,0.5)",
                        color: "var(--color-gold)",
                      }}
                      onClick={openEditOwnReview}
                    >
                      {mySavedReview ? "修改评价" : "查看 / 修改"}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="gameover-feedback-title">
                    这局玩得怎么样？点颗星吧
                  </div>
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
                        className={`gameover-feedback-star${
                          hoverStar >= star ? " is-lit" : ""
                        }`}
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
                    看看大家怎么评 →
                  </button>
                </>
              )}
            </div>

            <div className="gameover-action-row">
              {me && (
                <button
                  type="button"
                  className="btn btn-primary gameover-replay-btn"
                  disabled={replayLoading}
                  onClick={openCurrentMatchReplay}
                >
                  {replayLoading ? "载入复盘中…" : "🔍 查看本局完整复盘"}
                </button>
              )}
              {canRematch && (
                <button
                  onClick={() => socket.emit("playerRematch")}
                  className="btn gameover-rematch-btn"
                  type="button"
                  title="回到同一房间重选人数和难度"
                >
                  🔄 再来一局
                </button>
              )}
            </div>
            {replayError && (
              <p className="gameover-replay-error" role="alert">
                {replayError}
              </p>
            )}
          </section>
        )}

        {/* 第五层：🔍 深度复盘区（方式 A：默认展开首标签） */}
        <section
          id="gameover-review-section"
          className="gameover-review-box"
          aria-label="本局复盘"
        >
          {!embed && (
            <div className="gameover-review-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={reviewTab === "persona"}
                className={`gameover-review-tab${
                  reviewTab === "persona" ? " is-active" : ""
                }`}
                onClick={() => setReviewTab("persona")}
              >
                🧭 行为仪表盘
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={reviewTab === "wealth"}
                className={`gameover-review-tab${
                  reviewTab === "wealth" ? " is-active" : ""
                }`}
                onClick={() => setReviewTab("wealth")}
              >
                📈 财富与项目
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={reviewTab === "leaderboard"}
                className={`gameover-review-tab${
                  reviewTab === "leaderboard" ? " is-active" : ""
                }`}
                onClick={() => setReviewTab("leaderboard")}
              >
                🌍 全服社区榜
              </button>
            </div>
          )}

          {!embed && reviewTab === "persona" && (
            <div className="gameover-review-body">
              {me && myResult ? (
                <PersonaSpectrumPanel
                  game={game}
                  me={me}
                  accent={myPersonaColor}
                />
              ) : (
                <div className="gameover-empty-note">暂无行为数据</div>
              )}
            </div>
          )}

          {!embed && reviewTab === "wealth" && (
            <div className="gameover-review-body gameover-wealth-stack">
              <div>
                <div className="gameover-subchart-title">📈 财富曲线</div>
                <div style={{ height: "220px" }} aria-label="本局财富变化曲线">
                  <Line
                    data={lineData}
                    options={{
                      responsive: true,
                      maintainAspectRatio: false,
                      plugins: { legend: { display: false } },
                      scales: {
                        x: {
                          ticks: { color: "#cbd5e1", font: { size: 13 } },
                          grid: { display: false },
                        },
                        y: {
                          ticks: { color: "#cbd5e1", font: { size: 13 } },
                          grid: { color: "rgba(255,255,255,0.06)" },
                        },
                      },
                    }}
                  />
                </div>
              </div>

              {projectParticipation && projectBarData && (
                <div>
                  <div className="gameover-subchart-head">
                    <span className="gameover-subchart-title">
                      📊 参与项目结局
                    </span>
                    <div className="gameover-project-legend">
                      <span style={{ color: "#93c5fd" }}>
                        ● 未完成 {projectParticipation.unfinished.length}
                      </span>
                      <span style={{ color: "#6ee7b7" }}>
                        ● 恰好完成 {projectParticipation.completed.length}
                      </span>
                      <span style={{ color: "#fca5a5" }}>
                        ● 投爆（超上限） {projectParticipation.exploded.length}
                      </span>
                    </div>
                  </div>
                  <div
                    style={{ height: "215px" }}
                    aria-label="参与项目三种结局三色柱状图"
                  >
                    <Bar
                      data={projectBarData}
                      options={{
                        responsive: true,
                        maintainAspectRatio: false,
                        plugins: { legend: { display: false } },
                        scales: {
                          x: {
                            ticks: {
                              color: "#f1f5f9",
                              font: { size: 14, weight: 700 },
                            },
                            grid: { display: false },
                          },
                          y: {
                            beginAtZero: true,
                            max: barMaxCount,
                            ticks: {
                              stepSize: barStepSize,
                              color: "#cbd5e1",
                              font: { size: 13 },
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
                    <div className="gameover-project-cols">
                      <div className="gameover-project-col">
                        <div
                          className="gameover-project-col-head"
                          style={{ color: PDF_PROJECT_BAR_COLORS[0] }}
                        >
                          未完成
                        </div>
                        {projectParticipation.unfinished.length > 0 ? (
                          <ul className="gameover-project-col-list">
                            {projectParticipation.unfinished.map((name) => (
                              <li key={name}>{name}</li>
                            ))}
                          </ul>
                        ) : (
                          <div className="gameover-project-col-empty">无</div>
                        )}
                      </div>

                      <div className="gameover-project-col">
                        <div
                          className="gameover-project-col-head"
                          style={{ color: PDF_PROJECT_BAR_COLORS[1] }}
                        >
                          恰好完成
                        </div>
                        {projectParticipation.completed.length > 0 ? (
                          <ul className="gameover-project-col-list">
                            {projectParticipation.completed.map((name) => (
                              <li key={name}>{name}</li>
                            ))}
                          </ul>
                        ) : (
                          <div className="gameover-project-col-empty">无</div>
                        )}
                      </div>

                      <div className="gameover-project-col">
                        <div
                          className="gameover-project-col-head"
                          style={{ color: PDF_PROJECT_BAR_COLORS[2] }}
                        >
                          投爆
                        </div>
                        {projectParticipation.exploded.length > 0 ? (
                          <ul className="gameover-project-col-list">
                            {projectParticipation.exploded.map((name) => (
                              <li key={name}>{name}</li>
                            ))}
                          </ul>
                        ) : (
                          <div className="gameover-project-col-empty">无</div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {(embed || reviewTab === "leaderboard") && (
            <div className="gameover-review-body">
              <CommunityLeaderboard
                entries={leaderboard}
                highlightName={game.communityName}
                emptyMessage="暂无全服社区记录"
                embedded
              />
            </div>
          )}

          {!embed && (
            <div className="gameover-archive-note">
              {isLoggedIn
                ? "战绩已存进个人展馆"
                : "登录后可保存战绩和称号"}
            </div>
          )}
        </section>
      </div>

      {!embed && !hasReviewedMatch && (
        <button
          type="button"
          className="gameover-rate-fab"
          onClick={() => openQuickRate(0)}
          aria-label="给这局打分"
        >
          ★ 给这局打分
        </button>
      )}

      <TagDetailModal
        selection={selectedTag}
        tagImages={tagImages}
        variant={selectedTag?.awarded ? "full" : "brief"}
        onClose={() => setSelectedTag(null)}
      />

      {personaModalName && (
        <PersonaTypeModal
          personaName={personaModalName}
          personaImages={personaImages}
          onClose={() => setPersonaModalName(null)}
        />
      )}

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

      {!embed && replayReport && (
        <div
          className="player-history-replay-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="本局完整复盘"
        >
          <SessionReplayView
            report={replayReport}
            audience="player"
            backLabel="返回结算页"
            onBack={() => setReplayReport(null)}
          />
        </div>
      )}
    </div>
  );
};
