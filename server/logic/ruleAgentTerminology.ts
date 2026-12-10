/**
 * 规则助手「出口兜底」术语表。
 *
 * 背景：知识库（server/gameInstruction/*.md）来自实现文档，里面夹带了大量代码字段
 * （maxEnergy、overInvestPenalty、buff_insurance……）。知识库本体的去代码化需要产品方
 * 审稿后再改（草稿见 docs/待审/规则助手字段中文化.md）；这里先做回复发出前的兜底：
 *   - 按词表把漏网的代码字段改写成玩家能读的中文；
 *   - 去掉 markdown 代码块与行内反引号（玩家端不渲染代码）；
 *   - 词表之外的疑似代码只记日志，不改写（避免误伤正常英文）。
 */

/** 代码字段 → 玩家能读的中文。长词优先替换，避免 energy 抢先吃掉 maxEnergy。 */
export const RULE_AGENT_TERM_REPLACEMENTS: ReadonlyArray<readonly [string, string]> = [
  // ---- 项目与结算 ----
  ["overInvestPenalty", "超额投资罚（按累计投入排名扣钱）"],
  ["maxEnergy", "投入上限"],
  ["rankRewards", "排名奖"],
  ["riskGains", "风险收益"],
  ["insurancePayout", "保险赔付"],
  ["applyGoldMultiplier", "点石成金加成"],
  ["eraBonusApplicable", "时代加成适用"],
  ["eraBonus", "时代加成"],
  ["eraSequence", "时代卡抽取顺序"],
  ["eraPool", "时代加成奖池"],
  ["baseBeforeGold", "点石成金前的基础回报"],
  ["rankBeforeGold", "点石成金前的排名奖"],
  ["eraBeforeGold", "点石成金前的时代加成"],
  ["isExploded", "投爆"],
  ["isCompleted", "达到上限"],
  ["settleOneProject", "单个项目结算"],
  ["settlePhase", "结算"],
  ["applyInvestments", "投入结算"],
  ["revertInvestments", "退回投入"],
  ["reopenSubmittedInvestment", "重新打开已提交的投入"],
  ["totalEnergyConsumed", "累计消耗精力"],
  ["investedShortEnergy", "短期项目累计精力"],
  ["investedLongEnergy", "长期项目累计精力"],
  ["investedRiskEnergy", "风险项目累计精力"],
  ["spendableEnergy", "可用精力"],
  ["playersRequiringAction", "需要操作的玩家"],
  ["startingWealth", "开局财富"],
  // ---- 轮次与阶段 ----
  ["currentEra", "当前时代"],
  ["roundInEra", "时代内轮次"],
  ["globalRound", "全局回合"],
  ["ERA_INTRO", "时代介绍阶段"],
  ["INVESTMENT", "投资阶段"],
  ["AUCTION", "拍卖阶段"],
  ["SETTLEMENT", "结算阶段"],
  ["COMMUNITY_NAMING", "社区命名阶段"],
  ["GAME_OVER", "对局结束"],
  ["ROOM_WAITING", "等待房"],
  // ---- 道具卡 id ----
  ["buff_insurance", "保险"],
  ["buff_gold", "点石成金"],
  ["buff_slack", "摸鱼传染"],
  ["buff_force_buy", "强买强卖"],
  ["buff_work_rest", "劳逸结合"],
  ["buff_short", "项目做空"],
  ["buff_lighter", "打火机"],
  ["buff_lottery", "彩票"],
  ["buff_spirit", "旧版「精神」卡"],
  ["buff_rebound", "旧版「反弹」卡"],
  // ---- 人格维度 ----
  ["resourceConversion", "资源转化"],
  ["socialConnection", "社交连接"],
  ["ruleIntervention", "规则干预"],
  ["longTermism", "长期倾向"],
  ["shortTermism", "短期倾向"],
  ["riskTaking", "风险偏好"],
  // ---- 知识库文件名 ----
  ["rules_special_details.md", "「规则细节」资料"],
  ["data_persona_genes.md", "「人格数据」资料"],
  ["data_numeric_config.md", "「数值常量」资料"],
  ["data_eras_bonuses.md", "「时代卡数据」资料"],
  ["data_buff_cards.md", "「道具卡数据」资料"],
  ["data_projects.md", "「项目卡数据」资料"],
  ["rules_framework.md", "「规则框架」资料"],
  ["game_skills.md", "「玩法总览」资料"],
  ["rule_skill.md", "「讲解方法」资料"],
  ["agent.md", "「讲解设定」资料"],
  // ---- 存档 / 数据文件 ----
  ["community_leaderboard.json", "社区财富榜存档"],
  ["session_archive.json", "对局存档"],
  ["sessionTelemetry", "行为数据"],
];

/** 代码字段统一替换一次；可在同一条回复里反复命中。 */
export function replaceRuleAgentTerms(text: string): string {
  let out = text;
  const entries = [...RULE_AGENT_TERM_REPLACEMENTS].sort((a, b) => b[0].length - a[0].length);
  for (const [code, label] of entries) {
    if (!out.includes(code)) continue;
    out = out.split(code).join(label);
  }
  return out;
}

/** 去掉 markdown 代码块与行内反引号，保留正文内容。 */
export function stripRuleAgentCodeMarkup(text: string): string {
  return text
    .replace(/```[a-zA-Z0-9_-]*\n?([\s\S]*?)```/g, (_m, code: string) => code.trim())
    .replace(/`([^`\n]+)`/g, "$1");
}

/** 疑似代码字段：驼峰（maxEnergy）或下划线（buff_insurance）。 */
const CODE_LIKE_RE = /\b[a-z][a-z0-9]*(?:[A-Z][a-zA-Z0-9]*)+\b|\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g;

/** 找出仍然像代码的词（小写开头驼峰 / 下划线标识符）。 */
export function findCodeLikeTerms(text: string): string[] {
  const matches = text.match(CODE_LIKE_RE) ?? [];
  return [...new Set(matches)];
}

export interface HumanizeRuleAgentOptions {
  /** 词表之外的代码词回调；默认只打日志，不改写。 */
  onCodeLike?: (tokens: string[]) => void;
}

/**
 * 规则助手回复的出口统一步骤：去代码标记 → 词表替换 → 记录漏网代码词。
 * 返回可直接展示给玩家的纯文本。
 */
export function humanizeRuleAgentReply(
  text: string,
  options: HumanizeRuleAgentOptions = {}
): string {
  const withoutMarkup = stripRuleAgentCodeMarkup(text);
  const replaced = replaceRuleAgentTerms(withoutMarkup);
  const leftovers = findCodeLikeTerms(replaced);
  if (leftovers.length > 0) {
    if (options.onCodeLike) options.onCodeLike(leftovers);
    else {
      console.warn(`[ruleAgent] 回复仍含疑似代码字段（已记录，未改写）：${leftovers.join("、")}`);
    }
  }
  return replaced;
}
