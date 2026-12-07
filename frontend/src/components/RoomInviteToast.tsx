import React, { useEffect, useState } from "react";
import type { EquippedTagView } from "../types";
import {
  PlayerTagBadge,
  TagDetailModal,
  toBadgeVisualInput,
  type TagDetailSelection,
} from "./PlayerTagBadge";

export interface IncomingRoomInvite {
  inviteId: string;
  roomId: string;
  fromPresenceId?: string;
  fromName: string;
  fromIsGuest: boolean;
  fromEquippedTag: EquippedTagView | null;
  humanCount?: number;
  aiCount?: number;
  targetSeats?: number;
  recruitMessage?: string;
  recruitTags?: string[];
  expiresAt: number;
}

interface Props {
  invites: IncomingRoomInvite[];
  currentRoomId?: string;
  tagImages?: Record<string, number>;
  acceptBusy?: boolean;
  onAccept: (invite: IncomingRoomInvite) => void;
  onDecline: (invite: IncomingRoomInvite) => void;
  onBlockSender: (invite: IncomingRoomInvite) => void;
  onExpired: (inviteId: string) => void;
}

export const RoomInviteToast: React.FC<Props> = ({
  invites,
  currentRoomId,
  tagImages = {},
  acceptBusy = false,
  onAccept,
  onDecline,
  onBlockSender,
  onExpired,
}) => {
  const [activeIndex, setActiveIndex] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [selectedTag, setSelectedTag] = useState<TagDetailSelection | null>(null);

  useEffect(() => {
    if (activeIndex >= invites.length && invites.length > 0) {
      setActiveIndex(invites.length - 1);
    }
  }, [activeIndex, invites.length]);

  useEffect(() => {
    if (invites.length === 0) return;
    const tick = () => {
      const now = Date.now();
      setNowMs(now);
      for (const inv of invites) {
        if (inv.expiresAt <= now) {
          onExpired(inv.inviteId);
        }
      }
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [invites, onExpired]);

  if (invites.length === 0) return null;

  const safeIdx = Math.min(activeIndex, invites.length - 1);
  const invite = invites[safeIdx];
  const remainSec = Math.max(0, Math.ceil((invite.expiresAt - nowMs) / 1000));
  const totalSeats = invite.targetSeats ?? 6;
  const humanCount = invite.humanCount ?? 1;
  const aiCount = invite.aiCount ?? 0;
  const currentSeated = humanCount + aiCount;
  const switchingRoom = Boolean(currentRoomId && currentRoomId !== invite.roomId);

  return (
    <>
      <div className="room-invite-toast" role="alert" aria-live="assertive">
        <div className="room-invite-toast-head">
          <div className="room-invite-toast-title-row">
            <span className="room-invite-toast-kicker">
              {invite.recruitMessage || (invite.recruitTags && invite.recruitTags.length > 0)
                ? "📣 招人召集邀请"
                : "房间邀请"}
            </span>
            {invites.length > 1 && (
              <div className="room-invite-toast-pager">
                <button
                  type="button"
                  aria-label="上一条邀请"
                  disabled={safeIdx <= 0 || acceptBusy}
                  onClick={() => setActiveIndex((i) => Math.max(0, i - 1))}
                >
                  ‹
                </button>
                <span>
                  {safeIdx + 1}/{invites.length}
                </span>
                <button
                  type="button"
                  aria-label="下一条邀请"
                  disabled={safeIdx >= invites.length - 1 || acceptBusy}
                  onClick={() => setActiveIndex((i) => Math.min(invites.length - 1, i + 1))}
                >
                  ›
                </button>
              </div>
            )}
          </div>
          <span className="room-invite-toast-ttl">{remainSec}s</span>
        </div>

        <div className="room-invite-toast-body">
          <div className="room-invite-toast-sender">
            <strong>{invite.fromName}</strong>
            <span
              className={`online-role-badge ${
                invite.fromIsGuest ? "is-guest" : "is-account"
              }`}
            >
              {invite.fromIsGuest ? "游客" : "已登录"}
            </span>
            {invite.fromEquippedTag && (
              <PlayerTagBadge
                tag={toBadgeVisualInput(invite.fromEquippedTag)}
                tagImages={tagImages}
                size="xs"
                onClick={() =>
                  setSelectedTag({
                    id: invite.fromEquippedTag!.id,
                    ownerName: invite.fromName,
                    tier: invite.fromEquippedTag!.tier,
                  })
                }
              />
            )}
          </div>
          <div className="room-invite-toast-room">
            邀你加入房间 <code>{invite.roomId}</code>
          </div>
          <div className="room-invite-toast-meta">
            <span>
              当前 {currentSeated}/{totalSeats} 人 · {humanCount} 真人
              {aiCount > 0 ? ` + ${aiCount} AI` : ""}
            </span>
          </div>
          {(invite.recruitMessage || (invite.recruitTags && invite.recruitTags.length > 0)) && (
            <div className="room-invite-recruit-note">
              {invite.recruitTags && invite.recruitTags.length > 0 && (
                <span className="room-invite-recruit-tags">
                  {invite.recruitTags.join(" · ")}
                </span>
              )}
              {invite.recruitMessage && <span>“{invite.recruitMessage}”</span>}
            </div>
          )}
          {switchingRoom && (
            <div className="room-invite-toast-warn">
              接受将退出当前房间 {currentRoomId}
            </div>
          )}
        </div>

        <div className="room-invite-toast-actions">
          <button
            type="button"
            className="room-invite-block-btn"
            disabled={acceptBusy}
            onClick={() => onBlockSender(invite)}
          >
            暂不收 TA 邀请
          </button>
          <div className="room-invite-toast-actions-right">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={acceptBusy}
              onClick={() => onDecline(invite)}
            >
              婉拒
            </button>
            <button
              type="button"
              className="btn btn-gold btn-sm"
              disabled={acceptBusy}
              onClick={() => onAccept(invite)}
            >
              {acceptBusy ? "加入中…" : "立即加入"}
            </button>
          </div>
        </div>
      </div>

      <TagDetailModal
        selection={selectedTag}
        tagImages={tagImages}
        variant="brief"
        onClose={() => setSelectedTag(null)}
      />
    </>
  );
};
