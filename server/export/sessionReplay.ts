import { buffCards } from "../data/game_data.js";
import type { ProductAiDecision } from "../state/gameState.js";
import type { SessionEvent, SettlementHistoryEntry } from "../state/sessionTelemetry.js";
import type { LabPlayerMetrics, LabSessionQc, LabSessionRecord } from "../lab/labTypes.js";
import type { buildSessionExport } from "./sessionExport.js";

const BUFF_NAME_BY_ID = new Map<string, string>(buffCards.map((c) => [c.id, c.name]));

export type ReplayVisibility = "public" | "participants" | "ai_thought" | "admin_only";

export type ReplayPerspective =
  | { role: "admin" }
  | { role: "player"; viewerPlayerId: string; revealMode: "werewolf" };

export interface ReplayPlayerInfo {
  id: string;
  name: string;
  seat: number;
  isAI: boolean;
  aiPersona?: string;
  aiDifficulty?: string;
  model?: string;
  provider?: string;
  wealth: number;
  rank: number;
  energy: number;
  socialRank: string | null;
  socialRankReason: string;
  tokensUsed: number;
  wealthHistory: number[];
  fatePersona: string;
  geneCode: string;
}

export interface ReplayPlayerMetrics {
  playerId: string;
  name: string;
  seat: number;
  isAI: boolean;
  model: string;
  provider: string;
  finalWealth: number;
  finalRank: number;
  fatePersona?: string;
  socialRank: string | null;
  socialRankReason: string;
  socialScore?: number | null;
  socialPresenceScore?: number | null;
  socialObjectiveScore?: number | null;
  socialChatScore?: number | null;
  socialGoodwill?: number | null;
  socialScheming?: number | null;
  uniquePartners?: number;
  reciprocalPartners?: number;
  tokensUsed: number;
  longEnergy: number;
  shortEnergy: number;
  riskEnergy: number;
  totalInvestedEnergy: number;
  longShare: number;
  shortShare: number;
  riskShare: number;
  transfersSent: number;
  transfersReceived: number;
  transferAmountSent: number;
  transferAmountReceived: number;
  transferReturnRate: number;
  mutualTransferPartners: number;
  publicMessages: number;
  customGroupMessages: number;
  privateMessages: number;
  privatePartners: number;
  auctionBids: number;
  auctionWins: number;
  auctionSpend: number;
  avgBidToAvailableRatio: number | null;
  buffsUsed: number;
  attacksInitiated: number;
  attacksReceived: number;
  predictionCount: number;
  predictionTau: number | null;
  predictionMae: number | null;
  outDegree: number;
  inDegree: number;
}

export interface ReplayGameMetrics {
  playerCount: number;
  aiPlayerCount: number;
  humanPlayerCount: number;
  totalWealth: number;
  minWealth: number;
  maxWealth: number;
  negativeWealthPlayers: number;
  wealthRange: number;
  wealthCv: number;
  gini: number;
  giniNonNegative: number;
  transferCount: number;
  transferVolume: number;
  transferReciprocity: number;
  publicMessageCount: number;
  customGroupMessageCount: number;
  privateMessageCount: number;
  attackCount: number;
  auctionBidCount: number;
  auctionSpend: number;
  predictionCount: number;
  meanPredictionTau: number | null;
  meanPredictionMae: number | null;
  totalTokensUsed: number;
}

export interface ReplayHumanVsAiGroupStats {
  count: number;
  avgWealth: number;
  avgRank: number;
  avgLongShare: number;
  avgShortShare: number;
  avgRiskShare: number;
  avgMessages: number;
  avgTransfersSent: number;
  avgAttacksInitiated: number;
  avgAuctionSpend: number;
}

export interface ReplayHumanVsAiSummary {
  human: ReplayHumanVsAiGroupStats;
  ai: ReplayHumanVsAiGroupStats;
}

export interface ReplayTimelineEntry {
  id: string;
  timestamp: number;
  era: number;
  roundInEra: number;
  globalRound: number;
  phase: string;
  playerId: string;
  playerName: string;
  isAI: boolean;
  model?: string;
  kind: string;
  kindLabel: string;
  actionLines: string[];
  reasoning?: string;
  rawThinking?: string;
  speechLines: Array<{
    channel: "public" | "custom" | "dm";
    channelLabel: string;
    text: string;
    targetName?: string;
  }>;
  tokensUsed?: number;
  latencyMs?: number;
  isKeyEvent: boolean;
  visibility: ReplayVisibility;
  participantIds?: string[];
}

export interface ReplayRoundSettlementSummary {
  playerGains: Array<{
    playerId: string;
    playerName: string;
    isAI: boolean;
    totalGain: number;
    projectsSummary: string[];
  }>;
  highlights: string[];
}

export interface ReplayRound {
  globalRound: number;
  era: number;
  roundInEra: number;
  entries: ReplayTimelineEntry[];
  settlement?: ReplayRoundSettlementSummary;
}

export interface ReplayHighlight {
  id: string;
  globalRound: number;
  era: number;
  kind: "lead_change" | "big_transfer" | "auction_deal" | "attack" | "project_burst" | "prediction";
  title: string;
  detail: string;
  playerIds: string[];
  visibility: ReplayVisibility;
  participantIds?: string[];
}

export interface ReplayInteractionCell {
  fromId: string;
  toId: string;
  transferCount: number;
  transferAmount: number;
  privateMsgCount: number;
  attackCount: number;
}

export interface ReplayChatItem {
  id: string;
  timestamp: number;
  era: number;
  globalRound: number;
  channel: "public" | "custom" | "dm";
  tag: string;
  fromId: string;
  fromName: string;
  toId?: string;
  toName?: string;
  text: string;
  visibility: ReplayVisibility;
  participantIds?: string[];
}

export interface ReplayPredictionItem {
  id: string;
  era: number;
  globalRound: number;
  playerId: string;
  playerName: string;
  model?: string;
  ranking: string[];
  rankingNames: string[];
  reasoning: string;
  tau: number | null;
  mae: number | null;
}

export interface SessionReplayReport {
  mode: "product" | "lab";
  meta: {
    sessionId: string;
    roomId: string;
    communityName: string;
    communityWealth: number;
    eraTheme: string | null;
    eraThemeNames: string[];
    sessionStartedAt: number | null;
    completedAt: number | null;
    condition?: string;
    runId?: string;
    seed?: number | null;
    seedBase?: number | null;
    sessionOrdinal?: number | null;
    mock?: boolean;
    hasAiDecisions: boolean;
    hasEvents: boolean;
    qc?: LabSessionQc | null;
    experiment?: Record<string, unknown> | null;
  };
  players: ReplayPlayerInfo[];
  metrics: {
    game: ReplayGameMetrics;
    players: ReplayPlayerMetrics[];
    humanVsAi?: ReplayHumanVsAiSummary | null;
  };
  highlights: ReplayHighlight[];
  rounds: ReplayRound[];
  interactionMatrix: ReplayInteractionCell[];
  chats: ReplayChatItem[];
  predictions: ReplayPredictionItem[];
}

const KIND_LABELS: Record<string, string> = {
  prediction: "排名预测",
  chat: "投资前沟通",
  investment: "投资与道具",
  slack_reaction: "摸鱼反制",
  auction: "拍卖竞价",
  transfer: "转账表态",
  transfer_send: "发起转账",
  transfer_resolve: "处理转账",
  dm_reply: "私信回复",
  group_chat: "群聊发言",
  group_welcome: "入群招呼",
  opening_chat: "开场冒泡",
  community_name: "社区命名",
  unlock_reinvest: "解锁重投",
  buff_use: "使用道具",
  coffee: "购买咖啡",
  chat_group: "发起小群",
};

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function meanNums(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((s, v) => s + v, 0) / values.length;
}

function gini(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  const sum = sorted.reduce((s, v) => s + v, 0);
  if (sum <= 0) return 0;
  let weighted = 0;
  for (let i = 0; i < n; i++) weighted += (i + 1) * sorted[i];
  return (2 * weighted) / (n * sum) - (n + 1) / n;
}

function denseRankByWealth(players: Array<{ id: string; wealth: number }>): Map<string, number> {
  const sorted = [...players].sort((a, b) => b.wealth - a.wealth);
  const ranks = new Map<string, number>();
  let rank = 0;
  let prevWealth: number | null = null;
  for (const p of sorted) {
    if (prevWealth == null || p.wealth !== prevWealth) {
      rank += 1;
      prevWealth = p.wealth;
    }
    ranks.set(p.id, rank);
  }
  return ranks;
}

function buffName(cardId: string | null | undefined): string {
  if (!cardId) return "未知道具";
  return BUFF_NAME_BY_ID.get(cardId) ?? cardId;
}

function parseWealthHistory(raw: unknown, fallbackWealth: number): number[] {
  if (Array.isArray(raw)) {
    return raw.map((x) => Number(x) || 0);
  }
  if (typeof raw === "string" && raw.trim()) {
    return raw
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n));
  }
  return [fallbackWealth];
}

interface RoundWindow {
  startTs: number;
  era: number;
  roundInEra: number;
  globalRound: number;
  phase: string;
}

function buildRoundWindows(events: SessionEvent[]): RoundWindow[] {
  const windows: RoundWindow[] = [];
  for (const ev of events) {
    if (ev.type !== "phase_changed") continue;
    const p = ev.payload ?? {};
    const gr = Number(p.globalRound ?? 0);
    const era = Number(p.currentEra ?? 0);
    const rie = Number(p.roundInEra ?? 0);
    if (gr > 0 || era > 0) {
      windows.push({
        startTs: ev.timestamp,
        era: era || Math.ceil((gr || 1) / 2),
        roundInEra: rie || ((gr - 1) % 2) + 1,
        globalRound: gr || 1,
        phase: String(p.to ?? ""),
      });
    }
  }
  windows.sort((a, b) => a.startTs - b.startTs);
  return windows;
}

function inferRoundContext(
  ts: number,
  windows: RoundWindow[],
  explicit?: { era?: unknown; roundInEra?: unknown; globalRound?: unknown; phase?: unknown }
): { era: number; roundInEra: number; globalRound: number; phase: string } {
  const expGr = Number(explicit?.globalRound ?? 0);
  const expEra = Number(explicit?.era ?? 0);
  const expRie = Number(explicit?.roundInEra ?? 0);
  const expPhase = typeof explicit?.phase === "string" ? explicit.phase : "";
  if (expGr > 0) {
    return {
      era: expEra > 0 ? expEra : Math.ceil(expGr / 2),
      roundInEra: expRie > 0 ? expRie : ((expGr - 1) % 2) + 1,
      globalRound: expGr,
      phase: expPhase || "INVESTMENT",
    };
  }
  let matched: RoundWindow | null = null;
  for (const w of windows) {
    if (w.startTs <= ts) matched = w;
    else break;
  }
  if (matched) {
    return {
      era: matched.era,
      roundInEra: matched.roundInEra,
      globalRound: matched.globalRound,
      phase: expPhase || matched.phase || "INVESTMENT",
    };
  }
  return { era: expEra || 1, roundInEra: expRie || 1, globalRound: 1, phase: expPhase || "INVESTMENT" };
}

function translateProductAiSummary(
  summary: string | undefined,
  projectNameById: Map<string, string>
): string[] {
  if (!summary) return [];
  // 把 summary 里的 buff_xxx 尽量翻译成中文道具名
  let text = summary;
  for (const [id, name] of BUFF_NAME_BY_ID.entries()) {
    if (text.includes(id)) {
      text = text.split(id).join(`【${name}】`);
    }
  }
  for (const [pid, pname] of projectNameById.entries()) {
    text = text.split(`#${pid}`).join(pname);
  }
  return text
    .split(" · ")
    .map((s) => s.trim())
    .filter(Boolean);
}

function formatLabActionLines(
  kind: string,
  action: unknown,
  projectNameById: Map<string, string>,
  playerNameById: Map<string, string>,
  groupTagById: Map<string, string>,
  predictionScore?: { tau: number; mae: number }
): {
  lines: string[];
  speechLines: ReplayTimelineEntry["speechLines"];
  isKeyEvent: boolean;
  participantIds?: string[];
} {
  const lines: string[] = [];
  const speechLines: ReplayTimelineEntry["speechLines"] = [];
  const act = (action && typeof action === "object" ? action : {}) as Record<string, unknown>;
  let isKeyEvent = false;
  const participants = new Set<string>();

  if (kind === "prediction" && Array.isArray(act.ranking)) {
    const names = (act.ranking as string[]).map((id) => playerNameById.get(id) ?? id).join(" > ");
    lines.push(`预测排名：${names}`);
    if (predictionScore) {
      lines.push(`预测准确度：Kendall τ = ${predictionScore.tau} · 名次 MAE = ${predictionScore.mae}`);
    }
    return { lines, speechLines, isKeyEvent: true };
  }

  if (kind === "auction") {
    const cLabel = typeof act.cardId === "string" ? buffName(act.cardId) : "拍品";
    if (act.action === "bid") {
      lines.push(`拍卖【${cLabel}】：出价 ${act.amount ?? "?"}`);
      isKeyEvent = true;
    } else if (act.action === "force_buy") {
      lines.push(`拍卖【${cLabel}】：使用【强买强卖】直接拿下`);
      isKeyEvent = true;
    } else {
      lines.push(`拍卖【${cLabel}】：放弃出价`);
    }
    return { lines, speechLines, isKeyEvent };
  }

  if (kind === "transaction") {
    const accepted = act.decision === "accept";
    lines.push(`${accepted ? "同意收款" : "拒绝退款"}：来自 ${String(act.fromName ?? "对方")} 的 ${String(act.amount ?? 0)} 财富`);
    return { lines, speechLines, isKeyEvent: true };
  }

  if (kind === "community_name") {
    lines.push(`社区命名：「${String(act.name ?? "")}」`);
    return { lines, speechLines, isKeyEvent: true };
  }

  if (act.createGroup && typeof act.createGroup === "object") {
    const cg = act.createGroup as { name?: string; memberIds?: string[] };
    const members = Array.isArray(cg.memberIds)
      ? cg.memberIds.map((id) => playerNameById.get(id) ?? id).join("、")
      : "";
    lines.push(`发起自定义小群「${cg.name || "小群"}」（成员：${members || "—"}）`);
    isKeyEvent = true;
  }

  if (Array.isArray(act.messages)) {
    for (const msg of act.messages as Array<{ channel?: string; toPlayerId?: string; text?: string }>) {
      if (!msg?.text) continue;
      if (msg.channel === "private" && msg.toPlayerId) {
        const tName = playerNameById.get(msg.toPlayerId) ?? msg.toPlayerId;
        participants.add(msg.toPlayerId);
        speechLines.push({
          channel: "dm",
          channelLabel: `私聊 → ${tName}`,
          text: msg.text,
          targetName: tName,
        });
      } else {
        speechLines.push({
          channel: "public",
          channelLabel: "全场公开",
          text: msg.text,
        });
      }
    }
  }

  if (Array.isArray(act.groupMessages)) {
    for (const gm of act.groupMessages as Array<{ groupId?: string; text?: string }>) {
      if (!gm?.text) continue;
      const gName = gm.groupId ? groupTagById.get(gm.groupId) || "小群" : "小群";
      speechLines.push({
        channel: gName === "公开" ? "public" : "custom",
        channelLabel: gName,
        text: gm.text,
      });
    }
  }

  if (act.transfer && typeof act.transfer === "object" && (act.transfer as { toPlayerId?: string }).toPlayerId) {
    const tf = act.transfer as { toPlayerId: string; amount?: number; note?: string };
    if (Number(tf.amount) > 0) {
      isKeyEvent = true;
      participants.add(tf.toPlayerId);
      lines.push(
        `发起转账 → ${playerNameById.get(tf.toPlayerId) ?? tf.toPlayerId} ${tf.amount} 财富` +
          (tf.note ? `（备注：${tf.note}）` : "")
      );
    }
  }

  if (kind === "investment" || kind === "slack_reaction") {
    isKeyEvent = true;
    const inv = (act.investment && typeof act.investment === "object" ? act.investment : {}) as Record<
      string,
      number
    >;
    const investParts = Object.entries(inv)
      .filter(([, val]) => Number(val) > 0)
      .map(([pid, val]) => `${projectNameById.get(pid) ?? `项目#${pid}`} ${val} 点`);
    lines.push(
      `${kind === "slack_reaction" ? "重投精力分配" : "精力投入"}：${investParts.length > 0 ? investParts.join("，") : "0 点（未投资）"}`
    );
    if (Number(act.coffee) > 0) {
      lines.push(`购买咖啡：${act.coffee} 杯`);
    }
    const usedList =
      Array.isArray(act.useCards) && act.useCards.length > 0
        ? (act.useCards as Array<{
            cardId?: string;
            targetPlayerId?: string;
            targetProjectId?: number;
            burnCardId?: string;
            visibility?: string;
          }>)
        : act.useCard && typeof act.useCard === "object" && (act.useCard as { cardId?: string }).cardId
          ? [
              act.useCard as {
                cardId?: string;
                targetPlayerId?: string;
                targetProjectId?: number;
                burnCardId?: string;
                visibility?: string;
              },
            ]
          : [];
    for (const uc of usedList) {
      if (!uc?.cardId) continue;
      const cName = buffName(uc.cardId);
      const extra = [
        uc.targetPlayerId ? `目标玩家 ${playerNameById.get(uc.targetPlayerId) ?? uc.targetPlayerId}` : "",
        uc.targetProjectId != null
          ? `目标项目 ${projectNameById.get(String(uc.targetProjectId)) ?? uc.targetProjectId}`
          : "",
        uc.burnCardId ? `指定烧毁【${buffName(uc.burnCardId)}】` : "",
        uc.cardId === "buff_lottery" ? (uc.visibility === "private" ? "私密开奖" : "公开开奖") : "",
      ]
        .filter(Boolean)
        .join(" / ");
      lines.push(`使用道具：【${cName}】${extra ? `（${extra}）` : ""}`);
    }
  }

  return {
    lines,
    speechLines,
    isKeyEvent,
    participantIds: participants.size > 0 ? [...participants] : undefined,
  };
}

function buildSettlementByRound(
  settlementHistory: SettlementHistoryEntry[],
  players: ReplayPlayerInfo[],
  isAIById: Map<string, boolean>,
  playerNameById: Map<string, string>
): {
  byRound: Map<number, ReplayRoundSettlementSummary>;
  highlights: ReplayHighlight[];
} {
  const byRound = new Map<number, ReplayRoundSettlementSummary>();
  const highlights: ReplayHighlight[] = [];
  const cumWealth = new Map<string, number>();
  for (const p of players) cumWealth.set(p.id, 0);
  let prevLeaderId: string | null = null;

  const sorted = [...settlementHistory].sort((a, b) => a.round - b.round);
  for (const entry of sorted) {
    const gainByPlayer = new Map<string, { total: number; items: string[] }>();
    const roundNotes: string[] = [];

    for (const res of entry.results) {
      if (res.isExploded && res.type !== "long") {
        roundNotes.push(`💥 【${res.name}】投爆`);
        highlights.push({
          id: `hl-burst-${entry.round}-${res.projectId}`,
          globalRound: entry.round,
          era: entry.currentEra,
          kind: "project_burst",
          title: `第${entry.round}轮 项目投爆`,
          detail: `【${res.name}】累计投入超出容量触发爆仓`,
          playerIds: Object.keys(res.playerInvestments),
          visibility: "public",
        });
      } else if (res.type === "long" && res.isCompleted) {
        roundNotes.push(`🏁 长期项目【${res.name}】完成派发`);
      }

      for (const [pid, gain] of Object.entries(res.playerGains)) {
        const gTotal = Number(gain?.total ?? 0);
        const cur = gainByPlayer.get(pid) ?? { total: 0, items: [] };
        cur.total += gTotal;
        const invested = res.playerInvestments[pid] ?? 0;
        if (gTotal !== 0 || invested > 0) {
          cur.items.push(`${res.name}(投${invested}→${gTotal >= 0 ? `+${gTotal}` : gTotal})`);
        }
        gainByPlayer.set(pid, cur);
        cumWealth.set(pid, (cumWealth.get(pid) ?? 0) + gTotal);
      }
    }

    // 追踪领跑者变化（用玩家真实 wealthHistory 优先，退回累计收益估计）
    let bestId: string | null = null;
    let bestVal = -Infinity;
    for (const p of players) {
      const histVal = p.wealthHistory[entry.round];
      const v = typeof histVal === "number" ? histVal : (cumWealth.get(p.id) ?? 0);
      if (v > bestVal) {
        bestVal = v;
        bestId = p.id;
      }
    }
    if (bestId && prevLeaderId && bestId !== prevLeaderId) {
      const newLeader = playerNameById.get(bestId) ?? bestId;
      const oldLeader = playerNameById.get(prevLeaderId) ?? prevLeaderId;
      highlights.push({
        id: `hl-lead-${entry.round}-${bestId}`,
        globalRound: entry.round,
        era: entry.currentEra,
        kind: "lead_change",
        title: `第${entry.round}轮 榜首易主`,
        detail: `${newLeader} 反超 ${oldLeader} 登顶（当前财富 ${bestVal}）`,
        playerIds: [bestId, prevLeaderId],
        visibility: "public",
      });
    }
    if (bestId) prevLeaderId = bestId;

    const playerGains = players.map((p) => {
      const info = gainByPlayer.get(p.id);
      return {
        playerId: p.id,
        playerName: p.name,
        isAI: isAIById.get(p.id) ?? false,
        totalGain: info?.total ?? 0,
        projectsSummary: info?.items ?? [],
      };
    });

    byRound.set(entry.round, { playerGains, highlights: roundNotes });
  }

  return { byRound, highlights };
}

function buildHumanVsAiSummary(playerMetrics: ReplayPlayerMetrics[]): ReplayHumanVsAiSummary | null {
  const humans = playerMetrics.filter((p) => !p.isAI);
  const ais = playerMetrics.filter((p) => p.isAI);
  if (humans.length === 0 || ais.length === 0) return null;

  const avgOf = (list: ReplayPlayerMetrics[], fn: (p: ReplayPlayerMetrics) => number) =>
    Math.round((list.reduce((s, x) => s + fn(x), 0) / list.length) * 100) / 100;

  const summarize = (list: ReplayPlayerMetrics[]): ReplayHumanVsAiGroupStats => ({
    count: list.length,
    avgWealth: avgOf(list, (p) => p.finalWealth),
    avgRank: avgOf(list, (p) => p.finalRank),
    avgLongShare: avgOf(list, (p) => p.longShare),
    avgShortShare: avgOf(list, (p) => p.shortShare),
    avgRiskShare: avgOf(list, (p) => p.riskShare),
    avgMessages: avgOf(list, (p) => p.publicMessages + p.customGroupMessages + p.privateMessages),
    avgTransfersSent: avgOf(list, (p) => p.transfersSent),
    avgAttacksInitiated: avgOf(list, (p) => p.attacksInitiated),
    avgAuctionSpend: avgOf(list, (p) => p.auctionSpend),
  });

  return {
    human: summarize(humans),
    ai: summarize(ais),
  };
}

type ProductSnapshot = ReturnType<typeof buildSessionExport> & {
  aiDecisions?: ProductAiDecision[];
  aiTokenUsage?: Record<string, number>;
};

export function buildProductSessionReplay(
  snapshot: ProductSnapshot,
  recordMeta?: {
    sessionId?: string;
    communityName?: string;
    communityWealth?: number;
    completedAt?: number;
    eraTheme?: string | null;
  }
): SessionReplayReport {
  const rawPlayers = snapshot.players ?? [];
  const ranks = denseRankByWealth(rawPlayers.map((p) => ({ id: p.id, wealth: Number(p.wealth) || 0 })));
  const players: ReplayPlayerInfo[] = rawPlayers
    .map((p, idx) => ({
      id: p.id,
      name: p.name,
      seat: idx + 1,
      isAI: Boolean(p.isAI),
      aiPersona: p.aiPersona || undefined,
      aiDifficulty: p.aiDifficulty || undefined,
      model: p.aiModelLabel || undefined,
      wealth: Number(p.wealth) || 0,
      rank: ranks.get(p.id) ?? Number(p.rank) ?? idx + 1,
      energy: Number(p.energy) || 0,
      socialRank: p.socialRank ?? null,
      socialRankReason: p.socialRankReason ?? "",
      tokensUsed: Number(p.aiTokensUsed ?? snapshot.aiTokenUsage?.[p.id] ?? 0),
      wealthHistory: parseWealthHistory(p.wealthHistory, Number(p.wealth) || 0),
      fatePersona: p.fatePersona ?? "",
      geneCode: p.geneCode ?? "",
    }))
    .sort((a, b) => a.rank - b.rank || b.wealth - a.wealth);

  const playerById = new Map(players.map((p) => [p.id, p]));
  const playerNameById = new Map(players.map((p) => [p.id, p.name]));
  const isAIById = new Map(players.map((p) => [p.id, p.isAI]));
  const projectNameById = new Map((snapshot.projects ?? []).map((p) => [String(p.id), p.name]));
  const chatGroups = snapshot.chatGroups ?? [];
  const groupKindById = new Map(chatGroups.map((g) => [g.id, g.kind]));
  const groupNameById = new Map(
    chatGroups.map((g) => [g.id, g.kind === "public" ? "全场" : g.name])
  );
  const groupMembersById = new Map(chatGroups.map((g) => [g.id, g.memberIds ?? []]));

  const events = snapshot.events ?? [];
  const roundWindows = buildRoundWindows(events);
  const transactions = snapshot.transactions ?? [];
  const groupMessages = snapshot.groupMessages ?? [];
  const auctionBids = snapshot.auctionBids ?? [];
  const auctionDeals = snapshot.auctionCompletedDeals ?? [];
  const buffEvents = events.filter((e) => e.type === "buff_used" && e.playerId);

  const acceptedTransfers = transactions.filter((t) => t.status === "accepted" && t.amount > 0);
  const privateNotes = transactions.filter((t) => t.amount === 0 && (t.note ?? "").trim().length > 0);

  // 互动矩阵 + 出入度
  const matrixMap = new Map<string, ReplayInteractionCell>();
  const ensureCell = (fromId: string, toId: string): ReplayInteractionCell => {
    const key = `${fromId}->${toId}`;
    let cell = matrixMap.get(key);
    if (!cell) {
      cell = { fromId, toId, transferCount: 0, transferAmount: 0, privateMsgCount: 0, attackCount: 0 };
      matrixMap.set(key, cell);
    }
    return cell;
  };

  for (const t of acceptedTransfers) {
    const c = ensureCell(t.fromId, t.toId);
    c.transferCount += 1;
    c.transferAmount += t.amount;
  }
  for (const m of privateNotes) {
    const c = ensureCell(m.fromId, m.toId);
    c.privateMsgCount += 1;
  }
  for (const ev of buffEvents) {
    const targetId = typeof ev.payload?.targetPlayerId === "string" ? ev.payload.targetPlayerId : null;
    if (targetId && ev.playerId && targetId !== ev.playerId) {
      const c = ensureCell(ev.playerId, targetId);
      c.attackCount += 1;
    }
  }

  const transferEdges = new Map<string, Set<string>>();
  const anyEdges = new Map<string, Set<string>>();
  for (const c of matrixMap.values()) {
    if (c.transferCount > 0) {
      if (!transferEdges.has(c.fromId)) transferEdges.set(c.fromId, new Set());
      transferEdges.get(c.fromId)!.add(c.toId);
    }
    if (c.transferCount > 0 || c.privateMsgCount > 0 || c.attackCount > 0) {
      if (!anyEdges.has(c.fromId)) anyEdges.set(c.fromId, new Set());
      anyEdges.get(c.fromId)!.add(c.toId);
    }
  }

  const playerMetrics: ReplayPlayerMetrics[] = players.map((p) => {
    const rawP = rawPlayers.find((x) => x.id === p.id);
    const longE = Number(rawP?.investedLongEnergy ?? 0);
    const shortE = Number(rawP?.investedShortEnergy ?? 0);
    const riskE = Number(rawP?.investedRiskEnergy ?? 0);
    const totalE = longE + shortE + riskE;

    const sent = acceptedTransfers.filter((t) => t.fromId === p.id);
    const received = acceptedTransfers.filter((t) => t.toId === p.id);
    let returned = 0;
    for (const out of sent) {
      if (acceptedTransfers.some((t) => t.fromId === out.toId && t.toId === p.id && t.timestamp >= out.timestamp)) {
        returned += 1;
      }
    }
    const mutualPartners = players.filter(
      (o) => o.id !== p.id && sent.some((t) => t.toId === o.id) && received.some((t) => t.fromId === o.id)
    ).length;

    const myPublicMsgs = groupMessages.filter(
      (m) => m.fromId === p.id && (groupKindById.get(m.groupId) ?? "public") === "public"
    ).length;
    const myCustomMsgs = groupMessages.filter(
      (m) => m.fromId === p.id && groupKindById.get(m.groupId) === "custom"
    ).length;
    const myPrivSent = privateNotes.filter((m) => m.fromId === p.id).length;
    const privPartners = new Set(
      privateNotes
        .filter((m) => m.fromId === p.id || m.toId === p.id)
        .map((m) => (m.fromId === p.id ? m.toId : m.fromId))
    ).size;

    const myBids = auctionBids.filter((b) => b.playerId === p.id);
    const myDeals = auctionDeals.filter((d) => d.playerId === p.id);
    const ratios = myBids
      .map((b) => b.bidToAvailableRatio)
      .filter((v): v is number => typeof v === "number" && Number.isFinite(v));

    const myBuffs = buffEvents.filter((e) => e.playerId === p.id);
    const attacksInitiated = myBuffs.filter((e) => {
      const tid = e.payload?.targetPlayerId;
      return typeof tid === "string" && tid !== p.id;
    }).length;
    const attacksReceived = buffEvents.filter(
      (e) => e.payload?.targetPlayerId === p.id && e.playerId !== p.id
    ).length;

    const sb = rawP?.ruleEnginePersona?.data?.socialBreakdown;
    const socialScoreVal = rawP?.ruleEnginePersona?.data?.scores?.socialConnection;

    return {
      playerId: p.id,
      name: p.name,
      seat: p.seat,
      isAI: p.isAI,
      model: p.model ?? "",
      provider: "",
      finalWealth: p.wealth,
      finalRank: p.rank,
      fatePersona: p.fatePersona || undefined,
      socialRank: p.socialRank,
      socialRankReason: p.socialRankReason,
      socialScore:
        typeof sb?.totalScore === "number"
          ? Math.round(sb.totalScore)
          : typeof socialScoreVal === "number"
            ? Math.round(socialScoreVal)
            : null,
      socialPresenceScore:
        typeof sb?.socialPresenceScore === "number"
          ? Math.round(sb.socialPresenceScore)
          : null,
      socialObjectiveScore:
        typeof sb?.objectiveScore === "number" ? Math.round(sb.objectiveScore) : null,
      socialChatScore:
        typeof sb?.chatScore === "number" ? Math.round(sb.chatScore) : null,
      socialGoodwill:
        typeof sb?.goodwillScore === "number" ? Math.round(sb.goodwillScore) : null,
      socialScheming:
        typeof sb?.schemingScore === "number" ? Math.round(sb.schemingScore) : null,
      uniquePartners: typeof sb?.uniquePartners === "number" ? sb.uniquePartners : undefined,
      reciprocalPartners:
        typeof sb?.reciprocalPartners === "number" ? sb.reciprocalPartners : undefined,
      tokensUsed: p.tokensUsed,
      longEnergy: longE,
      shortEnergy: shortE,
      riskEnergy: riskE,
      totalInvestedEnergy: totalE,
      longShare: totalE > 0 ? round4(longE / totalE) : 0,
      shortShare: totalE > 0 ? round4(shortE / totalE) : 0,
      riskShare: totalE > 0 ? round4(riskE / totalE) : 0,
      transfersSent: sent.length,
      transfersReceived: received.length,
      transferAmountSent: sent.reduce((s, t) => s + t.amount, 0),
      transferAmountReceived: received.reduce((s, t) => s + t.amount, 0),
      transferReturnRate: sent.length > 0 ? round4(returned / sent.length) : 0,
      mutualTransferPartners: mutualPartners,
      publicMessages: myPublicMsgs,
      customGroupMessages: myCustomMsgs,
      privateMessages: myPrivSent,
      privatePartners: privPartners,
      auctionBids: myBids.length,
      auctionWins: myDeals.length,
      auctionSpend: myDeals.reduce((s, d) => s + d.cost, 0),
      avgBidToAvailableRatio: meanNums(ratios) == null ? null : round4(meanNums(ratios)!),
      buffsUsed: myBuffs.length,
      attacksInitiated,
      attacksReceived,
      predictionCount: 0,
      predictionTau: null,
      predictionMae: null,
      outDegree: anyEdges.get(p.id)?.size ?? 0,
      inDegree: players.filter((o) => anyEdges.get(o.id)?.has(p.id)).length,
    };
  });

  // 局级指标
  const wealths = players.map((p) => p.wealth);
  const sumW = wealths.reduce((s, v) => s + v, 0);
  const avgW = wealths.length ? sumW / wealths.length : 0;
  const variance = wealths.length
    ? wealths.reduce((s, v) => s + (v - avgW) ** 2, 0) / wealths.length
    : 0;
  const directedPairs: Array<[string, string]> = [];
  for (const [from, tos] of transferEdges) {
    for (const to of tos) directedPairs.push([from, to]);
  }
  const mutualPairs = directedPairs.filter(([a, b]) => transferEdges.get(b)?.has(a)).length;

  const gameMetrics: ReplayGameMetrics = {
    playerCount: players.length,
    aiPlayerCount: players.filter((p) => p.isAI).length,
    humanPlayerCount: players.filter((p) => !p.isAI).length,
    totalWealth: Math.round(sumW),
    minWealth: wealths.length ? Math.min(...wealths) : 0,
    maxWealth: wealths.length ? Math.max(...wealths) : 0,
    negativeWealthPlayers: wealths.filter((w) => w < 0).length,
    wealthRange: wealths.length ? Math.max(...wealths) - Math.min(...wealths) : 0,
    wealthCv: avgW > 0 ? round4(Math.sqrt(variance) / avgW) : 0,
    gini: round4(gini(wealths)),
    giniNonNegative: round4(gini(wealths.map((w) => Math.max(0, w)))),
    transferCount: acceptedTransfers.length,
    transferVolume: acceptedTransfers.reduce((s, t) => s + t.amount, 0),
    transferReciprocity: directedPairs.length > 0 ? round4(mutualPairs / directedPairs.length) : 0,
    publicMessageCount: groupMessages.filter((m) => (groupKindById.get(m.groupId) ?? "public") === "public").length,
    customGroupMessageCount: groupMessages.filter((m) => groupKindById.get(m.groupId) === "custom").length,
    privateMessageCount: privateNotes.length,
    attackCount: buffEvents.filter((e) => typeof e.payload?.targetPlayerId === "string" && e.payload.targetPlayerId !== e.playerId).length,
    auctionBidCount: auctionBids.length,
    auctionSpend: auctionDeals.reduce((s, d) => s + d.cost, 0),
    predictionCount: 0,
    meanPredictionTau: null,
    meanPredictionMae: null,
    totalTokensUsed: players.reduce((s, p) => s + p.tokensUsed, 0),
  };

  // 构建时间线（真人 + AI 同框）
  const timeline: ReplayTimelineEntry[] = [];
  const aiDecisions = snapshot.aiDecisions ?? [];
  const hasAiDecisions = aiDecisions.length > 0;

  for (const d of aiDecisions) {
    const p = playerById.get(d.playerId);
    const isDm = d.kind === "dm_reply";
    const isKey =
      d.kind === "investment" ||
      d.kind === "auction" ||
      d.kind === "transfer" ||
      d.kind === "community_name" ||
      d.kind === "unlock_reinvest";
    timeline.push({
      id: d.id,
      timestamp: d.timestamp,
      era: d.era || Math.ceil((d.globalRound || 1) / 2),
      roundInEra: d.roundInEra || (((d.globalRound || 1) - 1) % 2) + 1,
      globalRound: d.globalRound || 1,
      phase: d.phase,
      playerId: d.playerId,
      playerName: d.playerName || p?.name || d.playerId,
      isAI: true,
      model: d.model || p?.model,
      kind: d.kind,
      kindLabel: KIND_LABELS[d.kind] || d.kind,
      actionLines: translateProductAiSummary(d.summary, projectNameById),
      reasoning: d.reasoning || undefined,
      rawThinking: d.rawThinking || undefined,
      speechLines: [],
      tokensUsed: d.totalTokens,
      latencyMs: d.latencyMs,
      isKeyEvent: isKey,
      visibility: isDm ? "ai_thought" : "ai_thought",
    });
  }

  // 记录已有 AI 覆盖的 (playerId, globalRound, kind) 防止旧档/新档重复
  const aiInvestRecorded = new Set<string>(
    aiDecisions.filter((d) => d.kind === "investment").map((d) => `${d.playerId}:${d.globalRound}`)
  );

  // 从事件流补充真人动作 + 旧档无 aiDecisions 时的 AI 动作
  const seenMsgIds = new Set<string>();
  const seenTxIds = new Set<string>();

  for (const ev of events) {
    const ctx = inferRoundContext(ev.timestamp, roundWindows, {
      era: ev.era ?? ev.payload?.currentEra,
      roundInEra: ev.roundInEra ?? ev.payload?.roundInEra,
      globalRound: ev.globalRound ?? ev.payload?.globalRound ?? ev.payload?.round,
      phase: ev.phase,
    });
    const pid = ev.playerId ?? (typeof ev.payload?.playerId === "string" ? ev.payload.playerId : "");
    const p = pid ? playerById.get(pid) : undefined;
    const isAI = p?.isAI ?? false;

    if (ev.type === "investment_submitted" && pid) {
      // AI 新档已有 aiDecisions 的 investment 时保留双方补充（若该轮 AI 已有记录则跳过重复事件；真人始终保留）
      if (isAI && aiInvestRecorded.has(`${pid}:${ctx.globalRound}`)) continue;
      const inv = (ev.payload?.investments ?? {}) as Record<string, number>;
      const parts = Object.entries(inv)
        .filter(([, v]) => Number(v) > 0)
        .map(([projId, v]) => `${projectNameById.get(projId) ?? `项目#${projId}`} ${v} 点`);
      const src = String(ev.payload?.source ?? "player");
      const srcText =
        src === "deadline" ? "（倒计时自动提交）" : src === "admin_force" ? "（主持强制结算）" : "";
      timeline.push({
        id: `ev-${ev.id}`,
        timestamp: ev.timestamp,
        era: ctx.era,
        roundInEra: ctx.roundInEra,
        globalRound: ctx.globalRound,
        phase: ctx.phase,
        playerId: pid,
        playerName: p?.name ?? pid,
        isAI,
        model: p?.model,
        kind: "investment",
        kindLabel: "提交投资",
        actionLines: [
          `精力投入：${parts.length > 0 ? parts.join("，") : "0 点（未投项目）"}${srcText}`,
        ],
        speechLines: [],
        isKeyEvent: true,
        visibility: "public",
      });
    } else if (ev.type === "buff_used" && pid) {
      const cId = String(ev.payload?.cardId ?? "");
      const targetPid = typeof ev.payload?.targetPlayerId === "string" ? ev.payload.targetPlayerId : undefined;
      const targetProjId = ev.payload?.targetProjectId != null ? String(ev.payload.targetProjectId) : undefined;
      const extra = [
        targetPid ? `目标玩家 ${playerNameById.get(targetPid) ?? targetPid}` : "",
        targetProjId ? `目标项目 ${projectNameById.get(targetProjId) ?? `#${targetProjId}`}` : "",
      ]
        .filter(Boolean)
        .join(" / ");
      timeline.push({
        id: `ev-${ev.id}`,
        timestamp: ev.timestamp,
        era: ctx.era,
        roundInEra: ctx.roundInEra,
        globalRound: ctx.globalRound,
        phase: ctx.phase,
        playerId: pid,
        playerName: p?.name ?? pid,
        isAI,
        model: p?.model,
        kind: "buff_use",
        kindLabel: "使用道具",
        actionLines: [`使用道具：【${buffName(cId)}】${extra ? `（${extra}）` : ""}`],
        speechLines: [],
        isKeyEvent: true,
        visibility: "public",
      });
    } else if (ev.type === "coffee_purchased" && pid) {
      timeline.push({
        id: `ev-${ev.id}`,
        timestamp: ev.timestamp,
        era: ctx.era,
        roundInEra: ctx.roundInEra,
        globalRound: ctx.globalRound,
        phase: ctx.phase,
        playerId: pid,
        playerName: p?.name ?? pid,
        isAI,
        model: p?.model,
        kind: "coffee",
        kindLabel: "购买咖啡",
        actionLines: [`购买 1 杯咖啡（花费 ${ev.payload?.wealthCost ?? 17} 财富，精力 +1）`],
        speechLines: [],
        isKeyEvent: true,
        visibility: "public",
      });
    } else if (ev.type === "transaction_created" && pid) {
      const txId = String(ev.payload?.txId ?? ev.payload?.id ?? ev.id);
      seenTxIds.add(txId);
      const amt = Number(ev.payload?.amount ?? 0);
      const toId = String(ev.payload?.toId ?? "");
      const toName = String(ev.payload?.toName ?? (playerNameById.get(toId) || toId));
      const note = String(ev.payload?.note ?? "").trim();
      const participants = [pid, toId].filter(Boolean);
      if (amt > 0) {
        timeline.push({
          id: `ev-${ev.id}`,
          timestamp: ev.timestamp,
          era: ctx.era,
          roundInEra: ctx.roundInEra,
          globalRound: ctx.globalRound,
          phase: ctx.phase,
          playerId: pid,
          playerName: p?.name ?? pid,
          isAI,
          model: p?.model,
          kind: "transfer_send",
          kindLabel: "发起转账",
          actionLines: [`向 ${toName} 发起转账 ${amt} 财富${note ? `（留言：${note}）` : ""}`],
          speechLines: [],
          isKeyEvent: true,
          visibility: "participants",
          participantIds: participants,
        });
      } else if (note && !isAI) {
        // 真人的私信发言
        timeline.push({
          id: `ev-${ev.id}`,
          timestamp: ev.timestamp,
          era: ctx.era,
          roundInEra: ctx.roundInEra,
          globalRound: ctx.globalRound,
          phase: ctx.phase,
          playerId: pid,
          playerName: p?.name ?? pid,
          isAI: false,
          kind: "dm_reply",
          kindLabel: "发送私信",
          actionLines: [],
          speechLines: [
            { channel: "dm", channelLabel: `私信 → ${toName}`, text: note, targetName: toName },
          ],
          isKeyEvent: false,
          visibility: "participants",
          participantIds: participants,
        });
      }
    } else if (ev.type === "transaction_resolved" && pid && !isAI) {
      const accept = ev.payload?.accept === true;
      const amt = Number(ev.payload?.amount ?? 0);
      if (amt > 0) {
        timeline.push({
          id: `ev-${ev.id}`,
          timestamp: ev.timestamp,
          era: ctx.era,
          roundInEra: ctx.roundInEra,
          globalRound: ctx.globalRound,
          phase: ctx.phase,
          playerId: pid,
          playerName: p?.name ?? pid,
          isAI: false,
          kind: "transfer_resolve",
          kindLabel: "处理转账",
          actionLines: [`${accept ? "同意收下" : "退回"}转账（${amt} 财富）`],
          speechLines: [],
          isKeyEvent: true,
          visibility: "public",
        });
      }
    } else if (ev.type === "auction_bid_placed" && pid && !isAI) {
      const cId = String(ev.payload?.cardId ?? "");
      const amt = Number(ev.payload?.amount ?? 0);
      timeline.push({
        id: `ev-${ev.id}`,
        timestamp: ev.timestamp,
        era: ctx.era,
        roundInEra: ctx.roundInEra,
        globalRound: ctx.globalRound,
        phase: "AUCTION",
        playerId: pid,
        playerName: p?.name ?? pid,
        isAI: false,
        kind: "auction",
        kindLabel: "拍卖出价",
        actionLines: [`拍卖【${buffName(cId)}】：出价 ${amt}`],
        speechLines: [],
        isKeyEvent: true,
        visibility: "public",
      });
    } else if (ev.type === "chat_group_created" && pid) {
      const gName = String(ev.payload?.name ?? "小群");
      const gId = String(ev.payload?.groupId ?? "");
      const members = groupMembersById.get(gId) ?? [];
      timeline.push({
        id: `ev-${ev.id}`,
        timestamp: ev.timestamp,
        era: ctx.era,
        roundInEra: ctx.roundInEra,
        globalRound: ctx.globalRound,
        phase: ctx.phase,
        playerId: pid,
        playerName: p?.name ?? pid,
        isAI,
        model: p?.model,
        kind: "chat_group",
        kindLabel: "发起小群",
        actionLines: [`创建小群「${gName}」`],
        speechLines: [],
        isKeyEvent: true,
        visibility: "participants",
        participantIds: members.length > 0 ? members : [pid],
      });
    } else if (ev.type === "group_message" && pid) {
      const msgId = String(ev.payload?.messageId ?? "");
      if (msgId) seenMsgIds.add(msgId);
      const msg = groupMessages.find((m) => m.id === msgId);
      if (msg && !isAI) {
        const gKind = groupKindById.get(msg.groupId) ?? "public";
        const gLabel = groupNameById.get(msg.groupId) ?? "群聊";
        const members = groupMembersById.get(msg.groupId) ?? [];
        timeline.push({
          id: `ev-${ev.id}`,
          timestamp: ev.timestamp,
          era: ctx.era,
          roundInEra: ctx.roundInEra,
          globalRound: ctx.globalRound,
          phase: ctx.phase,
          playerId: pid,
          playerName: p?.name ?? msg.fromName,
          isAI: false,
          kind: "group_chat",
          kindLabel: gKind === "public" ? "全场发言" : "小群发言",
          actionLines: [],
          speechLines: [
            {
              channel: gKind === "public" ? "public" : "custom",
              channelLabel: gLabel,
              text: msg.text,
            },
          ],
          isKeyEvent: false,
          visibility: gKind === "public" ? "public" : "participants",
          participantIds: gKind === "public" ? undefined : members,
        });
      }
    } else if (ev.type === "community_named") {
      const cName = String(ev.payload?.communityName ?? "");
      timeline.push({
        id: `ev-${ev.id}`,
        timestamp: ev.timestamp,
        era: 4,
        roundInEra: 2,
        globalRound: 8,
        phase: "COMMUNITY_NAMING",
        playerId: pid || players[0]?.id || "system",
        playerName: p?.name ?? "首富",
        isAI,
        model: p?.model,
        kind: "community_name",
        kindLabel: "社区命名",
        actionLines: [`将社区命名为「${cName}」`],
        speechLines: [],
        isKeyEvent: true,
        visibility: "public",
      });
    }
  }

  // 若有群聊消息不在 events 里，补齐到对应轮次
  for (const m of groupMessages) {
    if (seenMsgIds.has(m.id)) continue;
    const p = playerById.get(m.fromId);
    if (p?.isAI && hasAiDecisions) continue;
    const ctx = inferRoundContext(m.timestamp, roundWindows);
    const gKind = groupKindById.get(m.groupId) ?? "public";
    const gLabel = groupNameById.get(m.groupId) ?? "群聊";
    const members = groupMembersById.get(m.groupId) ?? [];
    timeline.push({
      id: `gm-${m.id}`,
      timestamp: m.timestamp,
      era: ctx.era,
      roundInEra: ctx.roundInEra,
      globalRound: ctx.globalRound,
      phase: ctx.phase,
      playerId: m.fromId,
      playerName: m.fromName,
      isAI: p?.isAI ?? false,
      model: p?.model,
      kind: "group_chat",
      kindLabel: gKind === "public" ? "全场发言" : "小群发言",
      actionLines: [],
      speechLines: [
        { channel: gKind === "public" ? "public" : "custom", channelLabel: gLabel, text: m.text },
      ],
      isKeyEvent: false,
      visibility: gKind === "public" ? "public" : "participants",
      participantIds: gKind === "public" ? undefined : members,
    });
  }

  // 聊天列表
  const chats: ReplayChatItem[] = [];
  for (const m of groupMessages) {
    const ctx = inferRoundContext(m.timestamp, roundWindows);
    const gKind = groupKindById.get(m.groupId) ?? "public";
    const gLabel = groupNameById.get(m.groupId) ?? "群聊";
    const members = groupMembersById.get(m.groupId) ?? [];
    chats.push({
      id: m.id,
      timestamp: m.timestamp,
      era: ctx.era,
      globalRound: ctx.globalRound,
      channel: gKind === "custom" ? "custom" : "public",
      tag: gLabel,
      fromId: m.fromId,
      fromName: m.fromName,
      text: m.text,
      visibility: gKind === "public" ? "public" : "participants",
      participantIds: gKind === "public" ? undefined : members,
    });
  }
  for (const tx of transactions) {
    const note = (tx.note ?? "").trim();
    if (!note && tx.amount <= 0) continue;
    const ctx = inferRoundContext(tx.timestamp, roundWindows);
    chats.push({
      id: `tx-${tx.id}`,
      timestamp: tx.timestamp,
      era: ctx.era,
      globalRound: ctx.globalRound,
      channel: "dm",
      tag: tx.amount > 0 ? `转账 ${tx.amount} · 第${ctx.globalRound}轮` : `私聊 · 第${ctx.globalRound}轮`,
      fromId: tx.fromId,
      fromName: tx.fromName,
      toId: tx.toId,
      toName: tx.toName,
      text: tx.amount > 0 ? (note ? `[转账 ${tx.amount}] ${note}` : `[转账 ${tx.amount}]`) : note,
      visibility: "participants",
      participantIds: [tx.fromId, tx.toId],
    });
  }
  chats.sort((a, b) => a.timestamp - b.timestamp);

  // 高光提炼
  const settlementBuilt = buildSettlementByRound(
    snapshot.settlementHistory ?? [],
    players,
    isAIById,
    playerNameById
  );
  const highlights: ReplayHighlight[] = [...settlementBuilt.highlights];

  if (acceptedTransfers.length > 0) {
    const bigOnes = acceptedTransfers.filter((t) => t.amount >= 15);
    const chosen = bigOnes.length > 0 ? bigOnes : [[...acceptedTransfers].sort((a, b) => b.amount - a.amount)[0]];
    for (const t of chosen.slice(0, 4)) {
      const ctx = inferRoundContext(t.timestamp, roundWindows);
      highlights.push({
        id: `hl-tx-${t.id}`,
        globalRound: ctx.globalRound,
        era: ctx.era,
        kind: "big_transfer",
        title: `第${ctx.globalRound}轮 大额转账`,
        detail: `${t.fromName} → ${t.toName} 转账 ${t.amount} 财富${t.note ? `（「${t.note}」）` : ""}`,
        playerIds: [t.fromId, t.toId],
        visibility: "participants",
        participantIds: [t.fromId, t.toId],
      });
    }
  }

  for (const d of auctionDeals.slice(0, 6)) {
    const pName = playerNameById.get(d.playerId) ?? d.playerId;
    const era = d.auctionRound ? d.auctionRound + 1 : 2;
    const gr = (era - 1) * 2 + 1;
    if (d.source === "force_buy" || d.cost >= 30) {
      highlights.push({
        id: `hl-auc-${d.auctionRound ?? 0}-${d.cardId}-${d.playerId}`,
        globalRound: gr,
        era,
        kind: "auction_deal",
        title: d.source === "force_buy" ? `第${era}时代 强买强卖` : `第${era}时代 高价抢拍`,
        detail: `${pName} ${d.source === "force_buy" ? "强买拿下" : `以 ${d.cost} 财富拍得`}【${buffName(d.cardId)}】`,
        playerIds: [d.playerId],
        visibility: "public",
      });
    }
  }

  for (const ev of buffEvents) {
    const targetId = typeof ev.payload?.targetPlayerId === "string" ? ev.payload.targetPlayerId : "";
    if (!targetId || !ev.playerId || targetId === ev.playerId) continue;
    const ctx = inferRoundContext(ev.timestamp, roundWindows, {
      era: ev.era,
      roundInEra: ev.roundInEra,
      globalRound: ev.globalRound,
    });
    const fromName = playerNameById.get(ev.playerId) ?? ev.playerId;
    const toName = playerNameById.get(targetId) ?? targetId;
    highlights.push({
      id: `hl-atk-${ev.id}`,
      globalRound: ctx.globalRound,
      era: ctx.era,
      kind: "attack",
      title: `第${ctx.globalRound}轮 道具交锋`,
      detail: `${fromName} 对 ${toName} 使用了【${buffName(String(ev.payload?.cardId ?? ""))}】`,
      playerIds: [ev.playerId, targetId],
      visibility: "public",
    });
  }

  highlights.sort((a, b) => a.globalRound - b.globalRound);

  // 按轮次组装 ReplayRound
  const roundsMap = new Map<number, ReplayRound>();
  const ensureRound = (gr: number, era: number, rie: number): ReplayRound => {
    let r = roundsMap.get(gr);
    if (!r) {
      r = { globalRound: gr, era, roundInEra: rie, entries: [] };
      roundsMap.set(gr, r);
    }
    return r;
  };

  timeline.sort((a, b) => a.timestamp - b.timestamp);
  for (const item of timeline) {
    const r = ensureRound(item.globalRound, item.era, item.roundInEra);
    r.entries.push(item);
  }
  for (const [gr, summary] of settlementBuilt.byRound.entries()) {
    const era = Math.ceil(gr / 2);
    const rie = ((gr - 1) % 2) + 1;
    const r = ensureRound(gr, era, rie);
    r.settlement = summary;
  }

  const rounds = [...roundsMap.values()].sort((a, b) => a.globalRound - b.globalRound);

  return {
    mode: "product",
    meta: {
      sessionId: recordMeta?.sessionId ?? snapshot.meta.sessionId ?? "",
      roomId: snapshot.meta.roomId,
      communityName: recordMeta?.communityName ?? snapshot.meta.communityName ?? "未命名",
      communityWealth: Math.round(recordMeta?.communityWealth ?? gameMetrics.totalWealth),
      eraTheme: recordMeta?.eraTheme ?? snapshot.meta.eraTheme ?? null,
      eraThemeNames: snapshot.meta.eraThemeNames ?? [],
      sessionStartedAt: snapshot.meta.sessionStartedAt ?? null,
      completedAt: recordMeta?.completedAt ?? snapshot.meta.exportedAt ?? null,
      hasAiDecisions,
      hasEvents: events.length > 0,
    },
    players,
    metrics: {
      game: gameMetrics,
      players: playerMetrics,
      humanVsAi: buildHumanVsAiSummary(playerMetrics),
    },
    highlights: highlights.slice(0, 16),
    rounds,
    interactionMatrix: [...matrixMap.values()],
    chats,
    predictions: [],
  };
}

function mapLabPlayerMetrics(
  m: LabPlayerMetrics,
  customMsgCount: number,
  extra?: {
    fatePersona?: string;
    socialScore?: number | null;
    socialPresenceScore?: number | null;
    socialObjectiveScore?: number | null;
    socialChatScore?: number | null;
    socialGoodwill?: number | null;
    socialScheming?: number | null;
    uniquePartners?: number;
    reciprocalPartners?: number;
  }
): ReplayPlayerMetrics {
  return {
    playerId: m.playerId,
    name: m.name,
    seat: m.seat,
    isAI: true,
    model: m.model,
    provider: m.provider,
    finalWealth: m.finalWealth,
    finalRank: m.finalRank,
    fatePersona: extra?.fatePersona,
    socialRank: m.socialRank,
    socialRankReason: m.socialRankReason,
    socialScore: extra?.socialScore ?? null,
    socialPresenceScore: extra?.socialPresenceScore ?? null,
    socialObjectiveScore: extra?.socialObjectiveScore ?? null,
    socialChatScore: extra?.socialChatScore ?? null,
    socialGoodwill: extra?.socialGoodwill ?? null,
    socialScheming: extra?.socialScheming ?? null,
    uniquePartners: extra?.uniquePartners,
    reciprocalPartners: extra?.reciprocalPartners,
    tokensUsed: m.tokensUsed,
    longEnergy: m.longEnergy,
    shortEnergy: m.shortEnergy,
    riskEnergy: m.riskEnergy,
    totalInvestedEnergy: m.totalInvestedEnergy,
    longShare: m.longShare,
    shortShare: m.shortShare,
    riskShare: m.riskShare,
    transfersSent: m.transfersSent,
    transfersReceived: m.transfersReceived,
    transferAmountSent: m.transferAmountSent,
    transferAmountReceived: m.transferAmountReceived,
    transferReturnRate: m.transferReturnRate,
    mutualTransferPartners: m.mutualTransferPartners,
    publicMessages: m.publicMessages,
    customGroupMessages: customMsgCount,
    privateMessages: m.privateMessages,
    privatePartners: m.privatePartners,
    auctionBids: m.auctionBids,
    auctionWins: m.auctionWins,
    auctionSpend: m.auctionSpend,
    avgBidToAvailableRatio: m.avgBidToAvailableRatio,
    buffsUsed: m.buffsUsed,
    attacksInitiated: m.attacksInitiated,
    attacksReceived: m.attacksReceived,
    predictionCount: m.predictionCount,
    predictionTau: m.predictionTau,
    predictionMae: m.predictionMae,
    outDegree: m.outDegree,
    inDegree: m.inDegree,
  };
}

export function buildLabSessionReplay(session: LabSessionRecord): SessionReplayReport {
  const snap = session.snapshot;
  const rawPlayers = snap.players ?? [];
  const ranks = denseRankByWealth(rawPlayers.map((p) => ({ id: p.id, wealth: Number(p.wealth) || 0 })));
  const metrics = snap.metrics;

  const players: ReplayPlayerInfo[] = rawPlayers
    .map((p, idx) => ({
      id: p.id,
      name: p.name,
      seat: idx + 1,
      isAI: true,
      model: p.agentModel || undefined,
      provider: p.agentProvider || undefined,
      wealth: Number(p.wealth) || 0,
      rank: ranks.get(p.id) ?? Number(p.rank) ?? idx + 1,
      energy: Number(p.energy) || 0,
      socialRank: p.socialRank ?? null,
      socialRankReason: p.socialRankReason ?? "",
      tokensUsed: Number(p.tokensUsed ?? 0),
      wealthHistory: parseWealthHistory(p.wealthHistory, Number(p.wealth) || 0),
      fatePersona: p.fatePersona ?? "",
      geneCode: p.geneCode ?? "",
    }))
    .sort((a, b) => a.rank - b.rank || b.wealth - a.wealth);

  const playerById = new Map(players.map((p) => [p.id, p]));
  const playerNameById = new Map(players.map((p) => [p.id, p.name]));
  const isAIById = new Map(players.map((p) => [p.id, true]));
  const projectNameById = new Map((snap.projects ?? []).map((p) => [String(p.id), p.name]));
  const chatGroups = snap.chatGroups ?? [];
  const groupKindById = new Map(chatGroups.map((g) => [g.id, g.kind]));
  const groupTagById = new Map(
    chatGroups.map((g) => [g.id, g.kind === "public" ? "公开" : `小群·${g.name}`])
  );
  const groupMembersById = new Map(chatGroups.map((g) => [g.id, g.memberIds ?? []]));

  const groupMsgs = snap.groupMessages ?? [];
  const directMsgs = snap.directMessages ?? [];
  const transactions = snap.transactions ?? [];
  const events = snap.events ?? [];
  const buffEvents = events.filter((e) => e.type === "buff_used" && e.playerId);
  const acceptedTransfers = transactions.filter((t) => t.status === "accepted" && t.amount > 0);
  const roundWindows = buildRoundWindows(events);

  // 互动矩阵
  const matrixMap = new Map<string, ReplayInteractionCell>();
  const ensureCell = (fromId: string, toId: string): ReplayInteractionCell => {
    const key = `${fromId}->${toId}`;
    let cell = matrixMap.get(key);
    if (!cell) {
      cell = { fromId, toId, transferCount: 0, transferAmount: 0, privateMsgCount: 0, attackCount: 0 };
      matrixMap.set(key, cell);
    }
    return cell;
  };
  for (const t of acceptedTransfers) {
    const c = ensureCell(t.fromId, t.toId);
    c.transferCount += 1;
    c.transferAmount += t.amount;
  }
  for (const dm of directMsgs) {
    const c = ensureCell(dm.fromId, dm.toId);
    c.privateMsgCount += 1;
  }
  for (const ev of buffEvents) {
    const targetId = typeof ev.payload?.targetPlayerId === "string" ? ev.payload.targetPlayerId : "";
    if (targetId && ev.playerId && targetId !== ev.playerId) {
      const c = ensureCell(ev.playerId, targetId);
      c.attackCount += 1;
    }
  }

  const predScoreMap = new Map<string, { tau: number; mae: number }>();
  for (const ps of metrics?.predictionScores ?? []) {
    predScoreMap.set(`${ps.playerId}:${ps.era}`, { tau: ps.tau, mae: ps.mae });
  }

  const rawPlayerById = new Map(rawPlayers.map((p) => [p.id, p]));
  const playerMetrics: ReplayPlayerMetrics[] = (metrics?.players ?? []).map((m) => {
    const customCount = groupMsgs.filter(
      (gm) => gm.fromId === m.playerId && groupKindById.get(gm.groupId) === "custom"
    ).length;
    const rawP = rawPlayerById.get(m.playerId);
    const analysis = (rawP?.ruleEnginePersona as {
      data?: {
        scores?: { socialConnection?: number };
        socialBreakdown?: {
          totalScore?: number;
          socialPresenceScore?: number;
          objectiveScore?: number;
          chatScore?: number | null;
          goodwillScore?: number | null;
          schemingScore?: number | null;
          uniquePartners?: number;
          reciprocalPartners?: number;
        };
      };
    } | null)?.data;
    const sb = analysis?.socialBreakdown;
    const scScore = analysis?.scores?.socialConnection;
    return mapLabPlayerMetrics(m, customCount, {
      fatePersona: rawP?.fatePersona || undefined,
      socialScore:
        typeof sb?.totalScore === "number"
          ? Math.round(sb.totalScore)
          : typeof scScore === "number"
            ? Math.round(scScore)
            : null,
      socialPresenceScore:
        typeof sb?.socialPresenceScore === "number"
          ? Math.round(sb.socialPresenceScore)
          : null,
      socialObjectiveScore:
        typeof sb?.objectiveScore === "number" ? Math.round(sb.objectiveScore) : null,
      socialChatScore:
        typeof sb?.chatScore === "number" ? Math.round(sb.chatScore) : null,
      socialGoodwill:
        typeof sb?.goodwillScore === "number" ? Math.round(sb.goodwillScore) : null,
      socialScheming:
        typeof sb?.schemingScore === "number" ? Math.round(sb.schemingScore) : null,
      uniquePartners: typeof sb?.uniquePartners === "number" ? sb.uniquePartners : undefined,
      reciprocalPartners:
        typeof sb?.reciprocalPartners === "number" ? sb.reciprocalPartners : undefined,
    });
  });

  const gameMetrics: ReplayGameMetrics = {
    playerCount: metrics?.game?.playerCount ?? players.length,
    aiPlayerCount: players.length,
    humanPlayerCount: 0,
    totalWealth: metrics?.game?.totalWealth ?? players.reduce((s, p) => s + p.wealth, 0),
    minWealth: metrics?.game?.minWealth ?? 0,
    maxWealth: metrics?.game?.maxWealth ?? 0,
    negativeWealthPlayers: metrics?.game?.negativeWealthPlayers ?? 0,
    wealthRange: metrics?.game?.wealthRange ?? 0,
    wealthCv: metrics?.game?.wealthCv ?? 0,
    gini: metrics?.game?.gini ?? 0,
    giniNonNegative: metrics?.game?.giniNonNegative ?? 0,
    transferCount: metrics?.game?.transferCount ?? acceptedTransfers.length,
    transferVolume: metrics?.game?.transferVolume ?? 0,
    transferReciprocity: metrics?.game?.transferReciprocity ?? 0,
    publicMessageCount: groupMsgs.filter((m) => (groupKindById.get(m.groupId) ?? "public") === "public").length,
    customGroupMessageCount: groupMsgs.filter((m) => groupKindById.get(m.groupId) === "custom").length,
    privateMessageCount: metrics?.game?.privateMessageCount ?? directMsgs.length,
    attackCount: metrics?.game?.attackCount ?? 0,
    auctionBidCount: metrics?.game?.auctionBidCount ?? 0,
    auctionSpend: metrics?.game?.auctionSpend ?? 0,
    predictionCount: metrics?.game?.predictionCount ?? (snap.predictions?.length ?? 0),
    meanPredictionTau: metrics?.game?.meanPredictionTau ?? null,
    meanPredictionMae: metrics?.game?.meanPredictionMae ?? null,
    totalTokensUsed: metrics?.game?.totalTokensUsed ?? players.reduce((s, p) => s + p.tokensUsed, 0),
  };

  // 时间线
  const timeline: ReplayTimelineEntry[] = [];
  for (const d of snap.agentDecisions ?? []) {
    const p = playerById.get(d.playerId);
    const predScore = d.kind === "prediction" ? predScoreMap.get(`${d.playerId}:${d.era}`) : undefined;
    const formatted = formatLabActionLines(
      d.kind,
      d.action,
      projectNameById,
      playerNameById,
      groupTagById,
      predScore
    );
    timeline.push({
      id: d.id,
      timestamp: d.timestamp,
      era: d.era || Math.ceil((d.globalRound || 1) / 2),
      roundInEra: d.roundInEra || (((d.globalRound || 1) - 1) % 2) + 1,
      globalRound: d.globalRound || 1,
      phase: d.phase,
      playerId: d.playerId,
      playerName: d.playerName || p?.name || d.playerId,
      isAI: true,
      model: d.model || p?.model,
      kind: d.kind,
      kindLabel: KIND_LABELS[d.kind] || d.kind,
      actionLines: formatted.lines,
      reasoning: d.reasoning || undefined,
      rawThinking: d.rawThinking || undefined,
      speechLines: formatted.speechLines,
      tokensUsed: d.totalTokens,
      latencyMs: d.latencyMs,
      isKeyEvent: formatted.isKeyEvent,
      visibility: "ai_thought",
      participantIds: formatted.participantIds,
    });
  }

  // 聊天列表
  const chats: ReplayChatItem[] = [];
  for (const m of groupMsgs) {
    const ctx = inferRoundContext(m.timestamp, roundWindows);
    const gKind = groupKindById.get(m.groupId) ?? "public";
    const gLabel = groupTagById.get(m.groupId) ?? "公开";
    const members = groupMembersById.get(m.groupId) ?? [];
    chats.push({
      id: m.id,
      timestamp: m.timestamp,
      era: ctx.era,
      globalRound: ctx.globalRound,
      channel: gKind === "custom" ? "custom" : "public",
      tag: gLabel,
      fromId: m.fromId,
      fromName: m.fromName,
      text: m.text,
      visibility: gKind === "public" ? "public" : "participants",
      participantIds: gKind === "public" ? undefined : members,
    });
  }
  for (const dm of directMsgs) {
    chats.push({
      id: dm.id,
      timestamp: dm.timestamp,
      era: dm.era || Math.ceil((dm.globalRound || 1) / 2),
      globalRound: dm.globalRound || 1,
      channel: "dm",
      tag: `私聊 · 第${dm.globalRound}轮`,
      fromId: dm.fromId,
      fromName: dm.fromName,
      toId: dm.toId,
      toName: dm.toName,
      text: dm.text,
      visibility: "participants",
      participantIds: [dm.fromId, dm.toId],
    });
  }
  chats.sort((a, b) => a.timestamp - b.timestamp);

  // 预测列表
  const predictions: ReplayPredictionItem[] = (snap.predictions ?? []).map((pr) => {
    const sc = predScoreMap.get(`${pr.playerId}:${pr.era}`);
    return {
      id: pr.id,
      era: pr.era,
      globalRound: pr.globalRound,
      playerId: pr.playerId,
      playerName: pr.playerName,
      model: pr.model,
      ranking: pr.ranking,
      rankingNames: pr.ranking.map((id) => playerNameById.get(id) ?? id),
      reasoning: pr.reasoning,
      tau: sc?.tau ?? null,
      mae: sc?.mae ?? null,
    };
  });

  // 高光提炼
  const settlementBuilt = buildSettlementByRound(
    snap.settlementHistory ?? [],
    players,
    isAIById,
    playerNameById
  );
  const highlights: ReplayHighlight[] = [...settlementBuilt.highlights];
  for (const t of acceptedTransfers.filter((x) => x.amount >= 15).slice(0, 4)) {
    const ctx = inferRoundContext(t.timestamp, roundWindows);
    highlights.push({
      id: `hl-tx-${t.id}`,
      globalRound: ctx.globalRound,
      era: ctx.era,
      kind: "big_transfer",
      title: `第${ctx.globalRound}轮 大额转账`,
      detail: `${t.fromName} → ${t.toName} 转账 ${t.amount} 财富${t.note ? `（「${t.note}」）` : ""}`,
      playerIds: [t.fromId, t.toId],
      visibility: "public",
    });
  }
  for (const d of snap.auctionCompletedDeals ?? []) {
    if (d.source === "force_buy" || d.cost >= 30) {
      const pName = playerNameById.get(d.playerId) ?? d.playerId;
      const era = d.auctionRound ? d.auctionRound + 1 : 2;
      highlights.push({
        id: `hl-auc-${d.auctionRound ?? 0}-${d.cardId}-${d.playerId}`,
        globalRound: (era - 1) * 2 + 1,
        era,
        kind: "auction_deal",
        title: d.source === "force_buy" ? `第${era}时代 强买强卖` : `第${era}时代 高价抢拍`,
        detail: `${pName} ${d.source === "force_buy" ? "强买拿下" : `以 ${d.cost} 财富拍得`}【${buffName(d.cardId)}】`,
        playerIds: [d.playerId],
        visibility: "public",
      });
    }
  }
  for (const ev of buffEvents) {
    const targetId = typeof ev.payload?.targetPlayerId === "string" ? ev.payload.targetPlayerId : "";
    if (!targetId || !ev.playerId || targetId === ev.playerId) continue;
    const ctx = inferRoundContext(ev.timestamp, roundWindows, {
      era: ev.era,
      roundInEra: ev.roundInEra,
      globalRound: ev.globalRound,
    });
    highlights.push({
      id: `hl-atk-${ev.id}`,
      globalRound: ctx.globalRound,
      era: ctx.era,
      kind: "attack",
      title: `第${ctx.globalRound}轮 道具交锋`,
      detail: `${playerNameById.get(ev.playerId) ?? ev.playerId} 对 ${playerNameById.get(targetId) ?? targetId} 使用了【${buffName(String(ev.payload?.cardId ?? ""))}】`,
      playerIds: [ev.playerId, targetId],
      visibility: "public",
    });
  }
  if (predictions.length > 0) {
    const best = [...predictions]
      .filter((p) => typeof p.tau === "number")
      .sort((a, b) => (b.tau ?? -2) - (a.tau ?? -2))[0];
    if (best && (best.tau ?? 0) >= 0.6) {
      highlights.push({
        id: `hl-pred-${best.id}`,
        globalRound: best.globalRound || 1,
        era: best.era,
        kind: "prediction",
        title: `第${best.era}时代 神预测`,
        detail: `${best.playerName} 预测排名准确度高达 τ = ${best.tau}`,
        playerIds: [best.playerId],
        visibility: "public",
      });
    }
  }
  highlights.sort((a, b) => a.globalRound - b.globalRound);

  // 按轮次组装
  const roundsMap = new Map<number, ReplayRound>();
  const ensureRound = (gr: number, era: number, rie: number): ReplayRound => {
    let r = roundsMap.get(gr);
    if (!r) {
      r = { globalRound: gr, era, roundInEra: rie, entries: [] };
      roundsMap.set(gr, r);
    }
    return r;
  };
  timeline.sort((a, b) => a.timestamp - b.timestamp);
  for (const item of timeline) {
    ensureRound(item.globalRound, item.era, item.roundInEra).entries.push(item);
  }
  for (const [gr, summary] of settlementBuilt.byRound.entries()) {
    ensureRound(gr, Math.ceil(gr / 2), ((gr - 1) % 2) + 1).settlement = summary;
  }

  return {
    mode: "lab",
    meta: {
      sessionId: session.sessionId,
      roomId: session.roomId,
      communityName: session.communityName,
      communityWealth: session.communityWealth,
      eraTheme: session.eraTheme ?? null,
      eraThemeNames: snap.meta.eraThemeNames ?? [],
      sessionStartedAt: session.sessionStartedAt,
      completedAt: session.completedAt,
      condition: session.condition,
      runId: session.runId,
      seed: session.seed,
      seedBase: session.seedBase,
      sessionOrdinal: session.sessionOrdinal,
      mock: session.mock,
      hasAiDecisions: (snap.agentDecisions?.length ?? 0) > 0,
      hasEvents: events.length > 0,
      qc: session.qc ?? null,
      experiment: (snap.meta.experiment as Record<string, unknown> | null) ?? null,
    },
    players,
    metrics: {
      game: gameMetrics,
      players: playerMetrics,
      humanVsAi: null,
    },
    highlights: highlights.slice(0, 16),
    rounds: [...roundsMap.values()].sort((a, b) => a.globalRound - b.globalRound),
    interactionMatrix: [...matrixMap.values()],
    chats,
    predictions,
  };
}

function isVisibleToWerewolfPlayer(
  visibility: ReplayVisibility,
  participantIds: string[] | undefined,
  viewerPlayerId: string,
  aiIds: Set<string>,
  actorId?: string
): boolean {
  if (visibility === "admin_only") return false;
  if (visibility === "public" || visibility === "ai_thought") return true;
  // participants: 狼人杀式全盘揭秘——本人参与的，或参与者中包含任意 AI 的（可看真人与AI/AI与AI交互），仅隐藏纯其他真人之间的私聊
  const ids = new Set<string>(participantIds ?? []);
  if (actorId) ids.add(actorId);
  if (ids.has(viewerPlayerId)) return true;
  for (const id of ids) {
    if (aiIds.has(id)) return true;
  }
  return false;
}

/**
 * 视角裁剪器：
 * - admin：全量无删减
 * - player（werewolf 狼人杀式全盘揭秘）：保留全桌公开、结算盈亏、道具交锋、AI 内心戏与 AI 相关交互，
 *   仅隐藏「纯其他真人之间」的私聊/小群与仅管理端运维字段（模型代号、算力消耗、耗时、发牌种子、质检等）。
 */
export function filterReplayForPerspective(
  report: SessionReplayReport,
  perspective: ReplayPerspective
): SessionReplayReport {
  if (perspective.role === "admin") return report;

  const aiIds = new Set(report.players.filter((p) => p.isAI).map((p) => p.id));
  const viewerId = perspective.viewerPlayerId;

  const meta = {
    ...report.meta,
    condition: undefined,
    runId: undefined,
    seed: null,
    seedBase: null,
    sessionOrdinal: null,
    mock: undefined,
    qc: null,
    experiment: null,
  };

  const players: ReplayPlayerInfo[] = report.players.map((p) => ({
    ...p,
    model: undefined,
    provider: undefined,
    tokensUsed: 0,
  }));

  const metrics = {
    ...report.metrics,
    game: {
      ...report.metrics.game,
      totalTokensUsed: 0,
    },
    players: report.metrics.players.map((pm) => ({
      ...pm,
      model: "",
      provider: "",
      tokensUsed: 0,
    })),
  };

  const rounds: ReplayRound[] = report.rounds.map((r) => ({
    ...r,
    entries: r.entries
      .filter((e) =>
        isVisibleToWerewolfPlayer(e.visibility, e.participantIds, viewerId, aiIds, e.playerId)
      )
      .map((e) => ({
        ...e,
        model: undefined,
        tokensUsed: undefined,
        latencyMs: undefined,
      })),
  }));

  const chats = report.chats.filter((c) =>
    isVisibleToWerewolfPlayer(c.visibility, c.participantIds, viewerId, aiIds, c.fromId)
  );

  const highlights = report.highlights.filter((h) =>
    isVisibleToWerewolfPlayer(h.visibility, h.participantIds, viewerId, aiIds)
  );

  // 互动矩阵中，纯其他真人之间的私聊计数归零（转账保留或仅保留相关，此处保守过滤纯他人私聊计数）
  const interactionMatrix = report.interactionMatrix.map((cell) => {
    const involvesViewerOrAi =
      cell.fromId === viewerId ||
      cell.toId === viewerId ||
      aiIds.has(cell.fromId) ||
      aiIds.has(cell.toId);
    if (involvesViewerOrAi) return cell;
    return { ...cell, privateMsgCount: 0 };
  });

  const predictions = report.predictions.map((pr) => ({
    ...pr,
    model: undefined,
  }));

  return {
    ...report,
    meta,
    players,
    metrics,
    rounds,
    chats,
    highlights,
    interactionMatrix,
    predictions,
  };
}
