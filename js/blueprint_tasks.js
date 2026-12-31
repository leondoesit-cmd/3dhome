// Each recognition pass owns its worker. Termination also stops nested OCR
// workers, even while a model is inside a synchronous WASM call.
export function blueprintTask(task, payload, {signal,onPartialLines,onProgress}={}) {
  signal?.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL('./blueprint_worker.js',import.meta.url),{type:'module'});
    const finish=(callback,value)=>{
      signal?.removeEventListener('abort',abort);
      worker.terminate();
      callback(value);
    };
    const abort=()=>finish(reject,signal.reason);
    signal?.addEventListener('abort',abort,{once:true});
    worker.onmessage=({data})=>{
      if(data.partial)onPartialLines?.(data.partial);
      else if(data.progress)onProgress?.(data.progress);
      else if(data.error)finish(reject,new Error(data.error));
      else finish(resolve,data.result);
    };
    worker.onerror=e=>finish(reject,new Error(e.message));
    worker.onmessageerror=()=>finish(reject,new Error('Invalid recognition result'));
    try{worker.postMessage({task,payload});}
    catch(error){finish(reject,error);}
  });
}
