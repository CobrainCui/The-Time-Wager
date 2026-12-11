import puppeteer from "./node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const ROOM = "RRCFA";
const URL = `https://guangyinduidu.com/?room=${ROOM}`;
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
const report = {
  room: ROOM,
  nickname: "回归" + Math.floor(Math.random() * 900 + 100),
  joined: false,
  phaseSeen: [],
  group: {},
  auction: {},
};

try {
  const page = await browser.newPage();
  page.on("console", (m) => {
    const line = `[${m.type()}] ${m.text()}`;
    logs.push(line);
    if (m.type() === "error") errors.push("[console.error] " + m.text());
  });
  page.on("pageerror", (e) => {
    const s = "[pageerror] " + (e?.stack || e?.message || String(e));
    errors.push(s);
    logs.push(s);
  });
  page.on("response", (r) => {
    if (r.status() >= 400 && !r.url().includes("favicon")) errors.push(`[http ${r.status()}] ${r.url()}`);
  });
  page.on("requestfailed", (r) => {
    if (!r.url().includes("favicon")) errors.push(`[reqfail] ${r.url()} ${r.failure()?.errorText || ""}`);
  });
  page.on("dialog", async (d) => {
    dialogs.push({ type: d.type(), message: d.message() });
    try { await d.accept(); } catch {}
  });

  await page.goto(URL, { waitUntil: "networkidle2", timeout: 40000 });
  await page.waitForSelector('input[aria-label="昵称"]', { timeout: 20000 });
  await sleep(800);
  const prefill = await page.evaluate(() => ({
    roomInput: document.querySelector('input[aria-label="房间号"]')?.value || null,
    nickname: document.querySelector('input[aria-label="昵称"]')?.value || null,
  }));
  log("prefill", JSON.stringify(prefill));
  report.prefill = prefill;

  await page.click('input[aria-label="昵称"]');
  await page.type('input[aria-label="昵称"]', report.nickname, { delay: 35 });
  await sleep(500);
  const joinState = await page.evaluate(() => {
    const b = document.querySelector(".lobby-join-btn");
    return { disabled: b?.disabled, text: b?.textContent?.trim(), room: document.querySelector('input[aria-label="房间号"]')?.value };
  });
  log("join button", JSON.stringify(joinState));
  report.joinButton = joinState;
  await page.click(".lobby-join-btn");
  log("clicked join as", report.nickname);

  let state = null;
  for (let i = 0; i < 40; i++) {
    await sleep(1000);
    state = await page.evaluate(() => {
      const text = document.body.innerText;
      const alert = document.querySelector('[role="alert"]')?.textContent?.trim() || null;
      const btnTexts = [...document.querySelectorAll("button")].map((b) => (b.textContent || "").trim());
      return {
        url: location.href,
        alert,
        hasNicknameInput: !!document.querySelector('input[aria-label="昵称"]'),
        hasDock: !!document.querySelector(".player-chat-dock"),
        hasLock: btnTexts.some((t) => t.includes("锁定并提交投资")),
        hasReady: btnTexts.some((t) => t.includes("我准备好了")),
        hasStart: btnTexts.some((t) => t.includes("开始对局")),
        hasSettle: btnTexts.some((t) => t.includes("确认战绩")),
        hasAuction: !!document.querySelector(".auction-focus-card") || text.includes("正在拍"),
        hasGameOver: /对局结束|最终排名|游戏结束/.test(text),
        roomText: (text.match(/房间号[:：]?\s*([A-Z0-9]{6})/) || [])[1] || null,
        snippet: text.replace(/\n+/g, " | ").slice(0, 220),
      };
    });
    if (i < 5 || i % 5 === 0 || state.alert || state.hasDock || state.hasLock || state.hasStart) {
      log("join poll", i, JSON.stringify(state));
    }
    if (state.alert) break;
    if (state.hasDock || state.hasLock || state.hasReady || state.hasStart || state.hasSettle || state.hasAuction) {
      report.joined = true;
      break;
    }
  }
  report.joinState = state;
  await page.screenshot({ path: "scratch/prod-rrcfa-joined.png" });

  if (!report.joined) {
    log("DID NOT JOIN ROOM");
    report.errors = errors;
    report.dialogs = dialogs;
    console.log("REPORT", JSON.stringify(report, null, 2));
    throw new Error("join failed");
  }
  log("JOINED ROOM", ROOM);

  const clickText = (needle, skipDisabled = true) => page.evaluate((n, skip) => {
    const b = [...document.querySelectorAll("button")].find((x) => (x.textContent || "").includes(n));
    if (!b) return { ok: false, reason: "not-found" };
    if (skip && b.disabled) return { ok: false, reason: "disabled" };
    b.click();
    return { ok: true, text: (b.textContent || "").trim().slice(0, 40) };
  }, needle, skipDisabled);

  const phaseInfo = () => page.evaluate(() => {
    const text = document.body.innerText;
    const btnTexts = [...document.querySelectorAll("button")].map((b) => (b.textContent || "").trim());
    const lockBtn = [...document.querySelectorAll("button")].find((b) => (b.textContent || "").includes("锁定并提交投资"));
    return {
      hasLock: !!lockBtn,
      lockEnabled: !!lockBtn && !lockBtn.disabled,
      hasReady: btnTexts.some((t) => t.includes("我准备好了")),
      hasSettle: btnTexts.some((t) => t.includes("确认战绩")),
      hasStart: btnTexts.some((t) => t.includes("开始对局")),
      startEnabled: [...document.querySelectorAll("button")].some((b) => (b.textContent || "").includes("开始对局") && !b.disabled),
      hasAuction: !!document.querySelector(".auction-focus-card") || text.includes("正在拍"),
      auctionFocus: !!document.querySelector(".auction-focus-card"),
      hasDock: !!document.querySelector(".player-chat-dock"),
      hasGameOver: /对局结束|最终排名|游戏结束/.test(text),
      hasInventory: !!document.querySelector(".buff-usage-panel") || text.includes("我的手牌"),
      snippet: text.replace(/\n+/g, " | ").slice(0, 180),
    };
  });

  const measureGroup = async (tag) => {
    const g = await page.evaluate(() => {
      const m = document.querySelector(".player-chat-modal");
      const back = document.querySelector(".player-chat-modal-backdrop");
      const close = document.querySelector(".player-chat-modal-close");
      if (!m) return { found: false };
      const r = m.getBoundingClientRect();
      const cs = getComputedStyle(m);
      const br = back?.getBoundingClientRect();
      const cr = close?.getBoundingClientRect();
      return {
        found: true,
        viewport: { w: innerWidth, h: innerHeight },
        modal: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), bottom: Math.round(r.bottom) },
        backdrop: br ? { x: Math.round(br.x), y: Math.round(br.y), w: Math.round(br.width), h: Math.round(br.height) } : null,
        centerDeltaX: Math.round(Math.abs(r.x + r.width / 2 - innerWidth / 2)),
        centerDeltaY: Math.round(Math.abs(r.y + r.height / 2 - innerHeight / 2)),
        insideViewport: r.x >= -1 && r.y >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1,
        widthRatio: Math.round((r.width / innerWidth) * 1000) / 10,
        computedWidth: cs.width, computedMaxWidth: cs.maxWidth, computedHeight: cs.height,
        overflowY: cs.overflowY,
        closeVisible: !!close && !!cr && cr.width > 0 && cr.height > 0,
        closeRect: cr ? { x: Math.round(cr.x), y: Math.round(cr.y), w: Math.round(cr.width), h: Math.round(cr.height) } : null,
        docScrollWidth: document.documentElement.scrollWidth,
        docClientWidth: document.documentElement.clientWidth,
        title: m.querySelector("h3")?.textContent?.trim() || null,
        memberRows: m.querySelectorAll(".player-chat-modal-member-row").length,
        hasCancel: [...m.querySelectorAll("button")].some((b) => (b.textContent || "").includes("取消")),
        modalText: m.innerText.replace(/\n+/g, " | ").slice(0, 300),
      };
    });
    await page.screenshot({ path: `scratch/prod-rrcfa-group-${tag}.png` });
    log(`group[${tag}]`, JSON.stringify(g));
    return g;
  };

  const openGroup = async () => {
    const clicked = await page.evaluate(() => {
      const b = [...document.querySelectorAll("button")].find((x) => {
        const a = x.getAttribute("aria-label") || "";
        return a.includes("建群聊") || a.includes("再建群聊");
      });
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
    const clicked = await page.evaluate(() => {
      const b = document.querySelector(".player-chat-modal-close");
      if (!b) return false;
      b.click();
      return true;
    });
    await sleep(450);
    const closed = await page.evaluate(() => !document.querySelector(".player-chat-modal"));
    return { clicked, closed };
  };

  const closeByEsc = async () => {
    await page.keyboard.press("Escape");
    await sleep(450);
    return page.evaluate(() => !document.querySelector(".player-chat-modal"));
  };

  const runGroupTests = async () => {
    await page.setViewport({ width: 1440, height: 1000, deviceScaleFactor: 1 });
    await sleep(600);
    let ok = await openGroup();
    log("group desktop opened", ok);
    if (ok) {
      report.group.desktop = await measureGroup("1440x1000");
      report.group.desktop.closeByX = await closeByX();
      ok = await openGroup();
      log("group desktop reopened", ok);
      if (ok) report.group.desktop.closeByEsc = await closeByEsc();
    } else {
      report.group.desktop = { found: false };
    }

    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    await sleep(1000);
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
      await page.screenshot({ path: "scratch/prod-rrcfa-group-mobile-fail.png" });
    }
    await page.setViewport({ width: 1440, height: 1000, deviceScaleFactor: 1 });
    await sleep(800);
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
    if (!card) { report.auction = { reached: false, note: "auction-focus-card never appeared in window" }; return; }
    report.auction.reached = true;
    report.auction.before = card;
    await page.screenshot({ path: "scratch/prod-rrcfa-auction-collapsed.png" });
    log("auction collapsed", JSON.stringify(card));

    const expandClicked = await page.evaluate(() => {
      const btn = document.querySelector(".auction-focus-card .buff-desc-expand-btn");
      if (!btn) return false;
      btn.click();
      return true;
    });
    await sleep(600);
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
        text: (copy?.innerText || "").slice(0, 900),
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
    await page.screenshot({ path: "scratch/prod-rrcfa-auction-expanded.png" });
    log("auction expanded", JSON.stringify(after));
    report.auction.otherExpandButtons = await page.evaluate(() => [...document.querySelectorAll(".buff-desc-expand-btn")].filter((b) => !b.closest(".auction-focus-card")).slice(0, 6).map((b) => ({ text: b.textContent.trim(), expanded: b.getAttribute("aria-expanded") })));
  };

  const startedAt = Date.now();
  let groupDone = false;
  let lastPhaseNote = "";
  let lockClicks = 0;
  let lastLockAt = 0;
  let auctionDeadline = null;

  while (Date.now() - startedAt < 9 * 60_000) {
    const info = await phaseInfo();
    const note = info.hasAuction ? "AUCTION" : info.hasLock ? "INVESTMENT" : info.hasSettle ? "SETTLEMENT" : info.hasReady ? "ERA_INTRO" : info.hasStart ? "ROOM_WAITING" : info.hasGameOver ? "GAME_OVER" : "OTHER";
    if (note !== lastPhaseNote) {
      log("phase ->", note, info.snippet);
      report.phaseSeen.push({ t: Math.round((Date.now() - startedAt) / 1000), note, snippet: info.snippet });
      lastPhaseNote = note;
    }

    if (info.hasAuction) {
      report.auction.reachedAfterSec = Math.round((Date.now() - startedAt) / 1000);
      await runAuctionTests();
      break;
    }

    if (info.hasDock && !groupDone) {
      groupDone = true;
      log("dock found; running group tests");
      await runGroupTests();
      continue;
    }

    if (info.hasLock) {
      if (info.lockEnabled && Date.now() - lastLockAt > 3000) {
        lastLockAt = Date.now();
        const r = await clickText("锁定并提交投资");
        if (r.ok) { lockClicks++; log("clicked lock", lockClicks, r.text); }
        else log("lock click skipped", JSON.stringify(r));
      }
      if (!auctionDeadline) auctionDeadline = Date.now() + 5 * 60_000;
    } else if (info.hasStart) {
      if (info.startEnabled) {
        const r = await clickText("开始对局");
        if (r.ok) log("clicked start", r.text);
      }
    } else if (info.hasReady) {
      const r = await clickText("我准备好了");
      if (r.ok) log("clicked ready");
    } else if (info.hasSettle) {
      const r = await clickText("确认战绩");
      if (r.ok) log("clicked settlement");
    } else if (info.hasGameOver) {
      log("game over reached");
      break;
    }

    if (auctionDeadline && Date.now() > auctionDeadline) {
      log("5-minute auction deadline reached");
      report.auction = { reached: false, note: "not reached within 5 minutes after first investment" };
      break;
    }
    await sleep(900);
  }

  report.groupDone = groupDone;
  report.lockClicks = lockClicks;
  report.elapsedSec = Math.round((Date.now() - startedAt) / 1000);
  report.dialogs = dialogs;
  report.errors = errors;
  report.logs = logs.slice(-120);
  console.log("REPORT", JSON.stringify(report, null, 2));
} catch (e) {
  console.log("SCRIPT ERROR", e?.stack || String(e));
  report.scriptError = String(e?.message || e);
  report.errors = errors;
  report.dialogs = dialogs;
  report.logs = logs.slice(-120);
  console.log("REPORT", JSON.stringify(report, null, 2));
} finally {
  closed = true;
  clearTimeout(guard);
  await browser.close();
  console.log("rrcfa join test done");
}
