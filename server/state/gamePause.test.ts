import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createInitialGame, Player } from "./gameState.js";
import { pauseGameByPlayer, resumeGameByPlayer, canPlayerControlPause } from "./gamePause.js";
import { tryAdvancePhase } from "./phaseController.js";
import { handleActionTimeExpired } from "./actionTimeExpiry.js";
import { ensureAutoHost } from "../host/autoHost.js";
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
});
