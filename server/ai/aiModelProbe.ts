/**
 * 模型连通性探测与失败归因（预检 / 定时健康检查 / 运行期报错共用同一套判定）。
 *
 * 分开成独立模块的原因：`aiPreflight` 与 `aiModelHealth` 都要发同一种极短 ping，
 * 且需要把供应商的各种错误码翻译成运营可读的中文原因与下一步建议。
 */
import OpenAI from "openai";
import { AI_CONFIG, type AiModelConfig } from "./aiConfig.js";

export interface ModelProbeResult {
  ok: boolean;
  latencyMs: number;
  /** 面向运营的可读信息（已脱敏、截断） */
  message?: string;
  /** HTTP 状态码（网络错误时为 undefined） */
  status?: number;
}

export type ModelFailureKind =
  | "auth"
  | "quota"
  | "model_unavailable"
  | "model_missing"
  | "rate_limit"
  | "server"
  | "network"
  | "unknown";

export interface ModelFailureInfo {
  kind: ModelFailureKind;
  status?: number;
  /** 一句话原因 */
  title: string;
  /** 下一步该做什么 */
  advice: string;
  /** 是否值得原样重试 */
  retryable: boolean;
}

export function isSiliconFlowCfg(cfg: Pick<AiModelConfig, "provider" | "baseURL">): boolean {
  return /siliconflow/i.test(cfg.provider) || /siliconflow\./i.test(cfg.baseURL ?? "");
}

function isTransientProbeError(error: unknown): boolean {
  const status = (error as { status?: number } | undefined)?.status;
  if (status === 429 || status === 500 || status === 502 || status === 503 || status === 504) {
    return true;
  }
  const message = error instanceof Error ? error.message : String(error);
  return /timeout|timed out|terminated|connection error|hang up|socket|ECONNRESET|ETIMEDOUT|fetch failed|429|500|502|503|504/i.test(
    message
  );
}

function isParamBadRequest(error: unknown): boolean {
  const status = (error as { status?: number } | undefined)?.status;
  const message = error instanceof Error ? error.message : String(error);
  if (
    /supported API model names|model[_\s-]*not[_\s-]*found|does not exist|invalid.*model|unknown.*model|insufficient|unauthorized|authentication|api[_\s-]*key|\b401\b|\b402\b|\b403\b/i.test(
      message
    )
  ) {
    return false;
  }
  if (status === 400) return true;
  return /\b400\b|invalid.*param|unknown.*field|extra_forbidden|unrecognized|enable_thinking/i.test(
    message
  );
}

/** 把任意错误翻译成「原因 + 下一步」，用于预检失败提示与健康检查记录。 */
export function classifyModelFailure(error: unknown): ModelFailureInfo {
  const status = (error as { status?: number } | undefined)?.status;
  const rawMessage = (error as { message?: unknown } | undefined)?.message;
  const message = typeof rawMessage === "string" ? rawMessage : String(error ?? "");
  const lower = message.toLowerCase();

  if (/insufficient|quota|balance|余额|欠费|exceeded your current/.test(lower)) {
    return {
      kind: "quota",
      status,
      title: "账户额度不足",
      advice: "给该供应商账户充值，或换用其它已开通的模型。",
      retryable: false,
    };
  }
  if (status === 401 || /unauthorized|invalid api key|authentication|invalid_api_key/.test(lower)) {
    return {
      kind: "auth",
      status,
      title: "API Key 无效或已失效",
      advice: "检查服务器上的 Key（是否过期、是否复制完整），改完重启服务。",
      retryable: false,
    };
  }
  if (status === 402) {
    return {
      kind: "quota",
      status,
      title: "账户额度不足（402）",
      advice: "充值或换用其它已开通的模型。",
      retryable: false,
    };
  }
  if (status === 403) {
    return {
      kind: "model_unavailable",
      status,
      title: "供应商拒绝该模型（多半已下架 / 未开通）",
      advice: "把该 AI 换成列表里「可用」的模型，再点开局。",
      retryable: false,
    };
  }
  if (status === 404 || /model[_\s-]*not[_\s-]*found|does not exist|unknown model|invalid model/.test(lower)) {
    return {
      kind: "model_missing",
      status,
      title: "模型不存在或已更名",
      advice: "换一个仍在上架的模型。",
      retryable: false,
    };
  }
  if (status === 429 || /rate limit|too many requests|429/.test(lower)) {
    return {
      kind: "rate_limit",
      status,
      title: "请求过于频繁（限流）",
      advice: "等 1–2 分钟重试；频繁出现可把 AI 数量调低或更换供应商。",
      retryable: true,
    };
  }
  if (status != null && status >= 500) {
    return {
      kind: "server",
      status,
      title: "供应商服务端异常",
      advice: "稍后重试；持续异常可换一个模型或供应商。",
      retryable: true,
    };
  }
  if (/timeout|timed out|terminated|connection error|hang up|socket|ECONNRESET|ETIMEDOUT|fetch failed/.test(lower)) {
    return {
      kind: "network",
      status,
      title: "网络连接失败或超时",
      advice: "检查服务器出网 / 代理设置，稍后重试。",
      retryable: true,
    };
  }
  return {
    kind: "unknown",
    status,
    title: "模型调用失败",
    advice: "先点「换一个模型」；仍失败请查看服务端日志。",
    retryable: true,
  };
}

/** 发一条极短请求确认「这个 Key + 这个模型」当前可用。 */
export async function pingAiModelConfig(
  cfg: AiModelConfig,
  options: { timeoutMs?: number; maxTokens?: number; retryTransient?: boolean } = {}
): Promise<ModelProbeResult> {
  const started = Date.now();
  const timeoutMs = options.timeoutMs ?? AI_CONFIG.preflightTimeoutMs;
  const maxTokens = options.maxTokens ?? 16;
  const retryTransient = options.retryTransient ?? true;
  const client = new OpenAI({
    apiKey: cfg.apiKey,
    ...(cfg.baseURL ? { baseURL: cfg.baseURL } : {}),
    maxRetries: 0,
  });
  let includeDisableThinking = isSiliconFlowCfg(cfg);

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const body = {
        model: cfg.model,
        temperature: 0,
        max_tokens: maxTokens,
        messages: [
          { role: "system" as const, content: "只回复 ok" },
          { role: "user" as const, content: "ping" },
        ],
        ...(includeDisableThinking ? { enable_thinking: false } : {}),
      } as OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming;
      await client.chat.completions.create(body, { timeout: timeoutMs });
      return { ok: true, latencyMs: Date.now() - started };
    } catch (error) {
      if (attempt === 0) {
        if (includeDisableThinking && isParamBadRequest(error)) {
          includeDisableThinking = false;
          continue;
        }
        if (retryTransient && isTransientProbeError(error)) {
          await new Promise((r) => setTimeout(r, 400));
          continue;
        }
      }
      const info = classifyModelFailure(error);
      const message = (error instanceof Error ? error.message : String(error))
        .replace(/sk-[A-Za-z0-9_-]+/g, "sk-***")
        .slice(0, 200);
      return {
        ok: false,
        latencyMs: Date.now() - started,
        status: (error as { status?: number } | undefined)?.status,
        message: message || info.title,
      };
    }
  }
  return { ok: false, latencyMs: Date.now() - started, message: "probe failed" };
}
