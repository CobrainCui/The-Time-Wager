import dotenv from "../server/node_modules/dotenv/lib/main.js";
import path from "node:path";
import { resolveAiModelConfigForSlot } from "../server/dist/ai/aiConfig.js";
import { askAiJson } from "../server/dist/ai/llmClient.js";
import { buildSystemPrompt, buildInvestmentPrompt } from "../server/dist/ai/aiPrompt.js";
import { profileForPlayer } from "../server/dist/ai/aiPersona.js";

dotenv.config({ path: path.resolve("server/.env"), quiet: true });

const base = resolveAiModelConfigForSlot(1);
if (!base) {
  console.error("no AI config");
  process.exit(1);
}

const player = {
  id: "p1",
  name: "林晚",
  isAI: true,
  aiDifficulty: "normal",
  aiPersona: undefined,
  energy: 15,
  wealth: 100,
  rank: 1,
  inventory: [],
  coffeePurchases: 0,
  slackedBy: 0,
  activeBuffs: [],
};
const profile = profileForPlayer(player);

const obs = {
  phase: "INVESTMENT",
  era: 1,
  roundInEra: 1,
  globalRound: 1,
  me: {
    id: "p1",
    name: "林晚",
    energy: 15,
    wealth: 100,
    rank: 1,
    inventory: [],
    coffeePurchases: 0,
    slackedBy: 0,
  },
  players: [
    { id: "p1", name: "林晚", wealth: 100, rank: 1, connected: true },
    { id: "p2", name: "测试小光", wealth: 100, rank: 1, connected: true },
    { id: "p3", name: "周野", wealth: 100, rank: 1, connected: true },
    { id: "p4", name: "顾言", wealth: 100, rank: 1, connected: true },
    { id: "p5", name: "苏禾", wealth: 100, rank: 1, connected: true },
    { id: "p6", name: "陈默", wealth: 100, rank: 1, connected: true },
  ],
  projects: [
    { id: 1, name: "EAP全面推行", type: "short", maxEnergy: 30, accumulated: 0, headroom: 30, rankRewards: [80, 50, 20] },
    { id: 2, name: "数字排毒", type: "short", maxEnergy: 23, accumulated: 0, headroom: 23, rankRewards: [60, 40, 15] },
    { id: 3, name: "教育公平", type: "long", maxEnergy: 40, accumulated: 0, headroom: 40, rankRewards: [100, 60, 30] },
    { id: 4, name: "绿色城市", type: "long", maxEnergy: 35, accumulated: 0, headroom: 35, rankRewards: [90, 55, 25] },
    { id: 5, name: "成瘾科技", type: "risk", maxEnergy: 20, accumulated: 0, headroom: 20 },
    { id: 6, name: "完美主义", type: "risk", maxEnergy: 18, accumulated: 0, headroom: 18 },
  ],
  eraCard: { name: "数字星河时代", era: "科技" },
  auction: null,
  incoming: [
    {
      id: "dm1",
      fromName: "测试小光",
      amount: 0,
      note: "你好，我是真人玩家，想和你聊聊合作，收到请回一句。",
    },
  ],
  publicChat: [{ fromName: "测试小光", text: "这轮我准备投短期，大家别撞项目。" }],
  groupChats: [],
};

const model = process.env.BENCH_MODEL || base.model;
const maxOutputTokens = Number(process.env.BENCH_MAX_TOKENS || 32000);
const cfg = { ...base, model, source: base.source };

console.log("bench model:", model, "maxOutputTokens:", maxOutputTokens);
const started = Date.now();
const result = await askAiJson(
  buildSystemPrompt(profile),
  buildInvestmentPrompt(obs, profile),
  { config: cfg, label: "bench", timeoutMs: 300_000, maxRetries: 0, maxOutputTokens }
);
console.log(
  JSON.stringify(
    {
      ok: result.ok,
      latencyMs: result.latencyMs,
      wallMs: Date.now() - started,
      totalTokens: result.usage?.totalTokens,
      completionTokens: result.usage?.completionTokens,
      error: result.error,
      investment: result.data?.investment,
      transfer: result.data?.transfer,
      messages: result.data?.messages,
    },
    null,
    2
  )
);
