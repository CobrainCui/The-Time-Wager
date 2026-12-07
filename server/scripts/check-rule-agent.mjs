/**
 * 规则助手配置与连通性自检。
 *
 * 用法（在 server 目录）：
 *   npm run build
 *   npm run check-rule-agent          # 只检查开关、密钥来源（是否硅基流动）、模型与知识库，不调用网络
 *   npm run check-rule-agent -- --ping # 额外发一条极短请求，确认正式环境 Key 与模型真实可用
 *
 * 安全保证：不会打印完整 Key，只显示首 3 位与尾 4 位；不会写入任何配置文件。
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import OpenAI from "openai";
import {
  isRuleAgentEnabled,
  listRuleAgentKnowledgeFiles,
  resolveRuleAgentConfigMeta,
} from "../dist/logic/ruleAgent.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(here, "..");
dotenv.config({ path: path.join(serverRoot, ".env"), quiet: true });

const args = process.argv.slice(2);
const ping = args.includes("--ping");

function maskKey(key) {
  if (!key) return "（空）";
  const tail = key.slice(-4);
  return `${key.slice(0, 3)}***${tail}（长度 ${key.length}）`;
}

async function pingRuleAgent(config) {
  const startedAt = Date.now();
  try {
    const client = new OpenAI({
      apiKey: config.apiKey,
      ...(config.baseURL ? { baseURL: config.baseURL } : {}),
      maxRetries: 0,
    });
    const res = await client.chat.completions.create(
      {
        model: config.model,
        temperature: 0,
        max_tokens: 8,
        messages: [
          { role: "system", content: "只回复两个字符：ok" },
          { role: "user", content: "ping" },
        ],
        ...config.extraParams,
      },
      { timeout: 20_000 }
    );
    const text = (res.choices?.[0]?.message?.content ?? "").trim().slice(0, 40);
    console.log(
      `✅ 规则助手接口调用成功（${Date.now() - startedAt}ms）返回：${text || "（空）"}`
    );
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.log(`❌ 规则助手接口调用失败：${message.slice(0, 200)}`);
    return false;
  }
}

async function main() {
  const enabled = isRuleAgentEnabled();
  const meta = resolveRuleAgentConfigMeta();
  const kbFiles = listRuleAgentKnowledgeFiles();
  const missingKb = kbFiles.filter((f) => !f.exists);

  console.log("");
  console.log("规则助手配置自检（Key 只显示尾号，可安全截图排查）");
  console.log("─".repeat(72));
  console.log(`功能开关 (RULE_AGENT_ENABLED): ${enabled ? "✅ 开启" : "⚠️ 已关闭"}`);

  if (!meta.config) {
    console.log("密钥配置: ❌ 未配置有效 API Key（未检测到 SILICONFLOW_API_KEY 或兼容 Key）");
  } else {
    console.log(`生效密钥来源: ${meta.source}`);
    console.log(
      `是否硅基流动: ${meta.isSiliconFlow ? "✅ 是（硅基流动）" : "⚠️ 否（非硅基流动接口）"}`
    );
    console.log(`Model   : ${meta.config.model}`);
    console.log(`BaseURL : ${meta.config.baseURL ?? "（OpenAI 官方默认）"}`);
    console.log(`Key     : ${maskKey(meta.config.apiKey)}`);
    if (meta.overridesSiliconFlow) {
      console.log(
        "⚠️ 警告：检测到旧的 RULE_AGENT_API_KEY 正在覆盖 SILICONFLOW_API_KEY！"
      );
      console.log(
        "   若希望全站统一走硅基流动密钥，请删除或注释 .env 中的 RULE_AGENT_API_KEY 后重启服务。"
      );
    }
  }

  if (missingKb.length === 0) {
    console.log(`知识库文件: ✅ ${kbFiles.length}/${kbFiles.length} 份文件完整`);
  } else {
    console.log(
      `知识库文件: ❌ 缺失 ${missingKb.length} 份：${missingKb.map((f) => f.name).join("、")}`
    );
  }
  console.log("─".repeat(72));

  if (!enabled) {
    console.log("提示：RULE_AGENT_ENABLED=false，前端不会显示规则助手入口。");
    return;
  }

  if (!meta.config) {
    console.log("请在 server/.env 中填写 SILICONFLOW_API_KEY 后再使用规则助手。");
    process.exitCode = 1;
    return;
  }

  if (missingKb.length > 0) {
    process.exitCode = 1;
  }

  if (!ping) {
    console.log("提示：加 --ping 可实际调用一次模型，验证正式服 Key 与模型都真实可用。");
    return;
  }

  console.log("");
  console.log("开始实际调用规则助手模型（消耗极少量 token）...");
  const ok = await pingRuleAgent(meta.config);
  if (!ok) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error("自检脚本异常：", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
