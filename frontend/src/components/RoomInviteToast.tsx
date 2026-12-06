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
  fromName: string;
  fromIsGuest: boolean;
  fromEquippedTag: EquippedTagView | null;
  expiresAt: number;
}

interface Props {
  invite: IncomingRoomInvite | null;
  tagImages?: Record<string, number>;
  acceptBusy?: boolean;
  onAccept: (invite: IncomingRoomInvite) => void;
  onDecline: (invite: IncomingRoomInvite) => void;
  onExpired: (inviteId: string) => void;
}

export const RoomInviteToast: React.FC<Props> = ({
  invite,
  tagImages = {},
  acceptBusy = false,
  onAccept,
  onDecline,
  onExpired,
}) => {
  const [remainSec, setRemainSec] = useState(0);
  const [selectedTag, setSelectedTag] = useState<TagDetailSelection | null>(null);

  useEffect(() => {
    if (!invite) return;
    const tick = () => {
      const left = Math.ceil((invite.expiresAt - Date.now()) / 1000);
      if (left <= 0) {
        setRemainSec(0);
        onExpired(invite.inviteId);
        return;
      }
      setRemainSec(left);
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [invite, onExpired]);

  if (!invite) return null;

  return (
    <>
      <div className="room-invite-toast" role="alert" aria-live="assertive">
        <div className="room-invite-toast-head">
          <span className="room-invite-toast-kicker">房间邀请</span>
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
        </div>

        <div className="room-invite-toast-actions">
          <button
            type="button"
            className="btn btn-gold btn-sm"
            disabled={acceptBusy}
            onClick={() => onAccept(invite)}
          >
            {acceptBusy ? "加入中…" : "立即加入"}
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={acceptBusy}
            onClick={() => onDecline(invite)}
          >
            婉拒
          </button>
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
