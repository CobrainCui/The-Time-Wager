/**
 * 生产管理站点端到端验证（只读测试，不修改产品代码）
 * - 管理员登录、关键页面渲染、房间实时观战、响应式检查
 * - 最多创建 1 个测试房间，结束时由管理员解散
 * 用法（密钥从环境变量注入，脚本不打印、不落盘）:
 *   $env:ADMIN_TOKEN='...'; node scratch/qa-admin-e2e.mjs
 */
import puppeteer from "./node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const ADMIN_URL = "https://admin.guangyinduidu.com/";
const PLAYER_URL = "https://guangyinduidu.com/";
const TOKEN = process.env.ADMIN_TOKEN || "";
const TAG = "qa-admin";
const HARD_TIMEOUT_MS = 8 * 60 * 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const startedAt = Date.now();
const log = (...a) => console.log(`[${((Date.now() - startedAt) / 1000).toFixed(1)}s]`, ...a);

const report = {
  adminLogin: { ok: false, evidence: [] },
  pages: {},
  room: { created: false, roomId: null, adminSawWaiting: false, adminSawLiveUpdate: false, phasesSeen: [] },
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
      log(`[console error][${label}]`, text.slice(0, 300));
    }
  });
  page.on("pageerror", (err) => {
    const text = String(err?.message || err);
    report.pageErrors.push({ source: label, text });
    log(`[pageerror][${label}]`, text.slice(0, 300));
  });
  page.on("requestfailed", (req) => {
    const item = {
      source: label,
      url: req.url(),
      method: req.method(),
      error: req.failure()?.errorText ?? "unknown",
    };
    report.failedRequests.push(item);
    log(`[requestfailed][${label}]`, item.method, item.url.slice(0, 160), item.error);
  });
  page.on("response", (res) => {
    if (res.status() >= 400) {
      const item = { source: label, url: res.url(), status: res.status() };
      report.httpErrors.push(item);
      log(`[http ${res.status()}][${label}]`, res.url().slice(0, 160));
    }
  });
  page.on("dialog", async (d) => {
    log(`[dialog][${label}]`, d.type(), d.message().slice(0, 120));
    try {
      await d.accept();
    } catch {
      /* ignore */
    }
  });
}

async function shot(page, name) {
  const path = `scratch/${TAG}-${name}.png`;
  await page.screenshot({ path, fullPage: false });
  log("截图", path);
  return path;
}

async function clickButtonByText(page, text, exact = false) {
  return page.evaluate(
    (t, isExact) => {
      const btn = [...document.querySelectorAll("button")].find((b) => {
        const s = (b.textContent || "").replace(/\s+/g, " ").trim();
        return isExact ? s === t : s.includes(t);
      });
      if (!btn) return false;
      btn.click();
      return true;
    },
    text,
    exact
  );
}

async function waitText(page, text, timeout = 15000) {
  await page.waitForFunction(
    (t) => document.body.innerText.includes(t),
    { timeout },
    text
  );
}

async function measureLayout(page) {
  return page.evaluate(() => {
    const vw = window.innerWidth;
    const doc = document.documentElement;
    const bodyText = document.body.innerText.replace(/\s+/g, " ").slice(0, 400);
    const buttons = [...document.querySelectorAll("button")]
      .map((b) => {
        const r = b.getBoundingClientRect();
        return {
          text: (b.textContent || "").replace(/\s+/g, " ").trim().slice(0, 24),
          x: Math.round(r.x),
          y: Math.round(r.y),
          w: Math.round(r.width),
          h: Math.round(r.height),
          right: Math.round(r.right),
          visible: r.width > 0 && r.height > 0 && getComputedStyle(b).visibility !== "hidden",
        };
      })
      .filter((b) => b.visible);
    const overflowButtons = buttons.filter((b) => b.right > vw + 1 || b.x < -1);
    return {
      vw,
      scrollWidth: doc.scrollWidth,
      bodyScrollWidth: document.body.scrollWidth,
      horizontalOverflow: doc.scrollWidth > vw + 1,
      overflowButtons: overflowButtons.slice(0, 12),
      buttonCount: buttons.length,
      bodyText,
    };
  });
}

async function checkKeyButtons(page, labels) {
  const out = [];
  for (const label of labels) {
    const res = await page.evaluate((t) => {
      const b = [...document.querySelectorAll("button")].find((x) =>
        (x.textContent || "").replace(/\s+/g, " ").trim().includes(t)
      );
      if (!b) return { label: t, found: false };
      b.scrollIntoView({ block: "center", inline: "nearest" });
      const r = b.getBoundingClientRect();
      const cx = r.x + r.width / 2;
      const cy = r.y + r.height / 2;
      const hit = document.elementFromPoint(cx, cy);
      return {
        label: t,
        found: true,
        rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right) },
        inViewportX: r.x >= -1 && r.right <= window.innerWidth + 1,
        inViewportY: r.y >= -1 && r.bottom <= window.innerHeight + 1,
        hitSelf: !!hit && (hit === b || b.contains(hit)),
        disabled: b.disabled === true,
      };
    }, label);
    out.push(res);
  }
  return out;
}

let browser;
let adminPage;
let playerPage;
let roomId = null;
let roomCreated = false;

async function main() {
  if (!TOKEN) throw new Error("缺少 ADMIN_TOKEN 环境变量（不打印密钥）");

  browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: "new",
    args: ["--no-sandbox", "--disable-gpu", "--window-size=1440,1000"],
    defaultViewport: { width: 1440, height: 1000 },
  });

  adminPage = await browser.newPage();
  attachDiagnostics(adminPage, "admin");

  // ---------- 1. 管理员登录 ----------
  log("打开管理站点", ADMIN_URL);
  await adminPage.goto(ADMIN_URL, { waitUntil: "domcontentloaded", timeout: 45000 });
  await adminPage.waitForSelector('input[type="password"]', { timeout: 30000 });
  await shot(adminPage, "login-1440x1000");

  await adminPage.type('input[type="password"]', TOKEN, { delay: 20 });
  await adminPage.click('button[type="submit"]');

  await adminPage.waitForFunction(
    () => {
      const t = document.body.innerText;
      return t.includes("当前活跃房间") || t.includes("密钥无效") || t.includes("验证超时");
    },
    { timeout: 40000 }
  );
  let adminBody = await adminPage.evaluate(() => document.body.innerText);
  if (!adminBody.includes("当前活跃房间")) {
    throw new Error("管理员登录失败: " + adminBody.replace(/\s+/g, " ").slice(0, 200));
  }
  report.adminLogin.ok = true;
  report.adminLogin.evidence.push(await shot(adminPage, "rooms-1440x1000"));
  const roomsInitialText = adminBody.replace(/\s+/g, " ").slice(0, 400);
  report.adminLogin.evidence.push({ roomsInitialText });
  log("管理员登录成功，房间列表已渲染");

  // 白屏检查
  const white = await adminPage.evaluate(() => {
    const app = document.querySelector("#root");
    return {
      bodyTextLen: document.body.innerText.trim().length,
      rootChildren: app ? app.children.length : 0,
      bodyBg: getComputedStyle(document.body).backgroundColor,
    };
  });
  report.pages.whiteScreen = white;
  if (white.bodyTextLen < 50 || white.rootChildren === 0) {
    report.defects.push({ severity: "高", area: "管理员登录", detail: "疑似白屏", data: white });
  }

  // ---------- 2. 关键页面 ----------
  // 2a 房间/会话列表（当前页即房间列表）
  const roomsLayout1440 = await measureLayout(adminPage);
  report.pages.roomsList = {
    ok: roomsInitialText.includes("管理控制台") && roomsInitialText.includes("当前活跃房间"),
    layout: roomsLayout1440,
    buttons: await checkKeyButtons(adminPage, ["历史场次", "图片资源管理", "退出登录"]),
  };

  // 2b 历史场次
  if (!(await clickButtonByText(adminPage, "历史场次"))) throw new Error("找不到历史场次按钮");
  await waitText(adminPage, "历史场次汇总", 20000);
  await sleep(1800); // 等 stats/list 请求完成
  const sessionsBody = await adminPage.evaluate(() => document.body.innerText.replace(/\s+/g, " ").slice(0, 700));
  report.pages.sessions = {
    ok: true,
    bodySnippet: sessionsBody,
    layout: await measureLayout(adminPage),
    buttons: await checkKeyButtons(adminPage, ["返回控制台", "刷新"]),
    shot: await shot(adminPage, "sessions-1440x1000"),
  };
  if (!(await clickButtonByText(adminPage, "返回控制台"))) throw new Error("找不到返回控制台按钮");
  await waitText(adminPage, "当前活跃房间", 15000);

  // 2c 图片资源管理（AI/资源管理入口）
  if (!(await clickButtonByText(adminPage, "图片资源管理"))) throw new Error("找不到图片资源管理按钮");
  await adminPage.waitForSelector(".admin-image-manager", { timeout: 20000 });
  await sleep(1200);
  const imagesBody = await adminPage.evaluate(() => document.body.innerText.replace(/\s+/g, " ").slice(0, 700));
  report.pages.images = {
    ok: true,
    bodySnippet: imagesBody,
    layout: await measureLayout(adminPage),
    buttons: await checkKeyButtons(adminPage, ["返回控制台"]),
    shot: await shot(adminPage, "images-1440x1000"),
  };
  if (!(await clickButtonByText(adminPage, "返回房间列表"))) throw new Error("找不到返回房间列表按钮");
  await waitText(adminPage, "当前活跃房间", 15000);

  // ---------- 3. 桌面端房间实时观战 ----------
  playerPage = await browser.newPage();
  attachDiagnostics(playerPage, "player");
  await playerPage.setViewport({ width: 1440, height: 1000 });
  log("打开玩家站点创建 1 个测试房间");
  await playerPage.goto(PLAYER_URL, { waitUntil: "domcontentloaded", timeout: 45000 });
  const nameInput = await playerPage.waitForSelector('input[aria-label="昵称"]', { timeout: 30000 });
  await nameInput.click({ clickCount: 3 });
  await nameInput.type("质检玩家", { delay: 30 });
  if (!(await clickButtonByText(playerPage, "开始一局", true))) throw new Error("找不到开始一局按钮");

  await playerPage.waitForSelector(".waiting-page", { timeout: 30000 });
  roomId = await playerPage.evaluate(() => {
    const el = document.querySelector(".waiting-code");
    return (el?.childNodes?.[0]?.textContent || "").trim().replace(/[^A-Za-z0-9]/g, "");
  });
  if (!roomId) throw new Error("未能读取测试房间号");
  roomCreated = true;
  report.room.created = true;
  report.room.roomId = roomId;
  log("玩家已创建房间", roomId);
  const playerWaitingShot = await shot(playerPage, "player-waiting-1440x1000");

  // 管理端应通过 adminRoomList 实时收到房间
  await adminPage.waitForFunction(
    (rid) => document.body.innerText.includes(rid),
    { timeout: 20000 },
    roomId
  );
  report.room.adminSawWaiting = true;
  const adminRoomsShot = await shot(adminPage, "rooms-with-test-room-1440x1000");

  // 点击目标房间卡片里的「进入」
  const clickedEnter = await adminPage.evaluate((rid) => {
    const candidates = [...document.querySelectorAll("div")].filter((d) => {
      const t = d.textContent || "";
      return t.includes(rid) && t.includes("人数") && d.querySelector("button");
    });
    // 取包含按钮的最小卡片
    candidates.sort((a, b) => a.querySelectorAll("*").length - b.querySelectorAll("*").length);
    const card = candidates[0];
    if (!card) return false;
    const btn = [...card.querySelectorAll("button")].find((b) => (b.textContent || "").trim() === "进入");
    if (!btn) return false;
    btn.click();
    return true;
  }, roomId);
  if (!clickedEnter) throw new Error("管理端房间卡片里找不到进入按钮");
  await adminPage.waitForFunction(
    (rid) => document.body.innerText.includes(`Room: ${rid}`) && document.body.innerText.includes("阶段:"),
    { timeout: 20000 },
    roomId
  );
  await sleep(800);
  const adminGameWaitingBody = await adminPage.evaluate(() => document.body.innerText.replace(/\s+/g, " ").slice(0, 1200));
  report.room.adminGameView = {
    shot: await shot(adminPage, "room-waiting-1440x1000"),
    bodySnippet: adminGameWaitingBody,
    hasPlayerMonitor: adminGameWaitingBody.includes("玩家实时监控"),
    hasAiPanel: adminGameWaitingBody.includes("AI 玩家"),
  };
  if (!report.room.adminGameView.hasPlayerMonitor) {
    report.defects.push({ severity: "中", area: "管理端观战", detail: "进入房间后未见玩家实时监控面板" });
  }
  if (!report.room.adminGameView.hasAiPanel) {
    report.defects.push({ severity: "中", area: "管理端观战", detail: "进入房间后未见 AI 玩家面板" });
  }

  // 玩家开局（房主自助）
  log("玩家点击开始对局");
  const startClicked = await playerPage.evaluate(() => {
    const b = [...document.querySelectorAll("button")].find((x) =>
      (x.textContent || "").includes("开始对局")
    );
    if (!b) return false;
    b.click();
    return true;
  });
  if (!startClicked) {
    report.playerErrors.push("玩家等待房找不到开始对局按钮");
    throw new Error("找不到开始对局按钮");
  }

  // 管理端轮询阶段变化 + 玩家错误
  const phaseDeadline = Date.now() + 180000;
  let lastPhase = null;
  let sawStarted = false;
  while (Date.now() < phaseDeadline) {
    const state = await adminPage.evaluate(() => {
      const t = document.body.innerText;
      const m = t.match(/阶段:\s*([^\n·]+)/);
      return { phase: m ? m[1].trim() : null, text: t.replace(/\s+/g, " ") };
    });
    const pErr = await playerPage.evaluate(() => {
      const alerts = [...document.querySelectorAll('[role="alert"]')].map((e) => e.innerText.trim());
      return alerts.filter(Boolean);
    });
    if (pErr.length) {
      for (const e of pErr) if (!report.playerErrors.includes(e)) report.playerErrors.push(e);
    }
    if (state.phase && state.phase !== "等候开局") {
      if (!report.room.phasesSeen.includes(state.phase)) {
        report.room.phasesSeen.push(state.phase);
        log("管理端看到阶段更新:", state.phase);
      }
      sawStarted = true;
      break;
    }
    if (pErr.length) {
      log("玩家开局报错:", pErr.join(" | ").slice(0, 300));
      break;
    }
    await sleep(2000);
  }
  if (!sawStarted) {
    const finalText = await adminPage.evaluate(() => document.body.innerText.replace(/\s+/g, " ").slice(0, 800));
    report.room.startFailureText = finalText;
    report.defects.push({
      severity: "高",
      area: "开局/实时同步",
      detail: "玩家点击开始后 180 秒内管理端阶段未离开「等候开局」",
      data: { playerErrors: report.playerErrors, adminSnippet: finalText },
    });
  } else {
    report.room.adminSawLiveUpdate = true;
  }

  // 继续观察阶段推进（最多 25 秒），并采集玩家/AI 状态
  const observeUntil = Date.now() + 25000;
  while (Date.now() < observeUntil) {
    const phase = await adminPage.evaluate(() => {
      const m = document.body.innerText.match(/阶段:\s*([^\n·]+)/);
      return m ? m[1].trim() : null;
    });
    if (phase && !report.room.phasesSeen.includes(phase)) {
      report.room.phasesSeen.push(phase);
      log("管理端看到阶段推进:", phase);
    }
    await sleep(2000);
  }
  await sleep(500);

  report.room.startedView = await adminPage.evaluate(() => {
    const t = document.body.innerText;
    const aiMatch = t.match(/(\d+)\s*名 AI 在座/);
    const h2 = [...document.querySelectorAll("h2")].find((h) => (h.textContent || "").includes("玩家实时监控"));
    const table = h2?.closest("div")?.parentElement?.querySelector("table");
    const rows = table ? [...table.querySelectorAll("tbody tr")].map((tr) => (tr.innerText || "").replace(/\s+/g, " ").trim().slice(0, 140)) : [];
    const aiLabel = [...document.querySelectorAll("span")].find((s) => (s.textContent || "").includes("AI 玩家"));
    const aiPanel = aiLabel?.closest("div")?.parentElement?.innerText?.replace(/\s+/g, " ").slice(0, 400) ?? "";
    const phaseMatch = t.match(/阶段:\s*([^\n·]+)/);
    const eraMatch = t.match(/Era\s*(\d+)\s*·\s*R(\d+)/);
    return {
      phase: phaseMatch ? phaseMatch[1].trim() : null,
      eraRound: eraMatch ? `Era ${eraMatch[1]} R${eraMatch[2]}` : null,
      aiSeatsText: aiMatch ? aiMatch[0] : null,
      playerRows: rows,
      aiPanelSnippet: aiPanel,
      hasReissueEntry: t.includes("补发"),
      hasPreflightFailure: /AI.*(失败|不可用|连接失败)/.test(t),
    };
  });
  log("管理端开局状态:", JSON.stringify(report.room.startedView).slice(0, 500));
  report.room.startedShot = await shot(adminPage, "room-started-1440x1000");

  if (report.room.startedView.playerRows.length === 0) {
    report.defects.push({ severity: "中", area: "管理端观战", detail: "开局后玩家实时监控表无数据行" });
  }
  if (report.room.startedView.phase === "等候开局") {
    report.defects.push({ severity: "高", area: "管理端观战", detail: "开局后管理端阶段仍显示等候开局" });
  }

  // ---------- 4. 响应式检查 ----------
  // 4a 390x844 观战页
  await adminPage.setViewport({ width: 390, height: 844 });
  await sleep(900);
  report.responsive.room390 = {
    layout: await measureLayout(adminPage),
    buttons: await checkKeyButtons(adminPage, ["返回", "解散", "系统自动主持"]),
    shot: await shot(adminPage, "room-390x844"),
  };
  if (report.responsive.room390.layout.horizontalOverflow) {
    report.defects.push({
      severity: "中",
      area: "移动端观战页",
      detail: `390x844 下文档横向溢出 (scrollWidth=${report.responsive.room390.layout.scrollWidth})`,
      data: report.responsive.room390.layout.overflowButtons,
    });
  }
  const badBtns390 = report.responsive.room390.buttons.filter((b) => b.found && !b.inViewportX);
  if (badBtns390.length) {
    report.defects.push({ severity: "中", area: "移动端观战页", detail: "关键按钮横向溢出视口", data: badBtns390 });
  }

  // ---------- 5. 清理：管理员解散测试房间 ----------
  await adminPage.setViewport({ width: 1440, height: 1000 });
  await sleep(500);
  const dissolveClicked = await adminPage.evaluate(() => {
    const b = [...document.querySelectorAll("button")].find((x) => (x.textContent || "").includes("解散"));
    if (!b) return false;
    b.click();
    return true;
  });
  if (dissolveClicked) {
    await sleep(1500);
    log("已点击解散测试房间（确认框自动接受）");
  }
  await adminPage.waitForFunction(
    (rid) => document.body.innerText.includes("当前活跃房间") && !document.body.innerText.includes(`Room: ${rid}`),
    { timeout: 20000 },
    roomId
  ).catch(() => {
    report.defects.push({ severity: "低", area: "清理", detail: "解散后管理端未在 20 秒内回到房间列表" });
  });

  // 4b 390x844 房间列表（清理后）
  await adminPage.setViewport({ width: 390, height: 844 });
  await sleep(900);
  report.responsive.rooms390 = {
    layout: await measureLayout(adminPage),
    buttons: await checkKeyButtons(adminPage, ["历史场次", "图片资源管理", "退出登录"]),
    shot: await shot(adminPage, "rooms-390x844"),
  };
  if (report.responsive.rooms390.layout.horizontalOverflow) {
    report.defects.push({
      severity: "中",
      area: "移动端房间列表",
      detail: `390x844 下文档横向溢出 (scrollWidth=${report.responsive.rooms390.layout.scrollWidth})`,
    });
  }
  const badBtnsRooms = report.responsive.rooms390.buttons.filter((b) => b.found && (!b.inViewportX || !b.hitSelf));
  if (badBtnsRooms.length) {
    report.defects.push({ severity: "中", area: "移动端房间列表", detail: "关键按钮溢出或不可点击", data: badBtnsRooms });
  }

  // 补充证据：清理后的房间列表里测试房间应消失
  report.room.dissolved = await adminPage.evaluate(
    (rid) => !document.body.innerText.includes(rid),
    roomId
  );
}

const hardTimer = setTimeout(async () => {
  log("硬超时触发，强制关闭浏览器");
  try {
    await browser?.close();
  } catch {
    /* ignore */
  }
  console.log(JSON.stringify({ hardTimeout: true, report }, null, 2));
  process.exit(1);
}, HARD_TIMEOUT_MS);

try {
  await main();
} catch (e) {
  report.fatalError = String(e?.stack || e).slice(0, 2000);
  log("测试异常:", String(e?.message || e));
} finally {
  clearTimeout(hardTimer);
  try {
    await browser?.close();
  } catch {
    /* ignore */
  }
  report.room.roomIdCreated = roomCreated ? roomId : null;
  report.summary = {
    adminLogin: report.adminLogin.ok,
    pages: Object.fromEntries(Object.entries(report.pages).map(([k, v]) => [k, v?.ok ?? null])),
    roomCreated,
    adminSawWaiting: report.room.adminSawWaiting,
    adminSawLiveUpdate: report.room.adminSawLiveUpdate,
    phasesSeen: report.room.phasesSeen,
    dissolved: report.room.dissolved ?? false,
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
