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
}, 620_000);

const errors = [];
const logs = [];
const report = { group: {}, auction: {}, phases: [], room: null, nickname: "回归" + Math.floor(Math.random() * 900 + 100), startDiag: [] };

try {
  const page = await browser.newPage();
  page.on("console", (m) => {
    const line = `[${m.type()}] ${m.text()}`;
    logs.push(line);
    if (m.type() === "error") errors.push("[console.error] " + m.text());
  });
  page.on("pageerror", (e) => { const s = "[pageerror] " + (e?.stack || e?.message || String(e)); errors.push(s); logs.push(s); });
  page.on("response", (r) => {
    if (r.status() >= 400 && !r.url().includes("favicon")) errors.push(`[http ${r.status()}] ${r.url()}`);
  });
  page.on("requestfailed", (r) => { if (!r.url().includes("favicon")) errors.push(`[reqfail] ${r.url()} ${r.failure()?.errorText || ""}`); });

  await page.goto(URL, { waitUntil: "networkidle2", timeout: 40000 });
  await page.waitForSelector('input[aria-label="昵称"]', { timeout: 20000 });
  await sleep(1200);
  await page.click('input[aria-label="昵称"]');
  await page.type('input[aria-label="昵称"]', report.nickname, { delay: 35 });
  await sleep(800);
  const beforeClick = await page.evaluate(() => {
    const input = document.querySelector('input[aria-label="昵称"]');
    const btn = [...document.querySelectorAll("button")].find((b) => (b.textContent || "").includes("开始一局"));
    return { inputValue: input?.value, btnDisabled: btn?.disabled, btnText: btn?.textContent?.trim(), body: document.body.innerText.slice(0, 120) };
  });
  log("before click", JSON.stringify(beforeClick));
  report.startDiag.push({ step: "beforeClick", ...beforeClick });
  await page.evaluate(() => {
    [...document.querySelectorAll("button")].find((b) => (b.textContent || "").includes("开始一局"))?.click();
  });
  log("clicked 开始一局 as", report.nickname);

  let joined = false;
  for (let i = 0; i < 30; i++) {
    await sleep(1000);
    const s = await page.evaluate(() => {
      const alert = document.querySelector('[role="alert"]');
      let session = null;
      try { session = JSON.parse(localStorage.getItem("gydd_session") || "null"); } catch {}
      return {
        text: document.body.innerText.replace(/\n+/g, " | ").slice(0, 260),
        alert: alert?.textContent?.trim() || null,
        url: location.href,
        session,
        hasNicknameInput: !!document.querySelector('input[aria-label="昵称"]'),
        hasWaiting: /房间号|开始对局|等待房主|准备 AI/.test(document.body.innerText),
        hasLock: [...document.querySelectorAll("button")].some((b) => (b.textContent || "").includes("锁定并提交投资")),
        hasReady: [...document.querySelectorAll("button")].some((b) => (b.textContent || "").includes("我准备好了")),
        bodyLen: document.body.innerText.length,
      };
    });
    if (i < 6 || i % 3 === 0 || s.hasWaiting || s.alert) log("join poll", i, JSON.stringify(s));
    report.startDiag.push({ t: i, ...s });
    if (s.hasWaiting || s.hasLock || s.hasReady) { joined = true; break; }
    if (s.alert) { log("join alert:", s.alert); break; }
  }
  await page.screenshot({ path: "scratch/prod-game-after-start-click.png" });
  if (!joined) {
    log("DID NOT JOIN ROOM; logs follow");
    console.log("LOGS", JSON.stringify(logs, null, 2));
    report.errors = errors;
    report.failedToJoin = true;
    console.log("REPORT", JSON.stringify(report, null, 2));
  } else {
    log("JOINED ROOM");
    // Room waiting: start
    report.room = await page.evaluate(() => {
      const m = document.body.innerText.match(/房间号[:：]?\s*([A-Z0-9]{6})/);
      return m ? m[1] : null;
    });
    let started = false;
    for (let i = 0; i < 60; i++) {
      const r = await page.evaluate(() => {
        const b = [...document.querySelectorAll("button")].find((x) => (x.textContent || "").includes("开始对局"));
        if (!b) return { found: false };
        if (b.disabled) return { found: true, disabled: true, text: b.textContent.trim() };
        b.click();
        return { found: true, clicked: true, text: b.textContent.trim() };
      });
      if (r.clicked) { started = true; log("clicked start", r.text); break; }
      if (i % 5 === 0) log("waiting start button", JSON.stringify(r));
      await sleep(1000);
    }
    if (!started) log("start button was never clickable");

    let groupDone = false;
    let auctionDeadline = null;
    let auctionReached = false;
    const startedAt = Date.now();
    let lastPhaseNote = "";
    let lockClicks = 0;

    const phaseInfo = () => page.evaluate(() => {
      const text = document.body.innerText;
      const btnTexts = [...document.querySelectorAll("button")].map((b) => (b.textContent || "").trim());
      return {
        hasLock: btnTexts.some((t) => t.includes("锁定并提交投资")),
        lockEnabled: [...document.querySelectorAll("button")].some((b) => (b.textContent || "").includes("锁定并提交投资") && !b.disabled),
        hasReady: btnTexts.some((t) => t.includes("我准备好了")),
        hasSettleContinue: btnTexts.some((t) => t.includes("确认战绩")),
        hasStart: btnTexts.some((t) => t.includes("开始对局")),
        hasAuction: !!document.querySelector(".auction-focus-card") || text.includes("正在拍"),
        auctionFocus: !!document.querySelector(".auction-focus-card"),
        hasDock: !!document.querySelector(".player-chat-dock"),
        hasGameOver: /对局结束|最终排名|游戏结束/.test(text),
        clock: (text.match(/\d{1,2}:\d{2}/) || [])[0] || null,
        snippet: text.slice(0, 160).replace(/\n+/g, " | "),
      };
    });

    const clickText = (needle, skipDisabled = true) => page.evaluate((n, skip) => {
      const b = [...document.querySelectorAll("button")].find((x) => (x.textContent || "").includes(n));
      if (!b) return { ok: false, reason: "not-found" };
      if (skip && b.disabled) return { ok: false, reason: "disabled" };
      b.click();
      return { ok: true, text: (b.textContent || "").trim().slice(0, 40) };
    }, needle, skipDisabled);

    const measureGroup = async (tag) => {
      const g = await page.evaluate(() => {
        const m = document.querySelector(".player-chat-modal");
        const back = document.querySelector(".player-chat-modal-backdrop");
        const close = document.querySelector(".player-chat-modal-close");
        if (!m) return { found: false };
        const r = m.getBoundingClientRect();
        const cs = getComputedStyle(m);
        const br = back?.getBoundingClientRect();
        return {
          found: true,
          viewport: { w: innerWidth, h: innerHeight },
          modal: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), bottom: Math.round(r.bottom) },
          backdrop: br ? { x: Math.round(br.x), y: Math.round(br.y), w: Math.round(br.width), h: Math.round(br.height) } : null,
          centerDeltaX: Math.round(Math.abs(r.x + r.width / 2 - innerWidth / 2)),
          centerDeltaY: Math.round(Math.abs(r.y + r.height / 2 - innerHeight / 2)),
          insideViewport: r.x >= -1 && r.y >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1,
          widthRatio: Math.round((r.width / innerWidth) * 1000) / 10,
          computedWidth: cs.width, maxHeight: cs.maxHeight, overflowY: cs.overflowY,
          closeVisible: !!close && close.getBoundingClientRect().width > 0 && close.getBoundingClientRect().height > 0,
          closeRect: close ? (() => { const c = close.getBoundingClientRect(); return { x: Math.round(c.x), y: Math.round(c.y), w: Math.round(c.width), h: Math.round(c.height) }; })() : null,
          docScrollWidth: document.documentElement.scrollWidth,
          docClientWidth: document.documentElement.clientWidth,
          title: m.querySelector("h3")?.textContent?.trim() || null,
          memberCount: m.querySelectorAll(".player-chat-modal-member-row").length,
          hasCancel: [...m.querySelectorAll("button")].some((b) => (b.textContent || "").includes("取消")),
        };
      });
      await page.screenshot({ path: `scratch/prod-group-${tag}.png` });
      log(`group[${tag}]`, JSON.stringify(g));
      return g;
    };

    const openGroup = async () => {
      const clicked = await page.evaluate(() => {
        const b = [...document.querySelectorAll("button")].find((x) => (x.getAttribute("aria-label") || "").includes("建群聊") || (x.getAttribute("aria-label") || "").includes("再建群聊"));
        if (!b) return { ok: false };
        b.scrollIntoView({ block: "center" });
        b.click();
        return { ok: true, aria: b.getAttribute("aria-label") };
      });
      if (!clicked.ok) { log("group button not found"); return false; }
      try { await page.waitForSelector(".player-chat-modal", { timeout: 6000 }); await sleep(400); return true; }
      catch { log("modal did not appear"); return false; }
    };

    const closeByX = async () => {
      const ok = await page.evaluate(() => { const b = document.querySelector(".player-chat-modal-close"); if (!b) return false; b.click(); return true; });
      await sleep(400);
      const closed = await page.evaluate(() => !document.querySelector(".player-chat-modal"));
      return { clicked: ok, closed };
    };

    const closeByEsc = async () => {
      await page.keyboard.press("Escape");
      await sleep(400);
      return page.evaluate(() => !document.querySelector(".player-chat-modal"));
    };

    const runGroupTests = async () => {
      await page.setViewport({ width: 1440, height: 1000, deviceScaleFactor: 1 });
      await sleep(500);
      let ok = await openGroup();
      log("group desktop opened", ok);
      if (ok) {
        report.group.desktop = await measureGroup("1440x1000");
        report.group.desktop.closeByX = await closeByX();
        ok = await openGroup();
        log("group desktop reopened", ok);
        if (ok) report.group.desktop.closeByEsc = await closeByEsc();
      }
      await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
      await sleep(900);
      ok = await openGroup();
      log("group mobile opened", ok);
      if (ok) {
        report.group.mobile = await measureGroup("390x844");
        report.group.mobile.closeByX = await closeByX();
        ok = await openGroup();
        log("group mobile reopened", ok);
        if (ok) report.group.mobile.closeByEsc = await closeByEsc();
      } else {
        report.group.mobile = { found: false, note: "mobile group entry not clickable/visible" };
        await page.screenshot({ path: "scratch/prod-group-mobile-entry-fail.png" });
      }
      await page.setViewport({ width: 1440, height: 1000, deviceScaleFactor: 1 });
      await sleep(700);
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
            title: copy?.querySelector("div")?.textContent?.trim().slice(0, 60) || null,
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
      if (!card) { report.auction = { reached: false, note: "auction-focus-card never appeared in retry window" }; return; }
      report.auction.reached = true;
      report.auction.before = card;
      await page.screenshot({ path: "scratch/prod-auction-collapsed.png" });
      log("auction collapsed", JSON.stringify(card));
      const expandClicked = await page.evaluate(() => {
        const btn = document.querySelector(".auction-focus-card .buff-desc-expand-btn");
        if (!btn) return false;
        btn.click(); return true;
      });
      await sleep(500);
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
          text: (copy?.innerText || "").slice(0, 700),
          expandBtnText: btn?.textContent?.trim() || null,
          ariaExpanded: btn?.getAttribute("aria-expanded") || null,
          cardInsideViewportX: r.x >= -1 && r.right <= innerWidth + 1,
          cardScrollW: el.scrollWidth, cardClientW: el.clientWidth,
          docScrollW: document.documentElement.scrollWidth, docClientW: document.documentElement.clientWidth,
        };
      });
      report.auction.expandClicked = expandClicked;
      report.auction.after = after;
      await page.screenshot({ path: "scratch/prod-auction-expanded.png" });
      log("auction expanded", JSON.stringify(after));
      report.auction.upcomingExpandButtons = await page.evaluate(() => [...document.querySelectorAll(".buff-desc-expand-btn")].filter((b) => !b.closest(".auction-focus-card")).slice(0, 4).map((b) => ({ text: b.textContent.trim(), expanded: b.getAttribute("aria-expanded") })));
    };

    while (Date.now() - startedAt < 9 * 60_000) {
      const info = await phaseInfo();
      const note = info.hasAuction ? "AUCTION" : info.hasLock ? "INVESTMENT" : info.hasSettleContinue ? "SETTLEMENT" : info.hasReady ? "ERA_INTRO" : info.hasStart ? "ROOM_WAITING" : info.hasGameOver ? "GAME_OVER" : "OTHER";
      if (note !== lastPhaseNote) { log("phase ->", note, info.snippet); report.phases.push({ t: Math.round((Date.now() - startedAt) / 1000), note, snippet: info.snippet }); lastPhaseNote = note; }
      if (info.hasAuction && !report.auction.started) {
        report.auction.started = true;
        report.auction.reachedAfterSec = Math.round((Date.now() - startedAt) / 1000);
        await runAuctionTests();
        break;
      }
      if (info.hasLock && info.hasDock && !groupDone) {
        if (!auctionDeadline) auctionDeadline = Date.now() + 5 * 60_000;
        log("investment reached; running group tests");
        groupDone = true;
        await runGroupTests();
        const r = await clickText("锁定并提交投资");
        if (r.ok) { lockClicks++; log("locked investment after group tests", r.text); }
        continue;
      }
      if (info.hasLock && info.lockEnabled) {
        const r = await clickText("锁定并提交投资");
        if (r.ok) { lockClicks++; log("locked investment", lockClicks); await sleep(1200); }
      } else if (info.hasReady) {
        const r = await clickText("我准备好了");
        if (r.ok) log("clicked ready");
      } else if (info.hasSettleContinue) {
        const r = await clickText("确认战绩");
        if (r.ok) log("clicked settlement continue");
      } else if (info.hasStart) {
        const r = await clickText("开始对局");
        if (r.ok) log("clicked start (phase loop)");
      }
      if (!info.hasAuction && auctionDeadline && Date.now() > auctionDeadline && !auctionReached) {
        log("5-minute auction deadline reached, stopping auction pursuit");
        report.auction = { reached: false, note: "not reached within 5 minutes after first investment" };
        break;
      }
      await sleep(900);
    }
    report.lockClicks = lockClicks;
    report.elapsedSec = Math.round((Date.now() - startedAt) / 1000);
  }
  report.errors = errors;
  report.logs = logs.slice(-80);
  console.log("REPORT", JSON.stringify(report, null, 2));
} finally {
  closed = true;
  clearTimeout(guard);
  await browser.close();
  console.log("game retry done");
}
