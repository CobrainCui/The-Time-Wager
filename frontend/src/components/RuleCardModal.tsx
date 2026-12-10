import React, { useEffect, useRef } from "react";
import { uiRem } from "../utils/typography";
import { RULE_CARDS, type RuleCardId } from "../config/ruleExplainers";

/** 规则卡弹窗：结算表里扣钱名目后面的 ⓘ 点开就是这张卡 */
export const RuleCardModal: React.FC<{ cardId: RuleCardId | null; onClose: () => void }> = ({ cardId, onClose }) => {
  const closeRef = useRef<HTMLButtonElement>(null);
  // 父组件每次重渲染都会传新的 onClose；放进 ref，避免对局状态一刷新焦点就来回跳
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!cardId) return;
    const opener = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseRef.current();
      // 焦点留在弹窗里：只有一个可聚焦按钮，Tab 一律回到它
      if (e.key === "Tab") {
        e.preventDefault();
        closeRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      opener?.focus?.();
    };
  }, [cardId]);
  if (!cardId) return null;
  const card = RULE_CARDS[cardId];
  const section = (label: string, body: React.ReactNode) => (
    <div style={{ marginTop: "0.75rem" }}>
      <div style={{ fontSize: uiRem(0.72), color: "var(--color-text-muted)", fontWeight: 700, marginBottom: "0.2rem" }}>{label}</div>
      <div style={{ fontSize: uiRem(0.85), lineHeight: 1.6, color: "var(--color-text-secondary)" }}>{body}</div>
    </div>
  );
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={card.title}
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1000,
        background: "rgba(0,0,0,0.6)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "1rem",
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "100%",
          maxWidth: 460,
          maxHeight: "85vh",
          overflowY: "auto",
          background: "var(--color-bg-card)",
          border: "1px solid var(--color-border)",
          borderRadius: "1rem",
          padding: "1.1rem 1.25rem",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.75rem" }}>
          <h3 style={{ fontWeight: 700, color: "white", fontSize: uiRem(1) }}>{card.title}</h3>
          <button ref={closeRef} type="button" className="btn-secondary" onClick={onClose} style={{ padding: "0.3rem 0.7rem" }}>
            关闭
          </button>
        </div>
        {section("什么时候", card.trigger)}
        {section("谁受影响", card.affected)}
        {section(
          "钱怎么算",
          <ul style={{ margin: 0, paddingLeft: "1.1rem" }}>
            {card.money.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        )}
        {section("举个例子", card.example)}
        <div style={{ marginTop: "0.9rem", fontSize: uiRem(0.82), color: "#fbbf24", lineHeight: 1.6 }}>💡 {card.reminder}</div>
      </div>
    </div>
  );
};
