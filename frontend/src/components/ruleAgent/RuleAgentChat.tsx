import React, { useCallback, useEffect, useRef, useState } from "react";
import { uiRem } from "../../utils/typography";
import {
  askRuleAgent,
  fetchRuleAgentHealth,
  type RuleAgentGuardKind,
  type RuleAgentTurn,
} from "../../api/ruleAgent";
import { NewChatIcon, RuleAgentIcon } from "../icons/RuleAgentIcon";
import { RuleAgentRichText } from "./RuleAgentRichText";

/**
 * 规则讲解员智能体聊天入口（内嵌自 郑先隽-PBL/GameInstruction）。
 * - rail-dock（大厅 / 教程 / 等待房）：停靠在屏幕最左侧，模拟局中左侧栏位置与视觉，避免新玩家进局后找不到。
 * - embedded-trigger（正式对局）：触发按钮直接放入左侧 PlayerGameHelp 竖栏，面板在竖栏右侧弹出，不遮挡按钮也不与暂停遮罩打架。
 */

const STORAGE_KEY = "ruleAgentChat.v1";
const MAX_STORED_TURNS = 40;

const DEFAULT_STARTER_QUESTIONS = [
  "短期、长期、风险三种项目有什么区别？",
  "每轮精力用不完能留到下一轮吗？",
  "拍卖什么时候开？出价会立刻扣钱吗？",
];

const GUARD_KINDS: RuleAgentGuardKind[] = [
  "crisis",
  "prompt_injection",
  "rule_tampering",
  "pii",
  "off_topic",
  "unsafe_output",
];

/** 护栏命中的小标签：透明告知，不打断对话。 */
const GUARD_LABELS: Partial<Record<RuleAgentGuardKind, string>> = {
  crisis: "安全提示",
  prompt_injection: "边界提示",
  rule_tampering: "边界提示",
  pii: "隐私提示",
  unsafe_output: "安全提示",
};

function isGuardKind(value: unknown): value is RuleAgentGuardKind {
  return typeof value === "string" && (GUARD_KINDS as string[]).includes(value);
}

function sanitizeFollowUps(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const list = value
    .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    .map((item) => item.trim())
    .slice(0, 3);
  return list.length > 0 ? list : undefined;
}

function loadStoredTurns(): RuleAgentTurn[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (m): m is RuleAgentTurn =>
          !!m &&
          (m.role === "user" || m.role === "assistant") &&
          typeof m.content === "string" &&
          m.content.length > 0
      )
      .map((m) => {
        const followUps = sanitizeFollowUps((m as { followUps?: unknown }).followUps);
        const guardrail = isGuardKind((m as { guardrail?: unknown }).guardrail)
          ? (m as { guardrail: RuleAgentGuardKind }).guardrail
          : undefined;
        return {
          role: m.role,
          content: m.content,
          ...(guardrail ? { guardrail } : {}),
          ...(followUps ? { followUps } : {}),
        };
      })
      .slice(-MAX_STORED_TURNS);
  } catch {
    return [];
  }
}

export interface RuleAgentGateState {
  known: boolean;
  enabled: boolean;
  configured: boolean;
  suggestedQuestions: string[];
  refreshHealth: () => Promise<void>;
}

/** 查询规则助手启用开关、配置状态与当前热门 Top-3 新手问题 */
export function useRuleAgentGate(): RuleAgentGateState {
  const [gate, setGate] = useState<{
    known: boolean;
    enabled: boolean;
    configured: boolean;
    suggestedQuestions: string[];
  }>({
    known: false,
    enabled: false,
    configured: false,
    suggestedQuestions: [],
  });

  const refreshHealth = useCallback(async () => {
    const h = await fetchRuleAgentHealth();
    setGate({
      known: true,
      enabled: h.enabled,
      configured: h.configured,
      suggestedQuestions: h.suggestedQuestions,
    });
  }, []);

  useEffect(() => {
    let alive = true;
    void fetchRuleAgentHealth().then((h) => {
      if (!alive) return;
      setGate({
        known: true,
        enabled: h.enabled,
        configured: h.configured,
        suggestedQuestions: h.suggestedQuestions,
      });
    });
    return () => {
      alive = false;
    };
  }, []);

  return { ...gate, refreshHealth };
}

const WELCOME_HINT =
  "你好，我是《光阴对弈》的 AI 规则助手。玩法、项目数值、道具卡、拍卖或暂停规则，直接点下面热门问题或打字问我：";

export interface RuleAgentChatProps {
  /** rail-dock：停靠屏幕最左侧（大厅/教程/等待房）；embedded-trigger：由左侧栏按钮触发弹出（局中） */
  mode?: "rail-dock" | "embedded-trigger";
  /** 可选受控开关状态 */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** 教程引导页开启柔和呼吸光圈，提醒新玩家注意左侧规则助手 */
  highlight?: boolean;
  /** 当前页面是否已有左侧「指南」栏，用于未开启密钥时的提示文案对齐 */
  hasGuideSidebar?: boolean;
}

export const RuleAgentChat: React.FC<RuleAgentChatProps> = ({
  mode = "rail-dock",
  open: controlledOpen,
  onOpenChange,
  highlight = false,
  hasGuideSidebar = false,
}) => {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const open = controlledOpen !== undefined ? controlledOpen : uncontrolledOpen;
  const setOpen = useCallback(
    (next: boolean) => {
      if (controlledOpen === undefined) {
        setUncontrolledOpen(next);
      }
      onOpenChange?.(next);
    },
    [controlledOpen, onOpenChange]
  );

  const [turns, setTurns] = useState<RuleAgentTurn[]>(() => loadStoredTurns());
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const gate = useRuleAgentGate();
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(turns.slice(-MAX_STORED_TURNS)));
    } catch {
      /* 存储失败时静默忽略 */
    }
  }, [turns]);

  // 展开面板时重新拉取一次最新 Top-3 热门问题（不阻塞渲染）
  useEffect(() => {
    if (!open) return;
    void gate.refreshHealth();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Esc 优先收起规则助手，阻止冒泡以免误关背后的教程弹窗
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, setOpen]);

  useEffect(() => {
    if (!open) return;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [turns, open, loading]);

  // 旋转屏幕 / 软键盘 / 拖动窗口改变面板高度后，重新贴到最新一条。
  useEffect(() => {
    if (!open) return;
    const stickToBottom = () => {
      const el = scrollRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    };
    window.addEventListener("resize", stickToBottom);
    window.visualViewport?.addEventListener("resize", stickToBottom);
    return () => {
      window.removeEventListener("resize", stickToBottom);
      window.visualViewport?.removeEventListener("resize", stickToBottom);
    };
  }, [open]);

  const sendQuestion = useCallback(
    async (rawQuestion: string) => {
      const question = rawQuestion.trim();
      if (!question || loading) return;
      const history = turns;
      setTurns((prev) => [...prev, { role: "user", content: question }]);
      setInput("");
      setLoading(true);
      try {
        const res = await askRuleAgent(history, question);
        setTurns((prev) => [
          ...prev,
          {
            role: "assistant",
            content: res.reply,
            ...(res.guardrail ? { guardrail: res.guardrail } : {}),
            ...(res.followUps && res.followUps.length > 0 ? { followUps: res.followUps } : {}),
          },
        ]);
      } catch (e) {
        setTurns((prev) => [
          ...prev,
          {
            role: "assistant",
            content: (e as Error).message || "规则助手暂时无法回答，请稍后再试。",
          },
        ]);
      } finally {
        setLoading(false);
        inputRef.current?.focus();
      }
    },
    [loading, turns]
  );

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && !e.nativeEvent.isComposing) void sendQuestion(input);
  };

  const clearConversation = () => {
    if (loading) return;
    setTurns([]);
    void gate.refreshHealth();
    inputRef.current?.focus();
  };

  // 代码开关关闭（或开关状态未知）时，完全不显示入口
  if (!gate.known || !gate.enabled) return null;

  // 局中模式且处于收起态：按钮在左侧竖栏里，无需额外挂载 DOM
  if (mode === "embedded-trigger" && !open) return null;

  const starterQuestions =
    gate.suggestedQuestions.length > 0 ? gate.suggestedQuestions : DEFAULT_STARTER_QUESTIONS;

  const dockClass =
    mode === "embedded-trigger"
      ? "rule-agent-dock rule-agent-dock--embedded"
      : `rule-agent-dock rule-agent-dock--rail${open ? " rule-agent-dock--rail-open" : ""}`;

  return (
    <div className={dockClass} aria-label="游戏规则助手">
      {open ? (
        <div className="rule-agent-panel">
          <div className="rule-agent-panel-header">
            <div className="rule-agent-panel-title">
              <span className="rule-agent-panel-name">
                <RuleAgentIcon size={17} className="rule-agent-title-icon" />
                <span>规则助手</span>
              </span>
              <span className="rule-agent-panel-sub">只答游戏相关问题 · AI 实时检索规则</span>
            </div>
            <button
              type="button"
              className="rule-agent-new-btn"
              title="开启新的对话"
              aria-label="开启新的对话"
              onClick={clearConversation}
              disabled={loading || turns.length === 0}
            >
              <NewChatIcon size={14} />
              <span>新对话</span>
            </button>
            <button
              type="button"
              className="rule-agent-icon-btn"
              title="收起"
              aria-label="收起规则助手"
              onClick={() => setOpen(false)}
            >
              ✕
            </button>
          </div>

          <div className="rule-agent-panel-body" ref={scrollRef}>
            {turns.length === 0 && (
              <div className="rule-agent-starter-wrap">
                <div className="rule-agent-bubble rule-agent-bubble--assistant">
                  {WELCOME_HINT}
                </div>
                <div className="rule-agent-quick-chips" aria-label="热门新手提问">
                  {starterQuestions.map((q) => (
                    <button
                      key={q}
                      type="button"
                      className="rule-agent-quick-chip"
                      onClick={() => void sendQuestion(q)}
                      disabled={loading}
                    >
                      <span className="rule-agent-quick-chip-arrow" aria-hidden>↗</span>
                      <span>{q}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {turns.map((m, i) => {
              const guardLabel =
                m.role === "assistant" && m.guardrail ? GUARD_LABELS[m.guardrail] : "";
              return (
                <div
                  key={i}
                  className={
                    m.role === "assistant"
                      ? "rule-agent-turn-group rule-agent-turn-group--assistant"
                      : "rule-agent-turn-group rule-agent-turn-group--user"
                  }
                >
                  <div
                    className={`rule-agent-bubble ${
                      m.role === "user"
                        ? "rule-agent-bubble--user"
                        : "rule-agent-bubble--assistant"
                    }${guardLabel ? " rule-agent-bubble--guard" : ""}`}
                  >
                    {guardLabel && <span className="rule-agent-guard-tag">{guardLabel}</span>}
                    {m.role === "assistant" ? (
                      <RuleAgentRichText text={m.content} />
                    ) : (
                      m.content
                    )}
                  </div>
                  {m.role === "assistant" && m.followUps && m.followUps.length > 0 && (
                    <div className="rule-agent-quick-chips" aria-label="快捷追问">
                      {m.followUps.map((q) => (
                        <button
                          key={q}
                          type="button"
                          className="rule-agent-quick-chip"
                          onClick={() => void sendQuestion(q)}
                          disabled={loading}
                        >
                          <span className="rule-agent-quick-chip-arrow" aria-hidden>↗</span>
                          <span>{q}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}

            {loading && (
              <div className="rule-agent-bubble rule-agent-bubble--assistant rule-agent-bubble--typing">
                <span
                  className="animate-spin"
                  style={{ display: "inline-block", marginRight: "0.35rem" }}
                >
                  ⟳
                </span>
                规则助手正在翻阅规则…
              </div>
            )}

            {!gate.configured && (
              <div className="rule-agent-hint">
                {hasGuideSidebar
                  ? "规则助手暂未开启，可先查看左侧「指南」。"
                  : "规则助手暂未开启，可先查看「玩法教程」，进局后也可在左侧看「指南」。"}
              </div>
            )}
          </div>

          <div className="rule-agent-panel-composer">
            <input
              ref={inputRef}
              className="rule-agent-input"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={loading ? "助手思考中…" : "问问没看懂的规则~"}
              aria-label="向规则助手提问"
              maxLength={500}
              disabled={loading}
              style={{ fontSize: uiRem(0.82) }}
            />
            <button
              type="button"
              className="rule-agent-send-btn"
              onClick={() => void sendQuestion(input)}
              disabled={loading || !input.trim()}
              aria-label="发送"
            >
              {loading ? "…" : "发送"}
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          className={`rule-agent-rail-trigger${
            highlight ? " rule-agent-rail-trigger--highlight" : ""
          }`}
          onClick={() => setOpen(true)}
          title="打开 AI 规则助手"
          aria-label="打开规则助手"
        >
          <span className="rule-agent-rail-icon" aria-hidden>
            <RuleAgentIcon size={22} />
          </span>
          <span className="rule-agent-rail-text">规则助手</span>
        </button>
      )}
    </div>
  );
};
