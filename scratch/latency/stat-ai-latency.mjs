// 从会话存档里统计 AI 决策真实耗时（只读）
import fs from "fs";
const files = process.argv.slice(2);
const rows = [];
function walk(o, ctx, depth = 0) {
  if (!o || typeof o !== "object" || depth > 12) return;
  if (Array.isArray(o)) { o.forEach((x) => walk(x, ctx, depth + 1)); return; }
  if (typeof o.latencyMs === "number" && o.kind) {
    rows.push({ ...ctx, kind: o.kind, ms: o.latencyMs, model: o.model ?? "", pid: o.playerId ?? "", at: o.timestamp ?? o.at ?? 0 });
    return;
  }
  for (const [k, v] of Object.entries(o)) walk(v, ctx, depth + 1);
}
for (const f of files) {
  const j = JSON.parse(fs.readFileSync(f, "utf8"));
  const sessions = j.sessions ?? [j];
  for (const s of sessions) {
    const diffs = {};
    const players = s.snapshot?.players ?? s.players ?? s.game?.players ?? [];
    for (const p of players) diffs[p.id] = p.aiDifficulty ?? p.difficulty ?? "";
    const before = rows.length;
    walk(s, { mock: !!s.mock, cond: s.condition ?? "", file: f.split(/[\/]/).pop(), sid: s.sessionId ?? "", start: s.sessionStartedAt ?? "" });
    for (let i = before; i < rows.length; i++) rows[i].diff = diffs[rows[i].pid] || "?";
  }
}
const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? Math.round(s[Math.min(s.length - 1, Math.floor(p * s.length))] / 1000 * 10) / 10 : "-"; };
const groups = {};
for (const r of rows) { const k = `${r.mock?"MOCK":"real"}|${r.model.split("/").pop()}|${r.kind}`; (groups[k] ??= []).push(r.ms); }
console.log("总条数", rows.length, "会话", new Set(rows.map(r=>r.sid)).size);
console.log("kind|难度\tN\t中位s\tP90s\tP95s\t最大s");
for (const [k, a] of Object.entries(groups).sort()) console.log(`${k}\t${a.length}\t${q(a,.5)}\t${q(a,.9)}\t${q(a,.95)}\t${q(a,.999)}`);
const starts = rows.map(r=>r.start).filter(Boolean).sort(); console.log("时间范围", starts[0], "→", starts.at(-1));
const models = {}; rows.forEach(r=>models[r.model]=(models[r.model]||0)+1); console.log("模型", models);
