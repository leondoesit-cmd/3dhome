// CPU gold comparison for the frozen round-five e96 candidate and its control.
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {access, open, readFile, rename, writeFile} from 'node:fs/promises';
import http from 'node:http';
import {resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {appRooms, imageUrl, readJson, root} from './inkling_round4_data.mjs';

const out = resolve(root, 'bench/out/round5/router');
const runtime = resolve(root, '.local/blueprint-vision');
const gold = resolve(root, 'bench/out/vlm_cmp');
const port = 18754;
const threads = 4;
const key = randomBytes(24).toString('hex');
const pages = await readJson(resolve(gold, 'pages.json'));
const dev = (await readJson('bench/out/inkling-round4/dev20.json'))[0];

async function save(path, value) {
  const temporary = path + '.tmp';
  await writeFile(temporary, JSON.stringify(value, null, 2) + '\n');
  await rename(temporary, path);
}
async function load(path, fallback) {
  try { return await readJson(path); }
  catch(error) { if (error.code === 'ENOENT') return fallback; throw error; }
}
function call(path, body, timeout = 75 * 60_000) {
  return new Promise((accept, reject) => {
    const query = http.request({hostname:'127.0.0.1',port,path,method:body ? 'POST' : 'GET',
      headers:{'Content-Type':'application/json',Authorization:'Bearer ' + key},signal:AbortSignal.timeout(timeout)},
    response => {
      const parts=[];
      response.on('data', piece=>parts.push(piece));
      response.on('error', reject);
      response.on('end', () => {
        try {
          const data=JSON.parse(Buffer.concat(parts).toString('utf8'));
          if(response.statusCode!==200) throw Error(data?.error?.message || 'HTTP '+response.statusCode);
          accept(data);
        } catch(error) { reject(error); }
      });
    });
    query.once('error',reject);
    query.end(body ? JSON.stringify(body) : undefined);
  });
}
async function benchmark(page, smoke) {
  const image=imageUrl(await readFile(resolve(root,page.png)));
  const start=performance.now();
  let reply;
  let result;
  let failure;
  try {
    result=await appRooms(async body=>{
      if(body.messages.length!==3 || !body.response_format?.json_schema) throw Error('Missing worked example/schema');
      const spec = {...body,model:'blueprint-vision',stream:false};
      if(smoke) spec.max_tokens=32;
      reply=await call('/v1/chat/completions',spec);
      return Response.json(reply);
    })(page,image);
  } catch(error) { failure=error.message; }
  if(!reply?.choices?.length) throw Error('Transport/engine failure '+page.id+': '+failure);
  const choice=reply.choices[0];
  return {id:page.id,secs:(performance.now()-start)/1000,prompt:reply.usage.prompt_tokens,
    completion:reply.usage.completion_tokens,reasoningChars:choice.message.reasoning_content?.length ?? 0,
    finish:choice.finish_reason,answer:choice.message.content,error:failure,
    rooms:result?.rooms.map(({label,...room})=>({...room,name:label})) ?? null,warnings:result?.warnings,
    timings:reply.timings};
}
async function stopAtCheckpoint() {
  const flag=resolve(out,'stop-cpu-after-page.flag');
  if(await access(flag).then(()=>true,()=>false)) return true;
  const lines=(await readFile('C:/iron/lanes/coord-gpu.md','utf8')).split(/\r?\n/);
  const latest=lines.findLast(line=>/^(?:RESUME OK\b|PAUSED\b|(?:STATUS:\s*)?PAUSE REQUESTED\b)/.test(line));
  return latest?.startsWith('RESUME OK');
}
async function run(label) {
  if(await stopAtCheckpoint()) return;
  const tag='ink-e96-'+label+'-cpu';
  const path=resolve(gold,'results-'+tag+'.json');
  const rows=await load(path,[]);
  if(rows.some((row,i)=>row.id!==pages[i]?.id)) throw Error('Unrecognized gold checkpoint');
  if(rows.length===pages.length) return;
  const model=resolve(out,label==='healed' ? 'e96-selected.gguf':'e96-control.gguf');
  const probePath=resolve(out,'cpu-gold-smoke.json');
  const logPath=resolve(out,tag+'-engine.log');
  const log=await open(logPath,'a');
  const executable=resolve(runtime,'runtime-cuda/llama-server.exe');
  const args=['-m',model,'--mmproj',resolve(runtime,'mmproj-Inkling-2-Mini-BF16.gguf'),'--alias','blueprint-vision',
    '--host','127.0.0.1','--port',String(port),'--fit','off','--ctx-size','16384','--parallel','1','--threads',String(threads),
    '--threads-batch',String(threads),'--device','none','-ngl','0','--no-mmproj-offload','--no-op-offload',
    '--jinja','--verbosity','4','--offline','--api-key',key];
  // Refuse to attach to a pre-existing local server.
  const occupied=await new Promise(done=>{
    const s=http.get({hostname:'127.0.0.1',port,path:'/health',signal:AbortSignal.timeout(1500)},r=>{r.resume();done(true);});
    s.on('error',error=>done(error.code!=='ECONNREFUSED'));
  });
  if(occupied) throw Error('Benchmark port is occupied');
  const child=spawn(executable,args,{windowsHide:true,stdio:['ignore',log.fd,log.fd],env:{...process.env,
    CUDA_VISIBLE_DEVICES:'-1',GGML_VK_VISIBLE_DEVICES:'-1'}});
  await log.close();
  const stopped=once(child,'exit');
  stopped.catch(()=>{});
  const kill=()=>{if(child.exitCode===null && child.signalCode===null) child.kill();};
  process.once('exit',kill);
  process.once('SIGINT',kill);
  process.once('SIGTERM',kill);
  try {
    let ready=false;
    for(let attempt=0;attempt<360&&!ready;attempt++){
      if(child.exitCode!==null || child.signalCode) throw Error('Server exited during startup');
      ready=await call('/health',null,1800).then(()=>true,()=>false);
      if(!ready) await delay(600);
    }
    if(!ready) throw Error('CPU engine startup timed out');
    const engine=await readFile(logPath,'utf8');
    if(!/CPU(?:_Mapped)? model buffer size/.test(engine) || /CUDA\d+ model buffer size|offloaded [1-9]\d*\/\d+ layers to GPU/.test(engine)){
      throw Error('Could not verify CPU model placement');
    }
    if(!await load(probePath,null)){
      const probe=await benchmark(dev,true);
      if(probe.prompt<100||probe.completion!==32) throw Error('Unexpected short-probe token accounting');
      await save(probePath,probe);
      console.log('CPU SMOKE',probe.id,probe.secs,probe.timings);
    }
    for(const page of pages.slice(rows.length)){
      if(await stopAtCheckpoint()) return;
      const row=await benchmark(page,false);
      rows.push(row);
      await save(path,rows);
      console.log(tag,rows.length+'/'+pages.length,row.id,row.secs,row.rooms?.length,row.error);
    }
  } finally {
    kill();
    await stopped;
    for(const ev of ['exit','SIGINT','SIGTERM']) process.removeListener(ev,kill);
  }
}
await run('healed');
await run('control');