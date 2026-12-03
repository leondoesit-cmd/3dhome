// Label training or developer-held-out plan pages with the local Import Blueprint teacher.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { appendFile, readFile, truncate } from 'node:fs/promises';
import { closeSync, openSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { createBlueprintVision } from '../server/blueprint_vision.mjs';

const { values } = parseArgs({options:{manifest:{type:'string'}, checkpoint:{type:'string'},
  hours:{type:'string',default:'9'}, limit:{type:'string',default:'Infinity'}}});
const {manifest,checkpoint} = values;
const hours = Number(values.hours), limit = Number(values.limit);
if (!manifest || !checkpoint || !(hours>0) || !(limit>0)) throw new Error('Expected manifest, checkpoint and positive budget');
const json = async path => JSON.parse(await readFile(path,'utf8'));
const previous = 'bench/out/inkling-rooms/final';
const [pages,gold,dev,train,example,worked] = await Promise.all([
  json(manifest),json('bench/harvest/il/gold.json'),json(join(previous,'dev.json')),json(join(previous,'train.json')),
  json('bench/out/blueprint-room-example.json'),json('bench/out/inkling-rooms/example.json'),
]);
const heldPdfs = new Set(dev.map(p=>p.sha));
const goldPdfs = new Set(gold.map(p=>p.sha));
const devSites = new Set(['azorim.co.il','dimri.co.il','oron-group.co.il','tidhar.co.il',...dev.map(p=>p.site)]);
const imageUrl = bytes => 'data:image/png;base64,'+bytes.toString('base64');
const examplePage = train.find(p=>p.id===worked.id && !goldPdfs.has(p.sha) && !heldPdfs.has(p.sha) && !devSites.has(p.site));
if (!examplePage || imageUrl(await readFile(examplePage.png))!==example.image || JSON.stringify(worked.rooms)!==JSON.stringify(example.rooms)) {
  throw new Error('The app worked example does not match the approved training example');
}
if (new Set(pages.map(p=>p.id)).size!==pages.length || pages.some(p=>goldPdfs.has(p.sha) ||
    (p.split==='train' ? heldPdfs.has(p.sha)||devSites.has(p.site) : p.split!=='dev'||!heldPdfs.has(p.sha)||!devSites.has(p.site)))) {
  throw new Error('Manifest contains duplicate IDs or crosses a held-out split');
}
const existing = await readFile(checkpoint).catch(error=>{
  if (error.code!=='ENOENT') throw error;
  return Buffer.alloc(0);
});
const completeLength = existing.lastIndexOf(10)+1;
const records = new Map(existing.subarray(0,completeLength).toString('utf8').split('\n')
  .filter(Boolean).map(line=>{ const row=JSON.parse(line); return [row.id,row]; }));
const done = new Set([...records.values()].filter(row=>!row.retry).map(row=>row.id));
const queue = pages.filter(page=>!done.has(page.id)).slice(0,limit);
console.log(`${queue.length} queued, ${done.size} checkpointed`);
if (!queue.length) process.exit(0);

const runtime = '.local/blueprint-vision';
const base = 'http://127.0.0.1:8091';
const key = randomBytes(24).toString('hex');
const request = (path,options={}) => fetch(base+path,{...options,headers:{...options.headers,Authorization:`Bearer ${key}`}});
if (await request('/health',{signal:AbortSignal.timeout(1000)}).catch(()=>null)) throw new Error('Port 8091 is already in use');
if (completeLength<existing.length) await truncate(checkpoint,completeLength);
process.env.HOME3D_BLUEPRINT_VISION_PORT = '8091';
process.env.HOME3D_BLUEPRINT_MODEL = 'inkling';
const infer = createBlueprintVision({
  root:resolve('.'),allowedOrigin:()=>true,readJsonBody:async req=>req.payload,
  json:(res,status,value)=>Object.assign(res,{status,value,writableEnded:true}),
  fetchImpl:(url,options)=>url===base+'/health'?Promise.resolve(new Response()):request(new URL(url).pathname,options),
});
const log = openSync(join(dirname(checkpoint),'inkling-engine.log'),'a');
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
  const req = Object.assign(new EventEmitter(),{method:'POST',headers:{},url:'/api/blueprint',
    payload:{mode:'automatic',task:'rooms',image:imageUrl(bytes),width:page.width,height:page.height}});
  const res = Object.assign(new EventEmitter(),{writableEnded:false,destroyed:false});
  await infer(req,res);
  const rooms = res.value?.rooms ?? [];
  const accepted = res.status===200 && !res.value?.warnings?.length && rooms.length>=3 && rooms.length<=32;
  return {id:page.id,sha:page.sha,split:page.split,source:page.source,secs:(performance.now()-start)/1000,accepted,
    rooms,retry:res.status!==200,error:res.value?.error,warnings:res.value?.warnings};
}

try {
  let healthy = false;
  for (let i=0;i<240 && !healthy;i++) {
    if (child.exitCode!==null || child.signalCode) throw new Error('Inkling exited during startup. See inkling-engine.log');
    healthy = !!(await request('/health',{signal:AbortSignal.timeout(1500)}).catch(()=>null))?.ok;
    if (!healthy) await delay(500);
  }
  if (!healthy) throw new Error('Inkling startup timed out');
  const deadline = performance.now()+hours*3600000;
  let errors = 0;
  for (const page of queue) {
    if (process.exitCode || performance.now()>=deadline) break;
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
