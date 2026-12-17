import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {captureExactTopology,verifiedExactTopology,verifiedFinalTopology} from '../js/core/exact_topology_cache.js';
import {createPartDocument,createSketchDefinition,createFeatureDefinition} from '../js/core/parametric_document.js';
import {compileKernelFeatureTree} from '../js/core/kernel_feature_adapter.js';
import {createFrameResolver} from '../js/cad_mate_model.js';

function boxHistory(count) {
 const document={
  parameters:{width:4},
  variables:{clearance:.25},
  sketches:[{id:'source',points:[{id:'p',x:1,y:0}],entities:[],constraints:[{id:'width',name:'Width',value:4}]}]
 };
 const features=Array.from({length:count},(_,index)=>({
  id:`box-${index+1}`,type:'box',params:{w:4,h:3,d:2,x:index*5},inputs:[],
  ...(index===count/4?{references:{sketches:['source']}}:{})
 }));
 const run={results:new Map(features.map(({id})=>[id,{shape:{},topology:[{persistentId:id+':face',kind:'face'}]}]))};
 return {document,features,run};
}

// SHA-256 of the signature arrays captured by the eager verifier's implementation.
const legacyStampHashes={
 100:'cdc2bbec39f0155659339a0955e080e9516bda0b6ec71615a5a9762bae61082a',
 300:'fbeca2eb4e64c71e42f787f20cca55f257328730e27f63bc9e1a8e22cbe1f9e1',
};

for(const count of [100,300]){
 test(`a ${count}-box history stamps only cached prefixes and preserves legacy topology`,()=>{
  const {document,features,run}=boxHistory(count);
  const full=captureExactTopology(document,features,run);
  const signatures=Object.values(full).map(entry=>entry.signature);
  assert.equal(createHash('sha256').update(JSON.stringify(signatures)).digest('hex'),legacyStampHashes[count]);
  const last=features.at(-1);
  const oneLate={[last.id]:full[last.id]};

  // Each live prefix is serialized with parameters once. Saved signatures
  // contain plain JSON and cannot call this hook when they are normalized.
  const {parameters}=document;
  let stamps=0;
  document.parameters={toJSON(){stamps++;return parameters;}};
  function verify(cache, expectedFeatures, expectedStamps, label){
   document.exactTopologyCache=cache;
   stamps=0;
   assert.deepEqual(verifiedExactTopology(document,features),new Map(expectedFeatures.map(({id})=>[id,full[id].topology])),label);
   assert.equal(stamps,expectedStamps,label);
  }

  verify(undefined,[],0,'missing cache');
  verify({},[],0,'empty cache');
  verify(oneLate,[last],1,'one late entry');
  verify(full,features,count,'full cache');

  const point=document.sketches[0].points[0];
  point.x=2;
  verify(oneLate,[],1,'one late entry after an upstream sketch edit');
  verify(full,features.slice(0,count/4),count,'full cache after an upstream sketch edit');
  point.x=1;

  features[count/2].suppressed=true;
  verify(oneLate,[],1,'one late entry after suppressing an upstream feature');
  verify(full,features.slice(0,count/2),count,'full cache after suppressing an upstream feature');
 });
}

test('verified topology survives appended features but expires when its inputs change',()=>{
 const document={parameters:{},sketches:[{id:'s',points:[{id:'p',x:0,y:0}],entities:[],constraints:[]}]};
 const features=[{id:'a',type:'extrude',params:{sketchId:'s',depth:10},inputs:[]}];
 const run={results:new Map([['a',{shape:{},topology:[{persistentId:'a:generated',kind:'edge'}]}]])};
 document.exactTopologyCache=captureExactTopology(document,features,run);
 assert.equal(verifiedExactTopology(document,features).size,1);
 features.push({id:'b',type:'fillet',params:{radius:1},inputs:['a']});
 assert.equal(verifiedExactTopology(document,features).size,1);
 document.sketches.push({id:'unused',points:[]});
 assert.equal(verifiedExactTopology(document,features).size,1);
 document.sketches[0].points[0].x=2;
 assert.equal(verifiedExactTopology(document,features).size,0);
 document.sketches[0].points[0].x=0;
 features[0].params.depth=20;
 assert.equal(verifiedExactTopology(document,features).size,0);
 features[0].params.depth=10;
 document.sketches[0].constraints.push({id:'driving',type:'distance',value:2});
 assert.equal(verifiedExactTopology(document,features).size,0);
});

test('topology-only worker results verify against their inputs without a mesh proof',()=>{
 const {document,features}=boxHistory(1);
 const [{id}]=features;
 const topology=[{persistentId:id+':face',kind:'face'}];
 const capture=result=>captureExactTopology(document,features,{results:new Map([[id,result]])});
 const topologyOnly={topologyOnly:true,topology};
 assert.deepEqual(capture({topology}),{});
 document.exactTopologyCache=capture(topologyOnly);
 assert.deepEqual(verifiedExactTopology(document,features).get(id),topology);
 assert.deepEqual(capture({...topologyOnly,invalid:'kernel rejected'}),{});
 assert.deepEqual(capture({...topologyOnly,approximate:'stand-in'}),{});
 features[0].params.w+=1;
 assert.equal(verifiedExactTopology(document,features).size,0);
});

test('assembly faces come only from verified surviving results and expire when geometry changes',()=>{
 const document={parameters:{},sketches:[]};
 const features=[{id:'sweep',type:'sweep',params:{radius:1},inputs:[]},{id:'thread',type:'thread',params:{mode:'modeled',pitch:.1},inputs:['sweep']}];
 document.exactTopologyCache=captureExactTopology(document,features,{results:new Map([
  ['sweep',{shape:{},topology:[{persistentId:'sweep:old-face',kind:'face'}]}],
  ['thread',{shape:{},topology:[{persistentId:'thread:loop-torus',kind:'face'}]}]
 ])});
 assert.deepEqual(verifiedFinalTopology(document,features).map(entry=>entry.persistentId),['thread:loop-torus']);
 features[0].params.radius=2;
 assert.deepEqual(verifiedFinalTopology(document,features),[]);
 features[0].params.radius=1;
 features[1].suppressed=true;
 assert.deepEqual(verifiedFinalTopology(document,features).map(entry=>entry.persistentId),['sweep:old-face']);
});

test('an assembly resolver uses saved exact faces before display meshes exist and refuses expired captured frames',()=>{
 const document=createPartDocument({id:'part:cached-component'});
 createSketchDefinition(document,{id:'s',referenceId:'plane:front',points:[{id:'c',x:0,y:0}],entities:[{id:'circle',type:'circle',c:'c',r:1}]});
 const feature=createFeatureDefinition(document,'extrude',{id:'boss',references:{sketches:['s'],features:[],topology:[],references:[]},params:{depth:1,profileEntityIds:['circle']}});
 const compiled=compileKernelFeatureTree(document);assert.equal(compiled.ok,true);
 const descriptor={surface:'plane',origin:{x:0,y:0,z:1},normal:{x:0,y:0,z:1}};
 document.exactTopologyCache=captureExactTopology(document,compiled.features,{results:new Map([['boss',{shape:{},topology:[{persistentId:'boss:end',kind:'face',descriptor}]}]])});
 const component={id:'component',def:document,transform:{x:0,y:0,z:0}};
 const reference={componentId:'component',persistentId:'boss:end',kind:'face',frameSpace:'component',frame:structuredClone(descriptor)};
 const sink={issues:[],rebindings:[]};
 // A display projection is irrelevant to face stamp validation. It may be
 // enormous or contain a live renderer handle that cannot be cloned.
 document.parts=[{meshData:{toJSON(){throw new Error('Viewport projection must not be cloned for mate resolution');}}}];
 assert.equal(createFrameResolver(sink)(reference,component,'mate',true).origin.z,1);
 feature.params.depth=2;
 assert.equal(createFrameResolver(sink)(reference,component,'mate',true),null);
 assert.equal(sink.issues.at(-1).code,'missing-topology');
});

test('renaming a driving dimension keeps exact loft topology available to live rebuild',()=>{
 const document={parameters:{},sketches:[{id:'section',points:[{id:'centre',x:0,y:0}],entities:[],constraints:[{id:'diameter',type:'diameter',name:'OldName',value:1.27}]}]};
 const features=[{id:'loft',type:'loft',params:{},inputs:[],references:{sketches:['section']}}];
 const run={results:new Map([['loft',{shape:{},topology:[{persistentId:'loft:top-face',kind:'face'}]}]])};
 document.exactTopologyCache=captureExactTopology(document,features,run);
 document.sketches[0].constraints[0].name='BaseWidth';
 assert.equal(verifiedExactTopology(document,features).get('loft')?.[0].persistentId,'loft:top-face');
 document.sketches[0].constraints[0].value=1.5;
 assert.equal(verifiedExactTopology(document,features).size,0);
});

test('derived loft display sections do not expire exact faces but source frames and points do',()=>{
 const document={parameters:{},sketches:[{id:'source',points:[{id:'p',x:0,y:0}],entities:[],constraints:[],frame:{origin:{x:0,y:0,z:-3.302}}}]};
 const features=[{id:'loft',type:'loft',params:{sketchSources:{kind:'loft',sections:[{sketchId:'source'}]},sections:[[{x:0,y:0,z:-3.302}]]},inputs:[]}];
 document.exactTopologyCache=captureExactTopology(document,features,{results:new Map([['loft',{shape:{},topology:[{persistentId:'loft:end',kind:'face'}]}]])});
 features[0].params.sections=[[{x:0,y:0,z:3.302}]];
 assert.equal(verifiedExactTopology(document,features).get('loft')?.[0].persistentId,'loft:end');
 document.sketches[0].frame.origin.z=-4;
 assert.equal(verifiedExactTopology(document,features).size,0);
 document.sketches[0].frame.origin.z=-3.302;
 document.sketches[0].points[0].x=1;
 assert.equal(verifiedExactTopology(document,features).size,0);
});

test('verified topology survives JSON round trip of shared frame vectors',()=>{
 const origin={x:0,y:0,z:2};
 const document={parameters:{},sketches:[{id:'s',points:[],entities:[],constraints:[],frame:{origin},support:{descriptor:{origin}}}]};
 const features=[{id:'boss',type:'extrude',params:{sketchId:'s',depth:1},inputs:[]}];
 document.exactTopologyCache=captureExactTopology(document,features,{results:new Map([['boss',{shape:{},topology:[{persistentId:'boss:end',kind:'face'}]}]])});
 const saved=JSON.parse(JSON.stringify(document));
 assert.equal(verifiedExactTopology(saved,features).size,1);
 saved.sketches[0].frame.origin.z=3;
 assert.equal(verifiedExactTopology(saved,features).size,0);
});

test('saved source-backed loft stamps normalize derived snapshots and origin round-off only',()=>{
 const document={parameters:{},sketches:[{id:'s',points:[{id:'p',x:0,y:0}],entities:[],constraints:[],frame:{origin:{x:0,y:0,z:3.302}}}]};
 const features=[{id:'loft',type:'loft',params:{sketchSources:{kind:'loft',sections:[{sketchId:'s'}]},sections:[[1]],sectionSegments:[[2]]},inputs:[]}];
 document.exactTopologyCache=captureExactTopology(document,features,{results:new Map([['loft',{shape:{},topology:[{persistentId:'loft:end',kind:'face'}]}]])});
 const old=JSON.parse(document.exactTopologyCache.loft.signature);
 old.features[0].params.sections=[[100]];old.features[0].params.sectionSegments=[[200]];
 old.sketches[0].frame.origin.x=1.7763568394002505e-15;
 document.exactTopologyCache.loft.signature=JSON.stringify(old);
 assert.equal(verifiedExactTopology(document,features).size,1);
 document.sketches[0].frame.origin.x=1e-8;
 assert.equal(verifiedExactTopology(document,features).size,0);
 document.sketches[0].frame.origin.x=0;
 document.sketches[0].points[0].x=.01;
 assert.equal(verifiedExactTopology(document,features).size,0);
 document.sketches[0].points[0].x=0;
 old.sketches[0].frame.origin='[circular]';document.exactTopologyCache.loft.signature=JSON.stringify(old);
 assert.equal(verifiedExactTopology(document,features).size,0);
});

test('nonzero attached-frame round-off preserves exact topology without masking driving edits',()=>{
 const document={parameters:{},sketches:[]};
 const features=[{id:'battery',type:'extrude',params:{depth:11.176,frame:{origin:{x:0,y:-.5416630433329717,z:-3.302},u:{x:1,y:0,z:0}}},inputs:[]}];
 document.exactTopologyCache=captureExactTopology(document,features,{results:new Map([['battery',{shape:{},topology:[{persistentId:'battery:end',kind:'face'}]}]])});
 features[0].params.frame.origin.y=-.5416630433329669;
 assert.equal(verifiedExactTopology(document,features).size,1);
 features[0].params.frame.origin.y+=1e-8;
 assert.equal(verifiedExactTopology(document,features).size,0);
 features[0].params.frame.origin.y=-.5416630433329717;
 features[0].params.depth+=5e-13;
 assert.equal(verifiedExactTopology(document,features).size,0,'driving depth remains exact in the stamp');
});

test('a requested-head capture retains verified upstream faces and drops changed prefixes',()=>{
 const document={parameters:{},sketches:[]};
 const features=[{id:'revolve',type:'revolve',params:{angle:360},inputs:[]}];
 const exact=(id)=>({shape:{},topology:[{persistentId:id+':face',kind:'face'}]});
 document.exactTopologyCache=captureExactTopology(document,features,{results:new Map([['revolve',exact('revolve')]])});
 features.push({id:'shell',type:'shell',params:{thickness:.1524},inputs:['revolve']});
 document.exactTopologyCache=captureExactTopology(document,features,{results:new Map([['shell',exact('shell')]])});
 assert.deepEqual([...verifiedExactTopology(document,features).keys()],['revolve','shell']);
 features.push({id:'fillet',type:'fillet',params:{radius:.0762},inputs:['shell']});
 assert.equal(verifiedExactTopology(document,features).size,2);
 const failed=captureExactTopology(document,features,{results:new Map([['shell',{...exact('shell'),invalid:'kernel rejected'}]])});
 assert.deepEqual(Object.keys(failed),['revolve'],'an explicit failed result replaces any prior successful stamp');
 features[0].params.angle=270;
 document.exactTopologyCache=captureExactTopology(document,features,{results:new Map([['fillet',exact('fillet')]])});
 assert.deepEqual([...verifiedExactTopology(document,features).keys()],['fillet']);
});

test('a zero attached-face offset stamp matches documents saved before supportOffset existed',()=>{
 const document={parameters:{},sketches:[{id:'s',points:[],entities:[],constraints:[]}]};
 const legacy=[{id:'a',type:'extrude',params:{sketchId:'s',depth:10},inputs:[]}];
 document.exactTopologyCache=captureExactTopology(document,legacy,{results:new Map([['a',{shape:{},topology:[{persistentId:'a:end',kind:'face'}]}]])});
 const current=[{id:'a',type:'extrude',params:{sketchId:'s',depth:10,supportOffset:0},inputs:[]}];
 assert.equal(verifiedExactTopology(document,current).size,1,'explicit zero offset is the same geometry');
 current[0].params.supportOffset=.1;
 assert.equal(verifiedExactTopology(document,current).size,0,'a real offset still expires the stamp');
});

test('a Hole tool stamped holeOffsetNormal matches Holes saved before the flag existed unless it moves the cut',()=>{
 const document={parameters:{},sketches:[{id:'s',points:[],entities:[],constraints:[]}]};
 const tool=params=>[{id:'h:tool',type:'holeTool',params:{sketchId:'s',diameter:.5,from:0,to:-1,...params},inputs:[]}];
 for(const legacy of [{},{direction:'reverse'},{baseOffset:1},{baseOffset:1,direction:'forward'}]){
  document.exactTopologyCache=captureExactTopology(document,tool(legacy),{results:new Map([['h:tool',{shape:{},topology:[{persistentId:'h:tool:face',kind:'face'}]}]])});
  assert.equal(verifiedExactTopology(document,tool({...legacy,holeOffsetNormal:true})).size,1,JSON.stringify(legacy)+' is the same geometry');
 }
 // A reversed cut off a support face now starts on the other side of it.
 document.exactTopologyCache=captureExactTopology(document,tool({baseOffset:1,direction:'reverse'}),{results:new Map([['h:tool',{shape:{},topology:[{persistentId:'h:tool:face',kind:'face'}]}]])});
 assert.equal(verifiedExactTopology(document,tool({baseOffset:1,direction:'reverse',holeOffsetNormal:true})).size,0,'a moved Hole still expires the stamp');
});

test('old native implementation topology is rejected while unchanged upstream remains verified',()=>{
 const document={sketches:[]},features=[{id:'shell',type:'shell',params:{}},{id:'blend',type:'fillet',params:{radius:.6},inputs:['shell']}];
 const run={results:new Map(features.map(f=>[f.id,{shape:{},topology:[{persistentId:f.id+':face',kind:'face'}]}]))};
 document.exactTopologyCache=captureExactTopology(document,features,run);
 assert.equal(verifiedExactTopology(document,features).size,2);
 const legacy=JSON.parse(document.exactTopologyCache.blend.signature);legacy.features.forEach(f=>delete f.kernelRevision);
 document.exactTopologyCache.blend.signature=JSON.stringify(legacy);
 const verified=verifiedExactTopology(document,features);assert.equal(verified.has('shell'),true);assert.equal(verified.has('blend'),false);
});

test('old whole-spine helical cutter topology expires without invalidating its upstream additive sweep',()=>{
 const document={sketches:[]},features=[{id:'hook',type:'sweep',params:{operation:'add'}},{id:'cutter',type:'sweep',params:{operation:'subtract',helixId:'path'}},{id:'cut',type:'subtract',params:{},inputs:['hook','cutter']}];
 document.exactTopologyCache=captureExactTopology(document,features,{results:new Map(features.map(f=>[f.id,{shape:{},topology:[{persistentId:f.id+':face',kind:'face'}]}]))});
 assert.equal(verifiedExactTopology(document,features).size,3);
 for(const id of ['cutter','cut']){const legacy=JSON.parse(document.exactTopologyCache[id].signature);legacy.features.forEach(f=>delete f.kernelRevision);document.exactTopologyCache[id].signature=JSON.stringify(legacy);}
 const current=verifiedExactTopology(document,features);assert.equal(current.has('hook'),true);assert.equal(current.has('cutter'),false);assert.equal(current.has('cut'),false);
});
