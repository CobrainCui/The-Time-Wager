import OpenAI from "openai";
import {
  AI_CONFIG,
  isAiModelConfigured,
  resolveAiModelConfig,
  type AiModelConfig,
} from "./aiConfig.js";

/**
 * 产品级模型调用封装。
 *
 * - Key 只在服务端读取，日志与错误信息里不出现 Key。
 * - 每次调用带硬超时；失败返回 null，由上层退回启发式策略。
 * - 不抛异常给玩家流程：AI 出错最多是「这轮打得普通」，不会让房间卡住。
 */

const CLIENT_CACHE = new Map<string, OpenAI>();
const MAX_CLIENT_CACHE_SIZE = 16;

function getClient(cfg: AiModelConfig): OpenAI {
  // Key 参与签名（只在内存里比较）：不同座位即使前缀/长度相同，也不会复用错客户端。
  const signature = `${cfg.baseURL ?? "default"}|${cfg.apiKey}`;
  const existing = CLIENT_CACHE.get(signature);
  if (existing) {
    // LRU 刷新：移到末尾
    CLIENT_CACHE.delete(signature);
    CLIENT_CACHE.set(signature, existing);
    return existing;
  }
  const created = new OpenAI({
    apiKey: cfg.apiKey,
    ...(cfg.baseURL ? { baseURL: cfg.baseURL } : {}),
    maxRetries: 0,
  });
  CLIENT_CACHE.set(signature, created);
  if (CLIENT_CACHE.size > MAX_CLIENT_CACHE_SIZE) {
    const oldestKey = CLIENT_CACHE.keys().next().value;
    if (oldestKey !== undefined) CLIENT_CACHE.delete(oldestKey);
  }
  return created;
}

export interface AiLlmUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface AiLlmResult {
  ok: boolean;
  data: unknown | null;
  raw: string;
  /** 模型实际返回的原始思维链 / 内心推演全文（不包含敏感信息） */
  rawThinking?: string;
  usage?: AiLlmUsage;
  latencyMs: number;
  error?: string;
}

export interface AiLlmOptions {
  timeoutMs?: number;
  maxRetries?: number;
  maxOutputTokens?: number;
  /** 首字超时：发出请求后多久还没收到第一段内容（含思考内容）就掐断重试 */
  firstTokenTimeoutMs?: number;
  /** 中途卡住：已经在吐字，但连续多久没有新内容就掐断重试 */
  idleTimeoutMs?: number;
  /** 指定模型配置（按 AI 座位）；不传则使用共享配置 */
  config?: AiModelConfig | null;
  /** 用于日志；不要包含敏感信息 */
  label?: string;
  /** 关闭推理链（DeepSeek v4 thinking / SiliconFlow enable_thinking）；默认取 AI_CONFIG.disableThinking */
  disableThinking?: boolean;
  /** 推理预算（SiliconFlow thinking_budget，范围 128..32768） */
  thinkingBudget?: number;
  /** 推理强度提示（开启思考且非 SiliconFlow DeepSeek 时透传 reasoning_effort: low / medium） */
  reasoningEffort?: "minimal" | "low" | "medium" | "high";
  /** 外部取消信号（例如实验室单拍硬截止） */
  signal?: AbortSignal;
}

/**
 * 判断配置是否指向硅基流动（SiliconFlow）或托管于其上的国产模型。
 */
export function isSiliconFlowConfig(cfg: AiModelConfig): boolean {
  return (
    /siliconflow/i.test(cfg.provider) ||
    /siliconflow\./i.test(cfg.baseURL ?? "") ||
    /^(?:Pro\/)?(?:deepseek-ai|Qwen|zai-org|THUDM|moonshotai|MiniMaxAI|stepfun-ai|tencent|meituan-longcat|inclusionAI|XingChenAGI)\//i.test(
      cfg.model
    )
  );
}

/**
 * 判断模型是否属于推理 / 思考链模型（开启思考时需流式保活，避免长推理断连）。
 */
export function isReasoningModel(cfg: AiModelConfig): boolean {
  return /deepseek|qwen3|qwq|glm-z1|glm-4\.5|glm-5|kimi-k2|kimi-k3|minimax-m|step-?3|hy[34]|hunyuan-a13b|longcat|ling-flash|xing4/i.test(
    cfg.model
  );
}

/** 从文本正文中提取 `<think>...</think>` 段落，避免干扰 JSON 解析同时保留原始思考原文。 */
export function extractThinkTags(text: string): { content: string; think: string } {
  const thinkParts: string[] = [];
  let cleaned = text.replace(/<think>([\s\S]*?)<\/think>/gi, (_m, inner: string) => {
    const t = inner.trim();
    if (t) thinkParts.push(t);
    return "";
  });
  // 处理未闭合的 <think> 标签（若后方含 JSON 对象则保留 JSON 并剥离前段思考，避免阻塞解析）
  const unclosedIdx = cleaned.search(/<think>/i);
  if (unclosedIdx >= 0) {
    const afterTag = cleaned.slice(unclosedIdx + "<think>".length);
    const jsonStart = afterTag.indexOf("{");
    if (jsonStart >= 0 && afterTag.lastIndexOf("}") > jsonStart) {
      const thinkHead = afterTag.slice(0, jsonStart).trim();
      if (thinkHead) thinkParts.push(thinkHead);
      cleaned = `${cleaned.slice(0, unclosedIdx)} ${afterTag.slice(jsonStart)}`;
    } else {
      const restThink = afterTag.trim();
      if (restThink) thinkParts.push(restThink);
      cleaned = cleaned.slice(0, unclosedIdx);
    }
  }
  return { content: cleaned.trim(), think: thinkParts.join("\n\n").trim() };
}

function stripJsonFence(text: string): string {
  let t = text.trim();
  if (t.startsWith("```")) {
    t = t.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "").trim();
  }
  const first = t.indexOf("{");
  const last = t.lastIndexOf("}");
  if (first >= 0 && last > first) t = t.slice(first, last + 1);
  return t;
}

function escapeControlCharsInStrings(text: string): string {
  let out = "";
  let inString = false;
  let escaped = false;
  for (const ch of text) {
    if (!inString) {
      if (ch === '"') inString = true;
      out += ch;
      continue;
    }
    if (escaped) {
      out += ch;
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      out += ch;
      escaped = true;
    } else if (ch === '"') {
      out += ch;
      inString = false;
    } else if (ch === "\n") {
      out += "\\n";
    } else if (ch === "\r") {
      out += "\\r";
    } else if (ch === "\t") {
      out += "\\t";
    } else {
      out += ch;
    }
  }
  return out;
}

function extractBalancedJsonObjects(text: string): string[] {
  const objects: string[] = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "{") {
      if (depth === 0) start = i;
      depth += 1;
    } else if (ch === "}" && depth > 0) {
      depth -= 1;
      if (depth === 0 && start >= 0) {
        objects.push(text.slice(start, i + 1));
        start = -1;
      }
    }
  }
  return objects;
}

function tryParseJsonCandidates(slice: string): unknown | null {
  const noTrailingCommas = slice.replace(/,\s*([}\]])/g, "$1");
  const candidates = [
    slice,
    escapeControlCharsInStrings(slice),
    noTrailingCommas,
    escapeControlCharsInStrings(noTrailingCommas),
    slice.replace(/[“”]/g, '"').replace(/[‘’]/g, "'"),
  ];
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      /* try next */
    }
  }
  return null;
}

function parseJson(text: string): unknown | null {
  const base = stripJsonFence(text);
  const direct = tryParseJsonCandidates(base);
  if (direct !== null) return direct;

  // 若前后带了额外花括号/说明文字，从后往前扫描完整顶层 {...} 并解析最后一个合法对象
  const objects = extractBalancedJsonObjects(text);
  for (let i = objects.length - 1; i >= 0; i--) {
    const parsed = tryParseJsonCandidates(objects[i]);
    if (parsed !== null) return parsed;
  }
  return null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryable(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  // 推理模型偶发「只返回思维链、content 为空」或长思考期间 TCP 被对端断开（terminated）/ 并发握手 Connection error；必须重试。
  return /timeout|timed out|terminated|connection error|hang up|socket|aborted|ECONNABORTED|EPIPE|429|500|502|503|504|ECONNRESET|ETIMEDOUT|fetch failed|network|empty response/i.test(
    message
  );
}

function isNonParamBadRequest(message: string): boolean {
  return /supported API model names|model[_\s-]*not[_\s-]*found|does not exist|invalid.*model|unknown.*model|insufficient|unauthorized|authentication|api[_\s-]*key|\b401\b|\b402\b|\b403\b/i.test(
    message
  );
}

function isThinkingParamBadRequest(error: unknown): boolean {
  const status = (error as { status?: number } | undefined)?.status;
  const message = error instanceof Error ? error.message : String(error);
  if (isNonParamBadRequest(message)) return false;
  if (status === 400) return true;
  return /\b400\b|invalid.*param|unknown.*field|extra_forbidden|unrecognized|thinking_budget|enable_thinking/i.test(
    message
  );
}

/** 只保留用户可读的错误摘要，避免把请求体/Key 写进日志。 */
function safeErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/sk-[A-Za-z0-9_-]+/g, "sk-***").slice(0, 240);
}

async function requestOnce(
  cfg: AiModelConfig,
  system: string,
  user: string,
  options: Required<Pick<AiLlmOptions, "timeoutMs" | "maxOutputTokens">> & {
    useJsonMode: boolean;
    disableThinking: boolean;
    thinkingBudget?: number;
    reasoningEffort?: AiLlmOptions["reasoningEffort"];
    omitSiliconFlowThinkingParams?: boolean;
    externalSignal?: AbortSignal;
    firstTokenTimeoutMs?: number;
    idleTimeoutMs?: number;
  }
): Promise<{ raw: string; rawThinking?: string; usage?: AiLlmUsage }> {
  const startedAt = Date.now();
  if (options.externalSignal?.aborted) {
    throw new Error("aborted");
  }
  const isDeepSeek = /deepseek/i.test(`${cfg.provider} ${cfg.model}`);
  const isSiliconFlow = isSiliconFlowConfig(cfg);
  const isReasoning = isReasoningModel(cfg);
  // 开启思考链时使用流式接收，防止长推理期间静默连接被网关/undici 断开（terminated）。
  const useStreaming = !options.disableThinking && (isDeepSeek || isSiliconFlow || isReasoning);

  const clampedBudget =
    options.thinkingBudget != null
      ? Math.min(32_768, Math.max(128, Math.floor(options.thinkingBudget)))
      : undefined;

  const thinkingBody: Record<string, unknown> = {};
  if (isSiliconFlow) {
    if (!options.omitSiliconFlowThinkingParams) {
      if (options.disableThinking) {
        thinkingBody.enable_thinking = false;
      } else if (clampedBudget != null) {
        thinkingBody.enable_thinking = true;
        thinkingBody.thinking_budget = clampedBudget;
      }
    }
  } else if (isDeepSeek) {
    if (options.disableThinking) {
      thinkingBody.thinking = { type: "disabled" as const };
    } else if (options.reasoningEffort) {
      thinkingBody.reasoning_effort = options.reasoningEffort;
    }
  }

  const baseBody = {
    model: cfg.model,
    temperature: AI_CONFIG.temperature,
    max_tokens: options.maxOutputTokens,
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    ...(options.useJsonMode ? { response_format: { type: "json_object" as const } } : {}),
    ...thinkingBody,
  };

  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  let onExternalAbort: (() => void) | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error(`timeout ${options.timeoutMs}ms`));
    }, options.timeoutMs + 500);
    if (options.externalSignal) {
      onExternalAbort = () => {
        controller.abort();
        reject(new Error("aborted"));
      };
      options.externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  });

  const cleanupHooks = () => {
    if (timer) clearTimeout(timer);
    if (options.externalSignal && onExternalAbort) {
      options.externalSignal.removeEventListener("abort", onExternalAbort);
    }
  };

  if (useStreaming) {
    // 早发现：首字迟迟不来 / 吐字中途卡住时立刻掐断，交给上层马上重试，不干等到总超时。
    let stallError: Error | null = null;
    let watchdog: NodeJS.Timeout | undefined;
    const armWatchdog = (ms: number | undefined, message: string) => {
      if (watchdog) clearTimeout(watchdog);
      watchdog = undefined;
      if (!ms || ms <= 0) return;
      watchdog = setTimeout(() => {
        stallError = new Error(message);
        controller.abort();
      }, ms);
    };

    const consumeStream = async (): Promise<{ raw: string; rawThinking?: string; usage?: AiLlmUsage }> => {
      armWatchdog(
        options.firstTokenTimeoutMs,
        `first token timeout ${options.firstTokenTimeoutMs}ms`
      );
      const stream = (await getClient(cfg).chat.completions.create(
        {
          ...baseBody,
          stream: true,
          stream_options: { include_usage: true },
        } as OpenAI.Chat.ChatCompletionCreateParamsStreaming,
        { timeout: options.timeoutMs, signal: controller.signal }
      )) as AsyncIterable<OpenAI.Chat.ChatCompletionChunk>;
      let raw = "";
      let rawThinking = "";
      let usage: AiLlmUsage | undefined;
      for await (const chunk of stream) {
        const delta = chunk.choices?.[0]?.delta as
          | { content?: string | null; reasoning_content?: string | null; reasoning?: string | null }
          | undefined;
        // 完整采集 reasoning_content / reasoning，既保持长推理流活跃，又保留原始思考过程
        const reasoningPiece = delta?.reasoning_content ?? delta?.reasoning ?? "";
        if (reasoningPiece) rawThinking += reasoningPiece;
        const piece = delta?.content ?? "";
        if (piece) raw += piece;
        // 收到任意内容（含思考）就重置「中途卡住」计时
        if (reasoningPiece || piece) {
          armWatchdog(options.idleTimeoutMs, `stream idle timeout ${options.idleTimeoutMs}ms`);
        }
        if (chunk.usage) {
          usage = {
            promptTokens: chunk.usage.prompt_tokens ?? 0,
            completionTokens: chunk.usage.completion_tokens ?? 0,
            totalTokens: chunk.usage.total_tokens ?? 0,
          };
        }
      }
      if (watchdog) clearTimeout(watchdog);
      watchdog = undefined;
      const extracted = extractThinkTags(raw);
      const cleanRaw = extracted.content || raw;
      const combinedThinking = [rawThinking.trim(), extracted.think].filter(Boolean).join("\n\n").trim();
      if (!cleanRaw.trim()) throw new Error("empty response");
      return { raw: cleanRaw, rawThinking: combinedThinking || undefined, usage };
    };
    try {
      return await Promise.race([consumeStream(), timeout]);
    } catch (error) {
      // 掐断由早发现触发时，抛出具名错误，让上层按「可重试」处理并在进度里显示「已重新发起」
      if (stallError) throw stallError;
      throw error;
    } finally {
      if (watchdog) clearTimeout(watchdog);
      cleanupHooks();
    }
  }

  const request = getClient(cfg).chat.completions.create(
    baseBody as OpenAI.Chat.ChatCompletionCreateParamsNonStreaming,
    { timeout: options.timeoutMs, signal: controller.signal }
  );

  let response: OpenAI.Chat.ChatCompletion;
  try {
    response = (await Promise.race([request, timeout])) as OpenAI.Chat.ChatCompletion;
  } finally {
    cleanupHooks();
  }

  const msg = response.choices?.[0]?.message as
    | { content?: string | null; reasoning_content?: string | null; reasoning?: string | null }
    | undefined;
  const rawMessageContent = msg?.content ?? "";
  const msgThinking = (msg?.reasoning_content ?? msg?.reasoning ?? "").trim();
  const extracted = extractThinkTags(rawMessageContent);
  const raw = extracted.content || rawMessageContent;
  const combinedThinking = [msgThinking, extracted.think].filter(Boolean).join("\n\n").trim();
  if (!raw.trim()) throw new Error("empty response");
  const usage = response.usage
    ? {
        promptTokens: response.usage.prompt_tokens ?? 0,
        completionTokens: response.usage.completion_tokens ?? 0,
        totalTokens: response.usage.total_tokens ?? 0,
      }
    : undefined;
  // latencyMs 由调用方用总耗时记录；这里不返回，避免误解
  void startedAt;
  return { raw, rawThinking: combinedThinking || undefined, usage };
}

/**
 * 请求一个 JSON 对象。失败返回 ok=false，不抛出。
 */
export async function askAiJson(
  system: string,
  user: string,
  options: AiLlmOptions = {}
): Promise<AiLlmResult> {
  const startedAt = Date.now();
  const cfg = options.config !== undefined ? options.config : resolveAiModelConfig();
  if (!cfg) {
    return {
      ok: false,
      data: null,
      raw: "",
      latencyMs: 0,
      error: "AI 模型未配置",
    };
  }

  const requestedTimeoutMs = options.timeoutMs ?? AI_CONFIG.decisionTimeoutMs;
  const maxRetries = options.maxRetries ?? AI_CONFIG.maxRetries;
  const disableThinking = options.disableThinking ?? AI_CONFIG.disableThinking;
  const requestedMaxTokens = options.maxOutputTokens ?? AI_CONFIG.maxOutputTokens;
  const isDeepSeek = /deepseek/i.test(`${cfg.provider} ${cfg.model}`);
  const isSiliconFlow = isSiliconFlowConfig(cfg);
  // 调用方显式传入 timeoutMs 时严格尊重其紧预算（如实验室单拍/单轮限额），仅在未指定时为原生 DeepSeek 兜底。
  const timeoutMs =
    options.timeoutMs == null && !disableThinking && isDeepSeek && !isSiliconFlow
      ? Math.max(requestedTimeoutMs, 65_000)
      : requestedTimeoutMs;
  const clampedThinkingBudget =
    options.thinkingBudget != null
      ? Math.min(32_768, Math.max(128, Math.floor(options.thinkingBudget)))
      : undefined;
  const maxOutputTokens =
    !disableThinking && clampedThinkingBudget != null
      ? Math.max(requestedMaxTokens, clampedThinkingBudget + 500)
      : options.maxOutputTokens == null && !disableThinking && isDeepSeek && !isSiliconFlow
        ? Math.max(requestedMaxTokens, 16_000)
        : requestedMaxTokens;
  const reasoningEffort = options.reasoningEffort;
  const label = options.label ?? "decision";
  const errors: string[] = [];
  let omitSiliconFlowThinkingParams = false;
  let omitJsonMode = false;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (options.signal?.aborted) {
      errors.push("aborted");
      break;
    }
    const useJsonMode = attempt === 0 && !omitJsonMode;
    const effectiveMaxTokens = omitSiliconFlowThinkingParams
      ? Math.max(maxOutputTokens, 2400)
      : maxOutputTokens;
    try {
      const { raw, rawThinking, usage } = await requestOnce(cfg, system, user, {
        timeoutMs,
        maxOutputTokens: effectiveMaxTokens,
        useJsonMode,
        disableThinking,
        thinkingBudget: clampedThinkingBudget,
        reasoningEffort,
        omitSiliconFlowThinkingParams,
        externalSignal: options.signal,
        firstTokenTimeoutMs: options.firstTokenTimeoutMs,
        idleTimeoutMs: options.idleTimeoutMs,
      });
      const data = parseJson(raw);
      if (data == null) {
        errors.push(`attempt ${attempt + 1}: JSON 解析失败`);
        if (attempt < maxRetries && !options.signal?.aborted) await sleep(300 * (attempt + 1));
        continue;
      }
      return {
        ok: true,
        data,
        raw,
        rawThinking,
        usage,
        latencyMs: Date.now() - startedAt,
      };
    } catch (error) {
      const message = safeErrorMessage(error);
      errors.push(`attempt ${attempt + 1}: ${message}`);
      if (options.signal?.aborted) {
        break;
      }
      // SiliconFlow 个别模型不支持 enable_thinking/thinking_budget 时，自动去掉这两个参数立即重试一次。
      if (isSiliconFlow && !omitSiliconFlowThinkingParams && isThinkingParamBadRequest(error)) {
        omitSiliconFlowThinkingParams = true;
        attempt -= 1;
        continue;
      }
      // 个别兼容端连 response_format: json_object 也不支持（400），去掉后立即重试一次。
      if (!omitJsonMode && useJsonMode && isThinkingParamBadRequest(error)) {
        omitJsonMode = true;
        attempt -= 1;
        continue;
      }
      if (attempt < maxRetries && isRetryable(error)) {
        await sleep(350 * (attempt + 1));
        continue;
      }
      break;
    }
  }

  return {
    ok: false,
    data: null,
    raw: "",
    latencyMs: Date.now() - startedAt,
    error: `${label}: ${errors.join(" | ")}`,
  };
}

/**
 * 兼容旧调用：返回解析后的数据，失败返回 null。
 * 产品流程请优先使用 askAiJson 以拿到 usage / latency。
 */
export async function askLLM(systemPrompt: string, userPrompt: string): Promise<any> {
  const result = await askAiJson(systemPrompt, userPrompt, { label: "legacy" });
  return result.ok ? result.data : null;
}

export { isAiModelConfigured, resolveAiModelConfig };
