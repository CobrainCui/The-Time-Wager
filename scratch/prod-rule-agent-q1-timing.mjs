import puppeteer from "./node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const URL = "https://guangyinduidu.com/";
const OUT = "D:/workspace/光阴对赌新新新/scratch";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const Q = "保险卡在什么情况下赔付？赔多少？";

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: "new",
  args: ["--no-sandbox", "--disable-gpu"],
  defaultViewport: { width: 1440, height: 1000 },
});
const hard = setTimeout(async () => { try { await browser.close(); } catch {} process.exit(2); }, 330_000);
hard.unref?.();

const page = await browser.newPage();
page.setDefaultTimeout(30_000);
const consoleErrors = [];
const pageErrors = [];
page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });
page.on("pageerror", (e) => pageErrors.push(String(e?.message ?? e)));

let responseAt = null;
let responseStatus = null;
page.on("response", async (r) => {
  if (r.url().endsWith("/api/rule-agent/chat")) {
    responseAt = Date.now();
    responseStatus = r.status();
  }
});

try {
  await page.evaluateOnNewDocument(() => {
    try { localStorage.removeItem("ruleAgentChat.v1"); } catch {}
  });
  await page.goto(URL, { waitUntil: "networkidle2", timeout: 60_000 });
  await page.waitForSelector('button[aria-label="打开规则助手"]', { timeout: 25_000 });
  await page.click('button[aria-label="打开规则助手"]');
  await page.waitForSelector(".rule-agent-input", { timeout: 10_000 });
  await page.click(".rule-agent-input");
  await page.type(".rule-agent-input", Q, { delay: 5 });
  const t0 = Date.now();
  await page.evaluate(() => document.querySelector(".rule-agent-send-btn")?.click());

  const ready = () => {
    const users = document.querySelectorAll(".rule-agent-bubble--user").length;
    const assistants = document.querySelectorAll(
      ".rule-agent-bubble--assistant:not(.rule-agent-bubble--typing)"
    ).length;
    return users >= 1 && assistants >= users && !document.querySelector(".rule-agent-bubble--typing");
  };

  // progressive evidence of the typing bubble
  for (const at of [2_000, 8_000, 15_000, 30_000, 60_000, 90_000, 120_000, 150_000, 180_000]) {
    const wait = at - (Date.now() - t0);
    if (wait > 0) await sleep(wait);
    const st = await page.evaluate(() => {
      const users = document.querySelectorAll(".rule-agent-bubble--user").length;
      const assistants = document.querySelectorAll(
        ".rule-agent-bubble--assistant:not(.rule-agent-bubble--typing)"
      ).length;
      return {
        typing: !!document.querySelector(".rule-agent-bubble--typing"),
        typingText: document.querySelector(".rule-agent-bubble--typing")?.textContent?.trim() ?? null,
        users,
        answers: assistants,
        inputDisabled: document.querySelector(".rule-agent-input")?.disabled,
        ready: users >= 1 && assistants >= users && !document.querySelector(".rule-agent-bubble--typing"),
      };
    });
    console.log(`T+${((Date.now() - t0) / 1000).toFixed(1)}s ${JSON.stringify(st)}`);
    await page.screenshot({ path: `${OUT}/prod-rule-agent-q1-t${at / 1000}s.png` });
    if (st.ready) break;
  }

  await page.waitForFunction(ready, { timeout: 240_000, polling: 200 });
  const bubbleAt = Date.now();
  const text = await page.evaluate(() => {
    const b = [...document.querySelectorAll(".rule-agent-bubble--assistant:not(.rule-agent-bubble--typing)")];
    return b[b.length - 1]?.textContent ?? "";
  });
  console.log("Q1_TIMING " + JSON.stringify({
    t0,
    responseAt,
    responseStatus,
    bubbleAt,
    responseElapsedSec: responseAt ? +((responseAt - t0) / 1000).toFixed(1) : null,
    bubbleElapsedSec: +((bubbleAt - t0) / 1000).toFixed(1),
    textLen: text.length,
    text,
  }));
  console.log("CONSOLE_ERRORS " + JSON.stringify(consoleErrors));
  console.log("PAGE_ERRORS " + JSON.stringify(pageErrors));
} catch (e) {
  console.error("FATAL " + (e?.stack ?? e));
  process.exitCode = 1;
} finally {
  clearTimeout(hard);
  try { await browser.close(); } catch {}
}
