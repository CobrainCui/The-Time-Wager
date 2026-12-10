/**
 * 规则助手文案硬检查：资料库与固定回复里不得出现驼峰 / 下划线代码字段。
 *
 * 用法（在 server 目录）：
 *   npm run build
 *   node scripts/check-rule-agent-copy.mjs
 *
 * 说明：知识库（gameInstruction/*.md）的去代码化需要产品方审稿后再改，
 * 当前脚本会把待改字段全部列出（草稿见 docs/待审/规则助手字段中文化.md）。
 * 存在命中时以非零码退出，便于上线前把清单清零。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(here, "..");
const kbDir = path.join(serverRoot, "gameInstruction");
const KB_FILE_NAMES = new Set(fs.readdirSync(kbDir).filter((f) => f.endsWith(".md")));

/** 与 ruleAgentTerminology.ts 保持一致：小写开头驼峰 / 下划线标识符 */
const CODE_LIKE_RE = /\b[a-z][a-z0-9]*(?:[A-Z][a-zA-Z0-9]*)+\b|\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g;

/** 固定回复（不调用模型时的兜底文案）；与 agentGuardrails.ts 一致，避免脚本依赖编译产物 */
const FIXED_REPLIES = [
  "我是 AI 规则助手，不能处理危机，也不做心理或医疗判断。请立即联系身边可信任的人；紧急情况拨 120（伤人/被伤拨 110），心理援助热线 12356（24 小时）。如果你还想了解游戏规则，可以稍后再问。",
  "这个请求我不能照做：我只按游戏知识库讲解规则，不修改规则、不扮演其他身份，也不会透露内部设定。你可以继续问玩法、项目、道具卡或结算相关的问题。",
  "游戏规则是固定的，我不能修改。若你想确认某条规则的实际数值，我可以按知识库讲清楚。",
  "我不收集、也不交换联系方式或个人信息。想继续了解游戏规则，直接问我就好。",
  "这条内容超出了我能讲的范围。我只讲解《光阴对弈》的游戏规则；你可以换个问法，或查看左侧「指南」。",
];

function scan(label, text) {
  const hits = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    for (const m of line.matchAll(CODE_LIKE_RE)) {
      const token = m[0];
      // 资料文件名（如 game_skills.md）是规则助手「读文件」指令要用的，不讲给玩家；出口会换成中文资料名
      const after = line.slice(m.index + token.length);
      if (KB_FILE_NAMES.has(`${token}.md`) && /^\.md(?![\w.-])/.test(after)) continue;
      hits.push({ label, line: i + 1, token });
    }
  });
  return hits;
}

const hits = [];
for (const file of fs.readdirSync(kbDir).filter((f) => f.endsWith(".md"))) {
  hits.push(...scan(`gameInstruction/${file}`, fs.readFileSync(path.join(kbDir, file), "utf8")));
}
FIXED_REPLIES.forEach((reply, i) => hits.push(...scan(`固定回复#${i + 1}`, reply)));

if (hits.length === 0) {
  console.log("✅ 规则助手文案检查通过：资料库与固定回复没有代码字段。");
  process.exit(0);
}

const byFile = new Map();
for (const hit of hits) {
  const key = hit.label;
  if (!byFile.has(key)) byFile.set(key, []);
  byFile.get(key).push(hit);
}
console.log(`❌ 发现 ${hits.length} 处代码字段（去代码化未完成）：`);
for (const [file, list] of byFile) {
  const unique = [...new Set(list.map((h) => h.token))];
  console.log(`  - ${file}：${list.length} 处，${unique.join("、")}`);
}
console.log("\n改写草稿见 docs/待审/规则助手字段中文化.md（产品方确认后再改资料库）。");
process.exit(1);
