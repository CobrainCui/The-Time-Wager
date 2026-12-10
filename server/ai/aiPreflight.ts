/**
 * AI 开局前连通性检测（严格 Agent 模式）。
 *
 * 目的：不联网 / Key 失效 / 模型名错误 / 模型被下架时，**不允许开局**，
 * 而不是让 AI 在局内悄悄退回本地策略。
 *
 * 检测只发一条极短请求（个位数 token），成功后缓存一段时间，
 * 避免每次点击开局都重复消耗额度。
 *
 * 失败时除了原因，还会带上「换哪个模型 / 换了有什么不同」的建议，
 * 让房主在等待房就能一键修复，而不是只看到一句 403。
 */
import type { GameState, Player } from "../state/gameState.js";
import { isAiPlayer } from "../util/isAiPlayer.js";
import { AI_CONFIG, resolveAiModelConfigForPlayer, type AiModelConfig } from "./aiConfig.js";
import {
  classifyModelFailure,
  pingAiModelConfig,
  type ModelFailureInfo,
} from "./aiModelProbe.js";
import { suggestModelAlternatives, recordModelHealth, type ModelAlternative } from "./aiModelHealth.js";

export interface AiPreflightFailure {
  playerId: string;
  name: string;
  slot: number | null;
  model: string | null;
  kind: "preflight" | "not_configured";
  /** 原始错误（已脱敏） */
  message: string;
  /** 中文原因（如「供应商拒绝该模型（多半已下架 / 未开通）」） */
  reason?: string;
  /** 下一步建议 */
  hint?: string;
  status?: number;
  /** 该失败座位可替换的模型（含「换了有什么不同」） */
  alternatives?: ModelAlternative[];
}

export interface AiPreflightSeatResult {
  playerId: string;
  name: string;
  slot: number | null;
  model: string | null;
  ok: boolean;
  latencyMs: number;
  message?: string;
  reason?: string;
}

export interface AiPreflightResult {
  ok: boolean;
  checked: number;
  failures: AiPreflightFailure[];
  results?: AiPreflightSeatResult[];
  /** 失败时给出的可替换模型（不含 Key） */
  alternatives?: ModelAlternative[];
  at: number;
  /** 全部命中缓存时为 true（没有产生新请求） */
  cached: boolean;
}

interface CacheEntry {
  ok: boolean;
  at: number;
  latencyMs?: number;
  message?: string;
  status?: number;
  reason?: string;
  hint?: string;
}

const cache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<{ ok: boolean; latencyMs: number; message?: string; status?: number }>>();

function aiPlayers(game: GameState): Player[] {
  return game.players.filter((p) => isAiPlayer(p) && p.connected);
}

function signature(ai: Player, cfg: AiModelConfig): string {
  // 相同 Key/模型/地址的座位共用一个检测结果；slot 只用于错误归属。
  void ai;
  return [cfg.baseURL ?? "default", cfg.model, cfg.apiKey].join("|");
}

function isFresh(entry: CacheEntry, now: number): boolean {
  const ttl = entry.ok ? AI_CONFIG.preflightCacheMs : 10_000;
  return now - entry.at < ttl;
}

function failureFor(
  ai: Player,
  message: string,
  kind: AiPreflightFailure["kind"],
  info?: ModelFailureInfo
): AiPreflightFailure {
  const cfg = resolveAiModelConfigForPlayer(ai);
  const alternatives =
    cfg && kind === "preflight" ? suggestModelAlternatives(cfg.model, { limit: 3 }) : undefined;
  return {
    playerId: ai.id,
    name: ai.name,
    slot: ai.aiSlot ?? null,
    model: cfg?.model ?? null,
    kind,
    message,
    ...(info ? { reason: info.title, hint: info.advice } : {}),
    ...(info?.status != null ? { status: info.status } : {}),
    ...(alternatives && alternatives.length > 0 ? { alternatives } : {}),
  };
}

/**
 * 只读缓存状态：不发起网络请求。
 * 有任何 AI 的配置未检测过 / 缓存过期，返回 null（状态未知）。
 */
export function cachedAiPreflight(game: GameState, now = Date.now()): AiPreflightResult | null {
  const ais = aiPlayers(game);
  if (ais.length === 0) {
    return { ok: true, checked: 0, failures: [], results: [], at: now, cached: true };
  }

  const failures: AiPreflightFailure[] = [];
  const results: AiPreflightSeatResult[] = [];
  for (const ai of ais) {
    const cfg = resolveAiModelConfigForPlayer(ai);
    if (!cfg) {
      const msg = `座位 ${ai.aiSlot ?? "?"} 未配置模型 Key；严格模式不允许开局。`;
      failures.push(failureFor(ai, msg, "not_configured"));
      results.push({
        playerId: ai.id,
        name: ai.name,
        slot: ai.aiSlot ?? null,
        model: null,
        ok: false,
        latencyMs: 0,
        message: msg,
      });
      continue;
    }
    const entry = cache.get(signature(ai, cfg));
    if (!entry || !isFresh(entry, now)) return null;
    results.push({
      playerId: ai.id,
      name: ai.name,
      slot: ai.aiSlot ?? null,
      model: cfg.model,
      ok: entry.ok,
      latencyMs: entry.latencyMs ?? 0,
      ...(entry.message ? { message: entry.message } : {}),
      ...(entry.reason ? { reason: entry.reason } : {}),
    });
    if (!entry.ok) {
      failures.push(
        failureFor(
          ai,
          entry.message ?? "模型连接检测失败",
          "preflight",
          entry.reason
            ? { kind: "unknown", title: entry.reason, advice: entry.hint ?? "", retryable: false }
            : classifyModelFailure({ status: entry.status, message: entry.message ?? "" })
        )
      );
    }
  }
  const alternatives =
    failures.length > 0 ? suggestModelAlternatives(failures[0].model ?? "", { limit: 3 }) : undefined;
  return {
    ok: failures.length === 0,
    checked: ais.length,
    failures,
    results,
    ...(alternatives && alternatives.length > 0 ? { alternatives } : {}),
    at: now,
    cached: true,
  };
}

/** 是否允许开局：严格模式必须有新鲜的通过记录。 */
export function canStartWithAi(game: GameState): { ok: boolean; message?: string } {
  if (!AI_CONFIG.strictAgent) return { ok: true };
  const ais = aiPlayers(game);
  if (ais.length === 0) return { ok: true };
  const cached = cachedAiPreflight(game);
  if (!cached) {
    return {
      ok: false,
      message: "严格 Agent 模式：AI 模型连接尚未检测。请先在管理端点「检测 AI 连接」，检测通过后再开局。",
    };
  }
  if (!cached.ok) {
    const names = cached.failures
      .map((f) => `${f.name}（${f.reason ?? f.message}）`)
      .join("；");
    return {
      ok: false,
      message: `严格 Agent 模式：${names}。修复后请点「检测 AI 连接」再开局。`,
    };
  }
  return { ok: true };
}

/**
 * 实际检测所有 AI 座位。相同 Key/模型/地址只请求一次。
 * force=true 时忽略缓存（管理员点「重试」）。
 */
export async function verifyAiAgents(
  game: GameState,
  options: { force?: boolean } = {}
): Promise<AiPreflightResult> {
  const now = Date.now();
  if (!options.force) {
    const cached = cachedAiPreflight(game, now);
    if (cached) return cached;
  }

  const ais = aiPlayers(game);
  if (ais.length === 0) {
    return { ok: true, checked: 0, failures: [], results: [], at: now, cached: false };
  }

  const failures: AiPreflightFailure[] = [];
  const results: AiPreflightSeatResult[] = [];
  const bySignature = new Map<string, { cfg: AiModelConfig; players: Player[] }>();

  for (const ai of ais) {
    const cfg = resolveAiModelConfigForPlayer(ai);
    if (!cfg) {
      const msg = `座位 ${ai.aiSlot ?? "?"} 未配置模型 Key；严格模式不允许开局。`;
      failures.push(failureFor(ai, msg, "not_configured"));
      results.push({
        playerId: ai.id,
        name: ai.name,
        slot: ai.aiSlot ?? null,
        model: null,
        ok: false,
        latencyMs: 0,
        message: msg,
      });
      continue;
    }
    const sig = signature(ai, cfg);
    const bucket = bySignature.get(sig);
    if (bucket) bucket.players.push(ai);
    else bySignature.set(sig, { cfg, players: [ai] });
  }

  const entries = [...bySignature.entries()];
  await Promise.all(
    entries.map(async ([sig, { cfg, players }]) => {
      let pending = inFlight.get(sig);
      if (!pending) {
        pending = pingAiModelConfig(cfg).finally(() => inFlight.delete(sig));
        inFlight.set(sig, pending);
      }
      const result = await pending;
      const info = result.ok ? null : classifyModelFailure({ status: result.status, message: result.message ?? "" });
      recordModelHealth(cfg.model, result.ok, result.latencyMs, {
        status: result.status,
        message: result.message,
      });
      cache.set(sig, {
        ok: result.ok,
        at: Date.now(),
        latencyMs: result.latencyMs,
        message: result.message,
        status: result.status,
        ...(info ? { reason: info.title, hint: info.advice } : {}),
      });
      for (const ai of players) {
        results.push({
          playerId: ai.id,
          name: ai.name,
          slot: ai.aiSlot ?? null,
          model: cfg.model,
          ok: result.ok,
          latencyMs: result.latencyMs,
          ...(result.message ? { message: result.message } : {}),
          ...(info ? { reason: info.title } : {}),
        });
      }
      if (!result.ok) {
        for (const ai of players) {
          failures.push(
            failureFor(ai, result.message ?? "模型连接检测失败", "preflight", info ?? undefined)
          );
        }
      }
    })
  );

  const alternatives =
    failures.length > 0 ? suggestModelAlternatives(failures[0].model ?? "", { limit: 3 }) : undefined;

  return {
    ok: failures.length === 0,
    checked: entries.length,
    failures,
    results,
    ...(alternatives && alternatives.length > 0 ? { alternatives } : {}),
    at: Date.now(),
    cached: false,
  };
}

/** 模型成功响应后写入通过缓存（避免重复检测）。 */
export function markAiPreflightOk(ai: Player): void {
  const cfg = resolveAiModelConfigForPlayer(ai);
  if (!cfg) return;
  cache.set(signature(ai, cfg), { ok: true, at: Date.now() });
}

/** 把检测结果写入房间状态，供管理端故障横幅展示。 */
export function applyAiPreflightToGame(game: GameState, result: AiPreflightResult): void {
  const failures = (game.aiFailures ??= {});
  const failedIds = new Map(result.failures.map((f) => [f.playerId, f]));
  for (const ai of aiPlayers(game)) {
    const failure = failedIds.get(ai.id);
    if (failure) {
      failures[ai.id] = {
        playerId: ai.id,
        name: ai.name,
        phase: game.phase,
        at: result.at,
        message: failure.message,
        kind: failure.kind,
      };
    } else if (failures[ai.id]?.kind === "preflight" || failures[ai.id]?.kind === "not_configured") {
      delete failures[ai.id];
    }
  }
}

/** 管理端修复配置后清空缓存，强制重新检测。 */
export function clearAiPreflightCache(): void {
  cache.clear();
}
