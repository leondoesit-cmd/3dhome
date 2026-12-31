// node tools/cdp_qwen.mjs <local page URL> [timeoutSec] [gold PNG to serve as ?img=]
// Fresh Chrome at the dimensions used by the original measurement.
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import WebSocket from 'ws';

const [page, timeoutSec = '600', goldImage] = process.argv.slice(2);
const url = new URL(page);
const coord = 'C:/iron/lanes/coord-gpu.md';
async function checkGPU() {
  const lines = (await readFile(coord, 'utf8')).split(/\r?\n/);
  // The newest status line decides: another project's IN USE or PAUSE REQUESTED means wait; DONE / RESUME OK / our own lines mean free.
  const status = lines.map(line => line.trim()).filter(line => /^(IN USE|DONE|PAUSE REQUESTED|PAUSED|RESUME OK)\b/.test(line));
  const newest = status.at(-1) || '';
  if (/^(IN USE|PAUSE REQUESTED)\b/.test(newest) && !/3dhome/.test(newest)) {
    throw new Error('Shared GPU busy per ' + coord + ': ' + newest);
  }
}
await checkGPU();
const profile = await mkdtemp(join(tmpdir(), 'cdpq-'));
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', [
  '--remote-debugging-port=0', '--user-data-dir=' + profile, '--no-first-run', '--no-default-browser-check',
  '--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--window-size=1100,800', 'about:blank',
], {stdio:['ignore','ignore','pipe'], windowsHide:true});
let ended = false, diagnostics = '';
chrome.stderr.on('data', chunk => { diagnostics = (diagnostics + chunk).slice(-1200); });
const exited = new Promise(resolveExit => {
  chrome.once('exit', () => { ended = true; resolveExit(); });
  chrome.once('error', error => { diagnostics += String(error); ended = true; resolveExit(); });
});
let ws, send;
try {
  let port;
  for (let i = 0; i < 100 && !ended; ++i) {
    await checkGPU();
    try { port = (await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0]; } catch {}
    if (port) break;
    await delay(200);
  }
  if (!port) throw new Error('Chrome did not open a debugging port. ' + diagnostics);
  const targets = await (await fetch('http://127.0.0.1:' + port + '/json')).json();
  ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((ok, fail) => { ws.once('open',ok); ws.once('error',fail); });
  let id = 0;
  const pending = new Map();
  send = (method, params = {}) => new Promise((ok, fail) => {
    const n = ++id;
    pending.set(n, {ok,fail});
    ws.send(JSON.stringify({id:n,method,params}));
  });
  ws.on('close', () => { for (const p of pending.values()) p.fail(new Error('Debugger closed')); pending.clear(); });
  const body = goldImage ? (await readFile(goldImage)).toString('base64') : null;
  ws.on('message', raw => {
    const d = JSON.parse(raw);
    const p = pending.get(d.id);
    if (p) {
      pending.delete(d.id);
      if (d.error) p.fail(new Error(d.error.message));
      else p.ok(d.result);
    } else if (d.method === 'Fetch.requestPaused') {
      send('Fetch.fulfillRequest',{requestId:d.params.requestId,responseCode:200,
        responseHeaders:[{name:'Content-Type',value:'image/png'}],body}).catch(() => {});
    }
  });
  if (body) {
    const image = url.searchParams.get('img');
    if (!image) throw new Error('Specify ?img= with a PNG name');
    const imageUrl = new URL(image, url.origin + '/models/test/').href;
    await send('Fetch.enable',{patterns:[{urlPattern:imageUrl,requestStage:'Request'}]});
  }
  const deadline = Date.now() + Number(timeoutSec)*1000;
  async function guarded(request) {
    const waiting = Symbol();
    for (;;) {
      const value = await Promise.race([request,delay(1000,waiting)]);
      if (value !== waiting) return value;
      await checkGPU();
      if (Date.now() > deadline || ended) throw new Error('Chrome timed out or exited. ' + diagnostics);
    }
  }
  await guarded(send('Page.navigate',{url:url.href}));
  for (;;) {
    await delay(1000);
    await checkGPU();
    if (Date.now() > deadline || ended) throw new Error('Chrome timed out or exited. ' + diagnostics);
    const state = await guarded(send('Runtime.evaluate',{expression:'JSON.stringify(window.result || null)',returnByValue:true}));
    const result = JSON.parse(state.result?.value || 'null');
    if (result?.done || result?.error) {
      if (result.error) result.chromeDiagnostics = diagnostics;
      console.log(JSON.stringify(result));
      if (result.error) process.exitCode = 1;
      break;
    }
  }
} catch (error) {
  if (diagnostics && !error.message.includes(diagnostics)) throw new Error(error.message + '\n' + diagnostics);
  throw error;
} finally {
  if (ws?.readyState === WebSocket.OPEN && send) {
    await Promise.race([send('Browser.close').catch(() => {}),delay(1500)]);
  }
  ws?.terminate();
  if (!ended) {
    if (!ws) chrome.kill();
    await Promise.race([exited,delay(1500)]);
    if (!ended) chrome.kill();
    await exited;
  }
  if (dirname(resolve(profile)) === resolve(tmpdir()) && basename(profile).startsWith('cdpq-')) {
    await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200});
  }
}
