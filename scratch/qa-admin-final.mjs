/**
 * 生产管理站点最终验证：复用测试房 RRCFA（不新建房间）。
 * 顺序：管理员登录/关键页 -> 管理员先进入房间 -> 玩家加入同房（验证实时玩家更新）
 *      -> 踢掉离线旧测试玩家 -> 玩家自助开局 -> 管理端实时观察 -> 响应式 -> 解散清理
 * 用法: $env:ADMIN_TOKEN='...'; $env:RID='RRCFA'; node scratch/qa-admin-final.mjs
 */
import puppeteer from "./node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const ADMIN_URL = "https://admin.guangyinduidu.com/";
const PLAYER_URL = "https://guangyinduidu.com/";
const TOKEN = process.env.ADMIN_TOKEN || "";
const RID = process.env.RID || "RRCFA";
const PLAYER_NAME = process.env.QA_PLAYER_NAME || "质检五号";
const TAG = "qa-final";
const HARD_TIMEOUT_MS = 8 * 60 * 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const startedAt = Date.now();
const log = (...a) => console.log(`[${((Date.now() - startedAt) / 1000).toFixed(1)}s]`, ...a);

const report = {
  adminLogin: { ok: false },
  pages: {},
  room: { roomId: RID, adminEntered: false, livePlayerJoinSeen: false, kickedOldPlayers: [], playerBecameOwner: false, playerStarted: false, adminSawLiveUpdate: false, phasesSeen: [] },
  responsive: {},
  consoleErrors: [], pageErrors: [], failedRequests: [], httpErrors: [], playerErrors: [], defects: [],
};

const ignoredHttp = (url) => /uploads_personas\//.test(url);

function attachDiagnostics(page, label) {
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      const text = msg.text();
      report.consoleErrors.push({ source: label, text });
      log(`[console error][${label}]`, text.slice(0, 200));
    }
  });
  page.on("pageerror", (err) => {
    report.pageErrors.push({ source: label, text: String(err?.message || err) });
    log(`[pageerror][${label}]`, String(err?.message || err).slice(0, 250));
  });
  page.on("requestfailed", (req) => {
    report.failedRequests.push({ source: label, url: req.url(), error: req.failure()?.errorText });
    log(`[requestfailed][${label}]`, req.url().slice(0, 150), req.failure()?.errorText);
  });
  page.on("response", (res) => {
    if (res.status() >= 400) {
      const url = res.url();
      report.httpErrors.push({ source: label, url, status: res.status(), ignoredAsKnownMissingAsset: ignoredHttp(url) });
      if (!ignoredHttp(url)) log(`[http ${res.status()}][${label}]`, url.slice(0, 150));
    }
  });
  page.on("dialog", async (d) => {
    log(`[dialog][${label}]`, d.type(), d.message().slice(0, 120));
    try { await d.accept(); } catch {}
  });
}

async function shot(page, name) {
  const path = `scratch/${TAG}-${name}.png`;
  await page.screenshot({ path, fullPage: false });
  log("截图", path);
  return path;
}

async function clickText(page, text, exact = false) {
  return page.evaluate((t, isExact) => {
    const b = [...document.querySelectorAll("button")].find((x) => {
      const s = (x.textContent || "").replace(/\s+/g, " ").trim();
      return isExact ? s === t : s.includes(t);
    });
    if (!b) return false;
    b.click();
    return true;
  }, text, exact);
}

async function waitText(page, text, timeout = 15000) {
  await page.waitForFunction((t) => document.body.innerText.includes(t), { timeout }, text);
}

async function measureLayout(page) {
  return page.evaluate(() => {
    const vw = window.innerWidth;
    const doc = document.documentElement;
    const buttons = [...document.querySelectorAll("button")].map((b) => {
      const r = b.getBoundingClientRect();
      return {
        text: (b.textContent || "").replace(/\s+/g, " ").trim().slice(0, 24),
        x: Math.round(r.x), right: Math.round(r.right), w: Math.round(r.width), h: Math.round(r.height),
        visible: r.width > 0 && r.height > 0 && getComputedStyle(b).visibility !== "hidden",
      };
    }).filter((b) => b.visible);
    return {
      vw,
      scrollWidth: doc.scrollWidth,
      horizontalOverflow: doc.scrollWidth > vw + 1,
      overflowButtons: buttons.filter((b) => b.right > vw + 1 || b.x < -1).slice(0, 12),
      buttonCount: buttons.length,
      bodySnippet: document.body.innerText.replace(/\s+/g, " ").slice(0, 250),
    };
  });
}

async function checkKeyButtons(page, labels) {
  const out = [];
  for (const label of labels) {
    out.push(await page.evaluate((t) => {
      const b = [...document.querySelectorAll("button")].find((x) =>
        (x.textContent || "").replace(/\s+/g, " ").trim().includes(t)
      );
      if (!b) return { label: t, found: false };
      b.scrollIntoView({ block: "center", inline: "nearest" });
      const r = b.getBoundingClientRect();
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return {
        label: t, found: true,
        rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), right: Math.round(r.right) },
        inViewportX: r.x >= -1 && r.right <= window.innerWidth + 1,
        hitSelf: !!hit && (hit === b || b.contains(hit)),
        disabled: b.disabled === true,
      };
    }, label));
  }
  return out;
}

async function adminPhase(page) {
  return page.evaluate(() => (document.body.innerText.match(/阶段:\s*([^\n·]+)/) || [])[1]?.trim() ?? null);
}

let browser, adminPage, playerPage;

async function main() {
  if (!TOKEN) throw new Error("缺少 ADMIN_TOKEN");
  browser = await puppeteer.launch({
    executablePath: CHROME, headless: "new",
    args: ["--no-sandbox", "--disable-gpu", "--window-size=1440,1000"],
    defaultViewport: { width: 1440, height: 1000 },
  });
  adminPage = await browser.newPage();
  attachDiagnostics(adminPage, "admin");

  // 1. 管理员登录
  await adminPage.goto(ADMIN_URL, { waitUntil: "domcontentloaded", timeout: 45000 });
  await adminPage.waitForSelector('input[type="password"]', { timeout: 30000 });
  await shot(adminPage, "login-1440x1000");
  await adminPage.type('input[type="password"]', TOKEN, { delay: 20 });
  await adminPage.click('button[type="submit"]');
  await adminPage.waitForFunction(() => {
    const t = document.body.innerText;
    return t.includes("当前活跃房间") || t.includes("密钥无效") || t.includes("验证超时");
  }, { timeout: 40000 });
  const afterLogin = await adminPage.evaluate(() => document.body.innerText);
  if (!afterLogin.includes("当前活跃房间")) throw new Error("管理员登录失败");
  report.adminLogin.ok = true;
  report.adminLogin.shot = await shot(adminPage, "rooms-1440x1000");
  report.pages.whiteScreen = await adminPage.evaluate(() => ({
    bodyTextLen: document.body.innerText.trim().length,
    rootChildren: document.querySelector("#root")?.children.length ?? 0,
  }));
  if (!afterLogin.includes(RID)) throw new Error(`测试房 ${RID} 不存在（未新建房间）`);
  report.pages.roomsList = {
    ok: true,
    layout: await measureLayout(adminPage),
    buttons: await checkKeyButtons(adminPage, ["历史场次", "图片资源管理", "退出登录"]),
    activeRooms: (afterLogin.match(/当前活跃房间 \((\d+)\)/) || [])[1] ?? null,
  };

  // 2. 历史场次
  if (!(await clickText(adminPage, "历史场次"))) throw new Error("找不到历史场次");
  await waitText(adminPage, "历史场次汇总", 20000);
  await sleep(1800);
  report.pages.sessions = {
    ok: true,
    bodySnippet: await adminPage.evaluate(() => document.body.innerText.replace(/\s+/g, " ").slice(0, 500)),
    layout: await measureLayout(adminPage),
    buttons: await checkKeyButtons(adminPage, ["返回控制台", "刷新"]),
    shot: await shot(adminPage, "sessions-1440x1000"),
  };
  if (!(await clickText(adminPage, "返回控制台"))) throw new Error("找不到返回控制台");
  await waitText(adminPage, "当前活跃房间");

  // 3. 图片资源管理
  if (!(await clickText(adminPage, "图片资源管理"))) throw new Error("找不到图片资源管理");
  await adminPage.waitForSelector(".admin-image-manager", { timeout: 20000 });
  await sleep(1200);
  report.pages.images = {
    ok: true,
    bodySnippet: await adminPage.evaluate(() => document.body.innerText.replace(/\s+/g, " ").slice(0, 500)),
    layout: await measureLayout(adminPage),
    buttons: await checkKeyButtons(adminPage, ["返回房间列表"]),
    shot: await shot(adminPage, "images-1440x1000"),
  };
  if (!(await clickText(adminPage, "返回房间列表"))) throw new Error("找不到返回房间列表");
  await waitText(adminPage, "当前活跃房间");

  // 4. 管理员先进入目标房间（此时房间状态稳定）
  await sleep(1200);
  let entered = false;
  for (let attempt = 1; attempt <= 4 && !entered; attempt++) {
    const clicked = await adminPage.evaluate((rid) => {
      const btn = [...document.querySelectorAll("button")].find(
        (b) => (b.textContent || "").trim() === "进入" && (b.parentElement?.textContent || "").includes(rid)
      );
      if (!btn) return false;
      btn.click();
      return true;
    }, RID);
    log(`进入房间尝试 ${attempt}:`, clicked);
    await sleep(2500);
    entered = await adminPage.evaluate((rid) => document.body.innerText.includes(`Room: ${rid}`), RID);
  }
  if (!entered) {
    report.room.enterFailureBody = await adminPage.evaluate(() => document.body.innerText.replace(/\s+/g, " ").slice(0, 800));
    await shot(adminPage, "enter-failure-1440x1000");
    throw new Error("管理端进入房间后未渲染观战页");
  }
  report.room.adminEntered = true;
  await sleep(500);
  report.room.adminGameView = await adminPage.evaluate((rid) => {
    const t = document.body.innerText;
    const h2 = [...document.querySelectorAll("h2")].find((h) => (h.textContent || "").includes("玩家实时监控"));
    const table = h2?.closest("div")?.parentElement?.querySelector("table");
    return {
      hasRoom: t.includes(`Room: ${rid}`),
      phase: (t.match(/阶段:\s*([^\n·]+)/) || [])[1]?.trim() ?? null,
      hasPlayerMonitor: t.includes("玩家实时监控"),
      hasAiPanel: t.includes("AI 玩家"),
      aiButtons: [...document.querySelectorAll("button")].map((b) => (b.textContent || "").trim()).filter((s) => /添加 AI|补满到 6 人|检测 AI 连接|重试故障 AI|清空 AI/.test(s)),
      hasReissueButton: [...document.querySelectorAll("button")].some((b) => (b.textContent || "").trim() === "补发"),
      playerRows: table ? [...table.querySelectorAll("tbody tr")].map((tr) => (tr.innerText || "").replace(/\s+/g, " ").trim().slice(0, 110)) : [],
    };
  }, RID);
  report.room.adminGameViewShot = await shot(adminPage, "room-waiting-1440x1000");
  if (!report.room.adminGameView.hasPlayerMonitor) report.defects.push({ severity: "中", area: "管理端观战", detail: "未见玩家实时监控面板" });
  if (!report.room.adminGameView.hasAiPanel) report.defects.push({ severity: "中", area: "管理端观战", detail: "未见 AI 玩家面板" });
  if (!report.room.adminGameView.hasReissueButton) report.defects.push({ severity: "低", area: "管理端补发卡", detail: "玩家行内未见「补发」入口" });

  // 5. 玩家加入同一房间（管理端应实时出现该玩家）
  playerPage = await browser.newPage();
  attachDiagnostics(playerPage, "player");
  await playerPage.setViewport({ width: 1440, height: 1000 });
  await playerPage.goto(PLAYER_URL, { waitUntil: "domcontentloaded", timeout: 45000 });
  const nameInput = await playerPage.waitForSelector('input[aria-label="昵称"]', { timeout: 30000 });
  await nameInput.click({ clickCount: 3 });
  await nameInput.type(PLAYER_NAME, { delay: 25 });
  const roomInput = await playerPage.waitForSelector('input[aria-label="房间号"]', { timeout: 10000 });
  await roomInput.type(RID, { delay: 25 });
  if (!(await clickText(playerPage, "加入", true))) throw new Error("找不到加入按钮");
  await playerPage.waitForSelector(".waiting-page", { timeout: 30000 });
  report.room.playerJoined = true;
  report.room.playerWaitingShot = await shot(playerPage, "player-joined-1440x1000");
  log("玩家已加入", RID, PLAYER_NAME);

  // 管理端实时看到新玩家
  report.room.livePlayerJoinSeen = await adminPage.waitForFunction(
    (name) => document.body.innerText.includes(name),
    { timeout: 15000 },
    PLAYER_NAME
  ).then(() => true).catch(() => false);
  if (!report.room.livePlayerJoinSeen) {
    report.defects.push({ severity: "高", area: "管理端实时同步", detail: "玩家加入后管理端 15 秒内未显示该玩家" });
  } else {
    log("管理端实时看到玩家加入");
  }
  report.room.livePlayerJoinShot = await shot(adminPage, "room-player-joined-1440x1000");

  // 6. 踢掉旧的离线测试玩家（保留当前玩家）
  for (let i = 0; i < 6; i++) {
    const kickInfo = await adminPage.evaluate((keepName) => {
      const rows = [...document.querySelectorAll("tbody tr")];
      const row = rows.find((tr) => {
        const txt = (tr.textContent || "").replace(/\s+/g, " ");
        return txt.includes("质检") && !txt.includes(keepName) && txt.includes("踢");
      });
      if (!row) return { ok: false, rowCount: rows.length };
      const btn = [...row.querySelectorAll("button")].find((b) => (b.textContent || "").trim() === "踢");
      if (!btn) return { ok: false, reason: "no kick button" };
      const name = (row.querySelector("td:nth-child(2)")?.textContent || "").trim();
      btn.click();
      return { ok: true, name };
    }, PLAYER_NAME);
    if (!kickInfo.ok) break;
    report.room.kickedOldPlayers.push(kickInfo.name);
    log("已踢出旧离线玩家:", kickInfo.name);
    await sleep(1300);
  }
  if (report.room.kickedOldPlayers.length === 0) {
    report.defects.push({ severity: "中", area: "管理端玩家管理", detail: "未能踢出旧离线测试玩家（可能已不存在）" });
  }

  // 7. 玩家成为房主并自助开局
  report.room.playerBecameOwner = await playerPage.waitForFunction(
    () => !!document.querySelector(".waiting-owner") || document.body.innerText.includes("开始对局"),
    { timeout: 20000 }
  ).then(() => true).catch(() => false);
  if (!report.room.playerBecameOwner) {
    report.defects.push({ severity: "中", area: "玩家自助开局", detail: "踢出旧房主后 20 秒内玩家未获得开局权限" });
  } else {
    await sleep(600);
    report.room.playerOwnerShot = await shot(playerPage, "player-owner-1440x1000");
    report.room.playerStarted = await clickText(playerPage, "开始对局", false);
    log("玩家点击开始对局:", report.room.playerStarted);
  }

  // 8. 管理端实时观察阶段变化
  const deadline = Date.now() + 180000;
  let sawUpdate = false;
  while (Date.now() < deadline) {
    const phase = await adminPhase(adminPage);
    const pErrs = await playerPage.evaluate(() =>
      [...document.querySelectorAll('[role="alert"]')].map((e) => e.innerText.trim()).filter(Boolean)
    );
    for (const e of pErrs) if (!report.playerErrors.includes(e)) report.playerErrors.push(e);
    if (phase && phase !== "等候开局") {
      if (!report.room.phasesSeen.includes(phase)) {
        report.room.phasesSeen.push(phase);
        log("管理端实时看到阶段:", phase);
      }
      sawUpdate = true;
      break;
    }
    if (pErrs.length) { log("玩家端提示:", pErrs.join(" | ").slice(0, 200)); break; }
    await sleep(2000);
  }
  report.room.adminSawLiveUpdate = sawUpdate;
  if (!sawUpdate) {
    report.defects.push({
      severity: "高", area: "开局/实时同步",
      detail: "触发开局后 180 秒内管理端阶段未变化",
      data: { playerErrors: report.playerErrors, adminBody: await adminPage.evaluate(() => document.body.innerText.replace(/\s+/g, " ").slice(0, 700)) },
    });
  }

  // 观察阶段推进 + 采集玩家/AI 状态
  const observeUntil = Date.now() + 25000;
  while (Date.now() < observeUntil) {
    const phase = await adminPhase(adminPage);
    if (phase && !report.room.phasesSeen.includes(phase)) {
      report.room.phasesSeen.push(phase);
      log("管理端实时看到阶段推进:", phase);
    }
    await sleep(2000);
  }
  await sleep(500);
  report.room.startedView = await adminPage.evaluate(() => {
    const t = document.body.innerText;
    const h2 = [...document.querySelectorAll("h2")].find((h) => (h.textContent || "").includes("玩家实时监控"));
    const table = h2?.closest("div")?.parentElement?.querySelector("table");
    const rows = table ? [...table.querySelectorAll("tbody tr")].map((tr) => (tr.innerText || "").replace(/\s+/g, " ").trim().slice(0, 130)) : [];
    const aiMatch = t.match(/(\d+)\s*名 AI 在座/);
    return {
      phase: (t.match(/阶段:\s*([^\n·]+)/) || [])[1]?.trim() ?? null,
      eraRound: (t.match(/Era\s*\d+\s*·\s*R\d+/) || [])[0] ?? null,
      aiSeatsText: aiMatch ? aiMatch[0] : null,
      playerRows: rows,
      hasReissueButton: [...document.querySelectorAll("button")].some((b) => (b.textContent || "").trim() === "补发"),
      hasAiFailurePause: t.includes("模型失败") || /AI.*(已暂停|失败)/.test(t),
      aiPanelSnippet: (() => {
        const l = [...document.querySelectorAll("span")].find((s) => (s.textContent || "").includes("AI 玩家"));
        return l?.closest("div")?.parentElement?.innerText?.replace(/\s+/g, " ").slice(0, 260) ?? "";
      })(),
    };
  });
  log("开局后管理端状态:", JSON.stringify(report.room.startedView).slice(0, 450));
  report.room.startedShot = await shot(adminPage, "room-started-1440x1000");
  if (report.room.startedView.playerRows.length === 0) {
    report.defects.push({ severity: "中", area: "管理端观战", detail: "开局后玩家监控表无数据" });
  }

  // 9. 390x844 观战页
  await adminPage.setViewport({ width: 390, height: 844 });
  await sleep(900);
  report.responsive.room390 = {
    layout: await measureLayout(adminPage),
    buttons: await checkKeyButtons(adminPage, ["返回", "解散", "系统自动主持"]),
    shot: await shot(adminPage, "room-390x844"),
  };
  if (report.responsive.room390.layout.horizontalOverflow) {
    report.defects.push({
      severity: "中", area: "移动端观战页",
      detail: `390x844 文档横向溢出 scrollWidth=${report.responsive.room390.layout.scrollWidth}`,
      data: report.responsive.room390.layout.overflowButtons,
    });
  }
  const badRoomBtns = report.responsive.room390.buttons.filter((b) => b.found && (!b.inViewportX || !b.hitSelf));
  if (badRoomBtns.length) report.defects.push({ severity: "中", area: "移动端观战页", detail: "关键按钮溢出/不可点击", data: badRoomBtns });

  // 10. 解散测试房
  await adminPage.setViewport({ width: 1440, height: 1000 });
  await sleep(600);
  report.room.dissolveClicked = await clickText(adminPage, "解散", false);
  await sleep(1500);
  report.room.dissolved = await adminPage.waitForFunction(
    (rid) => document.body.innerText.includes("当前活跃房间") && !document.body.innerText.includes(rid),
    { timeout: 20000 }, RID
  ).then(() => true).catch(() => false);

  // 11. 390x844 房间列表
  await adminPage.setViewport({ width: 390, height: 844 });
  await sleep(900);
  report.responsive.rooms390 = {
    layout: await measureLayout(adminPage),
    buttons: await checkKeyButtons(adminPage, ["历史场次", "图片资源管理", "退出登录"]),
    shot: await shot(adminPage, "rooms-390x844"),
  };
  if (report.responsive.rooms390.layout.horizontalOverflow) {
    report.defects.push({ severity: "中", area: "移动端房间列表", detail: `390x844 文档横向溢出 scrollWidth=${report.responsive.rooms390.layout.scrollWidth}` });
  }
  const badListBtns = report.responsive.rooms390.buttons.filter((b) => b.found && (!b.inViewportX || !b.hitSelf));
  if (badListBtns.length) report.defects.push({ severity: "中", area: "移动端房间列表", detail: "关键按钮溢出/不可点击", data: badListBtns });
}

const hardTimer = setTimeout(async () => {
  log("硬超时，关闭浏览器");
  try { await browser?.close(); } catch {}
  console.log(JSON.stringify({ hardTimeout: true, report }, null, 2));
  process.exit(1);
}, HARD_TIMEOUT_MS);

try {
  await main();
} catch (e) {
  report.fatalError = String(e?.stack || e).slice(0, 1500);
  log("测试异常:", String(e?.message || e));
} finally {
  clearTimeout(hardTimer);
  try { await browser?.close(); } catch {}
  report.summary = {
    adminLogin: report.adminLogin.ok,
    pages: Object.fromEntries(Object.entries(report.pages).map(([k, v]) => [k, v?.ok ?? null])),
    adminEntered: report.room.adminEntered,
    livePlayerJoinSeen: report.room.livePlayerJoinSeen,
    kickedOldPlayers: report.room.kickedOldPlayers,
    playerBecameOwner: report.room.playerBecameOwner,
    playerStarted: report.room.playerStarted,
    adminSawLiveUpdate: report.room.adminSawLiveUpdate,
    phasesSeen: report.room.phasesSeen,
    dissolved: report.room.dissolved ?? false,
    responsiveRoom390: report.responsive.room390 ? { overflow: report.responsive.room390.layout.horizontalOverflow, scrollWidth: report.responsive.room390.layout.scrollWidth } : null,
    responsiveRooms390: report.responsive.rooms390 ? { overflow: report.responsive.rooms390.layout.horizontalOverflow, scrollWidth: report.responsive.rooms390.layout.scrollWidth } : null,
    consoleErrorCount: report.consoleErrors.length,
    pageErrorCount: report.pageErrors.length,
    failedRequestCount: report.failedRequests.length,
    httpErrorCount: report.httpErrors.length,
    nonIgnoredHttpErrorCount: report.httpErrors.filter((e) => !e.ignoredAsKnownMissingAsset).length,
    defectCount: report.defects.length,
  };
  console.log("\n===== QA SUMMARY =====");
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.fatalError ? 1 : 0);
}
