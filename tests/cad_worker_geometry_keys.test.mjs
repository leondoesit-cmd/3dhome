import test from 'node:test';
import assert from 'node:assert/strict';
import {cadWorkerGeometryKeys,cadWorkerRollbackPrefix,createCadWorkerExecutor} from '../js/core/cad_worker_runtime.js';
import {nativeOperationRevisions} from '../js/core/native_operation_revision.js';
import {stableStringify} from '../js/core/dependency_graph.js';

function boxHistory() {
  return {features:Array.from({length:600},(_,index)=>({
    id:'box-'+(index+1),type:'box',params:{w:2,h:3,d:4},
  }))};
}

function rollbackKeys(document,rollbackId) {
  return cadWorkerGeometryKeys(document,cadWorkerRollbackPrefix(document.features,rollbackId));
}

test('rollback to box 10 emits the first 10 full-history keys byte for byte',()=>{
  const document=boxHistory();
  const full=cadWorkerGeometryKeys(document,document.features);
  const keys=rollbackKeys(document,'box-10');
  assert.equal(keys.size,10);
  assert.deepEqual([...keys],[...full].slice(0,10));
});

test('a missing or unknown rollback head emits all 600 keys',()=>{
  const document=boxHistory();
  const full=cadWorkerGeometryKeys(document,document.features);
  assert.equal(full.size,600);
  assert.deepEqual(rollbackKeys(document,undefined),full);
  assert.deepEqual(rollbackKeys(document,'gone'),full);
});

test('worker regeneration skips key serialization past the rollback boundary',async()=>{
  const document=boxHistory();
  const serialized=[];
  // Suppressed boxes exercise worker key generation without building native bodies.
  for(const feature of document.features){
    feature.suppressed=true;
    const probe=feature.params.probe={};
    Object.defineProperty(probe,'toJSON',{value(){serialized.push(feature.id);return {};}});
  }
  const result=await createCadWorkerExecutor()({kind:'regenerate',document,options:{rollbackId:'box-10'}});
  assert.equal(result.ok,true);
  assert.deepEqual(serialized,document.features.slice(0,10).map(feature=>feature.id));
});

test('worker Shell cache tolerates saved attached-frame roundoff but tracks driving edits',()=>{
 const document={sketches:[{id:'stock',points:[{id:1,x:2,y:3}],frame:{origin:{x:0,y:-.5416630433329717,z:-3.302}}}],features:[
  {id:'boss',type:'extrude',params:{sketchId:'stock',profileEntityIds:[1],depth:11.176,frame:{origin:{x:0,y:-.5416630433329717,z:-3.302}}}},
  {id:'shell',type:'shell',inputs:['boss'],params:{thickness:.254}}
 ]};
 const key=d=>cadWorkerGeometryKeys(d,d.features).get('shell'),before=key(document),copy=structuredClone(document);
 for(const frame of [copy.sketches[0].frame,copy.features[0].params.frame]){frame.origin.x=1.3147309878134104e-14;frame.origin.y=-.5416630433329669;}
 assert.equal(key(copy),before,'actual HOUSING saved/resolved frame values');
 copy.features[0].params.frame.origin.y+=1e-8;assert.notEqual(key(copy),before,'material frame change');
 copy.features[0].params.frame=structuredClone(document.features[0].params.frame);
 copy.features[0].params.depth+=5e-13;assert.notEqual(key(copy),before,'nonzero driving depth is not rounded');
 copy.features[0].params.depth=document.features[0].params.depth;
 copy.sketches[0].points[0].x+=5e-13;assert.notEqual(key(copy),before,'nonzero profile point is not rounded');
});

test('Shell cache ignores overwritten loft display snapshots but follows source geometry',()=>{
  const document={sketches:[{id:'front',points:[{id:1,x:0,y:0}],frame:{origin:{z:0}}},{id:'back',points:[{id:2,x:1,y:1}],frame:{origin:{z:-3}}}],features:[
    {id:'loft',type:'loft',params:{sections:[[{z:0}],[{z:-3}]],sectionSegments:[],sketchSources:{kind:'loft',sections:[{sketchId:'front',entityIds:[1]},{sketchId:'back',entityIds:[2]}]}}},
    {id:'shell',type:'shell',inputs:['loft'],params:{thickness:.1}}
  ]};
  const key=d=>cadWorkerGeometryKeys(d,d.features).get('shell'),original=key(document),copy=structuredClone(document);
  copy.features[0].params.sections=[[{z:3}],[{z:6}]];copy.features[0].params.sectionSegments=[{stale:true}];
  assert.equal(key(copy),original,'live display snapshots are overwritten by driving sketches');
  copy.sketches[1].points[0].x=2;assert.notEqual(key(copy),original,'actual source geometry invalidates');
  copy.sketches[1].points[0].x=1;copy.sketches[1].frame.origin.z=-4;assert.notEqual(key(copy),original,'source support frame invalidates');
  copy.sketches[1].frame.origin.z=-3;copy.features[1].params.thickness=.2;assert.notEqual(key(copy),original,'Shell parameters invalidate');
});

test('appending or selecting an unrelated active sketch retains named extrusion and Shell prefixes',()=>{
  const source={id:'stock',points:[{id:1,x:0,y:0}],entities:[]};
  const document={sketches:[source],sketch:source,features:[
    {id:'boss',type:'extrude',params:{sketchId:'stock',profileEntityIds:[1]}},
    {id:'shell',type:'shell',inputs:['boss'],params:{thickness:.1}}
  ]};
  const keys=d=>cadWorkerGeometryKeys(d,d.features),before=keys(document);
  const edited=structuredClone(document);
  edited.sketch={id:'thread-profile',points:[{id:2,x:5,y:7}],entities:[]};edited.sketches.push(edited.sketch);
  for(const id of ['boss','shell'])assert.equal(keys(edited).get(id),before.get(id));
  edited.sketches[0].points[0].x=1;
  for(const id of ['boss','shell'])assert.notEqual(keys(edited).get(id),before.get(id));
});

test('rollback keys retain equations driven by a parameter-linked later sketch and its references', () => {
  const driver = {id:'driver', constraints:[{name:'LaterWidth', type:'distance', parameter:'a'}]};
  const document = {
    parameters:{a:{value:2}, b:{value:3}},
    references:[{id:'support', offset:4}],
    sketches:[{id:'profile', support:'support', constraints:[{expr:'LaterWidth'}, {parameter:'a'}, {parameter:'b'}]}, driver],
    features:[
      {id:'extrusion', type:'extrude', params:{sketchId:'profile', profileEntityIds:[1]}},
      {id:'later-extrusion', type:'extrude', params:{sketchId:'driver', profileEntityIds:[1]}},
    ],
  };
  const key = () => {
    const keys = rollbackKeys(document,'extrusion');
    const rolledBack = keys.get('extrusion');
    assert.equal(keys.size,1);
    assert.equal(rolledBack,cadWorkerGeometryKeys(document,document.features).get('extrusion'));
    return JSON.parse(rolledBack);
  };
  const first = key();
  assert.equal(first.equationDimensions.LaterWidth.value,2);
  assert.deepEqual(first.references,document.references);
  driver.constraints[0].parameter = 'b';
  const edited = key();
  assert.deepEqual(edited.parameters, first.parameters);
  assert.equal(edited.equationDimensions.LaterWidth.value,3);
});

test('legacy active and first-sketch fallback geometry remain native cache dependencies',()=>{
  for(const hasActive of [true,false]){
    const source={id:'legacy',points:[{id:1,x:0,y:0}],entities:[]};
    const document={sketches:[source],features:[{id:'boss',type:'extrude',params:{profileEntityIds:[1]}}]};
    if(hasActive)document.sketch=source;
    const key=d=>cadWorkerGeometryKeys(d,d.features).get('boss'),before=key(document);
    const edited=structuredClone(document);
    if(hasActive)edited.sketch.points[0].x=3;else edited.sketches[0].points[0].x=3;
    assert.notEqual(key(edited),before);
  }
});

test('assembled cache prefixes equal full canonical serialization of every reachable input',()=>{
  const stock={id:'stock',points:[{id:1,x:.12345678912345678,y:0}],support:{reference:'support'},frame:{origin:{x:0,y:0,z:2}}};
  const unused={id:'unused',points:[{id:2,x:99,y:99}]};
  const document={sketches:[unused,stock],references:[{id:'support',offset:2}],referenceGeometry:[{id:'guide',ownerFeatureId:'boss',points:[{x:1,y:2,z:3}]}],
    localFrame:{origin:{x:0,y:0,z:0}},attachments:{support:'support'},parameters:{depth:{value:3}},variables:{wall:.1},features:[
      {id:'boss',type:'extrude',params:{sketchId:'stock',profileEntityIds:[1],depth:'$depth'}},
      {id:'shell',type:'shell',inputs:['boss'],params:{thickness:.1}},
    ]};
  // The extrude reads $depth, so the parameter (and its override) is in both keys.
  const options={parameterOverrides:{depth:4}};
  const keys=cadWorkerGeometryKeys(document,document.features,options);
  for(const [index,feature] of document.features.entries()) {
    const features=document.features.slice(0,index+1).map(({id,type,params,inputs,references,suppressed})=>({
      id,type,params,inputs,references,suppressed,kernelRevision:nativeOperationRevisions[type],
    }));
    const expected=stableStringify({features,sketches:[stock],references:document.references,referenceGeometry:document.referenceGeometry,
      localFrame:document.localFrame,attachments:document.attachments,parameters:document.parameters,variables:document.variables,parameterOverrides:options.parameterOverrides});
    assert.equal(keys.get(feature.id),expected);
  }
  const before=keys.get('shell');
  for(const mutate of [d=>d.attachments.support='other',d=>d.parameters.depth.value=5,d=>d.variables.wall=.2,
    d=>d.references[0].offset=3,d=>d.referenceGeometry[0].points[0].x=2,d=>d.localFrame.origin.z=1,
    d=>d.features[0].suppressed=true,d=>d.features[1].inputs=[],d=>d.sketches[1].points[0].x+=5e-13]) {
    const changed=structuredClone(document);mutate(changed);
    assert.notEqual(cadWorkerGeometryKeys(changed,changed.features,options).get('shell'),before);
  }
  document.sketches[0].points[0].x=100;
  assert.equal(cadWorkerGeometryKeys(document,document.features,options).get('shell'),before,'unreachable geometry cannot expire a body');
});

test('prefix construction serializes each feature payload once without changing key order',()=>{
  let visits=0;
  const features=Array.from({length:80},(_,index)=>({id:'feature-'+index,type:'box',params:{geometry:{toJSON(){visits++;return {w:index+1,h:2,d:3};}}}}));
  const keys=cadWorkerGeometryKeys({},features);
  assert.equal(visits,features.length);
  const final=JSON.parse(keys.get('feature-79'));
  assert.equal(final.features.length,80);assert.equal(final.features[79].params.geometry.w,80);
});

test('native operation revisions invalidate changed algorithms only from their feature onward',()=>{
 const features=[{id:'shell',type:'shell',params:{}},{id:'blend',type:'fillet',inputs:['shell'],params:{radius:.6}},{id:'web',type:'rib',inputs:['blend'],params:{draftAngle:1}}];
 const keys=cadWorkerGeometryKeys({},features);
 assert.equal(JSON.parse(keys.get('shell')).features.at(-1).kernelRevision,nativeOperationRevisions.shell);
 assert.ok(keys.get('blend').includes(nativeOperationRevisions.shell));
 assert.ok(keys.get('blend').includes('supported-corner-repair-3'));
 assert.ok(keys.get('web').includes('supported-corner-repair-3'));
 // a rib algorithm bump (parallel-draft-1 -> parallel-section-delta-2) expires its own key
 assert.ok(keys.get('web').includes(nativeOperationRevisions.rib));
 assert.equal(keys.get('web').includes('parallel-draft-1'),false,'a superseded rib revision cannot keep its cache');
});

test('canonical union transport preserves serialized union keys but invalidates changed downstream corner fillings',()=>{
 const features=[{id:'base',type:'box',params:{w:2}},{id:'joined',type:'union',inputs:['base','base'],params:{}},{id:'blend',type:'fillet',inputs:['joined'],params:{radius:.1}}];
 const keys=cadWorkerGeometryKeys({},features);
 assert.equal(keys.get('base').includes('kernelRevision'),false);
 assert.equal(keys.get('joined').includes('kernelRevision'),false,'existing serialized unions already have the canonical representation');
 assert.ok(keys.get('blend').includes('supported-corner-repair-3'),'only the changed consumer result must expire');
 assert.equal(keys.get('blend').includes('supported-corner-repair-2'),false);
});

test('helical cutter revision expires its worker prefix while retaining the original additive sweep',()=>{
 const features=[{id:'hook',type:'sweep',params:{operation:'add',helixId:''}},{id:'cutter',type:'sweep',params:{operation:'subtract',helixId:'path'},inputs:[]},{id:'cut',type:'subtract',params:{},inputs:['hook','cutter']}];
 const keys=cadWorkerGeometryKeys({},features);assert.equal(keys.get('hook').includes('contained-helical-sweep-cut-1'),false);
 assert.ok(keys.get('cutter').includes('contained-helical-sweep-cut-1'));assert.ok(keys.get('cut').includes('contained-helical-sweep-cut-1'));
 const ordinary=cadWorkerGeometryKeys({},[{id:'cutter',type:'sweep',params:{operation:'subtract'}}]);assert.equal(ordinary.get('cutter').includes('contained-helical-sweep-cut-1'),false);
});

test('a parameter read only by a late feature leaves earlier keys alone; a sketch-driven one stays in every key',()=>{
  const document={sketches:[{id:'s',constraints:[{id:'c1',name:'width',parameter:'plateW'},{id:'c2',name:'gap',expr:'pitch*2'}]}],
    parameters:{plateW:{value:40},pitch:{value:5},holeR:{value:3},boreR:{value:1,expression:'holeR/3'},d:{value:2},'odd name':{value:1}},
    features:[
      {id:'plate',type:'box',params:{w:4,h:3,d:2},inputs:[]},
      {id:'hole',type:'cylinder',params:{r:'$boreR',h:20,axis:'z'},inputs:[]},
      {id:'cut',type:'subtract',params:{},inputs:['plate','hole']},
    ]};
  const keys=d=>cadWorkerGeometryKeys(d,d.features);
  const before=keys(document);
  const used=id=>Object.keys(JSON.parse(before.get(id)).parameters).sort();
  // plate's own fields (w, h, d) are object keys, not reads: parameter "d" is not pulled in.
  assert.deepEqual(used('plate'),['odd name','pitch','plateW'],'sketch-driven and non-identifier parameters are global');
  assert.deepEqual(used('hole'),['boreR','holeR','odd name','pitch','plateW'],'$boreR and, through its expression, holeR');
  const edit=(mutate)=>{const copy=structuredClone(document);mutate(copy);return keys(copy);};
  const late=edit(d=>d.parameters.holeR.value=4);
  assert.equal(late.get('plate'),before.get('plate'),'editing a late-only parameter keeps the earlier key');
  assert.notEqual(late.get('hole'),before.get('hole'),'the reader of boreR (= holeR/3) misses');
  assert.notEqual(late.get('cut'),before.get('cut'),'and so does everything after it');
  for(const mutate of [d=>d.parameters.plateW.value=41,d=>d.parameters.pitch.value=6,d=>d.parameters['odd name'].value=2]){
    assert.notEqual(edit(mutate).get('plate'),before.get('plate'),'global parameters still expire every key');
  }
  assert.equal(edit(d=>d.parameters.d.value=9).get('cut'),before.get('cut'),'an unread parameter expires nothing');
});

test('parameter overrides are scoped like the parameters they override',()=>{
  const document={parameters:{a:{value:1},b:{value:2}},features:[
    {id:'first',type:'box',params:{w:'$a',h:1,d:1},inputs:[]},
    {id:'second',type:'box',params:{w:'$b',h:1,d:1},inputs:[]},
  ]};
  const key=(overrides,id)=>cadWorkerGeometryKeys(document,document.features,{parameterOverrides:overrides}).get(id);
  assert.equal(key({b:5},'first'),key({b:6},'first'),'an override of a later parameter keeps the first key');
  assert.notEqual(key({b:5},'second'),key({b:6},'second'));
  assert.notEqual(key({a:5},'first'),key({a:6},'first'));
});

test('a parameter named in a reference or a hebrew-named parameter is still tracked',()=>{
  const document={references:[{id:'plane',offset:'$רוחב'}],parameters:{'רוחב':{value:3}},features:[
    {id:'boss',type:'box',params:{w:1,h:1,d:1,plane:'plane'},inputs:[]},
  ]};
  const before=cadWorkerGeometryKeys(document,document.features).get('boss');
  const copy=structuredClone(document);copy.parameters['רוחב'].value=4;
  assert.notEqual(cadWorkerGeometryKeys(copy,copy.features).get('boss'),before);
});
