// node tools/render_inkling_room_dataset.mjs [output-directory] [previous-dev-bench.json]
// Reuses the app's vendored PDF renderer. The browser only needs loopback.
import { spawn } from 'node:child_process';
import { readFile, mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { CDP, findChrome, navigateAndWaitForLoad, serveApp, waitForOpen } from './browser_harness.mjs';

const out = resolve(process.argv[2] || 'bench/out/inkling-rooms');
const pages = JSON.parse(await readFile(join(out,'candidates.json'),'utf8'));
const priorBench = process.argv[3] && await readFile(process.argv[3],'utf8').then(JSON.parse);
const browserPath = await findChrome();
if (!browserPath) throw new Error('Install Chrome or set CHROME_PATH.');

// Executes in Chrome. Coordinates share the same viewport transform as the labels.
async function renderBatch(items, overlayIds) {
  const pdfjs = await import('/vendor/pdfjs/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';
  const result = [];
  const image = async canvas => {
    const blob = await canvas.convertToBlob({type:'image/png'});
    return new Uint8Array(await blob.arrayBuffer()).toBase64();
  };
  for (const p of items) {
    const task = pdfjs.getDocument({url:'/'+p.path.replaceAll('\\','/'),verbosity:0,isEvalSupported:false});
    try {
      const sheet = await (await task.promise).getPage(p.page);
      const [x0,y0,x1,y1] = p.region;
      const scale = 1200/Math.max(x1-x0,y1-y0);
      const canvas = new OffscreenCanvas(p.width,p.height);
      const ctx = canvas.getContext('2d');
      await sheet.render({canvasContext:ctx,viewport:sheet.getViewport({scale}),
        transform:[1,0,0,1,-x0*scale,-y0*scale]}).promise;
      const png = await image(canvas);
      let overlay;
      if (overlayIds.includes(p.id)) {
        ctx.lineWidth=2;
        ctx.strokeStyle='#d31255';
        ctx.font='bold 15px Arial';
        ctx.textAlign='center';
        for (const {text,x,y,box:[a,b,c,d]} of p.labels) {
          ctx.strokeRect(a-2,b-2,c-a+4,d-b+4);
          ctx.beginPath();
          ctx.moveTo(x,b-3);
          ctx.lineTo(x,b-14);
          ctx.stroke();
          ctx.strokeStyle='#fff';
          ctx.strokeText(text,x,b-17);
          ctx.fillStyle='#9e103f';
          ctx.fillText(text,x,b-17);
          ctx.strokeStyle='#d31255';
        }
        overlay = await image(canvas);
      }
      result.push({id:p.id,png,overlay});
    } catch (error) { result.push({id:p.id,error:error.message}); }
    finally { await task.destroy(); }
  }
  return result;
}

async function browserSocket(profile, chrome) {
  for (let i=0;i<100;i++) {
    if (chrome.exitCode!==null) throw new Error('Chrome exited with status '+chrome.exitCode);
    try {
      const [port] = (await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n');
      const tabs = await (await fetch('http://127.0.0.1:'+port+'/json/list',{signal:AbortSignal.timeout(1000)})).json();
      return new WebSocket(tabs.find(tab=>tab.type==='page').webSocketDebuggerUrl,{maxPayload:64*1024*1024});
    } catch { await delay(100); }
  }
  throw new Error('Chrome DevTools did not start.');
}

function selectBySite(list, perSite) {
  return Object.values(Object.groupBy(list,p=>p.site)).flatMap(pages=>pages.slice(0,perSite));
}

async function renderPages(cdp, list, dev) {
  const accepted = [];
  const overlayIds = [...dev,...selectBySite(list,1)].map(p=>p.id);
  await mkdir(join(out,'spot-checks'),{recursive:true});
  for (let i=0;i<list.length;i+=6) {
    const batch = list.slice(i,i+6);
    const expression = '('+renderBatch.toString()+')('+JSON.stringify(batch)+','+JSON.stringify(overlayIds)+')';
    const {result,exceptionDetails} = await cdp.send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true},90000);
    if (exceptionDetails) throw new Error(result.description||exceptionDetails.text);
    for (const row of result.value) {
      const p = batch.find(p=>p.id===row.id);
      if (row.error) { console.warn(p.id,row.error); continue; }
      await writeFile(p.png,Buffer.from(row.png,'base64'));
      if (row.overlay) await writeFile(join(out,'spot-checks',p.site+'-'+p.id+'.png'),Buffer.from(row.overlay,'base64'));
      accepted.push(p);
    }
    if (i%30===0) console.log('Rendered',accepted.length,'/',list.length);
  }
  return accepted;
}

const app = await serveApp();
const profile = join(out,'chrome-'+process.pid);
let chrome, socket;
try {
  chrome = spawn(browserPath, ['--headless=new','--disable-gpu','--disable-background-networking',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--remote-debugging-port=0','--no-first-run','--user-data-dir='+profile,
    ...(process.env.INKLING_CHROME_NO_SANDBOX==='1'?['--no-sandbox']:[]),'about:blank'],
  {windowsHide:true,stdio:['ignore','ignore','inherit']});
  const ws = await browserSocket(profile,chrome);
  socket = new CDP(ws);
  await waitForOpen(ws);
  await socket.send('Page.enable');
  await navigateAndWaitForLoad(socket,app.origin+'/manifest.json');
  const lists = pages.reduce((result,p)=>(result[p.split].push(p),result),{dev:[],train:[]});
  const benchmark = priorBench
    ? priorBench.map(p=>{
      const candidate = lists.dev.find(q=>q.id===p.id);
      if (!candidate || candidate.width!==p.width || candidate.height!==p.height
        || candidate.region.some((v,i)=>v!==p.region[i])) throw new Error('Benchmark crop changed: '+p.id);
      return candidate;
    })
    : selectBySite(lists.dev.filter(p=>p.labels.length>=6),2);
  const ready = await renderPages(socket,[...lists.dev,...lists.train],benchmark);
  for (const split of ['train','dev']) {
    const list = ready.filter(p=>p.split===split);
    await writeFile(join(out,split+'.json'),JSON.stringify(list,null,1));
  }
  const dev = benchmark.filter(p=>ready.includes(p));
  if (dev.length!==benchmark.length) throw new Error('A benchmark crop could not be rendered.');
  await writeFile(join(out,'dev-bench.json'),JSON.stringify(dev,null,1));
  console.log(ready.length,'rendered pages;',dev.length,'dev benchmark pages');
} finally {
  if (chrome?.exitCode===null) {
    const exited = once(chrome,'exit');
    await socket?.send('Browser.close',{},1000).catch(()=>{});
    await Promise.race([exited,delay(1000)]);
    if (chrome.exitCode===null && chrome.signalCode===null) chrome.kill();
    await Promise.race([exited,delay(1000)]);
  }
  socket?.ws.terminate();
  await app.close();
  if (dirname(resolve(profile))===out) await rm(profile,{recursive:true,force:true,maxRetries:3}).catch(()=>{});
}
