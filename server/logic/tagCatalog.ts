export type TagCategory = "serious" | "fun";

export interface TagDefinition {
  id: string;
  category: TagCategory;
  name: string;
  tier2Name?: string;
  tier3Name?: string;
  color: string;
  icon: string;
  priority: number;
  conditionSummary: string;
  blurb: string;
}

export interface AwardedPlayerTag {
  id: string;
  category: TagCategory;
  name: string;
  displayName: string;
  color: string;
  icon: string;
  blurb: string;
  evidence: string;
  tier: 1 | 2 | 3;
  upgraded?: boolean;
}

export interface EquippedTagView {
  id: string;
  category: TagCategory;
  displayName: string;
  color: string;
  icon: string;
  tier: 1 | 2 | 3;
}

export const TAG_CATALOG: TagDefinition[] = [
  // ========================
  // 认真 / 策略类称号（6 个，每局最多 1 个，按优先级顺位）
  // ========================
  {
    id: "tag_antifragile",
    category: "serious",
    name: "反脆弱家",
    color: "#A78BFA",
    icon: "🛡️",
    priority: 1,
    conditionSummary: "单局在某长期项目累计投入 > 15 点且该项目被做空，最终仍拿下高名次",
    blurb: "哪怕押注的长期项目半路遭人做空，你依然稳住节奏完成翻盘收官。",
  },
  {
    id: "tag_comeback",
    category: "serious",
    name: "逆风翻盘者",
    color: "#22C55E",
    icon: "📈",
    priority: 2,
    conditionSummary: "第 4 轮结束财富处于倒数后 2 名，但最终结算位列前 2 名",
    blurb: "前半场一度坠入谷底，下半场精准发力硬生生杀回前排领奖台。",
  },
  {
    id: "tag_auction_sniper",
    category: "serious",
    name: "拍卖狙击手",
    color: "#38BDF8",
    icon: "🎯",
    priority: 3,
    conditionSummary: "拍卖得标 ≥ 2 次，且每次成交价均不超过出价时可用财富的 10%",
    blurb: "从不溢价接盘，每次出手都像精准点射，低价捡漏收割关键道具。",
  },
  {
    id: "tag_alliance_contractor",
    category: "serious",
    name: "联盟承包商",
    color: "#14B8A6",
    icon: "🤝",
    priority: 4,
    conditionSummary: "≥ 2 轮与同一批（≥ 2 名）玩家共同投入同一项目，且与之私聊或转账交互 ≥ 3 次",
    blurb: "你用密谈和资金搭起稳固同盟，连续几轮协同控场拿捏项目走向。",
  },
  {
    id: "tag_silent_operator",
    category: "serious",
    name: "沉默操盘手",
    color: "#94A3B8",
    icon: "🕶️",
    priority: 5,
    conditionSummary: "全场公聊 + 私聊 ≤ 3 条，参与 ≥ 6 轮且 0 次引爆项目，最终拿下高名次",
    blurb: "话最少、手最稳、零失误爆仓，不动声色就把胜势收入囊中。",
  },
  {
    id: "tag_resource_integrator",
    category: "serious",
    name: "资源整合者",
    color: "#2563EB",
    icon: "🧩",
    priority: 6,
    conditionSummary: "单局主动使用 ≥ 3 张道具卡，并最终拿下高名次",
    blurb: "把每一张拍来的功能卡都用在了刀刃上，资源调度游刃有余。",
  },

  // ========================
  // 娱乐 / 整活类称号（15 个，每局 1–3 个，按优先级顺位）
  // ========================
  {
    id: "tag_full_of_lies",
    category: "fun",
    name: "满嘴跑火车",
    color: "#E11D48",
    icon: "🚂",
    priority: 1,
    conditionSummary: "AI 复盘判定全场聊天表态与实际投入行为「说一套做一套」≥ 5 次",
    blurb: "嘴上喊着冲这个、绝对不投那个，转头手脚诚实地走向完全相反的方向。",
  },
  {
    id: "tag_caffeine_bankrupt",
    category: "fun",
    name: "咖啡因破产",
    color: "#B45309",
    icon: "🫠",
    priority: 2,
    conditionSummary: "本局净购入咖啡 ≥ 8 杯，且最终名次落入倒数后 2 名",
    blurb: "咖啡喝了一整打、体力拉满猛猛干活，结果钱全交代在买咖啡的路上了。",
  },
  {
    id: "tag_burst_villain",
    category: "fun",
    name: "爆仓恶棍",
    tier3Name: "爆仓大恶棍",
    color: "#7C3AED",
    icon: "💣",
    priority: 3,
    conditionSummary: "单局亲手引爆 ≥ 3 个短期或风投项目（≥ 5 个直接升级称谓「爆仓大恶棍」）",
    blurb: "哪里项目快超载哪里就有你，专治各种稳健发育，人称桌面拆迁队。",
  },
  {
    id: "tag_koi_luck",
    category: "fun",
    name: "锦鲤",
    color: "#FACC15",
    icon: "🎏",
    priority: 4,
    conditionSummary: "以 ≤ 60 财富拍下「小试手气」并触发中得 120 或 200 财富大奖",
    blurb: "低成本买彩票直接开出头等金矿，连概率女神都忍不住偏心你。",
  },
  {
    id: "tag_thanks_play",
    category: "fun",
    name: "谢谢参与",
    color: "#9CA3AF",
    icon: "🎫",
    priority: 5,
    conditionSummary: "拍下并使用了「小试手气」，结果开出 0 财富",
    blurb: "满怀期待刮开彩票，只收获了系统最温柔的一句祝福：重在参与。",
  },
  {
    id: "tag_coffee_sage",
    category: "fun",
    name: "咖啡仙人",
    tier3Name: "咖啡大仙",
    color: "#6B4226",
    icon: "☕",
    priority: 6,
    conditionSummary: "本局净购入咖啡 ≥ 8 杯（≥ 20 杯升级称谓「咖啡大仙」，与咖啡因破产互斥）",
    blurb: "血管里流的已经不是血了，是纯度极高的时间续命浓缩液。",
  },
  {
    id: "tag_slack_director",
    category: "fun",
    name: "摸鱼办主任",
    tier3Name: "摸鱼办总舵主",
    color: "#84CC16",
    icon: "🐟",
    priority: 7,
    conditionSummary: "单局主动使用「摸鱼大法」≥ 2 次（≥ 3 次升级称谓「摸鱼办总舵主」）",
    blurb: "别人加班你放假，专门精准扣别人精力、顺带自己偷闲拿分。",
  },
  {
    id: "tag_chosen_worker",
    category: "fun",
    name: "天选打工人",
    color: "#FB923C",
    icon: "🧱",
    priority: 8,
    conditionSummary: "单局被他人「摸鱼大法」精准命中 ≥ 2 次",
    blurb: "别人摸鱼你背锅，全场的精力扣减指标仿佛都长在了你的工位上。",
  },
  {
    id: "tag_hype_captain",
    category: "fun",
    name: "气氛组组长",
    color: "#FB7185",
    icon: "📣",
    priority: 9,
    conditionSummary: "拍卖行累计出价 ≥ 15 次，最终 0 张成交",
    blurb: "每次拍品一上架就疯狂举牌抬价，把场面烘托得热火朝天然后潇洒离场。",
  },
  {
    id: "tag_auction_maniac",
    category: "fun",
    name: "拍卖狂人",
    color: "#EC4899",
    icon: "🔨",
    priority: 10,
    conditionSummary: "拍卖出价 ≥ 30 次、得标 ≥ 3 张，且拍卖总花费占出价平均可用财富 ≥ 20%",
    blurb: "只要锤子落得不够快就浑身难受，你把半副身家都交给了拍卖台。",
  },
  {
    id: "tag_card_collector",
    category: "fun",
    name: "卡牌收藏家",
    color: "#C084FC",
    icon: "🃏",
    priority: 11,
    conditionSummary: "拍卖得标 ≥ 4 张道具卡，但整局主动使用不超过 1 张",
    blurb: "卡包塞得满满当当舍不得拆封，主打一个“留着下局也许用得上”。",
  },
  {
    id: "tag_social_terrorist",
    category: "fun",
    name: "社交恐怖分子",
    color: "#D946EF",
    icon: "💬",
    priority: 12,
    conditionSummary: "全场公聊 ≥ 300 条，或总发言 ≥ 10 条且达到全桌人均发言的 3.5 倍以上",
    blurb: "消息栏永远被你刷屏，哪怕不看盘面也能听见你主导全场的嗓门。",
  },
  {
    id: "tag_generous_giver",
    category: "fun",
    name: "散财童子",
    color: "#F59E0B",
    icon: "💸",
    priority: 13,
    conditionSummary: "单局成功转出 ≥ 3 笔资金，且累计转出金额 ≥ 60 财富",
    blurb: "出手阔绰大方得体，谁缺经费你都能随手甩一笔，活脱脱移动金库。",
  },
  {
    id: "tag_iron_rooster",
    category: "fun",
    name: "铁公鸡",
    color: "#E5E7EB",
    icon: "🐓",
    priority: 14,
    conditionSummary: "0 笔转出、拍卖得标 ≤ 2 且拍卖花销 ≤ 终局财富 10%，最终拿下高名次",
    blurb: "一毛不拔、滴水不漏，别人花钱买热闹，你靠绝对抠门稳步登顶。",
  },
  {
    id: "tag_invisible_man",
    category: "fun",
    name: "隐形人",
    color: "#CBD5E1",
    icon: "👻",
    priority: 15,
    conditionSummary: "全场总发言 < 8 条，且精力利用率 ≥ 50%、有实际参与对局",
    blurb: "几乎从不冒泡聊天，却默默把每点精力都干进了项目里，低调得像阵风。",
  },
];

export const TAG_BY_ID: Record<string, TagDefinition> = Object.fromEntries(
  TAG_CATALOG.map((item) => [item.id, item])
);

export const ALLOWED_TAG_IMAGE_IDS: readonly string[] = TAG_CATALOG.map((item) => item.id);
const ALLOWED_TAG_IMAGE_ID_SET = new Set<string>(ALLOWED_TAG_IMAGE_IDS);

export function isAllowedTagImageId(id: string): id is string {
  return ALLOWED_TAG_IMAGE_ID_SET.has(id);
}

/**
 * 娱乐称号跨局累进阶数：1 次一阶、3 次二阶、6 次三阶。
 * 认真称号固定一阶。
 */
export function computeFunTagTier(count: number): 1 | 2 | 3 {
  if (count >= 6) return 3;
  if (count >= 3) return 2;
  return 1;
}

export function resolveTagDisplayName(
  def: TagDefinition,
  tier: 1 | 2 | 3,
  inMatchElevated = false
): string {
  if (def.category === "fun" && (tier >= 3 || inMatchElevated) && def.tier3Name) {
    return def.tier3Name;
  }
  return def.name;
}
