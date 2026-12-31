import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { addStep, draftInstructions, instructionParts, mergeStep, moveStep, removeStep, resolveInstructions, setStepText, splitStep } from "../js/core/assembly_instructions.js";
import { setComponentPattern } from "../js/core/assembly_component_pattern.js";
import { formSubassembly } from "../js/core/assembly_form_subassembly.js";
import { assemblyDrawingBOM } from "../js/core/assembly_drawing_bom.js";
import { instructionGeometry, stepPicture } from "../js/core/instruction_picture.js";
import { defaultStepText, instructionsHtml } from "../js/core/instructions_document.js";

const box = (key, w, h, d) => ({ key, name: key, parts: [{ id: "b", kind: "box", x0: -w / 2, x1: w / 2, y0: 0, y1: h, z0: -d / 2, z1: d / 2 }] });
const comp = (id, def, x, y = 0, z = 0) => ({ id, name: def.name, modelKey: def.key, def, visible: true, transform: { x, y, z, rx: 0, ry: 0, rz: 0 } });
const base = box("Base", 40, 2, 20), screw = box("Screw", 1, 4, 1), arm = box("Arm", 4, 20, 4), pin = box("Pin", 1, 1, 8);
const assembly = () => ({
  key: "a", name: "Frame", components: [comp(1, base, 0), comp(2, screw, -15, 2), comp(3, screw, 15, 2),
    { id: 4, name: "Lever", kind: "assembly", assemblyKey: "lever", visible: true, transform: { x: 0, y: 2, z: 0, rx: 0, ry: 0, rz: 0 }, asm: { key: "lever", name: "Lever", components: [comp(1, arm, 0), comp(2, pin, 0, 15)], mates: [] } }],
  mates: [],
});
const ids = () => { let n = 0; return () => "s" + ++n; };
const keys = steps => steps.map(step => step.parts.map(part => part.key || part));
const text = (key, values = {}) => ({ stepsStart: "Start: {list}", stepsAdd: "Add {list}", stepsCount: "{n} x {name}" }[key] || key).replace(/\{(\w+)\}/g, (_, name) => values[name]);

test("steps come from the tree with equal neighbours together, sub-assemblies whole", () => {
  const draft = draftInstructions(assembly(), "tree", ids());
  assert.deepEqual(keys(draft.steps), [["1"], ["2", "3"], ["4/1", "4/2"]]);
});

test("explode steps run backwards, and what never moves is the start", () => {
  const model = assembly();
  model.explodedViews = [{ id: "v", steps: [{ id: "a", components: ["4"], direction: { x: 0, y: 30, z: 0 } }, { id: "b", components: ["2", "3"], direction: { x: 0, y: 12, z: 0 } }, { id: "c", components: ["4/2"], direction: { x: 0, y: 0, z: 20 } }] }];
  const draft = draftInstructions(model, "explode", ids());
  assert.deepEqual(keys(draft.steps), [["1"], ["2", "3"], ["4/1", "4/2"]]);
  model.explodedViews[0].steps.reverse();
  assert.deepEqual(keys(draftInstructions(model, "explode", ids()).steps), [["1"], ["4/1"], ["2", "3"], ["4/2"]]);
});

test("numbers and quantities are the BOM's, after hiding and deleting too", () => {
  for (const scope of ["partsOnly", "indented"]) {
    const model = { ...assembly(), drawingSettings: { bomScope: scope } };
    model.instructions = draftInstructions(model, "tree", ids());
    const bom = assemblyDrawingBOM(model, scope), view = resolveInstructions(model);
    for (const step of view.steps) for (const row of step.rows) assert.equal(bom.rows.find(entry => String(entry.item) === row.item).name, row.name);
    assert.deepEqual(view.steps[1].rows.map(row => [row.name, row.quantity]), [["Screw", 2]]);
    assert.equal(view.steps.reduce((sum, step) => sum + step.parts.length, 0), instructionParts(model).length);
    model.components[1].visible = false;
    model.components.splice(0, 1);
    const later = resolveInstructions(model);
    assert.deepEqual([later.steps[0].missing, later.steps[1].missing, later.steps[1].rows[0].quantity], [1, 1, 1]);
    assert.equal(later.steps[1].rows[0].item, String(assemblyDrawingBOM(model, scope).rows.find(row => row.name === "Screw").item));
  }
});

test("a new component is reported as unused, and grouping parts into a sub-assembly keeps their steps", () => {
  const model = assembly();
  model.instructions = draftInstructions(model, "tree", ids());
  model.components.push(comp(9, pin, 5));
  assert.deepEqual(resolveInstructions(model).unused.map(part => part.key), ["9"]);
  const press = JSON.parse(readFileSync(new URL("./fixtures/arbor-press-browser-native-mates.json", import.meta.url), "utf8"));
  press.instructions = draftInstructions(press, "tree", ids());
  const names = () => resolveInstructions(press).steps.map(step => [step.missing, ...step.parts.map(part => part.leaf.component.id)]), before = names();
  const column = press.components.filter(part => ["AP01", "AP02", "AP03"].includes(part.def?.customProperties?.PartNo)).map(part => part.id);
  assert.equal(formSubassembly(press, column, { id: "column", key: "column-doc", name: "Column" }).ok, true);
  assert.deepEqual(names(), before);
  assert.deepEqual(resolveInstructions(press).unused, []);
});

test("reorder, merge, split, text and remove keep every part exactly once", () => {
  const start = draftInstructions(assembly(), "tree", ids()).steps, sorted = steps => steps.flatMap(step => step.parts).sort();
  const frozen = JSON.stringify(start), all = sorted(start), next = () => "new";
  assert.deepEqual(keys(moveStep(start, "s3", -1)), [["1"], ["4/1", "4/2"], ["2", "3"]]);
  assert.equal(moveStep(start, "s1", -1), null);
  assert.equal(moveStep(start, "s3", 1), null);
  const merged = mergeStep(setStepText(setStepText(start, "s1", "Lay it flat"), "s2", " Drive\r\nthem in "), "s2");
  assert.deepEqual([merged.length, merged[0].id, merged[0].text], [2, "s1", "Lay it flat\nDrive\nthem in"]);
  assert.equal(mergeStep(start, "s1"), null);
  const split = splitStep(start, "s2", ["3"], next);
  assert.deepEqual(keys(split), [["1"], ["2"], ["3"], ["4/1", "4/2"]]);
  assert.equal(splitStep(start, "s2", ["2", "3"], next), null, "nothing would stay behind");
  assert.equal(splitStep(start, "s2", [], next), null);
  assert.equal(setStepText(start, "s1", ""), null);
  for (const steps of [merged, split]) assert.deepEqual(sorted(steps), all);
  assert.deepEqual(keys(addStep(removeStep(start, "s2"), ["2", "3"], next)), [["1"], ["4/1", "4/2"], ["2", "3"]]);
  assert.equal(JSON.stringify(start), frozen, "edits return new lists");
});

test("a picture shows only what is built so far, with one BOM balloon per item", () => {
  const model = assembly();
  model.explodedViews = [{ id: "v", steps: [{ id: "b", components: ["2", "3"], direction: { x: 0, y: 12, z: 0 } }] }];
  model.instructions = draftInstructions(model, "tree", ids());
  const before = JSON.stringify(model), { steps } = resolveInstructions(model), geometry = instructionGeometry(model, instructionParts(model));
  const pictures = steps.map((_, index) => stepPicture(geometry, steps, index, { label: "Step <" + index + ">" }));
  pictures.forEach((picture, index) => {
    assert.deepEqual(picture.balloons.map(balloon => balloon.item).sort(), steps[index].rows.map(row => row.item).sort());
    assert.doesNotMatch(picture.svg, /NaN|Infinity|undefined|<\d>/);
    for (const balloon of picture.balloons) assert.ok(balloon.x > 0 && balloon.x < 170 && balloon.y > 0 && balloon.y < 95);
  });
  const dashes = pictures.map(picture => (picture.svg.match(/stroke-dasharray/g) || []).length);
  assert.deepEqual(dashes, [0, 2, 0], "a guide line for each screw that stands off");
  assert.equal(JSON.stringify(model), before, "drawing changes nothing in the document");
});

test("a long plate does not paint over the pin standing in it", () => {
  const model = { key: "p", name: "Plate", components: [comp(1, box("Plate", 200, 2, 60), 0), comp(2, box("Pin", 3, 8, 3), -80, 2), comp(3, box("Pin", 3, 8, 3), 80, 2)], mates: [] };
  model.instructions = { steps: [{ id: "a", parts: ["1"] }, { id: "b", parts: ["2", "3"] }] };
  const { steps } = resolveInstructions(model), { svg } = stepPicture(instructionGeometry(model, instructionParts(model)), steps, 1);
  const fills = [...svg.matchAll(/fill="rgb\((\d+),(\d+),(\d+)\)"/g)].map(match => Number(match[3]) > Number(match[1]) * 1.3);
  const paths = [...svg.matchAll(/<path d="(M[^"]+Z)" fill="rgb/g)].map(match => match[1].split("Z").filter(Boolean).map(part => part.slice(1).split("L").map(point => point.split(" ").map(Number))));
  // At the middle of each pin the last thing painted must be the pin.
  const inside = (p, [a, b, c]) => { const side = (u, v) => (p[0] - v[0]) * (u[1] - v[1]) - (u[0] - v[0]) * (p[1] - v[1]); const s = [side(a, b), side(b, c), side(c, a)]; return s.every(value => value >= 0) || s.every(value => value <= 0); };
  const blue = paths.flatMap((faces, i) => fills[i] ? faces : []);
  assert.ok(blue.length >= 12);
  for (const face of blue) {
    const middle = [0, 1].map(axis => (face[0][axis] + face[1][axis] + face[2][axis]) / 3);
    let top = null;
    paths.forEach((faces, i) => faces.forEach(other => { if (inside(middle, other)) top = fills[i]; }));
    assert.equal(top, true, middle.join());
  }
});

test("the printed pages hold every step, escape names and read right to left in Hebrew", () => {
  const model = assembly();
  model.components[0].name = model.components[0].def.name = "בסיס <b>";
  model.instructions = draftInstructions(model, "tree", ids());
  const { steps } = resolveInstructions(model);
  steps[2].text = "First\nSecond & last";
  const html = instructionsHtml({ title: "Frame", steps, pictures: ["<svg id='p0'/>", "", ""], rtl: true, text });
  assert.match(html, /<html lang="he" dir="rtl">/);
  assert.equal(html.match(/class="step"/g).length, 3);
  assert.match(html, /Start: בסיס &lt;b&gt;/);
  assert.match(html, /Add 2 x Screw/);
  assert.match(html, /<p dir="auto">First<\/p><p dir="auto">Second &amp; last<\/p>/);
  assert.doesNotMatch(html, /<b>/);
  assert.equal(defaultStepText({ number: 2, rows: [] }, text), "");
});

test("copies of a Component Pattern are drawn, also when a step holds nothing else", () => {
  const plate = { ...box("Plate", 40, 2, 20), features: [{ id: "hole", type: "extrude", params: { operation: "subtract" } }, { id: "holes", type: "pattern", params: { scope: "feature", mode: "linear", seedFeatureId: "hole", count: 3, spacing: 10, axis: "x" } }] };
  const model = { key: "p", name: "Plate", components: [comp("plate", plate, 0), comp("screw", screw, -10, 2)], mates: [] };
  assert.deepEqual(setComponentPattern(model, { id: "P", seedId: "screw", carrierId: "plate", featureId: "holes" }), []);
  const copies = model.components.filter(part => part.componentPattern).map(part => part.id);
  assert.equal(copies.length, 2);
  model.instructions = { steps: [{ id: "a", parts: ["plate", "screw"] }, { id: "b", parts: copies }] };
  const { steps } = resolveInstructions(model), geometry = instructionGeometry(model, instructionParts(model));
  for (const key of copies) assert.ok(geometry.bodies.get(key).length, key);
  const picture = stepPicture(geometry, steps, 1);
  assert.equal(picture.balloons.length, 1);
  assert.equal(steps[1].rows[0].quantity, 2);
  assert.match(picture.svg, /fill="rgb\(/);
});
