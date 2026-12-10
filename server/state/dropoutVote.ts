import { randomBytes } from "node:crypto";
import type { DropoutChoice, DropoutVote, GameState, Player } from "./gameState.js";
import { isAiPlayer } from "../util/isAiPlayer.js";

/** 连续离线多久触发卡片（比连接层 2 分钟无感恢复长） */
export const DROPOUT_OFFLINE_TRIGGER_MS = 3 * 60_000;
/** 投票卡片时长 */
export const DROPOUT_VOTE_DURATION_MS = 30_000;
/** 「不等了直接开」时的卡片时长 */
export const DROPOUT_FORCE_START_DURATION_MS = 20_000;
/** 选「再等等」后隔多久再问 */
export const DROPOUT_RETRY_MS = 3 * 60_000;
/** 精力重新分配要求剩下的座位不少于 4 个（精力表只有 4/5/6 人三档） */
export const DROPOUT_MIN_SEATS_FOR_REBALANCE = 4;

const IN_GAME_PHASES = new Set<GameState["phase"]>([
  "ERA_INTRO",
  "AUCTION",
  "BUFF_USAGE",
  "INVESTMENT",
  "SETTLEMENT",
]);

export function activeDropoutVotes(game: GameState): DropoutVote[] {
  return (game.dropoutVotes ?? []).filter((v) => !v.resolvedAt);
}

/** 在线真人（冻结座位不参与投票与「还有人在线」判断） */
export function onlineHumans(game: GameState): Player[] {
  return game.players.filter((p) => !isAiPlayer(p) && p.connected && !p.seatFrozen);
}

/** 去掉目标座位后还剩多少座位可选「精力重新分配」 */
export function remainingSeatsForRebalance(game: GameState, targetPlayerId: string): number {
  return game.players.filter((p) => p.id !== targetPlayerId && !p.seatFrozen).length;
}

export function buildDropoutOptions(
  game: GameState,
  targetPlayerId: string,
  reason: DropoutVote["reason"]
): DropoutChoice[] {
  const options: DropoutChoice[] = ["ai"];
  if (remainingSeatsForRebalance(game, targetPlayerId) >= DROPOUT_MIN_SEATS_FOR_REBALANCE) {
    options.push("rebalance");
  }
  if (reason !== "force_start") options.push("wait");
  return options;
}

function humanVoter(game: GameState, playerId: string): Player | undefined {
  const p = game.players.find((x) => x.id === playerId);
  if (!p || isAiPlayer(p) || !p.connected || p.seatFrozen) return undefined;
  return p;
}

/**
 * 开一张掉线处理卡片（G2/G4）：
 * - 投票模式：在线真人各一票，掉线本人 / AI / 讲解员不投；
 * - 房主模式：只问房主与讲解员；房主本人掉线时退回投票。
 */
export function openDropoutVote(
  game: GameState,
  target: Player,
  options?: { reason?: DropoutVote["reason"]; now?: number; durationMs?: number }
): DropoutVote {
  const now = options?.now ?? Date.now();
  const reason = options?.reason ?? "offline";
  const choices = buildDropoutOptions(game, target.id, reason);
  const voteVoters = onlineHumans(game)
    .map((p) => p.id)
    .filter((id) => id !== target.id);
  const hostVoters = [
    game.roomOwnerId && humanVoter(game, game.roomOwnerId)?.id,
    game.guide?.connected ? game.guide.id : undefined,
  ].filter((id): id is string => Boolean(id) && id !== target.id);
  // 房主模式下房主与讲解员都不在场时，退回大家投票，避免卡片无人可投
  const mode: DropoutVote["mode"] =
    (game.dropoutPolicy ?? "vote") === "host" &&
    game.roomOwnerId !== target.id &&
    hostVoters.length > 0
      ? "host"
      : "vote";
  const voterIds = mode === "host" ? hostVoters : voteVoters;
  const vote: DropoutVote = {
    id: `dv_${randomBytes(5).toString("hex")}`,
    targetPlayerId: target.id,
    targetName: target.name,
    reason,
    startedAt: now,
    endsAt:
      now +
      (options?.durationMs ??
        (reason === "force_start" ? DROPOUT_FORCE_START_DURATION_MS : DROPOUT_VOTE_DURATION_MS)),
    mode,
    options: choices,
    ballots: {},
    eligibleVoterIds: [...new Set(voterIds)],
  };
  if (!game.dropoutVotes) game.dropoutVotes = [];
  game.dropoutVotes.push(vote);
  return vote;
}

/** 当前领跑选项；平票返回 null */
export function leadingDropoutChoice(vote: DropoutVote): DropoutChoice | null {
  const counts = new Map<DropoutChoice, number>();
  for (const choice of Object.values(vote.ballots)) {
    counts.set(choice, (counts.get(choice) ?? 0) + 1);
  }
  let best: DropoutChoice | null = null;
  let bestCount = 0;
  let tied = false;
  for (const [choice, count] of counts) {
    if (count > bestCount) {
      best = choice;
      bestCount = count;
      tied = false;
    } else if (count === bestCount) {
      tied = true;
    }
  }
  return tied ? null : best;
}

export function tallyDropoutVote(vote: DropoutVote): DropoutChoice {
  return leadingDropoutChoice(vote) ?? "ai";
}

/** 是否已可立即生效：全员投完，或某一项已过半 */
export function shouldResolveDropoutVote(vote: DropoutVote): boolean {
  const cast = Object.keys(vote.ballots).length;
  if (cast === 0) return false;
  if (cast >= vote.eligibleVoterIds.length) return true;
  const leader = leadingDropoutChoice(vote);
  if (!leader) return false;
  const leaderCount = Object.values(vote.ballots).filter((c) => c === leader).length;
  return leaderCount * 2 > vote.eligibleVoterIds.length;
}

export function castDropoutVote(
  game: GameState,
  voteId: string,
  voterId: string,
  choice: DropoutChoice
): { ok: true; vote: DropoutVote; resolved: boolean } | { ok: false; message: string } {
  const vote = activeDropoutVotes(game).find((v) => v.id === voteId);
  if (!vote) return { ok: false, message: "这次处理已经结束" };
  if (Date.now() >= vote.endsAt) return { ok: false, message: "这次投票已经到时间了" };
  if (!vote.options.includes(choice)) return { ok: false, message: "这个选项本次不可用" };
  if (!vote.eligibleVoterIds.includes(voterId)) {
    return { ok: false, message: "你不需要参与这次决定" };
  }
  vote.ballots[voterId] = choice;
  return { ok: true, vote, resolved: shouldResolveDropoutVote(vote) };
}

export type DropoutResolution = {
  vote: DropoutVote;
  choice: DropoutChoice;
  player: Player;
};

/** 立即生效：写结果并落状态（AI 接管 / 冻结座位 / 再等等） */
export function resolveDropoutVote(
  game: GameState,
  vote: DropoutVote,
  choice: DropoutChoice,
  now = Date.now(),
  resolvedByName?: string
): DropoutResolution | null {
  if (vote.resolvedAt) return null;
  const player = game.players.find((p) => p.id === vote.targetPlayerId);
  if (!player) {
    // 座位已不在：直接作废，免得卡片永远占着「同一时刻一张」
    vote.resolvedAt = now;
    return null;
  }
  vote.result = choice;
  vote.resolvedAt = now;
  vote.resolvedByName = resolvedByName;
  applyDropoutChoice(game, player, choice, now);
  return { vote, choice, player };
}

export function applyDropoutChoice(
  game: GameState,
  player: Player,
  choice: DropoutChoice,
  now = Date.now()
): void {
  if (choice === "ai") {
    player.aiTakeover = true;
    player.aiTakeoverStartedAt = now;
    player.aiTakeoverRounds = 0;
    player.dropoutAskAfter = undefined;
    player.ready = false;
    game.readyPlayers.delete(player.id);
    return;
  }
  if (choice === "rebalance") {
    player.seatFrozen = true;
    player.dropoutAskAfter = undefined;
    // 下一轮发精力时按少一人重锁精力表
    game.energyRelockPending = true;
    return;
  }
  player.dropoutAskAfter = now + DROPOUT_RETRY_MS;
}

/** 玩家回来后交还座位（G7）：AI 停手；冻结解除，下一轮恢复原人数精力表 */
export function restorePlayerSeat(
  game: GameState,
  player: Player,
  now = Date.now()
): { hadAiTakeover: boolean; rounds: number; hadFrozen: boolean } {
  const rounds = player.aiTakeoverRounds ?? 0;
  const hadAiTakeover = player.aiTakeover === true;
  const hadFrozen = player.seatFrozen === true;
  player.aiTakeover = undefined;
  player.aiTakeoverStartedAt = undefined;
  player.seatFrozen = undefined;
  player.offlineSince = undefined;
  player.dropoutAskAfter = undefined;
  if (hadFrozen) game.energyRelockPending = true;
  // 本人回来 → 相关卡片作废
  if (game.dropoutVotes?.length) {
    game.dropoutVotes = game.dropoutVotes.filter(
      (v) => v.targetPlayerId !== player.id || v.resolvedAt
    );
  }
  return { hadAiTakeover, rounds, hadFrozen };
}

export function isDropoutPhase(game: GameState): boolean {
  return IN_GAME_PHASES.has(game.phase);
}

/**
 * 定时（每 5 秒）扫一次：到点的卡片出结果，连续离线满 3 分钟的座位开卡片。
 * 返回本次新开与刚结算的卡片，供调用方广播。
 */
export function sweepDropoutVotes(
  game: GameState,
  now = Date.now()
): { opened: DropoutVote[]; resolved: DropoutVote[] } {
  const opened: DropoutVote[] = [];
  const resolved: DropoutVote[] = [];
  if (game.isLabExperiment) return { opened, resolved };

  for (const vote of activeDropoutVotes(game)) {
    if (now < vote.endsAt) continue;
    const done = resolveDropoutVote(game, vote, tallyDropoutVote(vote), now, "系统");
    if (done) resolved.push(done.vote);
  }

  if (!isDropoutPhase(game)) return { opened, resolved };
  if (typeof game.gamePausedAt === "number") return { opened, resolved };

  const online = onlineHumans(game);
  if (online.length === 0) return { opened, resolved };

  for (const player of game.players) {
    if (isAiPlayer(player) || player.aiTakeover || player.seatFrozen) continue;
    if (player.connected || !player.offlineSince) continue;
    if (now - player.offlineSince < DROPOUT_OFFLINE_TRIGGER_MS) continue;
    if (player.dropoutAskAfter && now < player.dropoutAskAfter) continue;
    if (activeDropoutVotes(game).some((v) => v.targetPlayerId === player.id)) continue;
    // 同一时刻只保留一张卡片，其余的等下一轮扫描
    if (activeDropoutVotes(game).length > 0) break;
    opened.push(openDropoutVote(game, player, { reason: "offline", now }));
  }
  return { opened, resolved };
}
