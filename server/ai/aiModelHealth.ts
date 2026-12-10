/**
 * 模型健康巡检 + 失败后的「换哪个模型」建议。
 *
 * 设计目标（对应线上事故：第 5 号座位被分到已下架的 Hy4-preview，403 卡死开局）：
 * 1. 定时（默认每 30 分钟）用极短 ping 巡检模型池，不用等到玩家点「开始对局」才发现模型没了；
 * 2. 预检失败时直接给出「可用 + 更快/更合适」的替换候选，并说清换过去有什么不同；
 * 3. 巡检结果只在内存里，不落盘、不含 Key，可安全下发到前端。
 */
import { AI_CONFIG, resolveAiModelConfig } from "./aiConfig.js";
import { SILICONFLOW_ALL_MODEL_IDS } from "../lab/siliconflowModels.js";
import { classifyModelFailure, pingAiModelConfig, type ModelProbeResult } from "./aiModelProbe.js";
import { describeModel, describeModelSwap } from "./aiModelProfile.js";

export interface ModelHealthEntry {
  model: string;
  ok: boolean;
  latencyMs: number;
  checkedAt: number;
  /** 失败时的中文原因 */
  title?: string;
  advice?: string;
  /** 原始错误（已脱敏、截断） */
  message?: string;
}

export interface ModelAlternative {
  model: string;
  label: string;
  vendor: string;
  speed: string;
  /** 最近一次实测延迟；未检测时为空 */
  latencyMs?: number;
  /** 「换过去有什么不同」 */
  note: string;
}

const cache = new Map<string, ModelHealthEntry>();
let timer: NodeJS.Timeout | null = null;
let sweeping = false;
let lastSweepAt = 0;
let lastSweepChecked = 0;

function healthyFreshWindowMs(): number {
  return Math.max(AI_CONFIG.modelHealthIntervalMs * 2, 60_000);
}

export function modelHealthModelList(): string[] {
  return [...new Set(SILICONFLOW_ALL_MODEL_IDS)];
}

/** 巡检一批模型；probe 可注入用于测试。 */
export async function sweepModelHealth(options: {
  models?: string[];
  probe?: (model: string) => Promise<ModelProbeResult>;
  concurrency?: number;
} = {}): Promise<{ checked: number; okCount: number; at: number }> {
  const models = options.models?.length ? [...new Set(options.models)] : modelHealthModelList();
  const concurrency = Math.max(1, Math.min(4, options.concurrency ?? 2));
  const shared = resolveAiModelConfig();
  const probe =
    options.probe ??
    (async (model: string) => {
      if (!shared) return { ok: false, latencyMs: 0, message: "未配置模型 Key" };
      return pingAiModelConfig(
        { ...shared, model },
        { timeoutMs: AI_CONFIG.modelHealthTimeoutMs, maxTokens: 4, retryTransient: false }
      );
    });

  if (sweeping) return { checked: 0, okCount: 0, at: lastSweepAt };
  sweeping = true;
  const queue = models.slice();
  try {
    const runOne = async (model: string) => {
      const started = Date.now();
      let result: ModelProbeResult;
      try {
        result = await probe(model);
      } catch (error) {
        const info = classifyModelFailure(error);
        result = {
          ok: false,
          latencyMs: Date.now() - started,
          message: info.title,
          status: info.status,
        };
      }
      const info = result.ok ? null : classifyModelFailure(result);
      const previous = cache.get(model);
      cache.set(model, {
        model,
        ok: result.ok,
        latencyMs: result.latencyMs,
        checkedAt: Date.now(),
        ...(result.ok
          ? {}
          : { title: info?.title, advice: info?.advice, message: result.message }),
      });
      if (previous?.ok === true && !result.ok) {
        console.warn(`[ai-health] ${model} 由可用转为不可用：${info?.title ?? result.message ?? "未知原因"}`);
      }
      if (previous?.ok === false && result.ok) {
        console.log(`[ai-health] ${model} 已恢复可用（${result.latencyMs}ms）`);
      }
    };
    const workers = Array.from({ length: concurrency }, async () => {
      while (queue.length > 0) {
        const model = queue.shift();
        if (!model) break;
        await runOne(model);
      }
    });
    await Promise.all(workers);
    // 清理一天都没更新过的历史条目（模型下架后不会一直被展示）
    const cutoff = Date.now() - 24 * 60 * 60_000;
    for (const [model, entry] of cache) {
      if (entry.checkedAt < cutoff) cache.delete(model);
    }
    lastSweepAt = Date.now();
    lastSweepChecked = models.length;
    const okCount = models.filter((m) => cache.get(m)?.ok).length;
    return { checked: models.length, okCount, at: lastSweepAt };
  } finally {
    sweeping = false;
  }
}

export function getModelHealth(model: string): ModelHealthEntry | undefined {
  return cache.get(model);
}

/** 把任意一次真实调用结果记进健康缓存（预检失败/成功也会更新，巡检关闭时同样有效）。 */
export function recordModelHealth(
  model: string,
  ok: boolean,
  latencyMs: number,
  options: { status?: number; message?: string } = {}
): void {
  const key = (model ?? "").trim();
  if (!key) return;
  const info = ok ? null : classifyModelFailure({ status: options.status, message: options.message ?? "" });
  cache.set(key, {
    model: key,
    ok,
    latencyMs,
    checkedAt: Date.now(),
    ...(ok ? {} : { title: info?.title, advice: info?.advice, message: options.message }),
  });
}

export function isModelHealthy(model: string, now = Date.now()): boolean {
  const entry = cache.get(model);
  if (!entry) return false;
  return entry.ok && now - entry.checkedAt < healthyFreshWindowMs();
}

export interface ModelHealthSnapshot {
  checkedAt: number;
  checkedModels: number;
  intervalMs: number;
  enabled: boolean;
  entries: ModelHealthEntry[];
}

export function getModelHealthSnapshot(): ModelHealthSnapshot {
  return {
    checkedAt: lastSweepAt,
    checkedModels: lastSweepChecked,
    intervalMs: AI_CONFIG.modelHealthIntervalMs,
    enabled: AI_CONFIG.modelHealthEnabled,
    entries: [...cache.values()].sort((a, b) => a.model.localeCompare(b.model)),
  };
}

/** 清空缓存（测试用）。 */
export function resetModelHealthCache(): void {
  cache.clear();
  lastSweepAt = 0;
  lastSweepChecked = 0;
}

/**
 * 给出可替换模型：优先近期实测可用、同通道、速度快的；
 * 尽量不和原模型同厂商，避免同一家整体故障时全军覆没。
 */
export function suggestModelAlternatives(
  failedModel: string,
  options: { limit?: number; now?: number } = {}
): ModelAlternative[] {
  const limit = Math.max(1, Math.min(5, options.limit ?? 3));
  const now = options.now ?? Date.now();
  const failedVendor = describeModel(failedModel).vendor;
  const fresh = [...cache.values()].filter(
    (e) => e.ok && now - e.checkedAt < healthyFreshWindowMs() && e.model !== failedModel
  );
  const base = fresh.length > 0
    ? fresh.sort((a, b) => a.latencyMs - b.latencyMs)
    : modelHealthModelList()
        .filter((m) => m !== failedModel)
        .map((model) => ({ model, ok: false, latencyMs: Number.POSITIVE_INFINITY, checkedAt: 0 }));

  const ranked = base
    .map((entry) => {
      const profile = describeModel(entry.model);
      return { entry, profile, sameVendor: profile.vendor === failedVendor };
    })
    .sort((a, b) => {
      if (a.sameVendor !== b.sameVendor) return a.sameVendor ? 1 : -1;
      return a.entry.latencyMs - b.entry.latencyMs;
    })
    .slice(0, limit);

  return ranked.map(({ entry }) => {
    const profile = describeModel(entry.model);
    return {
      model: entry.model,
      label: profile.label,
      vendor: profile.vendor,
      speed: profile.speed,
      ...(Number.isFinite(entry.latencyMs) ? { latencyMs: entry.latencyMs } : {}),
      note: describeModelSwap(failedModel, entry.model),
    };
  });
}

/** 服务启动时调用：先等几秒让进程稳定，再立即巡检一次，之后按间隔重复。 */
export function startModelHealthMonitor(): void {
  if (!AI_CONFIG.modelHealthEnabled || timer) return;
  const intervalMs = AI_CONFIG.modelHealthIntervalMs;
  const kickoff = setTimeout(() => {
    void sweepModelHealth().catch((error) => {
      console.warn("[ai-health] 首次巡检失败：", error instanceof Error ? error.message : error);
    });
  }, 8_000);
  kickoff.unref?.();
  timer = setInterval(() => {
    void sweepModelHealth().catch((error) => {
      console.warn("[ai-health] 定时巡检失败：", error instanceof Error ? error.message : error);
    });
  }, intervalMs);
  timer.unref?.();
}

export function stopModelHealthMonitor(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
