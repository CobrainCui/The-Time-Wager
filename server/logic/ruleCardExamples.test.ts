/**
 * 规则卡（frontend/src/config/ruleExplainers.ts）里的 4 个算例，用真实结算逻辑跑一遍。
 * 改了规则卡的数字，或改了结算逻辑，这里都要同步。
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { settleOneProject } from "./projectSettlement.js";
import { ActiveProject, GameState, Player } from "../state/gameState.js";
import { longTermProjects, riskProjects, shortTermProjects } from "../data/game_data.js";

/** 算例里的项目数值从真实配置取：配置一改，这里就会失败，提醒同步规则卡 */
function realProject(list: Array<{ id: number; name: string }>, id: number, name: string) {
  const found = list.find((p) => p.id === id);
  assert.ok(found, `找不到项目 ${id}`);
  assert.equal(found.name, name);
  return found as unknown as Partial<ActiveProject>;
}

function makePlayer(id: string, overrides: Partial<Player> = {}): Player {
  return {
    id,
    name: id,
    energy: 15,
    wealth: 0,
    connected: true,
    ready: true,
    rank: 0,
    investment: {},
    longTerm: {},
    riskGains: {},
    inventory: [],
    usedCards: [],
    activeBuffs: [],
    slackedBy: [],
    totalEnergyConsumed: 0,
    wealthHistory: [0],
    investedRiskEnergy: 0,
    investedLongEnergy: 0,
    investedShortEnergy: 0,
    socialRank: null,
    ...overrides,
  };
}

function baseProject(p: Partial<ActiveProject> & Pick<ActiveProject, "id" | "name" | "type" | "maxEnergy">): ActiveProject {
  return {
    era: "科技",
    accumulatedInvested: 0,
    currentInvested: 0,
    roundsNoInvestment: 0,
    investedThisRound: false,
    investorRecords: {},
    earningRecords: {},
    totalPayout: 0,
    ...p,
  } as ActiveProject;
}

/** 六人局：其余座位不投这个项目 */
function sixPlayers(me: Player, other: Player): Player[] {
  return [me, other, makePlayer("c"), makePlayer("d"), makePlayer("e"), makePlayer("f")];
}

describe("规则卡算例", () => {
  it("卡 1 短期投爆：视频会议，全场 22 → 你再投 2 → 本轮回报 -15", () => {
    const me = makePlayer("me", { investment: { 3: 2 } });
    const other = makePlayer("other");
    const real = realProject(shortTermProjects, 3, "视频会议");
    assert.equal(real.maxEnergy, 23);
    assert.deepEqual(real.overInvestPenalty, [-35, -20, -15, -10, -5, -5]);
    const project = baseProject({
      ...real,
      id: 3,
      name: "视频会议",
      type: "short",
      maxEnergy: 23,
      accumulatedInvested: 22,
      investorRecords: { me: 12, other: 10 },
    });
    const game = { players: sixPlayers(me, other), currentEraCard: { era: "科技" } } as GameState;
    const result = settleOneProject(game, project, []);

    assert.equal(result.isExploded, true);
    assert.equal(result.playerGains.me?.base, 20);
    assert.equal(result.playerGains.me?.penalty, -35);
    assert.equal(result.playerGains.me?.era, 0);
    assert.equal(result.playerGains.me?.total, -15);
    // 本轮没投的历史投资人也被罚
    assert.equal(result.playerGains.other?.total, -20);
  });

  it("卡 2 长期达上限：数字图书馆，六人局排第 1、科技时代 → +1530", () => {
    const me = makePlayer("me", { investment: { 103: 90 } });
    const other = makePlayer("other");
    const real = realProject(longTermProjects, 103, "数字图书馆");
    assert.equal(real.maxEnergy, 90);
    assert.equal(real.era, "科技");
    assert.deepEqual(real.rankRewards, [80, 55, 40, 30, 25, 10]);
    const project = baseProject({ ...real, id: 103, name: "数字图书馆", type: "long", maxEnergy: 90 });
    const game = { players: sixPlayers(me, other), currentEraCard: { era: "科技" } } as GameState;
    const result = settleOneProject(game, project, []);

    assert.equal(result.isCompleted, true);
    assert.equal(result.playerGains.me?.base, 1350);
    assert.equal(result.playerGains.me?.rank, 80);
    assert.equal(result.playerGains.me?.era, 100);
    assert.equal(result.playerGains.me?.total, 1530);
  });

  it("风险算例用的成瘾算法：上限 8", () => {
    assert.equal(realProject(riskProjects, 202, "成瘾算法").maxEnergy, 8);
  });

  it("卡 3 风险投爆：成瘾算法，你已拿 200，别人再投 1 → -200；有保险 → -100", () => {
    for (const insured of [false, true]) {
      const me = makePlayer("me", {
        wealth: 300,
        riskGains: { 202: 200 },
        activeBuffs: insured ? [{ cardId: "buff_insurance" }] : [],
      });
      const other = makePlayer("other", { investment: { 202: 1 } });
      const project = baseProject({
        id: 202,
        name: "成瘾算法",
        type: "risk",
        maxEnergy: 8,
        accumulatedInvested: 8,
        investorRecords: { me: 8 },
        earningRecords: { me: 200 },
        totalPayout: 200,
      });
      const game = { players: sixPlayers(me, other) } as GameState;
      const result = settleOneProject(game, project, []);

      assert.equal(result.isExploded, true);
      assert.equal(result.playerGains.me?.clawback, -200);
      assert.equal(result.playerGains.me?.total, insured ? -100 : -200);
      // 投爆的这一轮，投进去的人也没有收益
      assert.equal(result.playerGains.other?.total ?? 0, 0);
    }
  });

  it("卡 4 项目做空：成瘾算法被做空，你已拿的 200 不扣，进度清零", () => {
    const me = makePlayer("me", { wealth: 300, riskGains: { 202: 200 } });
    const shorter = makePlayer("other", { activeBuffs: [{ cardId: "buff_short", targetProjectId: 202 }] });
    const project = baseProject({
      id: 202,
      name: "成瘾算法",
      type: "risk",
      maxEnergy: 8,
      accumulatedInvested: 8,
      investorRecords: { me: 8 },
      earningRecords: { me: 200 },
      totalPayout: 200,
    });
    const game = { players: sixPlayers(me, shorter) } as GameState;
    const result = settleOneProject(game, project, []);

    assert.equal(result.shortSold, true);
    assert.equal(me.wealth, 300);
    assert.equal(project.accumulatedInvested, 0);
    // 账本也清零：以后再投爆，不会追回做空前的 200
    assert.equal(me.riskGains[202], 0);
  });
});
