import puppeteer from "./node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const URL = "file:///D:/workspace/%E5%85%89%E9%98%B4%E5%AF%B9%E8%B5%8C%E6%96%B0%E6%96%B0%E6%96%B0/scratch/banner-harness.html";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: "new",
  args: ["--no-sandbox", "--disable-gpu"],
  defaultViewport: { width: 1280, height: 120, deviceScaleFactor: 2 },
});
const page = await browser.newPage();
await page.goto(URL, { waitUntil: "networkidle2" });
await sleep(19_200);
const x = await page.evaluate(() => Math.round(document.getElementById("bannerText").getBoundingClientRect().x));
await page.screenshot({ path: "D:/workspace/光阴对赌新新新/scratch/banner-end.png" });
console.log("t≈19.2s x =", x);
await browser.close();
