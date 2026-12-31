import { addVariable, nameAvailable } from "../js/sketch_equations.js";
import { t } from "../js/modeler_strings.js";
import { editorCount } from "../js/modeler/editor_counts.js";
import test from "node:test";
import assert from "node:assert/strict";
import { resolveEquations, collectSymbols, symbolKind } from "../js/sketch_equations.js";
import { parseSketchDimensionEntry } from "../js/core/sketch_dimension_entry.js";
import { exportVariablesCsv, planVariablesImport, applyVariablesImport } from "../js/core/variables_csv.js";
import { recordIssues } from "../js/core/tree_issue_marks.js";
import { publishRebuildStatus } from "../js/core/parametric_rebuild.js";
import { sketchDiagnostics } from "../js/core/rebuild.js";
import { draftHasContent } from "../js/modeler_draft.js";
import { copyDefaults, copyOccurrence, copyTransforms, besideOffset } from "../js/core/assembly_copies.js";
import { drawSketchDimensions } from "../js/sketch_dimensions.js";
import { modelerSource } from "./helpers/modeler_source.mjs";
import { sourceFunctionText } from "./helpers/source_function.mjs";

function table() {
  const variables = [
    {name:"Width", expr:"1200", exprUnit:"mm", kind:"length"},
    {name:"Depth", expr:"600", exprUnit:"mm", kind:"length"},
    {name:"Ratio", expr:"Width / Depth", exprUnit:"number", kind:"number"},
    {name:"Tilt", expr:"90", exprUnit:"deg", kind:"angle"},
    {name:"Double", expr:"Width * 2", exprUnit:"mm", kind:"length"}
  ];
  const def = {variables, sketches:[], context:{units:{length:"mm"}}};
  resolveEquations(def);
  const symbols = collectSymbols(def);
  const entry = parseSketchDimensionEntry("Width / 2 + 5", {type:"distance"}, "mm",
    ref => symbols.get(ref).node.value, ref => symbolKind(symbols.get(ref)));
  def.sketches.push({id:"s", constraints:[{type:"distance", name:"Rail", ...entry}]});
  return def;
}

test("1. The table keeps its dimensions across a display change and a CSV round trip", () => {
  const def = table();
  assert.equal(def.sketches[0].constraints[0].value, 60.5);
  def.context.units.length = "in";
  const result = resolveEquations(def);
  assert.deepEqual(result.errors, []);
  assert.deepEqual([...result.values.values()], [120,60,2,90,240,60.5]);
  const target = {variables:[], sketches:[{id:"s", constraints:[{name:"Rail", type:"distance", value:1}]}]};
  const plan = planVariablesImport(target, exportVariablesCsv(def));
  assert.ok(plan.ok, JSON.stringify(plan.rows));
  applyVariablesImport(target, plan, () => "new");
  assert.deepEqual(resolveEquations(target).values, result.values);
  assert.equal(target.sketches[0].constraints[0].exprUnit, "mm");
  assert.deepEqual(target.variables.map(v => [v.kind,v.exprUnit]), def.variables.map(v => [v.kind,v.exprUnit]));
});

test("1. Old formulas retain centimetre arithmetic and new formulas reject two lengths multiplied", () => {
  const def = table();
  def.variables.push({name:"Old",expr:"Width * Depth + 5"}, {name:"New",expr:"Width * Depth",exprUnit:"mm",value:4});
  const result = resolveEquations(def);
  assert.equal(result.values.get("Old"), 7205);
  assert.match(result.errors[0].message, /multiply two measurements/);
  assert.equal(def.variables.at(-1).value, 4);
});

test("4. Free sketch movement is informational", () => {
  const sketch = {id:"s",points:[{id:"a",x:0,y:0},{id:"b",x:10,y:0}],entities:[{id:"l",type:"line",a:"a",b:"b"}],constraints:[]};
  const {issues} = sketchDiagnostics({sketches:[sketch]}, {});
  assert.equal(issues.find(issue => issue.code === "under-constrained-sketch")?.severity, "info");
  const empty = {id:"empty", points:[], entities:[]};
  publishRebuildStatus({sketches:[sketch, empty]}, {issues});
  assert.equal(empty.status, "empty");
  assert.deepEqual(recordIssues(sketch), []);
  sketch.diagnostics.push({severity:"warning",message:"Repeated constraint"});
  assert.equal(recordIssues(sketch).length,1);
});

test("6. Drafts distinguish an empty working sketch from authored data", () => {
  assert.equal(draftHasContent({def:{sketches:[{entities:[]}],variables:[]}}),false);
  for (const def of [{parts:[{}]},{features:[{}]},{sketches:[{points:[{}]}]},{sketches:[{entities:[{}]}]}])
    assert.equal(draftHasContent({def}),true);
  assert.equal(draftHasContent({assembly:{components:[{}]}}),true);
});

test("9. The projected sheet includes a large part and a panned view", () => {
  const reach = new Function(sourceFunctionText(modelerSource(),"sketchSheetReach")+";return sketchSheetReach")();
  assert.ok(reach(5,{points:[{x:250,y:0}]},[]) > 250);
  assert.ok(reach(5,{points:[]},[{u:-730,v:120}]) > 730);
});

test("10. Coincident labels separate without changing the stored offsets", () => {
  const sketch = {points:[{id:"a",x:0,y:0},{id:"b",x:10,y:0}],constraints:[1,2].map(id=>({id,type:"distance",a:"a",b:"b",value:10,offset:0}))};
  const before = structuredClone(sketch), labels = [];
  const ctx = {save(){},restore(){},beginPath(){},moveTo(){},lineTo(){},stroke(){},measureText(){return {width:20}},fillText(text,x,y){labels.push({x,y})}};
  drawSketchDimensions(ctx,sketch,1,(x,y)=>({x,y}));
  assert.equal(labels.length,2);
  assert.ok(labels[0].y - 12 > 20);
  assert.ok(Math.abs(labels[1].y-labels[0].y) >= 16);
  assert.deepEqual(sketch,before);
});

test("13. Four legs use signed centre spacing and independent instances with the original rotation", () => {
  const seed = {id:1,modelKey:"leg",grounded:true,transform:{x:10,y:5,z:20,ry:30},def:{parts:[{}]}};
  const defaults = copyDefaults({x0:7,x1:13,y0:0,y1:70,z0:17,z1:23});
  assert.equal(defaults.xStep,11);
  assert.equal(copyTransforms(seed,defaults).length,1);
  const poses = copyTransforms(seed,{...defaults,xStep:120,zCount:2,zStep:-50});
  assert.deepEqual(poses.map(p => [p.x,p.z,p.ry]),[[130,20,30],[10,-30,30],[130,-30,30]]);
  const copy = copyOccurrence(seed,poses[0],2);
  assert.equal(copy.modelKey,seed.modelKey);
  assert.equal(copy.grounded,false);
  assert.notEqual(copy.def,seed.def);
  assert.equal(copyTransforms(seed,{...defaults,xCount:2.5}),null);
});

test("14. A wide off-centre insert clears the previous component", () => {
  assert.equal(besideOffset(null,{x0:-60}),0);
  assert.equal(besideOffset({x1:80},{x0:-60}),145);
});

test("Editing a variable after a display change keeps its expression unit", () => {
  const variable = {id:"w",name:"Width",expr:"430",exprUnit:"mm",kind:"length"};
  const E = {def:{variables:[variable],sketches:[],context:{units:{length:"in"}}}};
  const fields = {};
  const context = {
    E, t, resolveEquations, modelLengthUnit:()=>"in", modelLengthText:String,
    getLang:()=>"en", cadflowText:t, chooseVariablesFile(){}, openVariablesExport(){},
    pushUndo(){}, resolveSketch(){}, refreshAll(){}, btn:()=>({}),
    el(tag, className) {
      const element = {dataset:{}, appendChild(){}, setAttribute(){},
        addEventListener(event, fn){this[event]=fn;}};
      fields[className] = element;
      return element;
    },
  };
  const build = Function(...Object.keys(context),sourceFunctionText(modelerSource(),"buildEquationList")+";return buildEquationList")(...Object.values(context));
  build({appendChild(){}});
  fields["md-dim-value"].value = "430+1";
  fields["md-dim-value"].change();
  assert.equal(variable.exprUnit,"mm");
  assert.ok(Math.abs(variable.value-43.1)<1e-9);
  fields["md-var-kind"].value = "angle";
  fields["md-var-kind"].change();
  assert.equal(variable.exprUnit,"deg");
  assert.equal(variable.value,431);
});

test("2. Adding a variable selects the generated name on the newly rendered row", () => {
  let button, focused = false, selected = false;
  const E = {def:{variables:[]}};
  const host = {appendChild(){},querySelector(selector) {
    assert.ok(selector.includes(E.def.variables[0].id));
    return {focus(){focused = true;}, select(){selected = true;}};
  }};
  const context = {E, t, addVariable, nameAvailable, modelLengthText:cm=>String(cm*10), modelLengthUnit:()=>"mm",
    resolveSketch(){}, pushUndo(){}, refreshAll(){}, requestAnimationFrame:fn=>fn(), cadflowText:t,
    el:()=>({}), btn:(label,run)=>{if(label.includes(t("addVariable"))) button = run;},
    chooseVariablesFile(){}, openVariablesExport(){}};
  new Function(...Object.keys(context),sourceFunctionText(modelerSource(),"buildEquationList")+";return buildEquationList")(...Object.values(context))(host);
  button();
  assert.ok(focused && selected);
  assert.equal(E.def.variables[0].expr, "1000");
  assert.equal(E.def.variables[0].exprUnit, "mm");
});

test("3. A new assembly inherits the new part's display units", () => {
  const create = new Function("t","newDef",sourceFunctionText(modelerSource(),"newAssembly")+";return newAssembly");
  for (const length of ["in","mm"]) {
    const units = {length,precision:2};
    assert.deepEqual(create(t,()=>({context:{units}}))().context.units,units);
  }
});

test("5 and 7. Singular counts and the sketch prompt use ordinary language", () => {
  assert.equal(editorCount(1,"mdSteps"),"1 step");
  assert.equal(editorCount(1,"profileLoops"),"1 closed loop");
  assert.equal(editorCount(1,"profileRegions"),"1 enclosed region");
  assert.equal(editorCount(1,"sketchesSelected"),"1 sketch selected");
  assert.equal(editorCount(4,"sketches"),"4 sketches");
  assert.match(t("needSketchThenFeature"), /choose a tool such as Extrude or Revolve/);
});
