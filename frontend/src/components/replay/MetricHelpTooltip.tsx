import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { uiRem } from "../../utils/typography";

interface Props {
  title: string;
  content: string;
}

export const MetricHelpTooltip: React.FC<Props> = ({ title, content }) => {
  const btnRef = useRef<HTMLButtonElement>(null);
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; placement: "top" | "bottom" }>({
    top: 0,
    left: 0,
    placement: "top",
  });

  const open = hovered || pinned;

  const updatePos = useCallback(() => {
    const el = btnRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const width = Math.min(310, vw - 24);
    const left = Math.max(12 + width / 2, Math.min(vw - 12 - width / 2, rect.left + rect.width / 2));
    const preferTop = rect.top > 180;
    setPos({
      top: preferTop ? rect.top - 8 : rect.bottom + 8,
      left,
      placement: preferTop ? "top" : "bottom",
    });
  }, []);

  useEffect(() => {
    if (!open) return;
    updatePos();
    const onScrollOrResize = () => updatePos();
    window.addEventListener("scroll", onScrollOrResize, true);
    window.addEventListener("resize", onScrollOrResize);
    return () => {
      window.removeEventListener("scroll", onScrollOrResize, true);
      window.removeEventListener("resize", onScrollOrResize);
    };
  }, [open, updatePos]);

  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        verticalAlign: "middle",
        marginLeft: "0.28rem",
      }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <button
        ref={btnRef}
        type="button"
        aria-label={`${title}解释`}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setPinned((v) => !v);
        }}
        onBlur={() => {
          setPinned(false);
          setHovered(false);
        }}
        style={{
          width: "1.05rem",
          height: "1.05rem",
          borderRadius: "9999px",
          border: open ? "1px solid #fbbf24" : "1px solid rgba(148,163,184,0.55)",
          background: open ? "rgba(251,191,36,0.22)" : "rgba(30,41,59,0.85)",
          color: open ? "#fde68a" : "#cbd5e1",
          fontSize: uiRem(0.66),
          fontWeight: 800,
          lineHeight: 1,
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          cursor: "pointer",
          padding: 0,
          flexShrink: 0,
        }}
      >
        ?
      </button>

      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="tooltip"
            style={{
              position: "fixed",
              top: pos.top,
              left: pos.left,
              transform:
                pos.placement === "top" ? "translate(-50%, -100%)" : "translate(-50%, 0)",
              width: "min(310px, calc(100vw - 24px))",
              padding: "0.65rem 0.8rem",
              borderRadius: "0.65rem",
              background: "#0b1220",
              border: "1px solid rgba(251,191,36,0.6)",
              boxShadow: "0 14px 32px rgba(0,0,0,0.8)",
              color: "#e2e8f0",
              fontSize: uiRem(0.74),
              lineHeight: 1.55,
              whiteSpace: "pre-line",
              textAlign: "left",
              zIndex: 9999,
              pointerEvents: "none",
            }}
          >
            <div style={{ fontWeight: 800, color: "#fbbf24", marginBottom: "0.25rem" }}>
              {title}
            </div>
            <div>{content}</div>
          </div>,
          document.body
        )}
    </span>
  );
};
