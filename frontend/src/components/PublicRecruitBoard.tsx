import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { EquippedTagView } from "../types";
import { aiDifficultyLabel } from "../utils/isAiPlayer";
import {
  PlayerTagBadge,
  TagDetailModal,
  toBadgeVisualInput,
  type TagDetailSelection,
} from "./PlayerTagBadge";

export const RECRUIT_TAG_GROUPS = [
  {
    key: "skill",
    label: "水平档位",
    multi: false,
    tags: ["萌新教学", "休闲娱乐", "进阶博弈", "硬核心理战"] as const,
  },
  {
    key: "composition",
    label: "房间构成",
    multi: false,
    tags: ["纯真人局", "缺人补 AI"] as const,
  },
  {
    key: "pace",
    label: "节奏氛围",
    multi: true,
    tags: ["人齐秒开", "爱聊天来", "慢思细算"] as const,
  },
] as const;

export const RECRUIT_TAGS = [
  "萌新教学",
  "休闲娱乐",
  "进阶博弈",
  "硬核心理战",
  "纯真人局",
  "缺人补 AI",
  "人齐秒开",
  "爱聊天来",
  "慢思细算",
] as const;

export const RECRUIT_MAX_TAGS = 5;
export const RECRUIT_MESSAGE_MAX = 24;

export interface PublicRecruitRoomView {
  roomId: string;
  message: string;
  tags: string[];
  publisherName: string;
  publisherEquippedTag: EquippedTagView | null;
  humanCount: number;
  aiCount: number;
  aiDifficulty?: "easy" | "normal" | "hard";
  targetSeats: number;
  missingSeats: number;
  publishedAt: number;
  expiresAt: number;
}

type RecruitFilter = "all" | "casual" | "hardcore" | "pure_human";

const RECRUIT_FILTERS: Array<{ key: RecruitFilter; label: string }> = [
  { key: "all", label: "全部" },
  { key: "casual", label: "新手/休闲" },
  { key: "hardcore", label: "进阶/硬核" },
  { key: "pure_human", label: "纯真人" },
];

function matchesRecruitFilter(room: PublicRecruitRoomView, filter: RecruitFilter): boolean {
  if (filter === "all") return true;
  if (filter === "casual") {
    return room.tags.includes("萌新教学") || room.tags.includes("休闲娱乐");
  }
  if (filter === "hardcore") {
    return room.tags.includes("进阶博弈") || room.tags.includes("硬核心理战");
  }
  return room.aiCount === 0 || room.tags.includes("纯真人局");
}

function formatRemainingMins(expiresAt: number, nowMs: number): string {
  const diff = Math.max(0, expiresAt - nowMs);
  const mins = Math.max(1, Math.ceil(diff / 60_000));
  return `剩 ${mins} 分钟`;
}

export const PublicRecruitBoard: React.FC<{
  rooms: PublicRecruitRoomView[];
  tagImages?: Record<string, number>;
  joiningRoomId?: string | null;
  onJoinRoom: (roomId: string) => void;
  onRefresh: () => void;
}> = ({ rooms, tagImages = {}, joiningRoomId = null, onJoinRoom, onRefresh }) => {
  const [selectedTag, setSelectedTag] = useState<TagDetailSelection | null>(null);
  const [filter, setFilter] = useState<RecruitFilter>("all");
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (rooms.length === 0) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [rooms.length]);

  const filteredRooms = rooms.filter((r) => matchesRecruitFilter(r, filter));

  return (
    <div className="recruit-board">
      <div className="online-panel-head">
        <div className="online-panel-title-wrap">
          <h3 className="online-panel-title">正在招人</h3>
          <span className="online-panel-count">
            {rooms.length > 0 ? `${rooms.length} 桌等开局` : "暂无公开招人房间"}
          </span>
        </div>
        <button
          type="button"
          className="online-refresh-btn"
          onClick={onRefresh}
          title="刷新招人列表"
          aria-label="刷新招人列表"
        >
          ↻ 刷新
        </button>
      </div>

      {rooms.length > 0 && (
        <div className="recruit-filter-bar" role="group" aria-label="按房间风格筛选">
          {RECRUIT_FILTERS.map((item) => (
            <button
              key={item.key}
              type="button"
              className={`recruit-filter-chip${filter === item.key ? " is-active" : ""}`}
              onClick={() => setFilter(item.key)}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}

      {rooms.length === 0 ? (
        <div className="recruit-empty">
          <span aria-hidden="true">📣</span>
          <p>暂时没有挂牌招人的房间</p>
          <small>登录账号并创建房间后，可在等待房发布招人召集令</small>
        </div>
      ) : filteredRooms.length === 0 ? (
        <div className="recruit-filter-empty">
          <p>暂无符合该筛选条件的房间</p>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setFilter("all")}
          >
            查看全部
          </button>
        </div>
      ) : (
        <ul className="recruit-list">
          {filteredRooms.map((room) => {
            const busy = joiningRoomId === room.roomId;
            return (
              <li key={room.roomId} className="recruit-card">
                <div className="recruit-card__top">
                  <div className="recruit-card__publisher">
                    <strong>{room.publisherName}</strong>
                    {room.publisherEquippedTag && (
                      <PlayerTagBadge
                        tag={toBadgeVisualInput(room.publisherEquippedTag)}
                        tagImages={tagImages}
                        size="xs"
                        onClick={() =>
                          setSelectedTag({
                            id: room.publisherEquippedTag!.id,
                            ownerName: room.publisherName,
                            tier: room.publisherEquippedTag!.tier,
                          })
                        }
                      />
                    )}
                    <span className="recruit-room-code">{room.roomId}</span>
                  </div>
                  <span className="recruit-card__ttl">
                    {formatRemainingMins(room.expiresAt, nowMs)}
                  </span>
                </div>

                {room.tags.length > 0 && (
                  <div className="recruit-card__tags">
                    {room.tags.map((t) => (
                      <span key={t} className="recruit-tag-pill">
                        {t}
                      </span>
                    ))}
                  </div>
                )}

                {room.message && (
                  <p className="recruit-card__msg">“{room.message}”</p>
                )}

                <div className="recruit-card__bottom">
                  <div className="recruit-card__seats">
                    <span className="recruit-seat-badge">
                      {room.humanCount}/{room.targetSeats} 人 · 缺 {room.missingSeats} 人
                    </span>
                    <span className="recruit-ai-badge">
                      {room.aiCount > 0
                        ? `含 ${room.aiCount} ${aiDifficultyLabel(room.aiDifficulty)} AI`
                        : "纯真人"}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="btn btn-gold btn-sm"
                    disabled={Boolean(joiningRoomId)}
                    onClick={() => onJoinRoom(room.roomId)}
                  >
                    {busy ? "正在进入…" : "一键加入"}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <TagDetailModal
        selection={selectedTag}
        tagImages={tagImages}
        variant="brief"
        onClose={() => setSelectedTag(null)}
      />
    </div>
  );
};

export const HomeLobbyDrawer: React.FC<{
  open: boolean;
  isDesktop: boolean;
  activeTab: "recruit" | "online";
  recruitCount: number;
  onChangeTab: (tab: "recruit" | "online") => void;
  onToggleOpen: (nextOpen: boolean) => void;
  onGoCreate: () => void;
  recruitContent: React.ReactNode;
  onlineContent: React.ReactNode;
}> = ({
  open,
  isDesktop,
  activeTab,
  recruitCount,
  onChangeTab,
  onToggleOpen,
  onGoCreate,
  recruitContent,
  onlineContent,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onToggleOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onToggleOpen]);

  const node = !open ? (
    <button
      type="button"
      className={`home-recruit-drawer-handle${recruitCount > 0 ? " has-rooms" : ""}`}
      onClick={() => onToggleOpen(true)}
      aria-label="展开招人厅与在线玩家"
      title="展开招人厅与在线玩家"
    >
      <span aria-hidden="true">📣</span>
      <span className="home-recruit-drawer-handle__label">招人厅</span>
      {recruitCount > 0 && (
        <span className="home-recruit-drawer-handle__badge">{recruitCount}</span>
      )}
    </button>
  ) : (
    <>
      {!isDesktop && (
        <div
          className="home-recruit-drawer-backdrop"
          onClick={() => onToggleOpen(false)}
          aria-hidden="true"
        />
      )}
      <aside className="home-recruit-drawer is-open" aria-label="招人厅与在线玩家">
        <div className="home-recruit-drawer-head">
          <div className="home-recruit-drawer-titlebar">
            <strong>大厅招人厅</strong>
            <button
              type="button"
              className="home-recruit-drawer-close"
              onClick={() => onToggleOpen(false)}
              aria-label="收起侧栏"
              title="收起侧栏"
            >
              收起 ›
            </button>
          </div>
          <div className="playhall-right-tabs home-recruit-drawer-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "recruit"}
              className={`playhall-right-tab${activeTab === "recruit" ? " is-active" : ""}`}
              onClick={() => onChangeTab("recruit")}
            >
              <span>📣 正在招人</span>
              {recruitCount > 0 && (
                <span className="playhall-right-tab__count">{recruitCount}</span>
              )}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "online"}
              className={`playhall-right-tab${activeTab === "online" ? " is-active" : ""}`}
              onClick={() => onChangeTab("online")}
            >
              <span>👥 在线玩家</span>
            </button>
          </div>
        </div>

        <div className="home-recruit-drawer-body">
          {activeTab === "recruit" ? recruitContent : onlineContent}
        </div>

        <div className="home-recruit-drawer-foot">
          <button
            type="button"
            className="btn btn-secondary btn-sm home-recruit-drawer-create"
            onClick={onGoCreate}
          >
            自己建一桌 / 输房号加入 →
          </button>
        </div>
      </aside>
    </>
  );

  return createPortal(node, document.body);
};
