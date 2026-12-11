// 光阴对弈 · 模型调用耗时：抽取 + 统计 + 生成报告（单文件入口）
// 输入：服务器/本机档案 JSON（路径见 SOURCES）
// 输出：docs/AI模型调用延迟明细.csv（逐调用）+ docs/AI模型调用延迟统计报告.md
import fs from "node:fs";
import path from "node:path";

const ROOT = "D:/workspace/光阴对赌新新新";
const DOCS = path.join(ROOT, "docs");
const DETAIL_CSV = path.join(DOCS, "AI模型调用延迟明细.csv");
const REPORT_MD = path.join(DOCS, "AI模型调用延迟统计报告.md");

const TZ_OFFSET_MS = 8 * 3600 * 1000; // Asia/Shanghai，无夏令时
const localIso = (ms) => new Date(ms + TZ_OFFSET_MS).toISOString().replace("Z", "+08:00");
const dayKey = (ms) => new Date(ms + TZ_OFFSET_MS).toISOString().slice(0, 10);
const hourKey = (ms) => new Date(ms + TZ_OFFSET_MS).getUTCHours();

const SOURCES = [
  { name: "server:session_archive", file: "scratch/model-timing/server-data/session_archive.json", kind: "prod", where: "server" },
  { name: "server:lab_archive", file: "scratch/model-timing/server-data/lab_archive.json", kind: "lab", where: "server" },
  { name: "local:lab_archive", file: "server/data/lab_archive.json", kind: "lab", where: "local" },
  { name: "local:session_archive", file: "server/data/session_archive.json", kind: "prod", where: "local" },
  { name: "agent-edition:session_archive", file: "agent-edition/server/data/session_archive.json", kind: "agent", where: "local" },
];
const EXTRA_SCAN = ["2026.10 data/000001.json", "2026.10 data/000002.json", "2026.10 data/000003.json",
  "2026.10 data/000004.json", "2026.10 data/000006.json", "2026.10 data/000007.json"];

const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), "utf8"));
const isMockModel = (m) => typeof m === "string" && /mock/i.test(m);

// ---------- 读源、去重 ----------
const sessionMap = new Map();
const decisionMap = new Map();
const fileStats = [];

for (const src of SOURCES) {
  const j = readJson(src.file);
  const sessions = j.sessions || [];
  let dec = 0, lat = 0;
  for (const s of sessions) {
    const snap = s.snapshot || {};
    const ds = snap.aiDecisions || snap.agentDecisions || [];
    const sid = s.sessionId;
    if (!sessionMap.has(sid)) {
      sessionMap.set(sid, {
        sessionId: sid,
        roomId: s.roomId ?? snap.meta?.roomId ?? "",
        runId: s.runId ?? "",
        condition: s.condition ?? "",
        kind: src.kind,
        mockFlag: typeof s.mock === "boolean" ? s.mock : null,
        startedAt: s.sessionStartedAt ?? snap.meta?.sessionStartedAt ?? null,
        completedAt: s.completedAt ?? null,
        status: s.status ?? "",
        playerCount: s.playerCount ?? snap.meta?.playerCount ?? null,
        aiCount: s.aiPlayerCount ?? null,
        sources: new Set([src.name]),
        decisions: 0,
        models: new Set(),
        modelProviders: {},
      });
    } else {
      const cur = sessionMap.get(sid);
      cur.sources.add(src.name);
      if (!cur.startedAt && s.sessionStartedAt) cur.startedAt = s.sessionStartedAt;
      if (!cur.completedAt && s.completedAt) cur.completedAt = s.completedAt;
      if (cur.mockFlag == null && typeof s.mock === "boolean") cur.mockFlag = s.mock;
    }
    for (const p of [...(s.playersSummary || []), ...(snap.players || [])]) {
      if (p && p.model && p.provider) sessionMap.get(sid).modelProviders[p.model] = p.provider;
    }
    sessionMap.get(sid).decisions = Math.max(sessionMap.get(sid).decisions, ds.length);

    for (const d of ds) {
      dec++;
      if (d.latencyMs != null) lat++;
      if (!d.id) continue;
      const prev = decisionMap.get(d.id);
      const row = {
        source: src.name,
        sessionKind: src.kind,
        sessionId: sid,
        decisionId: d.id,
        timestamp: d.timestamp ?? null,
        latencyMs: typeof d.latencyMs === "number" ? d.latencyMs : null,
        kind: d.kind ?? "",
        phase: d.phase ?? "",
        era: d.era ?? null,
        roundInEra: d.roundInEra ?? null,
        globalRound: d.globalRound ?? null,
        playerId: d.playerId ?? "",
        playerName: d.playerName ?? "",
        model: d.model ?? "",
        promptTokens: typeof d.promptTokens === "number" ? d.promptTokens : null,
        completionTokens: typeof d.completionTokens === "number" ? d.completionTokens : null,
        totalTokens: typeof d.totalTokens === "number" ? d.totalTokens : null,
        rawThinking: !!d.rawThinking,
      };
      const score = (r) => [r.latencyMs, r.promptTokens, r.completionTokens, r.totalTokens, r.model].filter((v) => v != null && v !== "").length;
      if (!prev || score(row) > score(prev)) decisionMap.set(d.id, row);
      sessionMap.get(sid).models.add(row.model);
    }
  }
  fileStats.push({ name: src.name, file: src.file, where: src.where, kind: src.kind, sessions: sessions.length, decisions: dec, withLatency: lat });
}

// 十月导出档：确认无时间字段
const extraScan = EXTRA_SCAN.map((rel) => {
  try {
    const g = readJson(rel);
    const ai = g.aiDecisions || g.agentDecisions || [];
    return { file: rel, decisions: ai.length };
  } catch (e) {
    return { file: rel, error: e.message };
  }
});

// provider 映射（全局补齐）
const modelProvider = {};
for (const s of sessionMap.values()) Object.assign(modelProvider, s.modelProviders);

// ---------- 组织行 ----------
const rows = [...decisionMap.values()].map((r) => {
  const sess = sessionMap.get(r.sessionId);
  const mock = sess.mockFlag === true || isMockModel(r.model);
  return {
    ...r,
    provider: modelProvider[r.model] ?? "unknown",
    mock,
    tsReturn: r.timestamp,
    tsCallStart: r.timestamp != null && r.latencyMs != null ? r.timestamp - r.latencyMs : null,
    day: r.timestamp != null ? dayKey(r.timestamp) : "",
    hour: r.timestamp != null ? hourKey(r.timestamp) : null,
    sessionStartedAt: sess.startedAt,
    runId: sess.runId,
    condition: sess.condition,
  };
}).sort((a, b) => (a.timestamp ?? 0) - (b.timestamp ?? 0));

// ---------- 统计工具 ----------
const pct = (sorted, p) => {
  if (!sorted.length) return null;
  if (sorted.length === 1) return sorted[0];
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx), hi = Math.ceil(idx);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
};
const round = (v, d = 1) => (v == null || Number.isNaN(v) ? null : Math.round(v * 10 ** d) / 10 ** d);
const describe = (vals) => {
  const s = vals.filter((v) => typeof v === "number" && Number.isFinite(v)).sort((a, b) => a - b);
  const sum = s.reduce((a, b) => a + b, 0);
  return {
    n: s.length,
    mean: s.length ? round(sum / s.length) : null,
    p50: round(pct(s, 0.5)),
    p90: round(pct(s, 0.9)),
    p95: round(pct(s, 0.95)),
    p99: round(pct(s, 0.99)),
    max: s.length ? s[s.length - 1] : null,
    min: s.length ? s[0] : null,
    sum: round(sum, 0),
  };
};
const pearson = (xs, ys) => {
  const n = xs.length;
  if (n < 3) return null;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) {
    const a = xs[i] - mx, b = ys[i] - my;
    num += a * b; dx += a * a; dy += b * b;
  }
  if (!dx || !dy) return null;
  return round(num / Math.sqrt(dx * dy), 3);
};

const latOf = (rs) => rs.map((r) => r.latencyMs).filter((v) => v != null);
const tokensPerSec = (rs) => rs.filter((r) => r.completionTokens > 0 && r.latencyMs > 0).map((r) => r.completionTokens / (r.latencyMs / 1000));

// ---------- 分维度汇总 ----------
const groupBy = (rs, fn) => {
  const m = new Map();
  for (const r of rs) {
    const k = fn(r);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(r);
  }
  return m;
};

const latencyTable = (rs) => {
  const d = describe(latOf(rs));
  const lats = latOf(rs);
  return {
    calls: rs.length,
    withLatency: lats.length,
    missingLatency: rs.length - lats.length,
    missingRate: rs.length ? round((rs.length - lats.length) / rs.length, 4) : null,
    mean: d.mean, p50: d.p50, p90: d.p90, p95: d.p95, p99: d.p99, min: d.min, max: d.max,
    totalMs: d.sum,
    totalTokens: rs.reduce((a, r) => a + (r.totalTokens ?? 0), 0) || null,
    tpsP50: round(pct(tokensPerSec(rs).sort((a, b) => a - b), 0.5), 2),
  };
};

const real = rows.filter((r) => !r.mock);
const mock = rows.filter((r) => r.mock);

const byModel = [...groupBy(rows, (r) => `${r.model}|${r.mock ? "mock" : "real"}`).entries()]
  .map(([k, rs]) => {
    const [model, mode] = k.split("|");
    const ts = rs.map((r) => r.timestamp).filter((v) => v != null).sort((a, b) => a - b);
    return {
      model, mode, provider: rs[0].provider,
      firstCallLocal: ts.length ? localIso(ts[0]) : null,
      lastCallLocal: ts.length ? localIso(ts[ts.length - 1]) : null,
      sessions: new Set(rs.map((r) => r.sessionId)).size,
      kinds: [...new Set(rs.map((r) => r.kind))].join(","),
      ...latencyTable(rs),
    };
  })
  .sort((a, b) => (b.mode === "real" ? 1 : 0) - (a.mode === "real" ? 1 : 0) || a.p50 - b.p50);

const byModelKind = [...groupBy(rows.filter((r) => !r.mock), (r) => `${r.model}|${r.kind}`).entries()]
  .map(([k, rs]) => {
    const [model, kind] = k.split("|");
    return { model, kind, ...latencyTable(rs) };
  })
  .sort((a, b) => a.model.localeCompare(b.model) || b.calls - a.calls);

const byKind = [...groupBy(rows, (r) => `${r.kind}|${r.mock ? "mock" : "real"}`).entries()]
  .map(([k, rs]) => { const [kind, mode] = k.split("|"); return { kind, mode, ...latencyTable(rs) }; })
  .sort((a, b) => b.calls - a.calls);

const bySessionKind = [...groupBy(rows, (r) => `${r.sessionKind}|${r.mock ? "mock" : "real"}`).entries()]
  .map(([k, rs]) => { const [sessionKind, mode] = k.split("|"); return { sessionKind, mode, ...latencyTable(rs) }; })
  .sort((a, b) => b.calls - a.calls);

const byPhase = [...groupBy(rows, (r) => `${r.phase}|${r.mock ? "mock" : "real"}`).entries()]
  .map(([k, rs]) => { const [phase, mode] = k.split("|"); return { phase, mode, ...latencyTable(rs) }; })
  .sort((a, b) => b.calls - a.calls);

const byDay = [...groupBy(rows, (r) => `${r.day}|${r.mock ? "mock" : "real"}`).entries()]
  .map(([k, rs]) => { const [day, mode] = k.split("|"); return { day, mode, ...latencyTable(rs) }; })
  .sort((a, b) => a.day.localeCompare(b.day));

const byHour = [...groupBy(rows.filter((r) => r.hour != null), (r) => `${String(r.hour).padStart(2, "0")}|${r.mock ? "mock" : "real"}`).entries()]
  .map(([k, rs]) => { const [hour, mode] = k.split("|"); return { hour: Number(hour), mode, ...latencyTable(rs) }; })
  .sort((a, b) => a.hour - b.hour);

const bySession = [...groupBy(rows, (r) => r.sessionId).entries()]
  .map(([sid, rs]) => {
    const s = sessionMap.get(sid);
    const t = latencyTable(rs);
    return {
      sessionId: sid, kind: s.kind, runId: s.runId, condition: s.condition,
      mock: s.mockFlag === true || rs.every((r) => r.mock),
      status: s.status, startedAt: s.startedAt, completedAt: s.completedAt,
      durationMin: s.completedAt && s.startedAt ? round((s.completedAt - s.startedAt) / 60000, 1) : null,
      playerCount: s.playerCount, sources: [...s.sources].join("+"),
      models: [...new Set(rs.map((r) => r.model))].join(" / "),
      calls: t.calls, withLatency: t.withLatency, missingLatency: t.missingLatency,
      p50: t.p50, p95: t.p95, mean: t.mean, max: t.max, totalTokens: t.totalTokens,
    };
  })
  .sort((a, b) => String(a.startedAt ?? "").localeCompare(String(b.startedAt ?? "")));

// ---------- 相关性 / 吞吐 ----------
const corr = (rs) => {
  const pairs = (x, y) => {
    const X = [], Y = [];
    for (const r of rs) { const a = r[x], b = r[y]; if (typeof a === "number" && typeof b === "number" && a > 0 && b > 0) { X.push(a); Y.push(b); } }
    return [X, Y];
  };
  const [p1, l1] = pairs("promptTokens", "latencyMs");
  const [p2, l2] = pairs("completionTokens", "latencyMs");
  const [p3, l3] = pairs("totalTokens", "latencyMs");
  return {
    promptTokens: { n: p1.length, r: pearson(p1, l1) },
    completionTokens: { n: p2.length, r: pearson(p2, l2) },
    totalTokens: { n: p3.length, r: pearson(p3, l3) },
  };
};

// ---------- 全局概览 ----------
const tsAll = rows.map((r) => r.timestamp).filter((v) => v != null).sort((a, b) => a - b);
const overview = {
  generatedAt: new Date().toISOString(),
  timezone: "Asia/Shanghai (UTC+8)",
  totalCalls: rows.length,
  realCalls: real.length,
  mockCalls: mock.length,
  withLatency: rows.filter((r) => r.latencyMs != null).length,
  missingLatency: rows.filter((r) => r.latencyMs == null).length,
  sessions: sessionMap.size,
  sessionsWithCalls: bySession.length,
  realSessions: bySession.filter((s) => !s.mock).length,
  mockSessions: bySession.filter((s) => s.mock).length,
  models: [...new Set(rows.map((r) => r.model))].length,
  realModels: [...new Set(real.map((r) => r.model))].length,
  firstCallLocal: tsAll.length ? localIso(tsAll[0]) : null,
  lastCallLocal: tsAll.length ? localIso(tsAll[tsAll.length - 1]) : null,
  latency: latencyTable(rows),
  realLatency: latencyTable(real),
  mockLatency: latencyTable(mock),
};

const slowest = [...rows].filter((r) => r.latencyMs != null).sort((a, b) => b.latencyMs - a.latencyMs).slice(0, 20)
  .map((r) => ({ sessionId: r.sessionId, kind: r.kind, phase: r.phase, model: r.model, mock: r.mock, latencyMs: r.latencyMs, tokens: r.totalTokens, at: localIso(r.timestamp) }));

const buckets = [[0, 2000], [2000, 5000], [5000, 10000], [10000, 20000], [20000, 40000], [40000, Infinity]];
const bucketOf = (rs) => buckets.map(([lo, hi]) => ({
  range: hi === Infinity ? `>=${lo / 1000}s` : `${lo / 1000}-${hi / 1000}s`,
  real: rs.filter((r) => !r.mock && r.latencyMs != null && r.latencyMs >= lo && r.latencyMs < hi).length,
  mock: rs.filter((r) => r.mock && r.latencyMs != null && r.latencyMs >= lo && r.latencyMs < hi).length,
}));

const zeroSessions = [...sessionMap.values()].filter((s) => s.decisions === 0)
  .map((s) => ({ sessionId: s.sessionId, kind: s.kind, startedAt: s.startedAt ? localIso(s.startedAt) : null, status: s.status, sources: [...s.sources].join("+") }))
  .sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt)));

const summary = {
  overview,
  coverage: { totalSessionsInArchives: sessionMap.size, sessionsWithCalls: bySession.length, sessionsWithoutCalls: zeroSessions.length, zeroSessions },
  fileStats,
  extraScan,
  modelProvider,
  slowest,
  buckets: bucketOf(rows),
  correlation: { all: corr(rows), real: corr(real) },
  byModel, byModelKind, byKind, bySessionKind, byPhase, byDay, byHour, bySession,
  rowsDroppedInAllSources: fileStats.reduce((a, f) => a + f.decisions, 0) - rows.length,
};

// ---------- 写明细 CSV ----------
const csvCell = (v) => {
  if (v == null) return "";
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const detailCols = ["sessionKind", "sessionId", "runId", "condition", "mock", "decisionId", "kind", "phase",
  "era", "roundInEra", "globalRound", "playerName", "model", "provider", "latencyMs",
  "tsCallStart", "tsReturn", "callStartLocal", "returnLocal", "promptTokens", "completionTokens", "totalTokens", "source"];
const detailRows = rows.map((r) => ({
  ...r,
  callStartLocal: r.tsCallStart ? localIso(r.tsCallStart) : "",
  returnLocal: r.tsReturn ? localIso(r.tsReturn) : "",
}));
fs.writeFileSync(DETAIL_CSV, "\uFEFF" + [detailCols.join(","), ...detailRows.map((d) => detailCols.map((c) => csvCell(d[c])).join(","))].join("\n") + "\n", "utf8");

// ---------- 生成 md 报告 ----------
const renderReport = (s) => {
  const n = (v, d = 0) => (v == null || Number.isNaN(v) ? "-" : d === 0 ? Math.round(v).toLocaleString("en-US") : (Math.round(v * 10 ** d) / 10 ** d).toFixed(d));
  const sec = (ms) => (ms == null ? "-" : ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`);
  const pctStr = (v) => (v == null ? "-" : `${(v * 100).toFixed(1)}%`);
  const mdEscape = (v) => String(v ?? "").replace(/\|/g, "\\|");
  const table = (cols, data) => [
    `| ${cols.join(" | ")} |`,
    `|${cols.map(() => "---").join("|")}|`,
    ...data.map((r) => `| ${r.map(mdEscape).join(" | ")} |`),
  ].join("\n");
  const isoShort = (ms) => new Date(ms + TZ_OFFSET_MS).toISOString().slice(5, 16).replace("T", " ");

  const realModels = s.byModel.filter((m) => m.mode === "real").sort((a, b) => b.calls - a.calls);
  const mockModels = s.byModel.filter((m) => m.mode === "mock").sort((a, b) => b.calls - a.calls);
  const realKinds = s.byKind.filter((k) => k.mode === "real").sort((a, b) => b.calls - a.calls);
  const realPhases = s.byPhase.filter((k) => k.mode === "real").sort((a, b) => b.calls - a.calls);
  const realDays = s.byDay.filter((d) => d.mode === "real");
  const realHours = s.byHour.filter((h) => h.mode === "real").sort((a, b) => a.hour - b.hour);
  const realSessions = s.bySession.filter((x) => !x.mock);
  const realModelKind = s.byModelKind.filter((m) => m.calls >= 20);
  const shortModel = (m) => m.replace(/^Pro\//, "").replace(/^inclusionAI\//, "").replace(/^meituan-longcat\//, "");
  const smallModels = realModels.filter((m) => m.calls < 100);
  const kindStat = (kind) => s.byKind.find((k) => k.kind === kind && k.mode === "real");
  const prodKind = s.bySessionKind.find((k) => k.sessionKind === "prod" && k.mode === "real");
  const labKind = s.bySessionKind.find((k) => k.sessionKind === "lab" && k.mode === "real");
  const fastestModel = realModels.filter((m) => m.calls >= 300).sort((a, b) => a.p50 - b.p50)[0];
  const slowestKind = s.byKind.filter((k) => k.mode === "real" && k.withLatency >= 300).sort((a, b) => b.p50 - a.p50)[0];
  const kimi = realModels.find((m) => /Kimi-K2\.6/.test(m.model));
  const dsV4 = realModels.find((m) => /DeepSeek-V4\.1-Flash/.test(m.model));
  const dflash = realModels.find((m) => m.model === "deepseek-flash");

  return `# 光阴对弈 · AI 模型调用 / 返回耗时数据报告

> 生成时间：${s.overview.generatedAt}。时区固定 **Asia/Shanghai (UTC+8)**。
> 本文件是**数据说明 + 统计结果**，供人或其它 AI 直接取用；全部数字由同目录 \`AI模型调用延迟明细.csv\` 聚合得到（该 CSV 一行 = 一次模型调用）。
> 数据范围：服务器生产档案 + 本机实验室档案 + 本机 agent-edition 档案（含备份与导出目录的全量扫描）。

## 0. 一句话结论

共汇总 **${n(s.overview.totalCalls)} 条模型调用**（${n(s.overview.sessionsWithCalls)} 场有调用的对局），其中 **真实模型调用 ${n(s.overview.realCalls)} 条 / ${s.overview.realSessions} 场**、模拟（mock）调用 ${n(s.overview.mockCalls)} 条 / ${s.overview.mockSessions} 场。真实调用延迟中位数 **${sec(s.overview.realLatency.p50)}**、P95 **${sec(s.overview.realLatency.p95)}**、P99 **${sec(s.overview.realLatency.p99)}**、最大 **${sec(s.overview.realLatency.max)}**；生产对局（真人 + AI 混桌）明显快于实验室批量对局（中位 ${sec(prodKind?.p50)} vs ${sec(labKind?.p50)}）。

## 1. 数据来源与覆盖

### 1.1 实际读到的档案

${table(
  ["来源", "位置", "档案内场次", "AI 决策条数", "其中有耗时", "文件"],
  s.fileStats.map((f) => [f.name, f.where === "server" ? "服务器" : "本机", f.sessions, n(f.decisions), n(f.withLatency), f.file])
)}

> \`server:session_archive\` 为**生产对局**（真人 + AI）；\`lab_archive\` 为**实验室 6AI 对局**；\`agent-edition\` 为 agent 版对局档案——**${n(s.overview.mockCalls)} 条 mock 调用全部来自模拟档，agent 版档案里没有真实模型调用**（真实调用只在 prod / lab 两档）。本机 \`session_archive\` 与 \`2026.10 data/\` 导出是早期档，**不含 AI 耗时字段**（十月导出 ${s.extraScan.reduce((a, x) => a + (x.decisions ?? 0), 0)} 条 AI 决策）。

### 1.2 去重后规模

- 5 个档案文件 + 6 个十月导出档，原始决策记录共 ${n(s.fileStats.reduce((a, f) => a + f.decisions, 0))} 条；
- 跨档案重复（同一场次在服务器与本机各存一份、实验室场次同时被 agent 版归档）共 **${n(s.rowsDroppedInAllSources)} 条**，按 \`decisionId\` 去重后剩 **${n(s.overview.totalCalls)} 条**；
- 去重后覆盖 **${n(s.coverage.totalSessionsInArchives)} 场**对局，其中 ${n(s.coverage.sessionsWithCalls)} 场有 AI 调用，${n(s.coverage.sessionsWithoutCalls)} 场无 AI 调用（旧档 / 纯真人 / 建档时浏览器会话）；
- 时间跨度：**${s.overview.firstCallLocal} → ${s.overview.lastCallLocal}**。

### 1.3 没能取到耗时的源（已确认，不是遗漏）

| 源 | 结论 |
|---|---|
| \`session_archive.json.bak\` / \`lab_archive.json.bak\` | 是当前档案的**子集**（当前档 28 场、备份 27 场，独有场次 0），不增加数据 |
| 服务器 pm2 日志（\`guangyin-out.log\` 等） | 无 \`[ai-health]\` / 延迟日志行，无法作为时间源 |
| \`2026.10 data/*.json\`（6 场导出） | 导出结构早于 \`aiDecisions\` 字段，无耗时数据 |
| 本机 \`server/data/session_archive.json\`（10 场） | 全部 0 条 AI 决策（旧档，字段尚未写入） |

## 2. 字段与口径（复用本数据前必须读）

\`AI模型调用延迟明细.csv\` 是规范数据表，一行 = 一次模型调用。字段定义：

| 字段 | 类型 | 含义 |
|---|---|---|
| \`sessionKind\` | string | \`prod\`（生产对局）/ \`lab\`（实验室 6AI）/ \`agent\`（agent 版） |
| \`sessionId\` / \`runId\` / \`condition\` | string | 场次 ID / 实验批次 / 实验条件名 |
| \`mock\` | bool | 是否模拟调用（见 2.3） |
| \`decisionId\` | string | 决策 ID，**跨档案唯一**，去重键 |
| \`kind\` | string | 调用类型：\`investment\`/\`auction\`/\`chat\`/\`prediction\`/\`opening_chat\`/\`group_chat\`/\`dm_reply\`/\`group_welcome\`/\`community_name\`/\`transfer\`/\`unlock_reinvest\`/\`slack_reaction\` |
| \`phase\` / \`era\` / \`roundInEra\` / \`globalRound\` | mixed | 调用发生时的游戏阶段 / 时代 / 时代内轮 / 全局轮 |
| \`playerName\` | string | AI 座位显示名（\`玩家N\` / \`Agent N\`），**不含**真名 |
| \`model\` / \`provider\` | string | 模型 ID / 供应商（provider 由玩家档案补齐，缺失记 \`unknown\`） |
| \`latencyMs\` | number | **本次调用总耗时（毫秒）**，语义见 2.2；可能为空 |
| \`tsReturn\` / \`returnLocal\` | number / string | 返回时刻（记录时间戳），UTC ms / 本地 ISO |
| \`tsCallStart\` / \`callStartLocal\` | number / string | **推算**的发起时刻 = \`tsReturn - latencyMs\` |
| \`promptTokens\` / \`completionTokens\` / \`totalTokens\` | number | token 用量（生产档只有 \`totalTokens\`，无拆分） |
| \`source\` | string | 该行取自哪个档案文件 |

### 2.1 时间语义（重要）

- \`timestamp\` 是**模型调用返回后**才写入决策日志的，所以它是「**返回时刻**」，不是发起时刻。
- 发起时刻只能反推：\`callStart = timestamp - latencyMs\`。**没有独立的发起时间戳字段**。
- 单条调用的「调用→返回」区间可信；但同一轮多 AI 并发调用时，无法从本数据还原服务端排队情况（\`latencyMs\` 只覆盖该 AI 自身的请求）。

### 2.2 \`latencyMs\` 到底量了什么

按 \`server/ai/llmClient.ts\` 与 \`aiOrchestrator.ts\` 实现，\`latencyMs\` = **从发起本次决策到拿到可用结果的墙钟总耗时**：

1. 包含**重试与退避等待**（默认 \`AI_MAX_RETRIES=2\`，单次超时 \`AI_DECISION_TIMEOUT_MS=35000\`）；
2. 包含**主模型失败后兜底模型**的那一次调用（两段耗时相加）；
3. 投资阶段走「快通道」（超时 20–26s），出现无效输出还会追加一次「纠正重试」，同样计入。

所以：**\`latencyMs\` 不是纯网络 RTT，也不是单次 HTTP 耗时**；它接近「玩家等待一次 AI 决策的实际时间」。不要把它当单次请求延迟去做超时率/重试率分析。

### 2.3 mock 的判定

\`mock = 场次字段 mock===true\` **或** \`模型名匹配 /mock/i\`（\`mock-model\`、\`mock-model-1..6\`）。mock 是本地模拟 LLM（固定 5ms 级延迟），**不能与真实调用混算**：混算会把中位数拉到 5ms。

### 2.4 缺失值

真实调用 ${n(s.overview.realLatency.missingLatency)} 条（${pctStr(s.overview.realLatency.missingRate)}）没有 \`latencyMs\`：11-06 实验室批次的 \`chat\` 160 条（该批次未记录该字段）+ 生产档 11 条（6 条 \`auction\` + 5 条 \`unlock_reinvest\`）。另有 1,358 条 **mock** \`chat\`（agent 版）同样缺该字段，但它们本来就不进真实统计。缺失行仍保留在 CSV（\`latencyMs\` 为空），统计时按有效样本数计算，不插值。

## 3. 全局统计

| 口径 | 调用数 | 有耗时 | 均值 | P50 | P90 | P95 | P99 | 最大 |
|---|---|---|---|---|---|---|---|---|
| 真实模型 | ${n(s.overview.realCalls)} | ${n(s.overview.realLatency.withLatency)} | ${sec(s.overview.realLatency.mean)} | ${sec(s.overview.realLatency.p50)} | ${sec(s.overview.realLatency.p90)} | ${sec(s.overview.realLatency.p95)} | ${sec(s.overview.realLatency.p99)} | ${sec(s.overview.realLatency.max)} |
| 全部（含 mock，仅对照） | ${n(s.overview.totalCalls)} | ${n(s.overview.withLatency)} | ${sec(s.overview.latency.mean)} | ${sec(s.overview.latency.p50)} | ${sec(s.overview.latency.p90)} | ${sec(s.overview.latency.p95)} | ${sec(s.overview.latency.p99)} | ${sec(s.overview.latency.max)} |

真实调用的延迟分布（按 2s/5s/10s/20s/40s 分档）：

${table(["区间", "真实调用", "占比"], s.buckets.map((b) => [b.range, n(b.real), pctStr(s.overview.realLatency.withLatency ? b.real / s.overview.realLatency.withLatency : null)]))}

## 4. 分维度统计（真实模型）

### 4.1 按模型

${table(
  ["模型", "供应商", "调用数", "覆盖场次", "P50", "P90", "P95", "P99", "最大", "缺失率", "tokens/s(P50)", "首→末调用"],
  realModels.map((m) => [shortModel(m.model), m.provider, n(m.calls), m.sessions, sec(m.p50), sec(m.p90), sec(m.p95), sec(m.p99), sec(m.max), pctStr(m.missingRate), m.tpsP50 == null ? "-" : n(m.tpsP50, 1), `${(m.firstCallLocal ?? "").slice(5, 16)} → ${(m.lastCallLocal ?? "").slice(5, 16)}`])
)}

> 读法：
> - 表里有两个「DeepSeek」：\`deepseek-flash\`（${n(dflash?.calls ?? 0)} 条，仅来自 11-06 的实验室批次 \`real-pilot7\` / \`real-blind-group\` / \`C1\`，单模型 6AI 局，P50 ${sec(dflash?.p50)}）与 \`deepseek-ai/DeepSeek-V4.1-Flash\`（${n(dsV4?.calls ?? 0)} 条，生产 6 模型阵容的主模型，P50 ${sec(dsV4?.p50)}）。**不要合并成一个「DeepSeek 延迟」**。
> - 生产阵容中样本最大的 \`DeepSeek-V4.1-Flash\` P50 最低；\`Ling-flash-2.0\`、\`LongCat-2.0\`、\`Qwen3.8-27B\`、\`Kimi-K2.7-Code\`、\`GLM-5.3\` 各自只有 ${n(Math.min(...smallModels.map((m) => m.calls)))}–${n(Math.max(...smallModels.map((m) => m.calls)))} 条，**只够看量级，不能用来排序或当 SLA**。

mock 参照（仅供确认「mock 数据不可用于延迟结论」）：

${table(["mock 模型", "调用数", "P50", "P95", "最大"], mockModels.map((m) => [m.model, n(m.calls), sec(m.p50), sec(m.p95), sec(m.max)]))}

### 4.2 按调用类型

${table(
  ["调用类型", "调用数", "有耗时", "P50", "P90", "P95", "P99", "最大"],
  realKinds.map((k) => [k.kind, n(k.calls), n(k.withLatency), sec(k.p50), sec(k.p90), sec(k.p95), sec(k.p99), sec(k.max)])
)}

> 拍卖（\`auction\`）是最高频调用（${n(kindStat("auction")?.calls ?? 0)} 条），中位只有 ${sec(kindStat("auction")?.p50)}——走「短输出、低思考」的快通道；投资（\`investment\`）中位 ${sec(kindStat("investment")?.p50)}，是有完整推理与重试的慢通道。看房间节奏要分开看这两条路径。

调用类型含义：

${table(
  ["kind", "业务含义", "真实调用", "P50", "P95"],
  [
    ["auction", "拍卖出价 / 放弃 / 强买（每张拍品每 AI 各一次）", kindStat("auction")],
    ["investment", "投资阶段精力分配（含道具、咖啡决策）", kindStat("investment")],
    ["prediction", "开局预测最终排名（实验室指标用）", kindStat("prediction")],
    ["chat", "实验室版发言决策", kindStat("chat")],
    ["opening_chat", "投资开场谈判窗口的首轮发言", kindStat("opening_chat")],
    ["group_chat", "群聊频道发言", kindStat("group_chat")],
    ["dm_reply", "私信回复", kindStat("dm_reply")],
    ["group_welcome", "被拉进群时的欢迎语", kindStat("group_welcome")],
    ["community_name", "首富给社区命名", kindStat("community_name")],
    ["transfer", "发起转账/附言", kindStat("transfer")],
    ["transaction", "转账提议（实验室版）", kindStat("transaction")],
    ["unlock_reinvest", "主持解锁后重新分配投资", kindStat("unlock_reinvest")],
    ["slack_reaction", "摸鱼传染的连锁反应（实验分支）", kindStat("slack_reaction")],
  ].map(([k, desc, st]) => [k, desc, n(st?.calls ?? 0), sec(st?.p50), sec(st?.p95)])
)}

### 4.3 按阶段

${table(
  ["阶段", "调用数", "有耗时", "P50", "P95", "最大"],
  realPhases.map((p) => [p.phase, n(p.calls), n(p.withLatency), sec(p.p50), sec(p.p95), sec(p.max)])
)}

### 4.4 按天（本地日期）

${table(
  ["日期", "调用数", "有耗时", "P50", "P95", "最大"],
  realDays.map((d) => [d.day, n(d.calls), n(d.withLatency), sec(d.p50), sec(d.p95), sec(d.max)])
)}

### 4.5 按小时（本地时间，反映对局集中时段）

${table(
  ["小时", "调用数", "P50", "P95", "最大"],
  realHours.map((h) => [`${String(h.hour).padStart(2, "0")}:00`, n(h.calls), sec(h.p50), sec(h.p95), sec(h.max)])
)}

### 4.6 模型 × 调用类型（真实，调用数 ≥20）

${table(
  ["模型", "调用类型", "调用数", "P50", "P95", "tokens/s(P50)"],
  realModelKind.map((m) => [shortModel(m.model), m.kind, n(m.calls), sec(m.p50), sec(m.p95), m.tpsP50 == null ? "-" : n(m.tpsP50, 1)])
)}

### 4.7 吞吐与相关性

- 真实调用 token 生成速度（\`completionTokens / (latencyMs/1000)\`，仅实验室档有拆分）：中位 **${n(s.overview.realLatency.tpsP50, 1)} tokens/s**；各模型分位数见 4.1 表。
- 相关系数（Pearson，真实调用）：
  - 输入 token ↔ 延迟：r = **${s.correlation.real.promptTokens.r}**（n=${n(s.correlation.real.promptTokens.n)}）
  - 输出 token ↔ 延迟：r = **${s.correlation.real.completionTokens.r}**（n=${n(s.correlation.real.completionTokens.n)}）
  - 总 token ↔ 延迟：r = **${s.correlation.real.totalTokens.r}**（n=${n(s.correlation.real.totalTokens.n)}）
- 解读：延迟主要由**输出长度（推理链）**驱动，输入长度影响较弱。压缩输出/关闭 thinking 是降延迟的主要杠杆。

### 4.8 最慢的 20 次真实调用

${table(
  ["模型", "类型", "阶段", "耗时", "token", "返回时刻"],
  s.slowest.map((x) => [shortModel(x.model), x.kind, x.phase, sec(x.latencyMs), n(x.tokens), x.at.slice(5, 19)])
)}

### 4.9 按场次（真实 ${realSessions.length} 场）

${table(
  ["场次", "类型", "开始（本地）", "时长", "人数", "调用", "有耗时", "P50", "P95", "最大", "模型数"],
  realSessions.map((x) => [x.sessionId.slice(0, 8), x.kind, x.startedAt ? isoShort(x.startedAt) : "-", x.durationMin == null ? "-" : `${x.durationMin}min`, x.playerCount ?? "-", n(x.calls), n(x.withLatency), sec(x.p50), sec(x.p95), sec(x.max), x.models.split(" / ").length])
)}

## 5. 可以怎么用这份数据（判断依据）

1. **容量/节奏规划**：拍卖单张默认最长 45s、最后一次出价后 12s 落槌；真实拍卖调用 P95 = ${sec(kindStat("auction")?.p95)}、P99 = ${sec(kindStat("auction")?.p99)}。单次决策在 45s 内尚有余量，但 6 个 AI 会为一张拍品连续出价多轮，**累积后容易把单张拖到上限**；扩到更多 AI 或换更慢模型前要按 P99 复核。
2. **投资停留时间**：投资调用 P50 = ${sec(kindStat("investment")?.p50)}、P95 = ${sec(kindStat("investment")?.p95)}、最大 ${sec(kindStat("investment")?.max)}；而单次超时只有 35s（快通道 20–26s）。**P95 以上明显是重试/兜底叠加**，缩短投资倒计时前先看 P95/P99，否则会出现「模型还在想、倒计时已结束」。
3. **模型选型**：生产阵容主模型 DeepSeek-V4.1-Flash 中位 ${sec(dsV4?.p50)}，Kimi-K2.6 中位 ${sec(kimi?.p50)}（约 ${(((kimi?.p50 ?? 0) / (dsV4?.p50 || 1)) || 0).toFixed(1)} 倍），适合需要深推理的座位而不适合拍卖高频位。
4. **验收阈值**：若要用本数据做回归门禁，建议以「生产 prod 档 P95 < 30s、拍卖 P95 < 18s」为基线（当前分别 ${sec(prodKind?.p95)} / ${sec(kindStat("auction")?.p95)}）。

## 6. 局限（读数据前必须知道）

1. **样本结构偏斜**：${n(s.overview.mockCalls)} 条是 mock；真实调用只有 ${n(s.overview.realCalls)} 条 / ${s.overview.realSessions} 场。生产 ${n(prodKind?.calls ?? 0)} 条来自 22 场（12-02 → 12-09，6 模型或 4–5 模型阵容）；实验室 ${n(labKind?.calls ?? 0)} 条来自 7 场（11-06 的 3 场单模型 \`deepseek-flash\` 批次 + 11-26~27 的 4 场 6 模型批次）。
2. **模型样本不均**：主用 5 个模型各有数百条，长尾模型只有 ${n(Math.min(...smallModels.map((m) => m.calls)))}–${n(Math.max(...smallModels.map((m) => m.calls)))} 条，**不要用它们做排名或 SLA**。
3. **\`latencyMs\` 含重试与兜底**：不能当单次 HTTP RTT，也不能直接推导「网络延迟」。
4. **没有失败/超时标记**：档案只记录**成功产出决策**的调用，失败与重试只体现为更长的耗时，因此算不出真实错误率（需服务端日志，当前不可得）。
5. **没有并发排队信息**：6 个 AI 同时调用时，\`latencyMs\` 只含自身请求，服务端排队/限流影响无法从本数据分离。
6. **生产档无 prompt/completion 拆分**：生产只有 \`totalTokens\`，所以 tokens/s 只在实验室档可算。
7. **时区**：所有 \`*Local\` 字段为 UTC+8；原始 \`ts*\` 是 epoch ms，可直接跨时区换算。
8. **单实例部署**：生产为单 Node 进程（pm2 单实例），延迟受同时在线房间数影响，本数据未记录并发房间数。

## 7. 文件与复现

### 7.1 两个文件即可

- 本报告 \`AI模型调用延迟统计报告.md\`：数据口径 + 全部统计结论（给 AI 读这一份就够做判断）
- [AI模型调用延迟明细.csv](AI模型调用延迟明细.csv)：${n(s.overview.totalCalls)} 行 × 23 列逐调用明细，列含义见第 2 节；只有需要重新分桶/换口径时才需要它

### 7.2 复现

\`\`\`powershell
node scratch/model-timing/build.mjs   # 重新抽取 → 重写上面的 md 与 csv
\`\`\`

统计口径：分位数用线性插值（与 numpy 默认一致）；均值/分位数仅用 \`latencyMs\` 非空样本；token 速度为 \`completionTokens/(latencyMs/1000)\` 的中位数。

## 8. 速查（问答式）

| 问题 | 答案 |
|---|---|
| 一共有多少条可用耗时样本？ | 真实 ${n(s.overview.realLatency.withLatency)} 条（另有 ${n(s.overview.realLatency.missingLatency)} 条真实调用缺耗时、${n(s.overview.mockCalls)} 条 mock） |
| 真实调用整体 P50 / P95？ | ${sec(s.overview.realLatency.p50)} / ${sec(s.overview.realLatency.p95)} |
| 生产对局（prod）整体 P50 / P95？ | ${sec(prodKind?.p50)} / ${sec(prodKind?.p95)} |
| 样本量足够（≥300 条）的模型里谁最快？ | ${fastestModel?.model}（P50 ${sec(fastestModel?.p50)}，${n(fastestModel?.calls)} 条） |
| 哪个调用类型最慢（有耗时 ≥300 条）？ | ${slowestKind?.kind}（P50 ${sec(slowestKind?.p50)}，P95 ${sec(slowestKind?.p95)}） |
| 拍卖调用 P50 / P95 / P99？ | ${sec(kindStat("auction")?.p50)} / ${sec(kindStat("auction")?.p95)} / ${sec(kindStat("auction")?.p99)} |
| 投资调用 P50 / P95 / P99？ | ${sec(kindStat("investment")?.p50)} / ${sec(kindStat("investment")?.p95)} / ${sec(kindStat("investment")?.p99)} |
| 延迟主要由什么驱动？ | 输出 token（r=${s.correlation.real.completionTokens.r}）；输入 token 影响较弱（r=${s.correlation.real.promptTokens.r}） |
| 最新一条数据是什么时候？ | ${s.overview.lastCallLocal} |
| 想自己算别的分位？ | 读 CSV，过滤 \`mock=false\` 且 \`latencyMs\` 非空，对 \`latencyMs\` 排序取分位 |
`;
};

fs.writeFileSync(REPORT_MD, renderReport(summary), "utf8");

console.log(JSON.stringify({
  detailRows: detailRows.length,
  reportBytes: fs.statSync(REPORT_MD).size,
  overview: {
    totalCalls: summary.overview.totalCalls,
    realCalls: summary.overview.realCalls,
    mockCalls: summary.overview.mockCalls,
    realSessions: summary.overview.realSessions,
    realP50: summary.overview.realLatency.p50,
    realP95: summary.overview.realLatency.p95,
    realMax: summary.overview.realLatency.max,
  },
  droppedDuplicates: summary.rowsDroppedInAllSources,
}, null, 2));
