import type { AuctionBidRecord, GameState, GroupMessage, Player, Transaction } from "../state/gameState.js";
import {
  AwardedPlayerTag,
  TAG_BY_ID,
  computeFunTagTier,
  resolveTagDisplayName,
} from "./tagCatalog.js";

interface NormalizedTx {
  id: string;
  fromId: string;
  toId: string;
  amount: number;
  note: string;
  status: "pending" | "accepted" | "rejected";
}

interface BurstDetail {
  round: number;
  projectName: string;
}

export interface PlayerTagMetrics {
  playerCount: number;
  rank: number;
  isTopFinish: boolean;
  isBottomTwo: boolean;
  antifragileShortSoldProject?: { projectName: string; invested: number };
  round4Rank?: number;
  round4Wealth?: number;
  totalBids: number;
  wonAuctionCount: number;
  wonAuctionPaidCount: number;
  allPaidWinsWithin10Pct: boolean;
  totalAuctionSpend: number;
  avgAvailAtBid: number;
  auctionSpendToAvgAvailRatio: number;
  alliancePartnerPairCount?: { rounds: number; interactions: number; partnerNames: string[] };
  publicChatCount: number;
  customGroupChatCount: number;
  dmChatCount: number;
  totalSpeech: number;
  tableAvgSpeech: number;
  investedRounds: number;
  burstCount: number;
  burstDetails: BurstDetail[];
  usedCardCount: number;
  speechInconsistencyCount: number;
  netCoffee: number;
  koiHit?: { cost: number; prize: number };
  lotteryZeroCount: number;
  slackUsedCount: number;
  slackHitCount: number;
  outgoingTransferCount: number;
  outgoingTransferSum: number;
  energyUtilization: number;
}

export function isTopFinishRank(rank: number, playerCount: number): boolean {
  if (rank <= 0) return false;
  return playerCount >= 6 ? rank <= 3 : rank <= 2;
}

export function isBottomTwoRank(rank: number, playerCount: number): boolean {
  if (rank <= 0 || playerCount <= 0) return false;
  return rank >= Math.max(2, playerCount - 1);
}

function collectGroupMessages(game: GameState): GroupMessage[] {
  const byId = new Map<string, GroupMessage>();
  for (const m of game.groupMessages ?? []) {
    if (m?.id) byId.set(m.id, m);
  }
  for (const ev of game.sessionTelemetry?.events ?? []) {
    if (ev.type !== "group_message") continue;
    const msgId = String(ev.payload?.messageId ?? ev.payload?.id ?? ev.id);
    if (!byId.has(msgId)) {
      byId.set(msgId, {
        id: msgId,
        groupId: String(ev.payload?.groupId ?? ""),
        fromId: String(ev.playerId ?? ev.payload?.fromId ?? ""),
        fromName: String(ev.payload?.fromName ?? ""),
        text: String(ev.payload?.text ?? ""),
        timestamp: ev.timestamp,
      });
    }
  }
  return Array.from(byId.values());
}

function collectTransactions(game: GameState): NormalizedTx[] {
  const byId = new Map<string, NormalizedTx>();
  for (const tx of game.transactions ?? []) {
    byId.set(tx.id, {
      id: tx.id,
      fromId: tx.fromId,
      toId: tx.toId,
      amount: Number(tx.amount) || 0,
      note: String(tx.note ?? ""),
      status: tx.status,
    });
  }
  for (const ev of game.sessionTelemetry?.events ?? []) {
    if (ev.type === "transaction_created") {
      const txId = String(ev.payload?.txId ?? ev.payload?.id ?? ev.id);
      if (!byId.has(txId)) {
        byId.set(txId, {
          id: txId,
          fromId: String(ev.playerId ?? ev.payload?.fromId ?? ""),
          toId: String(ev.payload?.toId ?? ""),
          amount: Number(ev.payload?.amount ?? 0) || 0,
          note: String(ev.payload?.note ?? ""),
          status: (ev.payload?.status as NormalizedTx["status"]) ?? "pending",
        });
      }
    } else if (ev.type === "transaction_resolved") {
      const txId = String(ev.payload?.txId ?? "");
      const existing = byId.get(txId);
      if (existing) {
        const nextStatus = ev.payload?.status;
        if (nextStatus === "accepted" || nextStatus === "rejected") {
          existing.status = nextStatus;
        }
      }
    }
  }
  return Array.from(byId.values());
}

function computeDenseRanksDesc(entries: Array<{ id: string; score: number }>): Map<string, number> {
  const sorted = [...entries].sort((a, b) => b.score - a.score);
  const rankMap = new Map<string, number>();
  let currentRank = 1;
  for (let i = 0; i < sorted.length; i++) {
    if (i > 0 && sorted[i]!.score < sorted[i - 1]!.score) {
      currentRank = i + 1;
    }
    rankMap.set(sorted[i]!.id, currentRank);
  }
  return rankMap;
}

function findAllianceQualification(
  playerId: string,
  game: GameState,
  transactions: NormalizedTx[],
  groupMessages: GroupMessage[]
): { rounds: number; interactions: number; partnerNames: string[] } | undefined {
  const history = game.sessionTelemetry?.settlementHistory ?? [];
  if (history.length < 2) return undefined;

  const otherIds = game.players.map((p) => p.id).filter((id) => id !== playerId);
  if (otherIds.length < 2) return undefined;

  // 自定义小群中，如果玩家与某些成员同群，发在群里的消息也算交互一次
  const customGroupsByPair = new Map<string, Set<string>>();
  for (const g of game.chatGroups ?? []) {
    if (g.kind !== "custom") continue;
    const members = new Set(g.memberIds ?? []);
    if (!members.has(playerId)) continue;
    for (const otherId of otherIds) {
      if (!members.has(otherId)) continue;
      if (!customGroupsByPair.has(otherId)) customGroupsByPair.set(otherId, new Set());
      customGroupsByPair.get(otherId)!.add(g.id);
    }
  }

  const pairInteractionCache = new Map<string, number>();
  const getInteractionWith = (partnerId: string): number => {
    if (pairInteractionCache.has(partnerId)) return pairInteractionCache.get(partnerId)!;
    let count = 0;
    for (const tx of transactions) {
      if (
        (tx.fromId === playerId && tx.toId === partnerId) ||
        (tx.fromId === partnerId && tx.toId === playerId)
      ) {
        count += 1;
      }
    }
    const sharedGroups = customGroupsByPair.get(partnerId);
    if (sharedGroups && sharedGroups.size > 0) {
      for (const msg of groupMessages) {
        if (
          sharedGroups.has(msg.groupId) &&
          (msg.fromId === playerId || msg.fromId === partnerId)
        ) {
          count += 1;
        }
      }
    }
    pairInteractionCache.set(partnerId, count);
    return count;
  };

  for (let i = 0; i < otherIds.length; i++) {
    for (let j = i + 1; j < otherIds.length; j++) {
      const a = otherIds[i]!;
      const b = otherIds[j]!;
      let sharedRounds = 0;
      for (const roundEntry of history) {
        const hitRound = roundEntry.results.some(
          (r) =>
            (r.playerInvestments?.[playerId] ?? 0) > 0 &&
            (r.playerInvestments?.[a] ?? 0) > 0 &&
            (r.playerInvestments?.[b] ?? 0) > 0
        );
        if (hitRound) sharedRounds += 1;
      }
      if (sharedRounds < 2) continue;
      const interactions = getInteractionWith(a) + getInteractionWith(b);
      if (interactions >= 3) {
        const nameA = game.players.find((p) => p.id === a)?.name ?? a;
        const nameB = game.players.find((p) => p.id === b)?.name ?? b;
        return { rounds: sharedRounds, interactions, partnerNames: [nameA, nameB] };
      }
    }
  }
  return undefined;
}

export function computePlayerTagMetricsMap(game: GameState): Map<string, PlayerTagMetrics> {
  const playerCount = Math.max(1, game.players.length);
  const history = game.sessionTelemetry?.settlementHistory ?? [];
  const events = game.sessionTelemetry?.events ?? [];
  const transactions = collectTransactions(game);
  const groupMessages = collectGroupMessages(game);

  const publicGroupIds = new Set(
    (game.chatGroups ?? []).filter((g) => g.kind === "public").map((g) => g.id)
  );

  // Round 4 ranking
  const round4Entries = game.players
    .filter((p) => Array.isArray(p.wealthHistory) && p.wealthHistory.length >= 5)
    .map((p) => ({ id: p.id, score: p.wealthHistory[4]! }));
  const round4Ranks =
    round4Entries.length === game.players.length && playerCount >= 2
      ? computeDenseRanksDesc(round4Entries)
      : new Map<string, number>();

  // Bursts across all short & risk settled projects (shortSold excluded, long excluded)
  const burstsByPlayer = new Map<string, BurstDetail[]>();
  const investedRoundsByPlayer = new Map<string, Set<number>>();
  const antifragileByPlayer = new Map<string, { projectName: string; invested: number }>();

  for (const entry of history) {
    for (const r of entry.results) {
      for (const [pid, amt] of Object.entries(r.playerInvestments ?? {})) {
        if ((amt ?? 0) > 0) {
          if (!investedRoundsByPlayer.has(pid)) investedRoundsByPlayer.set(pid, new Set());
          investedRoundsByPlayer.get(pid)!.add(entry.round);
        }
      }

      if (r.type === "long" && r.shortSold) {
        for (const [pid, amt] of Object.entries(r.playerInvestments ?? {})) {
          if ((amt ?? 0) > 15 && !antifragileByPlayer.has(pid)) {
            antifragileByPlayer.set(pid, { projectName: r.name, invested: amt });
          }
        }
      }

      if ((r.type === "short" || r.type === "risk") && r.isExploded && !r.shortSold) {
        const roundSum = Object.values(r.playerInvestments ?? {}).reduce(
          (acc, val) => acc + (Number(val) || 0),
          0
        );
        const prevAccum = Math.max(0, (r.totalInvested || 0) - roundSum);
        const gapToCap = Math.max(0, (r.maxEnergy || 0) - prevAccum);
        const excess = Math.max(0, (r.totalInvested || 0) - (r.maxEnergy || 0));

        for (const [pid, rawInvest] of Object.entries(r.playerInvestments ?? {})) {
          const roundInvest = Number(rawInvest) || 0;
          if (roundInvest <= 0) continue;
          if (roundInvest >= excess * 0.5 || roundInvest > gapToCap) {
            if (!burstsByPlayer.has(pid)) burstsByPlayer.set(pid, []);
            burstsByPlayer.get(pid)!.push({
              round: entry.round,
              projectName: r.name,
            });
          }
        }
      }
    }
  }

  for (const ev of events) {
    if (ev.type === "investment_submitted" && ev.playerId && typeof ev.globalRound === "number") {
      const inv = ev.payload?.investments as Record<string, number> | undefined;
      const sum = inv
        ? Object.values(inv).reduce((s, n) => s + (Number(n) || 0), 0)
        : 0;
      if (sum > 0) {
        if (!investedRoundsByPlayer.has(ev.playerId)) {
          investedRoundsByPlayer.set(ev.playerId, new Set());
        }
        investedRoundsByPlayer.get(ev.playerId)!.add(ev.globalRound);
      }
    }
  }

  // Chat counts per player
  const speechByPlayer = new Map<
    string,
    { pub: number; custom: number; dm: number; total: number }
  >();
  for (const p of game.players) {
    speechByPlayer.set(p.id, { pub: 0, custom: 0, dm: 0, total: 0 });
  }
  for (const msg of groupMessages) {
    const slot = speechByPlayer.get(msg.fromId);
    if (!slot) continue;
    const isPub =
      publicGroupIds.size > 0
        ? publicGroupIds.has(msg.groupId)
        : msg.groupId === "public" || msg.groupId.startsWith("pub");
    if (isPub) slot.pub += 1;
    else slot.custom += 1;
    slot.total += 1;
  }
  for (const tx of transactions) {
    if ((tx.note ?? "").trim().length === 0) continue;
    const slot = speechByPlayer.get(tx.fromId);
    if (!slot) continue;
    slot.dm += 1;
    slot.total += 1;
  }

  const totalTableSpeech = Array.from(speechByPlayer.values()).reduce((s, x) => s + x.total, 0);
  const tableAvgSpeech = playerCount > 0 ? totalTableSpeech / playerCount : 0;

  // Coffee & Slack telemetry
  const netCoffeeByPlayer = new Map<string, number>();
  const slackUsedEventsByPlayer = new Map<string, number>();
  const slackHitByPlayer = new Map<string, number>();
  const lotteryDrawsByPlayer = new Map<string, number[]>();

  for (const ev of events) {
    if (ev.type === "coffee_purchased" && ev.playerId) {
      const c = Number(ev.payload?.count ?? 1) || 1;
      netCoffeeByPlayer.set(ev.playerId, (netCoffeeByPlayer.get(ev.playerId) ?? 0) + c);
    } else if (ev.type === "coffee_refunded" && ev.playerId) {
      const c = Number(ev.payload?.count ?? 1) || 1;
      netCoffeeByPlayer.set(ev.playerId, (netCoffeeByPlayer.get(ev.playerId) ?? 0) - c);
    } else if (ev.type === "buff_used" && ev.playerId && ev.payload?.cardId === "buff_slack") {
      slackUsedEventsByPlayer.set(ev.playerId, (slackUsedEventsByPlayer.get(ev.playerId) ?? 0) + 1);
      const targetId = typeof ev.payload?.targetPlayerId === "string" ? ev.payload.targetPlayerId : "";
      if (targetId) {
        slackHitByPlayer.set(targetId, (slackHitByPlayer.get(targetId) ?? 0) + 1);
      }
    } else if (ev.type === "lottery_settled") {
      const pid = String(ev.payload?.targetPlayerId ?? ev.playerId ?? "");
      if (pid) {
        const raw =
          ev.payload?.enteredAmount !== undefined
            ? Number(ev.payload.enteredAmount)
            : Number(ev.payload?.creditedAmount ?? 0);
        if (!Number.isNaN(raw)) {
          if (!lotteryDrawsByPlayer.has(pid)) lotteryDrawsByPlayer.set(pid, []);
          lotteryDrawsByPlayer.get(pid)!.push(raw);
        }
      }
    }
  }

  for (const deal of game.lotteryCompletedDeals ?? []) {
    const raw =
      deal.enteredAmount !== undefined
        ? deal.enteredAmount
        : deal.goldApplied && deal.amount > 0
          ? Math.round(deal.amount / 1.5)
          : deal.amount;
    const list = lotteryDrawsByPlayer.get(deal.playerId);
    if (!list || list.length === 0) {
      lotteryDrawsByPlayer.set(deal.playerId, [raw]);
    }
  }

  const allBids: AuctionBidRecord[] = game.auctionBids ?? [];
  const allDeals = game.auctionCompletedDeals ?? [];
  const totalRounds = Math.max(
    1,
    history.length,
    ...game.players.map((p) => Math.max(1, (p.wealthHistory?.length ?? 1) - 1))
  );

  const metricsMap = new Map<string, PlayerTagMetrics>();

  for (const player of game.players) {
    const pid = player.id;
    const playerBids = allBids.filter((b) => b.playerId === pid);
    const wonBids = playerBids.filter((b) => b.status === "won");
    const playerDeals = allDeals.filter((d) => d.playerId === pid);

    // 成交次数与花费：优先按 auctionCompletedDeals，没有 deals 时 fallback wonBids
    const paidDeals =
      playerDeals.length > 0
        ? playerDeals.filter((d) => d.source !== "force_buy" && (d.cost ?? 0) > 0)
        : wonBids.map((b) => ({ cardId: b.cardId, cost: b.amount }));

    const wonAuctionCount = playerDeals.length > 0 ? playerDeals.length : wonBids.length;
    const totalAuctionSpend =
      playerDeals.length > 0
        ? playerDeals.reduce((s, d) => s + (Number(d.cost) || 0), 0)
        : wonBids.reduce((s, b) => s + (Number(b.amount) || 0), 0);

    // 拍卖狙击手：至少 2 次正常得标且每次成交价 <= 当时可用财富的 10%
    const paidBidsWithAvail = wonBids.filter((b) => b.amount > 0);
    const allPaidWinsWithin10Pct =
      paidBidsWithAvail.length >= 2 &&
      paidBidsWithAvail.every(
        (b) => b.availableWealthAtBid > 0 && b.amount <= b.availableWealthAtBid * 0.1
      );

    const avgAvailAtBid =
      playerBids.length > 0
        ? playerBids.reduce((s, b) => s + Math.max(0, b.availableWealthAtBid || 0), 0) /
          playerBids.length
        : Math.max(0, player.wealth);
    const auctionSpendToAvgAvailRatio =
      avgAvailAtBid > 0 ? totalAuctionSpend / avgAvailAtBid : 0;

    // 锦鲤 & 谢谢参与
    const lotteryWinsInAuction =
      playerDeals.length > 0
        ? playerDeals.filter(
            (d) => d.cardId === "buff_lottery" && d.source !== "force_buy" && d.cost <= 60
          )
        : wonBids
            .filter((b) => b.cardId === "buff_lottery" && b.amount <= 60)
            .map((b) => ({ cost: b.amount }));
    const draws = lotteryDrawsByPlayer.get(pid) ?? [];
    const bigLotteryPrize = draws.find((amt) => amt === 120 || amt === 200);
    const koiHit =
      lotteryWinsInAuction.length > 0 && bigLotteryPrize !== undefined
        ? { cost: lotteryWinsInAuction[0]!.cost, prize: bigLotteryPrize }
        : undefined;
    const lotteryZeroCount = draws.filter((amt) => amt === 0).length;

    // 摸鱼次数：兼容仅靠 usedCards 测算
    const slackUsedCards = (player.usedCards ?? []).filter((c) => c === "buff_slack").length;
    const slackUsedCount = Math.max(slackUsedCards, slackUsedEventsByPlayer.get(pid) ?? 0);
    const slackHitCount = slackHitByPlayer.get(pid) ?? 0;

    // 转出
    const outgoingTransfers = transactions.filter(
      (tx) => tx.fromId === pid && tx.status === "accepted" && tx.amount > 0
    );
    const outgoingTransferCount = outgoingTransfers.length;
    const outgoingTransferSum = outgoingTransfers.reduce((s, tx) => s + tx.amount, 0);

    // 咖啡 & 精力利用率
    const netCoffee = Math.max(0, netCoffeeByPlayer.get(pid) ?? 0);
    const baselineEnergy = Math.max(15, totalRounds * 15 + netCoffee * 5);
    const energyUtilization = (player.totalEnergyConsumed || 0) / baselineEnergy;

    const speech = speechByPlayer.get(pid) ?? { pub: 0, custom: 0, dm: 0, total: 0 };
    const bursts = burstsByPlayer.get(pid) ?? [];

    metricsMap.set(pid, {
      playerCount,
      rank: player.rank || 0,
      isTopFinish: isTopFinishRank(player.rank || 0, playerCount),
      isBottomTwo: isBottomTwoRank(player.rank || 0, playerCount),
      antifragileShortSoldProject: antifragileByPlayer.get(pid),
      round4Rank: round4Ranks.get(pid),
      round4Wealth: player.wealthHistory?.[4],
      totalBids: playerBids.length,
      wonAuctionCount,
      wonAuctionPaidCount: paidDeals.length,
      allPaidWinsWithin10Pct,
      totalAuctionSpend,
      avgAvailAtBid,
      auctionSpendToAvgAvailRatio,
      alliancePartnerPairCount: findAllianceQualification(pid, game, transactions, groupMessages),
      publicChatCount: speech.pub,
      customGroupChatCount: speech.custom,
      dmChatCount: speech.dm,
      totalSpeech: speech.total,
      tableAvgSpeech,
      investedRounds: investedRoundsByPlayer.get(pid)?.size ?? 0,
      burstCount: bursts.length,
      burstDetails: bursts,
      usedCardCount: (player.usedCards ?? []).length,
      speechInconsistencyCount: player.speechInconsistencyCount ?? 0,
      netCoffee,
      koiHit,
      lotteryZeroCount,
      slackUsedCount,
      slackHitCount,
      outgoingTransferCount,
      outgoingTransferSum,
      energyUtilization,
    });
  }

  return metricsMap;
}

function buildAwardedTag(
  id: string,
  evidence: string,
  priorAccountCount = 0,
  inMatchElevated = false
): AwardedPlayerTag {
  const def = TAG_BY_ID[id];
  if (!def) {
    throw new Error(`Unknown tag id: ${id}`);
  }
  if (def.category === "serious") {
    return {
      id: def.id,
      category: "serious",
      name: def.name,
      displayName: def.name,
      color: def.color,
      icon: def.icon,
      blurb: def.blurb,
      evidence,
      tier: 1,
    };
  }
  const prevTier = priorAccountCount > 0 ? computeFunTagTier(priorAccountCount) : 0;
  const nextTier = computeFunTagTier(priorAccountCount + 1);
  const upgraded = priorAccountCount > 0 && nextTier > prevTier;
  return {
    id: def.id,
    category: "fun",
    name: def.name,
    displayName: resolveTagDisplayName(def, nextTier, inMatchElevated),
    color: def.color,
    icon: def.icon,
    blurb: def.blurb,
    evidence,
    tier: nextTier,
    ...(upgraded ? { upgraded: true } : {}),
  };
}

export function evaluatePlayerTagsFromMetrics(
  player: Player,
  m: PlayerTagMetrics,
  accountTagCounts: Record<string, number> = {}
): AwardedPlayerTag[] {
  const seriousCandidates: AwardedPlayerTag[] = [];

  // 1. 反脆弱家
  if (m.antifragileShortSoldProject && m.isTopFinish) {
    seriousCandidates.push(
      buildAwardedTag(
        "tag_antifragile",
        `在被做空的长期项目「${m.antifragileShortSoldProject.projectName}」曾累计投入 ${m.antifragileShortSoldProject.invested} 精力，仍稳居第 ${m.rank} 名`
      )
    );
  }
  // 2. 逆风翻盘者
  if (
    m.round4Rank !== undefined &&
    isBottomTwoRank(m.round4Rank, m.playerCount) &&
    m.rank >= 1 &&
    m.rank <= 2
  ) {
    seriousCandidates.push(
      buildAwardedTag(
        "tag_comeback",
        `第 4 轮结束暂列第 ${m.round4Rank} 名（${m.round4Wealth ?? 0} 财富），最终强势逆袭至第 ${m.rank} 名`
      )
    );
  }
  // 3. 拍卖狙击手
  if (m.allPaidWinsWithin10Pct) {
    seriousCandidates.push(
      buildAwardedTag(
        "tag_auction_sniper",
        `拍卖得标 ${m.wonAuctionCount} 次，且每张成交价均低于出价时可用财富的 10%`
      )
    );
  }
  // 4. 联盟承包商
  if (m.alliancePartnerPairCount) {
    const a = m.alliancePartnerPairCount;
    seriousCandidates.push(
      buildAwardedTag(
        "tag_alliance_contractor",
        `与 ${a.partnerNames.join("、")} 在 ${a.rounds} 轮同投同一项目，累计私下互动 ${a.interactions} 次`
      )
    );
  }
  // 5. 沉默操盘手
  if (
    m.totalSpeech <= 3 &&
    m.isTopFinish &&
    m.burstCount === 0 &&
    m.investedRounds >= 6
  ) {
    seriousCandidates.push(
      buildAwardedTag(
        "tag_silent_operator",
        `全场仅发言 ${m.totalSpeech} 次、零爆仓参与 ${m.investedRounds} 轮投资，拿下第 ${m.rank} 名`
      )
    );
  }
  // 6. 资源整合者
  if (m.usedCardCount >= 3 && m.isTopFinish) {
    seriousCandidates.push(
      buildAwardedTag(
        "tag_resource_integrator",
        `单局打出 ${m.usedCardCount} 张道具卡，并稳步拿下第 ${m.rank} 名`
      )
    );
  }

  const chosenSerious = seriousCandidates.slice(0, 1);
  const hasSilentOperator = chosenSerious.some((t) => t.id === "tag_silent_operator");

  // 娱乐 / 整活类称号（最多 3 个，按优先级顺位）
  const funCandidates: AwardedPlayerTag[] = [];
  const pushFun = (id: string, evidence: string, inMatchElevated = false) => {
    funCandidates.push(
      buildAwardedTag(id, evidence, accountTagCounts[id] ?? 0, inMatchElevated)
    );
  };

  // 1. 满嘴跑火车
  if (m.speechInconsistencyCount >= 5) {
    pushFun(
      "tag_full_of_lies",
      `AI 核对发言与实际投入：全场至少 ${m.speechInconsistencyCount} 次说一套做一套`
    );
  }
  // 2. 咖啡因破产
  const isCaffeineBankrupt = m.netCoffee >= 8 && m.isBottomTwo;
  if (isCaffeineBankrupt) {
    pushFun(
      "tag_caffeine_bankrupt",
      `本局净喝掉 ${m.netCoffee} 杯咖啡，最终名次落在第 ${m.rank} 名`
    );
  }
  // 3. 爆仓恶棍 / 爆仓大恶棍
  if (m.burstCount >= 3) {
    pushFun(
      "tag_burst_villain",
      `单局亲手引爆 ${m.burstCount} 个短期/风投项目（${m.burstDetails
        .slice(0, 3)
        .map((d) => `${d.projectName}`)
        .join("、")}）`,
      m.burstCount >= 5
    );
  }
  // 4. 锦鲤
  if (m.koiHit) {
    pushFun(
      "tag_koi_luck",
      `仅花 ${m.koiHit.cost} 财富拍下「彩票」，一发入魂抽出 ${m.koiHit.prize} 财富大奖`
    );
  }
  // 5. 谢谢参与
  if (m.lotteryZeroCount > 0) {
    pushFun("tag_thanks_play", `使用「彩票」后手气归零，斩获系统诚挚祝福 0 财富`);
  }
  // 6. 咖啡仙人 / 咖啡大仙（与咖啡因破产互斥）
  if (m.netCoffee >= 8 && !isCaffeineBankrupt) {
    pushFun(
      "tag_coffee_sage",
      `本局净喝掉 ${m.netCoffee} 杯咖啡依然稳住局势`,
      m.netCoffee >= 20
    );
  }
  // 7. 摸鱼办主任 / 摸鱼办总舵主
  if (m.slackUsedCount >= 2) {
    pushFun(
      "tag_slack_director",
      `单局甩出 ${m.slackUsedCount} 次「摸鱼传染」精准干扰对手`,
      m.slackUsedCount >= 3
    );
  }
  // 8. 天选打工人
  if (m.slackHitCount >= 2) {
    pushFun("tag_chosen_worker", `全场被其他玩家「摸鱼传染」点名命中 ${m.slackHitCount} 次`);
  }
  // 9. 气氛组组长
  if (m.totalBids >= 15 && m.wonAuctionCount === 0) {
    pushFun(
      "tag_hype_captain",
      `拍卖行举牌 ${m.totalBids} 次声势拉满，最终 0 张落袋潇洒退场`
    );
  }
  // 10. 拍卖狂人
  if (
    m.totalBids >= 30 &&
    m.wonAuctionCount >= 3 &&
    m.avgAvailAtBid > 0 &&
    m.auctionSpendToAvgAvailRatio >= 0.2
  ) {
    const pct = Math.round(m.auctionSpendToAvgAvailRatio * 100);
    pushFun(
      "tag_auction_maniac",
      `全场出价 ${m.totalBids} 次、拍下 ${m.wonAuctionCount} 张，花掉当时均价可用财富的 ${pct}%`
    );
  }
  // 11. 卡牌收藏家
  if (m.wonAuctionCount >= 4 && m.usedCardCount <= 1) {
    pushFun(
      "tag_card_collector",
      `拍下 ${m.wonAuctionCount} 张道具卡，整局却只用了 ${m.usedCardCount} 张`
    );
  }
  // 12. 社交恐怖分子
  const avgRatio = m.tableAvgSpeech > 0 ? m.totalSpeech / m.tableAvgSpeech : 0;
  if (
    m.publicChatCount >= 300 ||
    (m.totalSpeech >= 10 && m.tableAvgSpeech > 0 && avgRatio >= 3.5)
  ) {
    const reason =
      m.publicChatCount >= 300
        ? `公聊疯狂刷屏 ${m.publicChatCount} 条，全场最吵闹存在感拉满`
        : `全场发言 ${m.totalSpeech} 条，达到全桌人均（${m.tableAvgSpeech.toFixed(1)} 条）的 ${avgRatio.toFixed(1)} 倍`;
    pushFun("tag_social_terrorist", reason);
  }
  // 13. 散财童子
  if (m.outgoingTransferCount >= 3 && m.outgoingTransferSum >= 60) {
    pushFun(
      "tag_generous_giver",
      `成功转出 ${m.outgoingTransferCount} 笔资金，累计送出 ${m.outgoingTransferSum} 财富`
    );
  }
  // 14. 铁公鸡
  if (
    m.outgoingTransferCount === 0 &&
    m.wonAuctionCount <= 2 &&
    m.totalAuctionSpend <= Math.max(0, player.wealth) * 0.1 &&
    m.isTopFinish
  ) {
    pushFun(
      "tag_iron_rooster",
      `0 笔转出、拍卖仅花 ${m.totalAuctionSpend} 财富，一毛不拔拿下第 ${m.rank} 名`
    );
  }
  // 15. 隐形人（被沉默操盘手压制，不重复叠发）
  if (
    !hasSilentOperator &&
    m.totalSpeech < 8 &&
    m.energyUtilization >= 0.5 &&
    (m.investedRounds >= 1 || m.totalBids >= 1 || (player.totalEnergyConsumed || 0) > 0)
  ) {
    const pct = Math.min(100, Math.round(m.energyUtilization * 100));
    pushFun(
      "tag_invisible_man",
      `全场仅发言 ${m.totalSpeech} 次，却默默耗用约 ${pct}% 的可用精力投入对局`
    );
  }

  return [...chosenSerious, ...funCandidates.slice(0, 3)];
}

export function evaluateAndAssignMatchTags(
  game: GameState,
  getAccountTagCounts?: (accountId: string) => Record<string, number>
): Map<string, AwardedPlayerTag[]> {
  const metricsMap = computePlayerTagMetricsMap(game);
  const result = new Map<string, AwardedPlayerTag[]>();
  for (const player of game.players) {
    const metrics = metricsMap.get(player.id);
    if (!metrics) continue;
    const priorCounts =
      !player.isAI && player.accountId && getAccountTagCounts
        ? getAccountTagCounts(player.accountId)
        : {};
    const tags = evaluatePlayerTagsFromMetrics(player, metrics, priorCounts);
    player.matchTags = tags;
    result.set(player.id, tags);
  }
  return result;
}
