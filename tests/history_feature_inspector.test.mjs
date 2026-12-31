import { modelerFunctionTexts } from "./helpers/modeler_source.mjs";
import { documentLengthUnit, formatDocumentLength } from "../js/core/document_length_units.js";
import { displayFeatureParams } from '../js/core/feature_browse.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const modelerDeclarationNames = [
  "partBelongsToFeature",
  "partsForFeature",
  "topologySelectionFeature",
  "inspectorHistoryFeature",
  "modelLengthUnit",
  "modelLengthText",
  "fillShape",
  "selectTreeNode",
  "pickAssemblyComponent",
  "clearMobileSelection",
];
const modelerDeclarationTexts = modelerFunctionTexts(modelerDeclarationNames);
const modelerDeclarations = new Map(modelerDeclarationNames.map((name, index) => [name, modelerDeclarationTexts[index]]));

function harness(part) {
  const base={id:'boss',type:'extrude',name:'Base extrude',params:{depth:8}};
  const hole={id:'holes',type:'hole',name:'Hole wizard 1',params:{diameter:4.5}};
  const E={def:{metadata:{},features:[base,hole],parts:part?[part]:[]},sel:part,
    authoring:{featureSelection:[]},topologySelection:[{ownerFeatureId:'boss'}]};
  const host={children:[],appendChild(node){this.children.push(node);}};
  const context={E,displayFeatureParams,documentLengthUnit,formatDocumentLength,root:{querySelector:()=>host},fillCabinetParameters(){},isCanonicalAuthoring:()=>true,
    featureSpec:()=>({}),highlightFeatureIssueBanner(){},t:x=>x,emptyState(){},
    el:(tag,cls,text)=>({tag,cls,text,children:[],appendChild(node){this.children.push(node);}}),
    btn:(text,click)=>({text,click}),openFeatureEditor:feature=>{context.opened=feature;},
    refreshAll(){},cutTargetFeatureId:p=>p.head,treeBodyPart:id=>E.def.parts.find(p=>p.id===id||p.featureId===id||p.head===id)||null};
  for(const name of ['partBelongsToFeature','partsForFeature','topologySelectionFeature','inspectorHistoryFeature','modelLengthUnit','modelLengthText','fillShape','selectTreeNode']) {
    context[name]=Function(...Object.keys(context),'return ('+modelerDeclarations.get(name)+')')(...Object.values(context));
  }
  return {E,host,context,hole,base};
}

for(const projected of [true,false]) test(`history Hole Wizard edit follows selection with ${projected?'merged':'no'} projected part`,()=>{
  const h=harness(projected?{kind:'ext',featureId:'boss',head:'holes'}:null);
  h.context.selectTreeNode({kind:'feature',targetId:'holes'},{mode:'canonical'},{});
  assert.deepEqual(h.E.topologySelection,[],'old model face must not override history selection');
  h.context.fillShape();
  const edit=h.host.children.find(node=>node.text?.includes('Edit feature in history'));
  assert.ok(edit,'explicit history selection has an edit action even without a separate body');
  edit.click();assert.equal(h.context.opened,h.hole);
});

test('ordinary body row clears history intent and edits its own producing feature',()=>{
  const h=harness({id:'body',kind:'ext',featureId:'boss',head:'holes'});
  h.E.authoring.featureSelection=['holes'];h.E.topologySelection=[];
  h.context.selectTreeNode({kind:'body',targetId:'body'},{mode:'canonical'},{});
  assert.deepEqual(h.E.authoring.featureSelection,[]);
  h.context.fillShape();h.host.children.find(node=>node.text?.includes('Edit feature in history')).click();
  assert.equal(h.context.opened,h.base);
});

test('canvas part pick replaces explicit history intent while additive picks retain feature collectors',()=>{
  for(const additive of [false,true]) {
    const h=harness({kind:'ext',featureId:'boss'});
    h.E.docType='part';h.E.authoring.featureSelection=['holes'];
    const pick=Function('E','resolveTopologyPick','chooseSketchReference','refreshSelection','commandSelectionPrefer','pickFeatureReferenceRepair','evaluatePick',
      'return ('+modelerDeclarations.get('pickAssemblyComponent')+')')(h.E,
        ()=>({helixId:'reference'}),()=>{},()=>{},()=> 'all',()=>false,()=>false);
    pick({ctrlKey:additive},{grp:{}});
    assert.deepEqual(h.E.authoring.featureSelection,additive?['holes']:[]);
  }
});

test('clear selection also clears a history feature without its own projection',()=>{
  const h=harness(null);h.E.authoring.featureSelection=['holes'];
  const clear=Function('E','refreshAll','return ('+modelerDeclarations.get('clearMobileSelection')+')')(h.E,()=>{});
  clear();assert.deepEqual(h.E.authoring.featureSelection,[]);
});

test('Thread derived-preview inspector shows actual thread properties instead of undefined extrusion fields',()=>{
  const h=harness({kind:'ext',featureId:'boss'});
  h.E.def.context={units:{length:'mm'}};
  h.base.type='thread';h.base.name='Thread1';h.base.params={designation:'1/4-20 UNC 2A',mode:'cosmetic',length:1.5,side:'external',pitchMm:1.27,handedness:'rh',endCondition:undefined};
  const before=JSON.stringify(h.E.def);h.context.fillShape();
  const facts=h.host.children.find(n=>n.cls==='md-feature-keyfacts');assert.ok(facts);
  const pairs=facts.children.map(n=>n.children.map(c=>c.text));
  assert.deepEqual(pairs,[['Designation','1/4-20 UNC 2A'],['Display','cosmetic'],['Length (mm)','15'],['Side','external'],['Pitch (mm)','1.27'],['Hand','rh']]);
  const flatten=node=>[node.text,...(node.children||[]).flatMap(flatten)].filter(v=>v!==undefined).join(' ');
  assert.doesNotMatch(h.host.children.map(flatten).join(' '),/undefined|end Condition/);
  h.host.children.find(n=>n.text?.includes('Edit feature in history')).click();assert.equal(h.context.opened,h.base);
  assert.equal(JSON.stringify(h.E.def),before);
  h.base.params.mode='modeled';h.context.fillShape();
  assert.equal(h.host.children.filter(n=>n.cls==='md-feature-keyfacts').at(-1).children[1].children[1].text,'modeled');
});
