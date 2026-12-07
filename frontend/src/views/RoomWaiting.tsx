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
import { fetchCurrentPlayer, type PlayerAccount } from "../api/playerAuth";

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
  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [account, setAccount] = useState<PlayerAccount | null>(null);
  const [invitableCount, setInvitableCount] = useState(0);
  const [difficultyHelpOpen, setDifficultyHelpOpen] = useState(false);

  useEffect(() => {
    if (!difficultyHelpOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDifficultyHelpOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [difficultyHelpOpen]);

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
    const onOnlineList = (payload: { invitableCount?: number }) => {
      if (typeof payload?.invitableCount === "number") {
        setInvitableCount(payload.invitableCount);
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
    const onError = (msg: string) => {
      setStarting(false);
      setError(String(msg || "开局失败，请重试"));
    };
    socket.on("error", onError);
    return () => {
      socket.off("error", onError);
    };
  }, []);

  const startingNow = starting && game.phase === "ROOM_WAITING";

  const updateRoom = (patch: {
    aiSeats?: number;
    targetSeats?: number;
    aiDifficulty?: string;
    fillAi?: boolean;
    ownerOnlyInvite?: boolean;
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

  const startGame = () => {
    setError(null);
    setStarting(true);
    socket.emit("playerStartGame");
    window.setTimeout(() => setStarting(false), 12000);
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
            <div className="waiting-kicker">房间号（所有人可见，可发给朋友加入）</div>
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
              {!embed && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm waiting-online-invite-btn"
                  onClick={() => setInviteModalOpen(true)}
                >
                  {game.ownerOnlyInvite && !isOwner
                    ? "👥 在线列表"
                    : invitableCount > 0
                      ? `👥 邀请在线 · ${invitableCount}人可邀`
                      : "👥 邀请在线"}
                </button>
              )}
            </div>
          </div>
          <div className="waiting-mode">
            {game.autoHostEnabled ? "系统主持 · 手动开局" : "等待主持人"}
          </div>
        </header>

        <p className="waiting-lead">
          {aiPlayers.length === 0
            ? "默认不加入 AI，可等待朋友输入房间号进房；也可以由房主一键补齐 AI 陪玩。"
            : "点击左上角「复制邀请」即可把房间号与直达链接一起发给朋友，真人加入时 AI 会自动让位。"}
        </p>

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
          {seats.map(({ key, kind, player }) => {
            if (kind === "empty" || !player) {
              return (
                <li key={key} className="waiting-seat waiting-seat--empty">
                  <span className="waiting-seat-avatar" aria-hidden>＋</span>
                  <span className="waiting-seat-body">
                    <strong>空座</strong>
                    <em>等朋友加入，或由房主点「一键补齐 AI 玩家」</em>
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
              </li>
            );
          })}
        </ul>

        {isOwner ? (
          <section className="waiting-owner" aria-label="对局设置">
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
                <strong>邀请权限</strong>
                <em>默认全员可邀人凑局；开启限定后只有你能发邀请</em>
              </div>
              <div className="waiting-segments" role="group" aria-label="邀请权限">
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
            {error && <p className="waiting-error" role="alert">{error}</p>}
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

      {inviteModalOpen && !embed && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="邀请在线玩家"
          onClick={() => setInviteModalOpen(false)}
        >
          <div
            className="modal-box waiting-invite-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="modal-close-btn"
              onClick={() => setInviteModalOpen(false)}
              aria-label="关闭"
              style={{ position: "absolute", top: "0.9rem", right: "0.9rem" }}
            >
              ✕
            </button>
            <OnlinePlayersPanel
              account={account}
              guestName={me.name}
              tagImages={tagImages}
              mode="waiting"
              keepSubscribed={!embed}
              inviteDisabledReason={inviteBlockedReason}
              onAccountUpdated={(acc) => setAccount(acc)}
            />
          </div>
        </div>
      )}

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
                <p>出牌快、少记仇、不主动阴人，适合新手轻松体验。</p>
              </li>
              <li>
                <strong>标准（默认）</strong>
                <p>适度思考、理性算账与合作竞争，常规牌桌手感。</p>
              </li>
              <li>
                <strong>困难</strong>
                <p>深度推演、记仇更准、擅长做局与抬价压制，思考会稍慢一点。</p>
              </li>
            </ul>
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
    </div>
  );
};
