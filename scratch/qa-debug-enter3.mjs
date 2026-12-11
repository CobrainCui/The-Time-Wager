import puppeteer from "./node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const ADMIN_URL = "https://admin.guangyinduidu.com/";
const PLAYER_URL = "https://guangyinduidu.com/";
const TOKEN = process.env.ADMIN_TOKEN || "";
const RID = process.env.RID || "RRCFA";
const NAME = process.env.QA_PLAYER_NAME || "质检四号";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: "new",
  args: ["--no-sandbox", "--disable-gpu"],
  defaultViewport: { width: 1440, height: 1000 },
});
const page = await browser.newPage();
page.on("console", (m) => { if (m.type() === "error") console.log("[console error]", m.text().slice(0, 250)); });
page.on("pageerror", (e) => console.log("[pageerror]", String(e).slice(0, 400)));
page.on("dialog", async (d) => { console.log("[dialog]", d.type(), d.message().slice(0, 200)); await d.accept(); });
const player = await browser.newPage();
player.on("console", (m) => { if (m.type() === "error") console.log("[player console]", m.text().slice(0, 250)); });
player.on("pageerror", (e) => console.log("[player pageerror]", String(e).slice(0, 400)));
player.on("dialog", async (d) => { console.log("[player dialog]", d.type(), d.message().slice(0, 200)); await d.accept(); });

try {
  // 玩家先加入（保持在线）
  await player.setViewport({ width: 1440, height: 1000 });
  await player.goto(PLAYER_URL, { waitUntil: "domcontentloaded", timeout: 45000 });
  const ni = await player.waitForSelector('input[aria-label="昵称"]', { timeout: 30000 });
  await ni.type(NAME, { delay: 20 });
  const ri = await player.waitForSelector('input[aria-label="房间号"]', { timeout: 10000 });
  await ri.type(RID, { delay: 20 });
  await player.evaluate(() => {
    const b = [...document.querySelectorAll("button")].find((x) => (x.textContent || "").trim() === "加入");
    b?.click();
  });
  await player.waitForSelector(".waiting-page", { timeout: 30000 });
  console.log("player joined", RID, NAME);

  // 管理员登录进入
  await page.goto(ADMIN_URL, { waitUntil: "domcontentloaded", timeout: 45000 });
  await page.waitForSelector('input[type="password"]', { timeout: 30000 });
  await page.type('input[type="password"]', TOKEN);
  await page.click('button[type="submit"]');
  await page.waitForFunction(() => document.body.innerText.includes("当前活跃房间"), { timeout: 40000 });
  console.log("admin login ok");
  console.log("BODY1", (await page.evaluate(() => document.body.innerText.replace(/\s+/g, " "))).slice(0, 500));
  await sleep(2000);
  const clicked = await page.evaluate((rid) => {
    const btns = [...document.querySelectorAll("button")].filter((b) => (b.textContent || "").trim() === "进入");
    const btn = btns.find((b) => (b.parentElement?.textContent || "").includes(rid));
    if (!btn) return false;
    btn.click();
    return true;
  }, RID);
  console.log("clicked", clicked);
  for (let i = 1; i <= 6; i++) {
    await sleep(1200);
    const state = await page.evaluate(() => ({
      text: document.body.innerText.replace(/\s+/g, " ").slice(0, 350),
      hasRoom: document.body.innerText.includes("Room:"),
      hasPhase: document.body.innerText.includes("阶段:"),
      buttons: [...document.querySelectorAll("button")].map((b) => (b.textContent || "").trim().slice(0, 10)).filter(Boolean).slice(0, 20),
    }));
    console.log(`AFTER_${i}`, JSON.stringify(state));
  }
  await page.screenshot({ path: "scratch/qa-debug-enter3.png" });
  console.log("PLAYER BODY", (await player.evaluate(() => document.body.innerText.replace(/\s+/g, " "))).slice(0, 600));
} catch (e) {
  console.log("ERR", String(e?.stack || e).slice(0, 1000));
  try { await page.screenshot({ path: "scratch/qa-debug-enter3-err.png" }); } catch {}
} finally {
  await browser.close();
}
