import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  adminResetPlayerPassword,
  changePlayerPassword,
  initPlayerAuthPersistence,
  listPlayerAccountsForAdmin,
  loginPlayerAccount,
  registerPlayerAccount,
  setAccountOnlineDiscoverable,
  updatePlayerNickname,
  verifyPlayerToken,
} from "./playerAuthStore.js";

function tempStorePath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gydd-auth-test-"));
  return path.join(dir, "player_accounts.json");
}

describe("playerAuthStore", () => {
  it("registers, rejects case-insensitive duplicate usernames, logs in, and persists across reload", () => {
    const filePath = tempStorePath();
    initPlayerAuthPersistence(filePath);

    const reg = registerPlayerAccount({
      username: "Alice_01",
      password: "secret123",
      nickname: "阿爱",
    });
    assert.equal(reg.ok, true);
    if (!reg.ok) return;

    assert.equal(reg.account.username, "Alice_01");
    assert.equal(reg.account.nickname, "阿爱");
    assert.ok(verifyPlayerToken(reg.token));

    const dup = registerPlayerAccount({
      username: "alice_01",
      password: "secret123",
      nickname: "另一个",
    });
    assert.equal(dup.ok, false);
    if (!dup.ok) assert.equal(dup.status, 409);

    const badPass = loginPlayerAccount({ username: "Alice_01", password: "wrong" });
    assert.equal(badPass.ok, false);

    const goodLogin = loginPlayerAccount({ username: "alice_01", password: "secret123" });
    assert.equal(goodLogin.ok, true);

    // Reload from disk and verify token + login still work
    initPlayerAuthPersistence(filePath);
    const verifiedAfterReload = verifyPlayerToken(reg.token);
    assert.equal(verifiedAfterReload?.id, reg.account.id);
    const loginAfterReload = loginPlayerAccount({ username: "Alice_01", password: "secret123" });
    assert.equal(loginAfterReload.ok, true);
  });

  it("updates nickname and invalidates old tokens on password change or admin reset", () => {
    const filePath = tempStorePath();
    initPlayerAuthPersistence(filePath);

    const reg = registerPlayerAccount({
      username: "Bob_88",
      password: "pass1234",
      nickname: "老鲍",
    });
    assert.equal(reg.ok, true);
    if (!reg.ok) return;

    const nickRes = updatePlayerNickname(reg.account.id, "新昵称");
    assert.equal(nickRes.ok, true);
    if (nickRes.ok) assert.equal(nickRes.account.nickname, "新昵称");

    const chg = changePlayerPassword(reg.account.id, "pass1234", "newpass567");
    assert.equal(chg.ok, true);
    if (!chg.ok) return;
    assert.equal(verifyPlayerToken(reg.token), null, "old token should be invalidated");
    assert.ok(verifyPlayerToken(chg.token), "new token should remain valid");

    const adminList = listPlayerAccountsForAdmin("bob");
    assert.equal(adminList.length, 1);
    assert.equal("passwordHash" in adminList[0], false);

    const reset = adminResetPlayerPassword(reg.account.id, "adminReset99");
    assert.equal(reset.ok, true);
    assert.equal(verifyPlayerToken(chg.token), null, "token should be invalidated after admin reset");

    const loginNew = loginPlayerAccount({ username: "Bob_88", password: "adminReset99" });
    assert.equal(loginNew.ok, true);
  });

  it("rejects reserved AI nicknames", () => {
    const filePath = tempStorePath();
    initPlayerAuthPersistence(filePath);

    const res = registerPlayerAccount({
      username: "TestUser1",
      password: "password123",
      nickname: "AI_Bot",
    });
    assert.equal(res.ok, false);
  });

  it("defaults onlineDiscoverable to false and persists changes across reload", () => {
    const filePath = tempStorePath();
    initPlayerAuthPersistence(filePath);

    const reg = registerPlayerAccount({
      username: "Carol_99",
      password: "password123",
      nickname: "小卡",
    });
    assert.equal(reg.ok, true);
    if (!reg.ok) return;
    assert.equal(reg.account.onlineDiscoverable, false);

    const bad = setAccountOnlineDiscoverable(reg.account.id, "yes");
    assert.equal(bad.ok, false);

    const on = setAccountOnlineDiscoverable(reg.account.id, true);
    assert.equal(on.ok, true);
    if (on.ok) assert.equal(on.account.onlineDiscoverable, true);

    initPlayerAuthPersistence(filePath);
    const reloaded = verifyPlayerToken(reg.token);
    assert.equal(reloaded?.onlineDiscoverable, true);

    const off = setAccountOnlineDiscoverable(reg.account.id, false);
    assert.equal(off.ok, true);
    if (off.ok) assert.equal(off.account.onlineDiscoverable, false);
  });
});
