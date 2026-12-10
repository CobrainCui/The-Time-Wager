/**
 * AI 座位配置自检。
 *
 * 用法（在 server 目录）：
 *   npm run build
 *   npm run check-ai            # 只打印每个座位会用什么模型，不调用网络
 *   npm run check-ai -- --ping  # 额外发一条极短请求，确认 Key 真的可用
 *   npm run check-ai -- --ping --slot 1
 *
 * 不会打印完整 Key，只会显示尾号；不会把 Key 写入任何文件。
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import OpenAI from "openai";
import {
  MAX_AI_PLAYER_SLOTS,
  resolveAiModelConfigForPlayer,
} from "../dist/ai/aiConfig.js";
import { resolveRequestedModelOverride } from "../dist/ai/aiRoster.js";
import {
  isRuleAgentEnabled,
  resolveRuleAgentConfigMeta,
} from "../dist/logic/ruleAgent.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(here, "..");
dotenv.config({ path: path.join(serverRoot, ".env"), quiet: true });

const args = process.argv.slice(2);
const ping = args.includes("--ping");
const slotArgIndex = args.indexOf("--slot");
const requestedSlot = slotArgIndex >= 0 ? Number(args[slotArgIndex + 1]) : null;

function maskKey(key) {
  if (!key) return "（空）";
  const tail = key.slice(-4);
  return `${key.slice(0, 3)}***${tail}（长度 ${key.length}）`;
}

function slotsToCheck() {
  if (Number.isInteger(requestedSlot) && requestedSlot >= 1) return [requestedSlot];
  return Array.from({ length: MAX_AI_PLAYER_SLOTS }, (_, i) => i + 1);
}

async function pingConfig(slot, cfg) {
  const startedAt = Date.now();
  try {
    const client = new OpenAI({
      apiKey: cfg.apiKey,
      ...(cfg.baseURL ? { baseURL: cfg.baseURL } : {}),
      maxRetries: 0,
    });
    const res = await client.chat.completions.create(
      {
        model: cfg.model,
        temperature: 0,
        max_tokens: 8,
        messages: [
          { role: "system", content: "只回复两个字符：ok" },
          { role: "user", content: "ping" },
        ],
        ...(cfg.extraParams ?? {}),
      },
      { timeout: 20_000 }
    );
    const label = typeof slot === "number" ? `座位 ${slot}` : slot;
    const text = (res.choices?.[0]?.message?.content ?? "").trim().slice(0, 40);
    console.log(
      `  ${label}: ✅ 调用成功（${Date.now() - startedAt}ms）返回：${text || "（空）"}`
    );
    return true;
  } catch (error) {
    const label = typeof slot === "number" ? `座位 ${slot}` : slot;
    const message = error instanceof Error ? error.message : String(error);
    console.log(`  ${label}: ❌ 调用失败：${message.slice(0, 200)}`);
    return false;
  }
}

async function main() {
  const slots = slotsToCheck();
  // 与开局时的真实分配保持一致：共享硅基流动 Key 时每个座位会自动分到不同模型，
  // 自检必须检测「实际生效的模型」，否则会漏掉某个座位被分到已下架模型的情况。
  const rows = slots.map((slot) => {
    const override = resolveRequestedModelOverride(slot, {});
    const cfg = resolveAiModelConfigForPlayer({ aiSlot: slot, aiModelOverride: override });
    return { slot, cfg, override };
  });

  console.log("");
  console.log("AI 座位配置（Key 只显示尾号，可安全截图给同伴排查）");
  console.log("─".repeat(72));
  for (const { slot, cfg, override } of rows) {
    if (!cfg) {
      console.log(`座位 ${slot}: 未配置 → 该 AI 会使用本地策略（不调用模型）`);
      continue;
    }
    console.log(
      `座位 ${slot}: ${cfg.source} / ${cfg.provider} / ${cfg.model}` +
        (override ? "（开局时按座位自动分配）" : "")
    );
    console.log(`  Key   : ${maskKey(cfg.apiKey)}`);
    console.log(`  BaseURL: ${cfg.baseURL ?? "（OpenAI 官方默认）"}`);
  }
  console.log("─".repeat(72));

  const configured = rows.filter((r) => r.cfg);
  const ruleEnabled = isRuleAgentEnabled();
  const ruleMeta = resolveRuleAgentConfigMeta();
  console.log("");
  console.log("规则助手配置：");
  if (!ruleEnabled) {
    console.log("  状态: ⚠️ 已关闭 (RULE_AGENT_ENABLED=false)");
  } else if (!ruleMeta.config) {
    console.log("  状态: ❌ 未配置有效 API Key");
  } else {
    console.log(
      `  来源: ${ruleMeta.source} | 硅基流动: ${ruleMeta.isSiliconFlow ? "✅ 是" : "⚠️ 否"} | 模型: ${ruleMeta.config.model}`
    );
    console.log(`  Key   : ${maskKey(ruleMeta.config.apiKey)}`);
    console.log(`  BaseURL: ${ruleMeta.config.baseURL ?? "（OpenAI 官方默认）"}`);
    if (ruleMeta.overridesSiliconFlow) {
      console.log("  ⚠️ 警告：RULE_AGENT_API_KEY 正在覆盖 SILICONFLOW_API_KEY！");
    }
  }
  console.log("─".repeat(72));

  if (configured.length === 0 && !ruleMeta.config) {
    console.log("没有任何座位配置了 Key：游戏仍可运行，但 AI 全部走本地策略。");
    console.log("请在 server/.env 填写 SILICONFLOW_API_KEY 或 AI_API_KEY。");
    return;
  }

  if (!ping) {
    console.log("提示：加 --ping 可实际调用一次模型，确认 Key / 模型名 / 网络都可用。");
    console.log("服务端运行时还会每 30 分钟自动巡检模型池（AI_MODEL_HEALTH_INTERVAL_MS 可调）。");
    return;
  }

  console.log("");
  console.log("开始实际调用（每个座位及规则助手各一次，消耗极少量 token）...");
  let failed = 0;
  for (const { slot, cfg } of configured) {
    if (!(await pingConfig(slot, cfg))) failed += 1;
  }
  if (ruleEnabled && ruleMeta.config) {
    if (
      !(await pingConfig("规则助手", {
        ...ruleMeta.config,
      }))
    ) {
      failed += 1;
    }
  }
  console.log("");
  if (failed > 0) {
    console.log(`有 ${failed} 个座位调用失败：先检查 Key、模型名、BASE_URL 与网络。`);
    process.exitCode = 1;
  } else {
    console.log("全部配置可用。");
  }
}

main().catch((error) => {
  console.error("自检脚本异常：", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
