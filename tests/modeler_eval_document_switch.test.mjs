import { modelerFunctionTexts } from "./helpers/modeler_source.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { revealExtrusionView } from "../js/core/sketch_view_fit.js";
import { PerspectiveCamera, Vector3 } from "../vendor/three/three.module.js";

const modelerDeclarationNames = [
  "closeEvalCard",
  "openModeler",
  "newModel",
  "openImportedBundle",
  "setDocumentType",
  "restoreModelerDraft",
  "showMassProperties",
  "massEvaluationChanged",
];
const modelerDeclarationTexts = modelerFunctionTexts(modelerDeclarationNames);
const modelerDeclarations = new Map(modelerDeclarationNames.map((name, index) => [name, modelerDeclarationTexts[index]]));


test("New Part lets the first extrusion fit after manual framing", async () => {
  const E = {docType:"part", pv:{userFramed:true}, sketchCameraReturnPose:{az:1,userFramed:true}};
  const noop = () => {};
  const context = {E, confirmDiscardDocument:async()=>true, closeEvalCard:noop, newDef:()=>({}),
    set_partHistoryMarker:noop, set_libraryOpenBaseline:noop, H:{clear:()=>({seed:noop})},
    markDocumentClean:noop, reconcileModelerDraft:noop, syncHead:noop, refreshAll:noop, setTab:noop};
  vm.createContext(context);
  vm.runInContext(modelerDeclarations.get("newModel"), context);
  await context.newModel();
  assert.equal(E.sketchCameraReturnPose, null);
  const camera = new PerspectiveCamera(45, 1, .1, 1000);
  camera.position.z = 50;
  const box = {x0:0,x1:1,y0:0,y1:1,z0:0,z1:1};
  let fitted;
  revealExtrusionView(camera, {normal:new Vector3(0,0,1)}, {}, {}, noop, bounds=>{fitted=bounds;}, E.pv.userFramed, box);
  assert.equal(fitted, box);
});

test('opening a different model hides its predecessor evaluation before replacing the definition',async()=>{
  let ended=0;
  const card={hidden:false},previous={},E={open:true,lang:'en',evalCard:'mass',pv:{userFramed:true},sketchCameraReturnPose:{userFramed:true}};
  let accepted=false,replacements=0;
  // Stop at the actual assignment: the rest of Open boots the GPU viewport.
  const replacing=Error('replacing document');
  Object.defineProperty(E,'def',{get:()=>previous,set(){
    assert.equal(card.hidden,true,'the old result is hidden before replacement');
    assert.equal(E.evalCard,null);assert.equal(E.pv.userFramed,false);assert.equal(E.sketchCameraReturnPose.userFramed,false);replacements++;throw replacing;
  }});
  const root={style:{},classList:{remove(){}},querySelector:()=>card,querySelectorAll:()=>[]};
  const context={E,root,motionPlaybackCancel:null,endEvaluateTool(){},endMeasure(){ended++;},
    hasResidentEdits:()=>true,confirmDiscardDocument:async()=>accepted,
    inspectorDirty:{},partHistoryMarker:{},modelerReturnFocus:null,document:{activeElement:null,body:{}},
    getLang:()=> 'en',setTimeout(){},FURN:{},S:{idc:1},nextDocumentNumericId:()=>1,ensureParametricDocument:doc=>doc,
    cancelExactModelRebuild(){},dismissModelerDecision(){},syncModelerChrome(){},releaseExactRun(){}};
  vm.createContext(context);
  vm.runInContext(modelerDeclarations.get('closeEvalCard')+'\n'+modelerDeclarations.get('openModeler'),context);
  await context.openModeler(null,{},null);
  assert.equal(card.hidden,false,'declining Open keeps the current result visible');assert.equal(replacements,0);
  accepted=true;
  await assert.rejects(context.openModeler(null,{},null),error=>error===replacing);
  assert.equal(replacements,1);assert.equal(ended,0);
  E.evalCard='measure';card.hidden=false;
  await assert.rejects(context.openModeler(null,{},null),error=>error===replacing);
  assert.equal(replacements,2);assert.equal(ended,1,'active measurement cannot keep writing into the new document');
});

test('blank, bundle and document-type replacements also invalidate old evaluation output',()=>{
  for(const name of ['newModel','openImportedBundle','setDocumentType','restoreModelerDraft']) {
    const text=modelerDeclarations.get(name);
    const replacement=text.search(/E\.(def|docType|assembly)\s*=[^=]/);
    assert.ok(replacement>=0,name);
    const beforeReplacement=text.slice(0,replacement);
    assert.match(beforeReplacement,/closeEvalCard\(\)/,name);
  }
  const showMass=modelerDeclarations.get('showMassProperties');
  const massSource=showMass.slice(0,showMass.indexOf('function paintMass()'));
  const guardStart=massSource.indexOf('if(E.evalCard!=="mass"');
  assert.ok(guardStart>=0,'the actual asynchronous completion guard exists');
  const guard=massSource.slice(guardStart);
  const current={},evaluation={document:current,node:1,editRevision:0};
  let currentNode=1,recalculations=0;
  const context={E:{def:current,evalCard:'mass',massEvaluation:evaluation},evaluation,body:{isConnected:true},painted:false,
    currentHistoryNode:()=>currentNode,syncMassPropertiesEvaluation:()=>{recalculations++;}};
  vm.createContext(context);
  vm.runInContext(modelerDeclarations.get('massEvaluationChanged'),context);
  vm.runInContext('function acceptResult(){'+guard+'painted=true;}',context);
  vm.runInContext('acceptResult()',context);
  assert.equal(context.painted,true);
  context.painted=false; context.E.def={};
  vm.runInContext('acceptResult()',context);
  assert.equal(context.painted,false,'late mass results reject changed documents');
  assert.equal(recalculations,1,'a still-open mass card requests current geometry');
  context.E.def=current;currentNode=2;
  vm.runInContext('acceptResult()',context);
  assert.equal(context.painted,false,'same-document history edits also reject a late result');
  currentNode=1;
  context.E.massEvaluation={...evaluation};
  vm.runInContext('acceptResult()',context);
  assert.equal(context.painted,false,'a newer calculation owns its result');
  context.E.massEvaluation=evaluation;
  context.E.def=current;context.E.evalCard=null;
  vm.runInContext('acceptResult()',context);
  assert.equal(context.painted,false,'closed evaluation never repaints after a late result');
});
