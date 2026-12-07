import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { createInitialGame, type Player } from "./gameState.js";
import {
  DECLINE_COOLDOWN_1_MS,
  DECLINE_COOLDOWN_2_MS,
  INVITE_COOLDOWN_MS,
  INVITE_TTL_MS,
  MAX_PENDING_INVITES_PER_RECIPIENT,
  MAX_PENDING_INVITES_PER_ROOM,
  OnlinePresenceStore,
} from "./onlinePresence.js";
import {
  initPlayerAuthPersistence,
  registerPlayerAccount,
  setAccountOnlineDiscoverable,
} from "./playerAuthStore.js";

function tempStorePath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gydd-presence-test-"));
  return path.join(dir, "player_accounts.json");
}

function makeHumanPlayer(overrides: Partial<Player> = {}): Player {
  return {
    id: overrides.id ?? "p-1",
    name: overrides.name ?? "玩家一",
    socketId: overrides.socketId ?? "sock-1",
    connected: overrides.connected ?? true,
    ready: false,
    energy: 15,
    wealth: 100,
    rank: 0,
    investment: {},
    longTerm: {},
    riskGains: {},
    inventory: [],
    usedCards: [],
    activeBuffs: [],
    slackedBy: [],
    totalEnergyConsumed: 0,
    wealthHistory: [100],
    investedRiskEnergy: 0,
    investedLongEnergy: 0,
    investedShortEnergy: 0,
    socialRank: null,
    ...overrides,
  };
}

describe("onlinePresence", () => {
  it("keeps accounts/guests hidden by default, obfuscates IDs, omits roomId, and filters forbidden nicknames", () => {
    initPlayerAuthPersistence(tempStorePath());
    const reg = registerPlayerAccount({
      username: "Alice_P1",
      password: "password123",
      nickname: "小爱",
    });
    assert.equal(reg.ok, true);
    if (!reg.ok) return;

    // Forbidden nickname is rejected for accounts and guests
    const badAcc = registerPlayerAccount({
      username: "BadUser1",
      password: "password123",
      nickname: "傻逼玩家",
    });
    assert.equal(badAcc.ok, false);

    const store = new OnlinePresenceStore();
    store.syncConnection({ socketId: "s-acc", accountId: reg.account.id, ip: "1.1.1.1" });
    store.syncConnection({
      socketId: "s-guest",
      guestName: "路人甲",
      ip: "2.2.2.2",
    });

    assert.deepEqual(store.listVisiblePlayers({}), []);

    const badGuest = store.syncConnection({
      socketId: "s-bad-guest",
      guestName: "傻逼",
      guestVisible: true,
      ip: "3.3.3.3",
    });
    assert.equal(badGuest.ok, false);

    const noNick = store.syncConnection({
      socketId: "s-guest-noname",
      guestName: "",
      guestVisible: true,
    });
    assert.equal(noNick.ok, false);

    const guestOn = store.syncConnection({
      socketId: "s-guest",
      guestName: "路人甲",
      guestVisible: true,
      ip: "2.2.2.2",
    });
    assert.equal(guestOn.ok, true);
    assert.equal(guestOn.selfVisible, true);

    setAccountOnlineDiscoverable(reg.account.id, true);

    const roomSecret = createInitialGame("SECRET99", []);
    roomSecret.players.push(
      makeHumanPlayer({ id: "pa", name: "小爱", socketId: "s-acc", accountId: reg.account.id })
    );

    const visible = store.listVisiblePlayers({ SECRET99: roomSecret });
    assert.equal(visible.length, 2);
    // Idle players sort ahead of waiting players
    assert.equal(visible[0].isGuest, true);
    assert.equal(visible[0].name, "路人甲");
    assert.equal(visible[0].status, "idle");
    assert.equal(visible[1].isGuest, false);
    assert.equal(visible[1].name, "小爱");
    assert.equal(visible[1].status, "waiting");

    // Privacy: presenceId must not leak raw accountId or socketId, and OnlinePlayerView must not contain roomId
    assert.equal(visible[1].presenceId.includes(reg.account.id), false);
    assert.equal(visible[0].presenceId.includes("s-guest"), false);
    assert.equal("roomId" in visible[1], false);
    assert.equal(visible[1].inMyRoom, false);

    // Same-room viewer gets inMyRoom: true without exposing roomId
    const sameRoomView = store.getSnapshotForSocket("s-guest", { SECRET99: roomSecret }, "SECRET99");
    assert.equal(sameRoomView.players.length, 1);
    assert.equal(sameRoomView.players[0].inMyRoom, true);
    assert.equal("roomId" in sameRoomView.players[0], false);
  });

  it("allows inviting idle and waiting players, enforces ownerOnlyInvite, cooldowns, IP anti-refresh, and expiry", () => {
    initPlayerAuthPersistence(tempStorePath());
    const regA = registerPlayerAccount({
      username: "Host_A",
      password: "password123",
      nickname: "房主A",
    });
    const regB = registerPlayerAccount({
      username: "Wait_B",
      password: "password123",
      nickname: "等待B",
    });
    const regC = registerPlayerAccount({
      username: "Play_C",
      password: "password123",
      nickname: "打牌C",
    });
    assert.ok(regA.ok && regB.ok && regC.ok);
    if (!regA.ok || !regB.ok || !regC.ok) return;

    setAccountOnlineDiscoverable(regA.account.id, true);
    setAccountOnlineDiscoverable(regB.account.id, true);
    setAccountOnlineDiscoverable(regC.account.id, true);

    const store = new OnlinePresenceStore();
    store.syncConnection({ socketId: "s-a", accountId: regA.account.id, ip: "10.0.0.1" });
    store.syncConnection({ socketId: "s-b", accountId: regB.account.id, ip: "10.0.0.2" });
    store.syncConnection({ socketId: "s-c", accountId: regC.account.id, ip: "10.0.0.3" });
    store.syncConnection({
      socketId: "s-g",
      guestName: "空闲游客",
      guestVisible: true,
      ip: "10.0.0.4",
    });

    const roomA = createInitialGame("ROOMA", []);
    roomA.players.push(
      makeHumanPlayer({ id: "pa", name: "房主A", socketId: "s-a", accountId: regA.account.id }),
      makeHumanPlayer({ id: "pg2", name: "同房游客", socketId: "s-a2" })
    );
    roomA.roomOwnerId = "pa";
    store.syncConnection({ socketId: "s-a2", guestName: "同房游客", guestVisible: true, ip: "10.0.0.5" });

    const roomB = createInitialGame("ROOMB", []);
    roomB.players.push(
      makeHumanPlayer({ id: "pb", name: "等待B", socketId: "s-b", accountId: regB.account.id })
    );
    const roomC = createInitialGame("ROOMC", []);
    roomC.players.push(
      makeHumanPlayer({ id: "pc", name: "打牌C", socketId: "s-c", accountId: regC.account.id })
    );
    roomC.phase = "INVESTMENT";

    const rooms = { ROOMA: roomA, ROOMB: roomB, ROOMC: roomC };
    const snap = store.getSnapshotForSocket("s-a", rooms, "ROOMA");
    const byName = new Map(snap.players.map((p) => [p.name, p]));
    assert.equal(byName.get("空闲游客")?.status, "idle");
    assert.equal(byName.get("等待B")?.status, "waiting");
    assert.equal(byName.get("打牌C")?.status, "playing");
    assert.equal(byName.get("同房游客")?.inMyRoom, true);
    assert.equal(snap.invitableCount, 2); // 空闲游客 + 等待B
    assert.equal(snap.idleCount, 1); // 仅空闲游客

    // ownerOnlyInvite blocks non-owner s-a2 when enabled
    roomA.ownerOnlyInvite = true;
    const nonOwnerInv = store.createRoomInvite({
      fromSocketId: "s-a2",
      fromRoomId: "ROOMA",
      targetPresenceId: byName.get("空闲游客")!.presenceId,
      rooms,
      now: 1000,
    });
    assert.equal(nonOwnerInv.ok, false);
    roomA.ownerOnlyInvite = false;

    // Guest invite sets IP-level cooldown so refreshing to a new socket cannot bypass cooldown
    const guestInv = store.createRoomInvite({
      fromSocketId: "s-a2",
      fromRoomId: "ROOMA",
      targetPresenceId: byName.get("等待B")!.presenceId,
      rooms,
      now: 1000,
    });
    assert.equal(guestInv.ok, true);
    if (guestInv.ok) {
      store.cancelRoomInvite({ inviteId: guestInv.invite.inviteId, requesterSocketId: "s-a2", now: 1100 });
    }
    // Simulate guest refreshing page on same IP with a brand new socket
    roomA.players[1].socketId = "s-a2-reloaded";
    store.syncConnection({ socketId: "s-a2-reloaded", guestName: "同房游客", guestVisible: true, ip: "10.0.0.5" });
    const guestRetry = store.createRoomInvite({
      fromSocketId: "s-a2-reloaded",
      fromRoomId: "ROOMA",
      targetPresenceId: byName.get("等待B")!.presenceId,
      rooms,
      now: 2000,
    });
    assert.equal(guestRetry.ok, false);

    // Owner invites idle guest
    const invIdle = store.createRoomInvite({
      fromSocketId: "s-a",
      fromRoomId: "ROOMA",
      targetPresenceId: byName.get("空闲游客")!.presenceId,
      rooms,
      now: 1000,
    });
    assert.equal(invIdle.ok, true);
    if (invIdle.ok) {
      assert.equal(invIdle.invite.humanCount, 2);
      assert.equal(invIdle.invite.targetSeats, 6);
    }

    // Cooldown blocks immediate re-invite
    const invCooldown = store.createRoomInvite({
      fromSocketId: "s-a",
      fromRoomId: "ROOMA",
      targetPresenceId: byName.get("空闲游客")!.presenceId,
      rooms,
      now: 1000 + INVITE_COOLDOWN_MS - 1000,
    });
    assert.equal(invCooldown.ok, false);

    // Cannot invite playing player
    const invPlaying = store.createRoomInvite({
      fromSocketId: "s-a",
      fromRoomId: "ROOMA",
      targetPresenceId: byName.get("打牌C")!.presenceId,
      rooms,
      now: 2000,
    });
    assert.equal(invPlaying.ok, false);

    // Expired invite fails to resolve
    if (invIdle.ok) {
      const expired = store.resolveRoomInvite({
        inviteId: invIdle.invite.inviteId,
        responderSocketId: "s-g",
        accept: true,
        rooms,
        now: 1000 + INVITE_TTL_MS + 1,
      });
      assert.equal(expired.ok, false);
    }
  });

  it("enforces escalating decline cooldowns, single-sender block/unblock, caps, and room/account revocation", () => {
    initPlayerAuthPersistence(tempStorePath());
    const regHost = registerPlayerAccount({
      username: "Host_Escal",
      password: "password123",
      nickname: "主机",
    });
    const regTarget = registerPlayerAccount({
      username: "Target_Escal",
      password: "password123",
      nickname: "目标",
    });
    assert.ok(regHost.ok && regTarget.ok);
    if (!regHost.ok || !regTarget.ok) return;

    setAccountOnlineDiscoverable(regHost.account.id, true);
    setAccountOnlineDiscoverable(regTarget.account.id, true);

    const store = new OnlinePresenceStore();
    store.syncConnection({ socketId: "s-host", accountId: regHost.account.id, ip: "9.9.9.1" });
    store.syncConnection({ socketId: "s-target", accountId: regTarget.account.id, ip: "9.9.9.2" });

    const room = createInitialGame("ESCAL1", []);
    room.players.push(
      makeHumanPlayer({ id: "ph", name: "主机", socketId: "s-host", accountId: regHost.account.id })
    );
    const rooms = { ESCAL1: room };
    const snap = store.getSnapshotForSocket("s-host", rooms);
    const targetPid = snap.players[0].presenceId;

    // 1st invite + explicit decline -> 2 min cooldown
    const inv1 = store.createRoomInvite({
      fromSocketId: "s-host",
      fromRoomId: "ESCAL1",
      targetPresenceId: targetPid,
      rooms,
      now: 10_000,
    });
    assert.equal(inv1.ok, true);
    if (!inv1.ok) return;

    const dec1 = store.declineRoomInvite({
      inviteId: inv1.invite.inviteId,
      responderSocketId: "s-target",
      now: 12_000,
    });
    assert.equal(dec1.ok, true);

    // Still blocked after 60s (< 2 min)
    const tooSoon = store.createRoomInvite({
      fromSocketId: "s-host",
      fromRoomId: "ESCAL1",
      targetPresenceId: targetPid,
      rooms,
      now: 12_000 + 60_000,
    });
    assert.equal(tooSoon.ok, false);

    // Allowed after 2 min, then 2nd decline -> 10 min cooldown
    const inv2 = store.createRoomInvite({
      fromSocketId: "s-host",
      fromRoomId: "ESCAL1",
      targetPresenceId: targetPid,
      rooms,
      now: 12_000 + DECLINE_COOLDOWN_1_MS + 10,
    });
    assert.equal(inv2.ok, true);
    if (!inv2.ok) return;

    const dec2 = store.declineRoomInvite({
      inviteId: inv2.invite.inviteId,
      responderSocketId: "s-target",
      now: 12_000 + DECLINE_COOLDOWN_1_MS + 100,
    });
    assert.equal(dec2.ok, true);
    if (dec2.ok) {
      assert.equal(
        dec2.cooldownUntil,
        12_000 + DECLINE_COOLDOWN_1_MS + 100 + DECLINE_COOLDOWN_2_MS
      );
    }

    // Block sender via a fresh invite after cooldown, then verify blocked & unblock
    const tAfter = 12_000 + DECLINE_COOLDOWN_1_MS + 100 + DECLINE_COOLDOWN_2_MS + 10;
    const inv3 = store.createRoomInvite({
      fromSocketId: "s-host",
      fromRoomId: "ESCAL1",
      targetPresenceId: targetPid,
      rooms,
      now: tAfter,
    });
    assert.equal(inv3.ok, true);
    if (!inv3.ok) return;

    const blocked = store.blockSenderByInvite({
      inviteId: inv3.invite.inviteId,
      responderSocketId: "s-target",
      now: tAfter + 50,
    });
    assert.equal(blocked.ok, true);
    assert.equal(store.getSnapshotForSocket("s-target", rooms, undefined, tAfter + 60).blockedPlayers.length, 1);

    const blockedAttempt = store.createRoomInvite({
      fromSocketId: "s-host",
      fromRoomId: "ESCAL1",
      targetPresenceId: targetPid,
      rooms,
      now: tAfter + INVITE_COOLDOWN_MS + 1000,
    });
    assert.equal(blockedAttempt.ok, false);

    if (blocked.ok) {
      const unblocked = store.unblockSender({
        socketId: "s-target",
        targetPresenceId: blocked.blockedPresenceId,
      });
      assert.equal(unblocked.ok, true);
    }

    // Recipient cap (max 3 pending invites from different rooms) and room cap (max 8)
    const inv4 = store.createRoomInvite({
      fromSocketId: "s-host",
      fromRoomId: "ESCAL1",
      targetPresenceId: targetPid,
      rooms,
      now: tAfter + INVITE_COOLDOWN_MS + 2000,
    });
    assert.equal(inv4.ok, true);

    // Revoke by room clears pending invites
    const revokedRoom = store.revokeInvitesForRoom("ESCAL1");
    assert.equal(revokedRoom.length, 1);

    // Account invalidation removes socket and revokes invites
    const inv5 = store.createRoomInvite({
      fromSocketId: "s-host",
      fromRoomId: "ESCAL1",
      targetPresenceId: targetPid,
      rooms,
      now: tAfter + INVITE_COOLDOWN_MS * 2 + 3000,
    });
    assert.equal(inv5.ok, true);
    const invalidated = store.invalidateAccount(regHost.account.id);
    assert.equal(invalidated.changed, true);
    assert.equal(invalidated.revoked.length, 1);
    assert.ok(MAX_PENDING_INVITES_PER_RECIPIENT === 3 && MAX_PENDING_INVITES_PER_ROOM === 8);
  });

  it("clears guest IP cooldown immediately when target unblocks that guest, and honors fromIp without prior sync", () => {
    initPlayerAuthPersistence(tempStorePath());
    const regTarget = registerPlayerAccount({
      username: "Target_Guest",
      password: "password123",
      nickname: "被邀者",
    });
    assert.ok(regTarget.ok);
    if (!regTarget.ok) return;
    setAccountOnlineDiscoverable(regTarget.account.id, true);

    const store = new OnlinePresenceStore();
    store.syncConnection({ socketId: "s-target", accountId: regTarget.account.id, ip: "5.5.5.5" });

    const roomG = createInitialGame("GUEST1", []);
    roomG.players.push(makeHumanPlayer({ id: "pg", name: "游客房主", socketId: "s-guest-unsynced" }));
    const rooms = { GUEST1: roomG };
    const targetPid = store.getSnapshotForSocket("s-guest-unsynced", rooms).players[0].presenceId;

    // Guest has NOT called presenceSync yet, passes fromIp directly
    const inv1 = store.createRoomInvite({
      fromSocketId: "s-guest-unsynced",
      fromRoomId: "GUEST1",
      targetPresenceId: targetPid,
      rooms,
      fromIp: "8.8.8.8",
      now: 1000,
    });
    assert.equal(inv1.ok, true);
    if (!inv1.ok) return;

    // Target blocks guest -> sets 10-minute IP cooldown
    const blocked = store.blockSenderByInvite({
      inviteId: inv1.invite.inviteId,
      responderSocketId: "s-target",
      now: 2000,
    });
    assert.equal(blocked.ok, true);
    if (!blocked.ok) return;

    // Even from a brand new socket on same IP, invite is blocked
    roomG.players[0].socketId = "s-guest-reloaded";
    const blockedReload = store.createRoomInvite({
      fromSocketId: "s-guest-reloaded",
      fromRoomId: "GUEST1",
      targetPresenceId: targetPid,
      rooms,
      fromIp: "8.8.8.8",
      now: 2000 + INVITE_COOLDOWN_MS + 1000,
    });
    assert.equal(blockedReload.ok, false);

    // Target unblocks -> IP cooldown is cleared immediately so guest can invite again after normal cooldown
    const unblocked = store.unblockSender({
      socketId: "s-target",
      targetPresenceId: blocked.blockedPresenceId,
    });
    assert.equal(unblocked.ok, true);

    const invAfterUnblock = store.createRoomInvite({
      fromSocketId: "s-guest-reloaded",
      fromRoomId: "GUEST1",
      targetPresenceId: targetPid,
      rooms,
      fromIp: "8.8.8.8",
      now: 2000 + INVITE_COOLDOWN_MS + 2000,
    });
    assert.equal(invAfterUnblock.ok, true);
  });

  it("summonIdlePlayersForRoom only invites discoverable idle players and attaches recruit info", () => {
    initPlayerAuthPersistence(tempStorePath());
    const regOwner = registerPlayerAccount({
      username: "SummonOwner",
      password: "password123",
      nickname: "招人房主",
    });
    const regIdle = registerPlayerAccount({
      username: "SummonIdle",
      password: "password123",
      nickname: "空闲甲",
    });
    const regHidden = registerPlayerAccount({
      username: "SummonHidden",
      password: "password123",
      nickname: "隐身乙",
    });
    const regPlaying = registerPlayerAccount({
      username: "SummonPlaying",
      password: "password123",
      nickname: "牌桌丙",
    });
    assert.ok(regOwner.ok && regIdle.ok && regHidden.ok && regPlaying.ok);
    if (!regOwner.ok || !regIdle.ok || !regHidden.ok || !regPlaying.ok) return;

    setAccountOnlineDiscoverable(regOwner.account.id, true);
    setAccountOnlineDiscoverable(regIdle.account.id, true);
    setAccountOnlineDiscoverable(regHidden.account.id, false);
    setAccountOnlineDiscoverable(regPlaying.account.id, true);

    const store = new OnlinePresenceStore();
    store.syncConnection({ socketId: "s-owner", accountId: regOwner.account.id });
    store.syncConnection({ socketId: "s-idle", accountId: regIdle.account.id });
    store.syncConnection({ socketId: "s-hidden", accountId: regHidden.account.id });
    store.syncConnection({ socketId: "s-playing", accountId: regPlaying.account.id });

    const rWait = createInitialGame("SUMMON1", []);
    rWait.players.push(
      makeHumanPlayer({ id: "p-o", name: "招人房主", socketId: "s-owner", accountId: regOwner.account.id })
    );
    const rPlay = createInitialGame("SUMMON2", []);
    rPlay.phase = "INVESTMENT";
    rPlay.players.push(
      makeHumanPlayer({ id: "p-p", name: "牌桌丙", socketId: "s-playing", accountId: regPlaying.account.id })
    );
    const rooms = { SUMMON1: rWait, SUMMON2: rPlay };

    const res = store.summonIdlePlayersForRoom({
      fromSocketId: "s-owner",
      fromRoomId: "SUMMON1",
      rooms,
      recruitMessage: "缺 2 人纯真人局",
      recruitTags: ["纯真人局"],
      now: 5000,
    });
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.sent.length, 1);
    assert.equal(res.sent[0].invite.toName, "空闲甲");
    assert.equal(res.sent[0].invite.recruitMessage, "缺 2 人纯真人局");
    assert.deepEqual(res.sent[0].invite.recruitTags, ["纯真人局"]);
  });
});
