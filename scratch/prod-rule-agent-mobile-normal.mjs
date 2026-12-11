import puppeteer from "./node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const OUT = "D:/workspace/光阴对赌新新新/scratch";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: "new",
  args: ["--no-sandbox", "--disable-gpu"],
  defaultViewport: { width: 390, height: 844 },
});
const page = await browser.newPage();
page.setDefaultTimeout(30_000);
const consoleErrors = [];
const pageErrors = [];
page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });
page.on("pageerror", (e) => pageErrors.push(String(e?.message ?? e)));

try {
  await page.evaluateOnNewDocument(() => {
    try { localStorage.removeItem("ruleAgentChat.v1"); } catch {}
  });
  await page.goto("https://guangyinduidu.com/", { waitUntil: "networkidle2", timeout: 60_000 });
  await page.waitForSelector('button[aria-label="打开规则助手"]', { timeout: 25_000 });
  await page.click('button[aria-label="打开规则助手"]');
  await page.waitForSelector(".rule-agent-input", { timeout: 10_000 });
  await page.waitForSelector(".rule-agent-bubble--assistant", { timeout: 10_000 });
  const before = await page.evaluate(
    () => document.querySelectorAll(".rule-agent-bubble--assistant:not(.rule-agent-bubble--typing)").length
  );
  await page.click(".rule-agent-input");
  await page.type(".rule-agent-input", "拍卖时出价会立刻扣钱吗？起拍价和加价是多少？", { delay: 5 });
  const t0 = Date.now();
  await page.evaluate(() => document.querySelector(".rule-agent-send-btn")?.click());
  await page.waitForFunction(
    () => {
      const users = document.querySelectorAll(".rule-agent-bubble--user").length;
      const assistants = document.querySelectorAll(
        ".rule-agent-bubble--assistant:not(.rule-agent-bubble--typing)"
      ).length;
      return users >= 1 && assistants >= users && !document.querySelector(".rule-agent-bubble--typing");
    },
    { timeout: 120_000, polling: 200 }
  );
  const elapsed = +((Date.now() - t0) / 1000).toFixed(1);
  await sleep(500);
  const m = await page.evaluate(() => {
    const panel = document.querySelector(".rule-agent-panel");
    const body = document.querySelector(".rule-agent-panel-body");
    const bubbles = [...document.querySelectorAll(".rule-agent-bubble--assistant:not(.rule-agent-bubble--typing)")];
    const last = bubbles[bubbles.length - 1];
    const bb = last.getBoundingClientRect();
    const br = body.getBoundingClientRect();
    const cs = getComputedStyle(last);
    return {
      panelWidth: Math.round(panel.getBoundingClientRect().width),
      panelHeight: Math.round(panel.getBoundingClientRect().height),
      panelMaxHeight: getComputedStyle(panel).maxHeight,
      bodyClientHeight: body.clientHeight,
      bodyScrollHeight: body.scrollHeight,
      overflowY: getComputedStyle(body).overflowY,
      atBottom: Math.abs(body.scrollHeight - body.scrollTop - body.clientHeight) <= 2,
      lastBubbleWidth: Math.round(bb.width),
      lastBubbleHeight: Math.round(bb.height),
      partiallyBelowBody: Math.round(Math.max(0, bb.bottom - br.bottom)),
      fontSize: cs.fontSize,
      lineHeight: cs.lineHeight,
    };
  });
  console.log("MOBILE_NORMAL " + JSON.stringify({ elapsedSec: elapsed, ...m }));
  await page.screenshot({ path: `${OUT}/prod-rule-agent-mobile-normal.png` });
  console.log("CONSOLE_ERRORS " + JSON.stringify(consoleErrors));
  console.log("PAGE_ERRORS " + JSON.stringify(pageErrors));
} catch (e) {
  console.error("FATAL " + (e?.stack ?? e));
  process.exitCode = 1;
} finally {
  try { await browser.close(); } catch {}
}
