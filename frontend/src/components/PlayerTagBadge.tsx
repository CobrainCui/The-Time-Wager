import React, { useEffect, useState } from "react";
import {
  TAG_BY_ID,
  computeFunTagTier,
  nextTierThreshold,
  resolveTagDisplayName,
  tierLabel,
} from "../config/tagCatalog";
import { getTagCustomImageSrc, getTagDefaultImageSrc } from "../utils/gameImageDisplay";
import type { AwardedPlayerTag, EquippedTagView, TagCategory } from "../types";

export interface TagBadgeVisualInput {
  id: string;
  category: TagCategory;
  displayName: string;
  color: string;
  icon: string;
  tier?: 1 | 2 | 3;
  upgraded?: boolean;
}

interface PlayerTagBadgeProps {
  tag: TagBadgeVisualInput;
  tagImages?: Record<string, number>;
  size?: "xs" | "sm" | "md";
  locked?: boolean;
  onClick?: () => void;
  title?: string;
}

export const TagIconArtwork: React.FC<{
  tag: Pick<TagBadgeVisualInput, "id" | "category" | "displayName" | "color" | "icon">;
  tagImages?: Record<string, number>;
  boxSize?: number;
  locked?: boolean;
}> = ({ tag, tagImages, boxSize = 20, locked = false }) => {
  const primarySrc = getTagCustomImageSrc(tag.id, tagImages);
  const defaultSrc = getTagDefaultImageSrc(tag.id);
  const [failedSrcs, setFailedSrcs] = useState<string[]>([]);
  const candidateSrc =
    primarySrc && !failedSrcs.includes(primarySrc)
      ? primarySrc
      : !failedSrcs.includes(defaultSrc)
        ? defaultSrc
        : null;
  const showArtwork = Boolean(candidateSrc);
  const radius = tag.category === "serious" ? Math.max(4, Math.round(boxSize * 0.16)) : Math.round(boxSize * 0.28);

  return (
    <span
      className={locked ? "tag-card-locked" : undefined}
      style={{
        width: boxSize,
        height: boxSize,
        borderRadius: radius,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
        overflow: "hidden",
        background: showArtwork ? "rgba(15, 23, 42, 0.8)" : `${tag.color}22`,
        border: `1px solid ${tag.color}66`,
        fontSize: Math.max(11, Math.round(boxSize * 0.62)),
        lineHeight: 1,
      }}
    >
      {showArtwork && candidateSrc ? (
        <img
          src={candidateSrc}
          alt={tag.displayName}
          style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
          onError={() =>
            setFailedSrcs((prev) => (prev.includes(candidateSrc) ? prev : [...prev, candidateSrc]))
          }
        />
      ) : (
        <span aria-hidden="true">{tag.icon}</span>
      )}
    </span>
  );
};

export const PlayerTagBadge: React.FC<PlayerTagBadgeProps> = ({
  tag,
  tagImages,
  size = "sm",
  locked = false,
  onClick,
  title,
}) => {
  const tierSuffix =
    tag.category === "fun" && tag.tier && tag.tier >= 2 ? `·${tierLabel(tag.tier)}` : "";
  const iconBox = size === "xs" ? 18 : size === "md" ? 26 : 21;
  const fontSize = size === "xs" ? "0.68rem" : size === "md" ? "0.84rem" : "0.74rem";
  const padding = size === "xs" ? "0.12rem 0.42rem" : size === "md" ? "0.28rem 0.65rem" : "0.18rem 0.52rem";

  const shapeClass = tag.category === "serious" ? "tag-badge-serious" : "tag-badge-fun";
  const sharedStyle: React.CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    gap: size === "xs" ? "0.26rem" : "0.36rem",
    padding,
    fontSize,
    fontWeight: 700,
    lineHeight: 1.2,
    color: locked ? "var(--color-text-muted)" : "#f8fafc",
    background: locked
      ? "rgba(15, 23, 42, 0.55)"
      : `linear-gradient(135deg, ${tag.color}2e, rgba(15, 23, 42, 0.88))`,
    border: `1px solid ${locked ? "rgba(148, 163, 184, 0.25)" : `${tag.color}88`}`,
    boxShadow: tag.upgraded ? `0 0 12px ${tag.color}66` : undefined,
    cursor: onClick ? "pointer" : "default",
    whiteSpace: "nowrap",
    maxWidth: "100%",
  };

  const inner = (
    <>
      <TagIconArtwork tag={tag} tagImages={tagImages} boxSize={iconBox} locked={locked} />
      <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
        {tag.displayName}
        {tierSuffix && (
          <span style={{ color: tag.color, marginLeft: "0.18rem", fontWeight: 800 }}>
            {tierSuffix}
          </span>
        )}
      </span>
      {tag.upgraded && (
        <span
          style={{
            fontSize: "0.62rem",
            padding: "0.05rem 0.28rem",
            borderRadius: "4px",
            background: "rgba(250, 204, 21, 0.22)",
            color: "#fde047",
            border: "1px solid rgba(250, 204, 21, 0.45)",
          }}
        >
          升级
        </span>
      )}
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        title={title ?? `查看「${tag.displayName}」称号详情`}
        className={`${shapeClass} ${tag.upgraded ? "tag-upgraded-pulse" : ""}`}
        style={{ ...sharedStyle, transition: "transform 0.14s ease, filter 0.14s ease" }}
      >
        {inner}
      </button>
    );
  }

  return (
    <span
      title={title ?? tag.displayName}
      className={`${shapeClass} ${tag.upgraded ? "tag-upgraded-pulse" : ""}`}
      style={sharedStyle}
    >
      {inner}
    </span>
  );
};

export interface TagDetailSelection {
  id: string;
  ownerName?: string;
  tier?: 1 | 2 | 3;
  awarded?: AwardedPlayerTag;
  accountCount?: number;
}

interface TagDetailModalProps {
  selection: TagDetailSelection | null;
  tagImages?: Record<string, number>;
  variant?: "full" | "brief";
  isEquipped?: boolean;
  equipBusy?: boolean;
  onToggleEquip?: (tagId: string) => void;
  onClose: () => void;
}

export const TagDetailModal: React.FC<TagDetailModalProps> = ({
  selection,
  tagImages,
  variant = "full",
  isEquipped = false,
  equipBusy = false,
  onToggleEquip,
  onClose,
}) => {
  useEffect(() => {
    if (!selection) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      document.body.style.overflow = prevOverflow;
    };
  }, [selection, onClose]);

  if (!selection) return null;
  const def = TAG_BY_ID[selection.id];
  if (!def) return null;

  const count = selection.accountCount ?? 0;
  const tier: 1 | 2 | 3 = selection.awarded
    ? selection.awarded.tier
    : selection.tier
      ? selection.tier
      : def.category === "fun" && count > 0
        ? computeFunTagTier(count)
        : 1;
  const displayName = selection.awarded
    ? selection.awarded.displayName
    : resolveTagDisplayName(def, tier);
  const nextThreshold = def.category === "fun" ? nextTierThreshold(count) : null;
  const isBrief = variant === "brief";
  const unlocked = isBrief || Boolean(selection.awarded) || count > 0;

  return (
    <div
      className="modal-overlay player-auth-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`称号详情：${displayName}`}
      onClick={onClose}
      style={{ zIndex: 1350 }}
    >
      <div
        className="modal-box player-auth-modal"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: isBrief ? "360px" : "460px" }}
      >
        <div className="player-auth-head">
          <div className="player-auth-title-row">
            <span
              style={{
                fontSize: "0.82rem",
                padding: "0.18rem 0.58rem",
                borderRadius: def.category === "serious" ? "5px" : "999px",
                background: `${def.color}24`,
                color: def.color,
                border: `1px solid ${def.color}66`,
                fontWeight: 700,
              }}
            >
              {def.category === "serious" ? "策略称号" : "整活称号"}
            </span>
            {selection.ownerName && (
              <span style={{ fontSize: "0.86rem", color: "var(--color-text-secondary)" }}>
                · {selection.ownerName}
              </span>
            )}
          </div>
          <button
            type="button"
            className="modal-close-btn"
            onClick={onClose}
            aria-label="关闭称号详情"
          >
            ✕
          </button>
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: isBrief ? "0.8rem" : "1rem",
            padding: isBrief ? "0.75rem 0.85rem" : "0.95rem 1rem",
            borderRadius: def.category === "serious" ? "0.65rem" : "1.1rem",
            background: `linear-gradient(135deg, ${def.color}22, rgba(15, 23, 42, 0.72))`,
            border: `1px solid ${def.color}55`,
            marginBottom: "0.85rem",
          }}
        >
          <TagIconArtwork
            tag={{
              id: def.id,
              category: def.category,
              displayName,
              color: def.color,
              icon: def.icon,
            }}
            tagImages={tagImages}
            boxSize={isBrief ? 58 : 88}
            locked={!unlocked}
          />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap" }}>
              <strong style={{ fontSize: isBrief ? "1.05rem" : "1.15rem", color: "#fff" }}>{displayName}</strong>
              {def.category === "fun" && unlocked && (
                <span
                  style={{
                    fontSize: "0.72rem",
                    fontWeight: 700,
                    padding: "0.1rem 0.45rem",
                    borderRadius: "999px",
                    background: `${def.color}30`,
                    color: def.color,
                  }}
                >
                  {tierLabel(tier)}
                </span>
              )}
              {!isBrief && selection.awarded?.upgraded && (
                <span
                  style={{
                    fontSize: "0.72rem",
                    fontWeight: 700,
                    padding: "0.1rem 0.45rem",
                    borderRadius: "6px",
                    background: "rgba(250, 204, 21, 0.22)",
                    color: "#fde047",
                  }}
                >
                  ✨ 本局升级
                </span>
              )}
            </div>
            {!isBrief && selection.accountCount !== undefined && (
              <div style={{ fontSize: "0.78rem", color: "var(--color-text-secondary)", marginTop: "0.3rem" }}>
                {count > 0 ? `累计获得 ${count} 次` : "尚未解锁"}
                {def.category === "fun" && count > 0 && nextThreshold && (
                  <span> · 再拿 {nextThreshold - count} 次升至{nextThreshold === 3 ? "二阶" : "三阶"}</span>
                )}
              </div>
            )}
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "0.65rem", fontSize: "0.86rem" }}>
          <div
            style={{
              padding: "0.7rem 0.82rem",
              borderRadius: "0.6rem",
              background: "rgba(255, 255, 255, 0.04)",
              border: "1px solid rgba(255, 255, 255, 0.08)",
              color: "#f1f5f9",
              lineHeight: 1.55,
            }}
          >
            {selection.awarded?.blurb ?? def.blurb}
          </div>

          {!isBrief && selection.awarded?.evidence && (
            <div
              style={{
                padding: "0.65rem 0.85rem",
                borderRadius: "0.6rem",
                background: "rgba(56, 189, 248, 0.08)",
                border: "1px solid rgba(56, 189, 248, 0.25)",
                color: "#bae6fd",
                fontSize: "0.82rem",
                lineHeight: 1.5,
              }}
            >
              <strong>本局战绩依据：</strong>
              {selection.awarded.evidence}
            </div>
          )}

          <div style={{ fontSize: "0.82rem", color: "var(--color-text-secondary)", lineHeight: 1.5 }}>
            <strong>获得条件：</strong>
            {def.conditionSummary}
          </div>
        </div>

        {!isBrief && (
          <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.55rem", marginTop: "1.1rem" }}>
            {onToggleEquip && count > 0 && (
              <button
                type="button"
                className={`btn btn-sm ${isEquipped ? "btn-secondary" : "btn-primary"}`}
                disabled={equipBusy}
                onClick={() => onToggleEquip(def.id)}
              >
                {equipBusy ? "保存中…" : isEquipped ? "卸下招牌" : "设为招牌"}
              </button>
            )}
            <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>
              关闭
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

export function toBadgeVisualInput(tag: EquippedTagView | AwardedPlayerTag): TagBadgeVisualInput {
  return {
    id: tag.id,
    category: tag.category,
    displayName: tag.displayName,
    color: tag.color,
    icon: tag.icon,
    tier: tag.tier,
    upgraded: "upgraded" in tag ? tag.upgraded : undefined,
  };
}
