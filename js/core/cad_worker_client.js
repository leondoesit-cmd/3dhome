import { regenerateFeatures } from '../cad_feature_tree.js';
import { fromWireError } from '../cad_kernel/errors.js';
import { deserializeBrep, hydrateSerializedBrepTopology, disposeBrep, prepareCadKernelModule, deferSerializedBrep, loadCadKernel } from '../cad_kernel.js';
import { compileKernelFeatureTree } from './kernel_feature_adapter.js';

export function restoreCadWorkerWireResult(result) {
  for (const [,payload] of result?.results || []) {
    if (payload.meshData?.positions instanceof Float64Array) {
      payload.meshData.positions = Array.from(payload.meshData.positions);
    }
  }
  return result;
}

export function createCadWorkerClient(workerFactory,{idleMs=600000,watchdogMs=3000,setTimer=setTimeout,clearTimer=clearTimeout,loadModule}={}) {
  let worker=null,nextId=0,idleTimer=null,modulePromise=null,moduleWorker=null;const pending=new Map(),local=new Map(),listeners=new Set();
  // Jobs cancelled by scope that the worker may still be running: id -> {timer}.
  // Their late results are ignored. One that has started gets `watchdogMs` to
  // stop (between features) before the worker, and only then, is terminated.
  const zombies=new Map();
  const clearIdle=()=>{if(idleTimer!==null){clearTimer(idleTimer);idleTimer=null;}};
  function releaseIdle(){
    clearIdle();
    if(!worker || pending.size || local.size)return;
    const active=worker;
    idleTimer=setTimer(()=>{idleTimer=null;if(worker===active && !pending.size && !local.size){active.terminate();worker=null;}},idleMs);
    idleTimer?.unref?.();
  }
  const activity=()=>[...pending,...local].map(([id,job])=>({id,scope:job.scope,name:job.name,startedAt:job.startedAt,progress:job.progress}));
  // UI observers are not part of the worker protocol. An exception in a status
  // renderer must never prevent submission or settlement of an exact request.
  const observe=(callback,value)=>{try{callback?.(value);}catch(error){console.error('Exact CAD progress observer failed',error);}};
  const notify=()=>{releaseIdle();const state=activity();listeners.forEach(listener=>observe(listener,state));};
  const cancelled=()=>new DOMException('Exact CAD computation cancelled','AbortError');
  function clearZombies(){for(const zombie of zombies.values())if(zombie.timer!==null)clearTimer(zombie.timer);zombies.clear();}
  // Document-wide reset: stop the worker and reject everything it holds.
  function terminateAll() {
    clearIdle();clearZombies();worker?.terminate();worker=null;
    for(const job of pending.values()){job.cleanup?.();job.reject(cancelled());}
    pending.clear();
    local.clear();
    notify();
  }
  function startWatchdog(id) {
    const zombie=zombies.get(id);if(!zombie || zombie.timer!==null)return;
    const active=worker;
    zombie.timer=setTimer(()=>{zombie.timer=null;if(zombies.has(id) && worker===active)terminateAll();},watchdogMs);
    zombie.timer?.unref?.();
  }
  function cancel(scope) {
    if(scope && ![...pending.values(),...local.values()].some(job=>job.scope===scope))return;
    if(!scope){
      // A document-wide reset also releases an idle native runtime and its
      // previous document's body cache.
      if(!pending.size && !local.size){if(worker){clearIdle();clearZombies();worker.terminate();worker=null;}return;}
      terminateAll();return;
    }
    // Scoped: only this scope's jobs end. The worker, its warm cache and every
    // other scope's work stay; the worker skips the cancelled ids still queued
    // and aborts a running one at its next feature boundary.
    for(const [id,job] of local)if(job.scope===scope)local.delete(id);
    const ids=[];
    for(const [id,job] of pending)if(job.scope===scope){
      pending.delete(id);job.cleanup?.();job.reject(cancelled());
      // A job still waiting for compilation was never sent: nothing to tell the worker.
      if(job.sent){ids.push(id);zombies.set(id,{timer:null});if(job.started)startWatchdog(id);}
    }
    if(ids.length && worker){try{worker.postMessage({cancel:ids});}catch{terminateAll();return;}}
    notify();
  }
  function ensureWorker() {
    clearIdle();
    if(worker)return worker;
    worker=workerFactory();
    const active=worker;
    worker.onmessage=event=>{
      if(worker!==active)return;
      const {id,result,error,progress}=event.data;
      if(zombies.has(id)){
        // A cancelled job: watch it once it runs, forget it once it settles.
        if(progress){if(progress.stage!=='queued')startWatchdog(id);return;}
        const zombie=zombies.get(id);if(zombie.timer!==null)clearTimer(zombie.timer);zombies.delete(id);return;
      }
      const job=pending.get(id);if(!job)return;
      if(progress){if(progress.stage!=='queued')job.started=true;job.progress=progress;notify();observe(job.onProgress,progress);return;}
      pending.delete(id);job.cleanup?.();
      notify();
      if(error){job.reject(fromWireError(error));}
      else {
        try { job.resolve(restoreCadWorkerWireResult(result)); }
        catch(failure) { job.reject(failure); }
      }
    };
    worker.onerror=event=>{
      if(worker!==active)return;
      const failure=new Error(event.message || 'Exact CAD worker failed');clearIdle();clearZombies();worker?.terminate();worker=null;
      for(const job of pending.values()){job.cleanup?.();job.reject(failure);}pending.clear();notify();
    };
    active.onmessageerror=()=>active.onerror({message:'Exact CAD worker result could not be transferred'});
    return worker;
  }
  function request(request,{scope='rebuild',signal,onProgress}={}) {
    if(signal?.aborted)return Promise.reject(new DOMException('Exact CAD computation cancelled','AbortError'));
    return new Promise((resolve,reject)=>{
      const id=++nextId,abort=()=>cancel(scope);
      try {
        const target=ensureWorker();
        signal?.addEventListener('abort',abort,{once:true});
        pending.set(id,{resolve,reject,scope,onProgress,name:request.type || 'Exact model',startedAt:Date.now(),progress:null,cleanup:()=>signal?.removeEventListener('abort',abort)});
        notify();
        const send=kernelModule=>{
          if(worker!==target || !pending.has(id))return;
          try{
            const job=pending.get(id);
            if(kernelModule && moduleWorker!==target){
              try{target.postMessage({id,request,kernelModule});moduleWorker=target;job.sent=true;return;}
              catch(error){if(error.name!=='DataCloneError')throw error;moduleWorker=target;}
            }
            target.postMessage({id,request});job.sent=true;
          }catch(error){pending.delete(id);notify();signal?.removeEventListener('abort',abort);reject(error);}
        };
        // Register cancellation before awaiting compilation. A cancelled startup
        // cannot submit to its replacement, but compilation remains page-owned.
        if(loadModule){
          if(!modulePromise)modulePromise=Promise.resolve().then(loadModule).catch(()=>null);
          modulePromise.then(send);
        }else send(null);
      }catch(error){pending.delete(id);notify();signal?.removeEventListener('abort',abort);reject(error);}
    });
  }
  function track(scope,name){
    const id=++nextId,job={scope,name,startedAt:Date.now(),progress:null};local.set(id,job);notify();
    return {active:()=>local.has(id),progress(value){job.progress=value;notify();},end(){local.delete(id);notify();}};
  }
  return {request,cancel,activity,track,subscribe(listener){listeners.add(listener);observe(listener,activity());return ()=>listeners.delete(listener);}};
}
let client;
// A viewport mesh and a cache's verification stamp are derived display data.
// The exact executor consumes feature recipes plus topology naming hints; do
// not duplicate large saved meshes/signature strings into every CAD worker.
export function cadWorkerDocument(source) {
  const document={...source};
  for(const key of ['meshData','exactMesh','topology','diagnostics','lastRebuild','referenceMeshes'])delete document[key];
  if(Array.isArray(source.parts))document.parts=source.parts.map(part=>{
    const recipe={...part};
    for(const key of ['meshData','exactMesh','topology','topologyCache','diagnostics'])delete recipe[key];
    return recipe;
  });
  if(source.exactTopologyCache)document.exactTopologyCache=Object.fromEntries(Object.entries(source.exactTopologyCache).map(([id,entry])=>[id,{topology:entry.topology}]));
  return document;
}
function browserClient() {
  if(!client)client=createCadWorkerClient(()=>new Worker(new URL('../cad_worker.js',import.meta.url),{type:'module',name:'ModelForge exact CAD'}),{loadModule:prepareCadKernelModule});
  return client;
}
export function cadWorkerAvailable(){return typeof window!=='undefined' && typeof Worker==='function';}
export function cancelCadWorkerWork(scope){client?.cancel(scope);}
export function cadWorkerActivity(){return client?.activity() || [];}
export function subscribeCadWorkerActivity(listener){return browserClient().subscribe(listener);}
// Profiler control inside the worker: {op:'start'|'stop'|'reset'|'status'|'dump', top, trace}.
export function traceInCadWorker(control={},options={}) {
  if(!cadWorkerAvailable())return Promise.reject(new Error('The exact CAD worker needs a browser'));
  return browserClient().request({...control,kind:'trace'},{...options,scope:'trace'});
}
// The worker's last failed requests, replayable with tools/replay_failure.mjs.
export function failureDumpsInCadWorker(options={}) {
  if(!cadWorkerAvailable())return Promise.reject(new Error('The exact CAD worker needs a browser'));
  return browserClient().request({kind:'failure-dumps'},{...options,scope:'trace'});
}
export function interferenceInCadWorker(components,options={}) {
  if(!cadWorkerAvailable())throw new Error('Exact interference needs a browser CAD worker');
  return browserClient().request({kind:'interference',components},{...options,scope:'interference'});
}
export function assemblyStepInCadWorker(components,options={}) {
  if(!cadWorkerAvailable())throw new Error('Assembly STEP export needs a browser CAD worker');
  return browserClient().request({kind:'assembly-step',components},{...options,scope:'assembly-step'});
}
// Evaluate requests (core/worker_analysis.js): mesh files, colour maps,
// distances, sections, structured STEP. One scope: a new one never waits for
// a cancelled one, and Cancel leaves the rest of the worker's work alone.
export function evaluateInCadWorker(request,options={}) {
  if(!cadWorkerAvailable())return Promise.reject(new Error('This analysis needs a browser CAD worker'));
  return browserClient().request(request,{scope:'evaluate',...options});
}
export function assemblyPrintInCadWorker(components,settings,options={}) {
  if(!cadWorkerAvailable())throw new Error('Assembly print export needs a browser CAD worker');
  return browserClient().request({kind:'assembly-print',components,settings},{...options,scope:'assembly-print'});
}
export function partStepInCadWorker(document,name,options={}) {
  if(!cadWorkerAvailable())throw new Error('Part STEP export needs a browser CAD worker');
  return browserClient().request({kind:'part-step',canonical:document?.metadata?.authoringSystem==='parametric-v1',document:cadWorkerDocument(document),name,options:{parameterOverrides:options.parameterOverrides}},{...options,scope:'part-step'});
}
export function cutIntersectionInCadWorker(document,head,cut,options={}) {
  if(!cadWorkerAvailable())throw new Error('Exact cut preflight needs a browser CAD worker');
  return browserClient().request({kind:'cut-intersection',document:cadWorkerDocument(document),head,cut},{...options,scope:'cut-preflight'});
}
export function surfaceSectionsInCadWorker(document,sketch,edge,options={}) {
  if(!cadWorkerAvailable())throw new Error('Exact surface sections need a browser CAD worker');
  return browserClient().request({kind:'surface-sections',document:cadWorkerDocument(document),sketch,edge},{...options,scope:'surface-sections'});
}
export function topologyInCadWorker(document,head,options={}) {
  if(!cadWorkerAvailable())throw new Error('Exact face refresh needs a browser CAD worker');
  return browserClient().request({kind:'topology',document:cadWorkerDocument(document),head},{...options,scope:'topology-refresh'});
}
async function restore(payload,id) {
  if(payload.topologyOnly===true || payload.proof==='exact-native-mesh')return cadWorkerMeshResult(payload);
  if(!payload.bytes)return {...payload.metadata,topology:payload.topology};
  // Publish opaque bytes only after native synchronous consumers can use the
  // main-thread heap. Instantiation reuses the page-owned compiled Module.
  await loadCadKernel();
  const deferred=deferSerializedBrep(payload.bytes,payload.metadata,payload.topology || [],{ownerFeatureId:id});
  const body=deferred || Object.assign(await deserializeBrep(payload.bytes),payload.metadata);
  try {
    if(!deferred)hydrateSerializedBrepTopology(body,payload.topology || [],{ownerFeatureId:id});
    if(payload.meshData){body.workerMeshData=payload.meshData;body.workerMeshData.topology=body.topology;}
    if(payload.massProperties)body.workerMassProperties=payload.massProperties;
    return body;
  }catch(error){disposeBrep(body);throw error;}
}
// Save publishes exact worker meshes and topology without loading another WASM
// kernel on the UI thread. This marker never substitutes for a native shape in
// export or geometric operations, which keep using the default restore route.
export function cadWorkerMeshResult(payload) {
  const result={...payload.metadata,topology:payload.topology || []};
  if(payload.topologyOnly===true)result.topologyOnly=true;
  else {
    if(payload.proof!=='exact-native-mesh')return result;
    if(result.invalid || result.approximate || !payload.meshData?.positions?.length)throw new Error('The exact worker mesh proof is incomplete');
    result.verifiedSerializedExact=true;
    result.workerMeshData=payload.meshData;
    result.workerMeshData.topology=result.topology;
  }
  if(payload.massProperties)result.workerMassProperties=payload.massProperties;
  return result;
}
export async function regenerateInCadWorker(document,options={}) {
  if(!cadWorkerAvailable())return regenerateFeatures(document,options);
  const request={kind:'regenerate',document:cadWorkerDocument(document),
    options:{parameterOverrides:options.parameterOverrides,rollbackId:options.rollbackId},head:options.requestedHead,
    massProperties:!!options.massProperties,meshOnly:options.restoreMode==='mesh',coalesceKey:options.coalesceKey};
  if(Array.isArray(options.meshHeads))request.meshHeads=options.meshHeads;
  const data=await browserClient().request(request,options);
  const results=new Map(),tracker=browserClient().track(options.scope || 'rebuild','Restoring exact geometry');
  const abort=()=>browserClient().cancel(options.scope || 'rebuild');
  options.signal?.addEventListener('abort',abort,{once:true});
  const assertCurrent=()=>{if(!tracker.active() || options.signal?.aborted)throw new DOMException('Exact CAD computation cancelled','AbortError');};
  try {
    for(const [id,payload] of data.results){
      assertCurrent();const progress={stage:'restore',featureId:id,name:document.features?.find(feature=>feature.id===id)?.name || id};tracker.progress(progress);options.onProgress?.(progress);
      results.set(id,options.restoreMode==='mesh'?cadWorkerMeshResult(payload):await restore(payload,id));assertCurrent();
    }
    return {...data,results,finalShape:results.get(data.finalId),resolvedExtrusions:new Map(data.resolvedExtrusions),boundaryUpdates:new Map(data.boundaryUpdates)};
  }catch(error){results.forEach(disposeBrep);throw error;}
  finally{options.signal?.removeEventListener('abort',abort);tracker.end();}
}
export async function measureHeadsInCadWorker(document,heads,options={}) {
  options.signal?.throwIfAborted();
  const massHeads=[...new Set(heads)];
  if(!massHeads.length)return new Map();
  if(!cadWorkerAvailable())throw new Error('Exact head measurement needs a browser CAD worker');
  const compiled=compileKernelFeatureTree(document);
  if(!compiled.ok)throw new Error(compiled.issues[0]?.message || 'Invalid feature history');
  const result=await browserClient().request({kind:'regenerate',
    document:cadWorkerDocument({...compiled.document,features:compiled.features}),
    meshHeads:[],massHeads,options:{parameterOverrides:options.parameterOverrides,rollbackId:options.rollbackId},
  },options);
  options.signal?.throwIfAborted();
  const measured=new Map(result.results);
  return new Map(massHeads.map(head=>{
    const payload=measured.get(head);
    return [head,payload?.massProperties ? {massProperties:payload.massProperties}
      : {error:payload?.error || 'The displayed body could not be rebuilt'}];
  }));
}
export async function finishInCadWorker(document,head,type,operation,options={}) {
  if(!cadWorkerAvailable())throw new Error('Exact finish computation needs a browser CAD worker');
  const result=await browserClient().request({kind:'finish',canonical:true,document:cadWorkerDocument(document),head,type,params:operation.params,amount:operation.amount,targets:operation.targets,coalesceKey:options.coalesceKey}, {...options,scope:'finish'});
  const tracker=browserClient().track('finish','Restoring '+type),abort=()=>browserClient().cancel('finish');
  options.signal?.addEventListener('abort',abort,{once:true});let body;
  try{
    const progress={stage:'restore',name:type};tracker.progress(progress);options.onProgress?.(progress);
    if(!tracker.active() || options.signal?.aborted)throw new DOMException('Exact CAD computation cancelled','AbortError');
    body=await restore(result.body,'preview:'+type);
    if(!tracker.active() || options.signal?.aborted){disposeBrep(body);throw new DOMException('Exact CAD computation cancelled','AbortError');}
    return body;
  }finally{options.signal?.removeEventListener('abort',abort);tracker.end();}
}
