import React, { useState, useEffect, useMemo, useRef, Suspense, lazy } from "react";
import { GameState, Player } from "./types";
import { EraIntro } from "./views/EraIntro";
import { Investment } from "./views/Investment";
import { Settlement } from "./views/Settlement";
import { CommunityNaming } from "./views/CommunityNaming";
import { TutorialView } from "./views/TutorialView";
import { BuffUsage } from "./views/BuffUsage";
import { AuctionView } from "./views/AuctionView";
import { RoomWaiting } from "./views/RoomWaiting";
import { DropoutVoteCard } from "./components/DropoutVoteCard";
import { PlayerChatSystem } from "./components/playerChat/PlayerChatSystem";
import { AuctionConfirmModal } from "./components/AuctionConfirmModal";
import { LotteryConfirmModal } from "./components/LotteryConfirmModal";
import { WealthAdjustConfirmModal } from "./components/WealthAdjustConfirmModal";
import { SlackHitConfirmModal } from "./components/SlackHitConfirmModal";
import { LighterBurnConfirmModal } from "./components/LighterBurnConfirmModal";
import { PlayerGameHelp, PlayerSidebarPanel } from "./components/PlayerGameHelp";
import { LeaveGameButton } from "./components/LeaveGameButton";
import { BuffInvestmentSplit } from "./components/BuffInvestmentSplit";
import { RuleAgentChat, useRuleAgentGate } from "./components/ruleAgent/RuleAgentChat";
import { TUTORIAL_SLIDES } from "./tutorialData";
import { FeedbackWall } from "./components/feedback/FeedbackWall";
import { InGameIssueModal } from "./components/feedback/InGameIssueModal";
import { OfficialInboxTrigger } from "./components/OfficialMessagesLayer";
import type { IssueContext } from "./api/feedback";
import { isAiPlayer } from "./utils/isAiPlayer";
import { useMediaQuery } from "./hooks/useMediaQuery";
import { setPlayerDeferAppReload } from "./bootstrapAppUpdate";
import { socket } from "./socket";
import { PERSONA_IMAGE_SLUGS } from "./config/personaConfig";
import {
  getPersonaDefaultImageSrc,
  getPersonaImageDisplay,
} from "./utils/gameImageDisplay";

const GameOver = lazy(() =>
  import("./views/GameOver").then((m) => ({ default: m.GameOver }))
);

const EMBED_VIEWER_ID = "__admin_board__";

/**
 * 没有主持人时的兜底：AI 模型超时会把倒计时暂停，房主可以显式跳过。
 * 只在服务端标记 aiDeadlinePaused 时出现，避免打断正常对局。
 */
const AiStuckBanner: React.FC<{ game: GameState; me: Player }> = ({ game, me }) => {
  const [busy, setBusy] = React.useState(false);
  const owner = game.players.find((p) => p.id === game.roomOwnerId);
  const canAct = !owner || owner.id === me.id || !owner.connected;
  return (
    <div className="ai-stuck-banner" role="status" aria-live="polite">
      <span className="ai-stuck-banner__text">⏸ AI 响应超时，本阶段倒计时已暂停。</span>
      {canAct ? (
        <button
          type="button"
          className="ai-stuck-banner__btn"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            socket.emit("playerUnstickAi");
            window.setTimeout(() => setBusy(false), 4000);
          }}
        >
          {busy ? "正在跳过…" : "跳过卡住的 AI，继续游戏"}
        </button>
      ) : (
        <span className="ai-stuck-banner__hint">等待房主处理，或稍等模型重试。</span>
      )}
    </div>
  );
};

/** 主持预览用空座位：接近玩家刚进本轮时的空表 */
function makeBlankBoardSeat(game: GameState): Player {
  let energy = 0;
  for (const p of game.players) {
    if (p.isAI) continue;
    const spent = Object.values(p.investment ?? {}).reduce(
      (a, b) => a + (Number(b) || 0),
      0
    );
    energy = Math.max(energy, (Number(p.energy) || 0) + spent);
  }
  return {
    id: EMBED_VIEWER_ID,
    name: "观战",
    energy,
    wealth: 0,
    connected: true,
    ready: false,
    rank: 0,
    investment: {},
    longTerm: {},
    inventory: [],
    usedCards: [],
    activeBuffs: [],
    slackedBy: [],
    totalEnergyConsumed: 0,
    wealthHistory: [],
    investedRiskEnergy: 0,
    investedLongEnergy: 0,
    socialRank: null,
  };
}

const PAUSE_PHASE_LABELS: Record<string, string> = {
  ERA_INTRO: "时代介绍",
  AUCTION: "道具拍卖",
  BUFF_USAGE: "道具阶段",
  INVESTMENT: "精力投资",
  SETTLEMENT: "本轮结算",
  COMMUNITY_NAMING: "社区命名",
};

const GamePausedOverlay: React.FC<{
  game: GameState;
  canControlPause: boolean;
  onResume: () => void;
  onSuspendToLobby?: () => void;
}> = ({ game, canControlPause, onResume, onSuspendToLobby }) => {
  const [resuming, setResuming] = useState(false);
  const humans = game.players.filter((p) => !isAiPlayer(p));
  const phaseLabel = PAUSE_PHASE_LABELS[game.phase] || "对局中";

  return (
    <div className="game-paused-overlay" role="dialog" aria-modal="true" aria-label="对局已暂停">
      <div className="game-paused-card animate-scaleIn">
        <div className="game-paused-badge">⏸ 对局已暂停</div>
        <h2 className="game-paused-title">
          第 {game.currentEra} 时代 · 第 {game.globalRound} 轮 · {phaseLabel}
        </h2>
        <p className="game-paused-sub">
          {game.gamePausedReason === "all_humans_offline" ? (
            <>
              由于所有真人玩家已离线，系统已自动暂停；所有倒计时与 AI 推演已冻结，当前进度已保留在房间 <code>{game.roomId}</code>。
            </>
          ) : (
            <>
              由 <strong>{game.gamePausedByName || "房主"}</strong> 暂停；所有倒计时与 AI 推演已冻结，当前进度已保留在房间 <code>{game.roomId}</code>。
            </>
          )}
        </p>

        {humans.length > 1 && (
          <div className="game-paused-roster">
            <div className="game-paused-roster-label">真人玩家状态</div>
            <div className="game-paused-roster-list">
              {humans.map((p) => (
                <span
                  key={p.id}
                  className={`game-paused-roster-pill${p.connected ? " is-on" : " is-off"}`}
                >
                  <i aria-hidden>{p.connected ? "●" : "○"}</i>
                  <span>{p.name}</span>
                  <em>{p.connected ? "在线" : "暂离"}</em>
                </span>
              ))}
            </div>
          </div>
        )}

        <div className="game-paused-actions">
          {canControlPause ? (
            <button
              type="button"
              className="btn btn-gold game-paused-resume-btn"
              disabled={resuming}
              onClick={() => {
                setResuming(true);
                onResume();
                window.setTimeout(() => setResuming(false), 4000);
              }}
            >
              {resuming ? "正在恢复…" : "▶ 继续对局"}
            </button>
          ) : (
            <div className="game-paused-wait-hint">正在等待房主恢复对局…</div>
          )}

          {onSuspendToLobby && (
            <button
              type="button"
              className="btn btn-secondary game-paused-home-btn"
              onClick={onSuspendToLobby}
            >
              🏠 暂存并返回首页
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

interface Props {
  game: GameState;
  myPlayerId?: string;
  onExit?: () => void;
  onSuspendToLobby?: () => void;
  projectImages?: Record<number, number>;
  eraImages?: Record<string, number>;
  buffImages?: Record<string, number>;
  personaImages?: Record<string, number>;
  tagImages?: Record<string, number>;
  /** 主持嵌入观战：空座位公共页，不跟真实玩家 */
  embed?: boolean;
  /** 主持查看某玩家只读视角：真实玩家数据，禁止操作 */
  readOnly?: boolean;
  /** 嵌入/预览时不展示右下角玩家私信浮层（主持用独立私信面板） */
  hidePlayerChat?: boolean;
  /** 管理端预览框内嵌：侧栏与主区各自占满外框高度并独立滚动 */
  contained?: boolean;
  /** 初始展开的侧栏标签（如实验室只读视角默认打开个人战报） */
  defaultSidebarPanel?: PlayerSidebarPanel;
  /** 官方消息箱未读数与打开回调 */
  officialUnreadCount?: number;
  onOpenOfficialInbox?: () => void;
}

export default function GameRoom({
  game,
  myPlayerId,
  onExit,
  onSuspendToLobby,
  projectImages = {},
  eraImages = {},
  buffImages = {},
  personaImages = {},
  tagImages = {},
  embed = false,
  readOnly = false,
  hidePlayerChat = false,
  contained = false,
  defaultSidebarPanel = null,
  officialUnreadCount = 0,
  onOpenOfficialInbox,
}: Props) {
  const uiLocked = embed || readOnly;
  const [sidebarPanel, setSidebarPanel] = useState<PlayerSidebarPanel>(defaultSidebarPanel);
  const [ruleAgentOpen, setRuleAgentOpen] = useState(false);
  const ruleAgentGate = useRuleAgentGate();
  const [investmentPrefill, setInvestmentPrefill] = useState<Record<number, number>>({});
  const [issueFeedbackOpen, setIssueFeedbackOpen] = useState(false);
  const [publicFeedbackOpen, setPublicFeedbackOpen] = useState(false);
  const [issueContext, setIssueContext] = useState<IssueContext>({});
  const prefillRoundRef = useRef(game.globalRound);
  const prevInvestmentReadyRef = useRef(false);
  const blankSeat = useMemo(
    () => (embed ? makeBlankBoardSeat(game) : null),
    // 精力随对局更新；其它字段恒空
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [embed, game.players, game.globalRound, game.phase]
  );
  const me = embed
    ? blankSeat
    : game.players.find((p) => p.id === myPlayerId);

  /** 命名/终局前提前预热立绘，避免 lazy 终局首屏才请求被中断 */
  useEffect(() => {
    if (embed) return;
    if (game.phase !== "COMMUNITY_NAMING" && game.phase !== "GAME_OVER") return;
    if (game.phase === "COMMUNITY_NAMING") {
      void import("./views/GameOver");
    }
    for (const slug of PERSONA_IMAGE_SLUGS) {
      const img = new Image();
      img.src = getPersonaDefaultImageSrc(slug);
    }
    const persona = me?.analysisResult?.primaryPersona;
    if (persona) {
      const display = getPersonaImageDisplay(persona, personaImages);
      const img = new Image();
      img.src = display.src;
    }
  }, [embed, game.phase, me?.analysisResult?.primaryPersona, personaImages]);

  useEffect(() => {
    if (embed || readOnly) {
      setPlayerDeferAppReload(false);
      return;
    }
    const defer =
      game.phase === "INVESTMENT" ||
      game.phase === "TUTORIAL" ||
      game.phase === "BUFF_USAGE" ||
      game.phase === "AUCTION";
    setPlayerDeferAppReload(defer);
    return () => setPlayerDeferAppReload(false);
  }, [embed, readOnly, game.phase]);

  /** 第二时代起：投资阶段内分段切换道具 / 投资（默认投资） */
  const useSplit =
    game.currentEra >= 2 &&
    (game.phase === "INVESTMENT" || game.phase === "BUFF_USAGE");

  useEffect(() => {
    if (embed) {
      setInvestmentPrefill({});
      return;
    }
    if (game.phase !== "BUFF_USAGE" && game.phase !== "INVESTMENT") {
      setInvestmentPrefill({});
    }
  }, [embed, game.phase]);

  useEffect(() => {
    if (embed) return;
    if (!myPlayerId) return;
    if (prefillRoundRef.current !== game.globalRound) {
      prefillRoundRef.current = game.globalRound;
      const player = game.players.find((p) => p.id === myPlayerId);
      setInvestmentPrefill(player?.investmentDraft ? { ...player.investmentDraft } : {});
      return;
    }
    const player = game.players.find((p) => p.id === myPlayerId);
    if (!player) return;
    const book =
      typeof player.energy === "number" && Number.isFinite(player.energy) ? player.energy : 0;
    const serverDraft = player.investmentDraft;
    const hasServerDraft = !!serverDraft && Object.keys(serverDraft).length > 0;
    if (!hasServerDraft) {
      if (book < 0) setInvestmentPrefill({});
      return;
    }
    setInvestmentPrefill((prev) => {
      if (Object.keys(prev).length > 0) return prev;
      return { ...serverDraft };
    });
  }, [embed, game.globalRound, game.players, myPlayerId]);

  useEffect(() => {
    if (embed) return;
    const wasReady = prevInvestmentReadyRef.current;
    prevInvestmentReadyRef.current = me?.ready ?? false;
    if (game.phase !== "INVESTMENT" || !wasReady || me?.ready) return;
    const draft = game.players.find((p) => p.id === myPlayerId)?.investmentDraft;
    setInvestmentPrefill(draft ? { ...draft } : {});
  }, [embed, game.phase, me?.ready, game.players, myPlayerId]);

  useEffect(() => {
    if (embed) return;
    if (game.phase !== "INVESTMENT" || me?.ready) return;
    const player = game.players.find((p) => p.id === myPlayerId);
    if (!player) return;
    const book =
      typeof player.energy === "number" && Number.isFinite(player.energy) ? player.energy : 0;
    const draft = player.investmentDraft;
    const hasServerDraft = !!draft && Object.keys(draft).length > 0;
    if (!hasServerDraft) {
      if (book < 0) setInvestmentPrefill({});
      return;
    }
    setInvestmentPrefill((prev) => {
      if (Object.keys(prev).length > 0) return prev;
      return { ...draft };
    });
  }, [embed, game.phase, me?.ready, game.players, myPlayerId]);

  const isDesktopLayout = useMediaQuery("(min-width: 1024px)", true);

  if (!me) {
    return (
      <div className="page-center" style={{ flexDirection: "column", gap: "1rem" }}>
        {onExit && <LeaveGameButton phase={game.phase} onExit={onExit} />}
        <div style={{ fontSize: "3rem" }}>❌</div>
        <div style={{ color: "#f87171", fontWeight: 700 }}>未识别玩家身份，请刷新重试</div>
      </div>
    );
  }

  const isIntro = game.phase === "ERA_INTRO";
  const isRoomWaiting = game.phase === "ROOM_WAITING";
  const showTransactionOverlay =
    !embed && !hidePlayerChat && !isIntro && !isRoomWaiting && game.phase !== "TUTORIAL";

  const openIssueFeedback = () => {
    const humanCount = game.players.filter((p) => !isAiPlayer(p)).length;
    const aiCount = game.players.length - humanCount;
    const w = typeof window !== "undefined" ? window.innerWidth : 0;
    const h = typeof window !== "undefined" ? window.innerHeight : 0;
    const deviceType: IssueContext["deviceType"] =
      w <= 640 ? "mobile" : w <= 1024 ? "tablet" : "desktop";
    setIssueContext({
      roomId: game.roomId,
      phase: game.phase,
      era: game.currentEra,
      round: game.globalRound,
      humanCount,
      aiCount,
      deviceType,
      ...(w > 0 && h > 0 ? { viewport: `${w}x${h}` } : {}),
    });
    setIssueFeedbackOpen(true);
  };

  const renderSplitView = () => (
    <BuffInvestmentSplit
      game={game}
      left={
        <BuffUsage
          game={game}
          me={me}
          buffImages={buffImages}
          hideDock
          readOnly={uiLocked || !!me.ready}
          onOpenBuffHelp={(panel) => setSidebarPanel(panel)}
        />
      }
      right={
        <Investment
          game={game}
          me={me}
          mode="investment"
          projectImages={projectImages}
          draft={investmentPrefill}
          onDraftChange={setInvestmentPrefill}
          hideCountdown
          embed={uiLocked}
        />
      }
    />
  );

  const renderMainView = () => {
    if (useSplit) return renderSplitView();

    switch (game.phase) {
      case "ROOM_WAITING":  return <RoomWaiting game={game} me={me} tagImages={tagImages} embed={uiLocked} onOpenIssueFeedback={!uiLocked ? openIssueFeedback : undefined} />;
      case "ERA_INTRO":       return <EraIntro game={game} me={me} eraImages={eraImages} embed={uiLocked} />;
      case "TUTORIAL":        return <TutorialView game={game} me={me} />;
      case "BUFF_USAGE":
        // 遗留阶段：无分屏时仍给投资页，避免卡在旧闸门
        return (
          <Investment
            game={game}
            me={me}
            mode="investment"
            projectImages={projectImages}
            draft={investmentPrefill}
            onDraftChange={setInvestmentPrefill}
            embed={uiLocked}
          />
        );
      case "INVESTMENT":      return (
        <Investment
          game={game}
          me={me}
          mode="investment"
          projectImages={projectImages}
          draft={investmentPrefill}
          onDraftChange={setInvestmentPrefill}
          embed={uiLocked}
        />
      );
      case "SETTLEMENT":      return <Settlement game={game} me={me} tagImages={tagImages} embed={uiLocked} />;
      case "AUCTION":         return <AuctionView game={game} me={me} buffImages={buffImages} embed={uiLocked} />;
      case "COMMUNITY_NAMING":return <CommunityNaming game={game} me={me} embed={uiLocked} />;
      case "GAME_OVER":       return (
        <Suspense fallback={<div className="page-center" style={{ minHeight: "40vh", color: "var(--color-text-muted)" }}>加载终局…</div>}>
          <GameOver game={game} me={me} personaImages={personaImages} tagImages={tagImages} embed={uiLocked} />
        </Suspense>
      );
      default:
        return (
          <div className="page-center" style={{ minHeight: "100vh", color: "var(--color-text-muted)" }}>
            未知阶段：{game.phase}，请刷新或联系主持
          </div>
        );
    }
  };

  const showHelpSidebar =
    !embed &&
    game.phase !== "TUTORIAL" &&
    game.phase !== "ROOM_WAITING";
  const helpOverlayOnOpen = isIntro && isDesktopLayout;
  const useSplitScroll = !contained && showHelpSidebar;
  const isPausablePhase = !["ROOM_WAITING", "TUTORIAL", "GAME_OVER"].includes(game.phase);
  const owner = game.players.find((p) => p.id === game.roomOwnerId);
  const canControlPause =
    !embed && !readOnly && (!owner || owner.id === me.id || !owner.connected);
  const isGamePaused = !embed && typeof game.gamePausedAt === "number";

  return (
    <div
      className={`game-room-shell${contained ? " game-room-shell--contained" : ""}${
        useSplitScroll ? " game-room-shell--split-scroll" : ""
      }${isGamePaused ? " game-room-shell--paused" : ""}`}
      style={!contained && !useSplitScroll ? { minHeight: embed ? undefined : "100vh" } : undefined}
    >
      {!embed && (onExit || onOpenOfficialInbox || (isPausablePhase && canControlPause)) && (
        <div className="game-room-top-actions">
          {game.guide && (
            <span className="guide-badge-pill" title="本房讲解员（不下场参赛）">
              🎙 讲解员：{game.guide.name}
              {game.guide.connected ? "" : "（离线）"}
            </span>
          )}
          {onOpenOfficialInbox && (
            <OfficialInboxTrigger
              variant="ingame"
              unreadCount={officialUnreadCount}
              onClick={onOpenOfficialInbox}
            />
          )}
          {isPausablePhase && canControlPause && (
            <button
              type="button"
              className="pause-game-btn"
              onClick={() => {
                if (!isGamePaused) socket.emit("playerPauseGame");
              }}
              title="暂停对局（倒计时与 AI 均会冻结）"
              aria-label="暂停对局"
            >
              <span className="pause-game-btn__icon" aria-hidden>⏸</span>
              <span className="pause-game-btn__text">{isGamePaused ? "已暂停" : "暂停"}</span>
            </button>
          )}
          {onExit && (
            <LeaveGameButton
              phase={game.phase}
              canPause={isPausablePhase && canControlPause}
              onExit={onExit}
              onPauseAndHome={onSuspendToLobby}
            />
          )}
        </div>
      )}
      {showHelpSidebar && (
        <PlayerGameHelp
          panel={sidebarPanel}
          onPanelChange={setSidebarPanel}
          game={game}
          me={me}
          overlayWhenOpen={!contained && helpOverlayOnOpen}
          contained={contained}
          onOpenIssueFeedback={!uiLocked ? openIssueFeedback : undefined}
          showRuleAgent={!embed && !readOnly && ruleAgentGate.known && ruleAgentGate.enabled}
          ruleAgentOpen={ruleAgentOpen}
          onToggleRuleAgent={() => setRuleAgentOpen((v) => !v)}
        />
      )}
      <div
        className="game-room-main"
        style={!contained && !useSplitScroll && !embed ? { minHeight: "100vh" } : undefined}
      >
        {!embed && !readOnly && game.dropoutVote && (
          <DropoutVoteCard
            vote={game.dropoutVote}
            canVote={
              game.dropoutVote.mode === "vote" &&
              me.id !== game.dropoutVote.targetPlayerId &&
              !me.seatFrozen
            }
          />
        )}
        <div style={uiLocked ? { pointerEvents: "none" } : undefined}>
          {renderMainView()}
        </div>
        {!embed && !readOnly && game.aiDeadlinePaused && <AiStuckBanner game={game} me={me} />}
        {isGamePaused && (
          <GamePausedOverlay
            key={game.gamePausedAt}
            game={game}
            canControlPause={canControlPause}
            onResume={() => socket.emit("playerResumeGame")}
            onSuspendToLobby={onSuspendToLobby}
          />
        )}
        {!embed && !readOnly && (
          <RuleAgentChat
            mode={showHelpSidebar ? "embedded-trigger" : "rail-dock"}
            open={ruleAgentOpen}
            onOpenChange={setRuleAgentOpen}
            hasGuideSidebar={showHelpSidebar}
            highlight={
              game.phase === "TUTORIAL" &&
              ((game.tutorialStep ?? 0) === 0 ||
                (game.tutorialStep ?? 0) === TUTORIAL_SLIDES.length - 1)
            }
          />
        )}
        {!embed && showTransactionOverlay && game.phase !== "COMMUNITY_NAMING" && (
          <PlayerChatSystem game={game} me={me} tagImages={tagImages} readOnly={readOnly} />
        )}
        {!embed && (
          <>
            <AuctionConfirmModal
              phase={game.phase}
              pending={game.pendingAuctionOffer ?? null}
              pendingOffers={game.myPendingAuctionOffers ?? null}
              wealth={me?.wealth ?? 0}
              readOnly={readOnly}
            />
            <LotteryConfirmModal
              pending={game.pendingLotteryOffer ?? null}
              wealth={me?.wealth ?? 0}
              hasGoldBuff={!!me?.activeBuffs?.some((b) => b.cardId === "buff_gold")}
              readOnly={readOnly}
            />
            <WealthAdjustConfirmModal
              pending={game.pendingWealthAdjustment ?? null}
              wealth={me?.wealth ?? 0}
              readOnly={readOnly}
            />
            <SlackHitConfirmModal hits={me.pendingSlackHits} readOnly={readOnly} />
            <LighterBurnConfirmModal notices={me.pendingLighterBurnNotices} readOnly={readOnly} />
          </>
        )}
        {!embed && !readOnly && (
          <>
            <InGameIssueModal
              open={issueFeedbackOpen}
              onClose={() => setIssueFeedbackOpen(false)}
              context={issueContext}
              onSwitchToPublicWall={() => {
                setIssueFeedbackOpen(false);
                setPublicFeedbackOpen(true);
              }}
            />
            <FeedbackWall
              open={publicFeedbackOpen}
              onClose={() => setPublicFeedbackOpen(false)}
              source="lobby"
            />
          </>
        )}
      </div>
    </div>
  );
}
