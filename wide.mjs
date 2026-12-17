import puppeteer from 'puppeteer';
const b = await puppeteer.launch({args:['--no-sandbox']});
const p = await b.newPage();
await p.setViewport({width:390,height:900,isMobile:true});
await p.goto('http://127.0.0.1:3310/login',{waitUntil:'networkidle0'});
await p.evaluate(()=>{document.cookie='qayd_lang=ar; path=/';document.cookie='qayd_theme=console; path=/'});
await p.goto('http://127.0.0.1:3310/login',{waitUntil:'networkidle0'});
await p.type('input[name=email]','test@test.com'); await p.type('input[name=password]','1234567890');
await Promise.all([p.waitForNavigation({waitUntil:'networkidle0'}), p.click('button[type=submit]')]);
await p.goto('http://127.0.0.1:3310/reports/account/4100',{waitUntil:'networkidle0'});
const out = await p.evaluate(()=>{
  const w = document.documentElement.clientWidth;
  const bad = [];
  document.querySelectorAll('body *').forEach((el)=>{
    const r = el.getBoundingClientRect();
    if (r.width && r.right > w + 0.5) bad.push({tag:el.tagName, cls:el.className.toString().slice(0,50), id:el.id, l:Math.round(r.left), r:Math.round(r.right), w:Math.round(r.width), txt:el.textContent.trim().slice(0,30)});
  });
  return {w, docW: document.documentElement.scrollWidth, bad: bad.slice(0,12)};
});
console.log(JSON.stringify(out,null,1));
await b.close();
