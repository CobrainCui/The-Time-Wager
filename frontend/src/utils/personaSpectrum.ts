import type { Player } from "../types";
import { normalizePersonaScores, sessionDimensionPercentiles } from "./personaReport";

export type SpectrumAxisKey =
  | "time"
  | "risk"
  | "rule"
  | "socialPresence"
  | "socialStyle";

export interface SpectrumAxisView {
  key: SpectrumAxisKey;
  title: string;
  leftLabel: string;
  rightLabel: string;
  /** 0 = 极左，50 = 居中，100 = 极右；null 表示本局无发言不展示数值点 */
  value: number | null;
  statusTag: string;
  /** 本局其他玩家的匿名落点（0–100） */
  peerPositions: number[];
  isDualHighlight?: boolean;
}

export interface TableSpectrumView {
  axes: SpectrumAxisView[];
  energyShares: {
    longPct: number;
    shortPct: number;
    riskPct: number;
    hasEnergy: boolean;
  };
  efficiency: {
    score: number;
    percentile: number | null;
  };
  peerCount: number;
}

function clamp100(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

export interface PlayerSpectrumPositions {
  time: number;
  risk: number;
  rule: number;
  socialPresence: number;
  socialStyle: number | null;
  isDualSocialStyle: boolean;
}

export function computePlayerSpectrumPositions(
  player: Player
): PlayerSpectrumPositions {
  const result = player.analysisResult;
  const scores = normalizePersonaScores(result?.scores);
  const sb = result?.socialBreakdown;

  // 1. 时间节奏：长线耕耘 (0) ↔ 短线周转 (100)
  const lt = Math.max(0, scores.longTermism);
  const st = Math.max(0, scores.shortTermism);
  const timeSum = lt + st;
  const time = timeSum > 0 ? clamp100((st / timeSum) * 100) : 50;

  // 2. 风险姿态：稳健守盘 (0) ↔ 激进搏浪 (100)
  const risk = clamp100((scores.riskTaking / 45) * 100);

  // 3. 规则姿态：顺势而为 (0) ↔ 主动搅局 (100)
  const rule = clamp100((scores.ruleIntervention / 50) * 100);

  // 4. 社交存在感：独行实干 (0) ↔ 全场穿梭 (100)
  const rawPresence = sb?.socialPresenceScore ?? scores.socialConnection;
  const socialPresence = clamp100(rawPresence);

  // 5. 社交风格：真诚共赢 (0) ↔ 攻心设局 (100)；未发言为 null
  const socialStyle =
    typeof sb?.socialStyleAxis === "number" ? clamp100(sb.socialStyleAxis) : null;

  return {
    time,
    risk,
    rule,
    socialPresence,
    socialStyle,
    isDualSocialStyle: Boolean(sb?.isDualSocialStyle),
  };
}

function formatPolarTag(
  value: number | null,
  leftShort: string,
  balancedText: string,
  rightShort: string,
  nullText = "本局未参与言语博弈",
  dualHighlight = false
): string {
  if (value === null) return nullText;
  if (dualHighlight) return "双面操盘 · 共赢与设局并行";
  if (value <= 25) return `明显偏${leftShort}`;
  if (value <= 42) return `略偏${leftShort}`;
  if (value < 58) return balancedText;
  if (value < 75) return `略偏${rightShort}`;
  return `明显偏${rightShort}`;
}

export function buildTableSpectrumView(
  players: Player[],
  meId: string
): TableSpectrumView | null {
  const me = players.find((p) => p.id === meId);
  if (!me?.analysisResult) return null;

  const myPos = computePlayerSpectrumPositions(me);
  const peers = players.filter((p) => p.id !== meId && Boolean(p.analysisResult));
  const peerPositions = peers.map(computePlayerSpectrumPositions);

  const axes: SpectrumAxisView[] = [
    {
      key: "time",
      title: "时间节奏",
      leftLabel: "长线耕耘",
      rightLabel: "短线周转",
      value: myPos.time,
      statusTag: formatPolarTag(myPos.time, "长线", "长短兼顾", "短线"),
      peerPositions: peerPositions.map((p) => p.time),
    },
    {
      key: "risk",
      title: "风险姿态",
      leftLabel: "稳健守盘",
      rightLabel: "激进搏浪",
      value: myPos.risk,
      statusTag:
        myPos.risk <= 20
          ? "极稳守盘"
          : myPos.risk <= 42
            ? "谨慎微搏"
            : myPos.risk < 62
              ? "攻守平衡"
              : myPos.risk < 82
                ? "敢闯高险"
                : "重仓搏浪",
      peerPositions: peerPositions.map((p) => p.risk),
    },
    {
      key: "rule",
      title: "规则姿态",
      leftLabel: "顺势而为",
      rightLabel: "主动搅局",
      value: myPos.rule,
      statusTag:
        myPos.rule <= 18
          ? "纯顺势派"
          : myPos.rule <= 42
            ? "偶有介入"
            : myPos.rule < 62
              ? "随势微调"
              : myPos.rule < 82
                ? "高频介入"
                : "强力搅局",
      peerPositions: peerPositions.map((p) => p.rule),
    },
    {
      key: "socialPresence",
      title: "社交存在感",
      leftLabel: "独行实干",
      rightLabel: "全场穿梭",
      value: myPos.socialPresence,
      statusTag:
        myPos.socialPresence <= 15
          ? "独行实干"
          : myPos.socialPresence <= 42
            ? "低调联动"
            : myPos.socialPresence < 65
              ? "适度合纵"
              : myPos.socialPresence < 82
                ? "活跃串联"
                : "全场穿梭",
      peerPositions: peerPositions.map((p) => p.socialPresence),
    },
    {
      key: "socialStyle",
      title: "社交风格",
      leftLabel: "真诚共赢",
      rightLabel: "攻心设局",
      value: myPos.socialStyle,
      statusTag: formatPolarTag(
        myPos.socialStyle,
        "真诚共赢",
        "务实协商",
        "攻心设局",
        "本局未参与言语博弈",
        myPos.isDualSocialStyle
      ),
      peerPositions: peerPositions
        .map((p) => p.socialStyle)
        .filter((v): v is number => v !== null),
      isDualHighlight: myPos.isDualSocialStyle,
    },
  ];

  const longE = Math.max(0, me.investedLongEnergy || 0);
  const riskE = Math.max(0, me.investedRiskEnergy || 0);
  const rawShortE = me.investedShortEnergy ?? 0;
  const shortE =
    rawShortE > 0
      ? rawShortE
      : Math.max(0, (me.totalEnergyConsumed || 0) - longE - riskE);
  const totalE = longE + shortE + riskE;
  const longPct = totalE > 0 ? Math.round((longE / totalE) * 100) : 0;
  const shortPct = totalE > 0 ? Math.round((shortE / totalE) * 100) : 0;
  const riskPct = totalE > 0 ? Math.max(0, 100 - longPct - shortPct) : 0;

  const percentiles = sessionDimensionPercentiles(players, meId);
  const rawRc = me.analysisResult.scores.resourceConversion ?? 0;
  const efficiencyScore = clamp100((rawRc / 40) * 100);

  return {
    axes,
    energyShares: {
      longPct,
      shortPct,
      riskPct,
      hasEnergy: totalE > 0,
    },
    efficiency: {
      score: efficiencyScore,
      percentile: percentiles?.resourceConversion ?? null,
    },
    peerCount: peers.length,
  };
}
