import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BUFF_LOCKOUT_NETWORK_GRACE_MS,
  BUFF_LOCKOUT_REMAINING_MS,
  isInvestmentBuffLockoutActive,
} from "./actionDeadline.js";
import { createInitialGame } from "./gameState.js";

describe("investment buff lockout", () => {
  it("active when remaining is within last 2 minutes without click timestamp", () => {
    const now = 1_000_000;
    const game = createInitialGame("r", []);
    game.phase = "INVESTMENT";
    game.investmentEndsAt = now + BUFF_LOCKOUT_REMAINING_MS - 1_000;
    assert.equal(isInvestmentBuffLockoutActive(game, now), true);
  });

  it("allows calibrated click before 2-minute cutoff arriving within 1.5s network grace", () => {
    const now = 1_000_000;
    const game = createInitialGame("r", []);
    game.phase = "INVESTMENT";
    // Server sees 1:59.2 left (800ms past the 2:00 cutoff)
    game.investmentEndsAt = now + BUFF_LOCKOUT_REMAINING_MS - 800;
    // Calibrated click occurred 300ms before the 2:00 cutoff
    const clickedAt = game.investmentEndsAt - BUFF_LOCKOUT_REMAINING_MS - 300;
    assert.equal(isInvestmentBuffLockoutActive(game, now, clickedAt), false);
  });

  it("rejects calibrated click that occurred after the 2-minute cutoff", () => {
    const now = 1_000_000;
    const game = createInitialGame("r", []);
    game.phase = "INVESTMENT";
    game.investmentEndsAt = now + BUFF_LOCKOUT_REMAINING_MS - 800;
    const clickedAfter = game.investmentEndsAt - BUFF_LOCKOUT_REMAINING_MS + 100;
    assert.equal(isInvestmentBuffLockoutActive(game, now, clickedAfter), true);
  });

  it("rejects requests arriving past the 1.5s network grace even with older client timestamp", () => {
    const now = 1_000_000;
    const game = createInitialGame("r", []);
    game.phase = "INVESTMENT";
    game.investmentEndsAt = now + BUFF_LOCKOUT_REMAINING_MS - BUFF_LOCKOUT_NETWORK_GRACE_MS - 100;
    const oldClick = game.investmentEndsAt - BUFF_LOCKOUT_REMAINING_MS - 300;
    assert.equal(isInvestmentBuffLockoutActive(game, now, oldClick), true);
  });

  it("inactive when more than 2 minutes remain", () => {
    const now = 1_000_000;
    const game = createInitialGame("r", []);
    game.phase = "INVESTMENT";
    game.investmentEndsAt = now + BUFF_LOCKOUT_REMAINING_MS + 5_000;
    assert.equal(isInvestmentBuffLockoutActive(game, now), false);
  });

  it("inactive outside investment phase", () => {
    const now = 1_000_000;
    const game = createInitialGame("r", []);
    game.phase = "BUFF_USAGE";
    game.investmentEndsAt = now + 30_000;
    assert.equal(isInvestmentBuffLockoutActive(game, now), false);
  });
});
