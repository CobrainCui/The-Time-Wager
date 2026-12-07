import test from "node:test";
import assert from "node:assert/strict";
import { FORBIDDEN_WORDS_ZH } from "../data/forbiddenWords.js";
import { createInitialGame, type Player } from "./gameState.js";
import { STARTING_WEALTH } from "../config/startingWealth.js";
import {
  RECRUIT_MESSAGE_MAX,
  RECRUIT_SUMMON_COOLDOWN_MS,
  RECRUIT_TTL_MS,
  checkSummonCooldown,
  clearRoomRecruitment,
  closeRoomRecruitment,
  listPublicRecruitingRooms,
  publishRoomRecruitment,
  reconcileRoomRecruitment,
  sanitizeRecruitTags,
  sweepExpiredRoomRecruitments,
  toPublicRecruitRoomView,
} from "./roomRecruitment.js";

function makePlayer(overrides: Partial<Player> = {}): Player {
  return {
    id: overrides.id ?? "p1",
    name: overrides.name ?? "测试玩家",
    energy: 15,
    wealth: STARTING_WEALTH,
    connected: overrides.connected ?? true,
    ready: false,
    rank: 0,
    investment: {},
    longTerm: {},
    riskGains: {},
    inventory: [],
    usedCards: [],
    activeBuffs: [],
    slackedBy: [],
    totalEnergyConsumed: 0,
    wealthHistory: [STARTING_WEALTH],
    investedRiskEnergy: 0,
    investedLongEnergy: 0,
    investedShortEnergy: 0,
    socialRank: null,
    ...overrides,
  };
}

test("only logged-in players can publish and ownerOnlyInvite is respected", () => {
  const game = createInitialGame("REC001", []);
  const guestOwner = makePlayer({ id: "p_guest", name: "游客房主", accountId: undefined });
  const loggedMember = makePlayer({ id: "p_member", name: "已登录成员", accountId: "acc_2" });
  const loggedOwner = makePlayer({ id: "p_owner", name: "已登录房主", accountId: "acc_1" });
  game.players.push(guestOwner, loggedMember);
  game.roomOwnerId = guestOwner.id;

  // 游客无法发布
  const guestTry = publishRoomRecruitment(game, guestOwner, { tags: ["纯真人局"] });
  assert.equal(guestTry.ok, false);

  // 默认全员可邀时，房内已登录成员可发布
  const memberTry = publishRoomRecruitment(game, loggedMember, { tags: ["纯真人局"] });
  assert.equal(memberTry.ok, true);

  // 开启仅房主可邀后，非房主成员被禁止修改/撤下，房主本人可操作
  game.players[0] = loggedOwner;
  game.roomOwnerId = loggedOwner.id;
  game.ownerOnlyInvite = true;

  const memberBlocked = publishRoomRecruitment(game, loggedMember, { message: "改一下" });
  assert.equal(memberBlocked.ok, false);
  const closeBlocked = closeRoomRecruitment(game, loggedMember);
  assert.equal(closeBlocked.ok, false);

  const ownerOk = publishRoomRecruitment(game, loggedOwner, {
    tags: ["萌新教学", "人齐秒开", "纯真人局"],
    message: "欢迎萌新一起来玩！",
  });
  assert.equal(ownerOk.ok, true);
  if (!ownerOk.ok) return;
  assert.deepEqual(ownerOk.recruitment.tags, ["萌新教学", "人齐秒开", "纯真人局"]);
});

test("categorized tags keep single-select for skill/composition and allow multi-select for pace", () => {
  assert.deepEqual(
    sanitizeRecruitTags([
      "萌新教学",
      "硬核心理战",
      "纯真人局",
      "缺人补 AI",
      "人齐秒开",
      "爱聊天来",
      "人齐秒开",
      "慢思细算",
    ]),
    ["萌新教学", "纯真人局", "人齐秒开", "爱聊天来", "慢思细算"]
  );

  const game = createInitialGame("REC_CAT", []);
  game.aiDifficulty = "hard";
  const owner = makePlayer({ id: "p1", name: "房主", accountId: "acc_1" });
  game.players.push(owner);
  game.roomOwnerId = owner.id;
  publishRoomRecruitment(game, owner, { tags: ["进阶博弈", "缺人补 AI"] });
  const view = toPublicRecruitRoomView(game);
  assert.ok(view);
  assert.equal(view.aiDifficulty, "hard");
});

test("recruit message masks forbidden words, caps length, and rejects empty input", () => {
  const game = createInitialGame("REC002", []);
  const owner = makePlayer({ id: "p1", name: "阿光", accountId: "acc_1" });
  game.players.push(owner);
  game.roomOwnerId = owner.id;

  const emptyRes = publishRoomRecruitment(game, owner, { tags: [], message: "   " });
  assert.equal(emptyRes.ok, false);

  const badWord = FORBIDDEN_WORDS_ZH[0];
  const masked = publishRoomRecruitment(game, owner, {
    tags: ["未知标签"],
    message: `来玩 ${badWord} ${"测".repeat(40)}`,
  });
  assert.equal(masked.ok, true);
  if (!masked.ok) return;
  assert.equal(masked.recruitment.tags.length, 0);
  assert.equal(masked.recruitment.message.includes(badWord), false);
  assert.ok(Array.from(masked.recruitment.message).length <= RECRUIT_MESSAGE_MAX);
});

test("auto-clears on full room, game start, offline humans, or TTL expiry", () => {
  const now = 1_700_000_000_000;
  const game = createInitialGame("REC003", []);
  game.targetSeats = 4;
  const p1 = makePlayer({ id: "p1", name: "房主", accountId: "acc_1" });
  game.players.push(p1);
  game.roomOwnerId = p1.id;

  const pub = publishRoomRecruitment(game, p1, { tags: ["纯真人局"], message: "缺3人" }, now);
  assert.equal(pub.ok, true);
  assert.equal(listPublicRecruitingRooms({ REC003: game }, now + 1000).length, 1);

  // 过期自动清除
  assert.equal(sweepExpiredRoomRecruitments({ REC003: game }, now + RECRUIT_TTL_MS), true);
  assert.equal(game.recruitment, undefined);

  // 满员自动清除
  publishRoomRecruitment(game, p1, { tags: ["人齐秒开"] }, now);
  game.players.push(
    makePlayer({ id: "p2", name: "二" }),
    makePlayer({ id: "p3", name: "三" }),
    makePlayer({ id: "p4", name: "四" })
  );
  assert.equal(reconcileRoomRecruitment(game, now + 1000), true);
  assert.equal(game.recruitment, undefined);

  // 开局后自动清除
  game.players.splice(2);
  publishRoomRecruitment(game, p1, { tags: ["纯真人局"] }, now);
  game.phase = "ERA_INTRO";
  assert.equal(reconcileRoomRecruitment(game, now + 2000), true);
  assert.equal(game.recruitment, undefined);

  // 真人全离线自动清除
  game.phase = "ROOM_WAITING";
  publishRoomRecruitment(game, p1, { tags: ["纯真人局"] }, now);
  game.players.forEach((p) => {
    p.connected = false;
  });
  assert.equal(reconcileRoomRecruitment(game, now + 3000), true);
  assert.equal(game.recruitment, undefined);
});

test("summon cooldown is enforced and preserved when updating recruit message", () => {
  const now = 1_700_000_000_000;
  const game = createInitialGame("REC004", []);
  const owner = makePlayer({ id: "p1", name: "房主", accountId: "acc_1" });
  game.players.push(owner);
  game.roomOwnerId = owner.id;

  publishRoomRecruitment(game, owner, { tags: ["纯真人局"] }, now);
  assert.equal(checkSummonCooldown(game, now).ok, true);

  game.recruitment!.lastSummonAt = now;
  const blocked = checkSummonCooldown(game, now + 10_000);
  assert.equal(blocked.ok, false);

  // 重新编辑或续期不能绕过召唤冷却
  publishRoomRecruitment(game, owner, { tags: ["萌新教学"], message: "再来人" }, now + 20_000);
  assert.equal(checkSummonCooldown(game, now + 30_000).ok, false);
  assert.equal(checkSummonCooldown(game, now + RECRUIT_SUMMON_COOLDOWN_MS + 1).ok, true);

  assert.equal(clearRoomRecruitment(game), true);
  assert.equal(clearRoomRecruitment(game), false);
});
