// Resume a local teacher batch. Uses the same room prompt and worked example as Import Blueprint.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { appendFile, readFile } from 'node:fs/promises';
import { openSync, closeSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createBlueprintVision } from '../server/blueprint_vision.mjs';

const out = 'bench/out/qwen-plan';
const runtime = '.local/blueprint-vision';
const base = 'http://127.0.0.1:8091';
const key = randomBytes(24).toString('hex');
const json = async path => JSON.parse(await readFile(path,'utf8'));
const checkpoint = join(out,'teacher.jsonl');
const limit = Number(process.argv[2] ?? Infinity);
if (!(limit>0)) throw new Error('Expected a positive page budget');

const [rendered,gold,dev,train,worked,prompts] = await Promise.all([
  json(join(out,'rendered.json')), json('bench/harvest/il/gold.json'), json('bench/out/inkling-rooms/final/dev.json'),
  json('bench/out/inkling-rooms/final/train.json'),json('bench/out/inkling-rooms/example.json'),
  json('bench/out/blueprint-room-example.json'),
]);
const protectedPdfs = new Set([...gold,...dev].map(page=>page.sha));
const devSites = new Set(['azorim.co.il','dimri.co.il','oron-group.co.il','tidhar.co.il',...dev.map(page=>page.site)]);
const example = train.find(page=>page.id===worked.id && !protectedPdfs.has(page.sha) && !devSites.has(page.site));
const asImage = bytes => 'data:image/png;base64,'+bytes.toString('base64');
if (!example || asImage(await readFile(example.png))!==prompts.image || JSON.stringify(worked.rooms)!==JSON.stringify(prompts.rooms)) {
  throw new Error('The live worked example does not match the approved training example');
}
const pages = rendered.filter(page=>['outlined-pdf','raster-pdf'].includes(page.source))
  .sort((a,b)=>Number(b.source==='raster-pdf')-Number(a.source==='raster-pdf'));
if (pages.some(page=>protectedPdfs.has(page.sha) || devSites.has(page.site) || page.split!=='train')) {
  throw new Error('The teacher batch overlaps held-out sources');
}
const previous = await readFile(checkpoint,'utf8').catch(error=>{
  if (error.code!=='ENOENT') throw error;
  return '';
});
const done = new Set(previous.split('\n').filter(Boolean).map(JSON.parse).filter(row=>!row.retry).map(row=>row.id));
const queue = pages.filter(page=>!done.has(page.id)).slice(0,limit);
console.log(`${queue.length} queued, ${done.size} checkpointed`);
if (!queue.length) process.exit(0);

const request = (path,options={}) => fetch(base+path,{...options,headers:{...options.headers,Authorization:`Bearer ${key}`}});
if (await request('/health',{signal:AbortSignal.timeout(1000)}).catch(()=>null)) throw new Error('Port 8091 is already in use');
process.env.HOME3D_BLUEPRINT_VISION_PORT = '8091';
process.env.HOME3D_BLUEPRINT_MODEL = 'inkling';
const infer = createBlueprintVision({
  root:resolve('.'),allowedOrigin:()=>true, readJsonBody:async req=>req.payload,
  json:(res,status,value)=>Object.assign(res,{status,value,writableEnded:true}),
  fetchImpl:(url,options)=>url===base+'/health'?Promise.resolve(new Response()):request(new URL(url).pathname,options),
});
const log = openSync(join(out,'inkling-teacher.log'),'a');
const child = spawn(join(runtime,'runtime-cuda','llama-server.exe'),[
  '-m',join(runtime,'Inkling-2-Mini-GSQ-RCO-IQ3_S.gguf'),'--mmproj',join(runtime,'mmproj-Inkling-2-Mini-BF16.gguf'),
  '--alias','blueprint-vision','--host','127.0.0.1','--port','8091','-ngl','99','--fit','on','--fit-target','768',
  '--ctx-size','16384','--jinja','--parallel','1','--threads','8','--api-key',key,
],{windowsHide:true,stdio:['ignore',log,log]});
closeSync(log);
const stopped = once(child,'exit');
stopped.catch(()=>{});
const stop = () => { if (child.exitCode===null && child.signalCode===null) child.kill(); };
process.once('exit',stop);
for (const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>{process.exitCode=130;stop();});

async function label(page) {
  const start = performance.now();
  const bytes = await readFile(page.png);
  if (bytes.readUInt32BE(16)!==page.width || bytes.readUInt32BE(20)!==page.height) {
    throw new Error(`Rendered image dimensions differ from metadata for ${page.id}`);
  }
  const image = asImage(bytes);
  const req = Object.assign(new EventEmitter(),{method:'POST',headers:{},url:'/api/blueprint',
    payload:{mode:'automatic',task:'rooms',image,width:page.width,height:page.height}});
  const res = Object.assign(new EventEmitter(),{writableEnded:false,destroyed:false});
  await infer(req,res);
  const rooms = res.value?.rooms ?? [];
  const printed = rooms.filter(room=>room.label && /[א-ת]|[a-z]{3}/i.test(room.label));
  const accepted = res.status===200 && !res.value?.warnings?.length && printed.length>=4 && printed.length<=18
    && printed.some(room=>room.type==='bedroom') && printed.filter(room=>room.type==='kitchen').length===1;
  return {id:page.id,sha:page.sha,source:page.source,secs:(performance.now()-start)/1000,accepted,
    rooms:printed,retry:res.status!==200,error:res.value?.error,warnings:res.value?.warnings};
}

try {
  let healthy = false;
  for (let i=0;i<240 && !healthy;i++) {
    if (child.exitCode!==null || child.signalCode) throw new Error('Inkling exited during startup. See inkling-teacher.log');
    healthy = !!(await request('/health',{signal:AbortSignal.timeout(1500)}).catch(()=>null))?.ok;
    if (!healthy) await delay(500);
  }
  if (!healthy) throw new Error('Inkling startup timed out');
  let errors = 0;
  for (const page of queue) {
    if (process.exitCode) break;
    const row = await label(page);
    await appendFile(checkpoint,JSON.stringify(row)+'\n');
    console.log(page.id,row.secs.toFixed(1)+' s',row.accepted?'accepted':'rejected',row.rooms.length,row.error??'');
    errors = row.retry?errors+1:0;
    if (errors===3) throw new Error('Three consecutive teacher requests failed');
  }
} finally {
  stop();
  await Promise.race([stopped.catch(()=>{}),delay(5000,null,{ref:false})]);
}
