import fs from "fs";
import { writeJsonAtomic } from "../util/atomicJson.js";

export interface CanonicalBeginnerQuestion {
  id: string;
  question: string;
  defaultPriority: number;
  patterns: RegExp[];
}

/**
 * 12 条表达清晰、安全的新手高频标准问题池。
 * 真实玩家首轮提问命中对应主题时累计计数，前端按真实热度自动展示 Top-3，
 * 既能随真实玩家提问动态更新，又避免把错别字/隐私/无关文本直接挂到公共界面。
 */
export const CANONICAL_BEGINNER_QUESTIONS: readonly CanonicalBeginnerQuestion[] = [
  {
    id: "project_types",
    question: "短期、长期、风险三种项目有什么区别？",
    defaultPriority: 1,
    patterns: [/(?:短期|长期|风险).*?(?:区别|不同|怎么选|哪个好|介绍|是什么)/, /三种项目|项目类型|项目区别/],
  },
  {
    id: "energy_reset",
    question: "每轮精力用不完能留到下一轮吗？",
    defaultPriority: 2,
    patterns: [/精力.*?(?:留|保留|重置|清零|下轮|下一轮|用不完|怎么发|多少)/],
  },
  {
    id: "auction_basics",
    question: "拍卖什么时候开？出价会立刻扣钱吗？",
    defaultPriority: 3,
    patterns: [/拍卖|起拍|加价|出价|竞拍|落槌|冻结/],
  },
  {
    id: "over_invest",
    question: "项目投超过上限（投爆）会怎样？",
    defaultPriority: 4,
    patterns: [/上限|投爆|爆掉|超额|超投|惩罚/],
  },
  {
    id: "tied_rank",
    question: "投入一样并列排名怎么分奖励？",
    defaultPriority: 5,
    patterns: [/并列|排名奖|平分|均分|同分|排名怎么算/],
  },
  {
    id: "buff_cards",
    question: "摸鱼传染、点石成金、打火机怎么用？",
    defaultPriority: 6,
    patterns: [/道具|摸鱼|点石成金|打火机|保险|做空|劳逸结合|强买强卖|彩票/],
  },
  {
    id: "coffee_rule",
    question: "咖啡怎么买？锁定前能退吗？",
    defaultPriority: 7,
    patterns: [/咖啡|退订|换精力/],
  },
  {
    id: "long_abandon",
    question: "长期项目没投满或中途不投会怎样？",
    defaultPriority: 8,
    patterns: [/长期.*?(?:放弃|没满|未满|不投|进度|返还|3\s*点|不足)/, /放弃.*长期/],
  },
  {
    id: "era_bonus",
    question: "时代主题卡和时代加成怎么触发？",
    defaultPriority: 9,
    patterns: [/时代卡|时代加成|主题卡|时代.*契合|气候|科技|文化|健康|心理/],
  },
  {
    id: "win_condition",
    question: "这游戏怎么算赢？AI 也是对手吗？",
    defaultPriority: 10,
    patterns: [/怎么赢|获胜|胜利|终局|怎么玩|AI.*对手|AI.*难度/],
  },
  {
    id: "pause_resume",
    question: "对局中途怎么暂停和继续？",
    defaultPriority: 11,
    patterns: [/暂停|继续上次|离线.*暂停|挂机/],
  },
  {
    id: "chat_transfer",
    question: "私信、群聊和转账有什么规则？",
    defaultPriority: 12,
    patterns: [/私信|群聊|转账|结盟/],
  },
];

export const DEFAULT_STARTER_QUESTIONS: readonly string[] = CANONICAL_BEGINNER_QUESTIONS
  .slice()
  .sort((a, b) => a.defaultPriority - b.defaultPriority)
  .slice(0, 3)
  .map((item) => item.question);

const MAX_UNMATCHED_KEYS = 50;

interface RuleAgentFaqFile {
  version: number;
  counts: Record<string, number>;
  unmatchedCounts: Record<string, number>;
  updatedAt: number;
}

let persistPath: string | null = null;
let persistDisabled = false;
let counts: Record<string, number> = {};
let unmatchedCounts: Record<string, number> = {};

function loadFromDisk(): void {
  if (!persistPath || !fs.existsSync(persistPath)) return;
  try {
    const raw = fs.readFileSync(persistPath, "utf-8");
    const parsed = JSON.parse(raw) as Partial<RuleAgentFaqFile> | null;
    if (!parsed || typeof parsed !== "object") return;
    if (parsed.counts && typeof parsed.counts === "object") {
      const validIds = new Set(CANONICAL_BEGINNER_QUESTIONS.map((q) => q.id));
      for (const [k, v] of Object.entries(parsed.counts)) {
        if (validIds.has(k) && typeof v === "number" && Number.isFinite(v) && v >= 0) {
          counts[k] = Math.floor(v);
        }
      }
    }
    if (parsed.unmatchedCounts && typeof parsed.unmatchedCounts === "object") {
      const entries = Object.entries(parsed.unmatchedCounts)
        .filter(([k, v]) => typeof k === "string" && k.length > 0 && typeof v === "number" && v > 0)
        .slice(0, MAX_UNMATCHED_KEYS);
      for (const [k, v] of entries) {
        unmatchedCounts[k] = Math.floor(v);
      }
    }
  } catch (err) {
    persistDisabled = true;
    console.error("[ruleAgentFaq] 读取统计文件失败，已暂停落盘：", err);
  }
}

function flushToDisk(): void {
  if (!persistPath || persistDisabled) return;
  try {
    writeJsonAtomic(persistPath, {
      version: 1,
      counts,
      unmatchedCounts,
      updatedAt: Date.now(),
    } satisfies RuleAgentFaqFile);
  } catch (err) {
    console.error("[ruleAgentFaq] 写入统计文件失败：", err);
  }
}

export function initRuleAgentFaqPersistence(filePath: string): void {
  persistPath = filePath;
  persistDisabled = false;
  counts = {};
  unmatchedCounts = {};
  loadFromDisk();
}

export function resetRuleAgentFaqStoreForTest(): void {
  persistPath = null;
  persistDisabled = false;
  counts = {};
  unmatchedCounts = {};
}

export function matchCanonicalBeginnerQuestion(rawQuestion: string): string | null {
  const q = rawQuestion.trim();
  if (!q) return null;
  for (const item of CANONICAL_BEGINNER_QUESTIONS) {
    if (item.patterns.some((re) => re.test(q))) {
      return item.id;
    }
  }
  return null;
}

function normalizeUnmatchedKey(rawQuestion: string): string | null {
  const cleaned = rawQuestion
    .replace(/[\r\n\u0000-\u001F\u007F-\u009F]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length < 4 || cleaned.length > 40) return null;
  // 过滤明显包含连续长数字（疑似隐私或测试刷屏）的语句
  if (/\d{6,}/.test(cleaned)) return null;
  return cleaned;
}

/**
 * 记录真实玩家的一条有效首轮提问（仅在通过护栏、非打招呼、非无关拒答后调用）。
 * 返回命中的标准主题 ID；未命中主题则仅脱敏记录到 unmatchedCounts（不返回给前端）。
 */
export function recordFirstTurnQuestion(rawQuestion: string): string | null {
  const matchedId = matchCanonicalBeginnerQuestion(rawQuestion);
  if (matchedId) {
    counts[matchedId] = (counts[matchedId] ?? 0) + 1;
    flushToDisk();
    return matchedId;
  }

  const key = normalizeUnmatchedKey(rawQuestion);
  if (key) {
    const existingKeys = Object.keys(unmatchedCounts);
    if (key in unmatchedCounts || existingKeys.length < MAX_UNMATCHED_KEYS) {
      unmatchedCounts[key] = (unmatchedCounts[key] ?? 0) + 1;
      flushToDisk();
    }
  }
  return null;
}

/**
 * 返回当前最常被新玩家首轮问到的 Top-N 标准问题；
 * 未积累足够数据时按 defaultPriority 补齐。
 */
export function getTopStarterQuestions(limit = 3): string[] {
  const safeLimit = Math.max(1, Math.min(CANONICAL_BEGINNER_QUESTIONS.length, Math.floor(limit)));
  return CANONICAL_BEGINNER_QUESTIONS
    .slice()
    .sort((a, b) => {
      const diff = (counts[b.id] ?? 0) - (counts[a.id] ?? 0);
      if (diff !== 0) return diff;
      return a.defaultPriority - b.defaultPriority;
    })
    .slice(0, safeLimit)
    .map((item) => item.question);
}

export function getRuleAgentFaqStatsSnapshot(): {
  counts: Record<string, number>;
  unmatchedCounts: Record<string, number>;
} {
  return {
    counts: { ...counts },
    unmatchedCounts: { ...unmatchedCounts },
  };
}
