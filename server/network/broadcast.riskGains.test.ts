/**
 * 别人在风险项目上已拿到的收益（riskGains），终局前不下发给其他玩家；本人和终局复盘可见。
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createInitialGame, GameState, Player } from "../state/gameState.js";
import { serializeGameForClient } from "./broadcast.js";

function makePlayer(id: string, riskGains: Record<number, number>): Player {
  return {
    id,
    name: id,
    energy: 15,
    wealth: 100,
    connected: true,
    ready: false,
    rank: 0,
    investment: {},
    longTerm: {},
    riskGains,
    inventory: [],
    usedCards: [],
    activeBuffs: [],
    slackedBy: [],
    totalEnergyConsumed: 0,
    wealthHistory: [100],
    investedRiskEnergy: 0,
    investedLongEnergy: 0,
    investedShortEnergy: 0,
    socialRank: null,
  };
}

function riskGainsSeenBy(game: GameState, viewer: string) {
  const payload = serializeGameForClient(game, {}, viewer) as { players: Array<{ id: string; riskGains?: unknown }> };
  return Object.fromEntries(payload.players.map((p) => [p.id, p.riskGains]));
}

describe("风险收益可见性", () => {
  for (const phase of ["INVESTMENT", "SETTLEMENT", "AUCTION"] as const) {
    it(`${phase}：只看得到自己的风险收益`, () => {
      const game = createInitialGame("R1", []);
      game.players = [makePlayer("me", { 202: 200 }), makePlayer("other", { 202: 75 })];
      game.phase = phase;
      const seen = riskGainsSeenBy(game, "me");
      assert.deepEqual(seen.me, { 202: 200 });
      assert.deepEqual(seen.other, {});
    });
  }

  it("终局复盘：都公开", () => {
    const game = createInitialGame("R1", []);
    game.players = [makePlayer("me", { 202: 200 }), makePlayer("other", { 202: 75 })];
    game.phase = "GAME_OVER";
    assert.deepEqual(riskGainsSeenBy(game, "me").other, { 202: 75 });
  });
});
