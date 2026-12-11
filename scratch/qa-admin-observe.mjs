/**
 * 生产管理站点观战验证：观察已自动开局的测试房 RRCFA（不新建房间）。
 * 验证：进入观战、玩家/AI 面板、AI 配置/补发入口、管理端跳过阶段触发实时更新、
 *      1440x1000 与 390x844 可用性、错误收集、解散清理。
 */
import puppeteer from "./node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const ADMIN_URL = "https://admin.guangyinduidu.com/";
const TOKEN = process.env.ADMIN_TOKEN || "";
const RID = process.env.RID || "RRCFA";
const TAG = "qa-observe";
const HARD_TIMEOUT_MS = 6 * 60 * 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const startedAt = Date.now();
const log = (...a) => console.log(`[${((Date.now() - startedAt) / 1000).toFixed(1)}s]`, ...a);

const report = {
  adminLogin: { ok: false },
  room: { roomId: RID, entered: false, phasesSeen: [], adminActions: [], liveUpdateObserved: false },
  panels: {},
  responsive: {},
  consoleErrors: [], pageErrors: [], failedRequests: [], httpErrors: [], defects: [],
};
const ignoredHttp = (url) => /uploads_personas\//.test(url);

function attach(page, label) {
  page.on("console", (m) => {
    if (m.type() === "error") {
      report.consoleErrors.push({ source: label, text: m.text() });
      log(`[console error][${label}]`, m.text().slice(0, 180));
    }
  });
  page.on("pageerror", (e) => {
    report.pageErrors.push({ source: label, text: String(e?.message || e) });
    log(`[pageerror][${label}]`, String(e?.message || e).slice(0, 250));
  });
  page.on("requestfailed", (r) => {
    report.failedRequests.push({ source: label, url: r.url(), error: r.failure()?.errorText });
    log(`[requestfailed][${label}]`, r.url().slice(0, 140), r.failure()?.errorText);
  });
  page.on("response", (r) => {
    if (r.status() >= 400) {
      const url = r.url();
      report.httpErrors.push({ source: label, url, status: r.status(), knownMissingAsset: ignoredHttp(url) });
      if (!ignoredHttp(url)) log(`[http ${r.status()}][${label}]`, url.slice(0, 140));
    }
  });
  page.on("dialog", async (d) => {
    log(`[dialog][${label}]`, d.type(), d.message().slice(0, 100));
    try { await d.accept(); } catch {}
  });
}

async function shot(page, name) {
  const path = `scratch/${TAG}-${name}.png`;
  await page.screenshot({ path, fullPage: false });
  log("截图", path);
  return path;
}

async function clickText(page, text) {
  return page.evaluate((t) => {
    const b = [...document.querySelectorAll("button")].find((x) => (x.textContent || "").replace(/\s+/g, " ").trim().includes(t));
    if (!b) return false;
    b.click();
    return true;
  }, text);
}

async function phaseOf(page) {
  return page.evaluate(() => (document.body.innerText.match(/阶段:\s*([^\n·]+)/) || [])[1]?.trim() ?? null);
}

async function measure(page) {
  return page.evaluate(() => {
    const vw = window.innerWidth;
    const doc = document.documentElement;
    const buttons = [...document.querySelectorAll("button")].map((b) => {
      const r = b.getBoundingClientRect();
      return { text: (b.textContent || "").replace(/\s+/g, " ").trim().slice(0, 22), x: Math.round(r.x), right: Math.round(r.right), w: Math.round(r.width), h: Math.round(r.height), visible: r.width > 0 && r.height > 0 };
    }).filter((b) => b.visible);
    return {
      vw, scrollWidth: doc.scrollWidth, horizontalOverflow: doc.scrollWidth > vw + 1,
      overflowButtons: buttons.filter((b) => b.right > vw + 1 || b.x < -1).slice(0, 12),
      buttonCount: buttons.length,
    };
  });
}

async function keyButtons(page, labels) {
  const out = [];
  for (const label of labels) {
    out.push(await page.evaluate((t) => {
      const b = [...document.querySelectorAll("button")].find((x) => (x.textContent || "").replace(/\s+/g, " ").trim().includes(t));
      if (!b) return { label: t, found: false };
      b.scrollIntoView({ block: "center", inline: "nearest" });
      const r = b.getBoundingClientRect();
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return {
        label: t, found: true,
        rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), right: Math.round(r.right) },
        inViewportX: r.x >= -1 && r.right <= window.innerWidth + 1,
        hitSelf: !!hit && (hit === b || b.contains(hit)),
      };
    }, label));
  }
  return out;
}

let browser;

async function main() {
  browser = await puppeteer.launch({
    executablePath: CHROME, headless: "new",
    args: ["--no-sandbox", "--disable-gpu", "--window-size=1440,1000"],
    defaultViewport: { width: 1440, height: 1000 },
  });
  const page = await browser.newPage();
  attach(page, "admin");

  await page.goto(ADMIN_URL, { waitUntil: "domcontentloaded", timeout: 45000 });
  await page.waitForSelector('input[type="password"]', { timeout: 30000 });
  await page.type('input[type="password"]', TOKEN, { delay: 20 });
  await page.click('button[type="submit"]');
  await page.waitForFunction(() => document.body.innerText.includes("当前活跃房间"), { timeout: 40000 });
  report.adminLogin.ok = true;
  report.adminLogin.shot = await shot(page, "rooms-1440x1000");
  const listText = await page.evaluate(() => document.body.innerText.replace(/\s+/g, " "));
  if (!listText.includes(RID)) throw new Error(`测试房 ${RID} 不存在（可能已解散）`);
  log("登录成功，房间列表包含", RID);

  // 进入测试房
  let entered = false;
  for (let attempt = 1; attempt <= 4 && !entered; attempt++) {
    const clicked = await page.evaluate((rid) => {
      const btn = [...document.querySelectorAll("button")].find(
        (b) => (b.textContent || "").trim() === "进入" && (b.parentElement?.textContent || "").includes(rid)
      );
      if (!btn) return false;
      btn.click();
      return true;
    }, RID);
    log(`进入尝试 ${attempt}:`, clicked);
    await sleep(2500);
    entered = await page.evaluate((rid) => document.body.innerText.includes(`Room: ${rid}`), RID);
  }
  if (!entered) {
    report.room.enterFailureBody = await page.evaluate(() => document.body.innerText.replace(/\s+/g, " ").slice(0, 800));
    await shot(page, "enter-failure");
    throw new Error("进入房间后未渲染观战页");
  }
  report.room.entered = true;
  await sleep(700);

  const initialPhase = await phaseOf(page);
  report.room.phasesSeen.push(initialPhase);
  report.panels.initial = await page.evaluate(() => {
    const t = document.body.innerText;
    const h2 = [...document.querySelectorAll("h2")].find((h) => (h.textContent || "").includes("玩家实时监控"));
    const table = h2?.closest("div")?.parentElement?.querySelector("table");
    const aiLabel = [...document.querySelectorAll("span")].find((s) => (s.textContent || "").includes("AI 玩家"));
    return {
      header: (t.match(/👑 管理控制台[^\n]*/) || [])[0] ?? null,
      phase: (t.match(/阶段:\s*([^\n·]+)/) || [])[1]?.trim() ?? null,
      eraRound: (t.match(/Era\s*\d+\s*·\s*R\d+/) || [])[0] ?? null,
      playerRows: table ? [...table.querySelectorAll("tbody tr")].map((tr) => (tr.innerText || "").replace(/\s+/g, " ").trim().slice(0, 120)) : [],
      hasPlayerMonitor: t.includes("玩家实时监控"),
      hasAiPanel: t.includes("AI 玩家"),
      aiSeats: (t.match(/\d+\s*名 AI 在座/) || [])[0] ?? null,
      aiPanelSnippet: aiLabel?.closest("div")?.parentElement?.innerText?.replace(/\s+/g, " ").slice(0, 350) ?? "",
      aiControlButtons: [...document.querySelectorAll("button")].map((b) => (b.textContent || "").trim()).filter((s) => /添加 AI|补满到 6 人|检测 AI 连接|重试故障 AI|清空 AI/.test(s)),
      hasReissueButton: [...document.querySelectorAll("button")].some((b) => (b.textContent || "").trim() === "补发"),
      hasPlayerAdjust: t.includes("给钱/扣钱") && t.includes("项目调整"),
      topButtons: [...document.querySelectorAll("button")].map((b) => (b.textContent || "").trim()).filter((s) => /系统自动主持|教程|开局|拍卖|跳过|导出数据|解散|返回/.test(s)).slice(0, 12),
    };
  });
  report.panels.initial.shot = await shot(page, "room-1440x1000");
  log("初始观战状态:", JSON.stringify({ phase: report.panels.initial.phase, aiSeats: report.panels.initial.aiSeats, players: report.panels.initial.playerRows.length }).slice(0, 300));
  if (!report.panels.initial.hasPlayerMonitor) report.defects.push({ severity: "中", area: "管理端观战", detail: "未见玩家实时监控面板" });
  if (!report.panels.initial.hasAiPanel) report.defects.push({ severity: "中", area: "管理端观战", detail: "未见 AI 玩家面板" });
  if (!report.panels.initial.hasReissueButton) report.defects.push({ severity: "低", area: "管理端补发卡", detail: "未见「补发」入口" });
  if (report.panels.initial.aiControlButtons.length < 3) report.defects.push({ severity: "低", area: "管理端 AI 配置", detail: "AI 配置按钮不完整", data: report.panels.initial.aiControlButtons });

  // 管理端主动推进阶段，验证实时更新
  for (let step = 1; step <= 3; step++) {
    const before = await phaseOf(page);
    const clicked = await page.evaluate(() => {
      const b = [...document.querySelectorAll("button")].find((x) => {
        const s = (x.textContent || "").replace(/\s+/g, " ").trim();
        return s.includes("跳过") || s.includes("结束拍卖");
      });
      if (!b) return { ok: false };
      b.click();
      return { ok: true, text: (b.textContent || "").trim() };
    });
    if (!clicked.ok) { log("当前阶段无「跳过/结束拍卖」按钮，停止推进"); break; }
    log(`管理端点击「${clicked.text}」，当前阶段 ${before}`);
    let after = before;
    const waitUntil = Date.now() + 15000;
    while (Date.now() < waitUntil) {
      await sleep(1200);
      after = await phaseOf(page);
      if (after && after !== before) break;
    }
    report.room.adminActions.push({ before, action: clicked.text, after, changed: after !== before });
    if (after && !report.room.phasesSeen.includes(after)) report.room.phasesSeen.push(after);
    log(`阶段变化: ${before} -> ${after}`);
    if (after === before) {
      report.defects.push({ severity: "中", area: "管理端实时同步", detail: `管理端点击「${clicked.text}」后 15 秒内阶段未变化`, data: { before, after } });
      break;
    }
    report.room.liveUpdateObserved = true;
    await sleep(800);
  }
  report.panels.afterActions = await page.evaluate(() => {
    const t = document.body.innerText;
    const h2 = [...document.querySelectorAll("h2")].find((h) => (h.textContent || "").includes("玩家实时监控"));
    const table = h2?.closest("div")?.parentElement?.querySelector("table");
    return {
      phase: (t.match(/阶段:\s*([^\n·]+)/) || [])[1]?.trim() ?? null,
      playerRows: table ? [...table.querySelectorAll("tbody tr")].map((tr) => (tr.innerText || "").replace(/\s+/g, " ").trim().slice(0, 110)) : [],
      aiSeats: (t.match(/\d+\s*名 AI 在座/) || [])[0] ?? null,
      hasAiFailurePause: t.includes("模型失败") || /AI.*(已暂停|失败)/.test(t),
    };
  });
  report.panels.afterActionsShot = await shot(page, "room-after-actions-1440x1000");

  // 390x844 观战页
  await page.setViewport({ width: 390, height: 844 });
  await sleep(900);
  report.responsive.room390 = {
    layout: await measure(page),
    buttons: await keyButtons(page, ["返回", "解散", "系统自动主持"]),
    shot: await shot(page, "room-390x844"),
  };
  if (report.responsive.room390.layout.horizontalOverflow) {
    report.defects.push({ severity: "中", area: "移动端观战页", detail: `390x844 文档横向溢出 scrollWidth=${report.responsive.room390.layout.scrollWidth}`, data: report.responsive.room390.layout.overflowButtons });
  }
  const badRoom = report.responsive.room390.buttons.filter((b) => b.found && (!b.inViewportX || !b.hitSelf));
  if (badRoom.length) report.defects.push({ severity: "中", area: "移动端观战页", detail: "关键按钮溢出/不可点击", data: badRoom });

  // 1440 解散测试房
  await page.setViewport({ width: 1440, height: 1000 });
  await sleep(600);
  report.room.dissolveClicked = await clickText(page, "解散");
  await sleep(1500);
  report.room.dissolved = await page.waitForFunction(
    (rid) => document.body.innerText.includes("当前活跃房间") && !document.body.innerText.includes(rid),
    { timeout: 20000 }, RID
  ).then(() => true).catch(() => false);
  if (!report.room.dissolved) report.defects.push({ severity: "中", area: "清理", detail: "解散测试房后未回到房间列表" });

  // 390x844 房间列表
  await page.setViewport({ width: 390, height: 844 });
  await sleep(900);
  report.responsive.rooms390 = {
    layout: await measure(page),
    buttons: await keyButtons(page, ["历史场次", "图片资源管理", "退出登录"]),
    shot: await shot(page, "rooms-390x844"),
  };
  if (report.responsive.rooms390.layout.horizontalOverflow) {
    report.defects.push({ severity: "中", area: "移动端房间列表", detail: `390x844 文档横向溢出 scrollWidth=${report.responsive.rooms390.layout.scrollWidth}` });
  }
  const badList = report.responsive.rooms390.buttons.filter((b) => b.found && (!b.inViewportX || !b.hitSelf));
  if (badList.length) report.defects.push({ severity: "中", area: "移动端房间列表", detail: "关键按钮溢出/不可点击", data: badList });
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
  report.fatalError = String(e?.stack || e).slice(0, 1200);
  log("测试异常:", String(e?.message || e));
} finally {
  clearTimeout(hardTimer);
  try { await browser?.close(); } catch {}
  report.summary = {
    adminLogin: report.adminLogin.ok,
    entered: report.room.entered,
    initialPhase: report.panels.initial?.phase ?? null,
    aiSeats: report.panels.initial?.aiSeats ?? null,
    playerRows: report.panels.initial?.playerRows?.length ?? 0,
    hasAiConfig: (report.panels.initial?.aiControlButtons?.length ?? 0) > 0,
    hasReissue: report.panels.initial?.hasReissueButton ?? false,
    adminActions: report.room.adminActions,
    phasesSeen: report.room.phasesSeen,
    liveUpdateObserved: report.room.liveUpdateObserved,
    responsiveRoom390: report.responsive.room390 ? { overflow: report.responsive.room390.layout.horizontalOverflow, scrollWidth: report.responsive.room390.layout.scrollWidth } : null,
    responsiveRooms390: report.responsive.rooms390 ? { overflow: report.responsive.rooms390.layout.horizontalOverflow, scrollWidth: report.responsive.rooms390.layout.scrollWidth } : null,
    dissolved: report.room.dissolved ?? false,
    consoleErrorCount: report.consoleErrors.length,
    pageErrorCount: report.pageErrors.length,
    failedRequestCount: report.failedRequests.length,
    httpErrorCount: report.httpErrors.length,
    knownMissingAssetErrorCount: report.httpErrors.filter((e) => e.knownMissingAsset).length,
    defectCount: report.defects.length,
  };
  console.log("\n===== QA SUMMARY =====");
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.fatalError ? 1 : 0);
}
