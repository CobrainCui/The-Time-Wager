import test from "node:test";
import assert from "node:assert/strict";
import { classifyModelFailure } from "./aiModelProbe.js";
import {
  getModelHealthSnapshot,
  isModelHealthy,
  resetModelHealthCache,
  suggestModelAlternatives,
  sweepModelHealth,
} from "./aiModelHealth.js";
import { describeModel, describeModelSwap, listModelProfiles } from "./aiModelProfile.js";
import { SILICONFLOW_ALL_MODEL_IDS } from "../lab/siliconflowModels.js";

test("403 被翻译成「模型不可用」并明确建议换模型", () => {
  const info = classifyModelFailure({ status: 403, message: "403 status code (no body)" });
  assert.equal(info.kind, "model_unavailable");
  assert.match(info.title, /下架|拒绝/);
  assert.match(info.advice, /换成|换一个/);
  assert.equal(info.retryable, false);
});

test("401 / 429 / 5xx / 超时分别归因为 Key、限流、服务端、网络", () => {
  assert.equal(classifyModelFailure({ status: 401, message: "Unauthorized" }).kind, "auth");
  const rate = classifyModelFailure({ status: 429, message: "429 Too Many Requests" });
  assert.equal(rate.kind, "rate_limit");
  assert.equal(rate.retryable, true);
  assert.equal(classifyModelFailure({ status: 503, message: "service unavailable" }).kind, "server");
  assert.equal(classifyModelFailure(new Error("Request timed out.")).kind, "network");
  assert.equal(
    classifyModelFailure({ status: 400, message: "insufficient balance" }).kind,
    "quota"
  );
});

test("巡检结果可查、可给替换建议，且不推荐已知失败的模型", async () => {
  resetModelHealthCache();
  await sweepModelHealth({
    models: ["model-a", "model-b", "model-dead"],
    probe: async (model) => {
      if (model === "model-dead") {
        return { ok: false, latencyMs: 30, status: 403, message: "403 status code (no body)" };
      }
      return { ok: true, latencyMs: model === "model-a" ? 120 : 450 };
    },
  });

  const snapshot = getModelHealthSnapshot();
  assert.equal(snapshot.entries.length, 3);
  assert.equal(isModelHealthy("model-a"), true);
  assert.equal(isModelHealthy("model-dead"), false);
  const dead = snapshot.entries.find((e) => e.model === "model-dead");
  assert.match(dead?.title ?? "", /下架|拒绝/);

  const alternatives = suggestModelAlternatives("model-dead", { limit: 2 });
  assert.equal(alternatives.length, 2);
  assert.deepEqual(
    alternatives.map((a) => a.model),
    ["model-a", "model-b"]
  );
  assert.ok(alternatives[0].latencyMs != null);
  assert.match(alternatives[0].note, /model-a/);
});

test("替换建议会排除失败模型本身，且优先不同厂商", async () => {
  resetModelHealthCache();
  await sweepModelHealth({
    models: ["meituan-longcat/LongCat-2.0", "inclusionAI/Ling-flash-2.0", "Qwen/Qwen3.6-35B-A3B"],
    probe: async () => ({ ok: true, latencyMs: 100 }),
  });
  const alternatives = suggestModelAlternatives("meituan-longcat/LongCat-2.0", { limit: 3 });
  assert.equal(alternatives.some((a) => a.model === "meituan-longcat/LongCat-2.0"), false);
  assert.ok(alternatives.length > 0);
  // 同名厂商（美团）只有一个模型，所以剩下两个都应是别家
  for (const alt of alternatives) assert.notEqual(alt.vendor, "美团龙猫");
});

test("每个上架模型都有可读的「换过去有什么不同」说明", () => {
  for (const model of SILICONFLOW_ALL_MODEL_IDS) {
    const profile = describeModel(model);
    assert.equal(profile.model, model);
    assert.ok(profile.label.length > 0);
    assert.ok(profile.strength.length > 0);
    assert.ok(profile.tradeoff.length > 0);
  }
  const profiles = listModelProfiles();
  assert.ok(profiles.length >= SILICONFLOW_ALL_MODEL_IDS.length);
  const swapText = describeModelSwap(
    "tencent/Hy4-preview",
    "meituan-longcat/LongCat-2.0"
  );
  assert.match(swapText, /LongCat-2\.0/);
  assert.match(swapText, /换成它之后/);
});

test("未收录模型给出兜底说明而不是空文案", () => {
  const profile = describeModel("someone/unknown-model");
  assert.equal(profile.label, "someone/unknown-model");
  assert.match(profile.tradeoff, /实测延迟/);
});
