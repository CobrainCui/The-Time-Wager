# 光阴对弈 · AI 模型调用 / 返回耗时数据报告

> 生成时间：2026-12-10T12:44:44.240Z。时区固定 **Asia/Shanghai (UTC+8)**。
> 本文件是**数据说明 + 统计结果**，供人或其它 AI 直接取用；全部数字由同目录 `AI模型调用延迟明细.csv` 聚合得到（该 CSV 一行 = 一次模型调用）。
> 数据范围：服务器生产档案 + 本机实验室档案 + 本机 agent-edition 档案（含备份与导出目录的全量扫描）。

## 0. 一句话结论

共汇总 **21,565 条模型调用**（101 场有调用的对局），其中 **真实模型调用 4,559 条 / 29 场**、模拟（mock）调用 17,006 条 / 72 场。真实调用延迟中位数 **6.2s**、P95 **46.4s**、P99 **110.6s**、最大 **293.7s**；生产对局（真人 + AI 混桌）明显快于实验室批量对局（中位 5.0s vs 11.1s）。

## 1. 数据来源与覆盖

### 1.1 实际读到的档案

| 来源 | 位置 | 档案内场次 | AI 决策条数 | 其中有耗时 | 文件 |
|---|---|---|---|---|---|
| server:session_archive | 服务器 | 28 | 2,993 | 2,982 | scratch/model-timing/server-data/session_archive.json |
| server:lab_archive | 服务器 | 4 | 411 | 411 | scratch/model-timing/server-data/lab_archive.json |
| local:lab_archive | 本机 | 51 | 12,362 | 12,202 | server/data/lab_archive.json |
| local:session_archive | 本机 | 10 | 0 | 0 | server/data/session_archive.json |
| agent-edition:session_archive | 本机 | 30 | 7,269 | 5,751 | agent-edition/server/data/session_archive.json |

> `server:session_archive` 为**生产对局**（真人 + AI）；`lab_archive` 为**实验室 6AI 对局**；`agent-edition` 为 agent 版对局档案——**17,006 条 mock 调用全部来自模拟档，agent 版档案里没有真实模型调用**（真实调用只在 prod / lab 两档）。本机 `session_archive` 与 `2026.10 data/` 导出是早期档，**不含 AI 耗时字段**（十月导出 0 条 AI 决策）。

### 1.2 去重后规模

- 5 个档案文件 + 6 个十月导出档，原始决策记录共 23,035 条；
- 跨档案重复（同一场次在服务器与本机各存一份、实验室场次同时被 agent 版归档）共 **1,470 条**，按 `decisionId` 去重后剩 **21,565 条**；
- 去重后覆盖 **118 场**对局，其中 101 场有 AI 调用，17 场无 AI 调用（旧档 / 纯真人 / 建档时浏览器会话）；
- 时间跨度：**2026-11-04T11:25:27.453+08:00 → 2026-12-10T00:08:42.035+08:00**。

### 1.3 没能取到耗时的源（已确认，不是遗漏）

| 源 | 结论 |
|---|---|
| `session_archive.json.bak` / `lab_archive.json.bak` | 是当前档案的**子集**（当前档 28 场、备份 27 场，独有场次 0），不增加数据 |
| 服务器 pm2 日志（`guangyin-out.log` 等） | 无 `[ai-health]` / 延迟日志行，无法作为时间源 |
| `2026.10 data/*.json`（6 场导出） | 导出结构早于 `aiDecisions` 字段，无耗时数据 |
| 本机 `server/data/session_archive.json`（10 场） | 全部 0 条 AI 决策（旧档，字段尚未写入） |

## 2. 字段与口径（复用本数据前必须读）

`AI模型调用延迟明细.csv` 是规范数据表，一行 = 一次模型调用。字段定义：

| 字段 | 类型 | 含义 |
|---|---|---|
| `sessionKind` | string | `prod`（生产对局）/ `lab`（实验室 6AI）/ `agent`（agent 版） |
| `sessionId` / `runId` / `condition` | string | 场次 ID / 实验批次 / 实验条件名 |
| `mock` | bool | 是否模拟调用（见 2.3） |
| `decisionId` | string | 决策 ID，**跨档案唯一**，去重键 |
| `kind` | string | 调用类型：`investment`/`auction`/`chat`/`prediction`/`opening_chat`/`group_chat`/`dm_reply`/`group_welcome`/`community_name`/`transfer`/`unlock_reinvest`/`slack_reaction` |
| `phase` / `era` / `roundInEra` / `globalRound` | mixed | 调用发生时的游戏阶段 / 时代 / 时代内轮 / 全局轮 |
| `playerName` | string | AI 座位显示名（`玩家N` / `Agent N`），**不含**真名 |
| `model` / `provider` | string | 模型 ID / 供应商（provider 由玩家档案补齐，缺失记 `unknown`） |
| `latencyMs` | number | **本次调用总耗时（毫秒）**，语义见 2.2；可能为空 |
| `tsReturn` / `returnLocal` | number / string | 返回时刻（记录时间戳），UTC ms / 本地 ISO |
| `tsCallStart` / `callStartLocal` | number / string | **推算**的发起时刻 = `tsReturn - latencyMs` |
| `promptTokens` / `completionTokens` / `totalTokens` | number | token 用量（生产档只有 `totalTokens`，无拆分） |
| `source` | string | 该行取自哪个档案文件 |

### 2.1 时间语义（重要）

- `timestamp` 是**模型调用返回后**才写入决策日志的，所以它是「**返回时刻**」，不是发起时刻。
- 发起时刻只能反推：`callStart = timestamp - latencyMs`。**没有独立的发起时间戳字段**。
- 单条调用的「调用→返回」区间可信；但同一轮多 AI 并发调用时，无法从本数据还原服务端排队情况（`latencyMs` 只覆盖该 AI 自身的请求）。

### 2.2 `latencyMs` 到底量了什么

按 `server/ai/llmClient.ts` 与 `aiOrchestrator.ts` 实现，`latencyMs` = **从发起本次决策到拿到可用结果的墙钟总耗时**：

1. 包含**重试与退避等待**（默认 `AI_MAX_RETRIES=2`，单次超时 `AI_DECISION_TIMEOUT_MS=35000`）；
2. 包含**主模型失败后兜底模型**的那一次调用（两段耗时相加）；
3. 投资阶段走「快通道」（超时 20–26s），出现无效输出还会追加一次「纠正重试」，同样计入。

所以：**`latencyMs` 不是纯网络 RTT，也不是单次 HTTP 耗时**；它接近「玩家等待一次 AI 决策的实际时间」。不要把它当单次请求延迟去做超时率/重试率分析。

### 2.3 mock 的判定

`mock = 场次字段 mock===true` **或** `模型名匹配 /mock/i`（`mock-model`、`mock-model-1..6`）。mock 是本地模拟 LLM（固定 5ms 级延迟），**不能与真实调用混算**：混算会把中位数拉到 5ms。

### 2.4 缺失值

真实调用 171 条（3.8%）没有 `latencyMs`：11-06 实验室批次的 `chat` 160 条（该批次未记录该字段）+ 生产档 11 条（6 条 `auction` + 5 条 `unlock_reinvest`）。另有 1,358 条 **mock** `chat`（agent 版）同样缺该字段，但它们本来就不进真实统计。缺失行仍保留在 CSV（`latencyMs` 为空），统计时按有效样本数计算，不插值。

## 3. 全局统计

| 口径 | 调用数 | 有耗时 | 均值 | P50 | P90 | P95 | P99 | 最大 |
|---|---|---|---|---|---|---|---|---|
| 真实模型 | 4,559 | 4,388 | 12.6s | 6.2s | 29.1s | 46.4s | 110.6s | 293.7s |
| 全部（含 mock，仅对照） | 21,565 | 20,036 | 2.8s | 5ms | 6.7s | 13.8s | 50.3s | 293.7s |

真实调用的延迟分布（按 2s/5s/10s/20s/40s 分档）：

| 区间 | 真实调用 | 占比 |
|---|---|---|
| 0-2s | 723 | 16.5% |
| 2-5s | 977 | 22.3% |
| 5-10s | 1,285 | 29.3% |
| 10-20s | 819 | 18.7% |
| 20-40s | 317 | 7.2% |
| >=40s | 267 | 6.1% |

## 4. 分维度统计（真实模型）

### 4.1 按模型

| 模型 | 供应商 | 调用数 | 覆盖场次 | P50 | P90 | P95 | P99 | 最大 | 缺失率 | tokens/s(P50) | 首→末调用 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| deepseek-flash | deepseek | 1,155 | 3 | 10.3s | 66.4s | 103.7s | 177.1s | 226.1s | 13.9% | 131.4 | 11-06T13:34 → 11-06T18:53 |
| deepseek-ai/DeepSeek-V4.1-Flash | siliconflow | 884 | 26 | 3.2s | 9.4s | 12.7s | 27.3s | 41.6s | 0.6% | 63.2 | 11-26T20:43 → 12-10T00:08 |
| Qwen/Qwen3.6-35B-A3B | siliconflow | 732 | 22 | 6.0s | 15.3s | 21.6s | 32.8s | 90.4s | 0.3% | 63.3 | 11-27T19:41 → 12-10T00:08 |
| zai-org/GLM-5.2 | siliconflow | 717 | 22 | 5.9s | 13.8s | 15.4s | 29.6s | 40.6s | 0.0% | 64.4 | 11-27T19:41 → 12-10T00:08 |
| moonshotai/Kimi-K2.6 | siliconflow | 472 | 18 | 14.4s | 37.2s | 44.9s | 80.9s | 129.4s | 0.4% | 20.0 | 11-27T19:41 → 12-10T00:08 |
| tencent/Hy4-preview | siliconflow | 424 | 15 | 5.0s | 13.5s | 14.9s | 16.8s | 18.4s | 0.5% | 70.9 | 11-26T20:43 → 12-08T13:52 |
| zai-org/GLM-5.3 | siliconflow | 37 | 3 | 15.5s | 19.6s | 20.5s | 22.1s | 23.0s | 0.0% | 64.6 | 11-26T20:43 → 11-26T23:51 |
| LongCat-2.0 | siliconflow | 37 | 3 | 56.6s | 75.9s | 76.6s | 77.8s | 78.3s | 0.0% | 5.4 | 11-26T20:43 → 11-26T23:51 |
| Qwen/Qwen3.8-27B | siliconflow | 36 | 3 | 36.8s | 59.5s | 76.7s | 95.2s | 102.6s | 0.0% | 21.2 | 11-26T20:44 → 11-26T23:51 |
| moonshotai/Kimi-K2.7-Code | siliconflow | 36 | 3 | 37.9s | 61.8s | 66.0s | 85.8s | 91.6s | 0.0% | 20.1 | 11-26T20:44 → 11-26T23:51 |
| Ling-flash-2.0 | siliconflow | 29 | 1 | 7.7s | 88.9s | 147.5s | 252.9s | 293.7s | 0.0% | 25.4 | 11-27T19:41 → 11-27T20:21 |

> 读法：
> - 表里有两个「DeepSeek」：`deepseek-flash`（1,155 条，仅来自 11-06 的实验室批次 `real-pilot7` / `real-blind-group` / `C1`，单模型 6AI 局，P50 10.3s）与 `deepseek-ai/DeepSeek-V4.1-Flash`（884 条，生产 6 模型阵容的主模型，P50 3.2s）。**不要合并成一个「DeepSeek 延迟」**。
> - 生产阵容中样本最大的 `DeepSeek-V4.1-Flash` P50 最低；`Ling-flash-2.0`、`LongCat-2.0`、`Qwen3.8-27B`、`Kimi-K2.7-Code`、`GLM-5.3` 各自只有 29–37 条，**只够看量级，不能用来排序或当 SLA**。

mock 参照（仅供确认「mock 数据不可用于延迟结论」）：

| mock 模型 | 调用数 | P50 | P95 | 最大 |
|---|---|---|---|---|
| mock-model | 16,690 | 5ms | 10ms | 45ms |
| mock-model-1 | 66 | 3ms | 14ms | 33ms |
| mock-model-2 | 64 | 3ms | 14ms | 29ms |
| mock-model-4 | 60 | 3ms | 16ms | 31ms |
| mock-model-5 | 58 | 3ms | 17ms | 32ms |
| mock-model-3 | 38 | 5ms | 19ms | 30ms |
| mock-model-6 | 30 | 6ms | 24ms | 29ms |

### 4.2 按调用类型

| 调用类型 | 调用数 | 有耗时 | P50 | P90 | P95 | P99 | 最大 |
|---|---|---|---|---|---|---|---|
| auction | 2,869 | 2,863 | 5.0s | 14.2s | 18.0s | 26.4s | 60.6s |
| investment | 1,016 | 1,016 | 14.3s | 68.6s | 90.9s | 142.5s | 207.5s |
| chat | 280 | 120 | 14.8s | 52.8s | 59.2s | 71.0s | 75.1s |
| prediction | 132 | 132 | 14.4s | 143.1s | 186.3s | 224.1s | 293.7s |
| opening_chat | 121 | 121 | 2.4s | 6.5s | 7.5s | 9.5s | 10.3s |
| group_chat | 112 | 112 | 3.7s | 14.6s | 20.2s | 83.0s | 90.4s |
| community_name | 15 | 15 | 2.8s | 5.4s | 7.6s | 10.4s | 11.1s |
| unlock_reinvest | 5 | 0 | - | - | - | - | - |
| dm_reply | 4 | 4 | 3.2s | 3.6s | 3.7s | 3.7s | 3.7s |
| transfer | 2 | 2 | 2.6s | 3.1s | 3.1s | 3.2s | 3.2s |
| transaction | 1 | 1 | 19.5s | 19.5s | 19.5s | 19.5s | 19.5s |
| slack_reaction | 1 | 1 | 57.1s | 57.1s | 57.1s | 57.1s | 57.1s |
| group_welcome | 1 | 1 | 2.6s | 2.6s | 2.6s | 2.6s | 2.6s |

> 拍卖（`auction`）是最高频调用（2,869 条），中位只有 5.0s——走「短输出、低思考」的快通道；投资（`investment`）中位 14.3s，是有完整推理与重试的慢通道。看房间节奏要分开看这两条路径。

调用类型含义：

| kind | 业务含义 | 真实调用 | P50 | P95 |
|---|---|---|---|---|
| auction | 拍卖出价 / 放弃 / 强买（每张拍品每 AI 各一次） | 2,869 | 5.0s | 18.0s |
| investment | 投资阶段精力分配（含道具、咖啡决策） | 1,016 | 14.3s | 90.9s |
| prediction | 开局预测最终排名（实验室指标用） | 132 | 14.4s | 186.3s |
| chat | 实验室版发言决策 | 280 | 14.8s | 59.2s |
| opening_chat | 投资开场谈判窗口的首轮发言 | 121 | 2.4s | 7.5s |
| group_chat | 群聊频道发言 | 112 | 3.7s | 20.2s |
| dm_reply | 私信回复 | 4 | 3.2s | 3.7s |
| group_welcome | 被拉进群时的欢迎语 | 1 | 2.6s | 2.6s |
| community_name | 首富给社区命名 | 15 | 2.8s | 7.6s |
| transfer | 发起转账/附言 | 2 | 2.6s | 3.1s |
| transaction | 转账提议（实验室版） | 1 | 19.5s | 19.5s |
| unlock_reinvest | 主持解锁后重新分配投资 | 5 | - | - |
| slack_reaction | 摸鱼传染的连锁反应（实验分支） | 1 | 57.1s | 57.1s |

### 4.3 按阶段

| 阶段 | 调用数 | 有耗时 | P50 | P95 | 最大 |
|---|---|---|---|---|---|
| AUCTION | 2,867 | 2,861 | 5.0s | 17.7s | 60.6s |
| INVESTMENT | 1,511 | 1,346 | 12.7s | 74.5s | 160.3s |
| ERA_INTRO | 138 | 138 | 14.5s | 186.3s | 293.7s |
| SETTLEMENT | 27 | 27 | 107.0s | 194.3s | 207.5s |
| COMMUNITY_NAMING | 15 | 15 | 2.8s | 7.6s | 11.1s |
| GAME_OVER | 1 | 1 | 2.1s | 2.1s | 2.1s |

### 4.4 按天（本地日期）

| 日期 | 调用数 | 有耗时 | P50 | P95 | 最大 |
|---|---|---|---|---|---|
| 2026-11-06 | 1,155 | 995 | 10.3s | 103.7s | 226.1s |
| 2026-11-26 | 220 | 220 | 17.8s | 74.4s | 102.6s |
| 2026-11-27 | 191 | 191 | 9.9s | 57.9s | 293.7s |
| 2026-12-02 | 515 | 511 | 2.1s | 20.4s | 74.9s |
| 2026-12-03 | 599 | 599 | 2.6s | 23.9s | 59.9s |
| 2026-12-06 | 649 | 648 | 6.3s | 31.2s | 90.4s |
| 2026-12-07 | 492 | 491 | 4.9s | 16.1s | 63.9s |
| 2026-12-08 | 153 | 152 | 2.1s | 8.0s | 20.5s |
| 2026-12-09 | 547 | 544 | 6.4s | 31.7s | 90.4s |
| 2026-12-10 | 38 | 37 | 12.6s | 44.7s | 78.5s |

### 4.5 按小时（本地时间，反映对局集中时段）

| 小时 | 调用数 | P50 | P95 | 最大 |
|---|---|---|---|---|
| 00:00 | 172 | 6.1s | 34.8s | 78.5s |
| 01:00 | 190 | 2.0s | 13.9s | 41.8s |
| 10:00 | 383 | 5.0s | 31.0s | 90.4s |
| 11:00 | 627 | 2.6s | 21.5s | 59.9s |
| 13:00 | 481 | 5.8s | 40.5s | 201.1s |
| 14:00 | 497 | 4.7s | 53.8s | 215.2s |
| 16:00 | 356 | 9.3s | 105.0s | 219.6s |
| 17:00 | 172 | 7.1s | 59.8s | 226.1s |
| 18:00 | 492 | 8.3s | 79.1s | 178.5s |
| 19:00 | 98 | 9.7s | 58.1s | 293.7s |
| 20:00 | 173 | 13.7s | 62.8s | 148.2s |
| 21:00 | 229 | 6.6s | 56.6s | 102.6s |
| 22:00 | 292 | 7.1s | 35.7s | 73.5s |
| 23:00 | 397 | 6.7s | 35.3s | 75.0s |

### 4.6 模型 × 调用类型（真实，调用数 ≥20）

| 模型 | 调用类型 | 调用数 | P50 | P95 | tokens/s(P50) |
|---|---|---|---|---|---|
| deepseek-ai/DeepSeek-V4.1-Flash | auction | 577 | 2.7s | 5.4s | 49.1 |
| deepseek-ai/DeepSeek-V4.1-Flash | investment | 200 | 7.8s | 18.9s | 71.4 |
| deepseek-ai/DeepSeek-V4.1-Flash | opening_chat | 42 | 2.4s | 5.0s | - |
| deepseek-ai/DeepSeek-V4.1-Flash | group_chat | 26 | 4.3s | 8.4s | - |
| deepseek-ai/DeepSeek-V4.1-Flash | chat | 20 | 8.7s | 23.1s | 72.6 |
| deepseek-flash | auction | 774 | 8.8s | 22.7s | 128.6 |
| deepseek-flash | chat | 160 | - | - | - |
| deepseek-flash | investment | 148 | 68.6s | 145.3s | 149.3 |
| deepseek-flash | prediction | 72 | 30.8s | 189.9s | 142.0 |
| moonshotai/Kimi-K2.6 | auction | 275 | 5.2s | 18.8s | 6.4 |
| moonshotai/Kimi-K2.6 | investment | 145 | 33.8s | 61.4s | 13.4 |
| moonshotai/Kimi-K2.6 | group_chat | 22 | 12.0s | 21.0s | - |
| Qwen/Qwen3.6-35B-A3B | auction | 481 | 5.1s | 12.4s | 56.3 |
| Qwen/Qwen3.6-35B-A3B | investment | 180 | 13.9s | 30.1s | 71.9 |
| Qwen/Qwen3.6-35B-A3B | opening_chat | 32 | 2.0s | 3.6s | - |
| Qwen/Qwen3.6-35B-A3B | group_chat | 21 | 3.3s | 23.4s | - |
| tencent/Hy4-preview | auction | 255 | 1.5s | 8.5s | 64.6 |
| tencent/Hy4-preview | investment | 109 | 9.6s | 16.4s | 82.4 |
| tencent/Hy4-preview | chat | 20 | 13.0s | 15.5s | 70.0 |
| zai-org/GLM-5.2 | auction | 473 | 5.4s | 8.9s | 60.6 |
| zai-org/GLM-5.2 | investment | 178 | 12.7s | 22.0s | 73.5 |
| zai-org/GLM-5.2 | opening_chat | 27 | 2.4s | 2.7s | - |
| zai-org/GLM-5.2 | group_chat | 25 | 3.0s | 7.5s | - |

### 4.7 吞吐与相关性

- 真实调用 token 生成速度（`completionTokens / (latencyMs/1000)`，仅实验室档有拆分）：中位 **122.9 tokens/s**；各模型分位数见 4.1 表。
- 相关系数（Pearson，真实调用）：
  - 输入 token ↔ 延迟：r = **0.528**（n=1,405）
  - 输出 token ↔ 延迟：r = **0.86**（n=1,405）
  - 总 token ↔ 延迟：r = **0.762**（n=4,381）
- 解读：延迟主要由**输出长度（推理链）**驱动，输入长度影响较弱。压缩输出/关闭 thinking 是降延迟的主要杠杆。

### 4.8 最慢的 20 次真实调用

| 模型 | 类型 | 阶段 | 耗时 | token | 返回时刻 |
|---|---|---|---|---|---|
| Ling-flash-2.0 | prediction | ERA_INTRO | 293.7s | 13,018 | 11-27T19:55:26 |
| deepseek-flash | prediction | ERA_INTRO | 226.1s | 49,493 | 11-06T17:00:07 |
| deepseek-flash | prediction | ERA_INTRO | 219.6s | 44,170 | 11-06T16:27:37 |
| deepseek-flash | prediction | ERA_INTRO | 215.2s | 47,346 | 11-06T14:23:03 |
| deepseek-flash | investment | SETTLEMENT | 207.5s | 49,615 | 11-06T14:09:52 |
| deepseek-flash | investment | SETTLEMENT | 201.1s | 42,759 | 11-06T13:40:05 |
| deepseek-flash | prediction | ERA_INTRO | 191.0s | 46,814 | 11-06T16:43:20 |
| deepseek-flash | prediction | ERA_INTRO | 189.1s | 43,837 | 11-06T14:05:31 |
| deepseek-flash | prediction | ERA_INTRO | 186.5s | 44,199 | 11-06T14:22:34 |
| deepseek-flash | prediction | ERA_INTRO | 186.2s | 42,969 | 11-06T14:05:17 |
| deepseek-flash | investment | SETTLEMENT | 178.5s | 48,371 | 11-06T18:51:12 |
| deepseek-flash | prediction | ERA_INTRO | 177.1s | 43,015 | 11-06T16:59:18 |
| deepseek-flash | prediction | ERA_INTRO | 176.3s | 43,351 | 11-06T16:43:06 |
| deepseek-flash | investment | SETTLEMENT | 173.0s | 44,948 | 11-06T16:48:22 |
| deepseek-flash | prediction | ERA_INTRO | 171.9s | 39,702 | 11-06T13:50:52 |
| deepseek-flash | prediction | ERA_INTRO | 162.0s | 42,647 | 11-06T16:42:57 |
| deepseek-flash | investment | INVESTMENT | 160.3s | 46,327 | 11-06T18:50:53 |
| deepseek-flash | prediction | ERA_INTRO | 160.3s | 40,507 | 11-06T16:59:01 |
| deepseek-flash | investment | SETTLEMENT | 151.9s | 42,819 | 11-06T14:34:30 |
| Ling-flash-2.0 | investment | INVESTMENT | 148.2s | 18,414 | 11-27T20:18:53 |

### 4.9 按场次（真实 29 场）

| 场次 | 类型 | 开始（本地） | 时长 | 人数 | 调用 | 有耗时 | P50 | P95 | 最大 | 模型数 |
|---|---|---|---|---|---|---|---|---|---|---|
| c8caa952 | lab | 11-06 13:34 | 61.7min | 6 | 383 | 334 | 11.5s | 110.7s | 215.2s | 1 |
| 05131ce3 | lab | 11-06 16:14 | 50.7min | 6 | 382 | 333 | 9.8s | 108.6s | 226.1s | 1 |
| 0c0ab383 | lab | 11-06 18:07 | 45.9min | 6 | 390 | 328 | 9.8s | 88.6s | 178.5s | 1 |
| 4a2cef1e | lab | 11-26 20:43 | 27.2min | 6 | 124 | 124 | 20.3s | 75.9s | 102.6s | 6 |
| fbb2aaa3 | lab | 11-26 22:26 | 7.3min | 6 | 43 | 43 | 16.8s | 57.3s | 73.5s | 6 |
| 3e33c7a5 | lab | 11-26 23:44 | 8.6min | 6 | 53 | 53 | 14.9s | 64.0s | 75.0s | 6 |
| fb38fc9e | lab | 11-27 19:40 | 40.6min | 6 | 191 | 191 | 9.9s | 57.9s | 293.7s | 6 |
| cef9b5eb | prod | 12-02 11:19 | 13.5min | 6 | 164 | 164 | 1.8s | 19.7s | 40.9s | 5 |
| 2230e95d | prod | 12-02 11:22 | 24.4min | 6 | 186 | 182 | 2.7s | 20.6s | 59.4s | 5 |
| d20988f6 | prod | 12-02 14:06 | 14.1min | 6 | 165 | 165 | 2.0s | 13.6s | 74.9s | 5 |
| 3b6c309c | prod | 12-03 10:32 | 10.8min | 6 | 158 | 158 | 2.1s | 19.0s | 33.9s | 5 |
| 6f1606c6 | prod | 12-03 10:58 | 30.1min | 6 | 155 | 155 | 3.1s | 25.3s | 59.9s | 4 |
| 6101a37d | prod | 12-03 11:29 | 17.5min | 5 | 129 | 129 | 3.0s | 25.8s | 43.4s | 4 |
| eb1f3978 | prod | 12-03 14:14 | 27.3min | 6 | 157 | 157 | 2.4s | 31.8s | 41.6s | 5 |
| e3f81810 | prod | 12-06 10:28 | 26min | 6 | 146 | 145 | 6.0s | 31.6s | 90.4s | 5 |
| 915100bc | prod | 12-06 17:31 | 14min | 6 | 146 | 146 | 6.3s | 31.2s | 40.8s | 5 |
| 2e7036b1 | prod | 12-06 21:40 | 14.4min | 6 | 132 | 132 | 6.3s | 33.6s | 61.8s | 5 |
| 631208aa | prod | 12-06 22:05 | 10.3min | 6 | 112 | 112 | 8.4s | 33.2s | 38.1s | 5 |
| 0c4aca74 | prod | 12-06 23:29 | 34.8min | 4 | 117 | 117 | 5.7s | 14.9s | 31.3s | 3 |
| 66b703f3 | prod | 12-07 00:17 | 17.1min | 5 | 130 | 130 | 5.6s | 34.4s | 63.9s | 4 |
| f93474d2 | prod | 12-07 01:01 | 17.3min | 6 | 190 | 190 | 2.0s | 13.9s | 41.8s | 5 |
| 86b5f70a | prod | 12-07 13:02 | 36.5min | 4 | 120 | 120 | 5.9s | 14.0s | 16.7s | 3 |
| 964813ae | prod | 12-07 21:14 | 28min | 4 | 48 | 47 | 3.3s | 11.8s | 29.2s | 1 |
| 613b1e8a | prod | 12-08 13:42 | 14.6min | 6 | 153 | 152 | 2.1s | 8.0s | 20.5s | 5 |
| 1a23f267 | prod | 12-09 10:22 | 18.7min | 4 | 72 | 71 | 6.5s | 55.6s | 90.4s | 3 |
| 401e8ba6 | prod | 12-09 18:45 | 20.4min | 4 | 107 | 107 | 6.1s | 14.8s | 15.4s | 3 |
| 8e629474 | prod | 12-09 22:24 | 26.9min | 5 | 137 | 137 | 6.3s | 32.3s | 50.3s | 4 |
| 00be3e10 | prod | 12-09 23:03 | 35.6min | 6 | 145 | 145 | 6.5s | 30.7s | 42.2s | 4 |
| c32b4714 | prod | 12-09 23:40 | 31.5min | 6 | 124 | 121 | 13.8s | 43.8s | 78.5s | 4 |

## 5. 可以怎么用这份数据（判断依据）

1. **容量/节奏规划**：拍卖单张默认最长 45s、最后一次出价后 12s 落槌；真实拍卖调用 P95 = 18.0s、P99 = 26.4s。单次决策在 45s 内尚有余量，但 6 个 AI 会为一张拍品连续出价多轮，**累积后容易把单张拖到上限**；扩到更多 AI 或换更慢模型前要按 P99 复核。
2. **投资停留时间**：投资调用 P50 = 14.3s、P95 = 90.9s、最大 207.5s；而单次超时只有 35s（快通道 20–26s）。**P95 以上明显是重试/兜底叠加**，缩短投资倒计时前先看 P95/P99，否则会出现「模型还在想、倒计时已结束」。
3. **模型选型**：生产阵容主模型 DeepSeek-V4.1-Flash 中位 3.2s，Kimi-K2.6 中位 14.4s（约 4.4 倍），适合需要深推理的座位而不适合拍卖高频位。
4. **验收阈值**：若要用本数据做回归门禁，建议以「生产 prod 档 P95 < 30s、拍卖 P95 < 18s」为基线（当前分别 29.2s / 18.0s）。

## 6. 局限（读数据前必须知道）

1. **样本结构偏斜**：17,006 条是 mock；真实调用只有 4,559 条 / 29 场。生产 2,993 条来自 22 场（12-02 → 12-09，6 模型或 4–5 模型阵容）；实验室 1,566 条来自 7 场（11-06 的 3 场单模型 `deepseek-flash` 批次 + 11-26~27 的 4 场 6 模型批次）。
2. **模型样本不均**：主用 5 个模型各有数百条，长尾模型只有 29–37 条，**不要用它们做排名或 SLA**。
3. **`latencyMs` 含重试与兜底**：不能当单次 HTTP RTT，也不能直接推导「网络延迟」。
4. **没有失败/超时标记**：档案只记录**成功产出决策**的调用，失败与重试只体现为更长的耗时，因此算不出真实错误率（需服务端日志，当前不可得）。
5. **没有并发排队信息**：6 个 AI 同时调用时，`latencyMs` 只含自身请求，服务端排队/限流影响无法从本数据分离。
6. **生产档无 prompt/completion 拆分**：生产只有 `totalTokens`，所以 tokens/s 只在实验室档可算。
7. **时区**：所有 `*Local` 字段为 UTC+8；原始 `ts*` 是 epoch ms，可直接跨时区换算。
8. **单实例部署**：生产为单 Node 进程（pm2 单实例），延迟受同时在线房间数影响，本数据未记录并发房间数。

## 7. 文件与复现

### 7.1 两个文件即可

- 本报告 `AI模型调用延迟统计报告.md`：数据口径 + 全部统计结论（给 AI 读这一份就够做判断）
- [AI模型调用延迟明细.csv](AI模型调用延迟明细.csv)：21,565 行 × 23 列逐调用明细，列含义见第 2 节；只有需要重新分桶/换口径时才需要它

### 7.2 复现

```powershell
node scratch/model-timing/build.mjs   # 重新抽取 → 重写上面的 md 与 csv
```

统计口径：分位数用线性插值（与 numpy 默认一致）；均值/分位数仅用 `latencyMs` 非空样本；token 速度为 `completionTokens/(latencyMs/1000)` 的中位数。

## 8. 速查（问答式）

| 问题 | 答案 |
|---|---|
| 一共有多少条可用耗时样本？ | 真实 4,388 条（另有 171 条真实调用缺耗时、17,006 条 mock） |
| 真实调用整体 P50 / P95？ | 6.2s / 46.4s |
| 生产对局（prod）整体 P50 / P95？ | 5.0s / 29.2s |
| 样本量足够（≥300 条）的模型里谁最快？ | deepseek-ai/DeepSeek-V4.1-Flash（P50 3.2s，884 条） |
| 哪个调用类型最慢（有耗时 ≥300 条）？ | investment（P50 14.3s，P95 90.9s） |
| 拍卖调用 P50 / P95 / P99？ | 5.0s / 18.0s / 26.4s |
| 投资调用 P50 / P95 / P99？ | 14.3s / 90.9s / 142.5s |
| 延迟主要由什么驱动？ | 输出 token（r=0.86）；输入 token 影响较弱（r=0.528） |
| 最新一条数据是什么时候？ | 2026-12-10T00:08:42.035+08:00 |
| 想自己算别的分位？ | 读 CSV，过滤 `mock=false` 且 `latencyMs` 非空，对 `latencyMs` 排序取分位 |
