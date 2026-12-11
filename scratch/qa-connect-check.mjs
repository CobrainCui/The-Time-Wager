import puppeteer from "./node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js";
const CHROME="C:/Program Files/Google/Chrome/Application/chrome.exe";
const t0=Date.now(); const log=(...a)=>console.log(`[${((Date.now()-t0)/1000).toFixed(1)}s]`,...a);
const browser=await puppeteer.launch({executablePath:CHROME,headless:"new",args:["--no-sandbox","--disable-gpu"],defaultViewport:{width:1440,height:1000}});
try{
 const p=await browser.newPage();
 log("goto admin");
 await p.goto("https://admin.guangyinduidu.com/",{waitUntil:"domcontentloaded",timeout:30000});
 log("goto done");
 await p.waitForSelector('input[type="password"]',{timeout:20000});
 log("password visible");
 const t=await p.evaluate(()=>document.body.innerText.replace(/\s+/g," ").slice(0,200));
 log("body:",t);
}catch(e){log("ERR",String(e?.message||e));}
finally{await browser.close(); log("closed");}
