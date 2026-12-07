import assert from "node:assert/strict";
import { describe, it } from "node:test";
import ExcelJS from "exceljs";
import { createInitialGame, Player } from "../state/gameState.js";
import { appendSessionEvent, appendSettlementRound, recordPhaseChange } from "../state/sessionTelemetry.js";
import { buildSessionExport, buildSessionWorkbook } from "./sessionExport.js";
import {
  buildLabSessionReplay,
  buildProductSessionReplay,
  filterReplayForPerspective,
} from "./sessionReplay.js";
import {
  buildLabComparisonAnalysis,
  buildLabComparisonWorkbook,
  buildLabRunWorkbook,
  buildLabSessionWorkbook,
} from "../lab/labExport.js";
import type { LabRunRecord, LabSessionRecord } from "../lab/labTypes.js";
import { computeLabSessionMetrics } from "../lab/labMetrics.js";
import { buildLabSessionExport } from "../lab/labExport.js";

function makePlayer(id: string, overrides: Partial<Player> = {}): Player {
  return {
    id,
    name: id,
    energy: 12,
    wealth: 100,
    connected: true,
    ready: true,
    rank: 1,
    investment: {},
    longTerm: {},
    riskGains: {},
    inventory: [],
    usedCards: [],
    activeBuffs: [],
    slackedBy: [],
    totalEnergyConsumed: 10,
    wealthHistory: [0, 20, 50],
    investedRiskEnergy: 2,
    investedLongEnergy: 5,
    investedShortEnergy: 3,
    socialRank: "B",
    ...overrides,
  };
}

describe("session replay & styled excel export", () => {
  it("builds product replay with human vs AI comparison, highlights, and werewolf filtering", async () => {
    const game = createInitialGame("room-mix", []);
    game.sessionId = "sess-mix-1";
    game.communityName = "星火社区";
    game.currentEra = 1;
    game.roundInEra = 2;
    game.globalRound = 2;
    game.phase = "INVESTMENT";

    const h1 = makePlayer("h1", { name: "真人甲", wealth: 160, isAI: false, wealthHistory: [0, 60, 160] });
    const h2 = makePlayer("h2", { name: "真人乙", wealth: 90, isAI: false, wealthHistory: [0, 40, 90] });
    const h3 = makePlayer("h3", { name: "真人丙", wealth: 80, isAI: false, wealthHistory: [0, 30, 80] });
    const ai1 = makePlayer("ai1", {
      name: "AI小智",
      wealth: 140,
      isAI: true,
      aiModelLabel: "deepseek-ai/DeepSeek-V4.1-Flash",
      wealthHistory: [0, 70, 140],
    });
    game.players = [h1, h2, h3, ai1];
    game.aiTokenUsage = { ai1: 12500 };

    game.activeProjects = [
      {
        id: 101,
        name: "植树造林",
        type: "long",
        maxEnergy: 90,
        accumulatedInvested: 10,
        currentInvested: 5,
        roundsNoInvestment: 0,
        investedThisRound: true,
        investorRecords: { h1: 5, ai1: 5 },
        earningRecords: {},
        totalPayout: 0,
      },
    ];

    const t0 = 1_700_000_000_000;
    game.transactions = [
      {
        id: "tx-h2-h3",
        fromId: "h2",
        fromName: "真人乙",
        toId: "h3",
        toName: "真人丙",
        amount: 0,
        note: "我们俩真人私下联合",
        status: "accepted",
        timestamp: t0 + 100,
      },
      {
        id: "tx-h1-ai1",
        fromId: "h1",
        fromName: "真人甲",
        toId: "ai1",
        toName: "AI小智",
        amount: 20,
        note: "一起投长期",
        status: "accepted",
        timestamp: t0 + 200,
      },
    ];

    game.aiDecisions = [
      {
        id: "aid-1",
        timestamp: t0 + 300,
        phase: "INVESTMENT",
        era: 1,
        roundInEra: 2,
        globalRound: 2,
        playerId: "ai1",
        playerName: "AI小智",
        kind: "investment",
        model: "deepseek-ai/DeepSeek-V4.1-Flash",
        reasoning: "配合真人甲投长期项目，顺便留一手防御",
        rawThinking: "第一段思考\n第二段思考",
        summary: "投 植树造林:5 · 道具 buff_work_rest",
        totalTokens: 1200,
        latencyMs: 1400,
      },
    ];

    appendSessionEvent(
      game,
      "investment_submitted",
      { investments: { 101: 5 }, totalSpent: 5, source: "player" },
      "h1"
    );
    appendSessionEvent(
      game,
      "buff_used",
      { cardId: "buff_slack", targetPlayerId: "h2" },
      "ai1"
    );
    appendSettlementRound(game, [
      {
        projectId: 101,
        name: "植树造林",
        type: "long",
        maxEnergy: 90,
        totalInvested: 10,
        isExploded: false,
        isCompleted: false,
        playerInvestments: { h1: 5, ai1: 5 },
        playerGains: { h1: { total: 30, base: 20, rank: 10, era: 0 }, ai1: { total: 20, base: 15, rank: 5, era: 0 } },
      },
    ]);

    const snapshot = buildSessionExport(game);
    assert.equal(snapshot.aiDecisions.length, 1);
    assert.equal(snapshot.aiTokenUsage.ai1, 12500);

    const replay = buildProductSessionReplay(snapshot, {
      sessionId: "sess-mix-1",
      communityName: "星火社区",
      communityWealth: 470,
    });

    assert.equal(replay.mode, "product");
    assert.equal(replay.meta.hasAiDecisions, true);
    assert.ok(replay.metrics.humanVsAi);
    assert.equal(replay.metrics.humanVsAi.human.count, 3);
    assert.equal(replay.metrics.humanVsAi.ai.count, 1);

    const r2 = replay.rounds.find((r) => r.globalRound === 2);
    assert.ok(r2);
    const aiEntry = r2.entries.find((e) => e.playerId === "ai1" && e.kind === "investment");
    assert.ok(aiEntry);
    assert.equal(aiEntry.rawThinking, "第一段思考\n第二段思考");
    assert.ok(aiEntry.actionLines.some((l) => l.includes("【劳逸结合】")));
    assert.ok(r2.entries.some((e) => e.playerId === "h1" && e.kind === "investment"));
    assert.ok(replay.highlights.some((h) => h.kind === "big_transfer" || h.kind === "attack"));

    // 狼人杀式视角过滤：真人甲可见 AI 内心戏、自己参与的转账，但看不到 真人乙<->真人丙 的私聊
    // 且管理端运维字段（tokensUsed / totalTokensUsed / model / seed / qc / latencyMs）会被脱敏移除
    const h1View = filterReplayForPerspective(replay, {
      role: "player",
      viewerPlayerId: "h1",
      revealMode: "werewolf",
    });
    assert.ok(
      h1View.rounds.some((r) => r.entries.some((e) => e.playerId === "ai1" && e.rawThinking))
    );
    assert.equal(
      h1View.chats.some((c) => c.fromId === "h2" && c.toId === "h3"),
      false
    );
    assert.equal(
      h1View.chats.some((c) => c.fromId === "h1" && c.toId === "ai1"),
      true
    );
    assert.equal(h1View.metrics.game.totalTokensUsed, 0);
    assert.equal(h1View.meta.seed, null);
    assert.equal(h1View.meta.qc, null);
    assert.equal(h1View.meta.experiment, null);
    assert.ok(h1View.players.every((p) => p.model === undefined && p.tokensUsed === 0));
    assert.ok(h1View.metrics.players.every((pm) => pm.model === "" && pm.tokensUsed === 0));
    const h1AiEntry = h1View.rounds
      .find((r) => r.globalRound === 2)
      ?.entries.find((e) => e.playerId === "ai1" && e.kind === "investment");
    assert.ok(h1AiEntry);
    assert.equal(h1AiEntry.model, undefined);
    assert.equal(h1AiEntry.tokensUsed, undefined);
    assert.equal(h1AiEntry.latencyMs, undefined);

    // 精装 Excel 检查：含 AI决策与内心戏，冻结首行
    const buf = await buildSessionWorkbook(snapshot);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    const aiSheet = wb.getWorksheet("AI决策与内心戏");
    assert.ok(aiSheet);
    assert.equal(aiSheet.views[0]?.state, "frozen");
    assert.equal(aiSheet.getRow(2).getCell(9).value, "配合真人甲投长期项目，顺便留一手防御");
  });

  it("handles legacy product archives without aiDecisions or globalRound on events", () => {
    const game = createInitialGame("room-old", []);
    game.sessionId = "sess-old";
    game.players = [
      makePlayer("p1", { name: "老玩家", isAI: false }),
      makePlayer("ai1", { name: "旧AI", isAI: true }),
    ];
    game.currentEra = 2;
    game.roundInEra = 1;
    game.globalRound = 3;
    recordPhaseChange(game, "ERA_INTRO", "INVESTMENT");
    appendSessionEvent(
      game,
      "investment_submitted",
      { investments: { 1: 4 }, totalSpent: 4, source: "ai" },
      "ai1"
    );

    const snapshot = buildSessionExport(game);
    // 模拟旧档：删掉 events 的 globalRound 与 aiDecisions
    for (const ev of snapshot.events) {
      delete ev.globalRound;
      delete ev.era;
      delete ev.roundInEra;
    }
    const legacySnapshot = { ...snapshot, aiDecisions: [] };

    const replay = buildProductSessionReplay(legacySnapshot);
    assert.equal(replay.meta.hasAiDecisions, false);
    const r3 = replay.rounds.find((r) => r.globalRound === 3);
    assert.ok(r3);
    assert.ok(r3.entries.some((e) => e.playerId === "ai1" && e.kind === "investment"));
  });

  it("builds lab replay, modelSummaryRows, and styled 16/6/6 lab workbooks", async () => {
    const game = createInitialGame("lab-room", []);
    game.isLabExperiment = true;
    game.sessionId = "lab-sess-1";
    game.communityName = "实验一号";
    game.currentEra = 4;
    game.roundInEra = 2;
    game.globalRound = 8;
    game.phase = "GAME_OVER";
    game.players = [
      makePlayer("a1", { name: "玩家1", isAI: true, isAgent: true, agentIndex: 1, agentModel: "model-A", wealth: 200 }),
      makePlayer("a2", { name: "玩家2", isAI: true, isAgent: true, agentIndex: 2, agentModel: "model-B", wealth: 150 }),
    ];
    game.labPredictions = [
      {
        id: "pred-1",
        playerId: "a1",
        playerName: "玩家1",
        era: 1,
        globalRound: 1,
        ranking: ["a1", "a2"],
        reasoning: "我领先",
        model: "model-A",
        timestamp: Date.now(),
      },
    ];
    game.labAgentDecisions = [
      {
        id: "dec-1",
        timestamp: Date.now(),
        phase: "INVESTMENT",
        era: 1,
        roundInEra: 1,
        globalRound: 1,
        playerId: "a1",
        playerName: "玩家1",
        kind: "investment",
        model: "model-A",
        reasoning: "先投稳健",
        rawThinking: "详细思维链",
        action: { investment: { 1: 3 }, coffee: 1, useCards: [{ cardId: "buff_gold" }] },
        totalTokens: 500,
        latencyMs: 800,
      },
    ];

    const snap = buildLabSessionExport(game);
    const qc = {
      sessionId: "lab-sess-1",
      runId: "run-1",
      condition: "C1",
      seedBase: 100,
      seed: 101,
      playerCount: 2,
      phase: "GAME_OVER",
      currentEra: 4,
      roundInEra: 2,
      globalRound: 8,
      predictions: 1,
      publicMessages: 0,
      privateMessages: 0,
      agentDecisions: 1,
      totalTokensUsed: 500,
      maxAgentTokensUsed: 500,
      tokenBudgetExceeded: false,
      mock: true,
      valid: true,
      reasons: [],
      warnings: [],
    };
    const sessionRec: LabSessionRecord = {
      sessionId: "lab-sess-1",
      runId: "run-1",
      condition: "C1",
      seedBase: 100,
      seed: 101,
      sessionOrdinal: 0,
      roomId: "lab-room",
      communityName: "实验一号",
      communityWealth: 350,
      playerCount: 2,
      sessionStartedAt: Date.now() - 60000,
      completedAt: Date.now(),
      eraTheme: "科技",
      topPlayer: { name: "玩家1", wealth: 200 },
      playersSummary: [],
      status: "completed",
      mock: true,
      qc,
      snapshot: snap,
    };

    const labReplay = buildLabSessionReplay(sessionRec);
    assert.equal(labReplay.mode, "lab");
    assert.equal(labReplay.predictions.length, 1);
    assert.equal(labReplay.predictions[0]?.tau, 1);
    assert.ok(
      labReplay.rounds[0]?.entries[0]?.actionLines.some((l) => l.includes("【点石成金】"))
    );

    const runRec: LabRunRecord = {
      runId: "run-1",
      manifest: {
        runId: "run-1",
        name: "测试批",
        condition: "C1",
        notes: "",
        seedBase: 100,
        games: 1,
        createdAt: new Date().toISOString(),
        gitCommit: null,
        promptVersion: "v1",
        promptHash: "abc",
        models: ["model-A", "model-B"],
        providers: ["p"],
        temperature: 0.7,
        tokenBudgetPerAgent: 100000,
        maxOutputTokens: 2000,
        maxRetries: 1,
        chatEnabled: true,
        memoryEnabled: true,
        predictionEnabled: true,
        autoSocialScore: true,
        mock: true,
        roomId: "lab-room",
      },
      status: "completed",
      completedGames: 1,
      failedGames: 0,
      currentGameIndex: 0,
      startedAt: Date.now() - 60000,
      finishedAt: Date.now(),
      durationMs: 60000,
      sessionIds: ["lab-sess-1"],
    };

    const analysis = buildLabComparisonAnalysis([runRec], [sessionRec], { includeMock: true });
    assert.equal(analysis.modelSummaryRows.length, 2);
    assert.equal(analysis.modelSummaryRows[0]?.model, "model-A");
    assert.equal(analysis.modelSummaryRows[0]?.winRate, 1);

    const sWb = new ExcelJS.Workbook();
    await sWb.xlsx.load((await buildLabSessionWorkbook(snap)) as unknown as ArrayBuffer);
    assert.equal(sWb.worksheets.length, 16);
    assert.equal(sWb.worksheets[0]?.views[0]?.state, "frozen");

    const rWb = new ExcelJS.Workbook();
    await rWb.xlsx.load((await buildLabRunWorkbook(runRec, [sessionRec])) as unknown as ArrayBuffer);
    assert.equal(rWb.worksheets.length, 6);

    const cWb = new ExcelJS.Workbook();
    await cWb.xlsx.load((await buildLabComparisonWorkbook(analysis)) as unknown as ArrayBuffer);
    assert.equal(cWb.worksheets.length, 6);
    const condSheet = cWb.getWorksheet("条件对比汇总");
    assert.equal(condSheet?.getRow(1).getCell(1).value, "实验条件");
    void computeLabSessionMetrics;
  });
});
