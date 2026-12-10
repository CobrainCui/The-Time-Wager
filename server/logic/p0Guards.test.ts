import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { serializeGameForClient } from "../network/broadcast.js";
import { createInitialGame, getCommunityNamer, Player } from "../state/gameState.js";

function player(id: string, overrides: Partial<Player> = {}): Player {
  return {
    id,
    name: id,
    energy: 15,
    wealth: 100,
    connected: true,
    ready: false,
    rank: 0,
    investment: { 1: 3 },
    investmentDraft: { 1: 2 },
    longTerm: {},
    riskGains: {},
    inventory: [],
    usedCards: [],
    activeBuffs: [],
    slackedBy: [],
    totalEnergyConsumed: 15,
    wealthHistory: [0],
    investedRiskEnergy: 0,
    investedLongEnergy: 0,
    investedShortEnergy: 0,
    socialRank: null,
    reconnectToken: "secret",
    ...overrides,
  };
}

describe("investment visibility", () => {
  it("hides other players' drafts and submitted investments during the decision phases", () => {
    const game = createInitialGame("room", []);
    game.phase = "INVESTMENT";
    game.players = [player("me"), player("them")];

    const mine = serializeGameForClient(game, {}, "me");
    const meView = mine.players.find((p) => p.id === "them");
    const selfView = mine.players.find((p) => p.id === "me");
    assert.equal(meView?.investmentDraft, undefined);
    assert.deepEqual(meView?.investment, {});
    assert.equal("energy" in (meView ?? {}), false);
    assert.equal(typeof selfView?.energy, "number");
    assert.deepEqual(selfView?.investmentDraft, { 1: 2 });
    assert.deepEqual(selfView?.investment, { 1: 3 });
    assert.equal("reconnectToken" in (selfView ?? {}), false);
    assert.equal("pendingAuctionOffers" in mine, false);
    assert.equal("pendingLotteryOffers" in mine, false);
    assert.equal("lotteryCompletedDeals" in mine, false);
    assert.equal("pendingLotteryOffer" in mine, false);
    assert.equal("auctionCompletedDeals" in mine, false);
    assert.equal("auctionBids" in mine, false);
    assert.equal("sessionTelemetry" in mine, false);
    assert.equal(Array.isArray((mine as { settlementHistory?: unknown[] }).settlementHistory), true);

    game.auctionCompletedDeals = [
      { cardId: "buff_gold", playerId: "them", cost: 25, auctionRound: 1 },
    ];
    const withWins = serializeGameForClient(game, {}, "me") as {
      auctionSessionWins?: { cardId: string; playerId: string }[];
      auctionCompletedDeals?: unknown;
    };
    assert.equal("auctionCompletedDeals" in withWins, false);
    assert.equal(withWins.auctionSessionWins?.length, 1);
    assert.equal(withWins.auctionSessionWins?.[0]?.playerId, "them");

    game.pendingLotteryOffers = [{ offerId: "lot1", playerId: "me", amount: 7 }];
    const mineLottery = serializeGameForClient(game, {}, "me");
    const themLottery = serializeGameForClient(game, {}, "them");
    assert.equal((mineLottery as { pendingLotteryOffer?: { amount: number } }).pendingLotteryOffer?.amount, 7);
    assert.equal("pendingLotteryOffers" in mineLottery, false);
    assert.equal("pendingLotteryOffer" in themLottery, false);

    game.pendingWealthAdjustments = [{ offerId: "w1", playerId: "me", delta: 50 }];
    const mineWealth = serializeGameForClient(game, {}, "me");
    const themWealth = serializeGameForClient(game, {}, "them");
    assert.equal(
      (mineWealth as { pendingWealthAdjustment?: { delta: number } }).pendingWealthAdjustment?.delta,
      50
    );
    assert.equal("pendingWealthAdjustments" in mineWealth, false);
    assert.equal("pendingWealthAdjustment" in themWealth, false);

    const god = serializeGameForClient(game, { isGodView: true }, null);
    const godThem = god.players.find((p) => p.id === "them");
    assert.deepEqual(godThem?.investmentDraft, { 1: 2 });
    assert.deepEqual(godThem?.investment, { 1: 3 });
    assert.equal(Array.isArray((god as { pendingLotteryOffers?: unknown }).pendingLotteryOffers), true);
    assert.equal(Array.isArray((god as { lotteryCompletedDeals?: unknown }).lotteryCompletedDeals), true);
    assert.equal(Array.isArray((god as { pendingAuctionOffers?: unknown }).pendingAuctionOffers), true);
    assert.equal(Array.isArray((god as { auctionCompletedDeals?: unknown }).auctionCompletedDeals), true);
    assert.equal(Array.isArray((god as { pendingWealthAdjustments?: unknown }).pendingWealthAdjustments), true);
  });
});

describe("investment visibility after settlement", () => {
  it("keeps other players' per-project detail hidden until GAME_OVER", () => {
    const game = createInitialGame("room", []);
    game.players = [
      player("me", { longTerm: { 2: { totalInvested: 4 } } as unknown as Player["longTerm"] }),
      player("them", {
        longTerm: { 2: { totalInvested: 9 } } as unknown as Player["longTerm"],
        riskGains: { 3: 20 },
        investedLongEnergy: 9,
      }),
    ];
    const results = [
      {
        projectId: 1,
        name: "P1",
        type: "short" as const,
        maxEnergy: 20,
        totalInvested: 6,
        isExploded: false,
        isCompleted: true,
        playerInvestments: { me: 3, them: 3 },
        playerGains: {
          me: { total: 30, base: 30, rank: 0, era: 0 },
          them: { total: 30, base: 30, rank: 0, era: 0 },
        },
      },
    ];
    game.lastSettlement = { round: 1, results, lighterResolve: { hits: 1, misses: 0 } };
    game.sessionTelemetry = {
      events: [],
      settlementHistory: [{ round: 1, currentEra: 1, roundInEra: 1, results }],
    };

    for (const phase of ["SETTLEMENT", "AUCTION"] as const) {
      game.phase = phase;
      const view = serializeGameForClient(game, {}, "me");
      const them = view.players.find((p) => p.id === "them");
      const me = view.players.find((p) => p.id === "me");
      assert.deepEqual(them?.investment, {}, phase);
      assert.deepEqual(them?.longTerm, {}, phase);
      assert.deepEqual(them?.riskGains, {}, phase);
      assert.equal(them?.investedLongEnergy, undefined, phase);
      assert.deepEqual(me?.investment, { 1: 3 }, phase);
      const last = view.lastSettlement!.results[0];
      assert.deepEqual(last.playerInvestments, { me: 3 }, phase);
      assert.deepEqual(Object.keys(last.playerGains), ["me"], phase);
      assert.equal(last.totalInvested, 6, phase);
      assert.equal("lighterResolve" in view.lastSettlement!, false, phase);
      const hist = view.settlementHistory[0].results[0];
      assert.deepEqual(hist.playerInvestments, { me: 3 }, phase);
      assert.deepEqual(Object.keys(hist.playerGains), ["me"], phase);
    }
    // 原始数据不能被裁剪改动
    assert.deepEqual(game.lastSettlement.results[0].playerInvestments, { me: 3, them: 3 });

    game.phase = "SETTLEMENT";
    const guide = serializeGameForClient(game, { isGuideView: true }, null);
    assert.deepEqual(guide.lastSettlement!.results[0].playerInvestments, { me: 3, them: 3 });
    const god = serializeGameForClient(game, { isGodView: true }, null);
    assert.deepEqual(god.settlementHistory[0].results[0].playerInvestments, { me: 3, them: 3 });

    game.phase = "GAME_OVER";
    const end = serializeGameForClient(game, {}, "me");
    assert.deepEqual(end.players.find((p) => p.id === "them")?.investment, { 1: 3 });
    assert.deepEqual(end.lastSettlement!.results[0].playerInvestments, { me: 3, them: 3 });
  });
});

describe("community namer", () => {
  it("skips offline players but gives connected AI equal naming rights", () => {
    const game = createInitialGame("room", []);
    game.players = [
      player("rich-offline", { wealth: 500, connected: false }),
      player("bot", { wealth: 400, isAI: true }),
      player("online", { wealth: 100 }),
      player("poorer", { wealth: 50 }),
    ];
    assert.equal(getCommunityNamer(game)?.id, "bot");
  });
});
