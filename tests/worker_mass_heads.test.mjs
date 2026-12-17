import test from 'node:test';
import assert from 'node:assert/strict';
import { installCadWorkerBootstrap } from '../js/cad_worker.js';
import { evaluateMassProperties } from '../js/cad_mass_properties.js';
import { releaseRegeneration } from '../js/cad_feature_tree.js';
import { loadCadKernel } from '../js/cad_kernel.js';
import { cadWorkerActivity, cancelCadWorkerWork, measureHeadsInCadWorker, regenerateInCadWorker } from '../js/core/cad_worker_client.js';
import { createCadWorkerExecutor } from '../js/core/cad_worker_runtime.js';
import { compileKernelFeatureTree } from '../js/core/kernel_feature_adapter.js';
import { traceControl, traceSpans } from '../js/core/trace_spans.js';

const box = (id, x = 0) => ({id,type:'box',params:{x,w:2,h:3,d:4},inputs:[]});
const noSolid = 'The displayed body could not be rebuilt';

async function loopbackWorker(t) {
  await loadCadKernel();
  const requests = [], replies = [];
  globalThis.window = {};
  globalThis.Worker = class {
    constructor() {
      this.scope = {postMessage:(message, transfer) => {
        const data=structuredClone(message, {transfer});
        if (data.result) replies.push({result:data.result, transfers:transfer.length});
        this.onmessage({data});
      }};
      installCadWorkerBootstrap(this.scope);
    }
    postMessage(message) {
      if (message.request) requests.push(message.request);
      void this.scope.onmessage({data:structuredClone(message)});
    }
    terminate() {}
  };
  t.after(() => {
    cancelCadWorkerWork();
    delete globalThis.Worker;
    delete globalThis.window;
    traceControl({op:'stop'});
  });
  return {requests,replies};
}

for (const independent of [false,true]) {
  test(`batched mass matches the former path with ${independent ? 'two independent heads' : 'fused projections'}`, async t => {
    const {requests,replies} = await loopbackWorker(t);
    const doc = {metadata:{authoringSystem:'parametric-v1'}, features:[box('base'),box('boss',1),
      {id:'fused',type:'boolean',params:{operation:'union'},inputs:['base','boss'],references:{features:['base','boss']}}],
    parts:[{id:'base-projection',featureId:'base',derivedFeatureId:'fused'},
      {id:'boss-projection',featureId:'boss',derivedFeatureId:'fused',materialCatalogId:'stock:steel'}]};
    if (independent) {
      doc.features.push(box('other',10));
      doc.parts.push({id:'other-projection',featureId:'other',materialCatalogId:'stock:aluminum'});
    }
    const bodyKey = part => part.derivedFeatureId || part.featureId;
    const compiled = compileKernelFeatureTree(doc);
    assert.equal(compiled.ok, true, JSON.stringify(compiled.issues));
    const compiledDoc = {...compiled.document,features:compiled.features};
    const runs = new Map();
    const measureCounts = () => ({requests:requests.length,meshes:traceSpans().filter(span=>span.cat==='kernel' && span.name==='mesh').length,
      coordinates:replies.flatMap(({result})=>result.results).reduce((n,[,payload])=>n+(payload.meshData?.positions.length || 0),0)});

    traceControl({op:'start'});
    const baseline = await evaluateMassProperties(doc,{bodyKey,
      buildSolid:async part=>{
        const head = bodyKey(part);
        const run = await regenerateInCadWorker(compiledDoc,{requestedHead:head,massProperties:true,restoreMode:'mesh'});
        const solid = run.results.get(head);
        runs.set(solid,run);
        return solid;
      },
      releaseSolid:solid=>{releaseRegeneration(runs.get(solid));runs.delete(solid);},
    });
    const before = measureCounts();
    const heads = independent ? ['fused','other'] : ['fused'];
    assert.deepEqual(requests.map(request=>request.head),heads);
    assert.equal(baseline.accuracy,'exact',JSON.stringify(baseline.bodies));
    assert.deepEqual(baseline.bodies[0].sourcePartIds,['base-projection','boss-projection']);
    assert.equal(baseline.bodies[0].partId,'boss-projection');
    assert.equal(before.requests,heads.length);
    assert.equal(before.meshes,heads.length);
    assert.ok(before.coordinates>0);

    requests.length=0;
    replies.length=0;
    traceControl({op:'reset'});
    // Compare a cold batch against a cold baseline, including bounds before meshing.
    cancelCadWorkerWork();
    const batch = await evaluateMassProperties(doc,{bodyKey,measureHeads:measureHeadsInCadWorker,
      buildSolid:()=>assert.fail('A canonical head should use the batch request')});
    const after = measureCounts();
    assert.deepEqual(batch,baseline);
    assert.deepEqual(requests[0].massHeads,heads);
    assert.deepEqual(requests[0].meshHeads,[]);
    assert.deepEqual(after,{requests:1,meshes:0,coordinates:0});
    assert.equal(replies[0].transfers,0);
    for (const [id,payload] of replies[0].result.results) {
      assert.equal(payload.topologyOnly,true);
      assert.ok(payload.topology.length);
      assert.equal(Boolean(payload.massProperties),heads.includes(id));
    }
    assert.deepEqual(cadWorkerActivity(),[]);
    t.diagnostic(`before ${JSON.stringify(before)}; after ${JSON.stringify(after)}`);
  });
}

test('a missing solid returns its previous rollback error without losing a healthy head',async()=>{
  const execute=createCadWorkerExecutor();
  const request={kind:'regenerate',document:{features:[{id:'sketch',type:'sketch',params:{},inputs:[]},
    {id:'failed',type:'unsupported',params:{},inputs:[]},box('healthy')]}};
  const parts=[{id:'failed-part',featureId:'failed',kind:'box',x0:0,x1:2,y0:0,y1:3,z0:0,z1:4},
    {id:'healthy-part',featureId:'healthy'}];
  const def={parts}, bodyKey=part=>part.featureId;
  const baseline=await evaluateMassProperties(def,{bodyKey,buildSolid:async part=>{
    const head=bodyKey(part),run=await execute({...request,head,meshOnly:true,massProperties:true});
    const payload=new Map(run.results).get(head);
    if(!payload?.massProperties)throw new Error(run.issues.find(issue=>issue.code==='regeneration-failed')?.message || noSolid);
    return {workerMassProperties:payload.massProperties};
  }});
  const run=await execute({...request,meshHeads:[],massHeads:['sketch','failed','healthy','missing']});
  const results=new Map(run.results);
  assert.equal(run.ok,false);
  assert.equal(results.get('sketch').error,noSolid);
  assert.equal(results.get('failed').error,baseline.bodies[0].error);
  assert.equal(results.get('missing').error,baseline.bodies[0].error);
  assert.ok(results.get('healthy').massProperties);
  assert.ok([...results.values()].every(payload=>payload.topologyOnly && !payload.meshData));
  const batch=await evaluateMassProperties(def,{bodyKey,measureHeads:async()=>results});
  assert.equal(batch.bodies[0].accuracy,'approximate');
  assert.deepEqual(batch,baseline);
});

test('the client cancels a scoped mass request and clears its activity',async t=>{
  const {requests}=await loopbackWorker(t);
  const controller=new AbortController(),scope='cancel-mass';
  const doc={metadata:{authoringSystem:'parametric-v1'},features:[box('a')]};
  await assert.rejects(measureHeadsInCadWorker(doc,['a'],{scope,signal:controller.signal,onProgress:progress=>{
    if(progress.stage==='start'){
      assert.equal(cadWorkerActivity()[0].scope,scope);
      controller.abort();
    }
  }}),{name:'AbortError'});
  assert.equal(requests.length,1);
  assert.deepEqual(cadWorkerActivity(),[]);
  const retry=await measureHeadsInCadWorker(doc,['a','a'],{scope});
  assert.deepEqual([...retry.keys()],['a']);
  assert.ok(retry.get('a').massProperties.volume>0);
  assert.deepEqual(cadWorkerActivity(),[]);
});
