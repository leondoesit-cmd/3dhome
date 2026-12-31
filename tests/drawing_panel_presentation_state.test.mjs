import { modelerFunctionTexts } from "./helpers/modeler_source.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createSheetDoc,ensureSheetDoc,SHEET_SIZES,STANDARD_SCALES,scaleLabel} from '../js/cad_sheet.js';
import {setSheetTitleSource,sheetTitleMeta} from '../js/core/custom_properties.js';
import {setDocumentProperty} from '../js/core/custom_properties.js';
import {ensureAssemblyDrawingDoc} from '../js/core/assembly_drawing_settings.js';
import {createDrawingController} from '../js/modeler_drawing.js';
import {assemblyDrawingText} from '../js/modeler/assembly_drawing_text.js';

const modelerDeclarationNames = [
  "sheetRow",
  "sheetSelect",
  "sheetToggle",
  "sheetGroup",
  "bindTitleField",
  "bindTitleSource",
  "buildSheetPanel",
];
const modelerDeclarationTexts = modelerFunctionTexts(modelerDeclarationNames);
const modelerDeclarations = new Map(modelerDeclarationNames.map((name, index) => [name, modelerDeclarationTexts[index]]));

function element(tag='div',cls='',text='') {
  const attrs={},listeners={},node={tagName:tag,children:[],className:cls,textContent:text,value:'',open:false,scrollTop:0,clientHeight:200,maxScroll:240,
    setAttribute(k,v){attrs[k]=v;},getAttribute(k){return attrs[k]??null;},appendChild(n){this.children.push(n);n.parentNode=this;},
    addEventListener(event,fn){listeners[event]=fn;},fire(event){listeners[event]?.();},
    querySelectorAll(selector){const all=this.children.flatMap(c=>[c,...c.querySelectorAll('*')]);if(selector==='*')return all;
      const match=/^\[([^=\]]+)(?:="([^"]*)")?\]$/.exec(selector);return all.filter(n=>match? n.getAttribute(match[1])!==null&&(match[2]===undefined||n.getAttribute(match[1])===match[2]): selector[0]==='#'&&n.id===selector.slice(1));},
    querySelector(selector){return this.querySelectorAll(selector)[0]||null;}};
  Object.defineProperty(node,'innerHTML',{set(){this.children=[];},get(){return '';}});
  Object.defineProperty(node,'scrollHeight',{get(){return this.clientHeight+this.maxScroll;}});return node;
}
function fixture(){
  const host=element(),def={key:'source-key',name:'BATTERY',customProperties:{Description:'BATTERY, 6-VOLT'},parts:[],features:[],sketches:[],drawing:createSheetDoc({views:[]})},history=[];
  const sheet={selection:()=>null,availableViews:()=>[],scene:()=>({views:[],scale:1})};
  const context={E:{docType:'part',mode:'drawing',def},root:{querySelector:()=>host},document:{activeElement:null},el:element,t:k=>k,
    drawingDocument:()=>ensureSheetDoc(context.E.def),drawingSheet:()=>sheet,SHEET_SIZES,STANDARD_SCALES,scaleLabel,
    namedButton:x=>x,btn:()=>element('button'),setSheetTitleSource,sheetTitleMeta,syncDanglingDims(){},mountDrawingReviewControls(){},
    drawSketch(){},pushUndo(){history.push(JSON.stringify(context.E.def));context.E.def=JSON.parse(JSON.stringify(context.E.def));}};
  vm.createContext(context);
  for(const name of ['sheetRow','sheetSelect','sheetToggle','sheetGroup','bindTitleField','bindTitleSource','buildSheetPanel'])vm.runInContext(modelerDeclarations.get(name),context);
  return {host,context,history,group:key=>host.querySelector('[data-sheet-group="'+key+'"]'),picker:key=>host.querySelector('[data-title-source="'+key+'"]')};
}

test('assembly sheet controls edit the saved sheet and expose preview and SVG export',()=>{
  const {host,context:c}=fixture();
  const assembly={name:'Table',drawingSettings:{notes:'Old note'},components:[]};
  const doc=ensureAssemblyDrawingDoc(assembly);
  doc.views=[];
  Object.assign(c.E,{docType:'assembly',assembly});
  const actions=[];
  const sheet=createDrawingController({doc:()=>doc,bodies:()=>[],bodiesToken:()=>1,canvas:()=>null,width:()=>900,height:()=>700,
    pushUndo(){},t:key=>key,markDirty(){},refresh(){},flash(){}});
  Object.assign(c,{drawingDocument:()=>doc,drawingSheet:()=>sheet,assemblyDrawingText,setDocumentProperty,defaultViewLabel:dir=>dir,
    pushUndo(){},syncHead(){},hebrewText:text=>text,exportDrawingSvg:()=>actions.push('svg'),
    showDrawingPreview:()=>actions.push('preview'),btn:(label,click)=>Object.assign(element('button','',label),{click})});
  c.buildSheetPanel(host);
  for(const [id,value] of [['Size','A2'],['Units','cm'],['Scale','1:5'],['Projection','third'],['BOMScope','indented']]){
    const control=host.querySelector('#mdSheet'+id);
    control.value=value;control.fire('change');
  }
  assert.deepEqual([doc.size,doc.units,Array.from(doc.scale),doc.projection,assembly.drawingSettings.bomScope],
    ['A2','cm',[1,5],'third','indented']);
  for(const field of ['title','number','revision','author','company','date','material','finish','mass']){
    const input=host.querySelector('[data-title-field="'+field+'"]');
    input.value=field+' value';input.fire('input');
    assert.equal(doc.title[field],input.value);
  }
  const notes=host.querySelector('#mdSheetNotes');
  assert.equal(notes.value,'Old note');
  notes.value='Cut oak\nRound edges';notes.fire('change');
  const restored=ensureAssemblyDrawingDoc(JSON.parse(JSON.stringify(assembly)));
  assert.equal(restored.notes[0].sourceText,notes.value);
  assert.match(sheet.svg(),/Round edges/);
  for(const label of ['drawExportSvg','Drawing preview'])host.querySelectorAll('*').find(n=>n.textContent===label).click();
  assert.deepEqual(actions,['svg','preview']);
});

test('actual source selectors retain open Title and closed Setup/Views, scroll and exact source-history mutation',()=>{
  const f=fixture();f.context.buildSheetPanel(f.host);
  assert.equal(f.group('setup').open,true);assert.equal(f.group('views').open,true);assert.equal(f.group('title').open,false);
  f.group('title').open=true;f.group('setup').open=false;f.group('views').open=false;f.host.scrollTop=123;
  const before=JSON.stringify(f.context.E.def);f.picker('title').value='description';f.picker('title').fire('change');
  assert.equal(f.group('title').open,true,'number selector remains inside open Title block');assert.ok(f.picker('number'));
  assert.equal(f.group('setup').open,false);assert.equal(f.group('views').open,false);assert.equal(f.host.scrollTop,123);
  assert.equal(f.context.E.def.drawing.title.sources.title,'description');assert.equal(f.history[0],before);
  const afterTitle=JSON.stringify(f.context.E.def);f.picker('number').value='name';f.picker('number').fire('change');
  assert.equal(f.group('title').open,true);assert.equal(f.host.scrollTop,123);assert.equal(f.history.length,2);assert.equal(f.history[1],afterTitle);
  assert.deepEqual(sheetTitleMeta(f.context.E.def.drawing,f.context.E.def),{title:'BATTERY, 6-VOLT',number:'BATTERY'});
  const restored=JSON.parse(f.history[0]);f.context.E.def=restored;const cad=JSON.stringify(restored);f.context.buildSheetPanel(f.host);
  assert.equal(f.group('title').open,true,'same record Undo keeps presentation');assert.equal(JSON.stringify(restored),cad,'no authored presentation metadata');
});

test('new group/defaults and different owner reset; same-owner scroll restoration is bounded',()=>{
  const f=fixture();f.context.buildSheetPanel(f.host);f.group('title').open=true;f.group('setup').open=false;f.host.scrollTop=999;f.host.maxScroll=15;
  f.context.buildSheetPanel(f.host);assert.equal(f.host.scrollTop,15);assert.equal(f.group('title').open,true);
  const title=f.group('title');title.parentNode.children=title.parentNode.children.filter(n=>n!==title);
  f.context.buildSheetPanel(f.host);assert.equal(f.group('title').open,false,'newly recreated absent group uses first-open default');
  f.group('title').open=true;f.context.E.def={...f.context.E.def,key:'independent-copy',drawing:createSheetDoc({views:[]})};f.host.scrollTop=10;
  f.context.buildSheetPanel(f.host);assert.equal(f.host.scrollTop,0);assert.equal(f.group('title').open,false);assert.equal(f.group('setup').open,true);
  f.host.scrollTop=Infinity;f.context.buildSheetPanel(f.host);assert.equal(f.host.scrollTop,0);
});
