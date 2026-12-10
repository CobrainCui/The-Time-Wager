import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { askAiJson } from "./llmClient.js";
import type { AiModelConfig } from "./aiConfig.js";

/**
 * A2 验收：流式调用里的「早发现」。
 * - 首字迟迟不来：几百毫秒内掐断，不等到总超时；
 * - 中途卡住：吐了一段后停住，同样提前掐断。
 */

type FakeServer = { baseURL: string; close: () => Promise<void> };

function startFakeStreamServer(onRequest: (res: http.ServerResponse) => void): Promise<FakeServer> {
  return new Promise((resolve) => {
    const server = http.createServer((_req, res) => {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });
      onRequest(res);
    });
    server.listen(0, "127.0.0.1", () => {
      const address = server.address() as AddressInfo;
      resolve({
        baseURL: `http://127.0.0.1:${address.port}/v1`,
        close: () =>
          new Promise<void>((done) => {
            server.closeAllConnections?.();
            server.close(() => done());
          }),
      });
    });
  });
}

function chatConfig(baseURL: string): AiModelConfig {
  // provider 含 siliconflow 才会走流式通道
  return {
    apiKey: "sk-test",
    baseURL,
    model: "deepseek-ai/DeepSeek-V4.1-Flash",
    provider: "siliconflow",
    source: "shared",
  };
}

test("首字迟迟不来：按 firstTokenTimeoutMs 提前掐断", async () => {
  const fake = await startFakeStreamServer(() => {
    /* 收到请求但一直不吐字 */
  });
  try {
    const startedAt = Date.now();
    const result = await askAiJson("sys", "usr", {
      config: chatConfig(fake.baseURL),
      timeoutMs: 10_000,
      maxRetries: 0,
      disableThinking: false,
      firstTokenTimeoutMs: 400,
      idleTimeoutMs: 400,
    });
    const elapsed = Date.now() - startedAt;
    assert.equal(result.ok, false);
    assert.match(result.error ?? "", /first token timeout/i);
    assert.ok(elapsed < 5_000, `应在早发现阈值附近结束，实际 ${elapsed}ms`);
  } finally {
    await fake.close();
  }
});

test("吐字中途卡住：按 idleTimeoutMs 提前掐断", async () => {
  const fake = await startFakeStreamServer((res) => {
    // 先吐一段思考内容，然后卡住不结束
    res.write(
      `data: ${JSON.stringify({
        id: "chunk",
        object: "chat.completion.chunk",
        choices: [{ index: 0, delta: { reasoning_content: "想到一半……" } }],
      })}\n\n`
    );
  });
  try {
    const startedAt = Date.now();
    const result = await askAiJson("sys", "usr", {
      config: chatConfig(fake.baseURL),
      timeoutMs: 10_000,
      maxRetries: 0,
      disableThinking: false,
      firstTokenTimeoutMs: 5_000,
      idleTimeoutMs: 400,
    });
    const elapsed = Date.now() - startedAt;
    assert.equal(result.ok, false);
    assert.match(result.error ?? "", /stream idle timeout/i);
    assert.ok(elapsed < 5_000, `应在中途卡住阈值附近结束，实际 ${elapsed}ms`);
  } finally {
    await fake.close();
  }
});
