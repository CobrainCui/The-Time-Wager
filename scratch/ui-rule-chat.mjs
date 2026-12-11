import puppeteer from "./node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: "new",
  args: ["--no-sandbox", "--disable-gpu"],
  defaultViewport: { width: 1440, height: 1000 },
});
const page = await browser.newPage();
page.on("console", (m) => {
  if (m.type() === "error") console.log("[page error]", m.text());
});
await page.goto("http://localhost:5173/", { waitUntil: "networkidle2", timeout: 30000 });
await page.waitForSelector('button[aria-label="打开规则助手"]', { timeout: 15000 });
await page.click('button[aria-label="打开规则助手"]');
await page.waitForSelector(".rule-agent-input", { timeout: 5000 });
await page.type(".rule-agent-input", "短期项目和长期项目有什么区别？");
await page.evaluate(() => document.querySelector(".rule-agent-send-btn")?.click());
console.log("sent question, waiting for answer...");

await page.waitForFunction(
  () =>
    document.querySelectorAll(".rule-agent-bubble--user").length >= 1 &&
    !!document.querySelector(".rule-agent-bubble--assistant:not(.rule-agent-bubble--typing)"),
  { timeout: 120000 }
);
await sleep(500);
const info = await page.evaluate(() => {
  const bubbles = [...document.querySelectorAll(".rule-agent-bubble--assistant")];
  const last = bubbles[bubbles.length - 1];
  const body = document.querySelector(".rule-agent-panel-body");
  return {
    answers: bubbles.length,
    lastLen: last.textContent.length,
    lastHeight: Math.round(last.getBoundingClientRect().height),
    bodyHeight: Math.round(body.getBoundingClientRect().height),
    bodyScroll: body.scrollHeight,
    panelWidth: Math.round(document.querySelector(".rule-agent-panel").getBoundingClientRect().width),
  };
});
console.log("rule chat", JSON.stringify(info));
await page.screenshot({ path: "scratch/ui-rule-chat.png" });
await browser.close();
console.log("rule chat test done");
