import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from '../vendor/three/three.core.js';
import { modelerFunctionTexts } from './helpers/modeler_source.mjs';
import {sourceFunctionText} from './helpers/source_function.mjs';
import {stableStringify} from '../js/core/dependency_graph.js';
import {meshSmoothFaces} from '../js/core/mesh_projection.js';
import {createFrameResolver} from '../js/cad_mate_model.js';
import {createCadWorkerExecutor,cadWorkerGeometryKeys} from '../js/core/cad_worker_runtime.js';
import {cadWorkerTransferList,cadWorkerWireResult} from '../js/cad_worker.js';
import {captureExactTopology,verifiedExactTopology} from '../js/core/exact_topology_cache.js';
import {importStep} from '../js/cad_kernel.js';
import {insertHistoryEntry} from '../js/core/parametric_document.js';
import {draftHasContent} from '../js/modeler_draft.js';
import { createHistory } from '../js/edit_history.js';

const [importStepDocumentSource] = modelerFunctionTexts(['importStepDocument']);

test('dependency signatures compare values across shared object and array references', () => {
  const a = {x: 1}, b = {x: 2}, list = [a, b];
  assert.notEqual(stableStringify([a,b,a]), stableStringify([a,b,b]));
  assert.equal(stableStringify([list,list]), JSON.stringify([list,list]));
  list.push(list);
  assert.equal(JSON.parse(stableStringify(list))[2], '[circular]');
});

test('a translated cylindrical mesh face is centered between its two axial limits', () => {
  const positions = [];
  const point = (i,y) => [3+Math.cos(i*Math.PI/12), y, 4+Math.sin(i*Math.PI/12)];
  for(let i=0;i<24;i++) positions.push(...point(i,21),...point(i+1,21),...point(i+1,25),
    ...point(i,21),...point(i+1,25),...point(i,25));
  const face = meshSmoothFaces({positions}).faces[0].descriptor;
  assert.equal(face.surface, 'cylinder');
  assert.ok(Math.hypot(face.origin.x-3,face.origin.y-23,face.origin.z-4)<1e-7);
  assert.ok(Math.abs(face.along.min+2)<1e-7 && Math.abs(face.along.max-2)<1e-7);
});

test('an exported fixture light points down its local -Z toward the authored world target', () => {
  const src=readFileSync(new URL('../js/blender_export.js',import.meta.url),'utf8');
  const body=['cloneSubtree','convertLight','isBounceLight','isExportable'].map(name=>sourceFunctionText(src,name)).join('\n');
  const clone=Function('THREE', body+'; return cloneSubtree')(THREE);
  const fixture=new THREE.Group(), light=new THREE.SpotLight(), targetGroup=new THREE.Group();
  fixture.rotation.set(.6,.2,-.3); fixture.position.set(10,3,-4);fixture.scale.set(1,1.4,.8);
  light.position.set(1,2,3);fixture.add(light,targetGroup);
  targetGroup.rotation.x=.75;targetGroup.add(light.target);light.target.position.set(-2,4,3);
  const wanted=light.target.getWorldPosition(new THREE.Vector3()).sub(light.getWorldPosition(new THREE.Vector3())).normalize();
  const ctx={opts:{lights:true},lightTargets:new WeakSet([light.target]),k:.01,name:name=>name,stats:{lights:0,skipped:0}};
  const exported=clone(fixture,ctx,'fixture'), lamp=exported.children[0];
  const aim=lamp.target.getWorldPosition(new THREE.Vector3()).sub(lamp.getWorldPosition(new THREE.Vector3())).normalize();
  assert.ok(aim.distanceTo(wanted)<1e-10);
  assert.equal(lamp.target.parent,lamp);
  assert.deepEqual(lamp.target.position.toArray(),[0,0,-1]);
  assert.equal(exported.children[1].children.length,0);
});

test('invalid STEP data is rejected by the reader', async () => {
  await assert.rejects(importStep(new TextEncoder().encode('not a STEP file')), /STEP reader/);
});

for (const [name, content, dirty=false, assembly=false, success=true, invalidHistory=false] of [
  ['STEP opens as a component in an empty assembly', {parts:[{id:'original'}]}, false, true],
  ['rejected STEP regeneration preserves the open definition and native run', {parts:[{id:'original'}]}, false, false, false],
  ['rejected STEP history compilation preserves the definition, run and Undo stack', {parts:[{id:'original'}]}, false, false, false, true],
  ['STEP merges an unfinished sketch', {parts:[], sketches:[{entities:[{id:'line'}]}]}],
  ['STEP retains suppressed history', {parts:[{id:'original',suppressed:true}], features:[{id:'f0',suppressed:true}]}],
  ['STEP retains dirty document settings', {parts:[],context:{units:{length:'in'}}}, true],
  ['STEP replaces an empty document', {parts:[]}],
]) test(name,async () => {
  const def={key:'old',metadata:{authoringSystem:'parametric-v1'},features:[],history:[],...content};
  const oldRun={id:'old-run'}, failedRun={ok:false,issues:[]};
  const E={docType:assembly ? 'assembly' : 'part',assembly:assembly ? {components:[]} : null,def,brepRun:oldRun}, released=[], messages=[];
  const run = success ? {ok:true,finalShape:{},results:new Map([['f-suffix',{}]])} : failedRun;
  const merge = draftHasContent({def,dirty:{part:dirty}});
  const H = createHistory({
    get:()=>JSON.stringify(E.def), set:s=>{ E.def=JSON.parse(s); }
  }).seed();
  H.push('earlier edit');
  def.name='Before import';
  const before=structuredClone(def), depth=H.length();
  let change;
  const input={files:[{name:'example.step',arrayBuffer:async()=>new ArrayBuffer(2)}],
    addEventListener:(_,fn)=>{change=fn;},click(){}};
  const deps={E, insertHistoryEntry, document:{createElement:()=>input},documentOwnership:()=>({}),flash:text=>messages.push(text),
    t:key=>key,root:{querySelector:()=>null},detectStepLengthUnit:()=>'mm',stepUnitCorrection:()=>1,
    importStep:async()=>({topology:[]}),extractBrepTopology(){},shapeToMeshData:async()=>({}),
    draftHasContent, documentDirty:()=>dirty,
    cloneData:structuredClone, normalizeImportedGeometry:()=>({recognition:'box'}),
    createImportedDefinition:source=>({key:'imported',name:'example',metadata:{import:{}},parts:[{id:'p',featureId:'f',meshData:{topology:[]}}],features:[{id:'f',type:source.recognition || 'import',params:{}}]}),
    transformBrep:async()=>({}),disposeBrep(){},activeParts:d=>d.parts,uid:()=>'suffix',inferAuthoringMode:()=>'hybrid',
    modelParameterOverrides:()=>({}),compileKernelFeatureTree:document=>invalidHistory
      ? {ok:false,issues:[{severity:'error',message:'invalid history'}]}
      : {ok:true,document,features:document.features},
    synchronizeExtrusionProjections(){},captureExactTopology(){},publishExactBodies(){},
    normalizeDef(){},rebuildFeatureTreeFromDocument(){},regenerateFeatures: async candidate=>{
      if (!assembly && merge) {
        assert.deepEqual(candidate.parts.slice(0,-1),def.parts);
        assert.deepEqual(candidate.features.slice(0,-1),def.features);
        assert.deepEqual(candidate.sketches,def.sketches || []);
        assert.deepEqual(candidate.context,def.context);
        assert.equal(candidate.parts.at(-1).id,'p-suffix');
      }
      return run;
    },releaseExactRun(){released.push(oldRun);},releaseRegeneration:run=>released.push(run),
    H,pushUndo:label=>H.push(label),partHistoryMarker:{},scheduleModelerDraft(){},
    syncHead(){},refreshAll(){},setMode(){},fitPreview(){},exactRunStamp(){},tf:key=>key,sizeInMillimetres(){},
    documentStillOwned:()=>true,
    insertAssemblyComponent:(key,part)=>E.assembly.components.push({key,part}),
    rebuildFailureMessage:issues=>issues[0]?.message || 'staged regeneration failed'};
  const fn=Function(...Object.keys(deps),importStepDocumentSource+'; return importStepDocument')(...Object.values(deps));
  fn(); await change();
  if (success && !assembly) {
    assert.equal(E.brepRun,run);
    assert.deepEqual(released,[oldRun]);
    if (!merge) {
      assert.equal(H.length(),depth+1);
      assert.equal(E.def.key,def.key);
      H.undo();
      assert.deepEqual(E.def,before);
      assert.equal(H.canUndo(),true);
      H.undo();
      assert.equal(E.def.name,undefined);
      return;
    }
    assert.deepEqual(E.def.features.slice(0,-1),def.features);
    assert.equal(E.def.features.at(-1).type,'import');
    assert.equal(E.def.history.at(-1).targetId,E.def.parts.at(-1).featureId);
    assert.equal(messages.at(-1),'stepOpened');
    assert.equal(H.length(),depth+1);
    H.undo();
    assert.deepEqual(E.def,before);
    assert.equal(H.canUndo(),true);
    H.undo();
    assert.equal(E.def.name,undefined);
    return;
  }
  assert.equal(E.def,def);assert.deepEqual(E.def,before);
  assert.equal(H.length(),depth);
  assert.equal(E.brepRun,oldRun);assert.deepEqual(released,invalidHistory ? [] : [run]);
  if (assembly) {
    assert.equal(E.assembly.components.length,1);
    assert.equal(E.assembly.components[0].key,'imported');
    assert.equal(E.assembly.components[0].part.parts[0].id,'p');
    assert.match(messages.at(-1),/example/);
  } else assert.match(messages.at(-1),invalidHistory ? /invalid history/ : /staged regeneration failed/);
});

test('a corrupt shell preview is evicted and a canonical cache hit survives wire transfer',async () => {
  let writes=0;
  const removed=[];
  const execute=createCadWorkerExecutor({bodyStore:{get:async()=>null,put:async()=>{writes++;},remove:async key=>removed.push(key)}});
  const base={id:'base',type:'cylinder',params:{r:2,h:5,axis:'z'},inputs:[]};
  const document={features:[base]};
  const baseRun=await execute({kind:'regenerate',document});
  const face=baseRun.results[0][1].topology.find(item=>item.kind==='face' && item.descriptor.surface==='plane');
  const params={thickness:.2,direction:'inside',tolerance:.001,join:'arc'};
  const preview={kind:'finish',document,head:'base',type:'shell',params,amount:.2,targets:[face]};
  const damaged=await execute(preview);
  const delivered=structuredClone(damaged,{transfer:cadWorkerTransferList(damaged)});
  assert.deepEqual(delivered.body.bytes,damaged.body.bytes);
  assert.ok(damaged.body.bytes.length);
  damaged.body.bytes.fill(0);
  const committed={features:[base,{id:'shell',type:'shell',inputs:['base'],params,references:[face]}]};
  const request={kind:'regenerate',document:committed};
  const first=await execute(request);
  assert.equal(first.ok,true);
  const wire=cadWorkerWireResult(first);
  structuredClone(wire,{transfer:cadWorkerTransferList(wire)});
  const events=[];
  assert.equal((await execute(request,event=>events.push(event.stage))).ok,true);
  assert.ok(events.includes('cache'));assert.equal(writes,1);
  assert.equal(removed.length,0,'a damaged preview does not invalidate a persistent canonical key');
  const second=await execute(preview);
  assert.notEqual(second.body,damaged.body);
  assert.ok(second.body.bytes.some(byte=>byte!==0));
});

test('old geometry revisions expire saved topology and downstream native cache keys', () => {
  for (const [feature, oldRevision] of [
    [{type:'loft',params:{sectionSegments:[[{type:'line'}],[{type:'line'}]]}}, 'associative-terminal-point-cut-1'],
    [{type:'sweep',params:{twistAngle:90}}, undefined],
    [{type:'sweep',params:{scale:.6}}, undefined],
    [{type:'holeTool',params:{sketchId:'centres'}}, undefined],
  ]) {
    const features=[{id:'stock',type:'box'}, {...feature,id:'tool'}, {id:'result',type:'union',inputs:['stock','tool']}];
    const document={features,sketches:[{id:'centres',points:[{id:1,x:0,y:0}],entities:[{id:2,type:'point',p:1}],constraints:[{type:'fixed',point:1,x:2,y:3}]}]};
    const keys=cadWorkerGeometryKeys(document,features);
    const revision=JSON.parse(keys.get('result')).features[1].kernelRevision;
    assert.ok(revision && revision!==oldRevision);
    const run={results:new Map(features.map(row=>[row.id,{shape:{},topology:[{persistentId:row.id+':face'}]}]))};
    document.exactTopologyCache=captureExactTopology(document,features,run);
    for(const id of ['tool','result']){
      const entry=document.exactTopologyCache[id], saved=JSON.parse(entry.signature);
      assert.equal(saved.features[1].kernelRevision,revision);
      saved.features[1].kernelRevision=oldRevision;entry.signature=JSON.stringify(saved);
    }
    assert.deepEqual([...verifiedExactTopology(document,features).keys()],['stock']);
  }
});

test('fixed circle placement and sampled or point-ended lofts retain compatible native prefixes', () => {
  const sketch={id:'s',points:[{id:1,x:2,y:3}],entities:[{id:2,type:'circle',c:1,r:1}],
    constraints:[{type:'fixed',point:1,x:2,y:3},{type:'diameter',entity:2,value:2}]};
  const features=[
    {id:'hole',type:'holeTool',params:{sketchId:'s'}},
    {id:'sampled',type:'loft',params:{sections:[[{x:1,y:0,z:0}]]}},
    {id:'tip',type:'loft',params:{sketchSources:{kind:'loft',sections:[{sketchId:'s',entityIds:[2]},{sketchId:'p',pointId:1}]}}},
    {id:'round',type:'loft',params:{sketchSources:{kind:'loft',sections:[{sketchId:'s',entityIds:[2]},{sketchId:'s2',entityIds:[2]}]}}},
  ];
  const keys=cadWorkerGeometryKeys({sketches:[sketch,{...sketch,id:'s2'}]},features);
  assert.equal(JSON.parse(keys.get('hole')).features[0].kernelRevision,undefined);
  for(const id of ['sampled','tip','round'])assert.equal(JSON.parse(keys.get(id)).features.at(-1).kernelRevision,'associative-terminal-point-cut-1');
});

test('a live solver notices changed mesh-topology entries and names in its fallback registry', () => {
  const face=(persistentId,y)=>({kind:'face',persistentId,descriptor:{surface:'plane',origin:{x:0,y,z:0},normal:{x:0,y:1,z:0}}});
  const topology=[face('cap',1)], part={def:{parts:[{meshData:{topology}}]},transform:{}};
  const resolve=createFrameResolver({issues:[],rebindings:[]});
  const frame=id=>resolve({kind:'face',persistentId:id},part,'seat',false);
  assert.equal(frame('cap').origin.y,1);
  topology[0]=face('cap',4);
  assert.equal(frame('cap').origin.y,4);
  topology[0].persistentId='lid';
  assert.equal(frame('cap'),null); assert.equal(frame('lid').origin.y,4);
});
