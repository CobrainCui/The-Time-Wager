import { randomInt } from "node:crypto";
import type { GameState } from "../state/gameState.js";
import { maskForbiddenText } from "../logic/forbiddenText.js";

/**
 * 产品版 AI 随机名字池（100 个，拟人化日常物件风格）。
 * 后续只需直接替换或扩充本数组，即可热更新全服 AI 昵称风格；
 * 注意避免出现「AI / 机器人」等泄露身份的词。
 */
export const AI_NICKNAME_POOL: readonly string[] = [
  "早退红绿灯",
  "礼貌砖头",
  "社恐衣架",
  "傲娇花盆",
  "八卦窗帘",
  "贪睡门铃",
  "路痴指南针",
  "失忆备忘录",
  "心虚测谎仪",
  "怕冷保温杯",
  "迟到秒表",
  "失恋书签",
  "话痨茶杯",
  "跑调钢琴",
  "健忘钥匙",
  "讲究扫把",
  "暴躁积木",
  "佛系铃铛",
  "摸鱼台灯",
  "迷糊雨伞",
  "急躁邮票",
  "骄傲水壶",
  "委屈板凳",
  "偷懒闹钟",
  "淡定西瓜",
  "紧张橘子",
  "生气土豆",
  "发呆冰箱",
  "开心桌子",
  "叛逆键盘",
  "失眠枕头",
  "鼓掌书架",
  "爱美锤子",
  "高冷茶壶",
  "嘴硬糖果",
  "偷笑路由器",
  "慢热微波炉",
  "犯困咖啡机",
  "倔强订书机",
  "随缘风向标",
  "糊涂投影仪",
  "爱哭洋葱头",
  "自恋穿衣镜",
  "懒散吊床",
  "勤快纸风车",
  "害羞聚光灯",
  "固执魔方",
  "乐观便利贴",
  "靠谱橡皮筋",
  "认真万花筒",
  "散漫发条",
  "精明算盘",
  "粗心量角器",
  "矫情铁锹",
  "迷路信号塔",
  "佛系发令枪",
  "急脾气沙漏",
  "爱凑热闹碗",
  "假装忙碌钟",
  "沉默喇叭",
  "爱管闲事锁",
  "怕痒羽毛球",
  "爱面子汤勺",
  "飘忽羽毛笔",
  "跳脱书立",
  "顽固回形针",
  "清醒梦境灯",
  "倔强不倒翁",
  "偷吃电烤箱",
  "哼歌水龙头",
  "装傻门把手",
  "记仇橡皮擦",
  "熬夜向日葵",
  "恐高热气球",
  "内向扩音器",
  "挑食电饭煲",
  "怕黑手电筒",
  "退休计算器",
  "晕船救生圈",
  "抠门存钱罐",
  "拖延日程表",
  "偏食平底锅",
  "怕疼仙人掌",
  "多虑晴雨表",
  "慌张灭火器",
  "冷漠暖气片",
  "热情冰块",
  "敏感温度计",
  "豁达铅笔盒",
  "腼腆话筒",
  "浮躁镇纸",
  "焦虑指南书",
  "嘴馋榨汁机",
  "洁癖橡皮泥",
  "社牛防盗门",
  "多愁吸管",
  "倔脾气门栓",
  "爱演戏台历",
  "偷懒传送带",
  "较真螺丝钉",
];

function isCleanCandidate(raw: string): boolean {
  const trimmed = raw.replace(/[\x00-\x1f\x7f]/g, "").trim();
  if (!trimmed) return false;
  if (/^AI\d*$/i.test(trimmed) || trimmed.includes("🤖")) return false;
  return maskForbiddenText(trimmed) === trimmed;
}

export function uniqueAiName(game: GameState, base: string): string {
  const trimmed = base.replace(/[\x00-\x1f\x7f]/g, "").trim().slice(0, 20) || "牌友";
  if (!game.players.some((p) => p.name === trimmed)) return trimmed;
  for (let i = 2; i <= 99; i++) {
    const candidate = `${trimmed}${i}`;
    if (!game.players.some((p) => p.name === candidate)) return candidate;
  }
  return `${trimmed}${Date.now().toString(36).slice(-4)}`;
}

export function pickRandomAiName(
  game: GameState,
  options?: {
    explicitName?: string;
    pool?: readonly string[];
    rng?: () => number;
  }
): string {
  const explicit = options?.explicitName?.trim();
  if (explicit) {
    return uniqueAiName(game, explicit);
  }

  const taken = new Set(game.players.map((p) => p.name.trim()));
  const sourcePool = options?.pool ?? AI_NICKNAME_POOL;
  const cleanPool = sourcePool
    .map((n) => n.trim())
    .filter((n) => n.length > 0 && isCleanCandidate(n));
  const candidates = cleanPool.filter((n) => !taken.has(n));

  const chooseIndex = (len: number): number => {
    if (len <= 1) return 0;
    if (options?.rng) {
      const r = options.rng();
      const clamped = Number.isFinite(r) ? Math.min(0.999999999, Math.max(0, r)) : 0;
      return Math.floor(clamped * len);
    }
    return randomInt(len);
  };

  if (candidates.length > 0) {
    return candidates[chooseIndex(candidates.length)];
  }
  if (cleanPool.length > 0) {
    return uniqueAiName(game, cleanPool[chooseIndex(cleanPool.length)]);
  }
  return uniqueAiName(game, "牌友");
}
