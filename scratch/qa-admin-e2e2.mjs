/**
 * 生产管理站点验证（续）：复用已创建的测试房 RRCFA，不新建房间。
 * 流程：管理员登录 -> 关键页 -> 玩家加入同房 -> 管理员踢掉断线旧房主 -> 新房主开局
 *      -> 管理端实时观战 -> 390x844 -> 解散清理
 * 用法: $env:ADMIN_TOKEN='...'; $env:RID='RRCFA'; node scratch/qa-admin-e2e2.mjs
 */
import puppeteer from "./node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const ADMIN_URL = "https://admin.guangyinduidu.com/";
const PLAYER_URL = "https://guangyinduidu.com/";
const TOKEN = process.env.ADMIN_TOKEN || "";
const RID = process.env.RID || "RRCFA";
const TAG = "qa-admin2";
const HARD_TIMEOUT_MS = 7 * 60 * 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const startedAt = Date.now();
const log = (...a) => console.log(`[${((Date.now() - startedAt) / 1000).toFixed(1)}s]`, ...a);

const report = {
  adminLogin: { ok: false },
  pages: {},
  room: { roomId: RID, joined: false, kickedOldOwner: false, playerBecameOwner: false, playerStarted: false, adminSawLiveUpdate: false, phasesSeen: [] },
  responsive: {},
  consoleErrors: [],
  pageErrors: [],
  failedRequests: [],
  httpErrors: [],
  playerErrors: [],
  defects: [],
};

function attachDiagnostics(page, label) {
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      const text = msg.text();
      report.consoleErrors.push({ source: label, text });
      log(`[console error][${label}]`, text.slice(0, 250));
    }
  });
  page.on("pageerror", (err) => {
    report.pageErrors.push({ source: label, text: String(err?.message || err) });
    log(`[pageerror][${label}]`, String(err?.message || err).slice(0, 250));
  });
  page.on("requestfailed", (req) => {
    const item = { source: label, url: req.url(), error: req.failure()?.errorText };
    report.failedRequests.push(item);
    log(`[requestfailed][${label}]`, req.url().slice(0, 150), item.error);
  });
  page.on("response", (res) => {
    if (res.status() >= 400) {
      report.httpErrors.push({ source: label, url: res.url(), status: res.status() });
      log(`[http ${res.status()}][${label}]`, res.url().slice(0, 150));
    }
  });
  page.on("dialog", async (d) => {
    log(`[dialog][${label}]`, d.type(), d.message().slice(0, 140));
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
      bodySnippet: document.body.innerText.replace(/\s+/g, " ").slice(0, 300),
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

let browser, adminPage, playerPage;

async function main() {
  if (!TOKEN) throw new Error("缺少 ADMIN_TOKEN");
  browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: "new",
    args: ["--no-sandbox", "--disable-gpu", "--window-size=1440,1000"],
    defaultViewport: { width: 1440, height: 1000 },
  });
  adminPage = await browser.newPage();
  attachDiagnostics(adminPage, "admin");

  // 登录
  await adminPage.goto(ADMIN_URL, { waitUntil: "domcontentloaded", timeout: 45000 });
  await adminPage.waitForSelector('input[type="password"]', { timeout: 30000 });
  await shot(adminPage, "login-1440x1000");
  await adminPage.type('input[type="password"]', TOKEN, { delay: 20 });
  await adminPage.click('button[type="submit"]');
  await adminPage.waitForFunction(() => {
    const t = document.body.innerText;
    return t.includes("当前活跃房间") || t.includes("密钥无效") || t.includes("验证超时");
  }, { timeout: 40000 });
  const bodyAfterLogin = await adminPage.evaluate(() => document.body.innerText);
  if (!bodyAfterLogin.includes("当前活跃房间")) throw new Error("管理员登录失败");
  report.adminLogin.ok = true;
  report.adminLogin.shot = await shot(adminPage, "rooms-1440x1000");
  report.pages.whiteScreen = await adminPage.evaluate(() => ({
    bodyTextLen: document.body.innerText.trim().length,
    rootChildren: document.querySelector("#root")?.children.length ?? 0,
  }));
  if (!bodyAfterLogin.includes(RID)) {
    throw new Error(`测试房 ${RID} 不存在，无法继续（未新建房间）`);
  }
  report.room.existedBeforeRun = true;
  report.pages.roomsList = {
    ok: true,
    layout: await measureLayout(adminPage),
    buttons: await checkKeyButtons(adminPage, ["历史场次", "图片资源管理", "退出登录"]),
  };

  // 历史场次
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

  // 图片资源管理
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

  // 玩家加入同一测试房（不新建房间；每次用新昵称避免旧座位的设备认领流程）
  const PLAYER_NAME = process.env.QA_PLAYER_NAME || "质检三号";
  playerPage = await browser.newPage();
  attachDiagnostics(playerPage, "player");
  await playerPage.setViewport({ width: 1440, height: 1000 });
  await playerPage.goto(PLAYER_URL, { waitUntil: "domcontentloaded", timeout: 45000 });
  const nameInput = await playerPage.waitForSelector('input[aria-label="昵称"]', { timeout: 30000 });
  await nameInput.click({ clickCount: 3 });
  await nameInput.type(PLAYER_NAME, { delay: 25 });
  const roomInput = await playerPage.waitForSelector('input[aria-label="房间号"]', { timeout: 10000 });
  await roomInput.type(RID, { delay: 25 });
  const joined = await clickText(playerPage, "加入", true);
  if (!joined) throw new Error("找不到加入按钮");
  await playerPage.waitForSelector(".waiting-page", { timeout: 30000 });
  const waitingInfo = await playerPage.evaluate(() => ({
    body: document.body.innerText.replace(/\s+/g, " ").slice(0, 800),
    roomCode: (document.querySelector(".waiting-code")?.childNodes?.[0]?.textContent || "").trim(),
    isOwner: !!document.querySelector(".waiting-owner"),
  }));
  if (!waitingInfo.body.includes(RID)) throw new Error("玩家未进入目标房间");
  report.room.joined = true;
  report.room.playerName = PLAYER_NAME;
  report.room.waitingInfo = waitingInfo;
  report.room.playerWaitingShot = await shot(playerPage, "player-joined-1440x1000");

  // 等房间列表因玩家加入而重渲染稳定后，再进入目标房间（按钮可能被 React 替换）
  await sleep(2000);
  let entered = false;
  for (let attempt = 1; attempt <= 4 && !entered; attempt++) {
    const clicked = await adminPage.evaluate((rid) => {
      const btns = [...document.querySelectorAll("button")].filter(
        (b) => (b.textContent || "").trim() === "进入" && (b.parentElement?.textContent || "").includes(rid)
      );
      if (!btns.length) return false;
      btns[0].click();
      return true;
    }, RID);
    log(`进入房间尝试 ${attempt}:`, clicked);
    if (!clicked) continue;
    entered = await adminPage.waitForFunction(
      (rid) => document.body.innerText.includes(`Room: ${rid}`) && document.body.innerText.includes("阶段:"),
      { timeout: 6000 },
      RID
    ).then(() => true).catch(() => false);
    if (!entered) await sleep(1200);
  }
  if (!entered) throw new Error("管理端进入房间后未渲染观战页（已重试 4 次）");
  await sleep(1000);
  report.room.adminGameView = await adminPage.evaluate(() => {
    const t = document.body.innerText;
    const h2 = [...document.querySelectorAll("h2")].find((h) => (h.textContent || "").includes("玩家实时监控"));
    const table = h2?.closest("div")?.parentElement?.querySelector("table");
    return {
      hasRoom: t.includes(`Room: ${RID}`),
      phase: (t.match(/阶段:\s*([^\n·]+)/) || [])[1]?.trim() ?? null,
      hasPlayerMonitor: t.includes("玩家实时监控"),
      hasAiPanel: t.includes("AI 玩家"),
      playerRows: table ? [...table.querySelectorAll("tbody tr")].map((tr) => (tr.innerText || "").replace(/\s+/g, " ").trim().slice(0, 120)) : [],
      hasReissueEntry: t.includes("补发"),
    };
  });
  report.room.adminGameViewShot = await shot(adminPage, "room-waiting-1440x1000");
  if (!report.room.adminGameView.hasPlayerMonitor) report.defects.push({ severity: "中", area: "管理端观战", detail: "未见玩家实时监控面板" });
  if (!report.room.adminGameView.hasAiPanel) report.defects.push({ severity: "中", area: "管理端观战", detail: "未见 AI 玩家面板" });

  // 踢掉房间内旧的离线测试玩家，让当前玩家成为房主并可自助开局
  const kickResults = [];
  for (let i = 0; i < 4; i++) {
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
      return { ok: true, name, rowText: row.textContent.replace(/\s+/g, " ").trim().slice(0, 100) };
    }, PLAYER_NAME);
    kickResults.push(kickInfo);
    if (!kickInfo.ok) break;
    report.room.kickedOldOwner = true;
    log("已踢出旧离线玩家:", kickInfo.name);
    await sleep(1200);
  }
  report.room.kickInfo = kickResults;
  if (report.room.kickedOldOwner) {
    await playerPage.waitForFunction(
      () => !!document.querySelector(".waiting-owner") || document.body.innerText.includes("开始对局"),
      { timeout: 20000 }
    );
    report.room.playerBecameOwner = true;
    await sleep(800);
    report.room.playerOwnerShot = await shot(playerPage, "player-owner-1440x1000");
    log("当前玩家获得房主/开局权限");
  } else {
    report.defects.push({ severity: "中", area: "管理端观战", detail: "玩家监控表未找到旧离线测试玩家行/踢按钮", data: kickResults });
  }

  // 玩家自助开局
  let startOk = false;
  if (report.room.playerBecameOwner) {
    startOk = await clickText(playerPage, "开始对局", false);
    report.room.playerStarted = startOk;
    log("玩家点击开始对局:", startOk);
  }
  if (!startOk) {
    // 兜底：管理端 ▶ 开局
    report.defects.push({ severity: "中", area: "开局", detail: "玩家未能自助开局，改用管理端开局兜底" });
    const adminStart = await adminPage.evaluate(() => {
      const b = [...document.querySelectorAll("button")].find((x) => (x.textContent || "").includes("开局") && (x.textContent || "").includes("▶"));
      if (!b) return false;
      b.click();
      return true;
    });
    report.room.adminStartFallback = adminStart;
  }

  // 等管理端阶段离开「等候开局」
  const deadline = Date.now() + 180000;
  let sawUpdate = false;
  while (Date.now() < deadline) {
    const state = await adminPage.evaluate(() => {
      const t = document.body.innerText;
      return { phase: (t.match(/阶段:\s*([^\n·]+)/) || [])[1]?.trim() ?? null };
    });
    const pErrs = await playerPage.evaluate(() =>
      [...document.querySelectorAll('[role="alert"]')].map((e) => e.innerText.trim()).filter(Boolean)
    );
    for (const e of pErrs) if (!report.playerErrors.includes(e)) report.playerErrors.push(e);
    if (state.phase && state.phase !== "等候开局") {
      if (!report.room.phasesSeen.includes(state.phase)) {
        report.room.phasesSeen.push(state.phase);
        log("管理端实时看到阶段:", state.phase);
      }
      sawUpdate = true;
      break;
    }
    if (pErrs.length) {
      log("玩家端报错:", pErrs.join(" | ").slice(0, 250));
      break;
    }
    await sleep(2000);
  }
  report.room.adminSawLiveUpdate = sawUpdate;
  if (!sawUpdate) {
    report.defects.push({
      severity: "高", area: "开局/实时同步",
      detail: "玩家/管理端触发开局后 180 秒内管理端阶段未变化",
      data: { playerErrors: report.playerErrors, adminBody: await adminPage.evaluate(() => document.body.innerText.replace(/\s+/g, " ").slice(0, 700)) },
    });
  }

  // 观察阶段推进
  const observeUntil = Date.now() + 25000;
  while (Date.now() < observeUntil) {
    const phase = await adminPage.evaluate(() => (document.body.innerText.match(/阶段:\s*([^\n·]+)/) || [])[1]?.trim() ?? null);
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
    const rows = table ? [...table.querySelectorAll("tbody tr")].map((tr) => (tr.innerText || "").replace(/\s+/g, " ").trim().slice(0, 140)) : [];
    const aiMatch = t.match(/(\d+)\s*名 AI 在座/);
    return {
      phase: (t.match(/阶段:\s*([^\n·]+)/) || [])[1]?.trim() ?? null,
      eraRound: (t.match(/Era\s*\d+\s*·\s*R\d+/) || [])[0] ?? null,
      aiSeatsText: aiMatch ? aiMatch[0] : null,
      playerRows: rows,
      aiPanelSnippet: (() => {
        const l = [...document.querySelectorAll("span")].find((s) => (s.textContent || "").includes("AI 玩家"));
        return l?.closest("div")?.parentElement?.innerText?.replace(/\s+/g, " ").slice(0, 300) ?? "";
      })(),
      hasReissueEntry: t.includes("补发"),
      hasAiFailurePause: t.includes("已暂停") || t.includes("模型失败"),
    };
  });
  log("开局后管理端状态:", JSON.stringify(report.room.startedView).slice(0, 500));
  report.room.startedShot = await shot(adminPage, "room-started-1440x1000");
  if (report.room.startedView.playerRows.length === 0) {
    report.defects.push({ severity: "中", area: "管理端观战", detail: "开局后玩家监控表无数据" });
  }

  // 390x844 观战页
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

  // 清理：解散测试房
  await adminPage.setViewport({ width: 1440, height: 1000 });
  await sleep(600);
  const dissolveOk = await adminPage.evaluate(() => {
    const b = [...document.querySelectorAll("button")].find((x) => (x.textContent || "").includes("解散"));
    if (!b) return false;
    b.click();
    return true;
  });
  report.room.dissolveClicked = dissolveOk;
  await sleep(1500);
  const backToList = await adminPage.waitForFunction(
    (rid) => document.body.innerText.includes("当前活跃房间") && !document.body.innerText.includes(rid),
    { timeout: 20000 }, RID
  ).then(() => true).catch(() => false);
  report.room.dissolved = backToList;

  // 390x844 房间列表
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
    joinedRoom: report.room.joined,
    kickedOldOwner: report.room.kickedOldOwner,
    playerBecameOwner: report.room.playerBecameOwner,
    playerStarted: report.room.playerStarted,
    adminSawLiveUpdate: report.room.adminSawLiveUpdate,
    phasesSeen: report.room.phasesSeen,
    dissolved: report.room.dissolved ?? false,
    responsiveRoom390: report.responsive.room390 ? {
      overflow: report.responsive.room390.layout.horizontalOverflow,
      scrollWidth: report.responsive.room390.layout.scrollWidth,
    } : null,
    responsiveRooms390: report.responsive.rooms390 ? {
      overflow: report.responsive.rooms390.layout.horizontalOverflow,
      scrollWidth: report.responsive.rooms390.layout.scrollWidth,
    } : null,
    consoleErrorCount: report.consoleErrors.length,
    pageErrorCount: report.pageErrors.length,
    failedRequestCount: report.failedRequests.length,
    httpErrorCount: report.httpErrors.length,
    defectCount: report.defects.length,
  };
  console.log("\n===== QA SUMMARY =====");
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.fatalError ? 1 : 0);
}
