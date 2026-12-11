import puppeteer from "./node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const URL = "https://guangyinduidu.com/";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: "new",
  args: ["--no-sandbox", "--disable-gpu", "--window-size=1440,1000"],
  defaultViewport: { width: 1440, height: 1000 },
});
let closed = false;
const guard = setTimeout(async () => {
  if (closed) return;
  log("HARD TIMEOUT — closing");
  try { await browser.close(); } catch {}
  process.exit(2);
}, 585_000);

const errors = [];
const logs = [];
const dialogs = [];
const induced = [];
let offlineNow = false;
const report = {
  nickname: "拍卖" + Math.floor(Math.random() * 900 + 100),
  room: null,
  created: false,
  groupAlreadyTested: true,
  phases: [],
  offlineCycles: [],
  auction: {},
};

try {
  const page = await browser.newPage();
  page.on("console", (m) => {
    const line = `[${m.type()}] ${m.text()}`;
    logs.push(line);
    if (m.type() === "error") {
      if (offlineNow) induced.push(line);
      else errors.push("[console.error] " + m.text());
    }
  });
  page.on("pageerror", (e) => {
    const s = "[pageerror] " + (e?.stack || e?.message || String(e));
    logs.push(s);
    if (!offlineNow) errors.push(s);
  });
  page.on("response", (r) => {
    if (offlineNow) return;
    if (r.status() >= 400 && !r.url().includes("favicon")) errors.push(`[http ${r.status()}] ${r.url()}`);
  });
  page.on("requestfailed", (r) => {
    if (offlineNow) { induced.push(`[reqfail] ${r.url()} ${r.failure()?.errorText || ""}`); return; }
    if (!r.url().includes("favicon")) errors.push(`[reqfail] ${r.url()} ${r.failure()?.errorText || ""}`);
  });
  page.on("dialog", async (d) => {
    dialogs.push({ type: d.type(), message: d.message() });
    try { await d.accept(); } catch {}
  });

  await page.goto(URL, { waitUntil: "networkidle2", timeout: 40000 });
  await page.waitForSelector('input[aria-label="昵称"]', { timeout: 20000 });
  await sleep(800);
  await page.click('input[aria-label="昵称"]');
  await page.type('input[aria-label="昵称"]', report.nickname, { delay: 30 });
  await sleep(500);
  await page.evaluate(() => {
    [...document.querySelectorAll("button")].find((b) => (b.textContent || "").includes("开始一局"))?.click();
  });
  log("clicked 开始一局 as", report.nickname);

  let joinState = null;
  for (let i = 0; i < 30; i++) {
    await sleep(1000);
    joinState = await page.evaluate(() => {
      const text = document.body.innerText;
      const alert = document.querySelector('[role="alert"]')?.textContent?.trim() || null;
      const m = text.match(/房间号\s*([A-Z0-9]{6})/);
      return {
        alert,
        room: m ? m[1] : null,
        hasStart: [...document.querySelectorAll("button")].some((b) => (b.textContent || "").includes("开始对局")),
        snippet: text.replace(/\n+/g, " | ").slice(0, 200),
      };
    });
    if (i < 5 || joinState.alert || joinState.hasStart) log("create poll", i, JSON.stringify(joinState));
    if (joinState.alert || joinState.hasStart) break;
  }
  report.joinState = joinState;
  await page.screenshot({ path: "scratch/prod-auction-room-created.png" });

  if (joinState.alert) {
    log("ROOM CREATE BLOCKED:", joinState.alert);
    report.blocked = joinState.alert;
    report.errors = errors;
    report.dialogs = dialogs;
    console.log("REPORT", JSON.stringify(report, null, 2));
    throw new Error("room create blocked");
  }
  if (!joinState.hasStart) {
    log("ROOM CREATE DID NOT RESOLVE");
    report.errors = errors;
    console.log("REPORT", JSON.stringify(report, null, 2));
    throw new Error("room create unresolved");
  }
  report.created = true;
  report.room = joinState.room;
  log("ROOM READY", report.room);

  await page.evaluate(() => {
    [...document.querySelectorAll("button")].find((b) => (b.textContent || "").includes("开始对局"))?.click();
  });
  log("clicked 开始对局");
  await sleep(1500);

  const phaseInfo = () => page.evaluate(() => {
    const text = document.body.innerText;
    const btns = [...document.querySelectorAll("button")];
    const lockBtn = btns.find((b) => (b.textContent || "").includes("锁定并提交投资"));
    return {
      hasLock: !!lockBtn,
      lockEnabled: !!lockBtn && !lockBtn.disabled,
      lockedState: /已锁定，本轮将在倒计时结束后结算/.test(text),
      hasReady: btns.some((b) => (b.textContent || "").includes("我准备好了")),
      hasSettle: btns.some((b) => (b.textContent || "").includes("确认战绩")),
      hasStart: btns.some((b) => (b.textContent || "").includes("开始对局")),
      startEnabled: btns.some((b) => (b.textContent || "").includes("开始对局") && !b.disabled),
      hasAuction: !!document.querySelector(".auction-focus-card"),
      hasGameOver: !!document.querySelector(".gameover-page"),
      hasDock: !!document.querySelector(".player-chat-dock"),
      hasTutorial: /教程|播放演示/.test(text) && btns.some((b) => /跳过|开始游戏|完成/.test(b.textContent || "")),
      clock: (text.match(/\d{1,2}:\d{2}/) || [])[0] || null,
      snippet: text.replace(/\n+/g, " | ").slice(0, 200),
    };
  });

  const clickText = (needle, skipDisabled = true) => page.evaluate((n, skip) => {
    const b = [...document.querySelectorAll("button")].find((x) => (x.textContent || "").includes(n));
    if (!b) return { ok: false, reason: "not-found" };
    if (skip && b.disabled) return { ok: false, reason: "disabled" };
    b.click();
    return { ok: true, text: (b.textContent || "").trim().slice(0, 40) };
  }, needle, skipDisabled);

  const waitRejoined = async (maxMs = 20000) => {
    const start = Date.now();
    while (Date.now() - start < maxMs) {
      const s = await page.evaluate(() => {
        const text = document.body.innerText;
        return {
          hasGame: !!document.querySelector(".player-chat-dock, .gameover-page, .auction-focus-card") || /投资决策|时代加成|系统主持/.test(text),
          hasLobby: !!document.querySelector('input[aria-label="昵称"]'),
          text: text.replace(/\n+/g, " | ").slice(0, 120),
        };
      });
      if (s.hasGame) return true;
      if (s.hasLobby) return false;
      await sleep(500);
    }
    return false;
  };

  const goOffline = async (ms, reason) => {
    log("offline for", ms, "ms:", reason);
    offlineNow = true;
    await page.setOfflineMode(true);
    const t0 = Date.now();
    await sleep(ms);
    offlineNow = false;
    await page.setOfflineMode(false);
    const ok = await waitRejoined(22000);
    log("back online, rejoined", ok, "after", Math.round((Date.now() - t0) / 1000), "s");
    const info = await phaseInfo();
    report.offlineCycles.push({ reason, offlineSec: Math.round(ms / 1000), rejoinSec: Math.round((Date.now() - t0) / 1000), rejoinOk: ok, info });
    return { ok, info };
  };

  const runAuctionTests = async () => {
    let card = null;
    for (let i = 0; i < 40; i++) {
      card = await page.evaluate(() => {
        const el = document.querySelector(".auction-focus-card");
        if (!el) return null;
        const r = el.getBoundingClientRect();
        const copy = el.querySelector(".auction-focus-copy");
        const btn = el.querySelector(".buff-desc-expand-btn");
        const descEl = copy?.querySelector("div[style*='font-size']") || copy?.querySelector("div > div:last-child");
        return {
          viewport: { w: innerWidth, h: innerHeight },
          rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), bottom: Math.round(r.bottom) },
          title: copy?.querySelector("div")?.textContent?.trim().slice(0, 80) || null,
          fullText: copy?.innerText || "",
          descLen: copy?.innerText?.length || 0,
          lines: (copy?.innerText || "").split("\n").filter((x) => x.trim()).length,
          expandBtnText: btn?.textContent?.trim() || null,
          hasExpandBtn: !!btn,
          ariaExpanded: btn?.getAttribute("aria-expanded") || null,
          cardInsideViewportX: r.x >= -1 && r.right <= innerWidth + 1,
          cardScrollW: el.scrollWidth, cardClientW: el.clientWidth,
          docScrollW: document.documentElement.scrollWidth, docClientW: document.documentElement.clientWidth,
          expandButtonsOnPage: document.querySelectorAll(".buff-desc-expand-btn").length,
          descFont: descEl ? getComputedStyle(descEl).fontSize : null,
          descLineHeight: descEl ? getComputedStyle(descEl).lineHeight : null,
          descWhiteSpace: descEl ? getComputedStyle(descEl).whiteSpace : null,
        };
      });
      if (card) break;
      await sleep(500);
    }
    if (!card) { report.auction = { reached: false, note: "auction-focus-card never appeared" }; return; }
    report.auction.reached = true;
    report.auction.before = card;
    await page.screenshot({ path: "scratch/prod-auction-collapsed.png" });
    log("auction collapsed", JSON.stringify(card));

    const expandClicked = await page.evaluate(() => {
      const btn = document.querySelector(".auction-focus-card .buff-desc-expand-btn");
      if (!btn) return false;
      btn.click();
      return true;
    });
    await sleep(700);
    const after = await page.evaluate(() => {
      const el = document.querySelector(".auction-focus-card");
      if (!el) return { found: false };
      const r = el.getBoundingClientRect();
      const copy = el.querySelector(".auction-focus-copy");
      const btn = el.querySelector(".buff-desc-expand-btn");
      return {
        found: true,
        rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), bottom: Math.round(r.bottom) },
        descLen: copy?.innerText?.length || 0,
        lines: (copy?.innerText || "").split("\n").filter((x) => x.trim()).length,
        text: (copy?.innerText || "").slice(0, 1200),
        expandBtnText: btn?.textContent?.trim() || null,
        ariaExpanded: btn?.getAttribute("aria-expanded") || null,
        cardInsideViewportX: r.x >= -1 && r.right <= innerWidth + 1,
        cardScrollW: el.scrollWidth, cardClientW: el.clientWidth,
        docScrollW: document.documentElement.scrollWidth, docClientW: document.documentElement.clientWidth,
        bodyScrollH: document.documentElement.scrollHeight,
        bodyClientH: document.documentElement.clientHeight,
      };
    });
    report.auction.expandClicked = expandClicked;
    report.auction.after = after;
    await page.screenshot({ path: "scratch/prod-auction-expanded.png" });
    log("auction expanded", JSON.stringify(after));

    report.auction.otherExpandButtons = await page.evaluate(() => [...document.querySelectorAll(".buff-desc-expand-btn")].filter((b) => !b.closest(".auction-focus-card")).slice(0, 6).map((b) => ({ text: b.textContent.trim(), expanded: b.getAttribute("aria-expanded") })));
  };

  const startedAt = Date.now();
  let firstLockAt = null;
  let lastNote = "";
  let offlineRounds = 0;
  let lastLockAttemptAt = 0;

  while (Date.now() - startedAt < 8 * 60_000) {
    const info = await phaseInfo();
    const note = info.hasAuction ? "AUCTION" : info.hasLock ? "INVESTMENT" : info.hasSettle ? "SETTLEMENT" : info.hasReady ? "ERA_INTRO" : info.hasStart ? "ROOM_WAITING" : info.hasGameOver ? "GAME_OVER" : info.hasTutorial ? "TUTORIAL" : "OTHER";
    if (note !== lastNote) {
      log("phase ->", note, info.snippet);
      report.phases.push({ t: Math.round((Date.now() - startedAt) / 1000), note, snippet: info.snippet });
      lastNote = note;
    }

    if (info.hasAuction) {
      report.auction.reachedAfterSec = Math.round((Date.now() - startedAt) / 1000);
      report.auction.reachedAfterFirstLockSec = firstLockAt ? Math.round((Date.now() - firstLockAt) / 1000) : null;
      await runAuctionTests();
      break;
    }

    if (info.hasGameOver) {
      log("game over reached");
      break;
    }

    if (info.hasTutorial) {
      const r = await clickText("跳过");
      if (r.ok) log("clicked tutorial skip", r.text);
      await sleep(1000);
      continue;
    }

    if (info.hasLock) {
      if (!firstLockAt) firstLockAt = Date.now();
      if (info.lockEnabled && Date.now() - lastLockAttemptAt > 2500) {
        lastLockAttemptAt = Date.now();
        const r = await clickText("锁定并提交投资");
        log("clicked lock", JSON.stringify(r));
        await sleep(1500);
        const after = await phaseInfo();
        if (after.lockedState || !after.hasLock) {
          offlineRounds += 1;
          await goOffline(22000, "investment locked round " + offlineRounds);
        }
      } else if (!info.lockEnabled && info.lockedState) {
        offlineRounds += 1;
        await goOffline(22000, "already locked round " + offlineRounds);
      } else {
        await sleep(900);
      }
      continue;
    }

    if (info.hasReady) {
      const r = await clickText("我准备好了");
      if (r.ok) log("clicked ready");
      await sleep(900);
      continue;
    }
    if (info.hasSettle) {
      const r = await clickText("确认战绩");
      if (r.ok) log("clicked settlement");
      await sleep(900);
      continue;
    }
    if (info.hasStart && info.startEnabled) {
      const r = await clickText("开始对局");
      if (r.ok) log("clicked start");
      await sleep(1200);
      continue;
    }

    await sleep(800);
  }

  report.elapsedSec = Math.round((Date.now() - startedAt) / 1000);
  report.offlineRounds = offlineRounds;
  report.dialogs = dialogs;
  report.errors = errors;
  report.inducedOfflineEvents = induced.slice(-30);
  report.logs = logs.slice(-140);
  console.log("REPORT", JSON.stringify(report, null, 2));
} catch (e) {
  console.log("SCRIPT ERROR", e?.stack || String(e));
  report.scriptError = String(e?.message || e);
  report.errors = errors;
  report.inducedOfflineEvents = induced.slice(-30);
  report.dialogs = dialogs;
  report.logs = logs.slice(-140);
  console.log("REPORT", JSON.stringify(report, null, 2));
} finally {
  closed = true;
  clearTimeout(guard);
  try { await browser.close(); } catch {}
  console.log("auction flow test done");
}
