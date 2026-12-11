import puppeteer from "./node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js";
const browser = await puppeteer.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: "new", args: ["--no-sandbox","--disable-gpu"], defaultViewport:{width:1440,height:1000}});
for (const [name,url,sel] of [["player","https://guangyinduidu.com/",'input[aria-label="昵称"]'],["admin","https://admin.guangyinduidu.com/",null]]) {
  const page = await browser.newPage(); const logs=[];
  page.on("console",m=>{if(["error","warning"].includes(m.type()))logs.push(`[${m.type()}] ${m.text().slice(0,200)}`)});
  page.on("pageerror",e=>logs.push(`[pageerror] ${e?.message}`));
  page.on("requestfailed",r=>logs.push(`[reqfail] ${r.url()} ${r.failure()?.errorText}`));
  page.on("response",r=>{if(r.status()>=400)logs.push(`[http ${r.status()}] ${r.url()}`)});
  await page.goto(url,{waitUntil:"networkidle2",timeout:40000});
  if(sel) await page.waitForSelector(sel,{timeout:20000});
  await new Promise(r=>setTimeout(r,5000));
  const t=await page.evaluate(()=>document.body.innerText.slice(0,150).replace(/\n/g," | "));
  console.log(name,"TEXT:",t); console.log(name,"LOGS:",JSON.stringify(logs));
  await page.close();
}
await browser.close();
