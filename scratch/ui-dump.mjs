import puppeteer from "./node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js";
const browser = await puppeteer.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: "new", args:["--no-sandbox"], defaultViewport:{width:1440,height:1000} });
const page = await browser.newPage();
await page.goto("http://localhost:5173/", { waitUntil:"networkidle2", timeout:30000 });
await new Promise(r=>setTimeout(r,1500));
console.log(await page.evaluate(()=>document.body.innerText.slice(0,2000)));
console.log("BUTTONS", await page.evaluate(()=>[...document.querySelectorAll("button")].map(b=>b.textContent.trim().slice(0,40))));
await page.screenshot({path:"scratch/ui-lobby.png"});
await browser.close();
