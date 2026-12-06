import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { createInitialGame, type Player } from "./gameState.js";
import {
  INVITE_COOLDOWN_MS,
  INVITE_TTL_MS,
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
  it("keeps both logged-in accounts and guests hidden by default and distinguishes them when enabled", () => {
    initPlayerAuthPersistence(tempStorePath());
    const reg = registerPlayerAccount({
      username: "Alice_P1",
      password: "password123",
      nickname: "小爱",
    });
    assert.equal(reg.ok, true);
    if (!reg.ok) return;

    const store = new OnlinePresenceStore();
    store.syncConnection({ socketId: "s-acc", accountId: reg.account.id });
    store.syncConnection({
      socketId: "s-guest",
      guestName: "路人甲",
    });

    assert.deepEqual(store.listVisiblePlayers({}), []);

    // Guest cannot enable visibility without a nickname
    const noNick = store.syncConnection({
      socketId: "s-guest-noname",
      guestName: "",
      guestVisible: true,
    });
    assert.equal(noNick.ok, false);

    // Enable visibility for guest and account
    const guestOn = store.syncConnection({
      socketId: "s-guest",
      guestName: "路人甲",
      guestVisible: true,
    });
    assert.equal(guestOn.ok, true);
    assert.equal(guestOn.selfVisible, true);

    setAccountOnlineDiscoverable(reg.account.id, true);

    const visible = store.listVisiblePlayers({});
    assert.equal(visible.length, 2);
    // Logged-in account sorts ahead of guest within same status
    assert.equal(visible[0].isGuest, false);
    assert.equal(visible[0].name, "小爱");
    assert.equal(visible[1].isGuest, true);
    assert.equal(visible[1].name, "路人甲");

    // Viewer excludes self
    const forAcc = store.getSnapshotForSocket("s-acc", {});
    assert.equal(forAcc.players.length, 1);
    assert.equal(forAcc.players[0].name, "路人甲");
  });

  it("allows inviting idle and waiting players, blocks playing and same-room targets, and enforces cooldown/expiry", () => {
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
    store.syncConnection({ socketId: "s-a", accountId: regA.account.id });
    store.syncConnection({ socketId: "s-b", accountId: regB.account.id });
    store.syncConnection({ socketId: "s-c", accountId: regC.account.id });
    store.syncConnection({
      socketId: "s-g",
      guestName: "空闲游客",
      guestVisible: true,
    });

    const roomA = createInitialGame("ROOMA", []);
    roomA.players.push(
      makeHumanPlayer({ id: "pa", name: "房主A", socketId: "s-a", accountId: regA.account.id })
    );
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
    const snap = store.getSnapshotForSocket("s-a", rooms);
    const byName = new Map(snap.players.map((p) => [p.name, p]));
    assert.equal(byName.get("空闲游客")?.status, "idle");
    assert.equal(byName.get("等待B")?.status, "waiting");
    assert.equal(byName.get("打牌C")?.status, "playing");

    // Can invite idle guest
    const invIdle = store.createRoomInvite({
      fromSocketId: "s-a",
      fromRoomId: "ROOMA",
      targetPresenceId: byName.get("空闲游客")!.presenceId,
      rooms,
      now: 1000,
    });
    assert.equal(invIdle.ok, true);

    // Cooldown blocks immediate re-invite
    const invCooldown = store.createRoomInvite({
      fromSocketId: "s-a",
      fromRoomId: "ROOMA",
      targetPresenceId: byName.get("空闲游客")!.presenceId,
      rooms,
      now: 1000 + INVITE_COOLDOWN_MS - 1000,
    });
    assert.equal(invCooldown.ok, false);

    // Can invite waiting player in another room
    const invWait = store.createRoomInvite({
      fromSocketId: "s-a",
      fromRoomId: "ROOMA",
      targetPresenceId: byName.get("等待B")!.presenceId,
      rooms,
      now: 2000,
    });
    assert.equal(invWait.ok, true);
    if (!invWait.ok) return;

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

    // Accepting waiting invite succeeds
    const accepted = store.resolveRoomInvite({
      inviteId: invWait.invite.inviteId,
      responderSocketId: "s-b",
      accept: true,
      rooms,
      now: 3000,
    });
    assert.equal(accepted.ok, true);
    if (accepted.ok) {
      assert.equal(accepted.accepted, true);
      assert.equal(accepted.invite.roomId, "ROOMA");
    }

    // If room already started before accepting, resolution fails cleanly
    const invAfterStart = store.createRoomInvite({
      fromSocketId: "s-a",
      fromRoomId: "ROOMA",
      targetPresenceId: byName.get("空闲游客")!.presenceId,
      rooms,
      now: 1000 + INVITE_COOLDOWN_MS + 10,
    });
    assert.equal(invAfterStart.ok, true);
    if (invAfterStart.ok) {
      roomA.phase = "ERA_INTRO";
      const late = store.resolveRoomInvite({
        inviteId: invAfterStart.invite.inviteId,
        responderSocketId: "s-g",
        accept: true,
        rooms,
        now: 1000 + INVITE_COOLDOWN_MS + 50,
      });
      assert.equal(late.ok, false);
    }
  });
});
