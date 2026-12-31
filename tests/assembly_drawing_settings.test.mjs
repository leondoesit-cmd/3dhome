import "./helpers/plain_hebrew_text.mjs";
import { stylesSource } from "./helpers/styles_source.mjs";
import { modelerFunctionTexts } from "./helpers/modeler_source.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import {ensureAssemblyDrawingDoc} from '../js/core/assembly_drawing_settings.js';
import {buildSheetScene,sceneToSvg,SHEET_SIZES} from '../js/cad_sheet.js';
import {createDrawingController} from '../js/modeler_drawing.js';
import {tessellateParts} from '../js/core/part_tessellate.js';
import {measureDim} from '../js/cad_sheet.js';
import {assemblyDrawingText} from '../js/modeler/assembly_drawing_text.js';
import {setLang} from '../js/i18n.js';

test('the sheet hint keeps the drag instruction and both shortcuts in English and Hebrew',async t=>{
 const [source]=modelerFunctionTexts(['drawingHintText']);
 const hint=Function('E','annotationToolHint','assemblyDrawingText',source+';return drawingHintText;')
   ({},()=>null,assemblyDrawingText);
 globalThis.document={documentElement:{},querySelectorAll:()=>[]};
 t.after(async()=>{await setLang('en');delete globalThis.document;});
 assert.match(hint(),/Drag view.*D dimension.*S section/);
 await setLang('he');
 assert.match(hint(),/גררו מבט.*D למידה.*S לחתך/);
 assert.match(stylesSource(),/#modeler\.md-isdrawing #mdHint:not\(\.flash\)\s*\{[^}]*white-space: normal/);
});

test('the table plan measures width and depth once and the front measures height once',()=>{
 const assembly={name:'Table',context:{units:{length:'mm'}}};
 const doc=ensureAssemblyDrawingDoc(assembly);
 const bodies=tessellateParts([{kind:'box',x0:0,x1:120,y0:0,y1:75,z0:0,z1:70}]);
 const sheet=createDrawingController({doc:()=>doc,bodies:()=>bodies,bodiesToken:()=>1,
   pushUndo(){},t:key=>key,markDirty(){},refresh(){},flash(){}});
 sheet.seedDrawing();
 const sizes=()=>doc.dims.map(dim=>[doc.views.find(v=>v.id===dim.viewId).dir,dim.type,measureDim(dim)*10]);
 const expected=[['top','horizontal',1200],['top','vertical',700],['front','vertical',750]];
 assert.deepEqual(sizes(),expected);
 sheet.relayout();
 assert.deepEqual(sizes(),expected);
 const saved=structuredClone(doc);
 sheet.scene();
 assert.deepEqual(doc,saved);
});

const fixture=()=>({name:'FLASHLIGHT STUDY',components:[{id:'source-leaf'}],mates:[{id:'source-mate'}],explodedViews:[{id:'saved-seven-chains',steps:[{id:'original-chain'}]}],drawingSettings:{size:'Letter',units:'in',scale:[1,4],projection:'third',orientation:'landscape',draftingStandard:'ANSI',title:'FLASHLIGHT ASSEMBLY',number:'10-F123',company:'D&M ENGINEERING',revision:'A',bomScope:'partsOnly'}});

test('first native assembly sheet inherits legacy page/title settings without source or legacy mutation',()=>{
 const assembly=fixture(),source=JSON.stringify(assembly),doc=ensureAssemblyDrawingDoc(assembly);
 assert.equal(doc.size,'Letter');assert.equal(doc.units,'in');assert.equal(doc.scale,'1:4');assert.equal(doc.draftingStandard,'ANSI');assert.equal(doc.title.title,'FLASHLIGHT ASSEMBLY');assert.equal(doc.title.number,'10-F123');
 assert.deepEqual(doc.views.map(v=>v.dir),['front','top','right','iso']);
 assert.equal(JSON.stringify({...assembly,drawing:undefined}),source);
 const svg=sceneToSvg(buildSheetScene(doc,{model:assembly}));assert.match(svg,/279\.4mm/);assert.match(svg,/FLASHLIGHT ASSEMBLY/);assert.match(svg,/10-F123/);
 const cold=JSON.parse(JSON.stringify(assembly));assert.equal(sceneToSvg(buildSheetScene(ensureAssemblyDrawingDoc(cold),{model:cold})),svg);
});

test('existing owned drawing remains authoritative over later legacy settings and empty authored views',()=>{
 const assembly=fixture(),doc=ensureAssemblyDrawingDoc(assembly);
 doc.size='A2';doc.units='mm';doc.scale='1:2';doc.title.title='AUTHORED';doc.views=[];doc.notes=[{id:'note',x:40,y:60,text:'SOURCE NOTE'}];
 const before=JSON.stringify(doc);assembly.drawingSettings={size:'Letter',units:'in',scale:[1,4],title:'LEGACY CHANGED'};
 assert.equal(ensureAssemblyDrawingDoc(assembly),doc);assert.equal(JSON.stringify(doc),before);
});

test('invalid legacy settings use sheet defaults; finite ratio and independent metadata fields are supported',()=>{
 const assembly={name:'SOURCE',drawingSettings:{size:'bad',units:'bad',scale:[1,0],projection:'first',title:'',number:'',precision:3}};
 const doc=ensureAssemblyDrawingDoc(assembly);assert.equal(doc.size,'A3');assert.equal(doc.units,'mm');assert.equal(doc.scale,'fit');assert.equal(doc.projection,'first');assert.equal(doc.title.title,'SOURCE');assert.equal(doc.precision,3);
});

test('Drawing opens the native assembly sheet immediately without rewriting the model',()=>{
 const assembly=fixture(),events=[];
 const [source]=modelerFunctionTexts(['showAssemblyDrawingSettings']);
 const show=Function('E','setMode',source+';return showAssemblyDrawingSettings;')({assembly},mode=>{
   events.push(mode);
   ensureAssemblyDrawingDoc(assembly);
 });
 show();
 assert.deepEqual(events,['drawing']);
 assert.equal(assembly.drawing.size,'Letter');
 assert.equal(assembly.drawing.title.number,'10-F123');
 assert.equal(assembly.customProperties,undefined);
});

test('new sheets follow the document standard and preserve the saved choice',()=>{
 for(const [length,standard,projection] of [['mm','ISO','first'],['in','ANSI','third']]){
   const assembly={name:'Table',context:{units:{length}}};
   const doc=ensureAssemblyDrawingDoc(assembly);
   assert.deepEqual([doc.units,doc.draftingStandard,doc.projection],[length,standard,projection]);
   doc.units='cm';doc.projection='third';
   const restored=JSON.parse(JSON.stringify(assembly));
   assert.deepEqual(ensureAssemblyDrawingDoc(restored),doc);
 }
});
test('entering Drawing closes the parts list before swapping the viewport',()=>{
 const [source,fit]=modelerFunctionTexts(['setMode','fitPreview']);
 const E={docType:'assembly',mode:'3d',evalCard:'bom'},events=[];
 const noOp=()=>{};
 const classList={contains:()=>false,toggle:noOp};
 const root={classList,querySelector:()=>({appendChild:noOp}),querySelectorAll:()=>[]};
 const context={E,root,document:{body:{classList}},hidePickCycle:noOp,dismissProfileOffer:noOp,
   syncSelectionFilters:noOp,closeEvalCard:()=>{events.push('close');E.evalCard=null;},
   swapView:()=>events.push('swap'),syncModelPlane:noOp,layout3DHost:noOp,invalidateDrawing:noOp,
   drawingDocument:()=>({seeded:true}),drawingSheet:()=>({setTool:noOp}),syncTools:noOp,syncCoach:noOp,
   syncSheetPanel:noOp,fitDrawingOnOpen:noOp,drawSketch:noOp};
 Function(...Object.keys(context),fit+'\n'+source+';setMode("drawing");')(...Object.values(context));
 assert.deepEqual(events,['close','swap']);
 assert.equal(E.evalCard,null);
});

test('assembly visibility rules hide sketch controls while permitting the native Drawing canvas and mode tabs',()=>{
 const css=stylesSource();
 const assemblyRule=css.slice(css.indexOf('/* Nothing in an assembly is sketched'),css.indexOf('/* the history list scrolls itself'));
 assert.match(assemblyRule,/#modeler\.md-assembly:not\(\.md-isdrawing\) #mdCanvas,/);
 assert.match(assemblyRule,/#modeler\.md-assembly:not\(\.md-isdrawing\) \.md-hint,/);
 assert.match(assemblyRule,/#modeler\.md-assembly:not\(\.md-isdrawing\) \.md-3dhost/);
 assert.doesNotMatch(assemblyRule,/#modeler\.md-assembly #mdModes\s*\{/);
 assert.match(assemblyRule,/button\[data-mode="2d"\]/);assert.match(assemblyRule,/button\[data-mode="split"\]/);
 assert.doesNotMatch(assemblyRule,/button\[data-mode="drawing"\]/);
});
