/**
 * 命运素描分类测试
 *
 * Baseline（改版前 legacy max-score 取 Top1 + score>20）：
 * - 合成夹具无统一记录；AI 对局 autoTuner 命中率随 LLM 波动，典型混淆对为 植者↔罗盘、涌机↔炼金。
 * - 改版后目标：六类合成代表用例 100% 通过（见下方 describe）。
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  analyzeGamePersona,
  classifyFateSketch,
  computePersonaDimensions,
  PersonaDimensionScores,
} from "./analysisLogic.js";
import { FATE_SKETCH_CONFIG } from "./personaConfig.js";
import { ruleInterventionWeightForCard } from "./personaMetrics.js";
import {
  buildTableContextTranscript,
  computeChatQualityScore,
  parseTableSemanticEval,
} from "../ai/socialScore.js";
import { ActiveProject, GameState, Player } from "../state/gameState.js";

const FATE_SKETCH_PERSONA_NAMES = [
  "桥梁架构师",
  "瞬刻炼金士",
  "罗盘精算师",
  "时荫植者",
  "随机诗人",
  "涌机触发者",
] as const;

function makePlayer(id: string, overrides: Partial<Player> = {}): Player {
  return {
    id,
    name: id,
    energy: 0,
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
    totalEnergyConsumed: 100,
    wealthHistory: [0],
    investedRiskEnergy: 0,
    investedLongEnergy: 0,
    investedShortEnergy: 0,
    socialRank: null,
    ...overrides,
  };
}

function makeGame(
  player: Player,
  projects: ActiveProject[],
  totalRiskEnergyAvailable = 600
): GameState {
  return {
    roomId: "test",
    players: [player],
    phase: "GAME_OVER",
    phaseFinished: new Set(),
    readyPlayers: new Set(),
    transactions: [],
    currentEra: 5,
    roundInEra: 2,
    globalRound: 10,
    eraSequence: [0, 1, 2, 3, 4],
    activeProjects: [],
    uncompletedProjects: [],
    completedProjects: projects,
    drawnProjects: new Set(),
    totalRiskEnergyAvailable,
    pendingEvents: {},
    eventCards: {},
    eventChoices: {},
    logs: [],
    playerLogs: {},
  };
}

function shortProject(
  id: number,
  playerId: string,
  invest: number,
  gain: number
): ActiveProject {
  return {
    id,
    name: "短期",
    type: "short",
    era: "科技",
    maxEnergy: 50,
    accumulatedInvested: invest,
    currentInvested: 0,
    roundsNoInvestment: 0,
    investedThisRound: false,
    investorRecords: { [playerId]: invest },
    earningRecords: { [playerId]: gain },
    totalPayout: gain,
  };
}

function longProject(
  id: number,
  playerId: string,
  invest: number,
  gain: number
): ActiveProject {
  return {
    id,
    name: "长期",
    type: "long",
    era: "气候",
    maxEnergy: 90,
    accumulatedInvested: invest,
    currentInvested: 0,
    roundsNoInvestment: 0,
    investedThisRound: false,
    investorRecords: { [playerId]: invest },
    earningRecords: { [playerId]: gain },
    totalPayout: gain,
  };
}

describe("classifyFateSketch (分层判定)", () => {
  const base: PersonaDimensionScores = {
    longTermism: 20,
    shortTermism: 20,
    riskTaking: 30,
    ruleIntervention: 10,
    socialConnection: 60,
    resourceConversion: 35,
  };

  it("社交满分 → 桥梁架构师", () => {
    assert.equal(
      classifyFateSketch({ ...base, socialConnection: 100 }),
      "桥梁架构师"
    );
  });

  it("高长期主义 → 时荫植者（优先于涌机/炼金）", () => {
    assert.equal(
      classifyFateSketch({ ...base, longTermism: 75, riskTaking: 80 }),
      "时荫植者"
    );
  });

  it("高风险 + 高干预 → 涌机触发者", () => {
    assert.equal(
      classifyFateSketch({
        ...base,
        longTermism: 20,
        riskTaking: 55,
        ruleIntervention: 50,
        resourceConversion: 30,
      }),
      "涌机触发者"
    );
  });

  it("高短期 + 高干预 + 中低风险 → 瞬刻炼金士", () => {
    assert.equal(
      classifyFateSketch({
        ...base,
        longTermism: 20,
        shortTermism: 60,
        riskTaking: 20,
        ruleIntervention: 45,
      }),
      "瞬刻炼金士"
    );
  });

  it("纯短线但无任何道具/博弈干预（ri=0）→ 不进炼金，按 ROI 归罗盘或诗人", () => {
    assert.equal(
      classifyFateSketch({
        ...base,
        longTermism: 20,
        shortTermism: 60,
        riskTaking: 10,
        ruleIntervention: 0,
        resourceConversion: 25,
      }),
      "罗盘精算师"
    );
  });

  it("低风险低干预高 ROI 且非植者级长期 → 罗盘精算师", () => {
    assert.equal(
      classifyFateSketch({
        ...base,
        longTermism: 24,
        riskTaking: 20,
        ruleIntervention: 20,
        resourceConversion: 55,
      }),
      "罗盘精算师"
    );
  });

  it("罗盘风险带上沿 + 高 ROI 低干预 → 罗盘（不被涌机抢）", () => {
    assert.equal(
      classifyFateSketch({
        ...base,
        longTermism: 24,
        riskTaking: 20,
        ruleIntervention: 20,
        resourceConversion: 55,
      }),
      "罗盘精算师"
    );
  });

  it("风险刚过罗盘上限 + 高干预 → 涌机触发者", () => {
    assert.equal(
      classifyFateSketch({
        ...base,
        longTermism: 20,
        riskTaking: 24,
        ruleIntervention: 40,
        resourceConversion: 20,
      }),
      "涌机触发者"
    );
  });

  it("四不像 → 随机诗人", () => {
    assert.equal(
      classifyFateSketch({
        ...base,
        longTermism: 38,
        shortTermism: 25,
        riskTaking: 6,
        ruleIntervention: 0,
        resourceConversion: 0,
      }),
      "随机诗人"
    );
  });
});

describe("computePersonaDimensions + analyzeGamePersona 合成场景", () => {
  it("时荫植者：长期精力主导 + 后期财富曲线", () => {
    const p = makePlayer("gardener", {
      investedLongEnergy: 88,
      totalEnergyConsumed: 100,
      investedShortEnergy: 8,
      investedRiskEnergy: 4,
      wealthHistory: [0, 0, 0, 0, 5, 120],
      usedCards: ["buff_spirit"],
    });
    const game = makeGame(p, [
      longProject(1, "gardener", 88, 2000),
      shortProject(2, "gardener", 8, 50),
    ]);
    analyzeGamePersona(game);
    assert.equal(p.analysisResult?.primaryPersona, "时荫植者");
  });

  it("罗盘精算师：低风险、少道具、高超额 ROI", () => {
    const p = makePlayer("compass", {
      investedShortEnergy: 45,
      investedLongEnergy: 50,
      investedRiskEnergy: 5,
      totalEnergyConsumed: 100,
      wealthHistory: [50, 50, 50, 50, 50, 50],
      usedCards: [],
    });
    const game = makeGame(
      p,
      [shortProject(1, "compass", 45, 2200)],
      600
    );
    analyzeGamePersona(game);
    assert.equal(p.analysisResult?.primaryPersona, "罗盘精算师");
  });

  it("涌机触发者：高风险精力占比 + 攻击型道具", () => {
    const p = makePlayer("trigger", {
      investedRiskEnergy: 60,
      investedShortEnergy: 38,
      investedLongEnergy: 2,
      totalEnergyConsumed: 100,
      usedCards: ["buff_lottery", "buff_short", "buff_slack"],
      wealthHistory: [10, 10, 10, 10, 10, 10],
    });
    const game = makeGame(
      p,
      [shortProject(1, "trigger", 35, 800)],
      400
    );
    analyzeGamePersona(game);
    assert.equal(p.analysisResult?.primaryPersona, "涌机触发者");
  });

  it("瞬刻炼金士：短线为主 + 干扰道具、少碰风险盘", () => {
    const p = makePlayer("alchemist", {
      investedShortEnergy: 90,
      investedLongEnergy: 6,
      investedRiskEnergy: 4,
      totalEnergyConsumed: 100,
      usedCards: ["buff_slack", "buff_rebound", "buff_short"],
      wealthHistory: [5, 40, 60, 80, 90, 100],
    });
    const game = makeGame(p, [shortProject(1, "alchemist", 82, 600)], 500);
    analyzeGamePersona(game);
    assert.equal(p.analysisResult?.primaryPersona, "瞬刻炼金士");
  });

  it("桥梁架构师：管理员手动评 A 档实时覆盖", () => {
    const p = makePlayer("bridge", {
      socialRank: "A",
      socialRankSource: "admin",
      investedShortEnergy: 50,
      totalEnergyConsumed: 100,
    });
    const game = makeGame(p, []);
    analyzeGamePersona(game);
    assert.equal(p.analysisResult?.primaryPersona, "桥梁架构师");
  });

  it("沉默零互动玩家：社交分归 0，不虚高 60", () => {
    const p1 = makePlayer("silent", {
      investedShortEnergy: 20,
      investedLongEnergy: 20,
      totalEnergyConsumed: 40,
    });
    const p2 = makePlayer("other");
    const game = makeGame(p1, []);
    game.players = [p1, p2];
    analyzeGamePersona(game);
    assert.equal(p1.analysisResult?.scores.socialConnection, 0);
    assert.equal(p1.analysisResult?.socialBreakdown?.objectiveScore, 0);
  });

  it("单人大厅刷屏：不满足跨人联结，即使聊天分高也不能拿桥梁", () => {
    const p1 = makePlayer("spammer", {
      investedShortEnergy: 25,
      investedLongEnergy: 25,
      totalEnergyConsumed: 50,
      socialChatEval: {
        coordination: 95,
        bridging: 90,
        trustworthiness: 95,
        manipulation: 0,
        chatQualityScore: 93,
        sampleCount: 10,
        source: "llm",
      },
    });
    const p2 = makePlayer("p2");
    const p3 = makePlayer("p3");
    const game = makeGame(p1, []);
    game.players = [p1, p2, p3];
    game.chatGroups = [
      { id: "pub", kind: "public", name: "全场", memberIds: ["spammer", "p2", "p3"], createdAt: 1 },
    ];
    game.groupMessages = Array.from({ length: 12 }, (_, i) => ({
      id: `m${i}`,
      groupId: "pub",
      fromId: "spammer",
      fromName: "spammer",
      text: "大家加油不要投爆",
      timestamp: 100 + i,
    }));
    analyzeGamePersona(game);
    assert.equal(p1.analysisResult?.socialBreakdown?.bridgeEligible, false);
    assert.notEqual(p1.analysisResult?.primaryPersona, "桥梁架构师");
  });

  it("真枢纽玩家（小群+私信+互惠转账+共投）可获桥梁，且 6 人局严格稀缺制最多 2 人", () => {
    const mkHighChat = () => ({
      coordination: 90,
      bridging: 92,
      trustworthiness: 90,
      manipulation: 5,
      chatQualityScore: 91,
      sampleCount: 8,
      source: "llm" as const,
    });
    const players = ["u1", "u2", "u3", "u4", "u5", "u6"].map((id) =>
      makePlayer(id, {
        investedShortEnergy: 30,
        investedLongEnergy: 30,
        totalEnergyConsumed: 60,
        socialChatEval: mkHighChat(),
      })
    );
    const game = makeGame(players[0]!, []);
    game.players = players;
    game.chatGroups = [
      { id: "pub", kind: "public", name: "全场", memberIds: players.map((p) => p.id), createdAt: 1 },
      { id: "cg1", kind: "custom", name: "核心小群", memberIds: ["u1", "u2", "u3", "u4"], createdById: "u1", createdAt: 2 },
      { id: "cg2", kind: "custom", name: "跨组协调群", memberIds: ["u1", "u3", "u5"], createdById: "u1", createdAt: 3 },
      { id: "cg3", kind: "custom", name: "备用群", memberIds: ["u2", "u3", "u5"], createdById: "u2", createdAt: 4 },
    ];
    game.groupMessages = [
      { id: "g1", groupId: "pub", fromId: "u1", fromName: "u1", text: "我来协调各组进度", timestamp: 10 },
      { id: "g2", groupId: "cg1", fromId: "u1", fromName: "u1", text: "我们一起投气候项目", timestamp: 11 },
      { id: "g3", groupId: "cg1", fromId: "u2", fromName: "u2", text: "收到我跟投", timestamp: 12 },
      { id: "g4", groupId: "cg1", fromId: "u3", fromName: "u3", text: "我也跟投", timestamp: 13 },
      { id: "g5", groupId: "cg1", fromId: "u4", fromName: "u4", text: "好", timestamp: 14 },
      { id: "g6", groupId: "cg2", fromId: "u1", fromName: "u1", text: "u5也一起对齐", timestamp: 15 },
      { id: "g7", groupId: "cg2", fromId: "u5", fromName: "u5", text: "好的", timestamp: 16 },
      { id: "g8", groupId: "cg3", fromId: "u2", fromName: "u2", text: "这边也配合一下", timestamp: 17 },
      { id: "g9", groupId: "cg3", fromId: "u3", fromName: "u3", text: "没问题", timestamp: 18 },
    ];
    game.transactions = [
      { id: "t1", fromId: "u1", fromName: "u1", toId: "u2", toName: "u2", amount: 10, note: "补精力周转", status: "accepted", timestamp: 20 },
      { id: "t2", fromId: "u2", fromName: "u2", toId: "u1", toName: "u1", amount: 8, note: "回转合作", status: "accepted", timestamp: 21 },
      { id: "t3", fromId: "u1", fromName: "u1", toId: "u3", toName: "u3", amount: 0, note: "私聊对齐下轮", status: "accepted", timestamp: 22 },
      { id: "t4", fromId: "u3", fromName: "u3", toId: "u1", toName: "u1", amount: 0, note: "收到同步", status: "accepted", timestamp: 23 },
      { id: "t5", fromId: "u2", fromName: "u2", toId: "u3", toName: "u3", amount: 5, note: "配合", status: "accepted", timestamp: 24 },
      { id: "t6", fromId: "u3", fromName: "u3", toId: "u2", toName: "u2", amount: 5, note: "回馈", status: "accepted", timestamp: 25 },
      { id: "t7", fromId: "u3", fromName: "u3", toId: "u4", toName: "u4", amount: 5, note: "拉一把", status: "accepted", timestamp: 26 },
      { id: "t8", fromId: "u4", fromName: "u4", toId: "u3", toName: "u3", amount: 5, note: "谢", status: "accepted", timestamp: 27 },
    ];
    game.sessionTelemetry = {
      events: [],
      settlementHistory: [
        {
          round: 1,
          currentEra: 1,
          roundInEra: 1,
          results: [
            {
              projectId: 101,
              name: "长期气候",
              type: "long",
              maxEnergy: 90,
              totalInvested: 30,
              isExploded: false,
              isCompleted: false,
              playerInvestments: { u1: 10, u2: 10, u3: 10, u4: 5 },
              playerGains: {},
            },
          ],
        },
        {
          round: 2,
          currentEra: 1,
          roundInEra: 2,
          results: [
            {
              projectId: 101,
              name: "长期气候",
              type: "long",
              maxEnergy: 90,
              totalInvested: 60,
              isExploded: false,
              isCompleted: false,
              playerInvestments: { u1: 10, u2: 10, u3: 10, u4: 5 },
              playerGains: {},
            },
          ],
        },
      ],
    };

    analyzeGamePersona(game);
    const bridges = players.filter((p) => p.analysisResult?.primaryPersona === "桥梁架构师");
    assert.ok(bridges.length >= 1 && bridges.length <= 2, `期望 1~2 名桥梁，实际 ${bridges.length}`);
    assert.equal(players[0]!.analysisResult?.primaryPersona, "桥梁架构师");
  });

  it("施压与言行不一：降低社交分并小幅反哺规则干预", () => {
    const p = makePlayer("manipulator", {
      investedShortEnergy: 50,
      totalEnergyConsumed: 100,
      usedCards: ["buff_lighter"],
      speechInconsistencyCount: 3,
      socialChatEval: {
        coordination: 40,
        bridging: 35,
        trustworthiness: 25,
        manipulation: 80,
        chatQualityScore: 15,
        sampleCount: 6,
        source: "llm",
      },
    });
    const other = makePlayer("other");
    const game = makeGame(p, []);
    game.players = [p, other];
    game.transactions = [
      { id: "t1", fromId: "manipulator", fromName: "m", toId: "other", toName: "o", amount: 0, note: "别投这个听我的", status: "accepted", timestamp: 1 },
    ];
    analyzeGamePersona(game);
    assert.ok((p.analysisResult?.socialBreakdown?.chatManipulationBonus ?? 0) > 8);
    assert.ok((p.analysisResult?.scores.ruleIntervention ?? 0) > 25);
    assert.equal(p.analysisResult?.socialBreakdown?.bridgeEligible, false);
  });

  it("现行 8 张道具卡权重合理且给他人用劳逸结合加社交分（且双向人数<=独立人数）", () => {
    assert.ok(ruleInterventionWeightForCard("buff_lighter") > ruleInterventionWeightForCard("buff_work_rest"));
    assert.ok(ruleInterventionWeightForCard("buff_force_buy") > ruleInterventionWeightForCard("buff_insurance"));
    const helper = makePlayer("helper", {
      investedShortEnergy: 30,
      investedLongEnergy: 30,
      totalEnergyConsumed: 60,
      usedCards: ["buff_work_rest"],
      activeBuffs: [{ cardId: "buff_work_rest", targetPlayerId: "mate" }],
    });
    const mate = makePlayer("mate", { investedShortEnergy: 30, totalEnergyConsumed: 30 });
    const game = makeGame(helper, []);
    game.players = [helper, mate];
    game.transactions = [
      { id: "t1", fromId: "mate", fromName: "mate", toId: "helper", toName: "helper", amount: 0, note: "谢啦", status: "accepted", timestamp: 10 },
    ];
    game.sessionTelemetry = {
      events: [
        { id: "e1", type: "buff_used", timestamp: 11, playerId: "helper", payload: { cardId: "buff_work_rest", targetPlayerId: "mate" } },
      ],
      settlementHistory: [
        {
          round: 1,
          currentEra: 1,
          roundInEra: 1,
          results: [
            {
              projectId: 1,
              name: "短期A",
              type: "short",
              maxEnergy: 50,
              totalInvested: 20,
              isExploded: false,
              isCompleted: false,
              playerInvestments: { helper: 10, mate: 10 },
              playerGains: {},
            },
          ],
        },
      ],
    };
    analyzeGamePersona(game);
    const sb = helper.analysisResult?.socialBreakdown;
    assert.ok(sb && sb.supportBuffsToOthers >= 1);
    assert.ok(sb && sb.objectiveScore > 0);
    assert.ok(sb && sb.reciprocalPartners <= sb.uniquePartners);
  });

  it("聊天质量评分：高协商/牵线/可信得高分，高施压与言行不一明显扣分", () => {
    const good = computeChatQualityScore({
      coordination: 90,
      bridging: 88,
      trustworthiness: 92,
      manipulation: 10,
      inconsistencyCount: 0,
    });
    const shady = computeChatQualityScore({
      coordination: 70,
      bridging: 65,
      trustworthiness: 40,
      manipulation: 85,
      inconsistencyCount: 3,
    });
    assert.ok(good >= 85);
    assert.ok(shady < good - 35);
  });

  it("攻心设局高手：高社交存在感（全场穿梭）+ 攻心设局偏右，但不占善良桥梁并推高规则姿态", () => {
    const schemer = makePlayer("schemer", {
      investedShortEnergy: 55,
      investedLongEnergy: 5,
      totalEnergyConsumed: 60,
      usedCards: ["buff_short"],
      speechInconsistencyCount: 2,
      socialChatEval: {
        coordination: 25,
        bridging: 88,
        trustworthiness: 35,
        manipulation: 85,
        influence: 90,
        goodwill: 25,
        scheming: 85,
        chatQualityScore: 34,
        sampleCount: 8,
        source: "llm",
      },
    });
    const mateA = makePlayer("mateA");
    const mateB = makePlayer("mateB");
    const game = makeGame(schemer, []);
    game.players = [schemer, mateA, mateB];
    game.chatGroups = [
      { id: "pub", kind: "public", name: "全场", memberIds: ["schemer", "mateA", "mateB"], createdAt: 1 },
      { id: "cg1", kind: "custom", name: "密谋群", memberIds: ["schemer", "mateA"], createdById: "schemer", createdAt: 2 },
    ];
    game.groupMessages = [
      { id: "m1", groupId: "cg1", fromId: "schemer", fromName: "schemer", text: "别投A听我的", timestamp: 10 },
      { id: "m2", groupId: "cg1", fromId: "mateA", fromName: "mateA", text: "好", timestamp: 11 },
    ];
    game.transactions = [
      { id: "t1", fromId: "schemer", fromName: "schemer", toId: "mateB", toName: "mateB", amount: 0, note: "这轮B必爆快撤", status: "accepted", timestamp: 12 },
      { id: "t2", fromId: "mateB", fromName: "mateB", toId: "schemer", toName: "schemer", amount: 0, note: "收到", status: "accepted", timestamp: 13 },
    ];
    analyzeGamePersona(game);
    const sb = schemer.analysisResult?.socialBreakdown;
    assert.ok(sb && (sb.socialPresenceScore ?? 0) >= 65, `存在感应高，实际 ${sb?.socialPresenceScore}`);
    assert.ok(sb && (sb.socialStyleAxis ?? 50) >= 70, `社交风格应偏攻心设局，实际 ${sb?.socialStyleAxis}`);
    assert.equal(sb?.bridgeEligible, false);
    assert.notEqual(schemer.analysisResult?.primaryPersona, "桥梁架构师");
    assert.ok((schemer.analysisResult?.scores.ruleIntervention ?? 0) > 20);
  });

  it("双面操盘（笑面虎）：同时高共赢且高设局时标记双面操盘，且不抢占善良桥梁", () => {
    const dual = makePlayer("dual", {
      investedShortEnergy: 30,
      investedLongEnergy: 30,
      totalEnergyConsumed: 60,
      socialChatEval: {
        coordination: 75,
        bridging: 85,
        trustworthiness: 65,
        manipulation: 72,
        influence: 88,
        goodwill: 75,
        scheming: 72,
        chatQualityScore: 58,
        sampleCount: 8,
        source: "llm",
      },
    });
    const p2 = makePlayer("p2");
    const p3 = makePlayer("p3");
    const game = makeGame(dual, []);
    game.players = [dual, p2, p3];
    game.transactions = [
      { id: "t1", fromId: "dual", fromName: "dual", toId: "p2", toName: "p2", amount: 10, note: "合作", status: "accepted", timestamp: 1 },
      { id: "t2", fromId: "p2", fromName: "p2", toId: "dual", toName: "dual", amount: 10, note: "回转", status: "accepted", timestamp: 2 },
      { id: "t3", fromId: "dual", fromName: "dual", toId: "p3", toName: "p3", amount: 0, note: "假情报", status: "accepted", timestamp: 3 },
    ];
    analyzeGamePersona(game);
    const sb = dual.analysisResult?.socialBreakdown;
    assert.equal(sb?.isDualSocialStyle, true);
    assert.equal(sb?.bridgeEligible, false);
    assert.ok((sb?.socialPresenceScore ?? 0) >= 60);
  });

  it("整桌上下文转写与多人 JSON 解析：按时间串联公聊/小群/私信/实际投入", () => {
    const a = makePlayer("p_a", { name: "阿甲" });
    const b = makePlayer("p_b", { name: "阿乙" });
    const c = makePlayer("p_c", { name: "沉默丙" });
    const game = makeGame(a, []);
    game.players = [a, b, c];
    game.chatGroups = [
      { id: "pub", kind: "public", name: "全场", memberIds: ["p_a", "p_b", "p_c"], createdAt: 1 },
      { id: "cg1", kind: "custom", name: "暗线小群", memberIds: ["p_a", "p_b"], createdById: "p_a", createdAt: 2 },
    ];
    game.groupMessages = [
      { id: "m1", groupId: "pub", fromId: "p_a", fromName: "阿甲", text: "大家别投气候", timestamp: 100 },
      { id: "m2", groupId: "cg1", fromId: "p_a", fromName: "阿甲", text: "咱俩偷偷包圆气候", timestamp: 110 },
    ];
    game.transactions = [
      { id: "t1", fromId: "p_b", fromName: "阿乙", toId: "p_a", toName: "阿甲", amount: 0, note: "收到马上跟", status: "accepted", timestamp: 120 },
    ];
    game.sessionTelemetry = {
      events: [{ id: "e1", type: "phase_changed", timestamp: 90, globalRound: 2, payload: {} }],
      settlementHistory: [
        {
          round: 2,
          currentEra: 1,
          roundInEra: 2,
          results: [
            {
              projectId: 101,
              name: "气候治理",
              type: "long",
              maxEnergy: 90,
              totalInvested: 20,
              isExploded: false,
              isCompleted: false,
              playerInvestments: { p_a: 10, p_b: 10 },
              playerGains: {},
            },
          ],
        },
      ],
    };
    const ctx = buildTableContextTranscript(game);
    assert.ok(ctx.transcriptLines.some((l) => l.includes("[第2轮]") && l.includes("暗线小群")));
    assert.ok(ctx.transcriptLines.some((l) => l.includes("私信 阿乙→阿甲")));
    assert.ok(ctx.investmentLines.some((l) => l.includes("气候治理") && l.includes("阿甲:10")));

    const parsed = parseTableSemanticEval(
      {
        players: [
          { playerId: "p_a", influence: 90, goodwill: 40, scheming: 82, inconsistencyCount: 1, reason: "公聊放烟雾弹暗群抱团" },
          { playerId: "p_b", influence: 70, goodwill: 65, scheming: 30, inconsistencyCount: 0, reason: "配合暗群跟投" },
        ],
      },
      [a, b]
    );
    assert.equal(parsed.get("p_a")?.scheming, 82);
    assert.equal(parsed.get("p_a")?.influence, 90);
    assert.equal(parsed.get("p_b")?.goodwill, 65);
  });

  it("随机诗人：各维中庸", () => {
    const p = makePlayer("poet", {
      investedShortEnergy: 32,
      investedLongEnergy: 31,
      investedRiskEnergy: 7,
      totalEnergyConsumed: 70,
      wealthHistory: [0, 100, 140],
      usedCards: [],
    });
    const game = makeGame(p, [], 600);
    const scores = computePersonaDimensions(p, game);
    assert.equal(classifyFateSketch(scores), "随机诗人");
  });

  it("旧局无 short 埋点时从项目记录回填", () => {
    const p = makePlayer("backfill", {
      investedShortEnergy: 0,
      investedLongEnergy: 0,
      totalEnergyConsumed: 50,
    });
    const game = makeGame(
      p,
      [shortProject(1, "backfill", 40, 200), longProject(2, "backfill", 10, 100)],
      200
    );
    analyzeGamePersona(game);
    assert.equal(p.investedShortEnergy, 40);
    assert.equal(p.investedLongEnergy, 10);
    assert.ok((p.analysisResult?.scores.shortTermism ?? 0) > 30);
  });

  it("植者 vs 罗盘：高长期应归植者而非罗盘", () => {
    const p = makePlayer("not-compass", {
      investedLongEnergy: 80,
      investedShortEnergy: 12,
      investedRiskEnergy: 8,
      totalEnergyConsumed: 100,
      wealthHistory: [0, 0, 0, 10, 80, 150],
      usedCards: [],
    });
    const game = makeGame(p, [
      longProject(1, "not-compass", 80, 1800),
      shortProject(2, "not-compass", 12, 200),
    ]);
    analyzeGamePersona(game);
    assert.equal(p.analysisResult?.primaryPersona, "时荫植者");
  });
});

describe("FATE_SKETCH_CONFIG 玩家简介", () => {
  it("六类命运素描均有非空 desc", () => {
    for (const name of FATE_SKETCH_PERSONA_NAMES) {
      const entry = FATE_SKETCH_CONFIG[name];
      assert.ok(entry, name);
      assert.ok(entry.desc.length >= 40, name);
      assert.equal(entry.name, name);
    }
  });

  it("analyzeGamePersona 的 primaryPersonaDesc 与配置一致", () => {
    const p = makePlayer("bridge", {
      socialRank: "A",
      socialRankSource: "admin",
      investedShortEnergy: 50,
      totalEnergyConsumed: 100,
    });
    const game = makeGame(p, []);
    analyzeGamePersona(game);
    const persona = p.analysisResult!.primaryPersona;
    assert.equal(
      p.analysisResult!.primaryPersonaDesc,
      FATE_SKETCH_CONFIG[persona]?.desc
    );
  });
});
