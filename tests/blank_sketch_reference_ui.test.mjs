import { modelerFunctionTexts } from "./helpers/modeler_source.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {sketchStartMode,shouldResumeSketchSession,shouldSkipReferencePicker} from '../js/modeler_workflow.js';
import {createPartDocument,recordSketchInHistory} from '../js/core/parametric_document.js';
import {ensureSketch,addSketch} from '../js/sketch_solver.js';
import {createHistory} from '../js/edit_history.js';
import {defaultSketchPlane} from '../js/modeler_workflow.js';

const modelerDeclarationNames = [
  "startBlankPart",
  "startSketchOnDefaultPlane",
  "chooseSketchReference",
  "showReferencePicker",
  "beginSketchWorkflow",
  "cancelReferenceSelection",
  "syncFacePrompt",
  "beginFacePick",
  "cancelFacePick",
  "runCommand",
];
const modelerDeclarationTexts = modelerFunctionTexts(modelerDeclarationNames);
const modelerDeclarations = new Map(modelerDeclarationNames.map((name, index) => [name, modelerDeclarationTexts[index]]));

function load(name,context){return new Function(...Object.keys(context),modelerDeclarations.get(name)+';return '+name+';')(...Object.values(context));}

test("another command ends the sketch face pick before its own input starts", () => {
  const E = { mode: "3d", docType: "part", authoring: { phase: "model" } };
  const prompt = { hidden: true }, canvas = { style: {} };
  const root = { querySelector: key => ({ "#mdFacePrompt": prompt, "#mdPrev": canvas })[key] };
  const noop = () => {};
  const context = {
    E, root, refreshAll: noop, syncCoach: noop, syncAuthoringWorkflow: noop,
    flash() {
      E._toast?.stop();
      E._toast = { stop() { E._toast = null; } };
    },
    t: key => key, closeCommandSearch: noop, syncCommandManager: noop, DIRECT_COMMAND_TOOLS: {},
    commandUnavailableReason: id => id === "blocked" ? "Unavailable" : "",
    openParametricFeature(type) {
      assert.equal(type, "chamfer");
      assert.equal(E.facePick, null);
      assert.equal(E._toast, null);
      assert.equal(prompt.hidden, true);
      assert.equal(canvas.style.cursor, "");
      assert.equal(E.authoring.phase, "model");
    },
    openCustomProperties() { assert.equal(E.facePick, null); },
  };
  for (const name of ["syncFacePrompt", "cancelReferenceSelection", "cancelFacePick", "beginFacePick", "runCommand"])
    context[name] = load(name, context);
  context.beginFacePick(null);
  context.runCommand("chamferfeature");
  context.beginFacePick(null);
  context.runCommand("blocked");
  assert.equal(prompt.hidden, false);
  const newer = E._toast;
  context.runCommand("customprops");
  assert.equal(E._toast, newer);
});
test('welcome sketch is the clean starting point, and the first drawing edit is undoable', () => {
 const E = {docType:'part', mode:'3d', def:createPartDocument({name:'New'}), sketchNormalTo:false};
 const H = createHistory({get:()=>JSON.stringify(E.def), set:s=>{E.def=JSON.parse(s);}, editScope:()=>E.docType}).seed();
 const clean = H.editRevision('part');
 const documentDirty = () => H.editRevision('part') !== clean;
 const context = {E,H,documentDirty,defaultSketchPlane,ensureSketch,recordSketchInHistory,
  root:{querySelector:()=>null}, document:{body:{classList:{contains:()=>false}}},
  pushUndo:label=>H.push(label), t:key=>key, referenceLabel:ref=>ref.id, referencePlaneView:()=>'top',
  syncFacePrompt(){},syncModelPlane(){},setCommandTab(){},setTab(){},setTool(){},refreshAll(){},drawSketch(){},requestAnimationFrame(){}};
 context.chooseSketchReference = load('chooseSketchReference', context);
 context.startSketchOnDefaultPlane = load('startSketchOnDefaultPlane', context);
 load('startBlankPart',context)();
 assert.equal(ensureSketch(E.def).referenceId,'plane:top');
 assert.equal(documentDirty(),false);
 H.push('draw');
 ensureSketch(E.def).entities.push({type:'line'});
 assert.equal(documentDirty(),true);
 H.undo();
 assert.equal(documentDirty(),false);
 assert.equal(ensureSketch(E.def).entities.length,0);
 assert.equal(ensureSketch(E.def).referenceId,'plane:top');
});
test('explicit New sketch on a blank part picks Right before recording exactly one sketch, with cancellation leaving geometry/history unchanged',()=>{
 const def=createPartDocument({name:'Blank plane choice'}),E={docType:'part',mode:'3d',def,authoring:{phase:'model'},topologySelection:[],sketchNormalTo:false};
 const picker={hidden:true},options={innerHTML:'',children:[],appendChild(button){this.children.push(button);}};
 const root={querySelector:selector=>selector==='#mdReferencePicker'?picker:selector==='#mdReferenceOptions'?options:null};
 let undo=0;
 const context={E,root,sketchStartMode,shouldResumeSketchSession,shouldSkipReferencePicker,selectedSketchableFace:()=>null,activeParts:()=>[],syncFacePrompt(){},syncAuthoringWorkflow(){},t:key=>key,
  el:()=>({addEventListener(type,callback){this.click=callback;}}),referenceLabel:ref=>ref.name||ref.id,
  pushUndo:()=>undo++,ensureSketch,addSketch,recordSketchInHistory,referencePlaneView:ref=>ref.id==='plane:right'?'side':ref.id==='plane:front'?'front':'top',syncModelPlane(){},setCommandTab(){},setTab(){},setTool(){},refreshAll(){},drawSketch(){},requestAnimationFrame(){}};
 context.chooseSketchReference=load('chooseSketchReference',context);
 context.showReferencePicker=load('showReferencePicker',context);
 const begin=load('beginSketchWorkflow',context),cancel=load('cancelReferenceSelection',context),before=JSON.stringify(def);
 begin(null,{forceNew:true});assert.equal(picker.hidden,false);assert.equal(E.authoring.phase,'reference');assert.equal(JSON.stringify(def),before);assert.equal(undo,0);assert.equal(options.children.length,3);
 cancel();assert.equal(picker.hidden,true);assert.equal(JSON.stringify(def),before);assert.equal(undo,0);
 options.children=[];begin(null,{forceNew:true});options.children[def.references.filter(ref=>ref.type==='plane').findIndex(ref=>ref.id==='plane:right')].click();
 assert.equal(undo,1);assert.equal(def.sketches.length,1);assert.equal(def.history.filter(item=>item.kind==='sketch').length,1);assert.equal(ensureSketch(def).referenceId,'plane:right');assert.equal(ensureSketch(def).plane,'side');assert.equal(picker.hidden,true);
});
test('blank drawing-tool shortcuts, active sessions and selected-face/solid workflows keep their existing routing',()=>{
 const E={docType:'part',def:{},authoring:{phase:'model'}},calls=[];let solids=false,face=null;
 const context={E,sketchStartMode,shouldResumeSketchSession,shouldSkipReferencePicker,selectedSketchableFace:()=>face,activeParts:()=>solids?[{}]:[],
  showReferencePicker:tool=>calls.push(['picker',tool]),startSketchOnDefaultPlane:tool=>calls.push(['default',tool]),beginFacePick:tool=>calls.push(['face-pick',tool]),chooseSketchReference:(ref,tool)=>calls.push(['selected-face',tool]),resumeSketchSession:tool=>calls.push(['resume',tool])};
 const begin=load('beginSketchWorkflow',context);
 begin('scirc');assert.deepEqual(calls.pop(),['default','scirc']);
 begin(null,{forceNew:true});assert.deepEqual(calls.pop(),['picker',null]);
 E.authoring.phase='sketch';begin('srect');assert.deepEqual(calls.pop(),['resume','srect']);E.authoring.phase='model';
 solids=true;begin(null,{forceNew:true});assert.deepEqual(calls.pop(),['face-pick',null]);
 face={kind:'face',descriptor:{surface:'plane'}};begin('sslot',{forceNew:true});assert.deepEqual(calls.pop(),['selected-face','sslot']);
});
test('visible face prompt switches to datum-plane choices without recording a sketch or hiding the editor',()=>{
 const def=createPartDocument({name:'Existing-solid reference flow'}),E={docType:'part',mode:'3d',def,authoring:{phase:'model'}},before=JSON.stringify(def);
 const prompt={hidden:true},canvas={style:{}},picker={hidden:true},options={innerHTML:'',children:[],appendChild(button){this.children.push(button);}};
 const root={querySelector:selector=>({'#mdFacePrompt':prompt,'#mdPrev':canvas,'#mdReferencePicker':picker,'#mdReferenceOptions':options})[selector]};
 let coachSyncs=0;
 const context={E,root,flash(){},refreshAll(){},syncAuthoringWorkflow(){},t:key=>key,referenceLabel:ref=>ref.name||ref.id,el:()=>({addEventListener(){}}),syncCoach(){coachSyncs++;}};
 context.syncFacePrompt=load('syncFacePrompt',context);context.showReferencePicker=load('showReferencePicker',context);
 const begin=load('beginFacePick',context),planes=load('cancelFacePick',context);
 begin('sslot');assert.equal(prompt.hidden,false);assert.equal(canvas.style.cursor,'crosshair');assert.equal(coachSyncs,1,'the coach stands aside when the prompt shows');assert.equal(E.authoring.phase,'reference');assert.equal(JSON.stringify(def),before);
 planes(true);assert.equal(prompt.hidden,true);assert.equal(coachSyncs,2,'and re-syncs when the pick ends');assert.equal(canvas.style.cursor,'');assert.equal(picker.hidden,false);assert.equal(options.children.length,3);assert.equal(E.authoring.preferredTool,'sslot');assert.equal(JSON.stringify(def),before);
});
