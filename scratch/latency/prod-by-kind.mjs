import fs from 'fs';
const txt = fs.readFileSync(process.argv[2], 'utf8').replace(/^\uFEFF/, '');
const lines = txt.split(/\r?\n/).filter(Boolean);
const parse = l => { const out=[]; let cur='', q=false; for (const c of l){ if(c==='"'){q=!q;continue;} if(c===','&&!q){out.push(cur);cur='';continue;} cur+=c;} out.push(cur); return out; };
const head = parse(lines[0]); const ix = n => head.indexOf(n);
const rows = lines.slice(1).map(parse);
const q = (a,p)=>{ if(!a.length) return NaN; const s=[...a].sort((x,y)=>x-y); const i=(s.length-1)*p, lo=Math.floor(i), hi=Math.ceil(i); return s[lo]+(s[hi]-s[lo])*(i-lo); };
const groups = {};
for (const r of rows) {
  if (r[ix('mock')]==='true' || r[ix('sessionKind')]!=='prod') continue;
  const k=r[ix('kind')]; if(!['investment','auction'].includes(k)) continue;
  const v=Number(r[ix('latencyMs')]); if(!r[ix('latencyMs')]) continue;
  for (const key of [`ALL|${k}`, `${r[ix('model')]}|${k}`]) (groups[key] ??= []).push(v/1000);
}
const f = x=>x.toFixed(1);
for (const [k,a] of Object.entries(groups).sort()) {
  const over = t=>(a.filter(x=>x>t).length/a.length*100).toFixed(1)+'%';
  console.log(k.padEnd(45), a.length, 'P50',f(q(a,.5)),'P90',f(q(a,.9)),'P95',f(q(a,.95)),'P99',f(q(a,.99)),'max',f(Math.max(...a)),'>15s',over(15),'>30s',over(30),'>45s',over(45));
}
