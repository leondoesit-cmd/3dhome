import test from "node:test";
import assert from "node:assert/strict";
import { featureField, holePlacementStatus } from "../js/modeler_feature_form.js";
import { featureTreeContext } from "../js/core/feature_browse.js";
import { holeCutRecords } from "../js/core/hole_geometry.js";
import { t as modelText } from "../js/modeler_strings.js";
import { setLang } from "../js/i18n.js";
import { createDrawingController } from "../js/modeler_drawing.js";
import { ensureSheetDoc, measureDim } from "../js/cad_sheet.js";
import { tessellateParts } from "../js/core/part_tessellate.js";
import { ensureAssemblyDrawingDoc } from "../js/core/assembly_drawing_settings.js";
import { modelerFunctionTexts } from "./helpers/modeler_source.mjs";
import { holeCallouts, calloutText, calloutTextById } from "../js/core/hole_callout.js";
import { sizeCutSheetCanvas } from "../js/cabinet/preview_fit.js";
import { showCabinetPanelSelection } from "../js/ui_cabinet_panel_selection.js";
import { cutCSV, quote } from "../js/nest.js";
import { makeSpec, roleLabelHe } from "../js/cabinet.js";
import { registerEditor, runProductionTool, showShopPackage } from "../js/pro_shell.js";
import { parseBinding } from "../js/pro_catalog.js";

test("a length field keeps the words and unit in separate caption elements before the control", () => {
  function el(tagName, className, textContent) {
    return {tagName, className, textContent, dataset:{}, children:[], classList:{add(){},remove(){}},
      appendChild(child) { this.children.push(child); },
      setAttribute(key,value) { this[key] = value; },
      removeAttribute() {}, setCustomValidity() {}, addEventListener() {}};
  }
  const host = el("div");
  const input = featureField(host, {key:"thickness", label:"Wall thickness", type:"number", unit:"length"}, 1, {el, units:{length:"mm"}});
  const [caption, control] = host.children[0].children;
  assert.equal(control, input);
  assert.deepEqual(caption.children.map(node => node.textContent), ["Wall thickness", "mm"]);
  assert.equal(input["aria-label"], "Wall thickness");
});

test("a missing hole position gives the flat-face instruction in both languages", async t => {
  globalThis.document = {documentElement:{}, querySelectorAll:()=>[]};
  t.after(async () => { await setLang("en"); delete globalThis.document; });
  let error;
  try { holeCutRecords({layout:"sketch"}, {points:[], entities:[]}); }
  catch (caught) { error = caught; }
  assert.match(holePlacementStatus(error, modelText), /Click a flat face to place a hole/);
  await setLang("he");
  assert.match(holePlacementStatus(error, modelText), /לחצו על פאה שטוחה כדי למקם קדח/);
  assert.equal(holePlacementStatus(new Error("Invalid diameter"), modelText), "Invalid diameter");
});

test("through-all holes and cuts omit depth, blind features keep it", () => {
  for (const type of ["hole", "extrudeCut"]) {
    const feature = {type, params:{depth:60, diameter:0.66, endCondition:"through-all"}};
    const describe = () => featureTreeContext(feature, {}, n => n * 10 + " mm");
    assert.doesNotMatch(describe(), /Depth|600 mm/);
    assert.match(describe(), /through all/);
    feature.params.endCondition = "blind";
    assert.match(describe(), /Depth 600 mm/);
  }
});

function plateSheet(model = {
    parts:[{kind:"box",x0:0,x1:12,y0:0,y1:1.5,z0:0,z1:6}],
    features:[2,10].map((u,i) => ({
      id:"hole"+i, type:"hole", params:{diameter:0.66, endCondition:"through-all", centres:[{u,v:3}]}
    }))
  }) {
  const doc = ensureSheetDoc(model);
  const sheet = createDrawingController({
    doc:()=>doc, bodies:()=>tessellateParts(model.parts), bodiesToken:()=>1,
    holeCallouts:()=>holeCallouts(model), callouts:()=>calloutTextById(model),
    pushUndo(){}, t:key=>key, markDirty(){}, refresh(){}, flash(){}
  });
  return {model, doc, sheet};
}

test("assembly drawing commands ignore the resident part", () => {
  const {model} = plateSheet();
  const E = {docType:"part", def:model, assembly:{components:[]}};
  const doc = ensureAssemblyDrawingDoc(E.assembly);
  const noop = () => {};
  const bodies = () => tessellateParts([{kind:"box",x0:0,x1:6,y0:0,y1:2,z0:0,z1:4}]);
  const context = {E, createDrawingController, drawingDocument:()=>E.docType==="assembly"?doc:model.drawing,
    drawingTopology:noop, drawingBodies:bodies, drawingViewBodies:bodies, drawingTopologyAllowed:()=>true, drawingViewSourceToken:()=>1,
    drawingViewSourceIssue:noop, resolveDrawingViewSource:()=>({status:"host"}), explicitDrawingPose:noop,
    assemblyHasExplodedOffsets:()=>false, assemblyDrawingBOMRows:()=>[], assemblyDrawingBalloonTargets:()=>[],
    assemblyExplodeLines:()=>[], sheetTitleMeta:()=>({}), drawingMaterialName:noop,
    holeCallouts, calloutText, calloutTextById, pushUndo:noop, flash:noop, t:key=>key,
    sheetPrompt:noop, sheetForm:noop, currentHistoryNode:noop, chooseDrawingImage:noop,
    chooseDrawingProjectImage:noop, drawingPresetAction:noop,
    drawSketch:noop, syncSheetPanel:noop, syncStatus:noop, syncModelerMobile:noop};
  const [source] = modelerFunctionTexts(["drawingSheet"]);
  const sheet = Function(...Object.keys(context), source+";return drawingSheet()")(...Object.values(context));
  E.docType = "assembly";
  sheet.autoDimension();
  assert.ok(doc.dims.length);
  assert.deepEqual(doc.notes, []);
  assert.equal(sheet.addHoleCallouts(), 0);
  sheet.seedDrawing();
  assert.deepEqual(doc.notes, []);
  doc.notes.push({id:"old",feature:"hole0",text:"Saved note",x:10,y:10});
  sheet.invalidateLayout();
  assert.equal(sheet.scene().notes.get("old").dangling, true);
});

test("Hole Callouts respects grouped notes before and after reopening a plate", () => {
  const {model, doc, sheet} = plateSheet();
  sheet.autoDimension();
  assert.match(doc.notes[0].text, /2× Ø6\.6/);
  const saved = JSON.stringify(model);
  sheet.addHoleCallouts();
  assert.equal(doc.notes.length, 1);
  const reopened = JSON.parse(saved);
  const {sheet:controller} = plateSheet(reopened);
  controller.addHoleCallouts();
  assert.equal(reopened.drawing.notes.length, 1);
});

test("a grouped note's arrow follows its hole when Hole Callouts runs again", () => {
  const {model, doc, sheet} = plateSheet();
  sheet.autoDimension();
  const at = {...doc.notes[0].leader};
  model.features[0].params.centres[0].u += 1;
  sheet.relayout();
  Object.assign(doc.notes[0].leader, at); // the arrow a saved sheet still has
  sheet.addHoleCallouts();
  assert.equal(doc.notes.length, 1);
  assert.ok(Math.abs(Math.abs(doc.notes[0].leader.u - at.u) - 1) < 1e-6, JSON.stringify([at, doc.notes[0].leader]));
});

test("a new plate sheet measures each axis once and counts holes across features", () => {
  const {doc, sheet, model} = plateSheet();
  sheet.seedDrawing();
  const sizes = doc.dims.map(dim => [doc.views.find(v=>v.id===dim.viewId).dir, measureDim(dim)*10]);
  assert.deepEqual(sizes, [["front",120],["front",15],["top",60]]);
  assert.equal(doc.notes.length, 1);
  assert.match(doc.notes[0].text, /2× Ø6\.6/);
  assert.equal(doc.notes[0].leader.viewId, doc.views.find(v=>v.dir==="top").id);
  model.features.push({id:"other", type:"hole", params:{diameter:0.8, centres:[{u:6,v:3}]}});
  sheet.relayout();
  sheet.relayout();
  assert.equal(doc.dims.length, 3);
  assert.equal(doc.notes.length, 2);
  assert.match(doc.notes[1].text, /Ø8/);
});

test("opening stored dimensions leaves them intact until re-layout, which keeps manual annotations", () => {
  const {doc, sheet} = plateSheet();
  doc.seeded = true;
  sheet.autoDimension(true);
  doc.notes.push({id:"manual", text:"Finish", x:12, y:20});
  const saved = structuredClone(doc);
  sheet.scene();
  assert.deepEqual(doc, saved);
  sheet.relayout();
  assert.equal(doc.dims.length, 3);
  assert.equal(doc.notes[0].text, "Finish");
  assert.equal(doc.notes.length, 2);
});

test("each material keeps its sheet details in a row below its own select", async t => {
  globalThis.window = new EventTarget();
  globalThis.document = Object.assign(new EventTarget(), {
    getElementById:()=>null, querySelector:()=>null, querySelectorAll:()=>[],
    createElement:tag=>({tag,children:[],appendChild(child){this.children.push(child);}})
  });
  t.after(()=>{delete globalThis.window; delete globalThis.document;});
  const {materialPicker} = await import("../js/ui_nest.js");
  const picker = {tag:"select"};
  const group = materialPicker("Carcass", picker, {l:244,w:122,t:1.8,price:184});
  const [row,meta] = group.children;
  assert.equal(row.children[0],picker);
  assert.match(meta.textContent,/2440×1220×18/);
  assert.equal(materialPicker("Mixed",picker,null).children.length,1);
});

test("the cut sheet fits its content width at high pixel density and the selection bar hides when empty", () => {
  const canvas = {clientWidth:234, parentElement:{clientWidth:250}, style:{}};
  sizeCutSheetCanvas(canvas, {l:244,w:122}, 2);
  assert.equal(canvas.width,468);
  assert.equal(canvas.height,234);
  assert.equal(canvas.style.height,"117px");
  const status = {dataset:{}};
  showCabinetPanelSelection(status, []);
  assert.equal(status.hidden,true);
  assert.equal(status.textContent,"");
});

test("cut list uses the requested language without changing production IDs", () => {
  const cabinet = {id:"cab", w:60, d:58, h:82, type:"cabsys", cab:makeSpec("k_base_door")};
  const q = quote([cabinet], {useStock:false});
  const part = q.nest.groups.flatMap(g=>g.sheets.flatMap(s=>s.place)).find(p=>p.p.role==="side").p;
  for (const [en, name] of [[true,"Side"],[false,"דופן"]]) {
    const csv = cutCSV(q,en);
    const row = csv.split("\r\n").find(line=>line.includes(part.id));
    assert.ok(row.includes(name));
    assert.ok(row.includes(part.id));
    assert.equal(part.role,"side");
  }
  assert.equal(roleLabelHe("fixedShelf",true),"Fixed shelf");
  assert.equal(roleLabelHe("divider",false),"מחיצה");
});

test("production sections, export buttons and Send to shop follow the editor or an open window", async () => {
  const cabinet = {id:"active",cab:{}};
  let designer = true, held, scope, open = false; // the window's cabinet, and what the user has it count
  registerEditor("cab", {isOpen:()=>designer, editing:()=>cabinet});
  const nest = {
    isNestOpen:()=>open,
    nestCabinet:()=>held,
    openNest(item) { open=true; held=scope=item; },
    nestScopeLabel:()=>scope ? "This cabinet" : "Every cabinet in the plan"
  };
  const load = async () => nest;
  const status = {};
  const actions = [];
  const doc = {
    querySelector:selector=>({selector,click:()=>actions.push([selector,scope])}),
    getElementById:id=>id==="nzProductionPackageStatus" ? status : null
  };
  for (const item of [cabinet,null]) {
    designer = !!item;
    for (const binding of ["nest:#nzQuote","nestgo:#nzPo","nestgo:#nzCsv","nestgo:#nzDrill"]) {
      open = false;
      await runProductionTool(parseBinding(binding), target=>actions.push([target.selector,scope]),doc,load);
      assert.deepEqual(actions.pop(),[binding.split(":")[1],item]);
    }
    open = false;
    await showShopPackage("Review",doc,load);
    assert.equal(scope,item);
    assert.equal(status.textContent,nest.nestScopeLabel()+" · Review");
    scope = item ? null : cabinet;
    const chosen = scope;
    await runProductionTool(parseBinding("nestgo:#nzPo"),null,doc,load);
    await showShopPackage("Review",doc,load);
    assert.equal(scope,chosen);
    assert.equal(status.textContent,nest.nestScopeLabel()+" · Review");
  }
});
