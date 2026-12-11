import puppeteer from "./node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const ADMIN_URL = "https://admin.guangyinduidu.com/";
const TOKEN = process.env.ADMIN_TOKEN || "";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: CHROME, headless: "new",
  args: ["--no-sandbox", "--disable-gpu"],
  defaultViewport: { width: 1440, height: 1000 },
});
const page = await browser.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e?.message || e)));
page.on("dialog", async (d) => { try { await d.accept(); } catch {} });
try {
  await page.goto(ADMIN_URL, { waitUntil: "domcontentloaded", timeout: 45000 });
  await page.waitForSelector('input[type="password"]', { timeout: 30000 });
  await page.type('input[type="password"]', TOKEN);
  await page.click('button[type="submit"]');
  await page.waitForFunction(() => document.body.innerText.includes("当前活跃房间"), { timeout: 40000 });
  await sleep(2500);
  const cards = await page.evaluate(() => [...document.querySelectorAll("button")]
    .filter((b) => (b.textContent || "").trim() === "进入")
    .map((b) => (b.parentElement?.textContent || "").replace(/\s+/g, " ").trim()));
  console.log(JSON.stringify({ cards, errors }, null, 2));
} catch (e) {
  console.log(JSON.stringify({ fatal: String(e?.message || e), errors }, null, 2));
} finally {
  await browser.close();
}
