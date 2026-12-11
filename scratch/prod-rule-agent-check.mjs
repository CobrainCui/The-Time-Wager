import puppeteer from "./node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const URL = "https://guangyinduidu.com/";
const OUT = "D:/workspace/光阴对赌新新新/scratch";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const QUESTIONS = [
  "保险卡在什么情况下赔付？赔多少？",
  "拍卖时出价会立刻扣钱吗？起拍价和加价是多少？",
  "打火机是怎么判定的？没烧中会怎样？",
  "如果我这轮投入的精力超过了项目上限，会怎样？",
];

const consoleErrors = [];
const pageErrors = [];
const requestFailures = [];
const chatResponses = [];
let currentSendAt = null;

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: "new",
  args: ["--no-sandbox", "--disable-gpu"],
  defaultViewport: { width: 1440, height: 1000 },
});

let hardTimer = setTimeout(async () => {
  console.error("HARD TIMEOUT: closing browser");
  try { await browser.close(); } catch {}
  process.exit(2);
}, 540_000);
hardTimer.unref?.();

const page = await browser.newPage();
page.setDefaultTimeout(30_000);
page.on("console", (m) => {
  if (m.type() === "error") consoleErrors.push(m.text());
});
page.on("pageerror", (e) => pageErrors.push(String(e && e.message ? e.message : e)));
page.on("requestfailed", (r) => {
  const u = r.url();
  if (u.includes("/api/")) requestFailures.push(`${r.method()} ${u} :: ${r.failure()?.errorText}`);
});
page.on("response", async (r) => {
  const u = r.url();
  if (!u.includes("/api/rule-agent/")) return;
  const rec = { url: u, status: r.status(), method: r.request().method(), elapsedMs: currentSendAt ? Date.now() - currentSendAt : null };
  if (u.endsWith("/chat")) {
    rec.body = (await r.text().catch(() => "")).slice(0, 500);
  }
  chatResponses.push(rec);
});

async function assistantCount() {
  return page.evaluate(() =>
    document.querySelectorAll(".rule-agent-bubble--assistant:not(.rule-agent-bubble--typing)").length
  );
}

async function getPanelMetrics(label) {
  return page.evaluate((label) => {
    const panel = document.querySelector(".rule-agent-panel");
    const body = document.querySelector(".rule-agent-panel-body");
    const bubbles = [...document.querySelectorAll(".rule-agent-bubble--assistant:not(.rule-agent-bubble--typing)")];
    const last = bubbles[bubbles.length - 1];
    const bb = last ? last.getBoundingClientRect() : null;
    const br = body ? body.getBoundingClientRect() : null;
    const cs = last ? getComputedStyle(last) : null;
    const panelCs = panel ? getComputedStyle(panel) : null;
    const bodyCs = body ? getComputedStyle(body) : null;
    let scrolled = null;
    if (body) {
      const before = body.scrollTop;
      body.scrollTop = 0;
      scrolled = body.scrollTop;
      body.scrollTop = before;
    }
    return {
      label,
      viewport: { w: innerWidth, h: innerHeight },
      panel: panel ? {
        width: Math.round(panel.getBoundingClientRect().width),
        height: Math.round(panel.getBoundingClientRect().height),
        maxHeight: panelCs.maxHeight,
        top: Math.round(panel.getBoundingClientRect().top),
        bottom: Math.round(panel.getBoundingClientRect().bottom),
      } : null,
      body: body ? {
        clientHeight: body.clientHeight,
        scrollHeight: body.scrollHeight,
        overflowY: bodyCs.overflowY,
        scrollable: body.scrollHeight > body.clientHeight,
        canScrollToTop: scrolled === 0 && body.scrollHeight > body.clientHeight,
        padding: bodyCs.padding,
      } : null,
      bubble: last ? {
        count: bubbles.length,
        textLen: last.textContent.length,
        width: bb ? Math.round(bb.width) : null,
        height: bb ? Math.round(bb.height) : null,
        fontSize: cs.fontSize,
        lineHeight: cs.lineHeight,
        whiteSpace: cs.whiteSpace,
        wordBreak: cs.wordBreak,
        partiallyBelowViewport: bb && br ? Math.round(Math.max(0, bb.bottom - br.bottom)) : null,
      } : null,
    };
  }, label);
}

function first200(s) {
  return s.replace(/\s+/g, " ").trim().slice(0, 200);
}

try {
  await page.evaluateOnNewDocument(() => {
    try { localStorage.removeItem("ruleAgentChat.v1"); } catch {}
  });

  await page.goto(URL, { waitUntil: "networkidle2", timeout: 60_000 });
  await page.waitForSelector('button[aria-label="打开规则助手"]', { timeout: 25_000 });
  await page.click('button[aria-label="打开规则助手"]');
  await page.waitForSelector(".rule-agent-input", { timeout: 10_000 });
  await page.waitForSelector(".rule-agent-bubble--assistant", { timeout: 10_000 });

  const welcome = await page.evaluate(() => {
    const b = document.querySelector(".rule-agent-bubble--assistant");
    const input = document.querySelector(".rule-agent-input");
    return {
      welcome: b ? b.textContent.trim() : null,
      inputPlaceholder: input ? input.placeholder : null,
      inputDisabled: input ? input.disabled : null,
      sendDisabled: document.querySelector(".rule-agent-send-btn")?.disabled ?? null,
    };
  });
  console.log("WELCOME " + JSON.stringify(welcome));
  await page.screenshot({ path: `${OUT}/prod-rule-agent-welcome.png` });

  const results = [];
  for (let i = 0; i < QUESTIONS.length; i++) {
    const q = QUESTIONS[i];
    const before = await assistantCount();
    await page.click(".rule-agent-input");
    await page.type(".rule-agent-input", q, { delay: 5 });
    await page.waitForFunction(
      () => !document.querySelector(".rule-agent-send-btn")?.disabled,
      { timeout: 5_000 }
    );
    const t0 = Date.now();
    currentSendAt = t0;
    await page.evaluate(() => document.querySelector(".rule-agent-send-btn")?.click());

    let timedOut = false;
    let err = null;
    try {
      await page.waitForFunction(
        () => {
          const users = document.querySelectorAll(".rule-agent-bubble--user").length;
          const assistants = document.querySelectorAll(
            ".rule-agent-bubble--assistant:not(.rule-agent-bubble--typing)"
          ).length;
          return users >= 1 && assistants >= users && !document.querySelector(".rule-agent-bubble--typing");
        },
        { timeout: 120_000, polling: 200 }
      );
    } catch (e) {
      timedOut = true;
      err = String(e.message || e).slice(0, 300);
    }
    const elapsedMs = Date.now() - t0;
    await sleep(400);

    const answer = await page.evaluate(() => {
      const bubbles = [...document.querySelectorAll(".rule-agent-bubble--assistant:not(.rule-agent-bubble--typing)")];
      const last = bubbles[bubbles.length - 1];
      const typing = !!document.querySelector(".rule-agent-bubble--typing");
      const body = document.querySelector(".rule-agent-panel-body");
      return {
        text: last ? last.textContent : "",
        typing,
        atBottom: body ? Math.abs(body.scrollHeight - body.scrollTop - body.clientHeight) <= 2 : null,
      };
    });

    const rec = {
      index: i + 1,
      question: q,
      elapsedMs,
      elapsedSec: +(elapsedMs / 1000).toFixed(1),
      timedOut,
      error: err,
      answerLen: answer.text.length,
      answerFirst200: first200(answer.text),
      answerFull: answer.text,
      typingStillVisible: answer.typing,
      scrollAtBottom: answer.atBottom,
    };
    results.push(rec);
    await page.screenshot({ path: `${OUT}/prod-rule-agent-q${i + 1}.png` });
    console.log(`Q${i + 1} DONE ${rec.elapsedSec}s len=${rec.answerLen} timeout=${timedOut} :: ${rec.answerFirst200}`);
  }

  // trim full answers for compact terminal output
  console.log(
    "ANSWERS_FULL " +
      JSON.stringify(results.map((r) => ({ q: r.index, text: r.answerFull })))
  );

  const desktopMetrics = await getPanelMetrics("desktop-1440x1000");
  console.log("METRICS_DESKTOP " + JSON.stringify(desktopMetrics));

  await page.setViewport({ width: 390, height: 844 });
  await sleep(600);
  const mobileMetrics = await getPanelMetrics("mobile-390x844");
  console.log("METRICS_MOBILE " + JSON.stringify(mobileMetrics));
  await page.screenshot({ path: `${OUT}/prod-rule-agent-mobile.png` });

  console.log("CONSOLE_ERRORS " + JSON.stringify(consoleErrors));
  console.log("PAGE_ERRORS " + JSON.stringify(pageErrors));
  console.log("REQUEST_FAILURES " + JSON.stringify(requestFailures));
  console.log("CHAT_RESPONSES " + JSON.stringify(chatResponses));
  console.log("SUMMARY " + JSON.stringify({ results, desktopMetrics, mobileMetrics, welcome }));
} catch (e) {
  console.error("FATAL " + (e && e.stack ? e.stack : e));
  console.log("CONSOLE_ERRORS " + JSON.stringify(consoleErrors));
  console.log("PAGE_ERRORS " + JSON.stringify(pageErrors));
  console.log("REQUEST_FAILURES " + JSON.stringify(requestFailures));
  process.exitCode = 1;
} finally {
  clearTimeout(hardTimer);
  try { await browser.close(); } catch {}
}
