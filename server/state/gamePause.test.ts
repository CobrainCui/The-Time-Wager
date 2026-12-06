import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createInitialGame, Player } from "./gameState.js";
import {
  pauseGameByPlayer,
  pauseGameOnAllHumansOffline,
  resumeGameByPlayer,
  canPlayerControlPause,
} from "./gamePause.js";
import { tryAdvancePhase } from "./phaseController.js";
import { handleActionTimeExpired } from "./actionTimeExpiry.js";
import { ensureAutoHost, resetAutoHostState, syncAutoAuctionDeadline } from "../host/autoHost.js";
import { handleAIPhase, forgetAiRoom } from "../ai/aiOrchestrator.js";
import { placeAuctionBid } from "../logic/auctionCards.js";
import { getInvestmentRemainingMs } from "./actionDeadline.js";

function makePlayer(id: string, name: string, opts?: { isAI?: boolean; connected?: boolean }): Player {
  return {
    id,
    name,
    energy: 15,
    wealth: 100,
    connected: opts?.connected ?? true,
    ready: false,
    rank: 0,
    investment: {},
    longTerm: {},
    riskGains: {},
    inventory: [],
    usedCards: [],
    activeBuffs: [],
    slackedBy: [],
    coffeePurchasesThisRound: 0,
    totalEnergyConsumed: 0,
    wealthHistory: [100],
    investedRiskEnergy: 0,
    investedLongEnergy: 0,
    investedShortEnergy: 0,
    socialRank: null,
    isAI: opts?.isAI,
  };
}

describe("gamePause", () => {
  it("rejects pause in ROOM_WAITING and GAME_OVER", () => {
    const owner = makePlayer("p1", "房主");
    const game = createInitialGame("ROOM1", []);
    game.players = [owner];
    game.roomOwnerId = owner.id;

    game.phase = "ROOM_WAITING";
    assert.equal(pauseGameByPlayer(game, owner).ok, false);

    game.phase = "GAME_OVER";
    assert.equal(pauseGameByPlayer(game, owner).ok, false);
  });

  it("enforces owner control when owner is online, and allows fallback when owner is offline", () => {
    const owner = makePlayer("p1", "房主", { connected: true });
    const peer = makePlayer("p2", "队友", { connected: true });
    const ai = makePlayer("ai1", "🤖 AI", { isAI: true, connected: true });
    const game = createInitialGame("ROOM2", []);
    game.players = [owner, peer, ai];
    game.roomOwnerId = owner.id;
    game.phase = "ERA_INTRO";

    assert.equal(canPlayerControlPause(game, owner), true);
    assert.equal(canPlayerControlPause(game, peer), false);
    assert.equal(canPlayerControlPause(game, ai), false);
    assert.equal(pauseGameByPlayer(game, peer).ok, false);

    // Owner disconnects -> peer can pause & resume
    owner.connected = false;
    assert.equal(canPlayerControlPause(game, peer), true);
    assert.equal(pauseGameByPlayer(game, peer, 1_000).ok, true);
    assert.equal(game.gamePausedAt, 1_000);
    assert.equal(game.gamePausedByName, "队友");

    const resumed = resumeGameByPlayer(game, peer, 15_000);
    assert.equal(resumed.ok, true);
    if (resumed.ok) assert.equal(resumed.pausedDeltaMs, 14_000);
    assert.equal(game.gamePausedAt, undefined);
  });

  it("freezes INVESTMENT timer on pause and shifts deadline on resume without clobbering pre-paused timer", () => {
    const owner = makePlayer("p1", "房主");
    const game = createInitialGame("ROOM3", []);
    game.players = [owner];
    game.roomOwnerId = owner.id;
    game.phase = "INVESTMENT";
    game.investmentEndsAt = 100_000;

    // Pause at t=40_000 -> remaining 60_000
    assert.equal(pauseGameByPlayer(game, owner, 40_000).ok, true);
    assert.equal(game.investmentTimerPausedAt, 40_000);
    assert.equal(game.gamePausedFrozeInvestmentTimer, true);
    assert.equal(getInvestmentRemainingMs(game, 999_999), 60_000);

    // Resume at t=200_000 -> new investmentEndsAt = 260_000
    const res = resumeGameByPlayer(game, owner, 200_000);
    assert.equal(res.ok, true);
    assert.equal(game.investmentTimerPausedAt, undefined);
    assert.equal(game.investmentEndsAt, 260_000);
    assert.equal(getInvestmentRemainingMs(game, 200_000), 60_000);

    // If timer was already paused (e.g. by admin/AI), game resume must NOT unpause investmentTimerPausedAt
    game.investmentTimerPausedAt = 210_000;
    assert.equal(pauseGameByPlayer(game, owner, 220_000).ok, true);
    assert.equal(game.gamePausedFrozeInvestmentTimer, undefined);
    assert.equal(resumeGameByPlayer(game, owner, 250_000).ok, true);
    assert.equal(game.investmentTimerPausedAt, 210_000);
  });

  it("blocks tryAdvancePhase, handleActionTimeExpired, and ensureAutoHost while paused", () => {
    const owner = makePlayer("p1", "房主");
    owner.ready = true;
    const game = createInitialGame("ROOM4", []);
    game.players = [owner];
    game.roomOwnerId = owner.id;
    game.readyPlayers.add(owner.id);
    game.phase = "ERA_INTRO";
    game.autoHostEnabled = true;

    assert.equal(pauseGameByPlayer(game, owner, 50_000).ok, true);

    tryAdvancePhase(game);
    assert.equal(game.phase, "ERA_INTRO");
    assert.equal(ensureAutoHost(game, null, 999_999), false);

    game.phase = "INVESTMENT";
    game.investmentEndsAt = 10_000;
    assert.equal(handleActionTimeExpired(game), false);
    assert.equal(game.phase, "INVESTMENT");
  });

  it("supports pause and resume across AUCTION and SETTLEMENT phases", () => {
    const owner = makePlayer("p1", "房主");
    const game = createInitialGame("ROOM5", []);
    game.players = [owner];
    game.roomOwnerId = owner.id;

    for (const phase of ["AUCTION", "SETTLEMENT"] as const) {
      game.phase = phase;
      assert.equal(pauseGameByPlayer(game, owner, 10_000).ok, true);
      assert.equal(game.gamePausedAt, 10_000);
      assert.equal(resumeGameByPlayer(game, owner, 25_000).ok, true);
      assert.equal(game.gamePausedAt, undefined);
    }
  });

  it("auto-pauses when all human players disconnect and prevents AI/autoHost from advancing", async () => {
    const h1 = makePlayer("h1", "真人1", { connected: true });
    const h2 = makePlayer("h2", "真人2", { connected: true });
    const ai1 = makePlayer("ai1", "🤖 AI1", { isAI: true, connected: true });
    ai1.ready = true;
    const game = createInitialGame("ROOM_OFFLINE", []);
    game.players = [h1, h2, ai1];
    game.roomOwnerId = h1.id;
    game.autoHostEnabled = true;
    game.phase = "INVESTMENT";
    game.investmentEndsAt = 100_000;
    game.readyPlayers.add(ai1.id);

    // One human disconnects, another is still online -> must NOT auto-pause
    h1.connected = false;
    assert.equal(pauseGameOnAllHumansOffline(game, 20_000).ok, false);
    assert.equal(game.gamePausedAt, undefined);

    // Last human disconnects -> auto-pauses and freezes investment timer
    h2.connected = false;
    const paused = pauseGameOnAllHumansOffline(game, 30_000);
    assert.equal(paused.ok, true);
    assert.equal(game.gamePausedAt, 30_000);
    assert.equal(game.gamePausedReason, "all_humans_offline");
    assert.equal(game.gamePausedByPlayerId, undefined);
    assert.equal(game.investmentTimerPausedAt, 30_000);

    // Neither autoHost, phaseController, expiry, nor AI advances while offline-paused
    tryAdvancePhase(game);
    assert.equal(game.phase, "INVESTMENT");
    assert.equal(ensureAutoHost(game, null, 999_999), false);
    assert.equal(handleActionTimeExpired(game), false);
    await handleAIPhase(game, null);
    assert.equal(game.phase, "INVESTMENT");

    // Reconnect & resume clears reason and restores remaining investment time
    h1.connected = true;
    const resumed = resumeGameByPlayer(game, h1, 80_000);
    assert.equal(resumed.ok, true);
    assert.equal(game.gamePausedAt, undefined);
    assert.equal(game.gamePausedReason, undefined);
    assert.equal(game.investmentEndsAt, 150_000);
    resetAutoHostState(game.roomId);
    forgetAiRoom(game.roomId);
  });

  it("auto-pauses inside ensureAutoHost / tryAdvancePhase / handleAIPhase if all humans are offline without pause", async () => {
    const h1 = makePlayer("h1", "真人1", { connected: false });
    const ai1 = makePlayer("ai1", "🤖 AI1", { isAI: true, connected: true });
    const game = createInitialGame("ROOM_GUARD", []);
    game.players = [h1, ai1];
    game.roomOwnerId = h1.id;
    game.autoHostEnabled = true;
    game.phase = "ERA_INTRO";

    await handleAIPhase(game, null);
    assert.equal(typeof game.gamePausedAt, "number");
    assert.equal(game.gamePausedReason, "all_humans_offline");
    assert.equal(ai1.ready, false);
    assert.equal(game.phase, "ERA_INTRO");

    // Reset pause to test ensureAutoHost & tryAdvancePhase guard
    game.gamePausedAt = undefined;
    game.gamePausedReason = undefined;
    ai1.ready = true;
    game.readyPlayers.add(ai1.id);
    tryAdvancePhase(game);
    assert.equal(game.phase, "ERA_INTRO");
    assert.equal(game.gamePausedReason, "all_humans_offline");

    game.gamePausedAt = undefined;
    game.gamePausedReason = undefined;
    game.phase = "SETTLEMENT";
    assert.equal(ensureAutoHost(game, null, 50_000), true);
    assert.equal(game.gamePausedAt, 50_000);
    assert.equal(game.phase, "SETTLEMENT");

    resetAutoHostState(game.roomId);
    forgetAiRoom(game.roomId);
  });

  it("does not auto-pause pure-AI, waiting, finished, or lab games", () => {
    const aiOnly = createInitialGame("ROOM_AI_ONLY", []);
    aiOnly.players = [makePlayer("ai1", "🤖 AI1", { isAI: true, connected: true })];
    aiOnly.phase = "INVESTMENT";
    assert.equal(pauseGameOnAllHumansOffline(aiOnly).ok, false);

    const lab = createInitialGame("ROOM_LAB", []);
    lab.isLabExperiment = true;
    lab.players = [makePlayer("h1", "真人1", { connected: false })];
    lab.phase = "INVESTMENT";
    assert.equal(pauseGameOnAllHumansOffline(lab).ok, false);

    const waiting = createInitialGame("ROOM_WAIT", []);
    waiting.players = [makePlayer("h1", "真人1", { connected: false })];
    waiting.phase = "ROOM_WAITING";
    assert.equal(pauseGameOnAllHumansOffline(waiting).ok, false);

    const over = createInitialGame("ROOM_OVER", []);
    over.players = [makePlayer("h1", "真人1", { connected: false })];
    over.phase = "GAME_OVER";
    assert.equal(pauseGameOnAllHumansOffline(over).ok, false);
  });

  it("shifts auction focus & bid timestamps on resume so syncAutoAuctionDeadline preserves remaining time", () => {
    const h1 = makePlayer("h1", "真人1", { connected: true });
    const ai1 = makePlayer("ai1", "🤖 AI1", { isAI: true, connected: true });
    const game = createInitialGame("ROOM_AUC_PAUSE", []);
    game.players = [h1, ai1];
    game.roomOwnerId = h1.id;
    game.autoHostEnabled = true;
    game.phase = "AUCTION";
    game.currentEra = 2;
    game.roundInEra = 1;
    game.auctionFocusCardId = "buff_gold";
    const t0 = 1_000_000;
    game.auctionFocusSetAt = t0;
    game.auctionBids = [];
    game.auctionCompletedDeals = [];
    game.auctionDistributedCardIds = [];
    game.auctionPassedCardIds = [];

    const bid = placeAuctionBid(game, h1.id, 5);
    assert.equal(bid.ok, true);
    if (bid.ok) bid.bid.timestamp = t0 + 2_000;
    syncAutoAuctionDeadline(game, t0 + 2_000);
    const deadlineBeforePause = game.autoHostNextActionAt!;

    // Pause 3s after focus, stay paused for 60s
    h1.connected = false;
    assert.equal(pauseGameOnAllHumansOffline(game, t0 + 3_000).ok, true);

    h1.connected = true;
    const resumed = resumeGameByPlayer(game, h1, t0 + 63_000);
    assert.equal(resumed.ok, true);
    // Remaining time after resume should still equal (deadlineBeforePause - (t0 + 3_000))
    const expectedRemaining = deadlineBeforePause - (t0 + 3_000);
    syncAutoAuctionDeadline(game, t0 + 63_000);
    assert.equal(game.autoHostNextActionAt, t0 + 63_000 + expectedRemaining);
    // Must NOT hammer immediately on the first tick after resume
    assert.equal(ensureAutoHost(game, null, t0 + 64_000), false);
    assert.equal(game.auctionFocusCardId, "buff_gold");

    resetAutoHostState(game.roomId);
  });
});
