import React, { useCallback, useEffect, useState } from "react";

export type InlineToastTone = "info" | "success" | "warn" | "error";

export interface InlineToastState {
  seq: number;
  text: string;
  tone: InlineToastTone;
}

export function useInlineToast(durationMs = 4000) {
  const [toast, setToast] = useState<InlineToastState | null>(null);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), durationMs);
    return () => window.clearTimeout(t);
  }, [toast, durationMs]);

  const showToast = useCallback((text: string, tone: InlineToastTone = "info") => {
    setToast({ seq: Date.now() + Math.random(), text, tone });
  }, []);

  const clearToast = useCallback(() => setToast(null), []);

  return { toast, showToast, clearToast };
}

export const InlineToast: React.FC<{
  toast: InlineToastState | null;
  onClose?: () => void;
}> = ({ toast, onClose }) => {
  if (!toast) return null;
  return (
    <div
      className={`player-notify-toast player-notify-toast--${toast.tone}`}
      role={toast.tone === "error" || toast.tone === "warn" ? "alert" : "status"}
      aria-live="polite"
    >
      <span>{toast.text}</span>
      {onClose && (
        <button
          type="button"
          className="player-notify-toast__close"
          onClick={onClose}
          aria-label="关闭提示"
        >
          ✕
        </button>
      )}
    </div>
  );
};
