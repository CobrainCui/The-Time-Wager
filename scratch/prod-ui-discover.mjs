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
let done = false;
const hardTimeout = setTimeout(async () => {
  if (done) return;
  console.log("HARD TIMEOUT");
  try { await browser.close(); } catch {}
  process.exit(2);
}, 90_000);

try {
  const page = await browser.newPage();
  const errors = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push("[console.error] " + m.text());
  });
  page.on("pageerror", (e) => errors.push("[pageerror] " + (e?.stack || e?.message || String(e))));
  page.on("requestfailed", (r) => {
    if (!r.url().includes("favicon")) errors.push("[requestfailed] " + r.url() + " " + (r.failure()?.errorText || ""));
  });
  await page.goto(URL, { waitUntil: "networkidle2", timeout: 40000 });
  await page.waitForFunction(() => document.body.innerText.includes("光阴对弈"), { timeout: 20000 });
  await sleep(1200);
  const data = await page.evaluate(() => ({
    url: location.href,
    title: document.title,
    viewport: { w: innerWidth, h: innerHeight },
    bodyText: document.body.innerText.slice(0, 1500),
    buttons: [...document.querySelectorAll("button")].map((b) => ({
      text: (b.textContent || "").trim().slice(0, 50),
      aria: b.getAttribute("aria-label"),
      cls: b.className,
      visible: b.getBoundingClientRect().width > 0 && b.getBoundingClientRect().height > 0,
    })),
    scripts: [...document.querySelectorAll("script[src]")].map((s) => s.getAttribute("src")),
    styles: [...document.querySelectorAll("link[rel=stylesheet]")].map((l) => l.getAttribute("href")),
    hasRuleFab: !!document.querySelector('button[aria-label="打开规则助手"]'),
  }));
  console.log(JSON.stringify(data, null, 2));
  const health = await page.evaluate(async () => {
    const tryUrls = ["/api/rule-agent/health", "/api/ruleAgent/health", "/api/rule_agent/health"];
    const out = {};
    for (const u of tryUrls) {
      try {
        const r = await fetch(u);
        out[u] = { status: r.status, body: (await r.text()).slice(0, 300) };
      } catch (e) { out[u] = { error: String(e) }; }
    }
    return out;
  });
  console.log("HEALTH", JSON.stringify(health, null, 2));
  console.log("ERRORS", JSON.stringify(errors, null, 2));
  await page.screenshot({ path: "scratch/prod-lobby-1440x1000.png" });
} finally {
  done = true;
  clearTimeout(hardTimeout);
  await browser.close();
  console.log("discover done");
}
