import test from "node:test";
import assert from "node:assert/strict";
import { applyVariablesImport, decodeCsvBytes, exportVariablesCsv, parseCsv, planVariablesImport } from "../js/core/variables_csv.js";
import { collectSymbols, dimensionUnit, nameAvailable, renameSymbol, resolveEquations } from "../js/sketch_equations.js";
import { parseSketchDimensionEntry } from "../js/core/sketch_dimension_entry.js";
import { modelerSource } from "./helpers/modeler_source.mjs";
import { sourceFunctionText } from "./helpers/source_function.mjs";

const model = () => {
  const def = {
    context: { units: { length: "mm" } },
    variables: [{ id: "a", name: "Width", expr: "430mm" }, { id: "b", name: "גובה_שולחן", expr: "Width / 2" }, { id: "c", name: "Back", expr: "-Width + max(2, 3)" }, { id: "d", name: "n", expr: "-4" }],
    sketches: [{ id: "s", constraints: [{ id: "k1", type: "distance", name: "Leg", value: 7 }, { id: "k2", type: "distance", name: "Rail", value: 1, expr: "Width * 2" }, { id: "k3", type: "angle", name: "Tilt", value: 30 }] }],
  };
  resolveEquations(def);
  return def;
};
const statuses = plan => plan.rows.map(row => row.status + (row.error ? ":" + row.error : ""));
let ids = 0;
const importInto = (def, text) => { const plan = planVariablesImport(def, text); return { plan, applied: applyVariablesImport(def, plan, () => "new" + ++ids) }; };

test("units and Hebrew names work in a variable, and a rename carries its users along", () => {
  const def = model();
  assert.equal(def.variables[0].value, 43);
  assert.equal(def.variables[1].value, 21.5);
  assert.equal(renameSymbol(def, def.variables[0], "רוחב"), 3);
  assert.equal(def.sketches[0].constraints[1].expr, "רוחב * 2");
  assert.deepEqual(resolveEquations(def).errors, []);
});

test("export then import changes nothing, in both number styles", () => {
  for (const decimalComma of [false, true]) {
    const def = model(), before = JSON.stringify(def), text = exportVariablesCsv(def, { decimalComma });
    assert.equal(text.charCodeAt(0), 0xfeff);
    const { plan, applied } = importInto(def, text);
    assert.deepEqual(statuses(plan), Array(7).fill("same"), text);
    assert.equal(applied, 0);
    assert.equal(JSON.stringify(def), before);
  }
});

test("a formula-like cell is neutral in the file and comes back exactly", () => {
  const text = exportVariablesCsv(model());
  assert.match(text, /"'-Width \+ max\(2, 3\)"/);
  assert.match(text, /\r\nn,Variable,-4,,-4\r\n/);
  for (const row of parseCsv(text).rows) for (const cell of row.cells) assert.doesNotMatch(cell, /^[=+@]|^-(?!\d)/);
  const empty = { variables: [], sketches: [] };
  const { plan } = importInto(empty, "Name,Expression\r\nW,2\r\nX,'-W+1\r\nY,=W*3");
  assert.equal(plan.ok, true);
  assert.deepEqual(empty.variables.map(v => [v.name, v.expr, v.value]), [["W", "2", 2], ["X", "-W+1", -1], ["Y", "W*3", 6]]);
});

test("quoted cells, blank lines, Hebrew headers and marks from a spreadsheet are read", () => {
  const def = model();
  const { plan } = importInto(def, '\ufeffשם,סוג,ביטוי,יחידה\r\n\r\n"Width",משתנה,"500",מ״מ\r\n\u200fעומק\u200f,,"max(Width, 3)",\r\n');
  assert.deepEqual(statuses(plan), ["change", "add"]);
  assert.deepEqual(plan.rows.map(row => row.line), [3, 4]);
  assert.equal(def.variables[0].value, 50);
  assert.equal(def.variables.at(-1).name, "עומק");
  assert.equal(def.variables.at(-1).value, 50);
  assert.ok(plan.affected.some(item => item.name === "Rail" && item.after === 100));
  assert.deepEqual(plan.kept.sort(), ["Back", "Leg", "Rail", "Tilt", "n", "גובה_שולחן"].sort());
});

test("decimal commas follow the file's own separator, and a doubtful number is refused", () => {
  assert.equal(planVariablesImport(model(), "Name;Expression\nn;1,25").rows[0].after, 1.25);
  assert.deepEqual(statuses(planVariablesImport(model(), 'Name,Expression\nn,"1,250"\nWidth,"1.234,5"')), ["error:ambiguousNumber", "error:ambiguousNumber"]);
  assert.equal(planVariablesImport(model(), "sep=;\nName;Expression\nn;1,5").rows[0].line, 3);
});

test("a dimension is updated in its own unit; an angle keeps degrees", () => {
  const def = model();
  const { plan } = importInto(def, "Name,Kind,Expression,Unit\nLeg,Dimension,12.5,cm\nRail,Dimension,Width*3,\nTilt,Dimension,45,deg");
  assert.equal(plan.ok, true, JSON.stringify(plan.rows));
  assert.deepEqual(def.sketches[0].constraints.map(c => [c.value, c.expr]), [[12.5, undefined], [129, "Width*3"], [45, undefined]]);
});

test("Two-column updates inherit the variable kind and unit until explicitly changed", () => {
  const def = model();
  const width = def.variables[0];
  Object.assign(width,{expr:"430",kind:"length",exprUnit:"mm"});
  assert.equal(importInto(def,"Width,430").applied,0);
  assert.equal(width.value,43);
  assert.equal(importInto(def,"Width,431").applied,1);
  assert.equal(width.kind,"length");
  assert.equal(width.exprUnit,"mm");
  assert.ok(Math.abs(width.value-43.1)<1e-9);
  assert.equal(importInto(def,"Width,1,in").applied,1);
  assert.equal(width.value,2.54);
  assert.equal(importInto(def,"Width,1,rad").applied,0);
  assert.equal(width.exprUnit,"in");
});

test("CSV and inspector retain expression units after switching the display to inches", () => {
  const def = model();
  const [, rail, tilt] = def.sketches[0].constraints;
  const text = "Rail,Width+5\nTilt,1+2";
  assert.ok(importInto(def,"Rail,Width+5,mm\nTilt,1+2,rad").plan.ok);
  def.context.units.length = "in";
  const plan = planVariablesImport(def,text);
  assert.deepEqual(statuses(plan),["same","same"]);
  assert.ok(importInto(def,"Rail,Width+6\nTilt,2+2").plan.ok);
  assert.equal(rail.value,43.6);
  assert.ok(Math.abs(tilt.value-720/Math.PI)<1e-9);
  const edit = (node,source) => parseSketchDimensionEntry(source,node,"in",()=>43,()=>"length");
  assert.equal(edit(rail,"Width+5").value,43.5);
  assert.ok(Math.abs(edit(tilt,"1+2").value-540/Math.PI)<1e-9);
  assert.equal(edit(rail,"5").value,12.7);
  assert.equal(edit(tilt,"5").value,5);
  assert.ok(importInto(def,"Tilt,1,rad").plan.ok);
  assert.equal(edit(tilt,"1").exprUnit,"rad");
  assert.deepEqual(statuses(planVariablesImport(def,"Tilt,1")),["same"]);
});

test("Dimension imports use document lengths and convert radians for literals and formulas", () => {
  const def = model();
  Object.assign(def.variables[0],{expr:"430",kind:"length",exprUnit:"mm"});
  const [leg, rail, tilt] = def.sketches[0].constraints;
  assert.ok(importInto(def,"Leg,Width+5\nTilt,1+2,rad").plan.ok);
  assert.equal(leg.exprUnit,"mm");
  assert.equal(leg.value,43.5);
  assert.equal(tilt.exprUnit,"rad");
  assert.ok(Math.abs(tilt.value-540/Math.PI)<1e-9);
  assert.ok(importInto(def,"Tilt,1,rad").plan.ok);
  assert.ok(Math.abs(tilt.value-180/Math.PI)<1e-9);
  assert.ok(importInto(def,"Rail,Width+1,in").plan.ok);
  assert.equal(rail.value,45.54);
  for (const text of ["Leg,2,deg","Leg,Width+1,rad","Tilt,2,mm","Tilt,1+2,cm"]) {
    assert.deepEqual(statuses(planVariablesImport(def,text)),["error:badUnit"]);
  }
});

test("Exported results use each row's declared unit after a display change", () => {
  const def = model();
  Object.assign(def.variables[0],{expr:"430",kind:"length",exprUnit:"mm"});
  assert.ok(importInto(def,"Rail,Width+5\nTilt,1+2,rad").plan.ok);
  def.context.units.length = "in";
  const rows = parseCsv(exportVariablesCsv(def)).rows.map(r=>r.cells);
  const result = name=>rows.find(r=>r[0]===name).slice(3);
  assert.deepEqual(result("Width"),["mm","430"]);
  assert.deepEqual(result("Rail"),["mm","435"]);
  assert.deepEqual(result("Tilt"),["rad","3"]);
  assert.equal(result("Leg")[0],"in");
  assert.ok(Math.abs(Number(result("Leg")[1])-7/2.54)<1e-10);
  assert.equal(importInto(def,exportVariablesCsv(def)).applied,0);
});

test("one bad row, a cycle or a broken dependant leaves the whole document alone", () => {
  const cases = {
    "Name,Expression\nWidth,9\nBad,3+": ["change", "error:badExpression"],
    "Name,Expression\nWidth,גובה_שולחן": ["error:cycle"],
    "Name,Expression\nA,B\nB,C\nC,A": ["error:cycle", "error:cycle", "error:cycle"],
    "Name,Expression\nQ,1\nQ,2": ["add", "error:duplicate"],
    "Name,Expression\n2x,1\nsin,1\n,4\nZ,": ["error:badName", "error:reserved", "error:noName", "error:noValue"],
    "Name,Kind,Expression\nNope,Dimension,4\nLeg,Variable,4\nW,Widget,1": ["error:noDimension", "error:nameIsDimension", "error:badKind"],
    "Name,Expression,Unit\nZ,4,furlong": ["error:badUnit"],
    'Name,Expression\nZ,"4': ["error:openQuote"],
    "Name,Expression\nZ,Missing*2": ["error:badExpression"],
  };
  for (const [text, expected] of Object.entries(cases)) {
    const def = model(), before = JSON.stringify(def), { plan, applied } = importInto(def, text);
    assert.deepEqual(statuses(plan), expected, text);
    assert.equal(plan.ok, false);
    assert.equal(applied, 0);
    assert.equal(JSON.stringify(def), before, text);
  }
  const divides = model();
  divides.variables.push({ id: "e", name: "Ratio", expr: "10 / n" });
  resolveEquations(divides);
  const plan = planVariablesImport(divides, "Name,Expression\nn,0");
  assert.equal(plan.ok, false);
  assert.deepEqual(plan.affected.map(item => item.name), ["Ratio"]);
});

test("files saved by Excel in UTF-16 or the Hebrew code page are decoded", () => {
  const utf16 = new Uint8Array([0xff, 0xfe, ...Buffer.from("שם\t1", "utf16le")]);
  assert.equal(decodeCsvBytes(utf16), "שם\t1");
  assert.equal(decodeCsvBytes(new Uint8Array([0xf9, 0xed, 0x2c, 0x31])), "שם,1");
  assert.equal(decodeCsvBytes(new TextEncoder().encode("שם")), "שם");
});

test("a value that breaks a dimension without a name is refused", () => {
  const def = { variables: [{ id: "n", name: "n", expr: "2" }], sketches: [{ id: "s", name: "Side", constraints: [{ id: "k", type: "distance", value: 5, expr: "10/n" }] }] };
  resolveEquations(def);
  const before = JSON.stringify(def), { plan, applied } = importInto(def, "Name,Expression\nn,0\n");
  assert.deepEqual([plan.ok, applied, plan.affected.map(item => [item.name, item.unnamed])], [false, 0, [["Side", true]]]);
  assert.equal(JSON.stringify(def), before);
  assert.equal(planVariablesImport(def, "Name,Expression\nn,4\n").ok, true);
  // A dimension that was broken before does not block an unrelated import.
  def.sketches[0].constraints[0].expr = "10/gone";
  assert.equal(planVariablesImport(def, "Name,Expression\nn,4\n").ok, true);
});

test("cells beyond the columns are an error, empty ones are not", () => {
  const def = { variables: [], sketches: [] };
  assert.deepEqual(statuses(planVariablesImport(def, "Name,Expression\nWidth,1,25\nDepth,3,,\n")), ["error:extraCells", "add"]);
  assert.deepEqual(statuses(planVariablesImport(def, 'Name;Expression\nWidth;1,25\n')), ["add"]);
});

test("a rename leaves units alone and can be taken back exactly", () => {
  const def = { variables: [{ id: "a", name: "mm", expr: "3" }, { id: "b", name: "Total", expr: "430 mm + mm*2 - 1.5e1 MM + .5mm+7  mm" }, { id: "c", name: "m", expr: "5" }, { id: "d", name: "Far", expr: "2 m + m" }], sketches: [] };
  resolveEquations(def);
  const values = def.variables.map(item => item.value), undo = [];
  assert.equal(renameSymbol(def, def.variables[0], "Thickness", undo), 1);
  assert.equal(def.variables[1].expr, "430 mm + Thickness*2 - 1.5e1 MM + .5mm+7  mm");
  renameSymbol(def, def.variables[2], "Metre", undo);
  assert.equal(def.variables[3].expr, "2 m + Metre");
  assert.deepEqual(resolveEquations(def).errors, []);
  assert.deepEqual(def.variables.map(item => item.value), values);
  for (const [node, expr] of undo) node.expr = expr;
  assert.deepEqual(def.variables.map(item => item.expr), ["3", "430 mm + mm*2 - 1.5e1 MM + .5mm+7  mm", "5", "2 m + m"]);
});

test("a refused dimension edit takes its rename back everywhere", () => {
  const def = { variables: [{ id: "v", name: "Half", expr: "Width / 2" }], sketches: [{ id: "s", constraints: [{ id: "k", type: "distance", name: "Width", value: 10 }, { id: "o", type: "distance", value: 20, expr: "Width * 2" }] }] };
  resolveEquations(def);
  const before = JSON.stringify(def), sketch = def.sketches[0], constraint = sketch.constraints[0], fields = { "#mdDimValue": "50", "#mdDimName": "Length", "#mdDimMode": "driving", "#mdDimTolerance": "none" };
  const calls = [], none = () => {};
  const env = { E: { def, dimEditor: { sketch, constraint, before: { value: 10, text: "10", name: "Width", driven: undefined } } }, H: { discard: () => calls.push("discard") },
    root: { querySelector: id => id in fields ? { value: fields[id], focus: none } : null }, collectSymbols, dimensionUnit, nameAvailable, renameSymbol, parseSketchDimensionEntry, dimensionEditorUnit: () => "cm", fin: Number.isFinite,
    pushUndo: () => calls.push("push"), activateDrawingSketch: none, resolveSketch: strict => { resolveEquations(def); return !strict; }, explainSketchConflict: () => ({ ids: [] }), cloneData: structuredClone, setTab: none,
    showDimensionRefusal: (state, raw, why, proposed) => calls.push([proposed.name, proposed.value]), flash: none, t: key => key, clearDimensionRefusal: none, constraintMeasure: none, hideDimensionEditor: none, refreshAll: none };
  const apply = new Function(...Object.keys(env), sourceFunctionText(modelerSource(), "applyDimensionEditor") + "\nreturn applyDimensionEditor;")(...Object.values(env));
  assert.equal(apply(), false);
  assert.deepEqual(calls, ["push", "discard", ["Width", 50]]);
  assert.deepEqual(JSON.parse(JSON.stringify(def)), JSON.parse(before));
});

test("a refused second row for a name does not hide that the first one cannot be calculated", () => {
  const def = { variables: [{ id: "v", name: "Width", expr: "6" }, { id: "w", name: "Twice", expr: "Width * 2" }], sketches: [] };
  const plan = planVariablesImport(def, "Name,Expression\nWidth,abc+\nWidth,3\n");
  assert.deepEqual(plan.rows.map(row => [row.status, row.error]), [["error", "badExpression"], ["error", "duplicate"]]);
  assert.equal(plan.ok, false);
});
