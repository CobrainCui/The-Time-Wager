import fs from "fs";
import os from "os";
import path from "path";
import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_STARTER_QUESTIONS,
  getRuleAgentFaqStatsSnapshot,
  getTopStarterQuestions,
  initRuleAgentFaqPersistence,
  matchCanonicalBeginnerQuestion,
  recordFirstTurnQuestion,
  resetRuleAgentFaqStoreForTest,
} from "./ruleAgentFaqStore.js";

test("冷启动默认返回前 3 条新手常见标准问题", () => {
  resetRuleAgentFaqStoreForTest();
  assert.deepEqual(getTopStarterQuestions(3), [...DEFAULT_STARTER_QUESTIONS]);
});

test("真实玩家首轮高频提问会自动提升对应主题到 Top-3", () => {
  resetRuleAgentFaqStoreForTest();
  assert.equal(matchCanonicalBeginnerQuestion("买咖啡花多少，锁定前能退吗？"), "coffee_rule");
  assert.equal(matchCanonicalBeginnerQuestion("游戏中途怎么暂停？"), "pause_resume");

  for (let i = 0; i < 4; i++) {
    recordFirstTurnQuestion("咖啡怎么买？锁定前能退吗");
  }
  for (let i = 0; i < 3; i++) {
    recordFirstTurnQuestion("游戏打到一半怎么暂停和继续？");
  }

  const top3 = getTopStarterQuestions(3);
  assert.equal(top3[0], "咖啡怎么买？锁定前能退吗？");
  assert.equal(top3[1], "对局中途怎么暂停和继续？");
  assert.equal(top3.length, 3);
});

test("未命中标准主题的杂音文本不会直接出现在公共 Top-3 推荐中", () => {
  resetRuleAgentFaqStoreForTest();
  for (let i = 0; i < 5; i++) {
    recordFirstTurnQuestion("测试随便打的一句奇奇怪怪的话");
  }
  const top3 = getTopStarterQuestions(3);
  assert.ok(!top3.some((q) => q.includes("奇奇怪怪")));
  const snap = getRuleAgentFaqStatsSnapshot();
  assert.equal(snap.unmatchedCounts["测试随便打的一句奇奇怪怪的话"], 5);
});

test("计数支持原子落盘并在重新初始化后保留", () => {
  resetRuleAgentFaqStoreForTest();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gy-faq-"));
  const filePath = path.join(dir, "rule_agent_faq.json");
  try {
    initRuleAgentFaqPersistence(filePath);
    recordFirstTurnQuestion("并列第一名奖励怎么平分？");
    recordFirstTurnQuestion("并列第一名奖励怎么平分？");
    assert.ok(fs.existsSync(filePath));

    resetRuleAgentFaqStoreForTest();
    initRuleAgentFaqPersistence(filePath);
    const top3 = getTopStarterQuestions(3);
    assert.equal(top3[0], "投入一样并列排名怎么分奖励？");
  } finally {
    resetRuleAgentFaqStoreForTest();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
