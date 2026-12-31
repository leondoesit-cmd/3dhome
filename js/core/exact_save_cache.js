import {cadWorkerGeometryKeys} from './cad_worker_runtime.js';

// Keep a save-owned snapshot of worker-proven exact results. Never borrow a
// live native handle: another rebuild or document close may dispose it.
export function createExactSaveCache() {
  const records=new WeakMap();
  const signature=(compiled,parameterOverrides={})=>JSON.stringify([...cadWorkerGeometryKeys(compiled.document,compiled.features,{parameterOverrides})]);
  const coversHeads=(meshHeads,heads)=>heads===undefined ? meshHeads.size>0 : heads.length>0 && heads.every(id=>meshHeads.has(id));
  return {
    get(document,compiled,heads,parameterOverrides) {
      const record=records.get(document);
      return compiled.ok && record && coversHeads(record.meshHeads,heads) && record.signature===signature(compiled,parameterOverrides)
        ? structuredClone(record.run) : null;
    },
    put(document,compiled,run,heads,parameterOverrides) {
      if(!compiled.ok || !run?.ok || !(run.results instanceof Map))return false;
      const results=new Map(),meshHeads=new Set();
      for(const [id,result] of run.results){
        if(result.invalid || result.approximate || result.shape)return false;
        if(result.workerMeshData && result.verifiedSerializedExact!==true)return false;
        if(!result.topologyOnly && result.verifiedSerializedExact===true && result.workerMeshData?.positions?.length)meshHeads.add(id);
        results.set(id,structuredClone(result));
      }
      if(!coversHeads(meshHeads,heads))return false;
      const snapshot={ok:true,issues:structuredClone(run.issues || []),results,topologyBindings:structuredClone(run.topologyBindings || [])};
      records.set(document,{signature:signature(compiled,parameterOverrides),meshHeads,run:snapshot});
      return true;
    },
  };
}
