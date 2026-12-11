import puppeteer from "./node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const ADMIN_URL = "https://admin.guangyinduidu.com/";
const TOKEN = process.env.ADMIN_TOKEN || "";
const RID = process.env.RID || "RRCFA";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: "new",
  args: ["--no-sandbox", "--disable-gpu"],
  defaultViewport: { width: 1440, height: 1000 },
});
const page = await browser.newPage();
page.on("console", (m) => console.log("[console]", m.type(), m.text().slice(0, 300)));
page.on("pageerror", (e) => console.log("[pageerror]", String(e).slice(0, 500)));
page.on("dialog", async (d) => {
  console.log("[dialog]", d.type(), d.message().slice(0, 200));
  await d.accept();
});
page.on("response", (r) => {
  if (r.status() >= 400) console.log("[http]", r.status(), r.url().slice(0, 180));
});

try {
  await page.goto(ADMIN_URL, { waitUntil: "domcontentloaded", timeout: 45000 });
  await page.waitForSelector('input[type="password"]', { timeout: 30000 });
  await page.type('input[type="password"]', TOKEN);
  await page.click('button[type="submit"]');
  await page.waitForFunction(() => document.body.innerText.includes("当前活跃房间"), { timeout: 40000 });
  console.log("login ok");
  console.log("BODY1", (await page.evaluate(() => document.body.innerText)).replace(/\s+/g, " "));

  const info = await page.evaluate((rid) => {
    const btns = [...document.querySelectorAll("button")].filter((b) => (b.textContent || "").trim() === "进入");
    const btn = btns.find((b) => {
      let n = b;
      for (let i = 0; i < 4 && n; i++) {
        if ((n.textContent || "").includes(rid)) return true;
        n = n.parentElement;
      }
      return false;
    });
    if (!btn) return { found: false, btnCount: btns.length };
    let card = btn.parentElement;
    while (card && !(card.textContent || "").includes(rid)) card = card.parentElement;
    const html = card ? card.outerHTML.slice(0, 600) : "";
    btn.click();
    return { found: true, btnCount: btns.length, html };
  }, RID);
  console.log("ENTER INFO", JSON.stringify(info));
  await sleep(4000);
  console.log("BODY2", (await page.evaluate(() => document.body.innerText.replace(/\s+/g, " "))).slice(0, 1500));
  console.log("hasRoom", await page.evaluate((rid) => document.body.innerText.includes(`Room: ${rid}`), RID));
  await page.screenshot({ path: "scratch/qa-debug-enter.png" });
} catch (e) {
  console.log("ERR", String(e?.stack || e).slice(0, 1000));
  try {
    console.log("BODY_ERR", (await page.evaluate(() => document.body.innerText.replace(/\s+/g, " "))).slice(0, 800));
    await page.screenshot({ path: "scratch/qa-debug-enter-err.png" });
  } catch {}
} finally {
  await browser.close();
}
