import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type {
  OfficialMessageActionType,
  OfficialMessageReaction,
  PlayerOfficialMessage,
} from "../api/officialMessages";

type InboxTab = "all" | "global" | "personal";

function formatShortTime(ts: number): string {
  if (!ts) return "";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getMonth() + 1}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatRemaining(expiresAt: number | null): string | null {
  if (expiresAt == null) return null;
  const diff = expiresAt - Date.now();
  if (diff <= 0) return "即将撤下";
  const mins = Math.ceil(diff / 60_000);
  if (mins < 60) return `约 ${mins} 分钟后撤下`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `约 ${hours} 小时后撤下`;
  const days = Math.floor(hours / 24);
  return `约 ${days} 天后撤下`;
}

function messageBadgeInfo(msg: PlayerOfficialMessage): { label: string; tone: string } {
  if (msg.scope === "room") {
    return {
      label: msg.targetPlayerId ? "📣 主持私信" : "📣 本房主持",
      tone: "room",
    };
  }
  if (msg.kind === "feedback_reply") {
    return { label: "💬 评价回复", tone: "reply" };
  }
  if (msg.scope === "account") {
    return { label: "📩 专属通知", tone: "direct" };
  }
  if (msg.level === "urgent" || msg.kind === "maintenance") {
    return { label: "⚠️ 停服 / 紧急", tone: "urgent" };
  }
  return { label: "📢 官方公告", tone: "global" };
}

function actionButtonLabel(actionType: OfficialMessageActionType): string | null {
  switch (actionType) {
    case "open_feedback":
      return "去评价墙看看 →";
    case "go_play":
      return "去开始对弈 →";
    case "open_exhibition":
      return "去个人展馆 →";
    default:
      return null;
  }
}

export const OfficialInboxTrigger: React.FC<{
  unreadCount: number;
  onClick: () => void;
  variant: "lobby" | "ingame";
}> = ({ unreadCount, onClick, variant }) => {
  const badge = unreadCount > 99 ? "99+" : String(unreadCount);
  return (
    <button
      type="button"
      className={`official-inbox-trigger official-inbox-trigger--${variant}${
        unreadCount > 0 ? " has-unread" : ""
      }`}
      onClick={onClick}
      aria-label={unreadCount > 0 ? `官方消息箱（${unreadCount} 条未读）` : "官方消息箱"}
      title="官方消息箱"
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <rect x="2" y="4" width="20" height="16" rx="2" />
        <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
      </svg>
      {variant === "lobby" && <span className="official-inbox-trigger__label">消息</span>}
      {unreadCount > 0 && <span className="official-inbox-trigger__badge">{badge}</span>}
    </button>
  );
};

/**
 * 顶部紧急横幅的正文：放不下时自动左右滚动（来回），
 * 而不是用省略号把内容永久截断——紧急通知一次性必须能看全。
 * 鼠标悬停暂停，方便读；系统开启「减少动态效果」时自动改为换行显示。
 */
const ScrollingBannerText: React.FC<{ text: string }> = ({ text }) => {
  const viewportRef = useRef<HTMLSpanElement | null>(null);
  const textRef = useRef<HTMLSpanElement | null>(null);
  const [marquee, setMarquee] = useState<{ distance: number; duration: number } | null>(null);

  useEffect(() => {
    const viewport = viewportRef.current;
    const el = textRef.current;
    if (!viewport || !el) return;
    const measure = () => {
      // 文本层是 inline-block（宽度=内容宽度），视口层负责裁剪，
      // 这样 transform 平移的是整行文字，而不是被裁过的盒子。
      const overflow = Math.round(el.getBoundingClientRect().width - viewport.clientWidth);
      if (overflow > 6) {
        const distance = overflow + 4;
        // 约 55px/s 的匀速；超长公告封顶 26 秒，免得等太久
        const duration = Math.max(7, Math.min(26, Math.round((distance + viewport.clientWidth) / 55)));
        setMarquee({ distance, duration });
      } else {
        setMarquee(null);
      }
    };
    measure();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    ro?.observe(viewport);
    window.addEventListener("resize", measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [text]);

  return (
    <span className="official-urgent-banner__text-viewport" ref={viewportRef}>
      <span
        ref={textRef}
        className={`official-urgent-banner__text${marquee ? " is-marquee" : ""}`}
        style={
          marquee
            ? ({
                "--marquee-distance": `-${marquee.distance}px`,
                "--marquee-duration": `${marquee.duration}s`,
              } as React.CSSProperties)
            : undefined
        }
      >
        {text}
      </span>
    </span>
  );
};

export const OfficialUrgentBanner: React.FC<{
  banners: PlayerOfficialMessage[];
  inGame: boolean;
  onAck: (id: string) => void;
  onOpenInbox: () => void;
}> = ({ banners, inGame, onAck, onOpenInbox }) => {
  const [collapsedIds, setCollapsedIds] = useState<Record<string, boolean>>({});
  const [activeIndex, setActiveIndex] = useState(0);

  if (banners.length === 0) return null;
  const safeIndex = Math.min(activeIndex, banners.length - 1);
  const current = banners[safeIndex];
  const collapsed = Boolean(collapsedIds[current.id]);
  const badge = messageBadgeInfo(current);
  const acked = current.myReactions.includes("ack");
  const remaining = formatRemaining(current.expiresAt);

  if (collapsed) {
    return (
      <button
        type="button"
        className={`official-banner-collapsed-pill${
          inGame ? " official-banner-collapsed-pill--ingame" : ""
        }`}
        onClick={() => setCollapsedIds((prev) => ({ ...prev, [current.id]: false }))}
        title="点击展开紧急公告"
      >
        <span>⚠️ {current.title}</span>
        {banners.length > 1 && <em>+{banners.length - 1}</em>}
      </button>
    );
  }

  return (
    <div
      className={`official-urgent-banner${inGame ? " official-urgent-banner--ingame" : ""}`}
      role="region"
      aria-label="官方紧急通知"
    >
      <div className="official-urgent-banner__main">
        <span className={`official-msg-badge official-msg-badge--${badge.tone}`}>
          {badge.label}
        </span>
        <strong className="official-urgent-banner__title">{current.title}</strong>
        <ScrollingBannerText text={current.content} />
        {remaining && <span className="official-urgent-banner__ttl">{remaining}</span>}
      </div>

      <div className="official-urgent-banner__actions">
        {banners.length > 1 && (
          <button
            type="button"
            className="official-banner-btn"
            onClick={() => setActiveIndex((safeIndex + 1) % banners.length)}
            title="切换下一条通知"
          >
            {safeIndex + 1}/{banners.length}
          </button>
        )}
        {current.allowReactions && (
          <button
            type="button"
            className={`official-banner-btn official-banner-btn--ack${acked ? " is-active" : ""}`}
            onClick={() => onAck(current.id)}
          >
            {acked ? "✓ 已收到" : "收到"}
          </button>
        )}
        <button type="button" className="official-banner-btn" onClick={onOpenInbox}>
          详情
        </button>
        <button
          type="button"
          className="official-banner-btn official-banner-btn--collapse"
          onClick={() => setCollapsedIds((prev) => ({ ...prev, [current.id]: true }))}
          aria-label="收起横幅"
          title="暂时收起横幅"
        >
          收起
        </button>
      </div>
    </div>
  );
};

export const OfficialLobbyPopup: React.FC<{
  message: PlayerOfficialMessage | null;
  onDismiss: (id: string) => void;
  onReact: (id: string, reaction: OfficialMessageReaction) => void;
  onAction?: (actionType: OfficialMessageActionType) => void;
}> = ({ message, onDismiss, onReact, onAction }) => {
  useEffect(() => {
    if (!message) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onDismiss(message.id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [message, onDismiss]);

  if (!message) return null;
  const badge = messageBadgeInfo(message);
  const actionLabel = actionButtonLabel(message.actionType);
  const acked = message.myReactions.includes("ack");
  const liked = message.myReactions.includes("like");
  const disliked = message.myReactions.includes("dislike");
  const remaining = formatRemaining(message.expiresAt);

  return createPortal(
    <div
      className="official-popup-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={message.title}
      onClick={() => onDismiss(message.id)}
    >
      <div className="official-popup-card animate-scaleIn" onClick={(e) => e.stopPropagation()}>
        <div className="official-popup-head">
          <span className={`official-msg-badge official-msg-badge--${badge.tone}`}>
            {badge.label}
          </span>
          <time className="official-msg-time">{formatShortTime(message.updatedAt)}</time>
        </div>

        <h2 className="official-popup-title">{message.title}</h2>
        <div className="official-popup-body">{message.content}</div>

        {remaining && <div className="official-popup-ttl">⏳ {remaining}</div>}

        <div className="official-popup-footer">
          {message.allowReactions && (
            <div className="official-react-row">
              <button
                type="button"
                className={`official-react-btn${acked ? " is-active" : ""}`}
                onClick={() => onReact(message.id, "ack")}
              >
                {acked ? "✓ 已收到" : "收到"}
              </button>
              <button
                type="button"
                className={`official-react-btn${liked ? " is-active" : ""}`}
                onClick={() => onReact(message.id, "like")}
              >
                {liked ? "👍 已赞" : "👍 赞一个"}
              </button>
              <button
                type="button"
                className={`official-react-btn official-react-btn--dislike${disliked ? " is-active" : ""}`}
                onClick={() => onReact(message.id, "dislike")}
              >
                {disliked ? "👎 已踩" : "👎 踩"}
              </button>
            </div>
          )}

          <div className="official-popup-primary-actions">
            {actionLabel && onAction && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  onDismiss(message.id);
                  onAction(message.actionType);
                }}
              >
                {actionLabel}
              </button>
            )}
            <button
              type="button"
              className="btn btn-gold btn-sm"
              onClick={() => onDismiss(message.id)}
            >
              我知道了
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};

export const OfficialInboxModal: React.FC<{
  open: boolean;
  messages: PlayerOfficialMessage[];
  inGame: boolean;
  onClose: () => void;
  onMarkRead: (ids: string[]) => void;
  onReact: (id: string, reaction: OfficialMessageReaction) => void;
  onAction?: (actionType: OfficialMessageActionType) => void;
}> = ({ open, messages, inGame, onClose, onMarkRead, onReact, onAction }) => {
  const [tab, setTab] = useState<InboxTab>("all");

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const filtered = useMemo(() => {
    if (tab === "global") return messages.filter((m) => m.scope === "global");
    if (tab === "personal") return messages.filter((m) => m.scope !== "global");
    return messages;
  }, [messages, tab]);

  useEffect(() => {
    if (!open) return;
    const unreadIds = filtered.filter((m) => !m.isRead).map((m) => m.id);
    if (unreadIds.length > 0) {
      onMarkRead(unreadIds);
    }
  }, [open, filtered, onMarkRead]);

  if (!open) return null;

  const globalUnread = messages.filter((m) => m.scope === "global" && !m.isRead && !m.isExpired).length;
  const personalUnread = messages.filter((m) => m.scope !== "global" && !m.isRead && !m.isExpired).length;

  return createPortal(
    <div
      className="official-popup-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="官方消息箱"
      onClick={onClose}
    >
      <div className="official-inbox-modal animate-scaleIn" onClick={(e) => e.stopPropagation()}>
        <div className="official-inbox-header">
          <div>
            <h2>📬 官方消息箱</h2>
            <p>停服通知、版本动态、房间提醒与评价回复都会汇总在这里</p>
          </div>
          <button
            type="button"
            className="official-inbox-close"
            onClick={onClose}
            aria-label="关闭消息箱"
          >
            ✕
          </button>
        </div>

        <div className="official-inbox-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "all"}
            className={`official-inbox-tab${tab === "all" ? " is-active" : ""}`}
            onClick={() => setTab("all")}
          >
            全部 ({messages.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "global"}
            className={`official-inbox-tab${tab === "global" ? " is-active" : ""}`}
            onClick={() => setTab("global")}
          >
            全服公告
            {globalUnread > 0 && <span className="official-inbox-tab-dot" />}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "personal"}
            className={`official-inbox-tab${tab === "personal" ? " is-active" : ""}`}
            onClick={() => setTab("personal")}
          >
            发给我的
            {personalUnread > 0 && <span className="official-inbox-tab-dot" />}
          </button>
        </div>

        <div className="official-inbox-list">
          {filtered.length === 0 ? (
            <div className="official-inbox-empty">
              <span>📭</span>
              <p>暂时没有官方消息</p>
            </div>
          ) : (
            filtered.map((msg) => {
              const badge = messageBadgeInfo(msg);
              const acked = msg.myReactions.includes("ack");
              const liked = msg.myReactions.includes("like");
              const disliked = msg.myReactions.includes("dislike");
              const remaining = !msg.isExpired ? formatRemaining(msg.expiresAt) : "已过期";
              const actionLabel = actionButtonLabel(msg.actionType);
              const disableLobbyNavInGame =
                inGame && (msg.actionType === "go_play" || msg.actionType === "open_exhibition");

              return (
                <article
                  key={msg.id}
                  className={`official-msg-card${msg.level === "urgent" ? " is-urgent" : ""}${
                    msg.isExpired ? " is-expired" : ""
                  }`}
                >
                  <div className="official-msg-card__head">
                    <span className={`official-msg-badge official-msg-badge--${badge.tone}`}>
                      {badge.label}
                    </span>
                    <div className="official-msg-card__meta">
                      {remaining && <span className="official-msg-card__ttl">{remaining}</span>}
                      <time className="official-msg-time">{formatShortTime(msg.updatedAt)}</time>
                    </div>
                  </div>

                  <h3 className="official-msg-card__title">{msg.title}</h3>
                  <p className="official-msg-card__body">{msg.content}</p>

                  {(msg.allowReactions || (actionLabel && !disableLobbyNavInGame)) && (
                    <div className="official-msg-card__footer">
                      {msg.allowReactions ? (
                        <div className="official-react-row">
                          <button
                            type="button"
                            className={`official-react-btn${acked ? " is-active" : ""}`}
                            onClick={() => onReact(msg.id, "ack")}
                          >
                            {acked ? "✓ 已收到" : "收到"}
                          </button>
                          <button
                            type="button"
                            className={`official-react-btn${liked ? " is-active" : ""}`}
                            onClick={() => onReact(msg.id, "like")}
                          >
                            {liked ? "👍 已赞" : "👍 赞一个"}
                          </button>
                          <button
                            type="button"
                            className={`official-react-btn official-react-btn--dislike${disliked ? " is-active" : ""}`}
                            onClick={() => onReact(msg.id, "dislike")}
                          >
                            {disliked ? "👎 已踩" : "👎 踩"}
                          </button>
                        </div>
                      ) : (
                        <span />
                      )}

                      {actionLabel && onAction && !disableLobbyNavInGame && (
                        <button
                          type="button"
                          className="official-msg-action-link"
                          onClick={() => {
                            onClose();
                            onAction(msg.actionType);
                          }}
                        >
                          {actionLabel}
                        </button>
                      )}
                    </div>
                  )}
                </article>
              );
            })
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
