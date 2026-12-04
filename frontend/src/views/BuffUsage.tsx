import React, { useState, useEffect } from "react";
import { uiRem } from "../utils/typography";
import { GameState, Player } from "../types";
import { socket } from "../socket";
import { useServerClockSkewRef } from "../hooks/useServerClockSkewRef";
import {
  getBuffAvailableRemainingMs,
  isInvestmentBuffLockout,
} from "../utils/investmentBuffLockout";
import {
  HELP_BUFF_LOCKOUT,
  HELP_BUFF_PAGE_HINT,
} from "../config/playerHelpReference";
import { BuffDescText, stripBuffDescEmphasis } from "../utils/buffDescEmphasis";
import { BuffDescExpandable } from "../components/BuffDescExpandable";
import {
  BUFF_CARD_DEFS,
  BUFF_UI_SNIPPETS,
  getBuffDef,
  LIGHTER_BURN_TARGET_OPTIONS,
} from "../config/buffCards";
import type { PlayerSidebarPanelId } from "../config/playerHelpReference";
import { BuffCardArt } from "../components/BuffCardArt";
import { BuffRoundChips } from "../components/BuffRoundChips";
import { InlineToast, useInlineToast } from "../components/InlineToast";
import { formatBuffTargetPlayerOption } from "../utils/buffTargetPlayerLabel";

interface Props {
  game: GameState;
  me: Player;
  buffImages?: Record<string, number>;
  /** 分屏嵌入时收紧标题区 */
  hideDock?: boolean;
  /** 已锁定投资时只读展示手牌 */
  readOnly?: boolean;
  /** 打开侧栏「道具」百科（指南列表） */
  onOpenBuffHelp?: (panel: PlayerSidebarPanelId) => void;
}

function canUseBuffs(
  game: GameState,
  me: Player,
  readOnly: boolean,
  buffLockout: boolean
): boolean {
  if (readOnly || me.ready || buffLockout) return false;
  return game.phase === "INVESTMENT" || game.phase === "BUFF_USAGE";
}

export const BuffUsage: React.FC<Props> = ({
  game,
  me,
  buffImages = {},
  hideDock = false,
  readOnly = false,
  onOpenBuffHelp,
}) => {
  const [selection, setSelection] = useState<{ index: number; cardId: string } | null>(null);
  const [targetPlayer, setTargetPlayer] = useState("");
  const [targetProject, setTargetProject] = useState<number | undefined>(undefined);
  const [burnCardId, setBurnCardId] = useState("");
  const [lotteryVisibility, setLotteryVisibility] = useState<"public" | "private">("public");
  const { toast, showToast, clearToast } = useInlineToast(3800);
  const [pendingConfirm, setPendingConfirm] = useState<{
    title: string;
    body: string;
    cardId: string;
    inventoryIndex?: number;
    targetPlayerId?: string;
    targetProjectId?: number;
    burnCardId?: string;
    visibility?: "public" | "private";
  } | null>(null);
  const clockSkewRef = useServerClockSkewRef(game.serverNow);
  const [buffTimerState, setBuffTimerState] = useState<{
    availMs: number | null;
    lockoutActive: boolean;
  }>({ availMs: null, lockoutActive: false });

  useEffect(() => {
    if (game.phase !== "INVESTMENT" || !game.investmentEndsAt) {
      const id = window.setTimeout(() => {
        setBuffTimerState({ availMs: null, lockoutActive: false });
      }, 0);
      return () => window.clearTimeout(id);
    }
    const update = () => {
      const availMs = getBuffAvailableRemainingMs(game, clockSkewRef.current);
      const lockoutActive = isInvestmentBuffLockout(game, clockSkewRef.current);
      setBuffTimerState({ availMs, lockoutActive });
    };
    const initId = window.setTimeout(update, 0);
    const intervalMs =
      buffTimerState.availMs != null && buffTimerState.availMs <= 65_000 ? 250 : 1000;
    const id = window.setInterval(update, intervalMs);
    return () => {
      window.clearTimeout(initId);
      window.clearInterval(id);
    };
  }, [game, clockSkewRef, buffTimerState.availMs]);

  const buffAvailMs = buffTimerState.availMs;
  const nearLockoutWarning = buffAvailMs != null && buffAvailMs > 0 && buffAvailMs <= 60_000;
  const buffAvailSecs = buffAvailMs != null ? Math.max(0, Math.ceil(buffAvailMs / 1000)) : null;
  const buffLockoutActive = buffTimerState.lockoutActive;
  const actionsEnabled = canUseBuffs(game, me, readOnly, buffLockoutActive);
  const actionsLocked = !actionsEnabled;

  const selectedCard =
    selection && me.inventory[selection.index] === selection.cardId ? selection.cardId : null;

  useEffect(() => {
    if (actionsLocked) {
      setSelection(null);
      setPendingConfirm(null);
    }
  }, [actionsLocked]);

  useEffect(() => {
    if (!selection) return;
    if (
      selection.index >= me.inventory.length ||
      me.inventory[selection.index] !== selection.cardId
    ) {
      setSelection(null);
    }
  }, [me.inventory, selection]);

  useEffect(() => {
    if (selectedCard === "buff_lighter" && targetPlayer === me.id) {
      setTargetPlayer("");
      setBurnCardId("");
    }
  }, [selectedCard, targetPlayer, me.id]);

  useEffect(() => {
    if (selectedCard === "buff_work_rest" && !targetPlayer) {
      setTargetPlayer(me.id);
    }
  }, [selectedCard, targetPlayer, me.id]);

  const emitUseBuff = (payload: {
    cardId: string;
    inventoryIndex?: number;
    targetPlayerId?: string;
    targetProjectId?: number;
    burnCardId?: string;
    visibility?: "public" | "private";
  }) => {
    // 记录经过对表校准后的点击瞬间，避免最后 1 秒点击因网络延迟被误判
    const clientActionServerMs = Date.now() + clockSkewRef.current;
    socket.emit("useBuffCard", {
      ...payload,
      clientActionServerMs,
    });
    setPendingConfirm(null);
    setSelection(null);
    setTargetPlayer("");
    setTargetProject(undefined);
    setBurnCardId("");
    setLotteryVisibility("public");
  };

  const handleUse = () => {
    if (actionsLocked) return;
    if (!selectedCard) return;
    const effectiveTargetPlayer =
      selectedCard === "buff_work_rest" ? targetPlayer || me.id : targetPlayer;
    if (selectedCard === "buff_force_buy") {
      showToast("强买强卖请在拍卖阶段对正在竞拍的当前卡使用", "warn");
      return;
    }
    if (
      (selectedCard === "buff_slack" || selectedCard === "buff_lighter" || selectedCard === "buff_work_rest") &&
      !effectiveTargetPlayer
    ) {
      showToast("请先选择目标玩家", "warn");
      return;
    }
    if (selectedCard === "buff_lighter" && targetPlayer === me.id) {
      showToast("打火机不能烧毁自己的卡", "warn");
      return;
    }
    if (selectedCard === "buff_short" && !targetProject) {
      showToast("请先选择目标项目", "warn");
      return;
    }
    if (selectedCard === "buff_lighter" && !burnCardId) {
      showToast("请先选择要烧毁的目标卡牌", "warn");
      return;
    }
    const inventoryIndex =
      selection && me.inventory[selection.index] === selectedCard ? selection.index : undefined;

    if (selectedCard === "buff_lighter") {
      const targetName = game.players.find((p) => p.id === targetPlayer)?.name ?? "对方";
      const cardName = BUFF_CARD_DEFS[burnCardId]?.name ?? burnCardId;
      setPendingConfirm({
        title: "确认发动【打火机】",
        body: stripBuffDescEmphasis(BUFF_UI_SNIPPETS.lighterUseConfirm(targetName, cardName)),
        cardId: selectedCard,
        inventoryIndex,
        targetPlayerId: effectiveTargetPlayer || undefined,
        burnCardId: burnCardId || undefined,
      });
      return;
    }
    if (selectedCard === "buff_work_rest" && effectiveTargetPlayer !== me.id) {
      const targetName = game.players.find((p) => p.id === effectiveTargetPlayer)?.name ?? "对方";
      setPendingConfirm({
        title: "确认发动【劳逸结合】",
        body: stripBuffDescEmphasis(BUFF_UI_SNIPPETS.workRestUseConfirm(targetName)),
        cardId: selectedCard,
        inventoryIndex,
        targetPlayerId: effectiveTargetPlayer || undefined,
      });
      return;
    }
    emitUseBuff({
      cardId: selectedCard,
      inventoryIndex,
      targetPlayerId: effectiveTargetPlayer || undefined,
      targetProjectId: targetProject,
      burnCardId: burnCardId || undefined,
      ...(selectedCard === "buff_lottery" ? { visibility: lotteryVisibility } : {}),
    });
  };

  const selectedDef = selectedCard ? getBuffDef(selectedCard) : null;

  return (
    <div
      className="buff-usage-page"
      style={{
        minHeight: hideDock ? "100%" : "100vh",
        background: `radial-gradient(ellipse at 50% 0%, rgba(168,85,247,0.12) 0%, transparent 55%), #070b14`,
        paddingTop: "1.5rem",
        paddingLeft: "1rem",
        paddingRight: "1rem",
        paddingBottom: "1.5rem",
      }}
    >
      <InlineToast toast={toast} onClose={clearToast} />
      <div style={{ maxWidth: "1000px", margin: "0 auto" }}>
        <div style={{ textAlign: "center", marginBottom: "1.25rem" }}>
          <h1
            style={{
              fontSize: hideDock ? "1.5rem" : "2.25rem",
              fontWeight: 900,
              background: "linear-gradient(135deg, #a855f7, #ec4899)",
              WebkitBackgroundClip: "text",
              WebkitTextFillColor: "transparent",
              backgroundClip: "text",
              marginBottom: "0.375rem",
            }}
          >
            🔮 道具
          </h1>
          <div
            style={{
              color: "var(--color-text-secondary)",
              fontSize: uiRem(hideDock ? 0.75 : 0.82),
              lineHeight: 1.55,
              maxWidth: hideDock ? "100%" : "36rem",
              margin: "0 auto",
              padding: hideDock ? "0 0.25rem" : undefined,
            }}
          >
            <p style={{ margin: 0, fontSize: uiRem(hideDock ? 0.75 : 0.82), lineHeight: 1.5 }}>
              {HELP_BUFF_PAGE_HINT}
            </p>
            {hideDock && !readOnly && (
              <p style={{ margin: "0.35rem 0 0", fontSize: uiRem(0.72) }}>
                锁定投资后不可再发动道具。
              </p>
            )}
            {nearLockoutWarning && !readOnly && !me.ready && buffAvailSecs !== null && (
              <p
                role="status"
                style={{
                  margin: "0.5rem 0 0",
                  padding: "0.35rem 0.65rem",
                  borderRadius: "0.5rem",
                  background: "rgba(245, 158, 11, 0.14)",
                  border: "1px solid rgba(245, 158, 11, 0.4)",
                  color: "#fcd34d",
                  fontWeight: 700,
                }}
              >
                ⏳ 道具将在 {buffAvailSecs} 秒后停用（倒计时最后 2 分钟不可使用）
              </p>
            )}
            {buffLockoutActive && (
              <p style={{ margin: "0.5rem 0 0", color: "#fbbf24", fontWeight: 600 }}>
                {HELP_BUFF_LOCKOUT}
              </p>
            )}
            {hideDock && onOpenBuffHelp && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                style={{ marginTop: "0.65rem", fontSize: uiRem(0.78) }}
                onClick={() => onOpenBuffHelp("buffs")}
              >
                {BUFF_UI_SNIPPETS.buffHelpLinkLabel}
              </button>
            )}
          </div>
          {!hideDock && (
            <div style={{ marginTop: "0.75rem" }}>
              <BuffRoundChips
                me={me}
                actionsDisabled={actionsLocked}
                canAct={actionsEnabled}
              />
            </div>
          )}
        </div>

        <div className="player-responsive-split">
          <div
            style={{
              opacity: actionsLocked && !readOnly ? 0.55 : 1,
              pointerEvents: actionsLocked ? "none" : "auto",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", marginBottom: "1rem" }}>
              <h3 style={{ fontWeight: 700, fontSize: uiRem(1), color: "white" }}>📦 我的手牌</h3>
              <span
                style={{
                  background: "rgba(255,255,255,0.06)",
                  border: "1px solid var(--color-border)",
                  borderRadius: "9999px",
                  padding: "0.125rem 0.625rem",
                  fontSize: uiRem(0.75),
                  color: "var(--color-text-muted)",
                }}
              >
                {me.inventory.length} 张
              </span>
            </div>

            {me.inventory.length === 0 ? (
              <div
                style={{
                  border: "2px dashed var(--color-border)",
                  borderRadius: "1rem",
                  height: "12rem",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  color: "var(--color-text-muted)",
                  gap: "0.5rem",
                }}
              >
                <span style={{ fontSize: "2.5rem" }}>🤷</span>
                <span>暂无可用卡牌</span>
              </div>
            ) : (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(160px, 1fr))", gap: "0.875rem" }}>
                {me.inventory.map((cardId, idx) => {
                  const def = getBuffDef(cardId);
                  const isSelected = selection?.index === idx;
                  const duplicateTotal = me.inventory.filter((id) => id === cardId).length;
                  const duplicateNo =
                    duplicateTotal > 1
                      ? me.inventory.slice(0, idx + 1).filter((id) => id === cardId).length
                      : 0;
                  return (
                    <button
                      key={idx}
                      onClick={() =>
                        !actionsLocked &&
                        setSelection(isSelected ? null : { index: idx, cardId })
                      }
                      disabled={actionsLocked}
                      style={{
                        border: `2px solid ${isSelected ? def.color : "var(--color-border)"}`,
                        borderRadius: "1rem",
                        background: isSelected ? `${def.color}18` : "var(--color-bg-card)",
                        padding: "0.65rem",
                        cursor: actionsLocked ? "not-allowed" : "pointer",
                        display: "flex",
                        flexDirection: "column",
                        gap: "0.5rem",
                        transition: "all 0.2s ease",
                        transform: isSelected ? "scale(1.04)" : undefined,
                        boxShadow: isSelected ? `0 0 20px ${def.color}40` : undefined,
                        textAlign: "left",
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                        <span style={{ fontSize: uiRem(0.65), color: "var(--color-text-muted)" }}>
                          {isSelected ? "已选" : ""}
                        </span>
                        {isSelected && <span style={{ color: def.color, fontSize: uiRem(1) }}>✓</span>}
                      </div>
                      <BuffCardArt cardId={cardId} buffImages={buffImages} compact />
                      <div>
                        <div style={{ fontWeight: 700, fontSize: uiRem(0.85), color: isSelected ? def.color : "white", marginBottom: "0.2rem" }}>
                          {def.name}
                          {duplicateNo > 0 ? (
                            <span style={{ fontWeight: 600, color: "var(--color-text-muted)", marginLeft: "0.35rem" }}>
                              #{duplicateNo}
                            </span>
                          ) : null}
                        </div>
                        {def.tagline && (
                          <div
                            style={{
                              fontSize: uiRem(0.72),
                              color: def.color,
                              fontWeight: 700,
                              lineHeight: 1.35,
                              marginBottom: "0.2rem",
                            }}
                          >
                            {def.tagline}
                          </div>
                        )}
                        <div
                          style={{
                            fontSize: uiRem(0.72),
                            color: "var(--color-text-muted)",
                            lineHeight: 1.35,
                            ...(cardId === "buff_lighter"
                              ? {}
                              : {
                                  overflow: "hidden",
                                  display: "-webkit-box",
                                  WebkitLineClamp: 4,
                                  WebkitBoxOrient: "vertical",
                                }),
                          }}
                        >
                          <BuffDescText text={def.desc} />
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {!readOnly && (
          <div>
            <div
              style={{
                background: "var(--color-bg-card)",
                border: `1px solid ${selectedDef ? selectedDef.color + "44" : "var(--color-border)"}`,
                borderRadius: "1rem",
                padding: "1.25rem",
                position: "sticky",
                top: "calc(var(--buff-invest-tab-h, 0px) + 1rem)",
                transition: "border-color 0.25s ease",
                boxShadow: selectedDef ? `0 0 20px ${selectedDef.color}18` : undefined,
              }}
            >
              <h4 style={{ fontWeight: 700, color: selectedDef ? selectedDef.color : "var(--color-text-muted)", marginBottom: "1rem", fontSize: uiRem(0.95) }}>
                {selectedDef ? `⚡ ${selectedDef.name}` : "请先选择卡牌"}
              </h4>

              {!selectedCard ? (
                <div
                  style={{
                    height: "8rem",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    color: "var(--color-text-muted)",
                    fontSize: uiRem(0.875),
                  }}
                >
                  👈 点击左侧卡牌发动
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
                  {(selectedCard === "buff_slack" ||
                    selectedCard === "buff_lighter" ||
                    selectedCard === "buff_work_rest") && (
                    <div>
                      <label style={{ display: "block", fontSize: uiRem(0.7), fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--color-text-muted)", marginBottom: "0.5rem" }}>
                        目标玩家
                      </label>
                      <select
                        className="input"
                        value={
                          selectedCard === "buff_work_rest" ? targetPlayer || me.id : targetPlayer
                        }
                        onChange={(e) => {
                          setTargetPlayer(e.target.value);
                          setBurnCardId("");
                        }}
                        style={{ fontSize: uiRem(0.9) }}
                      >
                        {selectedCard !== "buff_work_rest" && (
                          <option value="">-- 选择目标 --</option>
                        )}
                        {(selectedCard === "buff_lighter"
                          ? game.players.filter((p) => p.id !== me.id)
                          : game.players
                        ).map((p) => (
                          <option key={p.id} value={p.id}>
                            {formatBuffTargetPlayerOption(p, me.id, {
                              markSelf: selectedCard !== "buff_lighter",
                            })}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {selectedCard === "buff_lighter" && targetPlayer && (
                    <div>
                      <label style={{ display: "block", fontSize: uiRem(0.7), fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--color-text-muted)", marginBottom: "0.5rem" }}>
                        目标卡牌
                      </label>
                      <select
                        className="input"
                        value={burnCardId || ""}
                        onChange={(e) => setBurnCardId(e.target.value)}
                      >
                        <option value="">-- 选择卡牌 --</option>
                        {LIGHTER_BURN_TARGET_OPTIONS.map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {selectedCard === "buff_short" && (
                    <div>
                      <label style={{ display: "block", fontSize: uiRem(0.7), fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--color-text-muted)", marginBottom: "0.5rem" }}>目标项目</label>
                      <select
                        className="input"
                        value={targetProject ?? ""}
                        onChange={(e) => setTargetProject(e.target.value ? Number(e.target.value) : undefined)}
                      >
                        <option value="">-- 选择项目 --</option>
                        {game.activeProjects.map((p) => (
                          <option key={p.id} value={p.id}>{p.name}</option>
                        ))}
                      </select>
                    </div>
                  )}

                  {selectedCard === "buff_lottery" && (
                    <div>
                      <label
                        style={{
                          display: "block",
                          fontSize: uiRem(0.7),
                          fontWeight: 700,
                          textTransform: "uppercase",
                          letterSpacing: "0.08em",
                          color: "var(--color-text-muted)",
                          marginBottom: "0.5rem",
                        }}
                      >
                        开奖方式（打出前选择）
                      </label>
                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.5rem" }}>
                        {(
                          [
                            {
                              id: "public" as const,
                              title: "📢 公开开奖",
                              desc: "全桌仅见掷出几点",
                            },
                            {
                              id: "private" as const,
                              title: "🤫 私密开奖",
                              desc: "仅自己可见",
                            },
                          ] as const
                        ).map((opt) => {
                          const active = lotteryVisibility === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setLotteryVisibility(opt.id)}
                              style={{
                                textAlign: "left",
                                padding: "0.55rem 0.65rem",
                                borderRadius: "0.625rem",
                                cursor: "pointer",
                                border: active
                                  ? "1.5px solid #ec4899"
                                  : "1px solid var(--color-border)",
                                background: active
                                  ? "rgba(236,72,153,0.16)"
                                  : "rgba(15,23,42,0.45)",
                                color: active ? "#f9a8d4" : "var(--color-text-secondary)",
                              }}
                            >
                              <div style={{ fontWeight: 700, fontSize: uiRem(0.82) }}>{opt.title}</div>
                              <div style={{ fontSize: uiRem(0.7), opacity: 0.85, marginTop: "0.15rem" }}>
                                {opt.desc}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {selectedDef && (
                    <div
                      style={{
                        fontSize: uiRem(0.825),
                        color: "var(--color-text-secondary)",
                        lineHeight: 1.6,
                        background: "rgba(15,23,42,0.5)",
                        border: `1px solid ${selectedDef.color}33`,
                        borderRadius: "0.625rem",
                        padding: "0.75rem",
                      }}
                    >
                      <BuffDescExpandable
                        desc={selectedDef.desc}
                        tagline={selectedDef.tagline}
                        color={selectedDef.color}
                        fontSize={uiRem(0.825)}
                        defaultOpen
                      />
                    </div>
                  )}

                  {onOpenBuffHelp && selectedDef && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-full"
                      style={{ fontSize: uiRem(0.8) }}
                      onClick={() => onOpenBuffHelp("buffs")}
                    >
                      {BUFF_UI_SNIPPETS.buffHelpLinkLabel}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleUse}
                    disabled={actionsLocked}
                    className="btn btn-purple btn-full"
                    style={{
                      background: selectedDef
                        ? `linear-gradient(135deg, ${selectedDef.color}, ${selectedDef.color}bb)`
                        : undefined,
                    }}
                  >
                    ✨ 立即发动
                  </button>
                  <button onClick={() => setSelection(null)} className="btn btn-ghost btn-full">
                    取消
                  </button>
                </div>
              )}
            </div>
          </div>
          )}
        </div>
      </div>
      {pendingConfirm && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label={pendingConfirm.title}
          onClick={() => setPendingConfirm(null)}
        >
          <div
            className="modal-box buff-confirm-modal"
            onClick={(e) => e.stopPropagation()}
            style={{ maxWidth: "24rem", textAlign: "left" }}
          >
            <h3 style={{ margin: "0 0 0.6rem", fontSize: uiRem(1.05), color: "white" }}>
              {pendingConfirm.title}
            </h3>
            <p
              style={{
                margin: "0 0 0.85rem",
                fontSize: uiRem(0.86),
                color: "var(--color-text-secondary)",
                whiteSpace: "pre-line",
                lineHeight: 1.55,
              }}
            >
              {pendingConfirm.body}
            </p>
            {nearLockoutWarning && !actionsLocked && buffAvailSecs !== null && (
              <p
                style={{
                  margin: "0 0 0.75rem",
                  fontSize: uiRem(0.78),
                  color: "#fcd34d",
                  fontWeight: 700,
                }}
              >
                ⏳ 距道具停用仅剩 {buffAvailSecs} 秒
              </p>
            )}
            {actionsLocked && (
              <p
                style={{
                  margin: "0 0 0.75rem",
                  fontSize: uiRem(0.78),
                  color: "#fca5a5",
                  fontWeight: 700,
                }}
              >
                已进入最后 2 分钟，道具已停用
              </p>
            )}
            <div style={{ display: "flex", gap: "0.65rem", justifyContent: "flex-end" }}>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setPendingConfirm(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={actionsLocked}
                onClick={() =>
                  emitUseBuff({
                    cardId: pendingConfirm.cardId,
                    inventoryIndex: pendingConfirm.inventoryIndex,
                    targetPlayerId: pendingConfirm.targetPlayerId,
                    targetProjectId: pendingConfirm.targetProjectId,
                    burnCardId: pendingConfirm.burnCardId,
                    visibility: pendingConfirm.visibility,
                  })
                }
              >
                确认发动
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
