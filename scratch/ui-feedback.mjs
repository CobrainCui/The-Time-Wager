import puppeteer from "./node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js";

const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const unique = `自动化联调${Date.now().toString(36).slice(-5)}`;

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
page.on("pageerror", (e) => console.log("[pageerror]", e.message));
page.on("dialog", async (d) => {
  console.log("[dialog]", d.message().slice(0, 60));
  await d.accept();
});

async function clickText(text, selector = "button") {
  const ok = await page.evaluate(
    (sel, t) => {
      const el = [...document.querySelectorAll(sel)].find((b) =>
        (b.textContent ?? "").replace(/\s+/g, "").includes(t.replace(/\s+/g, ""))
      );
      if (!el) return false;
      el.click();
      return true;
    },
    selector,
    text
  );
  if (!ok) throw new Error(`button not found: ${text}`);
}

await page.goto("http://localhost:5173/", { waitUntil: "networkidle2", timeout: 30000 });
await page.waitForSelector('input[aria-label="昵称"]', { timeout: 15000 });

// 首页入口
await clickText("玩家评价");
await page.waitForSelector(".feedback-panel", { timeout: 10000 });
await sleep(800);
const lobbyState = await page.evaluate(() => ({
  summary: document.querySelector(".feedback-summary")?.textContent?.trim(),
  items: document.querySelectorAll(".feedback-item").length,
  anonLabels: [...document.querySelectorAll(".feedback-anon")].map((e) => e.textContent),
  hasNickname: document.body.innerText.includes("自动化联调") ? undefined : false,
  panel: (() => {
    const r = document.querySelector(".feedback-panel")?.getBoundingClientRect();
    return r ? { w: Math.round(r.width), h: Math.round(r.height), x: Math.round(r.x), y: Math.round(r.y) } : null;
  })(),
}));
console.log("LOBBY_LIST", JSON.stringify(lobbyState));
await page.screenshot({ path: "scratch/feedback-lobby.png" });

// 写评价
await clickText("写评价");
await page.waitForSelector(".feedback-write", { timeout: 5000 });
await page.click('.feedback-rating-btn[aria-label="4 星"]');
await page.type(".feedback-textarea", `自动化联调评价：\n\n规则清楚，AI 也会主动聊天。${unique}`);
const tagClicks = await page.evaluate(() => {
  const tags = [...document.querySelectorAll(".feedback-tags button")];
  tags[0]?.click();
  tags[1]?.click();
  return tags.map((t) => t.textContent);
});
console.log("TAGS", JSON.stringify(tagClicks));
await page.screenshot({ path: "scratch/feedback-write.png" });
await clickText("提交评价");
await page.waitForFunction(
  (text) => document.body.innerText.includes(text),
  { timeout: 15000 },
  unique
);
await sleep(500);
const afterSubmit = await page.evaluate(() => ({
  success: document.querySelector(".feedback-success")?.textContent?.trim(),
  first: document.querySelector(".feedback-item .feedback-item-content")?.textContent?.trim(),
  hasAnon: !!document.querySelector(".feedback-anon"),
  summary: document.querySelector(".feedback-summary")?.textContent?.trim(),
}));
console.log("AFTER_SUBMIT", JSON.stringify(afterSubmit));
await page.screenshot({ path: "scratch/feedback-submitted.png" });

// 关闭弹层
await page.click(".feedback-close");
await page.waitForFunction(() => !document.querySelector(".feedback-panel"), { timeout: 5000 });
console.log("CLOSED ok");

// 移动端
await page.setViewport({ width: 390, height: 844 });
await clickText("玩家评价");
await page.waitForSelector(".feedback-panel", { timeout: 10000 });
await sleep(600);
const mobile = await page.evaluate(() => {
  const r = document.querySelector(".feedback-panel")?.getBoundingClientRect();
  return {
    vw: window.innerWidth,
    vh: window.innerHeight,
    panel: r ? { w: Math.round(r.width), h: Math.round(r.height), x: Math.round(r.x), y: Math.round(r.y) } : null,
    horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth + 1,
  };
});
console.log("MOBILE", JSON.stringify(mobile));
await page.screenshot({ path: "scratch/feedback-mobile.png" });
await page.setViewport({ width: 1440, height: 1000 });

// 管理端
const admin = await browser.newPage();
admin.on("console", (m) => {
  if (m.type() === "error") console.log("[admin page error]", m.text());
});
admin.on("dialog", async (d) => {
  console.log("[admin dialog]", d.message().slice(0, 40));
  await d.accept();
});
await admin.goto("http://localhost:5173/admin.html", { waitUntil: "networkidle2", timeout: 30000 });
await admin.waitForSelector('input[placeholder="ADMIN_TOKEN"]', { timeout: 15000 });
await admin.type('input[placeholder="ADMIN_TOKEN"]', "local-test-admin");
const loginClicked = await admin.evaluate(() => {
  const b = [...document.querySelectorAll("button")].find((x) => x.textContent?.includes("登录"));
  if (!b) return false;
  b.click();
  return true;
});
if (!loginClicked) throw new Error("admin login button missing");
await admin.waitForFunction(() => document.body.innerText.includes("管理控制台"), { timeout: 20000 });
console.log("ADMIN_LOGGED_IN");
await sleep(500);
const adminOpened = await admin.evaluate(() => {
  const b = [...document.querySelectorAll("button")].find((x) => x.textContent?.includes("玩家评价"));
  if (!b) return false;
  b.click();
  return true;
});
if (!adminOpened) throw new Error("admin feedback button missing");
await admin.waitForSelector(".admin-feedback-page", { timeout: 10000 });
await sleep(800);

const findAdminCard = async () =>
  admin.evaluate((text) => {
    const cards = [...document.querySelectorAll(".admin-feedback-card, li, article, div")].filter((el) =>
      (el.textContent ?? "").includes(text)
    );
    const card = cards[cards.length - 1];
    if (!card) return null;
    return {
      text: card.textContent?.slice(0, 160),
      buttons: [...card.querySelectorAll("button")].map((b) => b.textContent?.trim()),
    };
  }, unique);
console.log("ADMIN_CARD", JSON.stringify(await findAdminCard()));
await admin.screenshot({ path: "scratch/admin-feedback.png" });

const hideClicked = await admin.evaluate((text) => {
  const nodes = [...document.querySelectorAll("div, li, article")].filter((el) =>
    (el.textContent ?? "").includes(text)
  );
  const card = nodes[nodes.length - 1];
  const b = card ? [...card.querySelectorAll("button")].find((x) => x.textContent?.includes("隐藏")) : null;
  if (!b) return false;
  b.click();
  return true;
}, unique);
console.log("HIDE_CLICKED", hideClicked);
await sleep(1200);

// 公开列表不再出现
const pub = await browser.newPage();
await pub.goto("http://localhost:5173/", { waitUntil: "networkidle2", timeout: 30000 });
await pub.waitForSelector('input[aria-label="昵称"]', { timeout: 15000 });
await pub.evaluate(() => {
  const b = [...document.querySelectorAll("button")].find((x) => x.textContent?.trim() === "玩家评价");
  b?.click();
});
await pub.waitForSelector(".feedback-panel", { timeout: 10000 });
await sleep(800);
const afterHide = await pub.evaluate((text) => ({
  containsHidden: document.body.innerText.includes(text),
  summary: document.querySelector(".feedback-summary")?.textContent?.trim(),
}), unique);
console.log("AFTER_HIDE_PUBLIC", JSON.stringify(afterHide));

// 恢复
const restoreClicked = await admin.evaluate((text) => {
  const nodes = [...document.querySelectorAll("div, li, article")].filter((el) =>
    (el.textContent ?? "").includes(text)
  );
  const card = nodes[nodes.length - 1];
  const b = card ? [...card.querySelectorAll("button")].find((x) => x.textContent?.includes("恢复")) : null;
  if (!b) return false;
  b.click();
  return true;
}, unique);
console.log("RESTORE_CLICKED", restoreClicked);
await sleep(1200);
const afterRestore = await pub.evaluate((text) => ({
  contains: document.body.innerText.includes(text),
}), unique);
console.log("AFTER_RESTORE_PUBLIC", JSON.stringify(afterRestore));

await browser.close();
console.log("feedback UI test done");
