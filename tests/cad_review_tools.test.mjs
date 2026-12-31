import assert from 'node:assert/strict';
import test from 'node:test';
import { designTablePart } from './helpers/design_table_part.mjs';
import { drawingDimensionEditSource, previewModelEdit, commitPreviewedModelEdit } from '../js/core/cad_edit_preview.js';
import { firstFailedRegeneration, recoveredHistorySteps, replaceMissingFeatureReference, savedTopologyLocation } from '../js/core/cad_history_recovery.js';
import { authoringBuildTimes } from '../js/core/tree_issue_marks.js';
import { configurationSectionDelta, configurationSilhouetteDelta } from '../js/core/cad_configuration_comparison.js';
import { checkSheetAtPrintScale, drawingRevisionSnapshot, drawingRevisionChanges, drawingRevisionSheet } from '../js/core/cad_sheet_review.js';
import { ensureSheetDoc, sceneToSvg } from '../js/cad_sheet.js';

test('linked sketch previews rebuild dependents on a copy and only applying changes the source', () => {
  const document=designTablePart(), sketch=document.sketches.find(s=>s.id==='profile');
  const dim={id:'diameter',modelItem:'sketch:profile:constraint:3',viewId:'front'};
  document.drawing={views:[{id:'front'}],dims:[dim]};
  const source=drawingDimensionEditSource(document,dim);
  assert.deepEqual(source,{sketchId:'profile',constraintId:3});
  assert.equal(drawingDimensionEditSource(document,{...dim,reference:true}),null);
  assert.equal(drawingDimensionEditSource(document,{...dim,modelItem:undefined}),null);
  const before=structuredClone(document),preview=previewModelEdit(document,{...source,value:5});
  assert.deepEqual(document,before);
  assert.deepEqual(preview.issues,[]);
  assert.ok(preview.features.some(feature=>feature.name.includes('Boss')));
  assert.deepEqual(preview.views.map(view=>view.id),['front']);
  assert.equal(preview.after.core.solvedSketches.find(item=>item.id==='profile').constraints.find(item=>item.id===3).value,5);
  assert.equal(commitPreviewedModelEdit(document,preview),true);
  assert.equal(sketch.constraints.find(c=>c.id===3).value,5);
  assert.equal(commitPreviewedModelEdit(document,preview),false,'a stale preview cannot overwrite a later edit');
});

test('recovery uses document order and counts only failed downstream steps that now rebuild', () => {
  const document={history:[{id:'h0',targetId:'A'},{id:'h1',targetId:'B'},{id:'h2',targetId:'C'},{id:'h3',targetId:'D'}],
    features:[{id:'A'},{id:'B',inputs:['A']},{id:'C',inputs:['B']},{id:'D'}]};
  const status=[{targetId:'C',state:'failed'},{targetId:'A',state:'rebuilt'},{targetId:'B',state:'failed'},{targetId:'D',state:'failed'}];
  const plan=firstFailedRegeneration(document,{status});
  assert.equal(plan.first.targetId,'B');assert.equal(plan.index,1);assert.deepEqual(plan.blocked,['C']);
  assert.deepEqual(recoveredHistorySteps(plan,{status:status.map(item=>({...item,state:'rebuilt'}))}),{fixed:true,recovered:['C']});
  assert.equal(firstFailedRegeneration({...document,rollbackIndex:1},{status}),null);
});

test('a replacement updates every occurrence of the matching staged reference and preserves other references', () => {
  const old={kind:'edge',ownerFeatureId:'base',persistentId:'old',stageFeatureId:'base',descriptor:{endpoints:[{x:1,y:2,z:2},{x:3,y:4,z:4}]}};
  const other={...old,ownerFeatureId:'other'};
  const feature={params:{targets:[old,other]},references:{topology:[old]}};
  const next=replaceMissingFeatureReference(feature,old,{kind:'edge',ownerFeatureId:'source',persistentId:'new'});
  assert.deepEqual(savedTopologyLocation(old),{x:2,y:3,z:3});
  assert.equal(next.references.topology[0].persistentId,'new');
  assert.equal(next.params.targets[0].stageFeatureId,'source');
  assert.deepEqual(next.params.targets[1],other);
  assert.equal(feature.references.topology[0],old);
});

test('native operation duration attribution handles full colon-delimited authored identifiers', () => {
  assert.equal(authoringBuildTimes({'constructor:tool':3,constructor:4}, ['constructor']).constructor, 7);
  assert.deepEqual(authoringBuildTimes({'feature:part:A':12.2,'feature:part:A:tool':13.5,'feature:part:AB':7,'feature:sketch:s1':1},
    ['feature:part:A','feature:part:AB']),{'feature:part:A':25.7,'feature:part:AB':7});
});

test('configuration geometry differences use common coordinates with distinct additions and removals', () => {
  const left=[0,0,0, 2,0,0, 0,2,0], right=left.map((value,i)=>i%3===0?value+1:value);
  const [front]=configurationSilhouetteDelta([left],[right],80);
  assert.equal(front.view,'front');
  for(const color of [0,1,2,3])assert.ok(front.pixels.includes(color));
  assert.ok(configurationSilhouetteDelta([left],[left],80)[0].pixels.every(pixel=>pixel===0 || pixel===3));
});

function cubeTriangles(min,max) {
  const corners=Array.from({length:8},(_,i)=>[i&1?max:min,i&2?max:min,i&4?max:min]);
  return [[0,1,3,2],[0,4,5,1],[0,2,6,4],[7,5,4,6],[7,3,1,5],[7,6,2,3]]
    .flatMap(([a,b,c,d])=>[a,b,c,a,c,d].flatMap(index=>corners[index]));
}

test('a shared section reveals an internal cavity with identical exterior silhouettes', () => {
  const solid=cubeTriangles(0,10),cavity=solid.concat(cubeTriangles(3,7));
  assert.ok(configurationSilhouetteDelta([solid],[cavity],80).every(delta=>delta.pixels.every(value=>value===0 || value===3)));
  for(const view of ['front','top','right']) {
    const section=configurationSectionDelta([solid],[cavity],view,.5,80);
    assert.equal(section.coordinate,5);assert.equal(section.openRows,0);
    assert.equal(section.pixels[40*section.width+40],1,'the cavity removes material in the cut');
    assert.equal(section.pixels[16*section.width+16],3,'the outer wall is shared');
    assert.equal(configurationSectionDelta([cavity],[solid],view,.5,80).pixels[40*section.width+40],2);
    assert.ok(configurationSectionDelta([solid],[cavity],view,.1,80).pixels.every(value=>value===0 || value===3));
  }
});

test('preflight reports physical text size, overlap and arrow detail crossing at the paper location', () => {
  const a={type:'text',x:12,y:16,size:2,text:'Small',primitiveId:'table'};
  const b={type:'text',x:11,y:16,size:3,text:'50',dimId:'d1'};
  const arrow={type:'poly',arrowhead:true,dimId:'d1',viewId:'front',pts:[{x:0,y:0},{x:3,y:1},{x:3,y:-1}]};
  const edge={type:'line',style:'outline',viewId:'front',x1:2,y1:-4,x2:2,y2:4};
  const issues=checkSheetAtPrintScale({items:[a,b,arrow,edge]});
  assert.deepEqual(issues.map(issue=>issue.code),['text-size','overlap','arrow-detail']);
  assert.deepEqual(issues[0].selected,{kind:'primitive',id:'table'});
  assert.deepEqual(issues[2].location,{x:0,y:0});
});

test('drawing revisions survive JSON and sheet normalization and the change sheet contains measured values', () => {
  const model=designTablePart(),doc=ensureSheetDoc(model),dim={id:'d1',type:'horizontal',viewId:doc.views[0].id};
  doc.dims=[dim];
  const make=(id,value)=>drawingRevisionSnapshot(doc,{paper:{w:180,h:120},
    dims:new Map([['d1',{dim:{...dim,refs:[{u:0,v:0},{u:value,v:0}]},dangling:false}]]),
    items:[{type:'text',x:20,y:30,size:3,text:String(value*10),dimId:'d1'}]},{id,name:id});
  doc.revisions=[make('A',4),make('B',5)];
  const [before,after]=ensureSheetDoc(JSON.parse(JSON.stringify(model))).revisions;
  const [change]=drawingRevisionChanges(before,after);
  assert.equal(change.before.measure,4);assert.equal(change.after.measure,5);assert.deepEqual(change.location,{x:20,y:30});
  const svg=sceneToSvg(drawingRevisionSheet(before,after,{title:'Changes',legend:'Key',missing:'Absent',unavailable:'Unavailable'}));
  assert.match(svg,/40\s*→\s*50/);
  assert.match(svg,/<circle cx="20" cy="30"/);
});
