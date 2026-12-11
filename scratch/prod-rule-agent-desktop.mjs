import puppeteer from "./node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const URL = "https://guangyinduidu.com/";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: "new",
  args: ["--no-sandbox", "--disable-gpu", "--window-size=1440,1000"],
  defaultViewport: { width: 1440, height: 1000 },
});
let closed = false;
const guard = setTimeout(async () => { if (!closed) { try { await browser.close(); } catch {} process.exit(2); } }, 240_000);
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push("[console.error] " + m.text()); });
  page.on("pageerror", (e) => errors.push("[pageerror] " + (e?.stack || e?.message || String(e))));
  page.on("response", (r) => { if (r.status() >= 400 && !r.url().includes("favicon")) errors.push(`[http ${r.status()}] ${r.url()}`); });
  await page.goto(URL, { waitUntil: "networkidle2", timeout: 40000 });
  await page.evaluate(() => { try { localStorage.removeItem("ruleAgentChat.v1"); } catch {} });
  await page.reload({ waitUntil: "networkidle2", timeout: 40000 });
  await page.waitForSelector('button[aria-label="打开规则助手"]', { timeout: 20000 });
  await page.click('button[aria-label="打开规则助手"]');
  await page.waitForSelector(".rule-agent-input", { timeout: 8000 });
  await sleep(300);

  async function ask(q) {
    const t0 = Date.now();
    await page.type(".rule-agent-input", q);
    await page.evaluate(() => document.querySelector(".rule-agent-send-btn")?.click());
    await page.waitForFunction(
      () => {
        const users = document.querySelectorAll(".rule-agent-bubble--user").length;
        const asst = [...document.querySelectorAll(".rule-agent-bubble--assistant")].filter((b) => !b.classList.contains("rule-agent-bubble--typing"));
        return users >= 1 && asst.length >= 1;
      },
      { timeout: 120_000, polling: 300 }
    );
    const elapsed = Date.now() - t0;
    await sleep(400);
    return elapsed;
  }

  const t1 = await ask("保险卡怎么赔？");
  const m1 = await page.evaluate(() => {
    const body = document.querySelector(".rule-agent-panel-body");
    const last = [...document.querySelectorAll(".rule-agent-bubble--assistant")].filter((b) => !b.classList.contains("rule-agent-bubble--typing")).pop();
    const lr = last.getBoundingClientRect();
    const br = body.getBoundingClientRect();
    return { elapsed: null, len: last.textContent.length, text: last.textContent.slice(0, 300), font: getComputedStyle(last).fontSize, lh: getComputedStyle(last).lineHeight, bubbleWithinBodyX: lr.left >= br.left - 1 && lr.right <= br.right + 1, scrollable: body.scrollHeight > body.clientHeight + 1, bodyClientH: body.clientHeight, bodyScrollH: body.scrollHeight };
  });
  console.log("Q1 elapsedMs", t1, JSON.stringify(m1));
  await page.screenshot({ path: "scratch/prod-ruleagent-desktop-q1.png" });

  const t2 = await ask("那点石成金怎么叠加？");
  const m2 = await page.evaluate(() => {
    const body = document.querySelector(".rule-agent-panel-body");
    const p = document.querySelector(".rule-agent-panel");
    const bubbles = [...document.querySelectorAll(".rule-agent-bubble--assistant")].filter((b) => !b.classList.contains("rule-agent-bubble--typing"));
    const last = bubbles[bubbles.length - 1];
    const lr = last.getBoundingClientRect();
    const br = body.getBoundingClientRect();
    const pr = p.getBoundingClientRect();
    const beforeTop = body.scrollTop;
    body.scrollTop = 0; const top = body.scrollTop;
    body.scrollTop = body.scrollHeight; const bottom = body.scrollTop;
    body.scrollTop = beforeTop;
    return { answers: bubbles.length, len: last.textContent.length, text: last.textContent.slice(0, 300), font: getComputedStyle(last).fontSize, lh: getComputedStyle(last).lineHeight, bubbleWithinBodyX: lr.left >= br.left - 1 && lr.right <= br.right + 1, bodyClientH: body.clientHeight, bodyScrollH: body.scrollHeight, bodyScrollW: body.scrollWidth, bodyClientW: body.clientWidth, scrollable: body.scrollHeight > body.clientHeight + 1, scrollTopMax: body.scrollHeight - body.clientHeight, scrollTest: { top, bottom }, panelW: Math.round(pr.width), panelH: Math.round(pr.height), panelInViewport: pr.x >= 0 && pr.y >= 0 && pr.bottom <= innerHeight + 1 && pr.right <= innerWidth + 1 };
  });
  console.log("Q2 elapsedMs", t2, JSON.stringify(m2));
  await page.screenshot({ path: "scratch/prod-ruleagent-desktop-q2.png" });
  console.log("ERRORS", JSON.stringify(errors, null, 2));
} finally {
  closed = true;
  clearTimeout(guard);
  await browser.close();
  console.log("desktop rule agent done");
}
