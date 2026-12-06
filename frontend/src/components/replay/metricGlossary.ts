export interface MetricGlossaryEntry {
  term: string;
  explanation: string;
}

export const METRIC_GLOSSARY: Record<string, MetricGlossaryEntry> = {
  totalWealth: {
    term: "社区总财富",
    explanation: "大白话：全桌所有玩家在游戏结束时的财富加起来一共有多少，越高说明大家合作越共赢、没互相拖垮。",
  },
  wealthRange: {
    term: "贫富极差",
    explanation: "大白话：第一名比最后一名多多少钱（最高财富减最低财富）。数字越大，说明本局拉开的差距越悬殊。",
  },
  giniNonNegative: {
    term: "基尼系数 (非负口径)",
    explanation: "大白话：衡量全桌贫富分化程度，范围 0~1。越接近 0 表示大家财富差不多；越接近 1 表示少数人赢走了大部分钱。（负资产按 0 折算，避免失真）",
  },
  wealthCv: {
    term: "变异系数 (CV)",
    explanation: "大白话：贫富波动相对于平均财富的大小。它和基尼系数类似，用来看玩家之间的财富分散程度。",
  },
  transferReciprocity: {
    term: "转账互惠率",
    explanation: "大白话：你转给我之后，我也给你回转的比例（0~100%）。越高说明大家不是单方面吸血，而是有来有往的真合作。",
  },
  transferReturnRate: {
    term: "转账回报率",
    explanation: "大白话：这名玩家主动给别人转出资金后，对方后来也给他回转的比例。高回报代表他找对了合作搭档。",
  },
  longShare: {
    term: "长期占比",
    explanation: "大白话：这名玩家把精力投进「长期项目」的比例。比例越高越有耐心、重长线配合；越低越偏爱短平快或搏一把。",
  },
  shortShare: {
    term: "短期占比",
    explanation: "大白话：投进「短期项目」的精力比例，追求当轮马上见效的稳健收益。",
  },
  riskShare: {
    term: "风险占比",
    explanation: "大白话：投进「风险项目」的精力比例。高风险可能赚大钱也可能投爆血亏。",
  },
  predictionTau: {
    term: "Kendall τ (排序准度)",
    explanation: "大白话：看人准不准的指标，范围 -1 到 +1。\n+1 表示把 6 个人从第一到第六名全猜对；\n0 相当于纯瞎蒙；\n负数说明猜反了。",
  },
  predictionMae: {
    term: "名次 MAE (平均误差)",
    explanation: "大白话：猜的名次平均每个人差了几名。比如真实第 1 猜成第 3 就差 2 名。数字越小说明猜得越准，0 是满分。",
  },
  socialRank: {
    term: "社交评级 (A–E)",
    explanation: "大白话：融合群聊、自建小群、私信、转账协作与言行一致度自动/人工评出的社交表现：A 核心协作枢纽，B 良好沟通协作，C 普通中性（零发言不送分），D 爱施压操纵，E 恶意欺骗或攻击。",
  },
  outDegree: {
    term: "出度 (主动联系人数)",
    explanation: "大白话：这名玩家主动给多少个不同的人发过私聊、转过账或用过道具。数字越大说明越活跃、主动出击。",
  },
  inDegree: {
    term: "入度 (被联系人数)",
    explanation: "大白话：有多少个其他玩家主动找他私聊、给他转账或对他用过道具。数字越大说明他在牌桌上越受关注（香饽饽或众矢之的）。",
  },
  attackCount: {
    term: "主动干扰次数",
    explanation: "大白话：使用摸鱼传染、打火机等指向其他玩家的对抗性道具的次数。越多说明牌桌火药味越浓。",
  },
  auctionSpend: {
    term: "拍卖总花费",
    explanation: "大白话：在拍卖阶段买道具一共花掉了多少财富。花得多说明很看重道具控场或抢夺激烈。",
  },
  avgBidToAvailableRatio: {
    term: "出价占可用财富比",
    explanation: "大白话：拍卖叫价时，平均每次愿意掏出当时手头可用现金的百分之多少。越高说明出手越激进、越想硬抢。",
  },
  tokensUsed: {
    term: "Token 消耗",
    explanation: "大白话：AI 这一局思考和说话一共用掉的大模型字数额度。长思考模型或话多的 AI 消耗会明显更高。",
  },
  withinRange: {
    term: "局内分化极差",
    explanation: "大白话：同一局里最高值和最低值差多少。用来回答「明明条件一样，6 个 AI 到底有没有玩出不同性格」。",
  },
  winRate: {
    term: "夺冠率",
    explanation: "大白话：在参与统计的所有对局里，拿到第 1 名的局数百分比。",
  },
  avgRank: {
    term: "平均名次",
    explanation: "大白话：所有局算下来的平均第几名。数字越接近 1 说明综合实力越稳。",
  },
};
