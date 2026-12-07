import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import {
  createOfficialMessage,
  deleteOfficialMessage,
  initOfficialMessagePersistence,
  listMessagesForAdmin,
  listMessagesForViewer,
  markMessagesRead,
  resetOfficialMessageStoreForTests,
  revokeOfficialMessage,
  revokeRoomScopedMessages,
  sweepExpiredOfficialMessages,
  toggleMessageReaction,
  updateOfficialMessage,
  upsertFeedbackReplyNotification,
} from "./officialMessageStore.js";

const tempDirs: string[] = [];

after(() => {
  for (const dir of tempDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function tempFilePath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "official-msg-store-"));
  tempDirs.push(dir);
  return path.join(dir, "official_messages.json");
}

function freshStore(): string {
  const file = tempFilePath();
  resetOfficialMessageStoreForTests();
  initOfficialMessagePersistence(file);
  return file;
}

test("urgent maintenance notice shows banner before expiry and clears after expiry", () => {
  freshStore();
  const baseNow = 1_700_000_000_000;
  const created = createOfficialMessage(
    {
      scope: "global",
      level: "urgent",
      kind: "maintenance",
      title: "停服维护通知",
      content: "服务器将于 10 分钟后重启更新，请及时暂停对局。",
      ttlMinutes: 15,
    },
    baseNow
  );
  assert.equal(created.ok, true);
  if (!created.ok) return;

  const viewer = { viewerKey: "vis:guest_001" };
  const activeList = listMessagesForViewer(viewer, baseNow + 60_000);
  assert.equal(activeList.length, 1);
  assert.equal(activeList[0].bannerPinned, true);
  assert.equal(activeList[0].isExpired, false);

  assert.equal(sweepExpiredOfficialMessages(baseNow + 60_000), false);

  const afterExpiry = baseNow + 16 * 60_000;
  assert.equal(sweepExpiredOfficialMessages(afterExpiry), true);
  // 第二次清扫同一条不再重复触发广播
  assert.equal(sweepExpiredOfficialMessages(afterExpiry + 10_000), false);

  // 紧急维护消息过期后彻底退出玩家端视图，不挂旧提醒
  assert.equal(listMessagesForViewer(viewer, afterExpiry).length, 0);

  const adminView = listMessagesForAdmin({}, afterExpiry);
  assert.equal(adminView.counts.expired, 1);
  assert.equal(adminView.items[0].effectiveStatus, "expired");
});

test("revoke immediately hides message from all viewers", () => {
  freshStore();
  const now = 1_700_000_000_000;
  const res = createOfficialMessage(
    {
      scope: "global",
      level: "normal",
      kind: "announcement",
      title: "新版本上线",
      content: "欢迎体验新版个人展馆。",
      popupInLobby: true,
    },
    now
  );
  assert.equal(res.ok, true);
  if (!res.ok) return;

  const viewer = { viewerKey: "vis:abc12345" };
  assert.equal(listMessagesForViewer(viewer, now).length, 1);

  const rev = revokeOfficialMessage(res.entry.id, now + 1000);
  assert.equal(rev.ok, true);
  assert.equal(listMessagesForViewer(viewer, now + 2000).length, 0);
  assert.equal(listMessagesForAdmin({ status: "revoked" }, now + 2000).total, 1);
});

test("scope isolation between rooms, specific players, and accounts", () => {
  freshStore();
  const now = 1_700_000_000_000;

  const roomAll = createOfficialMessage(
    {
      scope: "room",
      level: "urgent",
      title: "本房提醒",
      content: "请等待所有玩家准备就绪",
      targetRoomId: "ROOM01",
    },
    now
  );
  const roomSingle = createOfficialMessage(
    {
      scope: "room",
      level: "normal",
      title: "私密提醒",
      content: "你的网络有轻微波动",
      targetRoomId: "ROOM01",
      targetPlayerId: "p_alice",
      targetPlayerName: "Alice",
    },
    now + 10
  );
  const accMsg = createOfficialMessage(
    {
      scope: "account",
      level: "normal",
      title: "账号通知",
      content: "你的密码已重置",
      targetAccountId: "acc_1",
      targetAccountLabel: "阿光 (@aguang)",
    },
    now + 20
  );
  assert.equal(roomAll.ok && roomSingle.ok && accMsg.ok, true);

  const aliceInRoom1 = listMessagesForViewer(
    { viewerKey: "acc:acc_1", accountId: "acc_1", roomId: "ROOM01", playerId: "p_alice" },
    now + 30
  );
  assert.equal(aliceInRoom1.length, 3);

  const bobInRoom1 = listMessagesForViewer(
    { viewerKey: "vis:bob_guest", roomId: "ROOM01", playerId: "p_bob" },
    now + 30
  );
  assert.equal(bobInRoom1.length, 1);
  assert.equal(bobInRoom1[0].title, "本房提醒");

  const charlieInRoom2 = listMessagesForViewer(
    { viewerKey: "acc:acc_2", accountId: "acc_2", roomId: "ROOM02", playerId: "p_charlie" },
    now + 30
  );
  assert.equal(charlieInRoom2.length, 0);

  // 房间解散后自动撤回房间消息
  assert.equal(revokeRoomScopedMessages("ROOM01", now + 40), true);
  const aliceAfterDissolve = listMessagesForViewer(
    { viewerKey: "acc:acc_1", accountId: "acc_1", roomId: "ROOM01", playerId: "p_alice" },
    now + 50
  );
  assert.equal(aliceAfterDissolve.length, 1);
  assert.equal(aliceAfterDissolve[0].scope, "account");
});

test("read & reaction deduplication, toggle, and authorization", () => {
  freshStore();
  const now = 1_700_000_000_000;
  const msg = createOfficialMessage(
    {
      scope: "account",
      level: "normal",
      title: "专属公告",
      content: "欢迎回归",
      targetAccountId: "acc_1",
    },
    now
  );
  assert.equal(msg.ok, true);
  if (!msg.ok) return;

  const owner = { viewerKey: "acc:acc_1", accountId: "acc_1" };
  const stranger = { viewerKey: "acc:acc_2", accountId: "acc_2" };

  // 无关账号不能读或反应
  const unauthorizedRead = markMessagesRead([msg.entry.id], stranger, now + 10);
  assert.equal(unauthorizedRead.markedIds.length, 0);
  const unauthorizedReact = toggleMessageReaction(msg.entry.id, "ack", stranger, now + 10);
  assert.equal(unauthorizedReact.ok, false);

  // 点「收到」会自动计入已读，再点一次取消「收到」
  const r1 = toggleMessageReaction(msg.entry.id, "ack", owner, now + 20);
  assert.equal(r1.ok, true);
  if (!r1.ok) return;
  assert.deepEqual(r1.item.myReactions, ["ack"]);
  assert.equal(r1.item.isRead, true);

  const r2 = toggleMessageReaction(msg.entry.id, "like", owner, now + 30);
  assert.equal(r2.ok, true);
  if (!r2.ok) return;
  assert.deepEqual(r2.item.myReactions, ["ack", "like"]);

  // 幂等已读不重复计数
  const mr = markMessagesRead([msg.entry.id], owner, now + 40);
  assert.equal(mr.changed, false);

  const adminList = listMessagesForAdmin({}, now + 50);
  assert.deepEqual(adminList.items[0].stats, {
    readCount: 1,
    ackCount: 1,
    likeCount: 1,
    dislikeCount: 0,
  });

  // 踩与赞互斥：点踩会自动取消赞
  const rDislike = toggleMessageReaction(msg.entry.id, "dislike", owner, now + 55);
  assert.equal(rDislike.ok, true);
  if (!rDislike.ok) return;
  assert.deepEqual(rDislike.item.myReactions, ["ack", "dislike"]);
  assert.equal(listMessagesForAdmin({}, now + 56).items[0].stats.likeCount, 0);
  assert.equal(listMessagesForAdmin({}, now + 56).items[0].stats.dislikeCount, 1);

  // 取消 ack，保留 dislike
  const r3 = toggleMessageReaction(msg.entry.id, "ack", owner, now + 60);
  assert.equal(r3.ok, true);
  if (!r3.ok) return;
  assert.deepEqual(r3.item.myReactions, ["dislike"]);

  // 再次点 dislike 取消踩
  const r4 = toggleMessageReaction(msg.entry.id, "dislike", owner, now + 65);
  assert.equal(r4.ok, true);
  if (!r4.ok) return;
  assert.deepEqual(r4.item.myReactions, []);
});

test("upsertFeedbackReplyNotification updates in place and resets unread on edit", () => {
  const file = freshStore();
  const now = 1_700_000_000_000;

  const first = upsertFeedbackReplyNotification(
    {
      feedbackId: "fb_100",
      targetAccountId: "acc_9",
      targetAccountLabel: "阿九 (@ajiu)",
      replyContent: "已收到建议，下版本安排！",
      originalSnippet: "希望拍卖阶段能再快一点",
    },
    now
  );
  assert.equal(first.ok, true);
  if (!first.ok) return;
  assert.equal(first.created, true);

  const viewer = { viewerKey: "acc:acc_9", accountId: "acc_9" };
  markMessagesRead([first.entry.id], viewer, now + 100);
  assert.equal(listMessagesForViewer(viewer, now + 200)[0].isRead, true);

  // 二次修改官方回复：原地更新并重新标为未读
  const second = upsertFeedbackReplyNotification(
    {
      feedbackId: "fb_100",
      targetAccountId: "acc_9",
      replyContent: "已经在今晚更新里提速啦，欢迎体验！",
      originalSnippet: "希望拍卖阶段能再快一点",
    },
    now + 5000
  );
  assert.equal(second.ok, true);
  if (!second.ok) return;
  assert.equal(second.created, false);
  assert.equal(second.entry.id, first.entry.id);

  const afterEdit = listMessagesForViewer(viewer, now + 6000);
  assert.equal(afterEdit.length, 1);
  assert.equal(afterEdit[0].isRead, false);
  assert.equal(afterEdit[0].title, "开发者回复了你的评价");
  assert.equal(afterEdit[0].actionType, "open_feedback");
  assert.ok(afterEdit[0].content.includes("已经在今晚更新里提速啦"));
  assert.ok(afterEdit[0].content.includes("开发者回复"));

  // 重载持久化文件验证
  resetOfficialMessageStoreForTests();
  initOfficialMessagePersistence(file);
  const reloaded = listMessagesForViewer(viewer, now + 7000);
  assert.equal(reloaded.length, 1);
  assert.equal(reloaded[0].id, first.entry.id);

  // 编辑和删除
  const updated = updateOfficialMessage(first.entry.id, { title: "更新标题" }, now + 8000);
  assert.equal(updated.ok, true);
  assert.equal(deleteOfficialMessage(first.entry.id), true);
  assert.equal(listMessagesForViewer(viewer, now + 9000).length, 0);
});
