import { modelerFunctionTexts } from "./helpers/modeler_source.mjs";
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {toolboxFastener} from '../js/cad_toolbox.js';
import {assemblyToolboxDocument,hasSingleToolboxKernelRecipe} from '../js/cad_assembly_toolbox.js';
import {nativeSolidSummary} from '../js/core/native_solid_summary.js';
import {treeIssueText} from '../js/tree_issue_strings.js';
import {occurrenceDependencyId,mateDependencyId} from '../js/core/dependency_visualization.js';

const [assemblyTreeModelSource] = modelerFunctionTexts(["assemblyTreeModel"]);

function treeRow(def) {
  const component={id:1,name:'Fastener',def};
  const context={E:{assembly:{components:[component]},componentSel:[]},
    componentDef:c=>c.def,isSubassembly:()=>false,activeParts:d=>d?.parts||[],hasSingleToolboxKernelRecipe,nativeSolidSummary,treeIssueText,
    assemblyTreeNode:x=>x,assemblyCollapsed:()=>false,planeTreeRows:()=>[],ASSEMBLY_ORIGIN_ID:0,occurrenceDependencyId,mateDependencyId,
    t:x=>x,tf:x=>x,countLabel:(n)=>`${n} solids`,freedomLabel:()=>'',componentFreedom:()=>null};
  const build=Function(...Object.keys(context),'return ('+assemblyTreeModelSource+')')(...Object.values(context));
  return build().nodes.find(n=>n.id==='section:components').children[0];
}

for(const kind of ['shcs','ansi-pan-cross']) test(`${kind} native Toolbox tree represents one body rather than head/shaft/cutters`,()=>{
  const generated=toolboxFastener({kind,sizeKey:kind==='shcs'?'M6':'5/16',lengthMm:40,lod:2});
  const def=JSON.parse(JSON.stringify(assemblyToolboxDocument(generated)));
  def.rollback=null;
  def.parts[0].meshData={nativeSolidCount:1};
  assert.ok(def.parts.length>1,'recipe has multiple disposable projections');
  const row=treeRow(def);
  assert.equal(row.detail,'1 solids');
  assert.equal(row.children.length,1,'transparent cutter is not listed as an independent solid');
  assert.equal(row.children[0].name,def.features[0].name);
  assert.equal(row.children[0].targetId,1,'body row still selects its occurrence');
});

test('mixed native history and unrelated body records are not collapsed to one Toolbox body',()=>{
  const def=assemblyToolboxDocument(toolboxFastener({kind:'shcs',sizeKey:'M6',lengthMm:40,lod:2}));
  def.features.push({id:'second-body',type:'extrude'});
  def.parts.push({id:'second-body-part',kind:'box',featureId:'second-body'});
  def.parts.forEach(part=>{part.meshData={nativeSolidCount:1};});
  const row=treeRow(def);
  assert.equal(row.detail,`${def.parts.filter(part=>!part.previewOnly && !part.suppressed).length} solids`);
  assert.equal(row.children.length,def.parts.length);
});

test('rolled-back Toolbox projection records keep their current body listing',()=>{
  const def=assemblyToolboxDocument(toolboxFastener({kind:'shcs',sizeKey:'M6',lengthMm:40,lod:2}));
  def.rollbackIndex=0;
  assert.equal(treeRow(def).children.length,def.parts.length);
});

test('an unevaluated Toolbox recipe reports projections until native solids have been measured',()=>{
  const def=assemblyToolboxDocument(toolboxFastener({kind:'shcs',sizeKey:'M6',lengthMm:40,lod:2}));
  const row=treeRow(def);
  assert.equal(row.detail,'1 body projection · solid count not yet measured');
  assert.equal(row.children.length,1);
});
