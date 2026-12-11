import puppeteer from "./node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const URL = "https://guangyinduidu.com/";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const VIEWPORTS = [
  { w: 1440, h: 1000, tag: "1440x1000" },
  { w: 390, h: 844, tag: "390x844" },
];

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: "new",
  args: ["--no-sandbox", "--disable-gpu", "--window-size=1440,1000"],
  defaultViewport: { width: 1440, height: 1000 },
});
let closed = false;
const guard = setTimeout(async () => {
  if (closed) return;
  console.log("HARD TIMEOUT — closing");
  try { await browser.close(); } catch {}
  process.exit(2);
}, 300_000);

const results = [];

try {
  for (const vp of VIEWPORTS) {
    const page = await browser.newPage();
    await page.setViewport({ width: vp.w, height: vp.h, deviceScaleFactor: 1, isMobile: vp.w < 500, hasTouch: vp.w < 500 });
    const errors = [];
    page.on("console", (m) => {
      if (m.type() === "error") errors.push("[console.error] " + m.text());
    });
    page.on("pageerror", (e) => errors.push("[pageerror] " + (e?.stack || e?.message || String(e))));
    page.on("response", (r) => { if (r.status() >= 400 && !r.url().includes("favicon")) errors.push(`[http ${r.status()}] ${r.url()}`); });

    await page.goto(URL, { waitUntil: "networkidle2", timeout: 40000 });
    await page.waitForSelector('button[aria-label="打开规则助手"]', { timeout: 20000 });
    await page.evaluate(() => document.fonts?.ready);
    await sleep(500);

    const before = await page.evaluate(() => {
      const fab = document.querySelector('button[aria-label="打开规则助手"]');
      const r = fab.getBoundingClientRect();
      return { fab: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } };
    });
    await page.click('button[aria-label="打开规则助手"]');
    await page.waitForSelector(".rule-agent-panel", { timeout: 8000 });
    await sleep(400);

    const panelInfo = await page.evaluate(() => {
      const p = document.querySelector(".rule-agent-panel");
      const b = document.querySelector(".rule-agent-panel-body");
      const bub = document.querySelector(".rule-agent-bubble--assistant");
      const input = document.querySelector(".rule-agent-input");
      const pr = p.getBoundingClientRect();
      const br = b.getBoundingClientRect();
      const cs = bub ? getComputedStyle(bub) : null;
      const ics = input ? getComputedStyle(input) : null;
      return {
        viewport: { w: innerWidth, h: innerHeight },
        panel: { x: Math.round(pr.x), y: Math.round(pr.y), w: Math.round(pr.width), h: Math.round(pr.height), right: Math.round(pr.right), bottom: Math.round(pr.bottom) },
        body: { x: Math.round(br.x), y: Math.round(br.y), w: Math.round(br.width), h: Math.round(br.height), clientH: b.clientHeight, scrollH: b.scrollHeight, clientW: b.clientWidth, scrollW: b.scrollWidth },
        bubbleFont: cs?.fontSize || null,
        bubbleLineHeight: cs?.lineHeight || null,
        inputFont: ics?.fontSize || null,
        welcome: bub?.textContent || null,
        rectInViewport: pr.x >= 0 && pr.y >= 0 && pr.right <= innerWidth + 1 && pr.bottom <= innerHeight + 1,
      };
    });
    console.log(`[${vp.tag}] panel`, JSON.stringify(panelInfo));
    await page.screenshot({ path: `scratch/prod-ruleagent-${vp.tag}-open.png` });

    const t0 = Date.now();
    await page.type(".rule-agent-input", "保险卡怎么赔？");
    await page.evaluate(() => document.querySelector(".rule-agent-send-btn")?.click());
    console.log(`[${vp.tag}] sent question at`, t0);
    let answered = true;
    try {
      await page.waitForFunction(
        () => {
          const users = document.querySelectorAll(".rule-agent-bubble--user").length;
          const asst = [...document.querySelectorAll(".rule-agent-bubble--assistant")].filter((b) => !b.classList.contains("rule-agent-bubble--typing"));
          return users >= 1 && asst.length >= 2;
        },
        { timeout: 180_000, polling: 500 }
      );
    } catch (e) {
      answered = false;
      console.log(`[${vp.tag}] answer TIMEOUT`, String(e));
    }
    const elapsedMs = Date.now() - t0;
    await sleep(600);

    const after = await page.evaluate(() => {
      const p = document.querySelector(".rule-agent-panel");
      const body = document.querySelector(".rule-agent-panel-body");
      const bubbles = [...document.querySelectorAll(".rule-agent-bubble--assistant")].filter((b) => !b.classList.contains("rule-agent-bubble--typing"));
      const last = bubbles[bubbles.length - 1];
      const bodyRect = body.getBoundingClientRect();
      const lr = last?.getBoundingClientRect();
      const cs = last ? getComputedStyle(last) : null;
      const typing = !!document.querySelector(".rule-agent-bubble--typing");
      // overflow/clipping: is bubble horizontally within body, and can it be scrolled to
      const bubbleWithinBodyX = lr ? lr.left >= bodyRect.left - 1 && lr.right <= bodyRect.right + 1 : null;
      return {
        answers: bubbles.length,
        lastLen: last?.textContent?.length || 0,
        lastText: (last?.textContent || "").slice(0, 400),
        lastFont: cs?.fontSize || null,
        lastLineHeight: cs?.lineHeight || null,
        lastRect: lr ? { x: Math.round(lr.x), y: Math.round(lr.y), w: Math.round(lr.width), h: Math.round(lr.height), right: Math.round(lr.right), bottom: Math.round(lr.bottom) } : null,
        bodyRect: { x: Math.round(bodyRect.x), y: Math.round(bodyRect.y), w: Math.round(bodyRect.width), h: Math.round(bodyRect.height) },
        bodyScrollH: body.scrollHeight,
        bodyClientH: body.clientHeight,
        bodyScrollW: body.scrollWidth,
        bodyClientW: body.clientWidth,
        scrollable: body.scrollHeight > body.clientHeight + 1,
        bubbleWithinBodyX,
        typing,
        panelW: Math.round(p.getBoundingClientRect().width),
        panelH: Math.round(p.getBoundingClientRect().height),
        atBottom: Math.abs(body.scrollHeight - body.clientHeight - body.scrollTop) < 8,
      };
    });
    console.log(`[${vp.tag}] answer`, JSON.stringify(after), "elapsedMs", elapsedMs);
    await page.screenshot({ path: `scratch/prod-ruleagent-${vp.tag}-answer.png` });

    // scrollability test: scroll body to top then bottom
    const scrollCheck = await page.evaluate(() => {
      const body = document.querySelector(".rule-agent-panel-body");
      const before = body.scrollTop;
      body.scrollTop = 0;
      const top = body.scrollTop;
      body.scrollTop = body.scrollHeight;
      const bottom = body.scrollTop;
      body.scrollTop = before;
      return { top, bottom, max: body.scrollHeight - body.clientHeight };
    });
    console.log(`[${vp.tag}] scrollCheck`, JSON.stringify(scrollCheck));

    results.push({ viewport: vp.tag, answered, elapsedMs, panelInfo, after, scrollCheck, errors, before });
    await page.close();
  }
} finally {
  console.log("RESULTS", JSON.stringify(results, null, 2));
  closed = true;
  clearTimeout(guard);
  await browser.close();
  console.log("rule agent test done");
}
