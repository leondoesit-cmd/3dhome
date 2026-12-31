// Keep this entry free of static runtime imports. The exact module graph and
// WASM kernel load after the first request is acknowledged, so a slow startup
// is distinguishable from queued geometry work and can be cancelled.
export function cadWorkerWireResult(result) {
  if (!Array.isArray(result?.results)) return result;
  return { ...result, results: result.results.map(([id, payload]) => {
    const mesh = payload.meshData;
    if (!Array.isArray(mesh?.positions)) return [id, payload];
    // Only the wire representation is binary. Float64 preserves every native
    // coordinate; the client restores the public/saved plain-array format.
    return [id, { ...payload, meshData: { ...mesh, positions: Float64Array.from(mesh.positions) } }];
  }) };
}

// A kernel error keeps its kind and, for a size that does not fit, the largest
// that does (js/cad_kernel/errors.js); kept inline so this entry imports nothing.
export function wireError(error) {
  const wire={message:String(error?.message || error),name:error?.name || 'Error'};
  for(const key of ['kind','operation'])if(typeof error?.[key]==='string')wire[key]=error[key];
  for(const key of ['largest','requested'])if(Number.isFinite(error?.[key]))wire[key]=error[key];
  return wire;
}

export function cadWorkerTransferList(result) {
  // Finish previews may alias the executor's retained Shell cache. Leave those
  // buffers owned by the worker. Regeneration/export payloads are freshly
  // packed and can give their binary buffers to the client without a copy.
  if(result?.body)return [];
  const buffers=new Set();
  const add=value=>{
    const buffer=ArrayBuffer.isView(value)?value.buffer:value;
    if(buffer instanceof ArrayBuffer && buffer.byteLength)buffers.add(buffer);
  };
  add(result);add(result?.bytes);
  // Evaluate maps and reference meshes (core/worker_analysis.js).
  for(const field of ['positions','values','classes','flags','vertices','indices','lines','groups'])add(result?.[field]);
  for(const [,payload] of result?.results || []){
    add(payload.bytes);
    for(const field of ['positions','normals','colors','subshapeMap'])add(payload.meshData?.[field]);
  }
  return [...buffers];
}

// Warm OCC calls can resolve through microtasks alone. Let the worker receive
// cancel messages at native boundaries after a short slice of uninterrupted
// work. Fast runs and nearby boundaries need no extra task or Promise.
function createCancellationCheckpoint() {
  const sliceMs=16;
  let deadline=performance.now()+sliceMs;
  return ()=>{
    if(performance.now()<deadline)return;
    return new Promise(resolve=>setTimeout(resolve,0)).then(()=>{deadline=performance.now()+sliceMs;});
  };
}

export function installCadWorkerBootstrap(scope,loadRuntime=()=>import('./core/cad_worker_runtime.js'),loadTrace=()=>import('./core/trace_spans.js')) {
  let queue=Promise.resolve(),executorPromise=null,ready=false,compiledModule=null;
  const latestPreviews=new Map();
  // Scoped cancellation from the client: queued ids are skipped, a running one
  // is aborted through its signal (checked between features).
  const cancelledIds=new Set(),running=new Map();
  function executor(progress,kernelModule) {
    if(!ready)progress({stage:'loading-runtime',name:'Exact CAD runtime'});
    if(!executorPromise){
      executorPromise=Promise.resolve().then(loadRuntime).then(module=>{
        const execute=module.createCadWorkerExecutor({kernelModule});ready=true;return execute;
      }).catch(error=>{executorPromise=null;ready=false;throw error;});
    }
    return executorPromise;
  }
  scope.onmessage=event=>{
    if(Array.isArray(event.data?.cancel)){
      if(cancelledIds.size>4096)cancelledIds.clear();
      for(const id of event.data.cancel){cancelledIds.add(id);running.get(id)?.abort();}
      return queue;
    }
    const {id,request,kernelModule}=event.data;
    if(kernelModule)compiledModule=kernelModule;
    if(request.kind==='trace'){
      // Profiler control waits behind queued work, so a dump covers every
      // request sent before it, and never loads the kernel runtime.
      queue=queue.catch(()=>{}).then(async()=>{
        try{const trace=await loadTrace();scope.postMessage({id,result:trace.traceControl(request)});}
        catch(error){scope.postMessage({id,error:wireError(error)});}
      });
      return queue;
    }
    const previewKey=request.coalesceKey;
    if(previewKey)latestPreviews.set(previewKey,id);
    const progress=value=>scope.postMessage({id,progress:value});
    progress({stage:'queued',name:request.kind==='interference'?'Exact interference':request.type || 'Exact model'});
    queue=queue.catch(()=>{}).then(async()=>{
      const controller=new AbortController();
      try {
        if(cancelledIds.delete(id)){
          if(previewKey && latestPreviews.get(previewKey)===id)latestPreviews.delete(previewKey);
          scope.postMessage({id,error:{name:'AbortError',message:'Exact CAD computation cancelled'}});return;
        }
        if(previewKey && latestPreviews.get(previewKey)!==id){
          scope.postMessage({id,error:{name:'AbortError',message:'Exact viewport preview superseded'}});return;
        }
        if(previewKey)latestPreviews.delete(previewKey);
        running.set(id,controller);
        const execute=await executor(progress,compiledModule);
        controller.signal.throwIfAborted();
        const control={signal:controller.signal,cancellationCheckpoint:createCancellationCheckpoint()};
        const result=cadWorkerWireResult(await execute(request,progress,control));
        scope.postMessage({id,result},cadWorkerTransferList(result));
      }catch(error){scope.postMessage({id,error:wireError(error)});}
      finally{running.delete(id);cancelledIds.delete(id);}
    });
    return queue;
  };
}

if(typeof self!=='undefined')installCadWorkerBootstrap(self);
