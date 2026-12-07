import { useEffect, useRef, useState } from "react";
import "./AdminHomeHeader.css";

export type AdminHomeNavTarget = "sessions" | "accounts" | "feedback" | "messages" | "lab" | "images";

interface DailyNavItem {
  target: Exclude<AdminHomeNavTarget, "lab" | "images">;
  label: string;
  title: string;
}

interface ToolsMenuItem {
  target: Extract<AdminHomeNavTarget, "images">;
  icon: string;
  label: string;
  desc: string;
}

const DAILY_NAV_ITEMS: DailyNavItem[] = [
  { target: "sessions", label: "历史场次", title: "查看已结束对局、回放、榜单审核与数据导出" },
  { target: "accounts", label: "用户与账号", title: "查看访客漏斗、注册数据统计与玩家账号管理" },
  { target: "feedback", label: "评价与反馈", title: "查看玩家评分评价并处理局中问题反馈" },
  { target: "messages", label: "官方消息", title: "发布全服公告、房间通知与定向私信" },
];

const TOOLS_MENU_ITEMS: ToolsMenuItem[] = [
  { target: "images", icon: "🖼️", label: "图片资源管理", desc: "替换时代、卡牌、项目、画像与徽章配图" },
];

interface AdminHomeHeaderProps {
  activeRoomCount: number;
  onNavigate: (target: AdminHomeNavTarget) => void;
  onLogout: () => void;
}

/** 管理控制台首页顶栏：按使用频率分层排列日常运营入口、独立实验入口、低频工具下拉与退出按钮。 */
export function AdminHomeHeader({ activeRoomCount, onNavigate, onLogout }: AdminHomeHeaderProps) {
  const [toolsOpen, setToolsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!toolsOpen) return;

    const handleMouseDown = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setToolsOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setToolsOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [toolsOpen]);

  return (
    <header className="admin-home-header">
      <div className="admin-home-header__brand">
        <h1 className="admin-home-header__title">管理控制台</h1>
        <p className="admin-home-header__status">
          <span className={`admin-home-header__dot${activeRoomCount > 0 ? " is-active" : ""}`} aria-hidden="true" />
          当前活跃房间 ({activeRoomCount})
        </p>
      </div>

      <nav className="admin-home-header__nav" aria-label="管理控制台导航">
        <div className="admin-home-nav-group">
          {DAILY_NAV_ITEMS.map((item) => (
            <button
              key={item.target}
              type="button"
              className="admin-home-nav-item"
              title={item.title}
              onClick={() => onNavigate(item.target)}
            >
              {item.label}
            </button>
          ))}
        </div>

        <span className="admin-home-nav-divider" aria-hidden="true" />

        <div className="admin-home-nav-tools">
          <button
            type="button"
            className="admin-home-nav-lab"
            title="批量跑 AI 对战实验与模型对比"
            onClick={() => onNavigate("lab")}
          >
            🧪 6AI 实验室
          </button>

          <div className="admin-home-dropdown" ref={dropdownRef}>
            <button
              ref={triggerRef}
              type="button"
              className={`admin-home-dropdown__trigger${toolsOpen ? " is-open" : ""}`}
              aria-haspopup="menu"
              aria-expanded={toolsOpen}
              onClick={() => setToolsOpen((prev) => !prev)}
            >
              工具与配置
              <span className="admin-home-dropdown__chevron" aria-hidden="true">
                ▾
              </span>
            </button>

            {toolsOpen && (
              <div className="admin-home-dropdown__menu" role="menu">
                {TOOLS_MENU_ITEMS.map((item) => (
                  <button
                    key={item.target}
                    type="button"
                    role="menuitem"
                    className="admin-home-dropdown__item"
                    onClick={() => {
                      setToolsOpen(false);
                      onNavigate(item.target);
                    }}
                  >
                    <span className="admin-home-dropdown__item-icon" aria-hidden="true">
                      {item.icon}
                    </span>
                    <div>
                      <div className="admin-home-dropdown__item-title">{item.label}</div>
                      <div className="admin-home-dropdown__item-desc">{item.desc}</div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        <span className="admin-home-nav-divider" aria-hidden="true" />

        <button type="button" className="admin-home-nav-logout" onClick={onLogout}>
          退出登录
        </button>
      </nav>
    </header>
  );
}
