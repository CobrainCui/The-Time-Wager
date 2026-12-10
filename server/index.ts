import crypto from "node:crypto";
import "dotenv/config";
import express from "express";
import http from "http";
import { Server } from "socket.io";
import { registerSocketHandlers } from "./network/socketHandlers.js";
import {
  getVisitorSummary,
  initVisitorStatsPersistence,
  onSocketConnect,
  onSocketDisconnect,
} from "./state/visitorStats.js";
import { getGameIo, setGameIo } from "./network/gameIo.js";
import { broadcastUpdate } from "./network/broadcast.js";
import { rooms, customImagesVersions, customEraImagesVersions, customBuffImagesVersions, customPersonaImagesVersions, customTagImagesVersions } from "./state/store.js";
import { handleActionTimeExpired } from "./state/actionTimeExpiry.js";
import multer from "multer";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import cors from "cors";
import { assertAdminTokenConfigured, requireAdminToken } from "./config/adminAuth.js";
import {
  buildSessionExport,
  buildSessionWorkbook,
  safeExportBasename,
  contentDispositionAttachment,
} from "./export/sessionExport.js";
import { buildProductSessionReplay, filterReplayForPerspective } from "./export/sessionReplay.js";
import { buildLabSessionExport, buildLabSessionWorkbook } from "./lab/labExport.js";
import { initLabStore } from "./lab/labStore.js";
import { registerLabAdminRoutes } from "./lab/labRoutes.js";
import { setLabRoomListNotifier } from "./lab/labRunner.js";
import {
  broadcastAdminRoomList,
  broadcastOfficialMessages,
  broadcastOnlinePlayers,
  broadcastPublicRecruitRooms,
  invalidateAccountPresence,
  notifyAdminsOfficialMessagesChanged,
  revokeRoomInvites,
  runDropoutSweep,
  sweepPresenceAndInvites,
} from "./network/socketHandlers.js";
import { sweepExpiredRoomRecruitments } from "./state/roomRecruitment.js";
import { isAllowedBuffImageId } from "./util/buffImageIds.js";
import { isAllowedPersonaImageId } from "./config/personaImageSlugs.js";
import { isAllowedTagImageId } from "./logic/tagCatalog.js";
import {
  createBadgeImageUpload,
  createImageUpload,
  deleteUploadedBadgeImage,
  deleteUploadedJpeg,
  detectBadgeImageExt,
  isAllowedEraImageId,
  isAllowedProjectImageId,
  isJpegBuffer,
  resolveUploadedBadgeImage,
  writeUploadedBadgeImage,
  writeUploadedJpeg,
} from "./config/uploadGuards.js";
import { sweepRateLimits, allow } from "./util/rateLimit.js";
import { runRuleAgentTurn, isRuleAgentConfigured, isRuleAgentEnabled } from "./logic/ruleAgent.js";
import type { ChatTurn } from "./logic/ruleAgent.js";
import {
  getTopStarterQuestions,
  initRuleAgentFaqPersistence,
} from "./state/ruleAgentFaqStore.js";
import { ensureAiProgress, pruneAiRooms, forgetAiRoom } from "./ai/aiOrchestrator.js";
import { startModelHealthMonitor } from "./ai/aiModelHealth.js";
import { ensureAutoHost, pruneAutoHostRooms, resetAutoHostState } from "./host/autoHost.js";
import {
  broadcastLeaderboardToAllRooms,
  getPublicCommunityLeaderboard,
  initCommunityLeaderboardPersistence,
} from "./state/communityLeaderboard.js";
import {
  countSessionsByAccount,
  getAccountMatchStats,
  getGameAggregates,
  getSessionById,
  getSessionSnapshot,
  getSessionStats,
  initSessionArchivePersistence,
  listSessions,
  listSessionsForAccount,
  sessionIncludesAccount,
  syncLeaderboardFromArchiveOnBoot,
  voidSession,
} from "./state/sessionArchive.js";
import {
  adminResetPlayerPassword,
  changePlayerPassword,
  getPublicPlayerAccount,
  initPlayerAuthPersistence,
  listPlayerAccountsForAdmin,
  loginPlayerAccount,
  registerPlayerAccount,
  setAccountEquippedTag,
  setAccountOnlineDiscoverable,
  updatePlayerNickname,
  verifyPlayerToken,
} from "./state/playerAuthStore.js";
import {
  createOfficialMessage,
  deleteOfficialMessage,
  getOfficialMessageById,
  initOfficialMessagePersistence,
  listMessagesForAdmin,
  listMessagesForViewer,
  markMessagesRead,
  revokeOfficialMessage,
  revokeRoomScopedMessages,
  sanitizeViewerKey,
  sweepExpiredOfficialMessages,
  toAdminView,
  toggleMessageReaction,
  updateOfficialMessage,
  upsertFeedbackReplyNotification,
  type OfficialMessageViewerContext,
} from "./state/officialMessageStore.js";
import {
  addFeedback,
  deleteFeedback,
  getAdminFeedbackForExport,
  initFeedbackPersistence,
  listAdminFeedback,
  listPublicFeedback,
  setFeedbackPinned,
  setFeedbackReply,
  setFeedbackStatus,
  toggleFeedbackHelpful,
  toPublicFeedbackEntry,
  updateOwnFeedback,
} from "./state/feedbackStore.js";
import type { FeedbackStatus } from "./state/feedbackStore.js";
import {
  addIssueFeedback,
  deleteIssueFeedback,
  getAdminIssuesForExport,
  getIssueCounts,
  initIssueFeedbackPersistence,
  listAdminIssues,
  setIssueStatus,
} from "./state/issueFeedbackStore.js";
import type { IssueStatus } from "./state/issueFeedbackStore.js";
import { buildFeedbackWorkbook, buildIssuesWorkbook } from "./export/feedbackExport.js";

assertAdminTokenConfigured();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

initCommunityLeaderboardPersistence(
  path.join(__dirname, "../data/community_leaderboard.json")
);
initSessionArchivePersistence(path.join(__dirname, "../data/session_archive.json"));
initPlayerAuthPersistence(path.join(__dirname, "../data/player_accounts.json"));
initFeedbackPersistence(path.join(__dirname, "../data/feedback.json"));
initVisitorStatsPersistence(path.join(__dirname, "../data/visitor_stats.json"));
initIssueFeedbackPersistence(path.join(__dirname, "../data/issue_feedback.json"));
initOfficialMessagePersistence(path.join(__dirname, "../data/official_messages.json"));
initRuleAgentFaqPersistence(path.join(__dirname, "../data/rule_agent_faq.json"));
initLabStore({
  runsPath: path.join(__dirname, "../data/lab_runs.json"),
  sessionsPath: path.join(__dirname, "../data/lab_archive.json"),
  agentEditionExperimentsDir: path.resolve(__dirname, "../../agent-edition/experiments"),
});
setLabRoomListNotifier((liveIo) => broadcastAdminRoomList(liveIo));
syncLeaderboardFromArchiveOnBoot();

const DEFAULT_ALLOWED_ORIGINS = [
  "https://guangyinduidu.com",
  "https://www.guangyinduidu.com",
  "https://admin.guangyinduidu.com",
  "http://guangyinduidu.com",
  "http://www.guangyinduidu.com",
  "http://admin.guangyinduidu.com",
];

function allowedOrigins(): string[] {
  const fromEnv = (process.env.ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const list = fromEnv.length > 0 ? fromEnv : [...DEFAULT_ALLOWED_ORIGINS];
  if (process.env.NODE_ENV !== "production") {
    for (const origin of [
      "http://localhost:5173",
      "http://127.0.0.1:5173",
      "http://localhost:3030",
      "http://127.0.0.1:3030",
    ]) {
      if (!list.includes(origin)) list.push(origin);
    }
  }
  return list;
}

const corsOrigins = allowedOrigins();
const corsOriginOption = (
  origin: string | undefined,
  callback: (err: Error | null, allow?: boolean) => void
) => {
  if (!origin || corsOrigins.includes(origin)) {
    callback(null, true);
    return;
  }
  callback(new Error("Not allowed by CORS"));
};

const app = express();
app.set("trust proxy", 1);
app.use(cors({ origin: corsOriginOption }));

function ipLimit(limit: number, windowMs: number, tag: string): express.RequestHandler {
  return (req, res, next) => {
    if (!allow(`${tag}:${req.ip ?? "unknown"}`, limit, windowMs)) {
      res.status(429).json({ error: "请求过于频繁" });
      return;
    }
    next();
  };
}

// 校园网/线下聚会多设备常共享同一出口 IP，放宽同 IP 频率阈值避免正常使用被误拦
app.use("/api", ipLimit(1200, 60_000, "api"));
const uploadLimit = ipLimit(60, 60_000, "upload");
const exportLimit = ipLimit(30, 60_000, "export");
const feedbackGetLimit = ipLimit(600, 60_000, "feedback-get");
const feedbackPostLimit = ipLimit(80, 10 * 60_000, "feedback-post");
const feedbackEditLimit = ipLimit(100, 10 * 60_000, "feedback-edit");
const feedbackVoteLimit = ipLimit(400, 60_000, "feedback-vote");
const issuePostLimit = ipLimit(80, 10 * 60_000, "issue-post");
const playerAuthLimit = ipLimit(200, 10 * 60_000, "player-auth");
const playerApiLimit = ipLimit(600, 60_000, "player-api");

function extractBearerToken(req: express.Request): string | undefined {
  const auth = req.headers.authorization;
  if (typeof auth === "string" && auth.startsWith("Bearer ")) {
    return auth.slice("Bearer ".length).trim();
  }
  return undefined;
}

function requirePlayerAuth(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  const account = verifyPlayerToken(extractBearerToken(req));
  if (!account) {
    res.status(401).json({ error: "请先登录玩家账号" });
    return;
  }
  (req as express.Request & { playerAccount?: typeof account }).playerAccount = account;
  next();
}

// --- File Upload Setup ---
const uploadDir = path.join(__dirname, "../data/uploads");
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

// Populate customImagesVersions from existing files on startup
const existingFiles = fs.readdirSync(uploadDir);
for (const file of existingFiles) {
  if (file.endsWith(".jpg")) {
    const id = parseInt(file.replace(".jpg", ""));
    if (!isNaN(id)) {
      customImagesVersions[id] = Date.now();
    }
  }
}

const uploadErasDir = path.join(__dirname, "../data/uploads_eras");
if (!fs.existsSync(uploadErasDir)) {
  fs.mkdirSync(uploadErasDir, { recursive: true });
}

// Populate customEraImagesVersions
const existingEraFiles = fs.readdirSync(uploadErasDir);
for (const file of existingEraFiles) {
  if (file.endsWith(".jpg")) {
    const eraName = file.replace(".jpg", "");
    if (!isAllowedEraImageId(eraName)) continue;
    customEraImagesVersions[eraName] = Date.now();
  }
}

const uploadBuffsDir = path.join(__dirname, "../data/uploads_buffs");
if (!fs.existsSync(uploadBuffsDir)) {
  fs.mkdirSync(uploadBuffsDir, { recursive: true });
}
for (const file of fs.readdirSync(uploadBuffsDir)) {
  if (file.endsWith(".jpg")) {
    const buffId = file.replace(".jpg", "");
    if (!isAllowedBuffImageId(buffId)) continue;
    customBuffImagesVersions[buffId] = Date.now();
  }
}

const uploadPersonasDir = path.join(__dirname, "../data/uploads_personas");
if (!fs.existsSync(uploadPersonasDir)) {
  fs.mkdirSync(uploadPersonasDir, { recursive: true });
}
for (const file of fs.readdirSync(uploadPersonasDir)) {
  if (file.endsWith(".jpg")) {
    const slug = file.replace(".jpg", "");
    if (!isAllowedPersonaImageId(slug)) continue;
    customPersonaImagesVersions[slug] = Date.now();
  }
}

const uploadTagsDir = path.join(__dirname, "../data/uploads_tags");
if (!fs.existsSync(uploadTagsDir)) {
  fs.mkdirSync(uploadTagsDir, { recursive: true });
}
for (const file of fs.readdirSync(uploadTagsDir)) {
  const m = file.match(/^(.+)\.(png|jpg|webp)$/i);
  if (!m) continue;
  const tagId = m[1]!;
  if (!isAllowedTagImageId(tagId)) continue;
  customTagImagesVersions[tagId] = Date.now();
}

app.use("/uploads", express.static(uploadDir));
app.use("/uploads_eras", express.static(uploadErasDir));
app.use("/uploads_buffs", express.static(uploadBuffsDir));
app.use("/uploads_personas", express.static(uploadPersonasDir));

const upload = createImageUpload();
const badgeUpload = createBadgeImageUpload();

function acceptUploadedJpeg(
  req: express.Request,
  res: express.Response,
  id: string,
  dir: string
): boolean {
  const file = req.file;
  if (!file) {
    res.status(400).json({ error: "Missing image file" });
    return false;
  }
  if (!isJpegBuffer(file.buffer)) {
    res.status(400).json({ error: "Invalid JPEG" });
    return false;
  }
  if (!writeUploadedJpeg(dir, id, file.buffer)) {
    res.status(400).json({ error: "Invalid id" });
    return false;
  }
  return true;
}

app.post("/api/upload-image", uploadLimit, requireAdminToken, upload.single("image"), (req, res) => {
  const numId = isAllowedProjectImageId(req.body.id);
  if (numId == null) return res.status(400).json({ error: "Invalid id" });
  if (!acceptUploadedJpeg(req, res, String(numId), uploadDir)) return;

  customImagesVersions[numId] = Date.now();
  io.emit("syncProjectImages", customImagesVersions);
  res.json({ success: true, timestamp: customImagesVersions[numId] });
});

app.post("/api/upload-era-image", uploadLimit, requireAdminToken, upload.single("image"), (req, res) => {
  const { id } = req.body;
  if (!isAllowedEraImageId(id)) return res.status(400).json({ error: "Invalid id" });
  if (!acceptUploadedJpeg(req, res, id, uploadErasDir)) return;

  customEraImagesVersions[id] = Date.now();
  io.emit("syncEraImages", customEraImagesVersions);
  res.json({ success: true, timestamp: customEraImagesVersions[id] });
});

app.post("/api/upload-buff-image", uploadLimit, requireAdminToken, upload.single("image"), (req, res) => {
  const { id } = req.body;
  if (!id || typeof id !== "string") return res.status(400).json({ error: "Missing id" });
  if (!isAllowedBuffImageId(id)) return res.status(400).json({ error: "Invalid buff card id" });
  if (!acceptUploadedJpeg(req, res, id, uploadBuffsDir)) return;

  customBuffImagesVersions[id] = Date.now();
  io.emit("syncBuffImages", customBuffImagesVersions);
  res.json({ success: true, timestamp: customBuffImagesVersions[id] });
});

app.post("/api/delete-buff-image", express.json(), requireAdminToken, (req, res) => {
  const { id } = req.body;
  if (!id || typeof id !== "string") return res.status(400).json({ error: "Missing id" });
  if (!isAllowedBuffImageId(id)) return res.status(400).json({ error: "Invalid buff card id" });

  deleteUploadedJpeg(uploadBuffsDir, id);
  customBuffImagesVersions[id] = 0;
  io.emit("syncBuffImages", customBuffImagesVersions);
  res.json({ success: true, timestamp: 0 });
});

app.post("/api/upload-persona-image", uploadLimit, requireAdminToken, upload.single("image"), (req, res) => {
  const { id } = req.body;
  if (!id || typeof id !== "string") return res.status(400).json({ error: "Missing id" });
  if (!isAllowedPersonaImageId(id)) return res.status(400).json({ error: "Invalid persona slug" });
  if (!acceptUploadedJpeg(req, res, id, uploadPersonasDir)) return;

  customPersonaImagesVersions[id] = Date.now();
  io.emit("syncPersonaImages", customPersonaImagesVersions);
  res.json({ success: true, timestamp: customPersonaImagesVersions[id] });
});

app.post("/api/delete-persona-image", express.json(), requireAdminToken, (req, res) => {
  const { id } = req.body;
  if (!id || typeof id !== "string") return res.status(400).json({ error: "Missing id" });
  if (!isAllowedPersonaImageId(id)) return res.status(400).json({ error: "Invalid persona slug" });

  deleteUploadedJpeg(uploadPersonasDir, id);
  customPersonaImagesVersions[id] = 0;
  io.emit("syncPersonaImages", customPersonaImagesVersions);
  res.json({ success: true, timestamp: 0 });
});

app.get("/api/tag-images", (_req, res) => {
  res.json({ versions: customTagImagesVersions });
});

app.get("/api/tag-images/:tagId", (req, res) => {
  const tagId = String(req.params.tagId ?? "").trim();
  if (!isAllowedTagImageId(tagId)) {
    res.status(404).end();
    return;
  }
  const found = resolveUploadedBadgeImage(uploadTagsDir, tagId);
  if (!found) {
    res.status(404).end();
    return;
  }
  res.setHeader("Content-Type", found.contentType);
  res.setHeader("Cache-Control", "public, max-age=3600");
  res.sendFile(found.filePath);
});

app.post("/api/upload-tag-image", uploadLimit, requireAdminToken, badgeUpload.single("image"), (req, res) => {
  const { id } = req.body;
  if (!id || typeof id !== "string") return res.status(400).json({ error: "Missing id" });
  if (!isAllowedTagImageId(id)) return res.status(400).json({ error: "Invalid tag id" });
  if (!req.file?.buffer) return res.status(400).json({ error: "No file uploaded" });
  const ext = detectBadgeImageExt(req.file.buffer);
  if (!ext) {
    return res.status(400).json({ error: "请上传有效的 PNG、JPEG 或 WebP 图片文件" });
  }
  writeUploadedBadgeImage(uploadTagsDir, id, req.file.buffer, ext);
  customTagImagesVersions[id] = Date.now();
  io.emit("syncTagImages", customTagImagesVersions);
  res.json({ success: true, timestamp: customTagImagesVersions[id] });
});

app.post("/api/delete-tag-image", express.json(), requireAdminToken, (req, res) => {
  const { id } = req.body;
  if (!id || typeof id !== "string") return res.status(400).json({ error: "Missing id" });
  if (!isAllowedTagImageId(id)) return res.status(400).json({ error: "Invalid tag id" });

  deleteUploadedBadgeImage(uploadTagsDir, id);
  customTagImagesVersions[id] = 0;
  io.emit("syncTagImages", customTagImagesVersions);
  res.json({ success: true, timestamp: 0 });
});

app.post("/api/delete-image", express.json(), requireAdminToken, (req, res) => {
  const numId = isAllowedProjectImageId(req.body.id);
  if (numId == null) return res.status(400).json({ error: "Invalid id" });

  deleteUploadedJpeg(uploadDir, String(numId));
  customImagesVersions[numId] = 0;
  io.emit("syncProjectImages", customImagesVersions);
  res.json({ success: true, timestamp: 0 });
});

app.post("/api/delete-era-image", express.json(), requireAdminToken, (req, res) => {
  const { id } = req.body;
  if (!isAllowedEraImageId(id)) return res.status(400).json({ error: "Invalid id" });

  deleteUploadedJpeg(uploadErasDir, id);
  customEraImagesVersions[id] = 0;
  io.emit("syncEraImages", customEraImagesVersions);
  res.json({ success: true, timestamp: 0 });
});
app.get("/api/community-leaderboard", (_req, res) => {
  res.json({ entries: getPublicCommunityLeaderboard() });
});

// --- 玩家评价（公开、匿名）与局中问题反馈（私密直达后台） ---
const FEEDBACK_DUPLICATE_WINDOW_MS = 5 * 60_000;
const recentFeedbackPosts = new Map<string, number>();
const ISSUE_DUPLICATE_WINDOW_MS = 2 * 60_000;
const recentIssuePosts = new Map<string, number>();

app.get("/api/feedback", feedbackGetLimit, (req, res) => {
  res.json(
    listPublicFeedback({
      offset: parseInt(String(req.query.offset ?? "0"), 10),
      limit: parseInt(String(req.query.limit ?? "20"), 10),
      sort: req.query.sort,
      rating: req.query.rating,
      tag: req.query.tag,
      withContent: req.query.withContent,
      verifiedOnly: req.query.verifiedOnly,
      voterId: req.query.voterId,
    })
  );
});

app.post("/api/feedback", express.json({ limit: "8kb" }), feedbackPostLimit, (req, res) => {
  const body = req.body ?? {};
  const rawContent = typeof body?.content === "string" ? body.content.trim() : "";
  const ip = req.ip ?? "unknown";
  const now = Date.now();
  for (const [key, at] of recentFeedbackPosts) {
    if (now - at >= FEEDBACK_DUPLICATE_WINDOW_MS) recentFeedbackPosts.delete(key);
  }
  const dedupeKey = `${ip}\u0000${String(body?.rating ?? "")}\u0000${rawContent}`;
  const lastAt = recentFeedbackPosts.get(dedupeKey);
  if (lastAt != null && now - lastAt < FEEDBACK_DUPLICATE_WINDOW_MS) {
    res.status(409).json({ error: "请勿重复提交相同内容" });
    return;
  }

  const account = verifyPlayerToken(extractBearerToken(req));
  const result = addFeedback(body, { authorAccountId: account?.id });
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  recentFeedbackPosts.set(dedupeKey, now);
  res.status(201).json({
    item: toPublicFeedbackEntry(result.entry),
    summary: result.summary,
    stats: result.stats,
    editToken: result.editToken,
  });
});

app.patch("/api/feedback/:id", express.json({ limit: "8kb" }), feedbackEditLimit, (req, res) => {
  const id = String(req.params.id ?? "").trim();
  const body = (req.body ?? {}) as Record<string, unknown>;
  if (!id) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const result = updateOwnFeedback(id, body.editToken, body);
  if (!result.ok) {
    res.status(result.statusCode).json({ error: result.error });
    return;
  }
  res.json({
    item: toPublicFeedbackEntry(result.entry),
    summary: result.summary,
    stats: result.stats,
  });
});

app.post("/api/feedback/:id/helpful", express.json({ limit: "2kb" }), feedbackVoteLimit, (req, res) => {
  const id = String(req.params.id ?? "").trim();
  if (!id) {
    res.status(400).json({ error: "Invalid id" });
    return;
  }
  const body = (req.body ?? {}) as Record<string, unknown>;
  const rawVoter = typeof body.voterId === "string" && body.voterId.trim() ? body.voterId : `ip_${req.ip ?? "unknown"}`;
  const result = toggleFeedbackHelpful(id, rawVoter);
  if (!result.ok) {
    res.status(result.statusCode).json({ error: result.error });
    return;
  }
  res.json({ ok: true, helpfulCount: result.helpfulCount, voted: result.voted });
});

app.post("/api/issue-feedback", express.json({ limit: "8kb" }), issuePostLimit, (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const rawCategory = typeof body.category === "string" ? body.category.trim() : "";
  const rawContent = typeof body.content === "string" ? body.content.trim() : "";
  const ip = req.ip ?? "unknown";
  const now = Date.now();
  for (const [key, at] of recentIssuePosts) {
    if (now - at >= ISSUE_DUPLICATE_WINDOW_MS) recentIssuePosts.delete(key);
  }
  const dedupeKey = `${ip}\u0000${rawCategory}\u0000${rawContent}`;
  const lastAt = recentIssuePosts.get(dedupeKey);
  if (lastAt != null && now - lastAt < ISSUE_DUPLICATE_WINDOW_MS) {
    res.status(409).json({ error: "这条反馈刚刚已收到，无需重复发送" });
    return;
  }

  const result = addIssueFeedback(body);
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  recentIssuePosts.set(dedupeKey, now);
  res.status(201).json({ ok: true, id: result.entry.id });
});

app.get("/api/admin/feedback", requireAdminToken, (req, res) => {
  const status = String(req.query.status ?? "all");
  if (status !== "visible" && status !== "hidden" && status !== "all") {
    res.status(400).json({ error: "Invalid status" });
    return;
  }
  const result = listAdminFeedback({
    status: status as FeedbackStatus | "all",
    rating: req.query.rating,
    source: req.query.source,
    tag: req.query.tag,
    q: req.query.q,
    pinnedOnly: req.query.pinnedOnly,
    offset: parseInt(String(req.query.offset ?? "0"), 10),
    limit: parseInt(String(req.query.limit ?? "50"), 10),
  });
  res.json({
    ...result,
    openIssueCount: getIssueCounts().open,
  });
});

app.get("/api/admin/feedback/export", exportLimit, requireAdminToken, async (req, res) => {
  const status = String(req.query.status ?? "all");
  if (status !== "visible" && status !== "hidden" && status !== "all") {
    res.status(400).json({ error: "Invalid status" });
    return;
  }
  const items = getAdminFeedbackForExport({
    status: status as FeedbackStatus | "all",
    rating: req.query.rating,
    source: req.query.source,
    tag: req.query.tag,
    q: req.query.q,
    pinnedOnly: req.query.pinnedOnly,
  });
  const buf = await buildFeedbackWorkbook(items);
  res.setHeader(
    "Content-Type",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  );
  res.setHeader("Content-Disposition", contentDispositionAttachment("player_reviews.xlsx"));
  res.send(buf);
});

app.post(
  "/api/admin/feedback/:id/status",
  express.json(),
  requireAdminToken,
  (req, res) => {
    const id = String(req.params.id ?? "").trim();
    const status = req.body?.status;
    if (status !== "visible" && status !== "hidden") {
      res.status(400).json({ error: "Invalid status" });
      return;
    }
    if (!id || !setFeedbackStatus(id, status)) {
      res.status(404).json({ error: "Feedback not found" });
      return;
    }
    res.json({ ok: true });
  }
);

app.post(
  "/api/admin/feedback/:id/pin",
  express.json(),
  requireAdminToken,
  (req, res) => {
    const id = String(req.params.id ?? "").trim();
    const pinned = req.body?.pinned;
    if (typeof pinned !== "boolean") {
      res.status(400).json({ error: "Invalid pinned value" });
      return;
    }
    if (!id || !setFeedbackPinned(id, pinned)) {
      res.status(404).json({ error: "Feedback not found" });
      return;
    }
    res.json({ ok: true, pinned });
  }
);

app.post(
  "/api/admin/feedback/:id/reply",
  express.json({ limit: "8kb" }),
  requireAdminToken,
  (req, res) => {
    const id = String(req.params.id ?? "").trim();
    if (!id) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    const result = setFeedbackReply(id, req.body?.content);
    if (!result.ok) {
      res.status(404).json({ error: "Feedback not found" });
      return;
    }
    let notifiedAuthor = false;
    const shouldNotify = req.body?.notifyAuthor !== false;
    if (result.officialReply && result.authorAccountId && shouldNotify) {
      const authorAcc = getPublicPlayerAccount(result.authorAccountId);
      if (authorAcc) {
        const notifyRes = upsertFeedbackReplyNotification({
          feedbackId: id,
          targetAccountId: authorAcc.id,
          targetAccountLabel: `${authorAcc.nickname} (@${authorAcc.username})`,
          replyContent: result.officialReply.content,
          originalSnippet: result.feedbackSnippet,
        });
        if (notifyRes.ok) {
          notifiedAuthor = true;
          broadcastOfficialMessages(io, {
            scope: "account",
            accountId: authorAcc.id,
          });
        }
      }
    }
    res.json({
      ok: true,
      officialReply: result.officialReply ?? null,
      notifiedAuthor,
    });
  }
);

app.delete("/api/admin/feedback/:id", requireAdminToken, (req, res) => {
  const id = String(req.params.id ?? "").trim();
  if (!id || !deleteFeedback(id)) {
    res.status(404).json({ error: "Feedback not found" });
    return;
  }
  res.json({ ok: true });
});

app.get("/api/admin/issues", requireAdminToken, (req, res) => {
  const status = String(req.query.status ?? "all");
  if (status !== "open" && status !== "resolved" && status !== "all") {
    res.status(400).json({ error: "Invalid status" });
    return;
  }
  res.json(
    listAdminIssues({
      status: status as IssueStatus | "all",
      category: req.query.category,
      q: req.query.q,
      offset: parseInt(String(req.query.offset ?? "0"), 10),
      limit: parseInt(String(req.query.limit ?? "50"), 10),
    })
  );
});

app.get("/api/admin/issues/export", exportLimit, requireAdminToken, async (req, res) => {
  const status = String(req.query.status ?? "all");
  if (status !== "open" && status !== "resolved" && status !== "all") {
    res.status(400).json({ error: "Invalid status" });
    return;
  }
  const items = getAdminIssuesForExport({
    status: status as IssueStatus | "all",
    category: req.query.category,
    q: req.query.q,
  });
  const buf = await buildIssuesWorkbook(items);
  res.setHeader(
    "Content-Type",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  );
  res.setHeader("Content-Disposition", contentDispositionAttachment("issue_feedback.xlsx"));
  res.send(buf);
});

app.post(
  "/api/admin/issues/:id/status",
  express.json({ limit: "4kb" }),
  requireAdminToken,
  (req, res) => {
    const id = String(req.params.id ?? "").trim();
    const status = req.body?.status;
    if (status !== "open" && status !== "resolved") {
      res.status(400).json({ error: "Invalid status" });
      return;
    }
    const result = setIssueStatus(id, status, req.body?.adminNote);
    if (!result.ok) {
      res.status(404).json({ error: "Issue not found" });
      return;
    }
    res.json({ ok: true, entry: result.entry });
  }
);

app.delete("/api/admin/issues/:id", requireAdminToken, (req, res) => {
  const id = String(req.params.id ?? "").trim();
  if (!id || !deleteIssueFeedback(id)) {
    res.status(404).json({ error: "Issue not found" });
    return;
  }
  res.json({ ok: true });
});

// --- 官方消息系统（全服 / 房间 / 个人通知与双向反馈） ---
function timingSafeTokenMatch(expected: string | undefined, provided: string | undefined): boolean {
  if (!expected || !provided) return false;
  const a = Buffer.from(expected, "utf-8");
  const b = Buffer.from(provided, "utf-8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function resolveHttpOfficialViewer(req: express.Request): OfficialMessageViewerContext {
  const account = verifyPlayerToken(extractBearerToken(req));
  const rawVisitor =
    typeof req.headers["x-visitor-id"] === "string"
      ? req.headers["x-visitor-id"].trim()
      : typeof req.query.viewerId === "string"
        ? req.query.viewerId.trim()
        : typeof (req.body as Record<string, unknown> | undefined)?.viewerId === "string"
          ? String((req.body as Record<string, unknown>).viewerId).trim()
          : "";
  const fallbackIpKey = `ip_${crypto
    .createHash("sha256")
    .update(req.ip ?? "unknown")
    .digest("hex")
    .slice(0, 16)}`;
  const rawViewerKey = account
    ? `acc:${account.id}`
    : `vis:${rawVisitor || fallbackIpKey}`;
  const viewerKey = sanitizeViewerKey(rawViewerKey) ?? `vis:${fallbackIpKey}`;

  const rawRoomId =
    typeof req.query.roomId === "string"
      ? req.query.roomId.trim()
      : typeof (req.body as Record<string, unknown> | undefined)?.roomId === "string"
        ? String((req.body as Record<string, unknown>).roomId).trim()
        : "";
  const rawPlayerId =
    typeof req.query.playerId === "string"
      ? req.query.playerId.trim()
      : typeof (req.body as Record<string, unknown> | undefined)?.playerId === "string"
        ? String((req.body as Record<string, unknown>).playerId).trim()
        : "";
  const reconnectToken =
    typeof req.headers["x-reconnect-token"] === "string"
      ? req.headers["x-reconnect-token"].trim()
      : undefined;

  let verifiedRoomId: string | undefined;
  let verifiedPlayerId: string | undefined;
  if (rawRoomId && rooms[rawRoomId]) {
    const game = rooms[rawRoomId];
    const matchedPlayer = game.players.find((p) => {
      if (rawPlayerId && p.id !== rawPlayerId) return false;
      if (account && p.accountId === account.id) return true;
      if (reconnectToken && timingSafeTokenMatch(p.reconnectToken, reconnectToken)) return true;
      return false;
    });
    if (matchedPlayer) {
      verifiedRoomId = rawRoomId;
      verifiedPlayerId = matchedPlayer.id;
    }
  }

  return {
    viewerKey,
    ...(account ? { accountId: account.id } : {}),
    ...(verifiedRoomId ? { roomId: verifiedRoomId } : {}),
    ...(verifiedPlayerId ? { playerId: verifiedPlayerId } : {}),
  };
}

app.get("/api/official-messages", playerApiLimit, (req, res) => {
  const viewer = resolveHttpOfficialViewer(req);
  res.json({
    messages: listMessagesForViewer(viewer),
    serverNow: Date.now(),
  });
});

app.post(
  "/api/official-messages/read",
  express.json({ limit: "8kb" }),
  playerApiLimit,
  (req, res) => {
    const viewer = resolveHttpOfficialViewer(req);
    const result = markMessagesRead(req.body?.ids, viewer);
    if (result.changed) {
      notifyAdminsOfficialMessagesChanged(io);
    }
    res.json({ ok: true, markedIds: result.markedIds });
  }
);

app.post(
  "/api/official-messages/:id/react",
  express.json({ limit: "4kb" }),
  playerApiLimit,
  (req, res) => {
    const id = String(req.params.id ?? "").trim();
    if (!id) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    const viewer = resolveHttpOfficialViewer(req);
    const result = toggleMessageReaction(id, req.body?.reaction, viewer);
    if (!result.ok) {
      res.status(result.statusCode).json({ error: result.error });
      return;
    }
    if (result.changed) {
      notifyAdminsOfficialMessagesChanged(io);
    }
    res.json({ ok: true, item: result.item });
  }
);

app.get("/api/admin/official-messages", requireAdminToken, (req, res) => {
  const result = listMessagesForAdmin({
    scope: req.query.scope,
    status: req.query.status,
    roomId: req.query.roomId,
    q: req.query.q,
    offset: req.query.offset,
    limit: req.query.limit,
  });
  res.json(result);
});

app.post(
  "/api/admin/official-messages",
  express.json({ limit: "16kb" }),
  requireAdminToken,
  (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const payload: Record<string, unknown> = { ...body };

    if (body.scope === "room") {
      const roomId = typeof body.targetRoomId === "string" ? body.targetRoomId.trim() : "";
      const targetGame = roomId ? rooms[roomId] : undefined;
      if (!targetGame || targetGame.isLabExperiment) {
        res.status(400).json({ error: "目标房间不存在或已解散" });
        return;
      }
      payload.targetRoomId = roomId;
      const targetPlayerId =
        typeof body.targetPlayerId === "string" ? body.targetPlayerId.trim() : "";
      if (targetPlayerId) {
        const targetPlayer = targetGame.players.find((p) => p.id === targetPlayerId);
        if (!targetPlayer) {
          res.status(400).json({ error: "目标玩家已离开该房间" });
          return;
        }
        payload.targetPlayerId = targetPlayer.id;
        payload.targetPlayerName = targetPlayer.name;
      } else {
        delete payload.targetPlayerId;
        delete payload.targetPlayerName;
      }
    } else if (body.scope === "account") {
      const accountId =
        typeof body.targetAccountId === "string" ? body.targetAccountId.trim() : "";
      const acc = accountId ? getPublicPlayerAccount(accountId) : null;
      if (!acc) {
        res.status(400).json({ error: "目标玩家账号不存在" });
        return;
      }
      payload.targetAccountId = acc.id;
      payload.targetAccountLabel = `${acc.nickname} (@${acc.username})`;
    }

    const created = createOfficialMessage(payload);
    if (!created.ok) {
      res.status(400).json({ error: created.error });
      return;
    }
    broadcastOfficialMessages(io, {
      scope: created.entry.scope,
      roomId: created.entry.targetRoomId,
      accountId: created.entry.targetAccountId,
    });
    res.status(201).json({ ok: true, item: toAdminView(created.entry) });
  }
);

app.patch(
  "/api/admin/official-messages/:id",
  express.json({ limit: "16kb" }),
  requireAdminToken,
  (req, res) => {
    const id = String(req.params.id ?? "").trim();
    if (!id) {
      res.status(400).json({ error: "Invalid id" });
      return;
    }
    const updated = updateOfficialMessage(id, req.body);
    if (!updated.ok) {
      res.status(updated.statusCode).json({ error: updated.error });
      return;
    }
    broadcastOfficialMessages(io, {
      scope: updated.entry.scope,
      roomId: updated.entry.targetRoomId,
      accountId: updated.entry.targetAccountId,
    });
    res.json({ ok: true, item: toAdminView(updated.entry) });
  }
);

app.post("/api/admin/official-messages/:id/revoke", requireAdminToken, (req, res) => {
  const id = String(req.params.id ?? "").trim();
  const revoked = revokeOfficialMessage(id);
  if (!revoked.ok) {
    res.status(404).json({ error: "消息不存在" });
    return;
  }
  broadcastOfficialMessages(io, {
    scope: revoked.entry.scope,
    roomId: revoked.entry.targetRoomId,
    accountId: revoked.entry.targetAccountId,
  });
  res.json({ ok: true, item: toAdminView(revoked.entry) });
});

app.delete("/api/admin/official-messages/:id", requireAdminToken, (req, res) => {
  const id = String(req.params.id ?? "").trim();
  const existing = getOfficialMessageById(id);
  if (!existing || !deleteOfficialMessage(id)) {
    res.status(404).json({ error: "消息不存在" });
    return;
  }
  broadcastOfficialMessages(io, {
    scope: existing.scope,
    roomId: existing.targetRoomId,
    accountId: existing.targetAccountId,
  });
  res.json({ ok: true });
});

// --- 规则助手智能体（内嵌自 郑先隽-PBL/GameInstruction，功能与原智能体一致） ---
// 代码开关：server/.env 中 RULE_AGENT_ENABLED=false 时，入口与接口整体关闭
app.get("/api/rule-agent/health", (_req, res) => {
  res.json({
    configured: isRuleAgentConfigured(),
    enabled: isRuleAgentEnabled(),
    suggestedQuestions: getTopStarterQuestions(3),
  });
});

const ruleAgentLimit = ipLimit(120, 60_000, "rule-agent");
app.post("/api/rule-agent/chat", express.json({ limit: "64kb" }), ruleAgentLimit, async (req, res) => {
  if (!isRuleAgentEnabled()) {
    res.status(404).json({ error: "规则助手未开启" });
    return;
  }
  const question = typeof req.body?.question === "string" ? req.body.question.trim() : "";
  if (!question) {
    res.status(400).json({ error: "缺少问题内容" });
    return;
  }
  if (question.length > 500) {
    res.status(400).json({ error: "问题过长（最多 500 字）" });
    return;
  }
  const rawHistory = Array.isArray(req.body?.history) ? req.body.history : [];
  const history: ChatTurn[] = [];
  for (const item of rawHistory) {
    if (history.length >= 40) break;
    const role = item?.role;
    const content = typeof item?.content === "string" ? item.content : "";
    if ((role === "user" || role === "assistant") && content) {
      history.push({ role, content: content.slice(0, 4000) });
    }
  }
  try {
    const result = await runRuleAgentTurn(history, question);
    res.json(result);
  } catch (err) {
    console.error("[ruleAgent] 对话失败：", err);
    res.status(500).json({ error: "讲解员暂时无法回答，请稍后再试" });
  }
});

// --- 玩家账密与个人历史场次 ---
app.post("/api/player/register", express.json({ limit: "8kb" }), playerAuthLimit, (req, res) => {
  const result = registerPlayerAccount({
    username: req.body?.username,
    password: req.body?.password,
    nickname: req.body?.nickname,
  });
  if (!result.ok) {
    res.status(result.status).json({ error: result.message });
    return;
  }
  res.json({ account: result.account, token: result.token });
});

app.post("/api/player/login", express.json({ limit: "8kb" }), playerAuthLimit, (req, res) => {
  const result = loginPlayerAccount({
    username: req.body?.username,
    password: req.body?.password,
  });
  if (!result.ok) {
    res.status(result.status).json({ error: result.message });
    return;
  }
  res.json({ account: result.account, token: result.token });
});

app.get("/api/player/me", playerApiLimit, requirePlayerAuth, (req, res) => {
  const account = (req as express.Request & { playerAccount: NonNullable<ReturnType<typeof verifyPlayerToken>> }).playerAccount;
  res.json({ account, stats: getAccountMatchStats(account.id) });
});

app.patch("/api/player/equipped-tag", express.json({ limit: "4kb" }), playerApiLimit, requirePlayerAuth, (req, res) => {
  const account = (req as express.Request & { playerAccount: NonNullable<ReturnType<typeof verifyPlayerToken>> }).playerAccount;
  const result = setAccountEquippedTag(account.id, req.body?.tagId);
  if (!result.ok) {
    res.status(result.status).json({ error: result.message });
    return;
  }
  for (const game of Object.values(rooms)) {
    let touched = false;
    for (const p of game.players) {
      if (p.accountId === account.id) {
        p.equippedTag = result.account.equippedTag;
        touched = true;
      }
    }
    if (touched) broadcastUpdate(io, game);
  }
  broadcastOnlinePlayers(io);
  res.json({ account: result.account });
});

app.patch("/api/player/privacy", express.json({ limit: "4kb" }), playerApiLimit, requirePlayerAuth, (req, res) => {
  const account = (req as express.Request & { playerAccount: NonNullable<ReturnType<typeof verifyPlayerToken>> }).playerAccount;
  const result = setAccountOnlineDiscoverable(account.id, req.body?.onlineDiscoverable);
  if (!result.ok) {
    res.status(result.status).json({ error: result.message });
    return;
  }
  broadcastOnlinePlayers(io);
  res.json({ account: result.account });
});

app.patch("/api/player/profile", express.json({ limit: "4kb" }), playerApiLimit, requirePlayerAuth, (req, res) => {
  const account = (req as express.Request & { playerAccount: NonNullable<ReturnType<typeof verifyPlayerToken>> }).playerAccount;
  const result = updatePlayerNickname(account.id, req.body?.nickname);
  if (!result.ok) {
    res.status(result.status).json({ error: result.message });
    return;
  }
  broadcastOnlinePlayers(io);
  res.json({ account: result.account });
});

app.post("/api/player/change-password", express.json({ limit: "8kb" }), playerApiLimit, requirePlayerAuth, (req, res) => {
  const account = (req as express.Request & { playerAccount: NonNullable<ReturnType<typeof verifyPlayerToken>> }).playerAccount;
  const result = changePlayerPassword(account.id, req.body?.currentPassword, req.body?.newPassword);
  if (!result.ok) {
    res.status(result.status).json({ error: result.message });
    return;
  }
  invalidateAccountPresence(io, account.id);
  res.json({ account: result.account, token: result.token });
});

app.get("/api/player/sessions", playerApiLimit, requirePlayerAuth, (req, res) => {
  const account = (req as express.Request & { playerAccount: NonNullable<ReturnType<typeof verifyPlayerToken>> }).playerAccount;
  const items = listSessionsForAccount(account.id);
  res.json({ items });
});

app.get("/api/player/sessions/:sessionId/replay", playerApiLimit, requirePlayerAuth, (req, res) => {
  const account = (req as express.Request & { playerAccount: NonNullable<ReturnType<typeof verifyPlayerToken>> }).playerAccount;
  const sessionId = String(req.params.sessionId ?? "").trim();
  if (!sessionId) {
    res.status(400).json({ error: "缺少场次编号" });
    return;
  }
  const membership = sessionIncludesAccount(sessionId, account.id);
  if (!membership.included) {
    res.status(403).json({ error: "仅可查看自己参与的对局复盘" });
    return;
  }
  const detail = getSessionById(sessionId);
  const snapshot = getSessionSnapshot(sessionId);
  if (!detail || !snapshot) {
    res.status(404).json({ error: "该场次暂无完整复盘记录" });
    return;
  }
  const fullReplay = buildProductSessionReplay(snapshot, {
    sessionId: detail.sessionId,
    communityName: detail.communityName,
    communityWealth: detail.communityWealth,
    completedAt: detail.completedAt,
    eraTheme: detail.eraTheme,
  });
  const replay = filterReplayForPerspective(fullReplay, {
    role: "player",
    viewerPlayerId: membership.myPlayerId ?? "",
    revealMode: "werewolf",
  });
  res.json({
    replay,
    myPlayerId: membership.myPlayerId ?? null,
    myNameInGame: membership.myNameInGame ?? account.nickname,
  });
});

app.get("/api/admin/player-accounts", requireAdminToken, (req, res) => {
  const q = typeof req.query.q === "string" ? req.query.q : "";
  const counts = countSessionsByAccount();
  const items = listPlayerAccountsForAdmin(q).map((acc) => ({
    ...acc,
    gamesPlayed: counts.get(acc.id) ?? 0,
  }));
  res.json({ items });
});

app.post("/api/admin/player-accounts/:accountId/reset-password", express.json({ limit: "4kb" }), requireAdminToken, (req, res) => {
  const accountId = String(req.params.accountId ?? "").trim();
  if (!accountId) {
    res.status(400).json({ error: "缺少账号 ID" });
    return;
  }
  const result = adminResetPlayerPassword(accountId, req.body?.newPassword);
  if (!result.ok) {
    res.status(result.status).json({ error: result.message });
    return;
  }
  invalidateAccountPresence(io, accountId);
  res.json({ ok: true, account: result.account });
});

app.get("/api/admin/user-stats", requireAdminToken, (_req, res) => {
  const now = Date.now();
  const dayMs = 24 * 60 * 60 * 1000;
  const todayStart = new Date(now);
  todayStart.setHours(0, 0, 0, 0);
  const counts = countSessionsByAccount();
  const accounts = listPlayerAccountsForAdmin("");
  const gamesOf = (id: string) => counts.get(id) ?? 0;
  const playedAccounts = accounts.filter((a) => gamesOf(a.id) > 0);
  res.json({
    generatedAt: now,
    visitors: getVisitorSummary(now),
    accounts: {
      total: accounts.length,
      newToday: accounts.filter((a) => a.createdAt >= todayStart.getTime()).length,
      new7d: accounts.filter((a) => a.createdAt >= now - 7 * dayMs).length,
      active7d: accounts.filter((a) => a.lastLoginAt >= now - 7 * dayMs).length,
      played: playedAccounts.length,
      repeatPlayers: playedAccounts.filter((a) => gamesOf(a.id) >= 2).length,
      neverPlayed: accounts.length - playedAccounts.length,
    },
    games: getGameAggregates(now),
  });
});

app.get("/api/admin/sessions/stats", requireAdminToken, (_req, res) => {
  res.json(getSessionStats());
});

app.get("/api/admin/sessions", requireAdminToken, (req, res) => {
  const status = String(req.query.status ?? "active");
  const q = String(req.query.q ?? "");
  const sort = String(req.query.sort ?? "completedAt");
  const page = parseInt(String(req.query.page ?? "1"), 10);
  const pageSize = parseInt(String(req.query.pageSize ?? "20"), 10);
  const allowedStatus = ["active", "voided", "all"];
  const allowedSort = ["completedAt", "communityWealth"];
  if (!allowedStatus.includes(status)) {
    res.status(400).json({ error: "Invalid status" });
    return;
  }
  if (!allowedSort.includes(sort)) {
    res.status(400).json({ error: "Invalid sort" });
    return;
  }
  res.json(
    listSessions({
      status: status as "active" | "voided" | "all",
      q,
      sort: sort as "completedAt" | "communityWealth",
      page: Number.isFinite(page) ? page : 1,
      pageSize: Number.isFinite(pageSize) ? pageSize : 20,
    })
  );
});

app.get("/api/admin/sessions/:sessionId", requireAdminToken, (req, res) => {
  const sessionId = String(req.params.sessionId ?? "").trim();
  if (!sessionId) {
    res.status(400).json({ error: "Missing sessionId" });
    return;
  }
  const detail = getSessionById(sessionId);
  if (!detail) {
    res.status(404).json({ error: "Session not found" });
    return;
  }
  res.json(detail);
});

app.get("/api/admin/sessions/:sessionId/replay", requireAdminToken, (req, res) => {
  const sessionId = String(req.params.sessionId ?? "").trim();
  if (!sessionId) {
    res.status(400).json({ error: "Missing sessionId" });
    return;
  }
  const detail = getSessionById(sessionId);
  const snapshot = getSessionSnapshot(sessionId);
  if (!detail || !snapshot) {
    res.status(404).json({ error: "Replay snapshot not found for this session" });
    return;
  }
  res.json(
    buildProductSessionReplay(snapshot, {
      sessionId: detail.sessionId,
      communityName: detail.communityName,
      communityWealth: detail.communityWealth,
      completedAt: detail.completedAt,
      eraTheme: detail.eraTheme,
    })
  );
});

app.post("/api/admin/sessions/:sessionId/void", express.json(), requireAdminToken, (req, res) => {
  const sessionId = String(req.params.sessionId ?? "").trim();
  if (!sessionId) {
    res.status(400).json({ error: "Missing sessionId" });
    return;
  }
  const reason = typeof req.body?.reason === "string" ? req.body.reason : undefined;
  const updated = voidSession(sessionId, reason);
  if (!updated) {
    res.status(404).json({ error: "Session not found" });
    return;
  }
  const liveIo = getGameIo();
  if (liveIo) broadcastLeaderboardToAllRooms(liveIo);
  res.json({ success: true, session: updated });
});

app.get("/api/admin/sessions/:sessionId/export", exportLimit, requireAdminToken, async (req, res) => {
  const sessionId = String(req.params.sessionId ?? "").trim();
  const format = String(req.query.format ?? "json").toLowerCase();
  if (!sessionId) {
    res.status(400).json({ error: "Missing sessionId" });
    return;
  }
  const snapshot = getSessionSnapshot(sessionId);
  if (!snapshot) {
    res.status(404).json({ error: "Snapshot not found for this session" });
    return;
  }
  const base = safeExportBasename(snapshot.meta.roomId);
  const suffix = sessionId.slice(0, 8);

  if (format === "xlsx") {
    const buf = await buildSessionWorkbook(snapshot);
    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );
    res.setHeader(
      "Content-Disposition",
      contentDispositionAttachment(`${base}_${suffix}_session.xlsx`)
    );
    res.send(buf);
    return;
  }
  if (format === "json") {
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      contentDispositionAttachment(`${base}_${suffix}_session.json`)
    );
    res.send(JSON.stringify(snapshot, null, 2));
    return;
  }
  res.status(400).json({ error: "Invalid format (use json or xlsx)" });
});

app.get("/api/session-export", exportLimit, requireAdminToken, async (req, res) => {
  const roomId = String(req.query.roomId ?? "").trim();
  const format = String(req.query.format ?? "json").toLowerCase();
  if (!roomId) {
    res.status(400).json({ error: "Missing roomId" });
    return;
  }
  const game = rooms[roomId];
  if (!game) {
    res.status(404).json({ error: "Room not found" });
    return;
  }
  const base = safeExportBasename(roomId);
  if (game.isLabExperiment) {
    const labData = buildLabSessionExport(game);
    if (format === "xlsx") {
      const buf = await buildLabSessionWorkbook(labData);
      res.setHeader(
        "Content-Type",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      );
      res.setHeader("Content-Disposition", contentDispositionAttachment(`${base}_lab_session.xlsx`));
      res.send(buf);
      return;
    }
    if (format === "json") {
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Content-Disposition", contentDispositionAttachment(`${base}_lab_session.json`));
      res.send(JSON.stringify(labData, null, 2));
      return;
    }
    res.status(400).json({ error: "Invalid format (use json or xlsx)" });
    return;
  }
  const exportData = buildSessionExport(game);

  if (format === "xlsx") {
    const buf = await buildSessionWorkbook(exportData);
    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );
    res.setHeader("Content-Disposition", contentDispositionAttachment(`${base}_session.xlsx`));
    res.send(buf);
    return;
  }
  if (format === "json") {
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Content-Disposition", contentDispositionAttachment(`${base}_session.json`));
    res.send(JSON.stringify(exportData, null, 2));
    return;
  }
  res.status(400).json({ error: "Invalid format (use json or xlsx)" });
});

registerLabAdminRoutes(app);

app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
    res.status(413).json({ error: "文件过大，最大 5MB" });
    return;
  }
  if (err instanceof Error && err.message === "ONLY_JPEG") {
    res.status(400).json({ error: "仅支持 JPEG 图片" });
    return;
  }
  next(err);
});

// -----------------------

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: corsOrigins },
  pingTimeout: 60_000,
  connectionStateRecovery: {
    maxDisconnectionDuration: 120_000,
    skipMiddlewares: true,
  },
});

setGameIo(io);

const PORT = Number(process.env.PORT) || 3001;

io.on("connection", (socket) => {
  try {
    onSocketConnect(socket.id, socket.handshake.auth?.visitorId);
  } catch (err) {
    console.error("visitor stats connect failed:", err);
  }
  socket.on("disconnect", () => onSocketDisconnect(socket.id));
  registerSocketHandlers(io, socket);
});

/**
 * 全局 Tick
 */
const EMPTY_ROOM_TTL_MS = 30 * 60 * 1000;
const INVESTMENT_CLOCK_SYNC_MS = 15_000;
let lastRoomSweepAt = 0;
let lastOfficialMessageSweepAt = 0;
let lastDropoutSweepAt = 0;
const investmentClockSyncAt = new Map<string, number>();

setInterval(() => {
  const now = Date.now();
  Object.values(rooms).forEach((game) => {
    // 实验室房间由 labRunner 独立驱动，不走产品 AI/自动主持
    if (game.isLabExperiment) return;
    // 单个房间异常不能拖垮整个进程（所有房间都在内存里）
    try {
      if (handleActionTimeExpired(game)) {
        investmentClockSyncAt.delete(game.roomId);
        broadcastUpdate(io, game);
        return;
      }
      // AI 看门狗：严格模式下失败会暂停并通知管理端，不会偷偷降级本地策略
      if (ensureAiProgress(game, io)) {
        investmentClockSyncAt.delete(game.roomId);
        return;
      }
      // 系统自动主持：开局、阶段推进、拍卖落槌、彩票开奖、命名兜底
      if (ensureAutoHost(game, io)) {
        investmentClockSyncAt.delete(game.roomId);
        broadcastUpdate(io, game);
        return;
      }
      if (game.phase === "INVESTMENT" && game.investmentEndsAt != null) {
        const last = investmentClockSyncAt.get(game.roomId) ?? 0;
        if (now - last >= INVESTMENT_CLOCK_SYNC_MS) {
          investmentClockSyncAt.set(game.roomId, now);
          broadcastUpdate(io, game);
        }
      } else {
        investmentClockSyncAt.delete(game.roomId);
      }
    } catch (error) {
      console.error(
        `[tick] room ${game.roomId} phase ${game.phase} failed:`,
        error instanceof Error ? error.stack ?? error.message : error
      );
    }
  });
  sweepPresenceAndInvites(io, now);
  // 掉线处理（G 节）：连续离线 3 分钟开卡片，卡片到点出结果
  if (now - lastDropoutSweepAt >= 5_000) {
    lastDropoutSweepAt = now;
    for (const game of Object.values(rooms)) {
      if (game.isLabExperiment) continue;
      try {
        runDropoutSweep(io, game);
      } catch (error) {
        console.error(
          `[dropout] room ${game.roomId} sweep failed:`,
          error instanceof Error ? error.message : error
        );
      }
    }
  }
  if (now - lastOfficialMessageSweepAt >= 10_000) {
    lastOfficialMessageSweepAt = now;
    if (sweepExpiredOfficialMessages(now)) {
      broadcastOfficialMessages(io);
    }
    if (sweepExpiredRoomRecruitments(rooms, now)) {
      broadcastPublicRecruitRooms(io);
    }
  }
  if (now - lastRoomSweepAt < 60_000) return;
  lastRoomSweepAt = now;
  sweepRateLimits(60_000, now);
  let removedAnyRoom = false;
  let removedRecruitRoom = false;
  for (const [rid, game] of Object.entries(rooms)) {
    if (game.isLabExperiment) continue;
    // AI 不算「有人在线」；没有在线真人的房间按阶段 TTL 回收（讲解员在线也不回收）
    const hasOnlineHuman =
      game.players.some((p) => p.connected && !p.isAI) || game.guide?.connected === true;
    if (hasOnlineHuman) continue;
    const ttl =
      game.phase === "GAME_OVER"
        ? 10 * 60_000
        : game.phase === "ROOM_WAITING"
          ? EMPTY_ROOM_TTL_MS
          : 6 * 60 * 60_000;
    const lastActive = Math.max(
      game.roomCreatedAt ?? 0,
      game.lastActivityAt ?? 0,
      game.gamePausedAt ?? 0
    );
    if (now - lastActive > ttl) {
      if (game.recruitment) removedRecruitRoom = true;
      revokeRoomInvites(io, rid, "room_dissolved");
      revokeRoomScopedMessages(rid, now);
      delete rooms[rid];
      removedAnyRoom = true;
      forgetAiRoom(rid);
      resetAutoHostState(rid);
      investmentClockSyncAt.delete(rid);
      pruneAiRooms(new Set(Object.keys(rooms)));
      pruneAutoHostRooms(new Set(Object.keys(rooms)));
      console.log(`[room] removed idle room ${rid} (phase=${game.phase})`);
    }
  }
  if (removedAnyRoom) {
    broadcastOnlinePlayers(io);
  }
  if (removedRecruitRoom) {
    broadcastPublicRecruitRooms(io);
  }
}, 1000);

server.listen(PORT, () => {
  console.log(`✅ 光阴对弈新新新 Server running on port ${PORT}`);
  // 模型健康巡检：定时 ping 模型池，模型被下架/欠费时提前在日志和管理端暴露
  startModelHealthMonitor();
});
