import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createInitialGame, Player } from "../state/gameState.js";
import { appendSessionEvent, appendSettlementRound } from "../state/sessionTelemetry.js";
import { computeFunTagTier } from "./tagCatalog.js";
import { evaluateAndAssignMatchTags, isBottomTwoRank, isTopFinishRank } from "./tagEvaluator.js";

function makePlayer(id: string, overrides: Partial<Player> = {}): Player {
  return {
    id,
    name: `玩家_${id}`,
    connected: true,
    ready: true,
    energy: 0,
    wealth: 100,
    rank: 1,
    investment: {},
    longTerm: {},
    riskGains: {},
    inventory: [],
    usedCards: [],
    activeBuffs: [],
    slackedBy: [],
    totalEnergyConsumed: 80,
    wealthHistory: [100, 100, 100, 100, 100],
    investedRiskEnergy: 0,
    investedLongEnergy: 0,
    investedShortEnergy: 0,
    socialRank: null,
    ...overrides,
  };
}

describe("tagEvaluator", () => {
  it("aligns top finish and bottom two across 4, 5, 6 players", () => {
    assert.equal(isTopFinishRank(2, 4), true);
    assert.equal(isTopFinishRank(3, 4), false);
    assert.equal(isTopFinishRank(2, 5), true);
    assert.equal(isTopFinishRank(3, 5), false);
    assert.equal(isTopFinishRank(3, 6), true);

    assert.equal(isBottomTwoRank(3, 4), true);
    assert.equal(isBottomTwoRank(2, 4), false);
    assert.equal(isBottomTwoRank(4, 5), true);
    assert.equal(isBottomTwoRank(5, 6), true);
  });

  it("caps serious tags at 1 (highest priority) and awards up to 3 fun tags", () => {
    const game = createInitialGame("t1", []);
    const p1 = makePlayer("p1", {
      rank: 1,
      wealth: 600,
      wealthHistory: [100, 90, 80, 70, 50, 600],
      usedCards: ["buff_slack", "buff_slack", "buff_slack"],
      speechInconsistencyCount: 6,
      totalEnergyConsumed: 100,
    });
    const p2 = makePlayer("p2", { rank: 2, wealth: 300, wealthHistory: [100, 120, 140, 150, 180, 300] });
    const p3 = makePlayer("p3", { rank: 3, wealth: 200, wealthHistory: [100, 120, 140, 150, 160, 200] });
    const p4 = makePlayer("p4", { rank: 4, wealth: 80, wealthHistory: [100, 110, 120, 130, 140, 80] });
    game.players = [p1, p2, p3, p4];
    game.globalRound = 3;
    appendSettlementRound(game, [
      {
        projectId: 10,
        name: "量子护盾",
        type: "long",
        maxEnergy: 60,
        totalInvested: 0,
        isExploded: false,
        isCompleted: false,
        shortSold: true,
        playerInvestments: { p1: 18 },
        playerGains: {},
      },
      {
        projectId: 11,
        name: "快餐摊",
        type: "short",
        maxEnergy: 20,
        totalInvested: 30,
        isExploded: true,
        isCompleted: true,
        playerInvestments: { p1: 20, p2: 10 },
        playerGains: {},
      },
    ]);
    // 买 10 杯咖啡，退 2 杯 => 净 8 杯（且第 1 名不破产 => 咖啡仙人）
    appendSessionEvent(game, "coffee_purchased", { count: 10 }, "p1");
    appendSessionEvent(game, "coffee_refunded", { count: 2 }, "p1");

    const map = evaluateAndAssignMatchTags(game);
    const tags = map.get("p1") ?? [];
    const serious = tags.filter((t) => t.category === "serious");
    const fun = tags.filter((t) => t.category === "fun");

    assert.equal(serious.length, 1);
    assert.equal(serious[0]?.id, "tag_antifragile");
    assert.equal(fun.length, 3);
    assert.deepEqual(
      fun.map((t) => t.id),
      ["tag_full_of_lies", "tag_coffee_sage", "tag_slack_director"]
    );
    assert.equal(fun[2]?.displayName, "摸鱼办总舵主");
  });

  it("attributes bursts only on short/risk (ignores long overfill) and distinguishes caffeine bankrupt vs sage", () => {
    const game = createInitialGame("t2", []);
    const p1 = makePlayer("p1", { rank: 4, wealth: 40, totalEnergyConsumed: 90 });
    const p2 = makePlayer("p2", { rank: 1, wealth: 400, totalEnergyConsumed: 90 });
    const p3 = makePlayer("p3", { rank: 2, wealth: 300, totalEnergyConsumed: 90 });
    const p4 = makePlayer("p4", { rank: 3, wealth: 200, totalEnergyConsumed: 90 });
    game.players = [p1, p2, p3, p4];

    // 长期项目超额不算爆仓；短期/风投连续 3 次超额才触发爆仓恶棍
    appendSettlementRound(game, [
      {
        projectId: 1,
        name: "百年老街",
        type: "long",
        maxEnergy: 50,
        totalInvested: 70,
        isExploded: true,
        isCompleted: true,
        playerInvestments: { p1: 30 },
        playerGains: {},
      },
      {
        projectId: 2,
        name: "风口1",
        type: "risk",
        maxEnergy: 10,
        totalInvested: 18,
        isExploded: true,
        isCompleted: true,
        playerInvestments: { p1: 12 },
        playerGains: {},
      },
      {
        projectId: 3,
        name: "风口2",
        type: "risk",
        maxEnergy: 10,
        totalInvested: 16,
        isExploded: true,
        isCompleted: true,
        playerInvestments: { p1: 11 },
        playerGains: {},
      },
      {
        projectId: 4,
        name: "短线3",
        type: "short",
        maxEnergy: 10,
        totalInvested: 20,
        isExploded: true,
        isCompleted: true,
        playerInvestments: { p1: 15 },
        playerGains: {},
      },
    ]);
    appendSessionEvent(game, "coffee_purchased", { count: 9 }, "p1");

    const map = evaluateAndAssignMatchTags(game);
    const p1FunIds = (map.get("p1") ?? []).filter((t) => t.category === "fun").map((t) => t.id);
    assert.equal(p1FunIds.includes("tag_caffeine_bankrupt"), true);
    assert.equal(p1FunIds.includes("tag_coffee_sage"), false);
    assert.equal(p1FunIds.includes("tag_burst_villain"), true);
  });

  it("evaluates auction maniac, hype captain, auction sniper, koi, alliance, and fun tag tiers (1/3/6)", () => {
    assert.equal(computeFunTagTier(1), 1);
    assert.equal(computeFunTagTier(2), 1);
    assert.equal(computeFunTagTier(3), 2);
    assert.equal(computeFunTagTier(5), 2);
    assert.equal(computeFunTagTier(6), 3);

    const game = createInitialGame("t3", []);
    const p1 = makePlayer("p1", { rank: 1, wealth: 500, isAI: true, aiPersona: "开拓者" });
    const p2 = makePlayer("p2", { rank: 2, wealth: 350, accountId: "acc_2" });
    const p3 = makePlayer("p3", { rank: 3, wealth: 250 });
    const p4 = makePlayer("p4", { rank: 4, wealth: 120 });
    game.players = [p1, p2, p3, p4];

    // p1 狙击手：2 次赢标且 <=10% avail，同时是锦鲤
    game.auctionBids = [
      {
        bidId: "b1",
        auctionRound: 1,
        cardId: "buff_lottery",
        playerId: "p1",
        playerName: p1.name,
        amount: 20,
        wealthAtBid: 300,
        availableWealthAtBid: 300,
        bidToAvailableRatio: 20 / 300,
        timestamp: 1,
        status: "won",
      },
      {
        bidId: "b2",
        auctionRound: 1,
        cardId: "buff_gold",
        playerId: "p1",
        playerName: p1.name,
        amount: 25,
        wealthAtBid: 300,
        availableWealthAtBid: 280,
        bidToAvailableRatio: 25 / 280,
        timestamp: 2,
        status: "won",
      },
      // p4 气氛组：出价 15 次且 0 成交
      ...Array.from({ length: 15 }, (_, idx) => ({
        bidId: `hype-${idx}`,
        auctionRound: 1,
        cardId: "buff_gold",
        playerId: "p4",
        playerName: p4.name,
        amount: 10 + idx,
        wealthAtBid: 100,
        availableWealthAtBid: 100,
        bidToAvailableRatio: 0.1,
        timestamp: 10 + idx,
        status: "outbid" as const,
      })),
    ];
    game.auctionCompletedDeals = [
      { cardId: "buff_lottery", playerId: "p1", cost: 20, source: "hammer" },
      { cardId: "buff_gold", playerId: "p1", cost: 25, source: "hammer" },
    ];
    game.lotteryCompletedDeals = [{ playerId: "p1", amount: 200, enteredAmount: 200 }];

    // p2 与 p1、p3 同投 2 轮同一项目，且有 3 条转账/私聊交互 => 联盟承包商
    game.globalRound = 1;
    appendSettlementRound(game, [
      {
        projectId: 50,
        name: "长青基建",
        type: "long",
        maxEnergy: 90,
        totalInvested: 30,
        isExploded: false,
        isCompleted: false,
        playerInvestments: { p1: 5, p2: 5, p3: 5 },
        playerGains: {},
      },
    ]);
    game.globalRound = 2;
    appendSettlementRound(game, [
      {
        projectId: 50,
        name: "长青基建",
        type: "long",
        maxEnergy: 90,
        totalInvested: 60,
        isExploded: false,
        isCompleted: false,
        playerInvestments: { p1: 5, p2: 5, p3: 5 },
        playerGains: {},
      },
    ]);
    game.transactions = [
      { id: "dm1", fromId: "p2", fromName: p2.name, toId: "p1", toName: p1.name, amount: 0, note: "一起投", status: "accepted", timestamp: 1 },
      { id: "dm2", fromId: "p2", fromName: p2.name, toId: "p3", toName: p3.name, amount: 0, note: "稳住", status: "accepted", timestamp: 2 },
      { id: "dm3", fromId: "p1", fromName: p1.name, toId: "p2", toName: p2.name, amount: 0, note: "收到", status: "accepted", timestamp: 3 },
    ];

    const map = evaluateAndAssignMatchTags(game, () => ({ tag_invisible_man: 2 }));
    const p1Tags = map.get("p1") ?? [];
    assert.equal(p1Tags.find((t) => t.category === "serious")?.id, "tag_auction_sniper");
    assert.equal(p1Tags.some((t) => t.id === "tag_koi_luck"), true);

    const p2Tags = map.get("p2") ?? [];
    assert.equal(p2Tags.find((t) => t.category === "serious")?.id, "tag_alliance_contractor");
    // p2 had tag_invisible_man count=2 previously => 3rd time upgrades to 二阶
    const invis = p2Tags.find((t) => t.id === "tag_invisible_man");
    assert.equal(invis?.tier, 2);
    assert.equal(invis?.upgraded, true);

    const p4Tags = map.get("p4") ?? [];
    assert.equal(p4Tags.some((t) => t.id === "tag_hype_captain"), true);
  });
});
