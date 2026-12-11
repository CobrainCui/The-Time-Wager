import puppeteer from "./node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const URL = process.env.UI_URL || "http://localhost:5173/";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: "new",
  args: ["--no-sandbox", "--disable-gpu"],
  defaultViewport: { width: 1200, height: 820 },
});
const page = await browser.newPage();
page.on("console", (m) => {
  if (m.type() === "error") console.log("[page error]", m.text());
});
await page.goto(URL, { waitUntil: "networkidle2", timeout: 30000 });
await page.waitForSelector('input[aria-label="昵称"]', { timeout: 15000 });
await page.type('input[aria-label="昵称"]', "群测小光");
await page.evaluate(() => {
  [...document.querySelectorAll("button")].find((b) => b.textContent.includes("开始一局"))?.click();
});
console.log("clicked create room");

// 等待进入等待房，点开始（若自动主持先开局则跳过）
await page.waitForFunction(
  () => /房间号|开始对局|阵容/.test(document.body.innerText),
  { timeout: 20000 }
);
await sleep(800);
const startBtn = await page.evaluate(() => {
  const b = [...document.querySelectorAll("button")].find((x) => x.textContent.includes("开始对局"));
  if (!b) return false;
  b.click();
  return true;
});
console.log("clicked start:", startBtn);

// 等到投资阶段（私信坞出现）
await page.waitForFunction(
  () => !!document.querySelector('.player-chat-dock') && document.body.innerText.includes("锁定"),
  { timeout: 90000 }
);
console.log("investment phase reached");

const groupBtn = await page.evaluate(() => {
  const b = [...document.querySelectorAll("button")].find((x) =>
    (x.getAttribute("aria-label") || "").includes("建群聊")
  );
  if (!b) return null;
  b.click();
  return b.getAttribute("aria-label");
});
console.log("clicked group button:", groupBtn);

await page.waitForSelector(".player-chat-modal", { timeout: 5000 });
await sleep(400);
const box = await page.evaluate(() => {
  const m = document.querySelector(".player-chat-modal");
  const r = m.getBoundingClientRect();
  const close = document.querySelector(".player-chat-modal-close");
  const overlay = document.querySelector(".player-chat-modal-backdrop");
  const or = overlay.getBoundingClientRect();
  return {
    modal: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
    overlay: { x: Math.round(or.x), y: Math.round(or.y), w: Math.round(or.width), h: Math.round(or.height) },
    viewport: { w: innerWidth, h: innerHeight },
    closeVisible: !!close && close.getBoundingClientRect().width > 0,
    bodyScrollWidth: document.body.scrollWidth,
  };
});
console.log("modal box", JSON.stringify(box));
await page.screenshot({ path: "scratch/ui-group-modal.png" });

// 关闭：点右上角 X
await page.click(".player-chat-modal-close");
await sleep(300);
const closed = await page.evaluate(() => !document.querySelector(".player-chat-modal"));
console.log("closed by X:", closed);

await browser.close();
console.log("group UI test done");
