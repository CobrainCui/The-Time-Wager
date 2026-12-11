/**
 * 只读观察现有活跃房间：验证管理端能实时看到阶段/玩家/AI/日志更新。
 * 不创建、不解散、不修改任何房间；仅 adminSpectate -> 返回。
 */
import puppeteer from "./node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const ADMIN_URL = "https://admin.guangyinduidu.com/";
const TOKEN = process.env.ADMIN_TOKEN || "";
const OBSERVE_RID = process.env.OBSERVE_RID || "";
const TAG = "qa-live";
const HARD_TIMEOUT_MS = 5 * 60 * 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);

const report = {
  adminLogin: false,
  candidates: [],
  pickedRoom: null,
  initial: null,
  observations: [],
  changeDetected: false,
  changeEvidence: [],
  responsiveRoom390: null,
  consoleErrors: [], pageErrors: [], failedRequests: [], httpErrors: [], defects: [],
};

let browser;
function attach(page) {
  page.on("console", (m) => { if (m.type() === "error") { report.consoleErrors.push(m.text()); log("[console error]", m.text().slice(0, 180)); } });
  page.on("pageerror", (e) => { report.pageErrors.push(String(e?.message || e)); log("[pageerror]", String(e?.message || e).slice(0, 250)); });
  page.on("requestfailed", (r) => { report.failedRequests.push({ url: r.url(), error: r.failure()?.errorText }); });
  page.on("response", (r) => { if (r.status() >= 400) report.httpErrors.push({ url: r.url(), status: r.status() }); });
  page.on("dialog", async (d) => { log("[dialog]", d.type(), d.message().slice(0, 120)); try { await d.accept(); } catch {} });
}

async function snapshot(page) {
  return page.evaluate(() => {
    const t = document.body.innerText;
    const h2 = [...document.querySelectorAll("h2")].find((h) => (h.textContent || "").includes("玩家实时监控"));
    const table = h2?.closest("div")?.parentElement?.querySelector("table");
    const logEl = [...document.querySelectorAll("*")].find((el) => (el.textContent || "").includes("📜 游戏日志") && el.children.length === 0);
    const logIdx = t.indexOf("📜 游戏日志");
    const logText = logEl ? logEl.innerText : (logIdx >= 0 ? t.slice(logIdx, logIdx + 2500) : "");
    const timer = (t.match(/⏱\s*\d+:\d+[^\n]*/) || [])[0] ?? null;
    const phase = (t.match(/阶段:\s*([^\n·]+)/) || [])[1]?.trim() ?? null;
    const aiSeats = (t.match(/\d+\s*名 AI 在座/) || [])[0] ?? null;
    const lines = logText.split("\n").map((s) => s.trim()).filter(Boolean);
    const playerRows = table ? [...table.querySelectorAll("tbody tr")].map((tr) => (tr.innerText || "").replace(/\s+/g, " ").trim().slice(0, 100)) : [];
    return {
      phase,
      timer,
      aiSeats,
      locked: (t.match(/已锁定\s*\d+\/\d+/) || [])[0] ?? null,
      playerRows,
      logLineCount: lines.length,
      logTail: lines.slice(-4),
      logSample: lines.slice(0, 2),
      hasAiFailure: t.includes("模型失败") || t.includes("AI 故障") || /已暂停/.test(t),
    };
  });
}

async function main() {
  browser = await puppeteer.launch({
    executablePath: CHROME, headless: "new",
    args: ["--no-sandbox", "--disable-gpu", "--window-size=1440,1000"],
    defaultViewport: { width: 1440, height: 1000 },
  });
  const page = await browser.newPage();
  attach(page);

  await page.goto(ADMIN_URL, { waitUntil: "domcontentloaded", timeout: 45000 });
  await page.waitForSelector('input[type="password"]', { timeout: 30000 });
  await page.type('input[type="password"]', TOKEN, { delay: 20 });
  await page.click('button[type="submit"]');
  await page.waitForFunction(() => document.body.innerText.includes("当前活跃房间"), { timeout: 40000 });
  report.adminLogin = true;
  log("登录成功");

  // 解析房间卡片，选择非「游戏结束/等候开局」的活跃房间（只读观察）
  report.candidates = await page.evaluate(() => {
    return [...document.querySelectorAll("button")]
      .filter((b) => (b.textContent || "").trim() === "进入")
      .map((b) => {
        const card = b.parentElement;
        const txt = (card?.textContent || "").replace(/\s+/g, " ").trim();
        const id = (txt.match(/^([A-Z0-9]{5,})/) || [])[1] ?? null;
        const phase = (txt.match(/阶段：([^\s]+)/) || [])[1] ?? null;
        const players = (txt.match(/人数：(\d+)\s*\/\s*6/) || [])[1] ?? null;
        return { id, phase, players, text: txt.slice(0, 80) };
      });
  });
  log("现有房间:", JSON.stringify(report.candidates));
  const chosen = (OBSERVE_RID && report.candidates.find((c) => c.id === OBSERVE_RID))
    || report.candidates.find((c) => c.id && c.phase && c.phase !== "游戏结束" && c.phase !== "等候开局")
    || report.candidates.find((c) => c.id && c.phase !== "游戏结束")
    || report.candidates[0];
  if (!chosen) throw new Error("当前无活跃房间可观察");
  report.pickedRoom = chosen;
  log("选择观察房间:", JSON.stringify(chosen));

  let entered = false;
  for (let i = 0; i < 4 && !entered; i++) {
    const clicked = await page.evaluate((rid) => {
      const btn = [...document.querySelectorAll("button")].find(
        (b) => (b.textContent || "").trim() === "进入" && (b.parentElement?.textContent || "").includes(rid)
      );
      if (!btn) return false;
      btn.click();
      return true;
    }, chosen.id);
    log(`进入尝试 ${i + 1}:`, clicked);
    await sleep(2500);
    entered = await page.evaluate((rid) => document.body.innerText.includes(`Room: ${rid}`), chosen.id);
  }
  if (!entered) throw new Error("进入活跃房间失败");
  await sleep(800);
  report.initial = await snapshot(page);
  log("初始状态:", JSON.stringify(report.initial).slice(0, 600));
  await page.screenshot({ path: `scratch/${TAG}-room-1440x1000.png` });
  log("截图", `scratch/${TAG}-room-1440x1000.png`);

  // 只读观察 90 秒，记录任何实时变化
  const deadline = Date.now() + 90000;
  let prev = report.initial;
  while (Date.now() < deadline) {
    await sleep(3000);
    const cur = await snapshot(page);
    const changes = [];
    for (const key of ["phase", "timer", "aiSeats", "locked", "logLineCount", "hasAiFailure"]) {
      if (JSON.stringify(cur[key]) !== JSON.stringify(prev[key])) changes.push({ key, from: prev[key], to: cur[key] });
    }
    if (JSON.stringify(cur.playerRows) !== JSON.stringify(prev.playerRows)) changes.push({ key: "playerRows", from: prev.playerRows, to: cur.playerRows });
    if (JSON.stringify(cur.logTail) !== JSON.stringify(prev.logTail)) changes.push({ key: "logTail", from: prev.logTail, to: cur.logTail });
    if (changes.length) {
      const newKeys = changes.filter((c) => !report.changeEvidence.some((set) => set.some((old) => old.key === c.key)));
      if (newKeys.length) {
        report.changeDetected = true;
        report.changeEvidence.push(newKeys);
        log("检测到实时变化:", JSON.stringify(newKeys).slice(0, 400));
      }
      // 阶段或日志变化作为强证据；倒计时变化只记录一次
      if (changes.some((c) => c.key === "phase" || c.key === "logLineCount")) break;
    }
    prev = cur;
    report.observations.push({ at: new Date().toISOString(), phase: cur.phase, timer: cur.timer, locked: cur.locked, logLineCount: cur.logLineCount });
  }
  if (!report.changeDetected) {
    report.defects.push({ severity: "中", area: "管理端实时同步", detail: "只读观察 90 秒内未检测到阶段/日志/玩家/AI 状态变化" });
  }
  await page.screenshot({ path: `scratch/${TAG}-room-after-90s-1440x1000.png` });
  log("截图", `scratch/${TAG}-room-after-90s-1440x1000.png`);

  // 390x844 观战页可用性
  await page.setViewport({ width: 390, height: 844 });
  await sleep(900);
  report.responsiveRoom390 = await page.evaluate(() => {
    const vw = window.innerWidth;
    const doc = document.documentElement;
    const buttons = [...document.querySelectorAll("button")].map((b) => {
      const r = b.getBoundingClientRect();
      return { text: (b.textContent || "").replace(/\s+/g, " ").trim().slice(0, 20), x: Math.round(r.x), right: Math.round(r.right), w: Math.round(r.width) };
    }).filter((b) => b.w > 0);
    const key = ["返回", "解散", "系统自动主持"].map((t) => {
      const b = [...document.querySelectorAll("button")].find((x) => (x.textContent || "").replace(/\s+/g, " ").trim().includes(t));
      if (!b) return { label: t, found: false };
      b.scrollIntoView({ block: "center" });
      const r = b.getBoundingClientRect();
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return { label: t, found: true, inViewportX: r.x >= -1 && r.right <= vw + 1, hitSelf: !!hit && (hit === b || b.contains(hit)), rect: { x: Math.round(r.x), right: Math.round(r.right) } };
    });
    return { vw, scrollWidth: doc.scrollWidth, horizontalOverflow: doc.scrollWidth > vw + 1, overflowButtons: buttons.filter((b) => b.right > vw + 1 || b.x < -1).slice(0, 10), key };
  });
  await page.screenshot({ path: `scratch/${TAG}-room-390x844.png` });
  log("截图", `scratch/${TAG}-room-390x844.png`);
  if (report.responsiveRoom390.horizontalOverflow) {
    report.defects.push({ severity: "中", area: "移动端观战页", detail: `390x844 文档横向溢出 scrollWidth=${report.responsiveRoom390.scrollWidth}` });
  }
  const bad = report.responsiveRoom390.key.filter((k) => k.found && (!k.inViewportX || !k.hitSelf));
  if (bad.length) report.defects.push({ severity: "中", area: "移动端观战页", detail: "关键按钮溢出/不可点击", data: bad });

  // 只读退出，不做任何修改
  await page.setViewport({ width: 1440, height: 1000 });
  await sleep(500);
  const back = await page.evaluate(() => {
    const b = [...document.querySelectorAll("button")].find((x) => (x.textContent || "").includes("返回"));
    if (!b) return false;
    b.click();
    return true;
  });
  report.exitedReadOnly = back;
  await sleep(1500);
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
    adminLogin: report.adminLogin,
    pickedRoom: report.pickedRoom,
    initialPhase: report.initial?.phase ?? null,
    initialAiSeats: report.initial?.aiSeats ?? null,
    initialPlayerRows: report.initial?.playerRows?.length ?? 0,
    initialHasAiFailure: report.initial?.hasAiFailure ?? null,
    changeDetected: report.changeDetected,
    changeEvidenceCount: report.changeEvidence.length,
    responsiveRoom390: report.responsiveRoom390 ? { overflow: report.responsiveRoom390.horizontalOverflow, scrollWidth: report.responsiveRoom390.scrollWidth } : null,
    exitedReadOnly: report.exitedReadOnly ?? false,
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
