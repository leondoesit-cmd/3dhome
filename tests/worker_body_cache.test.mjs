import test from 'node:test';
import assert from 'node:assert/strict';
import {isWorkerCacheBody, persistsWorkerCacheBody, workerCacheRecord} from '../js/core/worker_body_cache.js';
import {createCadWorkerExecutor} from '../js/core/cad_worker_runtime.js';

test('body cache excludes operations with extrusion and boundary-update side effects',()=>{
 for(const type of ['shell','draft','union','fillet','chamfer']){assert.equal(isWorkerCacheBody(type),true);assert.equal(persistsWorkerCacheBody(type),true);}
 // Cheap primitives and non-union booleans are reused only as live native bodies:
 // a serialized round trip would change OCCT's surface sharing for downstream fillets.
 for(const type of ['box','cylinder','sphere','subtract','intersect','boolean','extrude','revolve']){assert.equal(isWorkerCacheBody(type),true);assert.equal(persistsWorkerCacheBody(type),false);}
 for(const type of ['holeTool','loft','sweep','rib','sketch','linearPattern','thread'])assert.equal(isWorkerCacheBody(type),false);
});

test('a recreated worker restores an exact persisted prefix and rejects a driving edit',async()=>{
 const records=new Map(),bodyStore={async get(key){return records.get(key);},async put(key,value){records.set(key,structuredClone(value));}};
 const document={features:[{id:'a',type:'box',params:{w:3,h:3,d:3},inputs:[]},{id:'b',type:'box',params:{x:2,w:3,h:3,d:3},inputs:[]},{id:'joined',type:'union',params:{},inputs:['a','b']}]};
 const request={kind:'regenerate',document,head:'joined',meshOnly:true,massProperties:true};
 const first=await createCadWorkerExecutor({bodyStore})(request);
 assert.equal(first.ok,true);assert.equal(records.size,1);
 const progress=[],second=await createCadWorkerExecutor({bodyStore})(request,event=>progress.push(event));
 assert.equal(second.ok,true);assert.ok(progress.some(event=>event.stage==='cache'));
 assert.ok(Math.abs(second.results[0][1].massProperties.volume-first.results[0][1].massProperties.volume)<1e-7);
 document.features[0].params.d=4;progress.length=0;
 const changed=await createCadWorkerExecutor({bodyStore})(request,event=>progress.push(event));
 assert.equal(changed.ok,true);assert.ok(!progress.some(event=>event.stage==='cache'));
 assert.ok(Math.abs(changed.results[0][1].massProperties.volume-first.results[0][1].massProperties.volume)>1);
});

test('exact union cache reuses unchanged solids and rejects an upstream size edit',async()=>{
 const execute=createCadWorkerExecutor();
 const document={features:[
  {id:'a',type:'box',params:{w:3,h:3,d:3},inputs:[]},
  {id:'b',type:'box',params:{x:2,w:3,h:3,d:3},inputs:[]},
  {id:'joined',type:'union',params:{},inputs:['a','b']},
 ]};
 const request={kind:'regenerate',document,head:'joined',meshOnly:true,massProperties:true};
 const first=await execute(request);assert.equal(first.ok,true);
 const volume=first.results[0][1].massProperties.volume,progress=[];
 const second=await execute(request,event=>progress.push(event));
 assert.equal(second.ok,true);assert.ok(progress.some(event=>event.stage==='cache'));
 assert.ok(Math.abs(second.results[0][1].massProperties.volume-volume)<1e-7);
 document.features[0].params.d=4;progress.length=0;
 const changed=await execute(request,event=>progress.push(event));
 assert.equal(changed.ok,true);assert.ok(!progress.some(event=>event.stage==='cache'));
 assert.ok(Math.abs(changed.results[0][1].massProperties.volume-volume)>1);
});

test('exact Draft cache preserves the result and invalidates the driving angle',async()=>{
 const execute=createCadWorkerExecutor();
 const document={features:[{id:'box',type:'box',params:{w:2,h:2,d:2},inputs:[]}]};
 const base=await execute({kind:'regenerate',document,meshOnly:true});
 const side=base.results[0][1].topology.find(item=>item.kind==='face' && item.descriptor.normal.x>.99);
 assert.ok(side);
 document.features.push({id:'drafted',type:'draft',inputs:['box'],references:[side],params:{angle:3,pullAxis:'z',pullDirection:'forward',neutral:'end'}});
 const request={kind:'regenerate',document,head:'drafted',meshOnly:true,massProperties:true};
 const first=await execute(request);assert.equal(first.ok,true);
 const volume=first.results[0][1].massProperties.volume,progress=[];
 const second=await execute(request,event=>progress.push(event));
 assert.equal(second.ok,true);assert.ok(progress.some(event=>event.stage==='cache'));
 assert.ok(Math.abs(second.results[0][1].massProperties.volume-volume)<1e-7);
 document.features[1].params.angle=5;progress.length=0;
 const changed=await execute(request,event=>progress.push(event));
 // The unchanged box under it is reused; the Draft itself is computed again.
 assert.equal(changed.ok,true);assert.deepEqual(progress.filter(event=>event.stage==='cache').map(event=>event.name),['box']);
 assert.ok(Math.abs(changed.results[0][1].massProperties.volume-volume)>.01);
});

for(const type of ['fillet','chamfer'])test(`persisted ${type} cache preserves native topology and rejects size/target edits`,async()=>{
 const records=new Map(),bodyStore={async get(key){return records.get(key);},async put(key,value){records.set(key,structuredClone(value));}};
 const document={features:[{id:'box',type:'box',params:{w:3,h:3,d:3},inputs:[]}]};
 const base=await createCadWorkerExecutor({bodyStore})({kind:'regenerate',document,meshOnly:true});
 const edges=base.results[0][1].topology.filter(item=>item.kind==='edge');assert.ok(edges.length>1);
 document.features.push({id:'finish',name:type,type,inputs:['box'],references:[edges[0]],params:type==='fillet'?{radius:.2}:{distance:.2}});
 const request={kind:'regenerate',document,head:'finish',meshOnly:true,massProperties:true};
 const first=await createCadWorkerExecutor({bodyStore})(request);assert.equal(first.ok,true);assert.equal(records.size,1);
 const progress=[],second=await createCadWorkerExecutor({bodyStore})(request,e=>progress.push(e));
 assert.equal(second.ok,true);assert.ok(progress.some(e=>e.stage==='cache' && e.name===type));
 assert.deepEqual(second.results[0][1].topology,first.results[0][1].topology,'exact native names survive a worker restart');
 assert.ok(Math.abs(second.results[0][1].massProperties.volume-first.results[0][1].massProperties.volume)<1e-7);
 document.features[1].params[type==='fillet'?'radius':'distance']=.3;progress.length=0;
 const changed=await createCadWorkerExecutor({bodyStore})(request,e=>progress.push(e));assert.equal(changed.ok,true);
 assert.ok(!progress.some(e=>e.stage==='cache'));assert.ok(Math.abs(changed.results[0][1].massProperties.volume-first.results[0][1].massProperties.volume)>.001);
 document.features[1].references=[edges[1]];progress.length=0;
 const retargeted=await createCadWorkerExecutor({bodyStore})(request,e=>progress.push(e));assert.equal(retargeted.ok,true);
 assert.ok(!progress.some(e=>e.stage==='cache'),'changing selected topology cannot reuse the old finish');
 document.features[0].params.d=4;progress.length=0;
 const resized=await createCadWorkerExecutor({bodyStore})(request,e=>progress.push(e));assert.equal(resized.ok,true);
 assert.ok(!progress.some(e=>e.stage==='cache'),'an upstream stock edit invalidates every downstream finish');
 assert.ok(Math.abs(resized.results[0][1].massProperties.volume-retargeted.results[0][1].massProperties.volume)>1);
});

test('an extrusion is kept only with its resolved parameters and never when its sketch got a boundary update',()=>{
 const document={sketches:[{id:'s'},{id:'other'}]};
 const feature={id:'boss',type:'extrude',params:{sketchId:'s'}};
 const stored={sketchId:'s',depth:3,profile:[[0,0],[1,0],[1,1]]};
 const run={resolvedExtrusions:new Map([['boss',stored]]),boundaryUpdates:new Map()};
 const record=workerCacheRecord(feature,run,document);
 assert.deepEqual(record,{resolvedExtrusion:stored});
 stored.depth=99;assert.equal(record.resolvedExtrusion.depth,3,'the record is a copy, not the live object of the run');
 assert.equal(workerCacheRecord(feature,{...run,boundaryUpdates:new Map([['s',{}]])},document),null,'a builder boundary update is not replayed');
 assert.deepEqual(workerCacheRecord(feature,{...run,boundaryUpdates:new Map([['other',{}]])},document),{resolvedExtrusion:{...stored,depth:99}},'an update of another sketch does not matter');
 assert.equal(workerCacheRecord({id:'x',type:'extrude',inputs:['s'],params:{}},{resolvedExtrusions:new Map([['x',{}]]),boundaryUpdates:new Map([['s',{}]])},document),null,'the sketch can come from the inputs');
 assert.equal(workerCacheRecord(feature,{resolvedExtrusions:new Map(),boundaryUpdates:new Map()},document),null,'no resolved parameters, no restore');
 assert.deepEqual(workerCacheRecord({id:'r',type:'revolve',params:{}},run,document),{});
 assert.equal(workerCacheRecord({id:'p',type:'linearPattern'},run,document),null);
});

test('a rollback rebuild updates a warm extrusion when a later sketch dimension changes', async () => {
  const circle = (id, constraint) => ({
    id, plane:'top', points:[{id:id + '-centre', x:0, y:0}],
    entities:[{id:id + '-circle', type:'circle', c:id + '-centre', r:2}],
    constraints:[{id:id + '-fixed', type:'fixed', point:id + '-centre', x:0, y:0},
      {id:id + '-radius', type:'radius', entity:id + '-circle', value:2, ...constraint}],
  });
  const profile = circle('profile', {expr:'DerivedRadius'});
  const driver = circle('driver', {name:'DriverRadius'});
  const document = {
    sketches:[profile, driver],
    variables:[{name:'DerivedRadius', expr:'DriverRadius * 1'}],
    features:[
      {id:'body', type:'extrude', inputs:['profile'], params:{sketchId:'profile', profileEntityIds:['profile-circle'], axis:'z', from:0, to:1}},
      {id:'later', type:'sketch', inputs:['driver'], params:{sketchId:'driver'}},
    ],
  };
  const execute = createCadWorkerExecutor();
  const request = {kind:'regenerate', document, head:'body', meshOnly:true, massProperties:true};
  const volume = async worker => {
    const run = await worker(structuredClone(request));
    assert.equal(run.ok, true, JSON.stringify(run.issues));
    return run.results[0][1].massProperties.volume;
  };
  assert.ok(Math.abs(await volume(execute) - 4 * Math.PI) < 1e-5);
  assert.equal(execute.cacheStats().liveBodies, 1);
  driver.constraints[1].value = 3;
  const cold = await volume(createCadWorkerExecutor());
  assert.ok(Math.abs(cold - 9 * Math.PI) < 1e-5);
  assert.ok(Math.abs(await volume(execute) - cold) < 1e-7);
});

test('the live cache is bounded immediately after one oversized rebuild', async () => {
  const execute = createCadWorkerExecutor();
  const features = Array.from({length:1025}, (_, index) => ({
    id:'box-' + index, type:'box', params:{x:index * 2, w:1, h:1, d:1}, inputs:[],
  }));
  const head = features[0].id;
  // Keep the first result available for packaging even when insertion evicts it.
  const run = await execute({kind:'regenerate', document:{features}, meshOnly:true}, event => {
    if (event.stage === 'transfer' && event.featureId === head) assert.equal(execute.cacheStats().liveBodies, 1024);
  });
  assert.equal(run.ok, true);
  assert.equal(run.results.length, 1025);
  assert.ok(run.results.every(([,payload]) => payload.proof === 'exact-native-mesh' && payload.meshData.positions.length));
  assert.equal(execute.cacheStats().liveBodies, 1024);
});
