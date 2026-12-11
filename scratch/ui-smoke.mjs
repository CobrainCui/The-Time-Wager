import puppeteer from "./node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const URL = process.env.UI_URL || "http://localhost:5173/";
const W = Number(process.env.UI_W || 1440);
const H = Number(process.env.UI_H || 1000);
const TAG = `${W}x${H}`;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: "new",
  args: ["--no-sandbox", "--disable-gpu", `--window-size=${W},${H}`],
  defaultViewport: { width: W, height: H },
});
const page = await browser.newPage();
page.on("console", (m) => {
  if (m.type() === "error") console.log("[page error]", m.text());
});
await page.goto(URL, { waitUntil: "networkidle2", timeout: 30000 });
await page.waitForFunction(() => document.body.innerText.includes("光阴对弈"), { timeout: 15000 });

async function clickByText(text) {
  const ok = await page.evaluate((t) => {
    const el = [...document.querySelectorAll("button")].find((b) => b.textContent.includes(t));
    if (!el) return false;
    el.click();
    return true;
  }, text);
  if (!ok) throw new Error("button not found: " + text);
  await sleep(400);
}

async function measure(label) {
  const data = await page.evaluate(() => {
    const panel = document.querySelector(".tutorial-slide-panel");
    if (!panel) return null;
    const rect = panel.getBoundingClientRect();
    const h1 = panel.querySelector("h1");
    const copy = panel.querySelector(".tutorial-slide-panel__copy");
    const spans = [...panel.querySelectorAll(".tutorial-slide-panel__copy span")];
    const line = spans.find((s) => (s.textContent || "").length > 8);
    const body = panel.querySelector(".tutorial-slide-panel__body");
    return {
      title: h1?.textContent?.trim(),
      titleFont: h1 ? getComputedStyle(h1).fontSize : null,
      lineFont: line ? getComputedStyle(line).fontSize : null,
      copyWidth: copy ? Math.round(copy.getBoundingClientRect().width) : null,
      bodyWidth: body ? Math.round(body.getBoundingClientRect().width) : null,
      panelHeight: Math.round(rect.height),
      scrollable: document.querySelector(".lobby-tutorial-overlay")?.scrollHeight >
        (document.querySelector(".lobby-tutorial-overlay")?.clientHeight ?? 0),
    };
  });
  console.log(label, JSON.stringify(data));
  await page.screenshot({ path: `scratch/ui-${TAG}-${label}.png`, fullPage: false });
}

await clickByText("3 分钟看懂怎么玩");
await page.waitForSelector(".tutorial-slide-panel", { timeout: 5000 });
await sleep(500);
await measure("tutorial-p1");
await clickByText("下一页");
await measure("tutorial-p2");
await clickByText("下一页");
await measure("tutorial-p3");
await clickByText("下一页");
await measure("tutorial-p4");
await clickByText("下一页");
await measure("tutorial-p5");
await clickByText("关闭教程");

// 规则助手
await page.waitForSelector('button[aria-label="打开规则助手"]', { timeout: 8000 });
await page.click('button[aria-label="打开规则助手"]');
await page.waitForSelector(".rule-agent-panel", { timeout: 5000 });
await sleep(300);
const agent = await page.evaluate(() => {
  const p = document.querySelector(".rule-agent-panel");
  const b = document.querySelector(".rule-agent-bubble--assistant");
  const input = document.querySelector(".rule-agent-input");
  return {
    panel: p ? { w: Math.round(p.getBoundingClientRect().width), h: Math.round(p.getBoundingClientRect().height) } : null,
    bubbleFont: b ? getComputedStyle(b).fontSize : null,
    bubbleLineHeight: b ? getComputedStyle(b).lineHeight : null,
    inputFont: input ? getComputedStyle(input).fontSize : null,
  };
});
console.log("rule-agent", JSON.stringify(agent));
await page.screenshot({ path: "scratch/ui-rule-agent.png", fullPage: false });

await browser.close();
console.log("UI smoke done");
