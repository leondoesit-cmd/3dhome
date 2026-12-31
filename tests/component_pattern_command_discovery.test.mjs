import { modelerFunctionTexts } from "./helpers/modeler_source.mjs";
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {PRO_CATALOG,proTools,proLabel} from '../js/pro_catalog.js';
import {toolPlace} from '../js/studio_tasks.js';
import {buildCommandCatalog,commandUnavailableReason} from '../js/modeler_commands.js';
import {sourceFunctionText} from './helpers/source_function.mjs';

const [runCommandSource] = modelerFunctionTexts(["runCommand"]);
const ribbon=fs.readFileSync(new URL('../js/pro_ribbon.js',import.meta.url),'utf8');
function catalog(editor){return buildCommandCatalog({t:x=>x,editor,closedSketchProfile:()=>null,activeParts:()=>[]});}
test('current Assembly ribbon, Allcommands lookup and ordinary Cmd names reach all three real handlers',()=>{
 const group=PRO_CATALOG.model.tabs.find(([tab])=>tab==='Assembly')[1].find(([name])=>name==='Component patterns');assert.ok(group);
 const E={docType:'assembly',assembly:{components:[{id:'seed'},{id:'carrier'}],componentPatterns:[{id:'p'}]}},calls=[];
 const commands=catalog(E);
 const run=new Function('E','commandUnavailableReason','DIRECT_COMMAND_TOOLS','openComponentPatternForm','closeCommandSearch','syncCommandManager','runDrawingAnnotationCommand','EVALUATE_COMMANDS',runCommandSource+';return runCommand;')(E,id=>commandUnavailableReason(id,commands),{},mode=>calls.push(mode),()=>{},()=>{},()=>false,{});
 const api=new Function('toolPlace','he','proTools','proLabel','L','runProBinding','syncActive',['editorToolNames','editorToolNamed','suggestTools'].map(n=>sourceFunctionText(ribbon,n)).join('\n')+';return {editorToolNamed,suggestTools};')(toolPlace,()=>false,proTools,proLabel,x=>x,bind=>run(bind.split(':')[1]),()=>{});
 const entries=[['componentpattern','Pattern from a feature','create'],['editcomponentpattern','Edit Component Pattern','edit'],['removecomponentpattern','Remove Component Pattern','remove']];
 for(const [id,label,mode] of entries){
  assert.ok(group[1].some(t=>t.bind==='mcmd:'+id));
  for(const query of [label,id,proLabel(label,'he')]){const tool=api.editorToolNamed('model',query);assert.equal(tool?.bind,'mcmd:'+id);const result=api.suggestTools('model',query).find(t=>t.label===label);assert.ok(result);result.run();assert.equal(calls.at(-1),mode);}
  assert.equal(api.editorToolNamed('plan',label),null);
 }
 assert.equal(calls.length,9);
});
test('availability follows document and eligible real occurrences; edit/remove require a recipe without changing authoring',()=>{
 const E={docType:'part',assembly:{components:[{id:'seed'},{id:'carrier'}]}};let commands=catalog(E),before=JSON.stringify(E);
 for(const id of ['componentpattern','editcomponentpattern','removecomponentpattern'])assert.equal(commandUnavailableReason(id,commands),'cmdNeedAssembly');assert.equal(JSON.stringify(E),before);
 E.docType='assembly';commands=catalog(E);assert.equal(commandUnavailableReason('componentpattern',commands),'');
 for(const id of ['editcomponentpattern','removecomponentpattern'])assert.equal(commandUnavailableReason(id,commands),'Create a Component Pattern first');
 for(const invalid of [{componentPattern:{patternId:'x'}},{asm:{components:[]}},{suppressed:true}]){E.assembly.components[1]={id:'carrier',...invalid};assert.match(commandUnavailableReason('componentpattern',commands),/linear pattern of holes or cuts/);}
 E.assembly.components[1]={id:'carrier'};E.assembly.componentPatterns=[{id:'p'}];before=JSON.stringify(E);
 for(const id of ['componentpattern','editcomponentpattern','removecomponentpattern'])assert.equal(commandUnavailableReason(id,commands),'');assert.equal(JSON.stringify(E),before);
});
