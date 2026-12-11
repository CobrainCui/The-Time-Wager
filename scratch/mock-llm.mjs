import http from "node:http";

const PORT = 4010;
let calls = 0;

const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    calls += 1;
    let parsed = {};
    try {
      parsed = JSON.parse(body);
    } catch {
      /* ignore */
    }
    const messages = parsed.messages ?? [];
    const text = messages.map((m) => String(m.content ?? "")).join("\n");
    let content = "ok";
    if (text.includes("阶段：投资与道具")) {
      // 模拟生产上出现过的「模型没有给出有效投资方案」：两次都返回空投资。
      content = JSON.stringify({
        investment: {},
        coffee: 0,
        useCard: null,
        transfer: null,
        messages: [],
        reasoning: "mock empty investment",
      });
    } else if (text.includes("社区") && text.includes("命名")) {
      content = JSON.stringify({ name: "测试社区" });
    } else if (text.includes("拍卖")) {
      content = JSON.stringify({ action: "pass" });
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        id: "mock",
        object: "chat.completion",
        created: Math.floor(Date.now() / 1000),
        model: parsed.model ?? "mock",
        choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      })
    );
    if (calls % 10 === 0) console.log(`mock calls: ${calls}`);
  });
});

server.listen(PORT, () => console.log(`mock LLM on http://127.0.0.1:${PORT}/v1`));
