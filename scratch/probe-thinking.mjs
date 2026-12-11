import dotenv from "../server/node_modules/dotenv/lib/main.js";
import OpenAI from "../server/node_modules/openai/index.mjs";
import path from "node:path";

dotenv.config({ path: path.resolve("server/.env"), quiet: true });
const key = process.env.AI_API_KEY || process.env.OPENAI_API_KEY || process.env.DEEPSEEK_API_KEY;
const base = process.env.AI_BASE_URL || "https://api.deepseek.com";
const c = new OpenAI({ apiKey: key, baseURL: base, maxRetries: 0 });

const variants = [
  ["plain", {}],
  ["reasoning_low", { reasoning_effort: "low" }],
  ["enable_thinking_false", { enable_thinking: false }],
  ["thinking_disabled", { thinking: { type: "disabled" } }],
  ["chat_template", { chat_template_kwargs: { enable_thinking: false } }],
];

for (const [name, extra] of variants) {
  const t = Date.now();
  try {
    const r = await c.chat.completions.create(
      {
        model: process.env.PROBE_MODEL || "deepseek-v4-pro",
        messages: [
          { role: "system", content: "只输出 JSON，不要解释。" },
          { role: "user", content: '输出 {"ok":true}' },
        ],
        temperature: 0,
        max_tokens: 200,
        ...extra,
      },
      { timeout: 45_000 }
    );
    const msg = r.choices?.[0]?.message;
    console.log(
      name,
      "OK",
      ((Date.now() - t) / 1000).toFixed(1) + "s",
      "content=",
      JSON.stringify((msg?.content || "").slice(0, 80)),
      "reasoningLen=",
      String(msg?.reasoning_content || "").length,
      "tokens=",
      r.usage?.completion_tokens
    );
  } catch (e) {
    console.log(name, "FAIL", ((Date.now() - t) / 1000).toFixed(1) + "s", String(e.message).slice(0, 160));
  }
}
