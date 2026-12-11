import puppeteer from "./node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js";
const browser = await puppeteer.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: "new", args: ["--no-sandbox", "--disable-gpu"], defaultViewport: { width: 1440, height: 1000 } });
const page = await browser.newPage();
const logs = [];
page.on("console", (m) => logs.push(`[${m.type()}] ${m.text()}`));
page.on("pageerror", (e) => logs.push(`[pageerror] ${e?.message || e}`));
page.on("requestfailed", (r) => logs.push(`[reqfail] ${r.url()} ${r.failure()?.errorText}`));
page.on("response", (r) => { if (r.url().includes("socket.io")) logs.push(`[socket http ${r.status()}] ${r.url()}`); });
await page.goto("https://guangyinduidu.com/", { waitUntil: "networkidle2", timeout: 40000 });
await page.waitForSelector('input[aria-label="昵称"]', { timeout: 20000 });
await new Promise((r) => setTimeout(r, 6000));
const state = await page.evaluate(() => ({
  text: document.body.innerText.slice(0, 500),
  localStorage: Object.fromEntries(Object.entries(localStorage).map(([k, v]) => [k, String(v).slice(0, 200)])),
  buildMeta: [...document.querySelectorAll("meta")].map((m) => ({ n: m.name, c: m.content })).filter((x) => x.n || x.c),
  scripts: [...document.querySelectorAll("script")].map((s) => s.src || s.textContent?.slice(0, 80)),
  connected: (() => { try { return window.__SOCKET__?.connected; } catch { return null; } })(),
}));
console.log(JSON.stringify(state, null, 2));
console.log("LOGS", JSON.stringify(logs, null, 2));
await browser.close();
