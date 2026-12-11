import puppeteer from "./node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const URL = "https://guangyinduidu.com/";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const VIEWPORTS = [
  { w: 1440, h: 1000, tag: "1440x1000" },
  { w: 390, h: 844, tag: "390x844" },
];

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: "new",
  args: ["--no-sandbox", "--disable-gpu", "--window-size=1440,1000"],
  defaultViewport: { width: 1440, height: 1000 },
});
let closed = false;
const guard = setTimeout(async () => {
  if (closed) return;
  console.log("HARD TIMEOUT — closing");
  try { await browser.close(); } catch {}
  process.exit(2);
}, 180_000);

const allErrors = [];

async function measurePage(page, tag, pageNo) {
  const data = await page.evaluate(() => {
    const panel = document.querySelector(".tutorial-slide-panel");
    const h1 = panel?.querySelector("h1");
    const copy =
      panel?.querySelector(".tutorial-slide-panel__copy") ||
      (h1 && h1.nextElementSibling && h1.nextElementSibling.tagName === "DIV" ? h1.nextElementSibling : null);
    const body = panel?.querySelector(".tutorial-slide-panel__body");
    const card = document.querySelector(".tutorial-view-card");
    const overlay = document.querySelector(".lobby-tutorial-overlay");

    const px = (v) => (v ? Math.round(parseFloat(v) * 100) / 100 : null);
    const rect = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), bottom: Math.round(r.bottom) };
    };

    // body font: the deepest visible text-bearing elements inside copy, excluding buttons/labels
    const fontSamples = [];
    if (copy) {
      const walker = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT);
      const seen = new Set();
      let n;
      while ((n = walker.nextNode())) {
        const t = (n.textContent || "").trim();
        if (t.length < 4) continue;
        const el = n.parentElement;
        if (!el || seen.has(el)) continue;
        seen.add(el);
        if (el.closest("button")) continue;
        const cs = getComputedStyle(el);
        if (cs.display === "none" || cs.visibility === "hidden") continue;
        const lh = cs.lineHeight;
        fontSamples.push({
          text: t.slice(0, 26),
          font: px(cs.fontSize),
          lineHeight: lh === "normal" ? null : px(lh),
          tag: el.tagName.toLowerCase(),
          cls: (el.className && String(el.className).slice(0, 40)) || "",
        });
      }
    }
    // dominant body font (text length weighted)
    const weight = new Map();
    for (const s of fontSamples) weight.set(s.font, (weight.get(s.font) || 0) + (s.text?.length || 0));
    let dominant = null, best = 0;
    for (const [f, w] of weight) if (w > best) { best = w; dominant = f; }

    const overflowEls = [];
    const vw = window.innerWidth;
    for (const el of document.querySelectorAll("body *")) {
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden") continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      if (r.right > vw + 2 || r.left < -2) {
        overflowEls.push({ tag: el.tagName.toLowerCase(), cls: String(el.className || "").slice(0, 70), left: Math.round(r.left), right: Math.round(r.right), w: Math.round(r.width) });
        if (overflowEls.length > 12) break;
      }
    }

    const hScroll = [];
    for (const el of document.querySelectorAll("body *")) {
      const cs = getComputedStyle(el);
      if (cs.display === "none") continue;
      if (el.scrollWidth > el.clientWidth + 2 && el.clientWidth > 0) {
        hScroll.push({ tag: el.tagName.toLowerCase(), cls: String(el.className || "").slice(0, 70), scrollW: el.scrollWidth, clientW: el.clientWidth, overflowX: cs.overflowX });
        if (hScroll.length > 12) break;
      }
    }

    return {
      title: h1?.textContent?.trim() || null,
      titleFont: h1 ? px(getComputedStyle(h1).fontSize) : null,
      titleRect: rect(h1),
      copyRect: rect(copy),
      bodyRect: rect(body),
      cardRect: rect(card),
      panelRect: rect(panel),
      bodyFontDominant: dominant,
      bodyFontSamples: fontSamples.slice(0, 8),
      fitClass: panel?.className || null,
      viewport: { w: window.innerWidth, h: window.innerHeight },
      docScrollWidth: document.documentElement.scrollWidth,
      docClientWidth: document.documentElement.clientWidth,
      overlay: overlay ? { scrollH: overlay.scrollHeight, clientH: overlay.clientHeight, scrollW: overlay.scrollWidth, clientW: overlay.clientWidth } : null,
      overflowEls,
      hScroll,
    };
  });
  console.log(`[${tag}] p${pageNo}`, JSON.stringify(data));
  await page.screenshot({ path: `scratch/prod-tut-${tag}-p${pageNo}.png` });
  return data;
}

try {
  for (const vp of VIEWPORTS) {
    const page = await browser.newPage();
    await page.setViewport({ width: vp.w, height: vp.h, deviceScaleFactor: 1, isMobile: vp.w < 500, hasTouch: vp.w < 500 });
    const errors = [];
    page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
    page.on("pageerror", (e) => errors.push("[pageerror] " + (e?.stack || e?.message || String(e))));
    page.on("response", (r) => { if (r.status() >= 400 && !r.url().includes("favicon")) errors.push(`[http ${r.status()}] ${r.url()}`); });

    await page.goto(URL, { waitUntil: "networkidle2", timeout: 40000 });
    await page.waitForFunction(() => document.body.innerText.includes("光阴对弈"), { timeout: 20000 });
    await page.evaluate(() => document.fonts?.ready);
    await sleep(800);

    const opened = await page.evaluate(() => {
      const b = [...document.querySelectorAll("button")].find((x) => (x.textContent || "").includes("3 分钟看懂怎么玩"));
      if (!b) return false;
      b.click();
      return true;
    });
    if (!opened) throw new Error("tutorial button not found");
    await page.waitForSelector(".tutorial-slide-panel", { timeout: 8000 });
    await sleep(700);

    for (let p = 1; p <= 5; p++) {
      await measurePage(page, vp.tag, p);
      if (p < 5) {
        const ok = await page.evaluate(() => {
          const b = [...document.querySelectorAll("button")].find((x) => (x.textContent || "").includes("下一页"));
          if (!b) return false;
          b.click();
          return true;
        });
        if (!ok) { console.log(`[${vp.tag}] next button missing at p${p}`); break; }
        await sleep(600);
      }
    }
    allErrors.push({ viewport: vp.tag, errors });
    await page.close();
  }
} finally {
  console.log("ERRORS", JSON.stringify(allErrors, null, 2));
  closed = true;
  clearTimeout(guard);
  await browser.close();
  console.log("tutorial test done");
}
