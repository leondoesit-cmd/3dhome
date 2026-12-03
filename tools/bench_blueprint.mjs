// Local only. Pass an image or a JSON array of {path,id,page,region,offline,cold,replay,rasterPath,rasterOnly}.
// replay maps analysis tasks to the captured model responses.
// Paths are relative to the caller. BENCH_ROOT can point to a temporary HEAD copy.
// Usage: node tools/bench_blueprint.mjs <image-or-manifest> [relay-port] [report.json]
import {spawn,execFileSync} from 'node:child_process';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {basename,dirname,extname,join,resolve} from 'node:path';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';

const [path,port='8790',report]=process.argv.slice(2);
if(!path)throw new Error('Pass a local plan image to benchmark.');
const manifest=/\.json$/i.test(path);
const plans=manifest?JSON.parse(await readFile(path,'utf8')):[{path}];
const origin='http://127.0.0.1:'+port;
const offline=!!process.env.BENCH_OFFLINE,geometryOnly=!!process.env.BENCH_GEOMETRY_ONLY;
const reuse=process.env.BENCH_REUSE_RELAY==='1';
const request=url=>fetch(url,{signal:AbortSignal.timeout(1500)});
if(!reuse&&await request(origin+'/manifest.json').catch(()=>null))throw new Error('Benchmark relay port '+port+' is already in use.');
const profile=await mkdtemp(join(tmpdir(),'blueprint-bench-'));
const chromePath=process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe';
const relay=reuse?null:spawn(process.execPath,['server/relay.mjs',port],{cwd:process.env.BENCH_ROOT,windowsHide:true,stdio:'inherit',
  env:{...process.env,HOME3D_BLUEPRINT_VISION_PORT:process.env.HOME3D_BLUEPRINT_VISION_PORT||'8190'}});
const chrome=spawn(chromePath,['--headless=new','--disable-gpu','--disable-software-rasterizer',
  ...(process.env.BENCH_CHROME_FLAGS||'').split(' ').filter(Boolean),
  '--remote-debugging-port=0','--user-data-dir='+profile,'--no-first-run','about:blank'],
  {windowsHide:true,stdio:['ignore','ignore','pipe']});
chrome.stderr.on('data',chunk=>{if(process.env.BENCH_CHROME_LOG)process.stderr.write(chunk);});
let socket;
async function stop(child){
  if(!child?.pid||child.exitCode!==null||child.signalCode)return;
  const exited=once(child,'exit');
  if(process.platform==='win32'){
    try{execFileSync('taskkill.exe',['/pid',String(child.pid),'/t','/f'],{windowsHide:true,stdio:'ignore'});}
    catch{child.kill();}
  }else child.kill();
  await Promise.race([exited,delay(2000)]);
}
async function retry(fn){
  for(let i=0;i<100;i++){try{return await fn();}catch{await delay(100);}}
  throw new Error('Benchmark browser or relay did not start.');
}
try{
  const debugPort=await retry(async()=>Number((await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0]));
  const {webSocketDebuggerUrl}=await retry(async()=>{
    const tabs=await (await fetch('http://127.0.0.1:'+debugPort+'/json/list',{signal:AbortSignal.timeout(1000)})).json();
    return tabs.find(tab=>tab.type==='page')||Promise.reject();
  });
  await retry(async()=>{if(!(await request(origin+'/manifest.json')).ok)throw new Error('Relay unavailable');});
  socket=new WebSocket(webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject;});
  let sequence=0;
  const pending=new Map();
  const loaded=Promise.withResolvers();
  socket.onmessage=({data})=>{
    const message=JSON.parse(data);
    if(message.method==='Page.loadEventFired')loaded.resolve();
    const task=pending.get(message.id);
    if(task){pending.delete(message.id);if(message.error)task.reject(new Error(message.error.message));else task.resolve(message.result);}
  };
  function send(method,params={}){
    if(socket.readyState!==WebSocket.OPEN)throw new Error('Benchmark browser disconnected.');
    const id=++sequence,task=Promise.withResolvers();pending.set(id,task);
    socket.send(JSON.stringify({id,method,params}));return task.promise;
  }
  socket.onclose=()=>{for(const task of pending.values())task.reject(new Error('Benchmark browser disconnected.'));};
  await send('Page.enable');
  await send('Page.navigate',{url:origin+'/manifest.json'});
  const within=(promise,ms)=>Promise.race([promise,delay(ms,null,{ref:false}).then(()=>{throw new Error('Benchmark deadline exceeded.');})]);
  await within(loaded.promise,10000);
  const results=[];
  for(const plan of plans){
    if(relay&&(relay.exitCode!==null||relay.signalCode))throw new Error('The benchmark relay stopped.');
    const id=plan.id||basename(plan.path),unavailable=plan.offline??offline;
    try{
      const image=(await readFile(plan.path)).toString('base64');
      const mime=({'.png':'png','.webp':'webp','.pdf':'pdf'})[extname(plan.path).toLowerCase()]||'jpeg';
      const expression='('+runInBrowser.toString()+')('+JSON.stringify({...plan,image,mime,geometryOnly,offline:unavailable})+')';
      const {result,exceptionDetails}=await within(send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true}),660000);
      if(exceptionDetails)throw new Error(result.description||exceptionDetails.text);
      const {raster,...row}=result.value;
      if(plan.rasterPath&&raster)await writeFile(plan.rasterPath,Buffer.from(raster,'base64'));
      results.push({id,offline:unavailable,...(plan.replay?{replayedVision:true}:{}),...row});
    }catch(error){results.push({id,offline:unavailable,error:error.message});}
    if(report)await writeFile(report,JSON.stringify(manifest?results:results[0],null,2));
    const row=results.at(-1);
    console.log(manifest?JSON.stringify({id,offline:unavailable,ms:row.ms,error:row.error,rooms:row.rooms?.length}):JSON.stringify(row,null,2));
  }
}finally{
  socket?.close();
  await Promise.all([stop(chrome),stop(relay)]);
  if(dirname(resolve(profile))===resolve(tmpdir())&&basename(profile).startsWith('blueprint-bench-'))
    await rm(profile,{recursive:true,force:true,maxRetries:3,retryDelay:100}).catch(()=>{});
}

async function runInBrowser({image,mime,page=1,region,geometryOnly,offline,cold,replay,rasterPath,rasterOnly}){
  const {parseBlueprintLocal,parseBlueprintRaster,warmBlueprintVision}=await import('/js/blueprint.js');
  const {S}=await import('/js/state.js');
  const {detectRooms,pointInPoly}=await import('/js/geometry.js');
  const {compileVisionBlueprint}=await import('/js/core/blueprint_vision.js');
  const bytes=Uint8Array.from(atob(image),c=>c.charCodeAt(0));
  let file=new File([bytes],'plan.'+mime,{type:'image/'+mime});
  if(mime==='pdf'){
    const pdfjs=await import('/vendor/pdfjs/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc='/vendor/pdfjs/pdf.worker.min.mjs';
    const task=pdfjs.getDocument({data:bytes});
    try{
      const sheet=await (await task.promise).getPage(page);
      const native=sheet.getViewport({scale:1});
      const [x0,y0,x1,y1]=region||[0,0,native.width,native.height];
      const scale=1400/Math.max(x1-x0,y1-y0);
      const canvas=new OffscreenCanvas(Math.ceil((x1-x0)*scale),Math.ceil((y1-y0)*scale));
      const context=canvas.getContext('2d');
      await sheet.render({canvasContext:context,viewport:sheet.getViewport({scale}),transform:[1,0,0,1,-x0*scale,-y0*scale]}).promise;
      file=new File([await canvas.convertToBlob({type:'image/png'})],'plan.png',{type:'image/png'});
    }finally{await task.destroy();}
  }
  const raster=rasterPath?await new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result.split(',')[1]);reader.onerror=()=>reject(reader.error);
    reader.readAsDataURL(file);
  }):undefined;
  if(rasterOnly)return {raster};
  if(geometryOnly){
    const {segments,floorplan,bounds}=await parseBlueprintRaster(file,{requireRooms:false});
    const bmp=await createImageBitmap(file),canvas=new OffscreenCanvas(bmp.width,bmp.height),ctx=canvas.getContext('2d');
    ctx.drawImage(bmp,0,0);
    const {blueprintSymbols}=await import('/js/core/blueprint_symbols.js');
    const walls=segments.map(s=>s.vertical?[s.c,s.a,s.c,s.b,s.thickness]:[s.a,s.c,s.b,s.c,s.thickness]);
    const symbols=blueprintSymbols(ctx.getImageData(0,0,bmp.width,bmp.height),walls);
    return {segments,rooms:floorplan.rooms,bounds,symbols,raster};
  }
  const progress=[],vision=[],observations=[];
  let ocr,walls,lines,textFinishedMs;
  const originalFetch=window.fetch;
  window.fetch=async(url,opts)=>{
    if(!String(url).startsWith('/api/blueprint'))return originalFetch(url,opts);
    const payload=opts?.body?JSON.parse(opts.body):null;
    if(payload){ocr=payload.ocr;walls=payload.wallCandidates;}
    const t=performance.now();
    try{
      let response;
      if(offline)response=new Response(JSON.stringify({error:'Vision bypassed by local benchmark.'}),{status:503});
      else if(replay){
        const body=payload?replay[payload.task]:{installed:true,ready:true,roomBoxes:true,model:'inkling'};
        response=new Response(JSON.stringify(body||{error:'No captured response for '+payload?.task}),{status:body?200:503});
      }else response=await originalFetch(url,opts);
      observations.push(response.clone().json().then(body=>{
        vision.push({ms:Math.round(performance.now()-t),status:response.status,error:body.error,recognition:body.recognition,model:body.model,
          mode:payload?.task||payload?.mode||(!payload?'status':'legacy'),
          features:payload?.mode==='automatic'&&response.ok?body:undefined,symbols:payload?.symbolCount??payload?.symbols?.length,payloadBytes:opts?.body?.length});
      }).catch(()=>{}));
      return response;
    }catch(error){vision.push({ms:Math.round(performance.now()-t),error:error.message});throw error;}
  };
  if(!offline&&!cold&&warmBlueprintVision)await warmBlueprintVision();
  const start=performance.now();
  let result,error;
  try{result=await parseBlueprintLocal(file,{widthCm:1000,onTextLines:value=>{lines=value;textFinishedMs=Math.round(performance.now()-start);},
    onProgress:stage=>progress.push([stage,Math.round(performance.now()-start)])});}
  catch(failure){error=failure.message;}
  finally{window.fetch=originalFetch;}
  const ms=Math.round(performance.now()-start);
  await Promise.all(observations);
  let recovery;
  if(!result&&walls?.length){
    try{
      const bitmap=await createImageBitmap(file);
      result=compileVisionBlueprint({walls,rooms:ocr?.rooms,dimensions:ocr?.dimensions},{width:bitmap.width,height:bitmap.height});
      bitmap.close();
      recovery='measured walls and OCR from failed HEAD request';
    }catch{}
  }
  if(!result)try{result=await parseBlueprintRaster(file,{requireRooms:false});recovery='walls-only parser';}
  catch(failure){return {ms,error:error||failure.message,progress,vision,ocr,raster};}
  const graph=result.reconstruction;
  let rooms=result.floorplan.rooms;
  if(graph){
    Object.assign(S,{nodes:graph.nodes,walls:graph.walls,openings:graph.openings,items:graph.items,roomMeta:{}});
    rooms=detectRooms().map((room,i)=>({name:graph.rooms.find(r=>pointInPoly(r.seed.x,r.seed.z,room.pts))?.name||'Room '+(i+1),
      area:room.area,points:room.pts}));
  }
  return {ms,textFinishedMs,error,recovery,progress,vision,recognition:result.recognition,warnings:result.warnings,layout:result.layout,rooms,
    labels:graph?.rooms,items:graph?.items,annotations:graph?.annotations,bounds:result.bounds,ocr,lines,walls,raster};
}
