import React, { useEffect, useState } from "react";
import { GameState, Player } from "../types";
import { aiDifficultyLabel, isAiPlayer } from "../utils/isAiPlayer";
import { socket } from "../socket";
import {
  PlayerTagBadge,
  TagDetailModal,
  toBadgeVisualInput,
  type TagDetailSelection,
} from "../components/PlayerTagBadge";
import { OnlinePlayersPanel } from "../components/OnlinePlayersPanel";
import { fetchCurrentPlayer, getPlayerAuthToken, type PlayerAccount } from "../api/playerAuth";
import {
  RECRUIT_MESSAGE_MAX,
  RECRUIT_TAG_GROUPS,
} from "../components/PublicRecruitBoard";

/** 等待房难度按钮下的说明（产品方 2026-12-10 确认；数字对应 getProductAiWaitPlan 的最坏时长） */
const AI_DIFFICULTY_HINT = {
  easy: "休闲：反应快，出价通常几秒，投资通常十几秒，最多约 40 秒",
  normal: "标准：会算账，出价通常几秒，投资通常十几秒，最多约 1 分钟",
  hard: "困难：深度推演，投资可能要半分钟以上，最多约 70 秒",
} as const;

interface Props {
  game: GameState;
  me: Player;
  tagImages?: Record<string, number>;
  /** 主持公共预览：不高亮座位 */
  embed?: boolean;
  /** 局中问题反馈入口 */
  onOpenIssueFeedback?: () => void;
}

const MIN_PLAYERS = 4;
const MAX_SEATS = 6;

/** 服务端 aiPreflightBlocked 下发的可替换模型（含「换了有什么不同」） */
interface ModelAlternative {
  model: string;
  label: string;
  vendor: string;
  speed: string;
  latencyMs?: number;
  note: string;
}

function copyText(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text).then(
      () => true,
      () => false
    );
  }
  try {
    const el = document.createElement("textarea");
    el.value = text;
    el.style.position = "fixed";
    el.style.opacity = "0";
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(el);
    return Promise.resolve(ok);
  } catch {
    return Promise.resolve(false);
  }
}

/**
 * 等待房（自助开局）。
 * 房主在这里选择人数规模（4/5/6人）、是否补入 AI 及难度，然后手动确认开局。
 * 所有进入房间的玩家都可以在左上角看见房间号并复制邀请。
 */
export const RoomWaiting: React.FC<Props> = ({ game, me, tagImages = {}, embed = false, onOpenIssueFeedback }) => {
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedTag, setSelectedTag] = useState<TagDetailSelection | null>(null);
  const [recruitHubTab, setRecruitHubTab] = useState<"recruit" | "online">("recruit");
  const [account, setAccount] = useState<PlayerAccount | null>(null);
  const [invitableCount, setInvitableCount] = useState(0);
  const [idleCount, setIdleCount] = useState(0);
  const [difficultyHelpOpen, setDifficultyHelpOpen] = useState(false);
  const [renamingAiId, setRenamingAiId] = useState<string | null>(null);
  const [renameTarget, setRenameTarget] = useState<{ id: string; currentName: string } | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [renameError, setRenameError] = useState<string | null>(null);
  const [recruitTags, setRecruitTags] = useState<string[]>([]);
  const [recruitMessage, setRecruitMessage] = useState("");
  const [recruitEditing, setRecruitEditing] = useState(false);
  const [recruitBusy, setRecruitBusy] = useState(false);
  const [recruitFeedback, setRecruitFeedback] = useState<{
    kind: "ok" | "err";
    text: string;
  } | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [blocked, setBlocked] = useState<{
    failures: Array<{
      playerId: string;
      name: string;
      slot: number | null;
      model: string | null;
      reason: string;
      hint: string;
    }>;
    alternatives: ModelAlternative[];
  } | null>(null);
  const [fixingModel, setFixingModel] = useState<string | null>(null);

  useEffect(() => {
    if (!difficultyHelpOpen && !renameTarget) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setDifficultyHelpOpen(false);
        if (!renamingAiId) {
          if (renameTarget) socket.emit("releaseAiEditLock", { playerId: renameTarget.id });
          setRenameTarget(null);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [difficultyHelpOpen, renameTarget, renamingAiId]);

  useEffect(() => {
    if (embed) return;
    let cancelled = false;
    fetchCurrentPlayer()
      .then((acc) => {
        if (!cancelled && acc) setAccount(acc);
      })
      .catch(() => {
        /* ignore */
      });
    const onOnlineList = (payload: { invitableCount?: number; idleCount?: number }) => {
      if (typeof payload?.invitableCount === "number") {
        setInvitableCount(payload.invitableCount);
      }
      if (typeof payload?.idleCount === "number") {
        setIdleCount(payload.idleCount);
      }
    };
    const onReconnect = () => {
      socket.emit("requestOnlinePlayers");
    };
    socket.on("connect", onReconnect);
    socket.on("onlinePlayersUpdate", onOnlineList);
    socket.emit("requestOnlinePlayers");
    return () => {
      cancelled = true;
      socket.off("connect", onReconnect);
      socket.off("onlinePlayersUpdate", onOnlineList);
      socket.emit("unsubscribeOnlinePlayers");
    };
  }, [embed]);

  const humans = game.players.filter((p) => !isAiPlayer(p));
  const aiPlayers = game.players.filter((p) => isAiPlayer(p));
  const humanSeats = humans.length;
  const connectedHumans = humans.filter((p) => p.connected).length;
  const targetSeats = Math.max(
    Math.max(MIN_PLAYERS, humanSeats),
    Math.min(MAX_SEATS, game.targetSeats ?? MAX_SEATS)
  );
  const maxAi = Math.max(0, Math.min(5, targetSeats - humanSeats));
  const aiValue = Math.max(0, Math.min(game.aiSeats ?? aiPlayers.length, maxAi));
  const seatedCount = game.players.length;
  const missingToTarget = Math.max(0, targetSeats - seatedCount);
  const isOwner = !embed && game.roomOwnerId === me.id;
  const owner = game.players.find((p) => p.id === game.roomOwnerId);
  const canStart = seatedCount >= MIN_PLAYERS && connectedHumans >= 1;
  const difficulty = game.aiDifficulty ?? "normal";

  useEffect(() => {
    if (game.phase !== "ROOM_WAITING") {
      setBlocked(null);
      setFixingModel(null);
    }
  }, [game.phase]);

  useEffect(() => {
    const onError = (msg: string) => {
      setStarting(false);
      setError(String(msg || "开局失败，请重试"));
    };
    const onBlocked = (payload: {
      failures?: Array<{
        playerId?: string;
        name?: string;
        slot?: number | null;
        model?: string | null;
        reason?: string;
        hint?: string;
      }>;
      alternatives?: ModelAlternative[];
    }) => {
      setStarting(false);
      setFixingModel(null);
      setBlocked({
        failures: (payload?.failures ?? []).map((f) => ({
          playerId: String(f?.playerId ?? ""),
          name: String(f?.name ?? "AI 玩家"),
          slot: typeof f?.slot === "number" ? f.slot : null,
          model: f?.model ?? null,
          reason: String(f?.reason ?? "模型连接检测失败"),
          hint: String(f?.hint ?? "换一个可用模型后重试。"),
        })),
        alternatives: Array.isArray(payload?.alternatives) ? payload.alternatives : [],
      });
    };
    const onRecruitResult = (payload: {
      ok?: boolean;
      action?: string;
      message?: string;
    }) => {
      setRecruitBusy(false);
      if (payload?.ok && (payload.action === "publish" || payload.action === "close")) {
        setRecruitEditing(false);
      }
      if (payload?.message) {
        setRecruitFeedback({
          kind: payload.ok ? "ok" : "err",
          text: payload.message,
        });
      }
    };
    socket.on("error", onError);
    socket.on("aiPreflightBlocked", onBlocked);
    socket.on("recruitActionResult", onRecruitResult);
    return () => {
      socket.off("error", onError);
      socket.off("aiPreflightBlocked", onBlocked);
      socket.off("recruitActionResult", onRecruitResult);
    };
  }, []);

  useEffect(() => {
    if (!game.recruitment) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [game.recruitment]);

  const startingNow = starting && game.phase === "ROOM_WAITING";

  const updateRoom = (patch: {
    aiSeats?: number;
    targetSeats?: number;
    aiDifficulty?: string;
    fillAi?: boolean;
    ownerOnlyInvite?: boolean;
    dropoutPolicy?: "vote" | "host";
  }) => {
    setError(null);
    socket.emit("playerUpdateRoom", patch);
  };

  const inviteBlockedReason =
    game.ownerOnlyInvite && !isOwner
      ? "房主已开启「仅房主可邀请」，你仍可在此开关自己的公开在线状态"
      : humanSeats >= MAX_SEATS
        ? "房间真人已满 6 人"
        : null;

  const isLoggedIn = Boolean(account || getPlayerAuthToken());
  const recruitBlockedByOwner = Boolean(game.ownerOnlyInvite && !isOwner);
  const recruitFull = humanSeats >= targetSeats || humanSeats >= MAX_SEATS;
  const canManageRecruit = !embed && isLoggedIn && !recruitBlockedByOwner && !recruitFull;
  const activeRecruit = game.recruitment;
  const recruitRemainMins = activeRecruit
    ? Math.max(1, Math.ceil(Math.max(0, activeRecruit.expiresAt - nowMs) / 60_000))
    : 0;
  const summonCooldownSec =
    activeRecruit?.lastSummonAt != null
      ? Math.max(0, Math.ceil((activeRecruit.lastSummonAt + 180_000 - nowMs) / 1000))
      : 0;

  const toggleRecruitTag = (groupKey: string, tag: string) => {
    setRecruitFeedback(null);
    const group = RECRUIT_TAG_GROUPS.find((g) => g.key === groupKey);
    const groupTagSet = new Set<string>(group ? group.tags : []);
    const tagOrder: string[] = RECRUIT_TAG_GROUPS.flatMap((g) => [...g.tags]);
    setRecruitTags((prev) => {
      if (prev.includes(tag)) {
        return prev.filter((t) => t !== tag);
      }
      const base = group?.multi ? prev : prev.filter((t) => !groupTagSet.has(t));
      return [...base, tag].sort((a, b) => tagOrder.indexOf(a) - tagOrder.indexOf(b));
    });
  };

  const handlePublishRecruit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageRecruit || recruitBusy) return;
    setRecruitFeedback(null);
    setRecruitBusy(true);
    socket.emit("playerPublishRecruit", {
      tags: recruitTags,
      message: recruitMessage,
      playerAuthToken: getPlayerAuthToken() ?? undefined,
    });
  };

  const handleCloseRecruit = () => {
    if (recruitBusy) return;
    setRecruitFeedback(null);
    setRecruitBusy(true);
    socket.emit("playerCloseRecruit");
  };

  const handleSummonIdle = () => {
    if (!canManageRecruit || recruitBusy || summonCooldownSec > 0) return;
    setRecruitFeedback(null);
    setRecruitBusy(true);
    socket.emit("playerSummonIdlePlayers", {
      playerAuthToken: getPlayerAuthToken() ?? undefined,
    });
  };

  const openRenameModal = (player: Player) => {
    setError(null);
    setRenameError(null);
    setRenameTarget({ id: player.id, currentName: player.name });
    setRenameDraft(player.name);
    // 先占 30 秒编辑锁，别人会看到「xxx 正在修改」（D3）
    socket.emit(
      "acquireAiEditLock",
      { playerId: player.id },
      (res?: { ok?: boolean; error?: string }) => {
        if (res && res.ok === false) setRenameError(res.error ?? "这个 AI 正在被其他人修改");
      }
    );
  };

  const closeRenameModal = () => {
    if (renamingAiId) return;
    if (renameTarget) socket.emit("releaseAiEditLock", { playerId: renameTarget.id });
    setRenameTarget(null);
  };

  /** 玩家自己选座位：坐讲解席后本局不参赛 */
  const sitOnGuideSeat = () => {
    setError(null);
    socket.emit(
      "takeGuideSeat",
      { roomId: game.roomId, name: me.name },
      (res?: { ok?: boolean; error?: string }) => {
        if (res && res.ok === false) setError(res.error ?? "讲解席暂时不可用");
      }
    );
  };

  const handleRerollAiName = (player: Player) => {
    if (startingNow || renamingAiId) return;
    setError(null);
    setRenameError(null);
    setRenamingAiId(player.id);
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      setRenamingAiId(null);
      const timeoutMsg = "换名超时，请重试";
      if (renameTarget?.id === player.id) setRenameError(timeoutMsg);
      else setError(timeoutMsg);
    }, 8000);
    socket.emit(
      "playerRenameAi",
      {
        playerId: player.id,
        mode: "reroll",
        expectedRevision: game.aiRosterRevision ?? 0,
      },
      (res?: { ok?: boolean; playerId?: string; name?: string; error?: string }) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        setRenamingAiId(null);
        if (res?.ok && res.name) {
          if (renameTarget?.id === player.id) {
            setRenameTarget({ id: player.id, currentName: res.name });
            setRenameDraft(res.name);
          }
        } else {
          const msg = res?.error || "换名失败，请重试";
          if (renameTarget?.id === player.id) setRenameError(msg);
          else setError(msg);
        }
      }
    );
  };

  const handleSubmitCustomAiName = (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameTarget || startingNow || renamingAiId) return;
    const trimmed = renameDraft.trim();
    if (trimmed.length < 1 || trimmed.length > 12) {
      setRenameError("昵称需为 1–12 个字符");
      return;
    }
    if (trimmed === renameTarget.currentName) {
      closeRenameModal();
      return;
    }
    setRenameError(null);
    setRenamingAiId(renameTarget.id);
    let settled = false;
    const targetId = renameTarget.id;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      setRenamingAiId(null);
      setRenameError("改名超时，请重试");
    }, 8000);
    socket.emit(
      "playerRenameAi",
      {
        playerId: targetId,
        mode: "custom",
        name: trimmed,
        expectedRevision: game.aiRosterRevision ?? 0,
      },
      (res?: { ok?: boolean; error?: string }) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        setRenamingAiId(null);
        if (res?.ok) {
          socket.emit("releaseAiEditLock", { playerId: targetId });
          setRenameTarget(null);
        } else {
          setRenameError(res?.error || "改名失败，请重试");
        }
      }
    );
  };

  const startGame = () => {
    setError(null);
    setStarting(true);
    socket.emit("playerStartGame");
    window.setTimeout(() => setStarting(false), 12000);
  };

  /** 预检失败后：把出问题的 AI 换成候选模型，成功后自动重试开局 */
  const fixWithModel = (alt: ModelAlternative) => {
    if (fixingModel) return;
    const targets = blocked?.failures ?? [];
    if (targets.length === 0) return;
    setError(null);
    setFixingModel(alt.model);
    let index = 0;
    let failedMessage: string | null = null;
    const finish = () => {
      setFixingModel(null);
      if (failedMessage) {
        setError(failedMessage);
        setStarting(false);
        return;
      }
      setBlocked(null);
      setStarting(true);
      socket.emit("playerStartGame");
      window.setTimeout(() => setStarting(false), 12000);
    };
    const step = () => {
      if (index >= targets.length) {
        finish();
        return;
      }
      const failure = targets[index++];
      socket.emit(
        "playerFixAiModel",
        { playerId: failure.playerId, model: alt.model },
        (res?: { ok?: boolean; error?: string }) => {
          if (!res?.ok) failedMessage = res?.error || "换模型失败，请重试";
          step();
        }
      );
    };
    step();
  };

  const inviteLink =
    typeof window !== "undefined" ? `${window.location.origin}/?room=${game.roomId}` : game.roomId;

  const inviteText = `来和我玩《光阴对弈》吧！\n房间号：${game.roomId}\n点击链接直接加入：${inviteLink}`;

  const handleCopyInvite = async () => {
    const ok = await copyText(inviteText);
    if (!ok) {
      setError(`复制失败，请手动记下房间号：${game.roomId}`);
      return;
    }
    setCopiedInvite(true);
    window.setTimeout(() => setCopiedInvite(false), 2000);
  };

  const seats = [
    ...humans.map((p) => ({ key: p.id, kind: "human" as const, player: p })),
    ...aiPlayers.map((p) => ({ key: p.id, kind: "ai" as const, player: p })),
    ...Array.from({ length: Math.max(0, targetSeats - game.players.length) }, (_, i) => ({
      key: `empty-${i}`,
      kind: "empty" as const,
      player: null,
    })),
  ];

  return (
    <div className="waiting-page">
      <div className="waiting-shell">
        <header className="waiting-head">
          <div>
            <div className="waiting-kicker">房间号（点击即可复制邀请链接）</div>
            <div className="waiting-code-row">
              <button
                type="button"
                className="waiting-code"
                onClick={() => void handleCopyInvite()}
                title="点击复制房间号与邀请链接"
              >
                {game.roomId}
                <span>{copiedInvite ? "✔ 已复制邀请" : "📋 复制邀请"}</span>
              </button>
            </div>
          </div>
          <div className="waiting-mode">
            {game.autoHostEnabled ? "系统主持 · 手动开局" : "等待主持人"}
          </div>
        </header>

        <section className="waiting-seats-section" aria-label="房间座位">
          <div className="waiting-progress">
            <div className="waiting-progress-label">
              <strong>{humanSeats}</strong> 名真人 · <strong>{aiPlayers.length}</strong> 名 AI
              <span>目标 {targetSeats} 人局</span>
            </div>
            <div className="waiting-progress-bar">
              <i style={{ width: `${Math.min(100, (seatedCount / targetSeats) * 100)}%` }} />
            </div>
          </div>

          <ul className="waiting-seats">
            <li className="waiting-seat waiting-seat--guide">
              <span className="waiting-seat-avatar" aria-hidden>
                🎙
              </span>
              <span className="waiting-seat-body">
                <strong>{game.guide ? `讲解员：${game.guide.name}` : "讲解席"}</strong>
                <em>
                  {game.guide
                    ? game.guide.connected
                      ? "已就位 · 本局不参赛"
                      : "暂时离线，重连会自动回席"
                    : "老玩家带场专用：看得全、管节奏、不参赛"}
                </em>
              </span>
              {!game.guide && !embed && (
                <div className="waiting-seat-actions">
                  <button
                    type="button"
                    className="waiting-seat-action-btn"
                    disabled={startingNow}
                    onClick={sitOnGuideSeat}
                    title="坐上讲解席后本局不下场参赛"
                  >
                    🎙 坐讲解席
                  </button>
                </div>
              )}
            </li>
            {seats.map(({ key, kind, player }) => {
              if (kind === "empty" || !player) {
                return (
                  <li key={key} className="waiting-seat waiting-seat--empty">
                    <span className="waiting-seat-avatar" aria-hidden>＋</span>
                    <span className="waiting-seat-body">
                      <strong>空座</strong>
                      <em>等待真人加入，或由房主补齐 AI</em>
                    </span>
                  </li>
                );
              }
              const isMe = !embed && player.id === me.id;
              const isOwnerSeat = player.id === game.roomOwnerId;
              return (
                <li
                  key={key}
                  className={`waiting-seat${isMe ? " waiting-seat--me" : ""}${player.connected ? "" : " waiting-seat--off"}`}
                >
                  <span className="waiting-seat-avatar" aria-hidden>
                    {player.name.slice(0, 1)}
                  </span>
                  <span className="waiting-seat-body">
                    <strong>
                      {player.name}
                      {player.equippedTag && (
                        <PlayerTagBadge
                          tag={toBadgeVisualInput(player.equippedTag)}
                          tagImages={tagImages}
                          size="xs"
                          onClick={() =>
                            setSelectedTag({
                              id: player.equippedTag!.id,
                              ownerName: player.name,
                              tier: player.equippedTag!.tier,
                            })
                          }
                          title={`${player.name} 的招牌称号：${player.equippedTag.displayName}`}
                        />
                      )}
                      {isMe && <span className="waiting-tag waiting-tag--me">我</span>}
                      {isOwnerSeat && <span className="waiting-tag waiting-tag--owner">房主</span>}
                      {kind === "ai" && (
                        <span className="waiting-tag waiting-tag--ai">
                          AI · {aiDifficultyLabel(player.aiDifficulty)}
                        </span>
                      )}
                    </strong>
                    <em>{player.connected ? "已就位" : "离线"}</em>
                  </span>
                  {!embed && kind === "ai" && (() => {
                    const lock = game.aiEditLocks?.[player.id];
                    const lockedByOther = Boolean(
                      lock && lock.holderId !== me.id && lock.until > Date.now()
                    );
                    const lockHint = lockedByOther ? `${lock!.holderName} 正在修改` : undefined;
                    return (
                      <div className="waiting-seat-actions">
                        <button
                          type="button"
                          className="waiting-seat-action-btn"
                          disabled={startingNow || renamingAiId !== null || lockedByOther}
                          onClick={() => handleRerollAiName(player)}
                          title={lockHint ?? "随机抽取一个新名字"}
                        >
                          {renamingAiId === player.id ? "换名中…" : "🎲 换名"}
                        </button>
                        <button
                          type="button"
                          className="waiting-seat-action-btn"
                          disabled={startingNow || renamingAiId !== null || lockedByOther}
                          onClick={() => openRenameModal(player)}
                          title={lockHint ?? "自定义这个 AI 的名字"}
                        >
                          ✏️ 改名
                        </button>
                      </div>
                    );
                  })()}
                </li>
              );
            })}
          </ul>
        </section>

        {isOwner ? (
          <section className="waiting-owner" aria-label="对局设置">
            <div className="waiting-section-kicker">⚙️ 对局设置</div>
            <div className="waiting-setting">
              <div className="waiting-setting-label">
                <strong>本局人数</strong>
                <em>4 / 5 / 6 人局均已自动平衡精力与奖池</em>
              </div>
              <div className="waiting-segments" role="group" aria-label="本局人数">
                {([4, 5, 6] as const).map((count) => (
                  <button
                    key={count}
                    type="button"
                    className={targetSeats === count ? "is-active" : ""}
                    onClick={() => updateRoom({ targetSeats: count })}
                    disabled={startingNow || humanSeats > count}
                    title={humanSeats > count ? `当前已有 ${humanSeats} 名真人` : undefined}
                  >
                    {count} 人局
                  </button>
                ))}
              </div>
            </div>

            <div className="waiting-setting">
              <div className="waiting-setting-label">
                <strong>AI 玩家</strong>
                <em>
                  {maxAi === 0
                    ? `已满 ${targetSeats} 名真人`
                    : `可设 0–${maxAi} 名；选择 0 名即可纯真人对局`}
                </em>
              </div>
              <div className="waiting-stepper" role="group" aria-label="AI 玩家数量">
                <button
                  type="button"
                  onClick={() => updateRoom({ aiSeats: aiValue - 1 })}
                  disabled={startingNow || aiValue <= 0}
                  aria-label="减少 AI"
                >
                  −
                </button>
                <span aria-live="polite">{aiValue}</span>
                <button
                  type="button"
                  onClick={() => updateRoom({ aiSeats: aiValue + 1 })}
                  disabled={startingNow || aiValue >= maxAi}
                  aria-label="增加 AI"
                >
                  ＋
                </button>
              </div>
            </div>

            {missingToTarget > 0 && maxAi > 0 && (
              <button
                type="button"
                className="btn waiting-fill-ai-btn"
                onClick={() => updateRoom({ fillAi: true, targetSeats })}
                disabled={startingNow}
              >
                🤖 一键补齐 AI 玩家（补 {missingToTarget} 名至 {targetSeats} 人）
              </button>
            )}

            <div className="waiting-setting">
              <div className="waiting-setting-label">
                <div className="waiting-setting-title-row">
                  <strong>AI 难度</strong>
                  <button
                    type="button"
                    className="waiting-help-trigger"
                    aria-label="查看 AI 难度说明"
                    aria-expanded={difficultyHelpOpen}
                    onClick={() => setDifficultyHelpOpen(true)}
                  >
                    ?
                  </button>
                </div>
                <em>{AI_DIFFICULTY_HINT[difficulty as keyof typeof AI_DIFFICULTY_HINT] ?? AI_DIFFICULTY_HINT.normal}</em>
              </div>
              <div className="waiting-segments" role="group" aria-label="AI 难度">
                {(["easy", "normal", "hard"] as const).map((d) => (
                  <button
                    key={d}
                    type="button"
                    className={difficulty === d ? "is-active" : ""}
                    onClick={() => updateRoom({ aiDifficulty: d })}
                    disabled={startingNow}
                  >
                    {aiDifficultyLabel(d)}
                  </button>
                ))}
              </div>
            </div>

            <div className="waiting-setting">
              <div className="waiting-setting-label">
                <strong>有人掉线久了怎么办</strong>
                <em>开局后锁定；讲解员在「房主决定」模式下也能决定</em>
              </div>
              <div className="waiting-segments" role="group" aria-label="掉线处理方式">
                <button
                  type="button"
                  className={(game.dropoutPolicy ?? "vote") === "vote" ? "is-active" : ""}
                  onClick={() => updateRoom({ dropoutPolicy: "vote" })}
                  disabled={startingNow}
                >
                  大家投票
                </button>
                <button
                  type="button"
                  className={game.dropoutPolicy === "host" ? "is-active" : ""}
                  onClick={() => updateRoom({ dropoutPolicy: "host" })}
                  disabled={startingNow}
                >
                  房主决定
                </button>
              </div>
            </div>

            <button
              type="button"
              className="btn btn-primary waiting-start"
              onClick={startGame}
              disabled={startingNow || !canStart}
            >
              {startingNow ? "正在准备对局…" : `开始对局（${seatedCount} 人）`}
            </button>
            {!canStart && (
              <p className="waiting-note">
                至少需要 {MIN_PLAYERS} 人才能开局（还差 {MIN_PLAYERS - seatedCount} 人）：可等待朋友进房，或点击上方「一键补齐 AI 玩家」。
              </p>
            )}
            {error && !(blocked && isOwner) && <p className="waiting-error" role="alert">{error}</p>}
            {blocked && isOwner && (
              <div className="waiting-ai-fix" role="alert">
                <div className="waiting-ai-fix-head">
                  ⚠️ AI 模型当前不可用，已阻止开局
                </div>
                <ul className="waiting-ai-fix-list">
                  {blocked.failures.map((f) => (
                    <li key={f.playerId}>
                      <strong>{f.name}</strong>
                      <span className="waiting-ai-fix-meta">
                        AI 座位 {f.slot ?? "?"} · <code>{f.model ?? "未配置"}</code>
                      </span>
                      <em>{f.reason}</em>
                      <span className="waiting-ai-fix-hint">{f.hint}</span>
                    </li>
                  ))}
                </ul>
                {blocked.alternatives.length > 0 ? (
                  <>
                    <div className="waiting-ai-fix-title">
                      一键换模型（换完自动重试开局，会先重新检测）
                    </div>
                    <div className="waiting-ai-fix-options">
                      {blocked.alternatives.map((alt) => (
                        <button
                          key={alt.model}
                          type="button"
                          className="waiting-ai-fix-option"
                          onClick={() => fixWithModel(alt)}
                          disabled={Boolean(fixingModel)}
                        >
                          <strong>{alt.label}</strong>
                          <span className="waiting-ai-fix-option-meta">
                            {alt.vendor} · {alt.speed}
                            {typeof alt.latencyMs === "number"
                              ? ` · 实测 ${(alt.latencyMs / 1000).toFixed(1)}s`
                              : ""}
                          </span>
                          <em>{alt.note}</em>
                        </button>
                      ))}
                    </div>
                  </>
                ) : (
                  <p className="waiting-ai-fix-hint">
                    暂时没有可替换模型，请让管理员检查模型配置或稍后再试。
                  </p>
                )}
                {fixingModel && (
                  <p className="waiting-ai-fix-hint">
                    正在换成 {fixingModel} 并重新检测，请稍候…
                  </p>
                )}
              </div>
            )}
            <p className="waiting-note waiting-note--muted">
              不会自动倒计时开局；所有设置仅本房间生效，房主点「开始对局」后锁定。
            </p>
          </section>
        ) : (
          <section className="waiting-wait" aria-live="polite">
            <span className="waiting-wait-icon" aria-hidden>⏳</span>
            <strong>{owner ? `等待房主 ${owner.name} 确认开局` : "等待房主确认开局"}</strong>
            <em>你也可以点击左上角「复制邀请」把房间分享给其他朋友</em>
            {startingNow && <em>正在准备…</em>}
          </section>
        )}

        {!embed && (
          <section className="waiting-recruit-hub" aria-label="拉人凑局">
            <div className="waiting-hub-head">
              <div className="waiting-hub-title-row">
                <strong>📣 拉人凑局</strong>
                {activeRecruit && (
                  <span className="waiting-recruit-status">🟢 招人中 · 剩 {recruitRemainMins} 分钟</span>
                )}
              </div>
              {isOwner && (
                <div className="waiting-hub-perm" role="group" aria-label="邀请权限">
                  <button
                    type="button"
                    className={!game.ownerOnlyInvite ? "is-active" : ""}
                    onClick={() => updateRoom({ ownerOnlyInvite: false })}
                    disabled={startingNow}
                  >
                    全员可邀
                  </button>
                  <button
                    type="button"
                    className={game.ownerOnlyInvite ? "is-active" : ""}
                    onClick={() => updateRoom({ ownerOnlyInvite: true })}
                    disabled={startingNow}
                  >
                    仅房主可邀
                  </button>
                </div>
              )}
            </div>

            <div className="playhall-right-tabs waiting-hub-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={recruitHubTab === "recruit"}
                className={`playhall-right-tab${recruitHubTab === "recruit" ? " is-active" : ""}`}
                onClick={() => setRecruitHubTab("recruit")}
              >
                <span>📣 公开招人</span>
                {activeRecruit && <span className="waiting-hub-dot" aria-hidden="true" />}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={recruitHubTab === "online"}
                className={`playhall-right-tab${recruitHubTab === "online" ? " is-active" : ""}`}
                onClick={() => setRecruitHubTab("online")}
              >
                <span>👥 邀请在线</span>
                {invitableCount > 0 && (
                  <span className="playhall-right-tab__count">{invitableCount}</span>
                )}
              </button>
            </div>

            {recruitHubTab === "recruit" ? (
              <>
                {activeRecruit && !recruitEditing ? (
                  <div className="waiting-recruit-active">
                    <div className="waiting-recruit-preview">
                      {activeRecruit.tags.length > 0 && (
                        <div className="recruit-card__tags">
                          {activeRecruit.tags.map((t) => (
                            <span key={t} className="recruit-tag-pill">
                              {t}
                            </span>
                          ))}
                        </div>
                      )}
                      {activeRecruit.message && (
                        <p className="waiting-recruit-quote">“{activeRecruit.message}”</p>
                      )}
                      <small>由 {activeRecruit.publisherName} 发布 · 满人或开局会自动撤下</small>
                    </div>

                    {canManageRecruit ? (
                      <div className="waiting-recruit-actions">
                        <button
                          type="button"
                          className="btn btn-gold btn-sm"
                          disabled={recruitBusy || summonCooldownSec > 0}
                          onClick={handleSummonIdle}
                        >
                          {summonCooldownSec > 0
                            ? `⚡ 召唤冷却 ${summonCooldownSec}s`
                            : `⚡ 一键召唤空闲玩家（当前 ${idleCount} 人空闲）`}
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={recruitBusy}
                          onClick={() => {
                            setRecruitTags(activeRecruit.tags);
                            setRecruitMessage(activeRecruit.message);
                            setRecruitFeedback(null);
                            setRecruitEditing(true);
                          }}
                        >
                          ✏️ 修改 / 续期
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          disabled={recruitBusy}
                          onClick={handleCloseRecruit}
                        >
                          撤下招人
                        </button>
                      </div>
                    ) : (
                      <p className="waiting-recruit-hint">
                        {!isLoggedIn
                          ? "登录后且在房主允许时，可修改招人信息或一键召唤空闲玩家"
                          : recruitBlockedByOwner
                            ? "房主已开启「仅房主可邀」，当前仅房主可调整招人公告"
                            : null}
                      </p>
                    )}
                  </div>
                ) : !isLoggedIn ? (
                  <div className="waiting-recruit-guest-box">
                    <p>🔒 登录后即可挂牌到首页招人厅，并一键召唤大厅空闲玩家</p>
                    <small>未登录游客也可以点左上角「复制邀请」发给好友，或直接切到旁边邀请在线玩家</small>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setRecruitHubTab("online")}
                    >
                      切换到「邀请在线」→
                    </button>
                  </div>
                ) : recruitBlockedByOwner ? (
                  <div className="waiting-recruit-guest-box">
                    <p>房主已开启「仅房主可邀」，当前仅房主可以发布公开招人公告</p>
                  </div>
                ) : recruitFull ? (
                  <div className="waiting-recruit-guest-box">
                    <p>当前真人座位已满，无需继续公开招人</p>
                  </div>
                ) : (
                  <form className="waiting-recruit-form" onSubmit={handlePublishRecruit}>
                    <div className="waiting-recruit-step">
                      <span className="waiting-recruit-step-label">
                        1. 选择风格标签（选填，节奏氛围可多选）
                      </span>
                      <div className="waiting-recruit-groups">
                        {RECRUIT_TAG_GROUPS.map((group) => (
                          <div key={group.key} className="waiting-recruit-group">
                            <span className="waiting-recruit-group-label">{group.label}</span>
                            <div className="waiting-recruit-tags">
                              {group.tags.map((tag) => {
                                const selected = recruitTags.includes(tag);
                                return (
                                  <button
                                    key={tag}
                                    type="button"
                                    className={`waiting-recruit-tag-btn${selected ? " is-selected" : ""}`}
                                    onClick={() => toggleRecruitTag(group.key, tag)}
                                  >
                                    {tag}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="waiting-recruit-step">
                      <span className="waiting-recruit-step-label">2. 写一句招呼语（选填）</span>
                      <div className="waiting-recruit-input-wrap">
                        <input
                          type="text"
                          className="input"
                          value={recruitMessage}
                          maxLength={RECRUIT_MESSAGE_MAX}
                          disabled={recruitBusy}
                          onChange={(e) => setRecruitMessage(e.target.value)}
                          placeholder="如：缺 2 个真人，不开 AI"
                        />
                        <span className="waiting-recruit-char-count">
                          {Array.from(recruitMessage).length}/{RECRUIT_MESSAGE_MAX}
                        </span>
                      </div>
                    </div>

                    <div className="waiting-recruit-submit-row">
                      <button
                        type="submit"
                        className="btn btn-gold btn-sm"
                        disabled={
                          recruitBusy ||
                          (recruitTags.length === 0 && recruitMessage.trim().length === 0)
                        }
                      >
                        {recruitBusy ? "处理中…" : activeRecruit ? "保存并续期" : "📣 发布到招人厅"}
                      </button>
                      {recruitEditing && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => {
                            setRecruitEditing(false);
                            setRecruitFeedback(null);
                          }}
                        >
                          取消
                        </button>
                      )}
                    </div>
                  </form>
                )}

                {recruitFeedback && (
                  <p
                    className={`waiting-recruit-feedback ${
                      recruitFeedback.kind === "ok" ? "is-ok" : "is-err"
                    }`}
                    role="status"
                  >
                    {recruitFeedback.text}
                  </p>
                )}
              </>
            ) : (
              <OnlinePlayersPanel
                account={account}
                guestName={me.name}
                tagImages={tagImages}
                mode="waiting"
                keepSubscribed={!embed}
                inviteDisabledReason={inviteBlockedReason}
                onAccountUpdated={(acc) => setAccount(acc)}
              />
            )}
          </section>
        )}

        <div className="waiting-foot">
          {!embed && onOpenIssueFeedback && (
            <button
              type="button"
              className="waiting-feedback-link"
              onClick={onOpenIssueFeedback}
            >
              遇到问题或有建议？点此反馈
            </button>
          )}
        </div>
      </div>

      <TagDetailModal
        selection={selectedTag}
        tagImages={tagImages}
        variant="brief"
        onClose={() => setSelectedTag(null)}
      />

      {difficultyHelpOpen && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="AI 难度说明"
          onClick={() => setDifficultyHelpOpen(false)}
        >
          <div
            className="modal-box waiting-diff-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="modal-close-btn"
              onClick={() => setDifficultyHelpOpen(false)}
              aria-label="关闭"
              style={{ position: "absolute", top: "0.9rem", right: "0.9rem" }}
            >
              ✕
            </button>
            <h3 className="waiting-diff-modal-title">AI 难度说明</h3>
            <ul className="waiting-diff-list">
              <li>
                <strong>休闲</strong>
                <p>出牌快、少记仇、不主动阴人，适合新手轻松体验。投资通常十几秒，最多约 40 秒。</p>
              </li>
              <li>
                <strong>标准（默认）</strong>
                <p>适度思考、理性算账与合作竞争，常规牌桌手感。投资通常十几秒，最多约 1 分钟。</p>
              </li>
              <li>
                <strong>困难</strong>
                <p>深度推演、记仇更准、擅长做局与抬价压制。投资可能要半分钟以上，最多约 70 秒。</p>
              </li>
            </ul>
            <p className="waiting-diff-note">难度越高 AI 想得越久，这是目前大模型的速度限制，选困难请预留更多时间。</p>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              style={{ width: "100%", marginTop: "0.9rem" }}
              onClick={() => setDifficultyHelpOpen(false)}
            >
              我知道了
            </button>
          </div>
        </div>
      )}

      {renameTarget && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="自定义 AI 名字"
          onClick={() => {
            if (!renamingAiId) closeRenameModal();
          }}
        >
          <div
            className="modal-box waiting-diff-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="modal-close-btn"
              onClick={() => {
                if (!renamingAiId) closeRenameModal();
              }}
              aria-label="关闭"
              style={{ position: "absolute", top: "0.9rem", right: "0.9rem" }}
            >
              ✕
            </button>
            <h3 className="waiting-diff-modal-title">修改 AI 名字</h3>
            <form className="waiting-rename-form" onSubmit={handleSubmitCustomAiName}>
              <div className="waiting-rename-input-row">
                <input
                  type="text"
                  className="input waiting-rename-input"
                  value={renameDraft}
                  maxLength={12}
                  autoFocus
                  placeholder="输入 1–12 个字符的昵称"
                  onChange={(e) => {
                    setRenameDraft(e.target.value);
                    if (renameError) setRenameError(null);
                  }}
                />
                <button
                  type="button"
                  className="btn btn-ghost btn-sm waiting-rename-reroll-btn"
                  disabled={renamingAiId !== null}
                  onClick={() => {
                    const targetPlayer = aiPlayers.find((p) => p.id === renameTarget.id);
                    if (targetPlayer) handleRerollAiName(targetPlayer);
                  }}
                  title="随机抽一个名字"
                >
                  🎲 随机
                </button>
              </div>
              <p className="waiting-rename-hint">支持 1–12 个字符，不能与本桌其他玩家重名。</p>
              {renameError && (
                <p className="waiting-error" role="alert" style={{ margin: 0 }}>
                  {renameError}
                </p>
              )}
              <div className="waiting-rename-actions">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={renamingAiId !== null}
                  onClick={closeRenameModal}
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="btn btn-primary btn-sm"
                  disabled={renamingAiId !== null || renameDraft.trim().length === 0}
                >
                  {renamingAiId === renameTarget.id ? "保存中…" : "保存名字"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
