import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createInitialGame, Player } from "./gameState.js";
import { takeGuideSeat, releaseGuideSeat, markGuideOffline } from "./guideSeat.js";
import {
  DROPOUT_RETRY_MS,
  activeDropoutVotes,
  applyDropoutChoice,
  buildDropoutOptions,
  castDropoutVote,
  openDropoutVote,
  resolveDropoutVote,
  restorePlayerSeat,
  shouldResolveDropoutVote,
  sweepDropoutVotes,
  tallyDropoutVote,
} from "./dropoutVote.js";
import { playersRequiringAction } from "./gameActions.js";
import { applyRoundEnergy, energyForRound } from "../logic/energySchedule.js";
import { serializeGameForClient } from "../network/broadcast.js";

function makePlayer(
  id: string,
  name: string,
  opts?: { isAI?: boolean; connected?: boolean }
): Player {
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

function makeInGameRoom() {
  const game = createInitialGame("GUIDE1", []);
  const p1 = makePlayer("p1", "小雨");
  const p2 = makePlayer("p2", "阿青");
  const p3 = makePlayer("p3", "木木");
  const p4 = makePlayer("p4", "小周");
  game.players = [p1, p2, p3, p4];
  game.roomOwnerId = p1.id;
  game.phase = "INVESTMENT";
  game.energyTableSize = 4;
  return { game, p1, p2, p3, p4 };
}

describe("guideSeat", () => {
  it("一局只有一个讲解席，同名票据可接回", () => {
    const game = createInitialGame("R1", []);
    const first = takeGuideSeat(game, { name: "老王", socketId: "s1" });
    assert.equal(first.ok, true);
    if (!first.ok) return;
    const token = first.guide.reconnectToken;

    const second = takeGuideSeat(game, { name: "小李", socketId: "s2" });
    assert.equal(second.ok, false);

    const reconnect = takeGuideSeat(game, {
      name: "老王",
      socketId: "s3",
      reconnectToken: token,
    });
    assert.equal(reconnect.ok, true);
    assert.equal(reconnect.ok && reconnect.reconnected, true);
    assert.equal(game.guide?.socketId, "s3");

    markGuideOffline(game, "s3");
    assert.equal(game.guide?.connected, false);
    assert.equal(releaseGuideSeat(game, "s3"), false);
    assert.equal(releaseGuideSeat(game, "s1"), false);
  });

  it("讲解员能看到别人手牌与投入，普通玩家看不到，私聊对讲解员仍隐藏", () => {
    const { game, p2, p3 } = makeInGameRoom();
    p2.inventory = ["lighter"];
    p2.investment = { 1: 3 };
    game.players[1].investment = { 1: 3 };
    game.transactions = [
      {
        id: "t1",
        fromId: p2.id,
        fromName: p2.name,
        toId: p3.id,
        toName: p3.name,
        amount: 10,
        note: "私聊",
        status: "accepted",
        timestamp: Date.now(),
      },
    ];

    const normal = serializeGameForClient(game, {}, "p1") as Record<string, unknown>;
    const normalPlayers = normal.players as Array<Record<string, unknown>>;
    assert.equal(normalPlayers[1].inventory, undefined);
    assert.deepEqual(normal.transactions, []);

    const guide = serializeGameForClient(game, { isGuideView: true }, null) as Record<
      string,
      unknown
    >;
    const guidePlayers = guide.players as Array<Record<string, unknown>>;
    assert.deepEqual(guidePlayers[1].inventory, ["lighter"]);
    assert.deepEqual(guide.transactions, []);
    assert.equal(guide.isGuideView, true);
  });
});

describe("dropoutVote", () => {
  it("过半立即生效，AI 接管立刻落到座位上", () => {
    const { game, p2, p3, p4 } = makeInGameRoom();
    game.dropoutPolicy = "vote";
    const vote = openDropoutVote(game, p4, { reason: "offline" });
    assert.deepEqual(vote.eligibleVoterIds.sort(), ["p1", "p2", "p3"]);

    const first = castDropoutVote(game, vote.id, p2.id, "ai");
    assert.equal(first.ok, true);
    assert.equal(first.ok && first.resolved, false);
    const second = castDropoutVote(game, vote.id, p3.id, "ai");
    assert.equal(second.ok && second.resolved, true);
    assert.equal(tallyDropoutVote(vote), "ai");

    const done = resolveDropoutVote(game, vote, "ai");
    assert.ok(done);
    assert.equal(p4.aiTakeover, true);
    assert.equal(vote.result, "ai");
  });

  it("平票或无人投按 AI 接管兜底；「再等等」隔 3 分钟再问", () => {
    const { game, p3, p4 } = makeInGameRoom();
    const vote = openDropoutVote(game, p4, { reason: "offline" });
    vote.ballots = { p1: "ai", p2: "wait" };
    assert.equal(shouldResolveDropoutVote(vote), false);
    assert.equal(tallyDropoutVote(vote), "ai");
    vote.ballots = { p1: "ai", p2: "wait", p3: "ai" };
    assert.equal(shouldResolveDropoutVote(vote), true);
    assert.equal(tallyDropoutVote(vote), "ai");

    const waitVote = openDropoutVote(game, p3, { reason: "offline" });
    resolveDropoutVote(game, waitVote, "wait", 1_000);
    assert.equal(p3.seatFrozen, undefined);
    assert.equal(p3.dropoutAskAfter, 1_000 + DROPOUT_RETRY_MS);
  });

  it("剩 3 个座位时不提供「精力重新分配」", () => {
    const game = createInitialGame("R2", []);
    game.players = [
      makePlayer("a", "A"),
      makePlayer("b", "B"),
      makePlayer("c", "C"),
      makePlayer("d", "D"),
    ];
    assert.deepEqual(buildDropoutOptions(game, "d", "offline"), ["ai", "wait"]);
    game.players.push(makePlayer("e", "E"));
    assert.deepEqual(buildDropoutOptions(game, "d", "offline"), ["ai", "rebalance", "wait"]);
  });

  it("连续离线满 3 分钟才开卡片，同一时刻只保留一张", () => {
    const { game, p2, p3 } = makeInGameRoom();
    const now = Date.now();
    p2.connected = false;
    p2.offlineSince = now - 3 * 60_000 - 1;
    p3.connected = false;
    p3.offlineSince = now - 3 * 60_000 - 1;
    const first = sweepDropoutVotes(game, now);
    assert.equal(first.opened.length, 1);
    const second = sweepDropoutVotes(game, now + 1_000);
    assert.equal(second.opened.length, 0);
  });

  it("回来就交还座位，冻结解除并重锁下一轮精力表", () => {
    const { game, p2 } = makeInGameRoom();
    p2.aiTakeover = true;
    p2.aiTakeoverRounds = 2;
    const res = restorePlayerSeat(game, p2);
    assert.deepEqual(res, { hadAiTakeover: true, rounds: 2, hadFrozen: false });
    assert.equal(p2.aiTakeover, undefined);

    p2.seatFrozen = true;
    restorePlayerSeat(game, p2);
    assert.equal(p2.seatFrozen, undefined);
    assert.equal(game.energyRelockPending, true);
  });
});

describe("dropout energy", () => {
  it("冻结座位不领精力、不需要操作，并从下一轮重锁人数", () => {
    const { game, p2 } = makeInGameRoom();
    applyDropoutChoice(game, p2, "rebalance");
    assert.equal(p2.seatFrozen, true);
    assert.equal(game.energyRelockPending, true);
    assert.equal(playersRequiringAction(game).includes(p2), false);

    applyRoundEnergy(game);
    assert.equal(game.energyTableSize, 3);
    assert.equal(p2.energy, 0);
    assert.equal(game.players[0].energy, energyForRound(3, game.currentEra));
  });
});

describe("审查修复", () => {
  it("讲解员掉线后，同名但没有票据的人不能抢走讲解席", () => {
    const game = createInitialGame("R9", []);
    const first = takeGuideSeat(game, { name: "老王", socketId: "s1" });
    assert.equal(first.ok, true);
    markGuideOffline(game, "s1");
    const thief = takeGuideSeat(game, { name: "老王", socketId: "s2" });
    assert.equal(thief.ok, false);
    assert.equal(game.guide?.socketId, undefined);
  });

  it("AI 接管的座位仍要被等待（不能让别人先把阶段推过去）", () => {
    const { game, p2 } = makeInGameRoom();
    p2.connected = false;
    p2.aiTakeover = true;
    assert.equal(playersRequiringAction(game).includes(p2), true);
  });

  it("目标座位不存在时，卡片直接作废而不是永远占位", () => {
    const { game, p2 } = makeInGameRoom();
    const vote = openDropoutVote(game, p2);
    game.players = game.players.filter((p) => p.id !== p2.id);
    assert.equal(resolveDropoutVote(game, vote, "ai"), null);
    assert.equal(activeDropoutVotes(game).length, 0);
  });
});

