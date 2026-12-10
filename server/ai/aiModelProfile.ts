/**
 * 模型「换过去会有什么不同」的说明文案。
 *
 * 目标：房主/管理员在换模型时，不只知道「能连上」，还知道
 * 速度、擅长方向、与当前模型的差异，避免为了修报错误换一个不适合的模型。
 *
 * 速度只写相对档位（极速/快/中等/偏慢），实测毫秒数由健康检查实时给出，
 * 避免把某次测量结果写死成产品文案。
 */

export type ModelSpeedTier = "极速" | "快" | "中等" | "偏慢";

export interface AiModelProfile {
  model: string;
  label: string;
  vendor: string;
  speed: ModelSpeedTier;
  /** 一句话擅长方向 */
  strength: string;
  /** 与主流阵容相比的代价/差异 */
  tradeoff: string;
  /** 适合放在哪个环节 */
  bestFor: string;
}

const PROFILES: AiModelProfile[] = [
  {
    model: "deepseek-ai/DeepSeek-V4.1-Flash",
    label: "DeepSeek-V4.1-Flash",
    vendor: "深度求索",
    speed: "极速",
    strength: "推理链完整、中文策略表达稳，综合最均衡",
    tradeoff: "几乎是默认首选；思考链偏长时会多花 1–2 秒",
    bestFor: "全阶段默认",
  },
  {
    model: "deepseek-ai/DeepSeek-V4-Pro",
    label: "DeepSeek-V4-Pro",
    vendor: "深度求索",
    speed: "偏慢",
    strength: "复杂博弈、长期规划、反事实推演最强",
    tradeoff: "单步明显更慢，一轮 5 个 AI 会拉长对局节奏",
    bestFor: "投资/竞拍等重决策阶段",
  },
  {
    model: "Qwen/Qwen3.8-27B",
    label: "Qwen3.8-27B",
    vendor: "阿里通义千问",
    speed: "快",
    strength: "中文语感自然，谈判与社交发言更像真人",
    tradeoff: "长链数值推算不如 DeepSeek 稳，偶尔要重试",
    bestFor: "私聊、拉票、社交环节",
  },
  {
    model: "Qwen/Qwen3.6-35B-A3B",
    label: "Qwen3.6-35B-A3B",
    vendor: "阿里通义千问",
    speed: "极速",
    strength: "MoE 高效版，响应快、成本低、中文流畅",
    tradeoff: "深推理弱一些，复杂局面容易给出保守方案",
    bestFor: "快节奏发言、补充位",
  },
  {
    model: "zai-org/GLM-5.3",
    label: "GLM-5.3",
    vendor: "智谱",
    speed: "偏慢",
    strength: "长上下文与深思考强，逻辑自洽性好",
    tradeoff: "速度偏慢，容易拖慢阶段推进",
    bestFor: "复盘、长篇分析",
  },
  {
    model: "zai-org/GLM-5.2",
    label: "GLM-5.2",
    vendor: "智谱",
    speed: "中等",
    strength: "稳健保守，很少输出格式错误",
    tradeoff: "风格偏谨慎，进攻性不如 Kimi/LongCat",
    bestFor: "稳健型对手位",
  },
  {
    model: "moonshotai/Kimi-K2.7-Code",
    label: "Kimi-K2.7-Code",
    vendor: "月之暗面",
    speed: "中等",
    strength: "结构化输出最可靠，JSON 极少坏格式",
    tradeoff: "偏工程化，角色扮演的个性没那么强",
    bestFor: "需要严格 JSON 的决策位",
  },
  {
    model: "Pro/moonshotai/Kimi-K2.6",
    label: "Kimi-K2.6",
    vendor: "月之暗面",
    speed: "中等",
    strength: "长文与角色扮演稳，情绪化台词自然",
    tradeoff: "输出偏长，token 消耗略高",
    bestFor: "话多的社交型 AI",
  },
  {
    model: "meituan-longcat/LongCat-2.0",
    label: "LongCat-2.0",
    vendor: "美团龙猫",
    speed: "中等",
    strength: "推理与规划兼顾，愿意主动出价/结盟",
    tradeoff: "比极速档慢约 1–2 秒/次，超长上下文略弱",
    bestFor: "投资与竞拍",
  },
  {
    model: "inclusionAI/Ling-flash-2.0",
    label: "Ling-flash-2.0",
    vendor: "蚂蚁百灵",
    speed: "极速",
    strength: "轻量高速，短决策几乎秒回",
    tradeoff: "深推理最弱，复杂谈判容易给模板化回答",
    bestFor: "补齐人数、快节奏局",
  },
  {
    model: "tencent/Hy4-preview",
    label: "Hy4-preview（已下架）",
    vendor: "腾讯混元",
    speed: "中等",
    strength: "已于 2026-12 被硅基流动停用（403 Model disabled）",
    tradeoff: "不可用；这是第 5 号座位开局失败的原始原因",
    bestFor: "仅历史记录",
  },
];

const BY_MODEL = new Map(PROFILES.map((p) => [p.model, p]));

export function describeModel(model: string): AiModelProfile {
  const key = (model ?? "").trim();
  const found = BY_MODEL.get(key);
  if (found) return found;
  return {
    model: key,
    label: key || "未配置模型",
    vendor: "未知厂商",
    speed: "中等",
    strength: "未收录该模型的说明",
    tradeoff: "与默认阵容的差异未知，建议先看健康检查里的实测延迟",
    bestFor: "按需",
  };
}

/** 「换过去会有什么不同」一句话：保留原模型与新模型两边的特点，便于对比。 */
export function describeModelSwap(fromModel: string, toModel: string): string {
  const from = describeModel(fromModel);
  const to = describeModel(toModel);
  return `${to.label}（${to.vendor} · ${to.speed}）：${to.strength}。换成它之后：${to.tradeoff}`;
}

export function modelSpeedLabel(model: string): ModelSpeedTier {
  return describeModel(model).speed;
}

export function listModelProfiles(): AiModelProfile[] {
  return PROFILES.slice();
}
