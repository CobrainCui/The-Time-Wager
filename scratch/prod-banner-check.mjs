import puppeteer from "./node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: "new",
  args: ["--no-sandbox", "--disable-gpu"],
  defaultViewport: { width: 1440, height: 300, deviceScaleFactor: 2 },
});
const page = await browser.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e).slice(0, 200)));
await page.goto("https://guangyinduidu.com/", { waitUntil: "networkidle2", timeout: 60_000 });
await sleep(1500);

// 关掉首页弹窗，露出顶部紧急横幅
const dismissed = await page.evaluate(() => {
  const btns = Array.from(document.querySelectorAll(".official-popup-primary-actions button"));
  const target = btns.find((b) => (b.textContent || "").includes("我知道了")) || btns[0];
  if (target) {
    target.click();
    return true;
  }
  return false;
});
console.log("popup dismissed:", dismissed);
await sleep(800);

const banner = await page.evaluate(() => {
  const el = document.querySelector(".official-urgent-banner__text");
  const vp = document.querySelector(".official-urgent-banner__text-viewport");
  if (!el || !vp) return null;
  const r = el.getBoundingClientRect();
  return {
    cls: el.className,
    x: Math.round(r.x),
    textWidth: Math.round(r.width),
    viewportWidth: vp.clientWidth,
    cssVar: getComputedStyle(el).getPropertyValue("--marquee-duration").trim(),
  };
});
console.log("banner:", JSON.stringify(banner));

await page.screenshot({ path: "D:/workspace/光阴对赌新新新/scratch/prod-banner-1.png" });
await sleep(4000);
const after = await page.evaluate(() => {
  const el = document.querySelector(".official-urgent-banner__text");
  return el ? { x: Math.round(el.getBoundingClientRect().x) } : null;
});
await page.screenshot({ path: "D:/workspace/光阴对赌新新新/scratch/prod-banner-2.png" });
console.log("after 4s:", JSON.stringify(after));
console.log("moved px:", banner && after ? banner.x - after.x : "n/a");
console.log("errors:", errors.length ? errors : "none");
await browser.close();
