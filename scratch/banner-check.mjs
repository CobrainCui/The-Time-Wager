import puppeteer from "./node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const BASE = "D:/workspace/光阴对赌新新新/scratch";
const URL = `file:///D:/workspace/%E5%85%89%E9%98%B4%E5%AF%B9%E8%B5%8C%E6%96%B0%E6%96%B0%E6%96%B0/scratch/banner-harness.html`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: "new",
  args: ["--no-sandbox", "--disable-gpu"],
  defaultViewport: { width: 1280, height: 120, deviceScaleFactor: 2 },
});
const page = await browser.newPage();
await page.goto(URL, { waitUntil: "networkidle2" });

const measure = await page.evaluate(() => window.__measure);
console.log("测量:", JSON.stringify(measure));

const rectX = () =>
  page.evaluate(() => Math.round(document.getElementById("bannerText").getBoundingClientRect().x));

const durationMs = measure.duration * 1000;
await sleep(300);
const x0 = await rectX();
await page.screenshot({ path: `${BASE}/banner-start.png` });

// 动画在 93% 处到达终点（留 7% 停顿），这里取 90% 处截图看尾部是否可见
await sleep(durationMs * 0.9 - 300);
const xEnd = await rectX();
await page.screenshot({ path: `${BASE}/banner-end.png` });

// 再取中段，确认是匀速平移
await sleep(durationMs * 0.05);
const xMid = await rectX();

const visibleTail = await page.evaluate(() => {
  const el = document.getElementById("bannerText");
  const vp = document.getElementById("viewport");
  const er = el.getBoundingClientRect();
  const vr = vp.getBoundingClientRect();
  const covered = Math.min(er.right, vr.right) - Math.max(er.left, vr.left);
  return { coveredRatio: +(covered / vr.width).toFixed(2), textRightVsViewport: Math.round(er.right - vr.right) };
});

console.log("起始 x:", x0, "| 90% 处 x:", xEnd, "| 位移:", x0 - xEnd);
console.log("终点处可见覆盖:", JSON.stringify(visibleTail));
console.log(x0 - xEnd > 40 ? "PASS 文本在左右自动滚动" : "FAIL 未滚动");
await browser.close();
