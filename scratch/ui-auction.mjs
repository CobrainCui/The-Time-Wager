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
await page.waitForSelector('input[aria-label="昵称"]', { timeout: 15000 });
await page.type('input[aria-label="昵称"]', "拍卖小光");
await page.evaluate(() => {
  [...document.querySelectorAll("button")].find((b) => b.textContent.includes("开始一局"))?.click();
});
await page.waitForFunction(() => /房间号|开始对局|阵容/.test(document.body.innerText), { timeout: 20000 });
await sleep(800);
await page.evaluate(() => {
  [...document.querySelectorAll("button")].find((b) => b.textContent.includes("开始对局"))?.click();
});
console.log("game started");

const deadline = Date.now() + 150_000;
let submitted = 0;
while (Date.now() < deadline) {
  const atAuction = await page.evaluate(
    () => !!document.querySelector(".auction-focus-card") || document.body.innerText.includes("正在拍")
  );
  if (atAuction) break;
  const clicked = await page.evaluate(() => {
    const b = [...document.querySelectorAll("button")].find((x) =>
      x.textContent.includes("锁定并提交投资")
    );
    if (!b || b.disabled) return false;
    b.click();
    return true;
  });
  if (clicked) {
    submitted += 1;
    console.log("submitted investment #" + submitted);
    await sleep(2500);
  } else {
    await sleep(800);
  }
}
console.log("auction reached?", await page.evaluate(() => !!document.querySelector(".auction-focus-card")));
await page.waitForSelector(".auction-focus-card", { timeout: 20000 });
await sleep(800);

const before = await page.evaluate(() => {
  const card = document.querySelector(".auction-focus-card");
  const btn = card?.querySelector(".buff-desc-expand-btn");
  return {
    title: card?.querySelector(".auction-focus-copy")?.textContent?.slice(0, 80),
    expandText: btn?.textContent,
    descLen: card?.querySelector(".auction-focus-copy")?.textContent?.length,
  };
});
console.log("before expand", JSON.stringify(before));
await page.screenshot({ path: "scratch/ui-auction-collapsed.png" });

await page.evaluate(() => {
  const card = document.querySelector(".auction-focus-card");
  card?.querySelector(".buff-desc-expand-btn")?.click();
});
await sleep(300);
const after = await page.evaluate(() => {
  const card = document.querySelector(".auction-focus-card");
  const btn = card?.querySelector(".buff-desc-expand-btn");
  return {
    expandText: btn?.textContent,
    descLen: card?.querySelector(".auction-focus-copy")?.textContent?.length,
    cardHeight: Math.round(card.getBoundingClientRect().height),
  };
});
console.log("after expand", JSON.stringify(after));
await page.screenshot({ path: "scratch/ui-auction-expanded.png" });

await browser.close();
console.log("auction UI test done");
