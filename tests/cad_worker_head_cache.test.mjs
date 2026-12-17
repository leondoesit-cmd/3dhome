import test from 'node:test';
import assert from 'node:assert/strict';
import {createCadWorkerExecutor} from '../js/core/cad_worker_runtime.js';
import {extractBrepTopology} from '../js/cad_kernel.js';

// A shared in-memory body store, so a second executor (a fresh worker) starts
// with an empty in-memory cache and has to read what the first one persisted.
function memoryStore(){
 const map=new Map(),reads=[];
 return {reads,store:{
  async get(key){reads.push(key);return map.get(key) || null;},
  async put(key,payload){map.set(key,payload);},
  async remove(key){map.delete(key);},
 }};
}

const document=()=>({features:[
 {id:'a',type:'box',params:{w:3,h:3,d:3},inputs:[]},
 {id:'b',type:'box',params:{x:2,w:3,h:3,d:3},inputs:[]},
 {id:'joined',type:'union',params:{},inputs:['a','b']},
]});

test('an earlier head does not read or restore cached bodies downstream of it',async()=>{
 const {reads,store}=memoryStore();
 const full=await createCadWorkerExecutor({bodyStore:store})({kind:'regenerate',document:document()});
 assert.equal(full.ok,true);
 reads.length=0;
 const early=await createCadWorkerExecutor({bodyStore:store})({kind:'regenerate',document:document(),head:'a'});
 assert.deepEqual(early.results.map(([id])=>id),['a']);
 assert.equal(reads.length,0,'the union after head "a" is never read from the store');
 // the full history still restores it
 const again=await createCadWorkerExecutor({bodyStore:store})({kind:'regenerate',document:document()});
 assert.equal(again.ok,true);
 assert.equal(reads.length,1,'the full rebuild reads the cached union once');
});

test('a head that no longer exists restores the whole history, as regeneration rebuilds it',async()=>{
 const {reads,store}=memoryStore();
 await createCadWorkerExecutor({bodyStore:store})({kind:'regenerate',document:document()});
 reads.length=0;
 await createCadWorkerExecutor({bodyStore:store})({kind:'regenerate',document:document(),head:'gone'});
 assert.equal(reads.length,1);
});

test('batched lookup uses only the rollback prefix and skips persistence for canonical or live hits',async()=>{
 const model=document();
 model.features.push(
  {id:'c',type:'box',params:{x:4,w:3,h:3,d:3},inputs:[]},
  {id:'tail',type:'union',params:{},inputs:['joined','c']},
 );
 const map=new Map(),reads=[],writes=[];
 const store={
  async getMany(keys){reads.push([...keys]);return new Map(keys.map(key=>[key,map.get(key) ?? null]));},
  async putMany(entries){
   writes.push(entries.map(([key])=>key));
   for(const [key,payload] of entries)map.set(key,payload);
  },
 };
 const request={kind:'regenerate',document:model,meshOnly:true};
 const full=await createCadWorkerExecutor({bodyStore:store})(request);
 assert.equal(full.ok,true);
 assert.equal(reads.length,1);
 assert.equal(reads[0].length,2);
 assert.deepEqual(writes,reads);

 const execute=createCadWorkerExecutor({bodyStore:store});
 const early={...request,head:'joined'};
 const restored=await execute(early);
 assert.equal(restored.ok,true);
 assert.deepEqual(restored.results.map(([id])=>id),['joined']);
 assert.deepEqual(reads,[writes[0],[writes[0][0]]]);
 assert.equal(writes.length,1,'the canonical restore needs no write');
 assert.equal((await execute(early)).ok,true);
 assert.equal(reads.length,2,'the live hit needs no read');
 assert.equal(writes.length,1);
});

function displayRequest(width=3, x=0){
 return {kind:'regenerate',head:'b',meshOnly:true,document:{features:[
  {id:'a',type:'box',params:{w:width,h:3,d:3}},
  {id:'b',type:'box',params:{x,w:3,h:3,d:3}},
 ]}};
}

test('unchanged, set-back and undo heads reuse the exact same display mesh',async()=>{
 const execute=createCadWorkerExecutor();
 const run=async(request,calls)=>{
  const reply=await execute(request);
  assert.equal(reply.ok,true);
  assert.equal(execute.cacheStats().mesherCalls,calls);
  return reply.results[0][1].meshData;
 };
 const base=await run(displayRequest(),1);
 assert.deepEqual(await run(displayRequest(),1),base,'unchanged');
 assert.notDeepEqual((await run(displayRequest(3,1),2)).positions,base.positions);
 assert.deepEqual(await run(displayRequest(),2),base,'set back');
 await run(displayRequest(4),3);
 assert.deepEqual(await run(displayRequest(),3),base,'undo');
});

test('changing either tessellation setting misses and repeated settings hit',async()=>{
 const execute=createCadWorkerExecutor(),request=displayRequest();
 await execute(request);
 const finer={...request,meshOptions:{deflection:.12}};
 await execute(finer);
 assert.equal(execute.cacheStats().mesherCalls,2);
 const tighterAngle={...finer,meshOptions:{...finer.meshOptions,angle:.1}};
 const reply=await execute(tighterAngle);
 assert.equal(execute.cacheStats().mesherCalls,3);
 assert.deepEqual((await execute(tighterAngle)).results,reply.results);
 assert.equal(execute.cacheStats().mesherCalls,3);
 await execute(request);
 assert.equal(execute.cacheStats().mesherCalls,4,'only the latest settings are retained per live body');
});

test('re-derived face names on the same native body invalidate the display mesh',async()=>{
 let native;
 const execute=createCadWorkerExecutor({measureMassProperties:body=>{native=body;return {volume:27};}});
 const request=displayRequest();
 const first=await execute({...request,massProperties:true});
 const {topology,meshData}=first.results[0][1];
 const oldName=meshData.faceRanges[0].persistentId,newName='b:face:renamed';
 assert.ok(oldName);
 const expectedTopology=topology.map(item=>item.persistentId===oldName?{...item,persistentId:newName}:item);
 extractBrepTopology(native,{ownerFeatureId:'b',expectedTopology});

 const next=await execute(request);
 const renamed=next.results[0][1].meshData;
 assert.equal(execute.cacheStats().mesherCalls,2);
 assert.deepEqual(renamed.positions,meshData.positions);
 assert.ok(renamed.faceRanges.some(range=>range.persistentId===newName));
 assert.ok(!renamed.faceRanges.some(range=>range.persistentId===oldName));
 assert.deepEqual((await execute(request)).results,next.results);
 assert.equal(execute.cacheStats().mesherCalls,2);
});

test('display meshes evict by most recent use and oversized meshes are skipped',async()=>{
 const probe=createCadWorkerExecutor();
 await probe(displayRequest());
 const boxBytes=probe.cacheStats().displayMeshBytes;
 assert.ok(boxBytes>0);
 for(const cap of [0,boxBytes-1]){
  const execute=createCadWorkerExecutor({displayMeshBytes:cap});
  await execute(displayRequest());
  await execute(displayRequest());
  const stats=execute.cacheStats();
  assert.equal(stats.mesherCalls,2);
  assert.equal(stats.displayMeshBytes,0);
  assert.equal(stats.peakDisplayMeshBytes,0);
 }
 const execute=createCadWorkerExecutor({displayMeshBytes:2*boxBytes});
 const a=displayRequest(),b=displayRequest(3,1),c=displayRequest(3,2);
 for(const request of [a,b,a,c,a])await execute(request);
 assert.equal(execute.cacheStats().mesherCalls,3,'accessing a before c keeps a warm');
 assert.equal(execute.cacheStats().displayMeshBytes,2*boxBytes);
 await execute(b);
 assert.equal(execute.cacheStats().mesherCalls,4,'b was evicted');
 assert.equal(execute.cacheStats().displayMeshBytes,2*boxBytes);
 assert.equal(execute.cacheStats().peakDisplayMeshBytes,2*boxBytes);
});

test('live eviction releases the retained mesh bytes',async()=>{
 const execute=createCadWorkerExecutor();
 const first=displayRequest(),other={...displayRequest(3,1),meshHeads:[]};
 await execute(first);
 const {displayMeshBytes}=execute.cacheStats();
 assert.ok(displayMeshBytes>0);
 for(let run=0;run<8;run++)await execute(other);
 assert.equal(execute.cacheStats().displayMeshBytes,0);
 assert.equal(execute.cacheStats().peakDisplayMeshBytes,displayMeshBytes);
 assert.equal(execute.cacheStats().mesherCalls,1);
 await execute(first);
 assert.equal(execute.cacheStats().mesherCalls,2);
});
