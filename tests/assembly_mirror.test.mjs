import test from "node:test";
import assert from "node:assert/strict";
import { definitionCentre, keepMirrorIdentity, mirroredAssemblyDocument, mirroredOccurrence, markMirrorResult, mirrorEditPath, mirroredPose, mirrorOutOfDate, mirrorPlane, mirrorResultIntact, mirrorSourceSignature, reflectPoint, replayMirrors, symmetryAxis, unlinkMirror } from "../js/core/assembly_mirror.js";
import { flattenAssembly } from "../js/core/assembly_structure.js";
import { assemblyDrawingBOM } from "../js/core/assembly_drawing_bom.js";
import { generateOccurrenceBOM } from "../js/cad_interference.js";
import { replaceComponentDefinition, setComponentConfiguration } from "../js/core/component_configuration.js";
import { commitComponentEdit } from "../js/core/component_edit.js";
import { solveTopologyMates, topologyReference } from "../js/cad_mates.js";
import { apply, rotationOf } from "../js/cad_mate_model.js";

const world = (t, v) => { const r = apply(rotationOf(t), v); return { x: r.x + t.x, y: r.y + t.y, z: r.z + t.z }; };
const near = (a, b) => ["x", "y", "z"].forEach(k => assert.ok(Math.abs(a[k] - b[k]) < 1e-9, `${k}: ${a[k]} vs ${b[k]}`));
const pose = { x: 10, y: 3, z: -4, rx: 20, ry: 35, rz: -50 };
const points = [{ x: 0, y: 0, z: 0 }, { x: 2, y: 5, z: -1 }, { x: -3, y: 1, z: 7 }];

test("an opposite-hand part lands on the exact mirror image of every point", () => {
  for (const id of ["front", "top", "right"]) {
    const plane = mirrorPlane(id, 2.5), copy = mirroredPose(pose, plane, "x");
    for (const v of points) near(world(copy, { x: -v.x, y: v.y, z: v.z }), reflectPoint(world(pose, v), plane));
  }
});

test("a repositioned copy of a symmetric part fills the mirrored volume", () => {
  const centre = { x: 4, y: 1, z: 2 }, plane = mirrorPlane("right");
  const copy = mirroredPose(pose, plane, "y", centre);
  for (const v of points) {
    const twin = { x: v.x, y: 2 * centre.y - v.y, z: v.z };
    near(world(copy, twin), reflectPoint(world(pose, v), plane));
  }
});

test("symmetry detection picks the mirrorable axis and flags handed parts", () => {
  const box = [];
  for (const x of [0, 4]) for (const y of [0, 2]) for (const z of [0, 1]) box.push(x, y, z);
  assert.equal(symmetryAxis(box).symmetric, true);
  const handed = [0, 0, 0, 5, 0, 0, 0, 3, 0, 0, 0, 1];
  assert.equal(symmetryAxis(handed).symmetric, false);
});

test("a linked copy follows its source, counts in the BOM and survives save and load", () => {
  const source = { id: 1, name: "Bracket", modelKey: "bracket", visible: true, transform: { x: 5, y: 0, z: 0, rx: 0, ry: 0, rz: 0 } };
  const assembly = { components: [source] };
  const plane = mirrorPlane("right");
  assembly.components.push(mirroredOccurrence(source, { id: 2, plane, axis: "x", centre: { x: 1, y: 0, z: 0 }, linked: true, name: "Bracket (mirror)" }));
  assembly.components.push(mirroredOccurrence(source, { id: 3, plane, axis: "x", centre: { x: 0, y: 0, z: 0 }, linked: true, name: "Bracket (mirrored)", definition: { key: "bracket-m", parts: [] }, modelKey: "bracket-m" }));
  assert.equal(assembly.components[1].transform.x, -7);
  source.transform.x = 9;
  const loaded = JSON.parse(JSON.stringify(assembly));
  flattenAssembly(loaded);
  assert.equal(loaded.components[1].transform.x, -11);
  assert.equal(loaded.components[2].transform.x, -9);
  assert.deepEqual(assemblyDrawingBOM(loaded).rows.map(row => row.quantity), [2, 1]);
  loaded.components.shift();
  flattenAssembly(loaded);
  assert.equal(loaded.components[0].mirrorOf, undefined);
  assert.equal(loaded.components[0].transform.x, -11);
});

const block = (x0, x1) => ({ positions: [x0, 0, 0, x1, 0, 0, x1, 2, 0, x0, 2, 3, x1, 2, 3, x0, 0, 3] });
const partOf = (id, transform, x1 = 4) => ({ id, name: "P" + id, modelKey: "p" + id, visible: true, transform: { x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0, ...transform },
  def: { key: "p" + id, parts: [{ id: "b", kind: "mesh", meshData: block(0, x1) }] } });

test("a picked face can be the mirror plane, offset along its own normal", () => {
  const plane = mirrorPlane({ origin: { x: 1, y: 2, z: 3 }, normal: { x: 0, y: 3, z: 4 } }, 5);
  near(plane.normal, { x: 0, y: 0.6, z: 0.8 });
  near(plane.origin, { x: 1, y: 5, z: 7 });
  near(reflectPoint(reflectPoint(points[1], plane), plane), points[1]);
});

test("a linked same-part copy takes its source's new shape and stays its mirror image", () => {
  const source = partOf(1, { x: 5, ry: 30 }), plane = mirrorPlane("right");
  const copy = mirroredOccurrence(source, { id: 2, plane, axis: "x", centre: definitionCentre(source.def), linked: true, name: "copy" });
  const assembly = { components: [source, copy] };
  source.def = { ...source.def, parts: [{ id: "b", kind: "mesh", meshData: block(0, 10) }] };
  source.configurationId = "long";
  const loaded = JSON.parse(JSON.stringify(assembly));
  flattenAssembly(loaded);
  const [a, b] = loaded.components;
  assert.equal(b.def, a.def);
  assert.equal(b.configurationId, "long");
  for (const v of [{ x: 0, y: 0, z: 0 }, { x: 10, y: 2, z: 3 }]) near(world(b.transform, { x: 10 - v.x, y: v.y, z: v.z }), reflectPoint(world(a.transform, v), plane));
});

test("an opposite-hand sub-assembly mirrors every nested part, turned and rotated", () => {
  const screw = { ...partOf(12, { x: 1, y: 6, z: 2, rz: 15 }), standardPart: { designation: "M5" } };
  const inner = { id: 11, kind: "assembly", assemblyKey: "in", name: "In", transform: { x: 2, y: 0, z: 1, rx: 10, ry: 0, rz: 40 }, asm: { key: "in", components: [partOf(13, { y: 3, rx: 25 })], mates: [{ id: "m" }] } };
  const source = { id: 10, kind: "assembly", assemblyKey: "arm", name: "Arm", transform: { ...pose }, asm: { key: "arm", components: [screw, inner], topologyMates: [{ id: "t" }] } };
  const childOf = child => child.standardPart ? { axis: "x", centre: { x: 2, y: 1, z: 1.5 } } : { definition: { ...child.def, key: "opp" }, modelKey: "opp" };
  const asm = mirroredAssemblyDocument(source.asm, childOf, "arm-m", "Arm M");
  const plane = mirrorPlane("front", 3);
  const copy = mirroredOccurrence(source, { id: 20, plane, linked: true, asm, name: "Arm M" });
  const before = flattenAssembly({ components: [source] }), after = flattenAssembly({ components: [copy] });
  const at = (leaf, v) => { const f = leaf.placement; return Object.fromEntries(["x", "y", "z"].map(k => [k, f.origin[k] + f.x[k] * v.x + f.y[k] * v.y + f.z[k] * v.z])); };
  for (const v of points) {
    near(at(after[0], { x: 4 - v.x, y: v.y, z: v.z }), reflectPoint(at(before[0], v), plane));
    near(at(after[1], { x: -v.x, y: v.y, z: v.z }), reflectPoint(at(before[1], v), plane));
  }
  assert.deepEqual([asm.topologyMates, asm.components[1].asm.mates, copy.assemblyKey], [[], [], "arm-m"]);
  assert.equal(source.asm.topologyMates.length, 1);
});

test("changing the original marks its opposite-hand part out of date; a rebuilt mesh does not", () => {
  const source = partOf(1, { x: 5 });
  source.def.metadata = { authoringSystem: "parametric-v1" };
  source.def.features = [{ id: "f", type: "extrude", params: { depth: 2 } }];
  const copy = mirroredOccurrence(source, { id: 2, plane: mirrorPlane("right"), linked: true, name: "m", definition: { key: "m", parts: [] }, modelKey: "m", signature: mirrorSourceSignature(source) });
  const assembly = JSON.parse(JSON.stringify({ components: [source, copy] }));
  assembly.components[0].def.parts[0].meshData = block(0, 9);
  assert.equal(mirrorOutOfDate(assembly, assembly.components[1]), false);
  assembly.components[0].def.features[0].params.depth = 7;
  assert.equal(mirrorOutOfDate(assembly, assembly.components[1]), true);
});

test("a part mated to a mirrored copy follows when the original moves", () => {
  const source = partOf(1, { x: 5 });
  source.grounded = true;
  const copy = mirroredOccurrence(source, { id: 2, plane: mirrorPlane("right"), axis: "x", centre: definitionCentre(source.def), linked: true, name: "copy" });
  const rider = partOf(3, { x: 40 });
  const planeRef = id => topologyReference(id, "face", "plane:right", { surface: "plane", origin: { x: 0, y: 0, z: 0 }, normal: { x: 1, y: 0, z: 0 } });
  const base = partOf(4, {});
  base.grounded = true;
  const assembly = { components: [source, copy, rider, base], topologyMates: [
    { id: "a", type: "distance", value: 12, a: planeRef(4), b: planeRef(1) }, { id: "r", type: "coincident", a: planeRef(2), b: planeRef(3) }] };
  source.grounded = false;
  const result = solveTopologyMates(assembly);
  assert.equal(result.ok, true, JSON.stringify(result.issues));
  assert.ok(Math.abs(Math.abs(source.transform.x) - 12) < 1e-4, "source " + source.transform.x);
  near(world(copy.transform, { x: 2, y: 1, z: 1.5 }), reflectPoint(world(source.transform, { x: 2, y: 1, z: 1.5 }), mirrorPlane("right")));
  assert.ok(Math.abs(rider.transform.x - copy.transform.x) < 1e-4, rider.transform.x + " vs " + copy.transform.x);
});

const linkedCopy = (source, id, plane = mirrorPlane("right")) => mirroredOccurrence(source, { id, plane, axis: "x", centre: { x: 2, y: 1, z: 1.5 }, linked: true, name: "Copy " + id });

test("editing a linked copy, also inside a mirrored sub-assembly, leads to the original", () => {
  const source = partOf(1), inner = partOf(7);
  const sub = { id: 5, name: "Sub", kind: "assembly", visible: true, transform: { x: 9, y: 0, z: 0, rx: 0, ry: 0, rz: 0 }, asm: { key: "sub", components: [inner, linkedCopy(inner, 8)], mates: [] } };
  const assembly = { components: [source, linkedCopy(source, 2), sub, linkedCopy(sub, 6)] };
  assembly.components.push(linkedCopy(assembly.components[1], 3));
  assert.deepEqual(mirrorEditPath(assembly, [2]), [1]);
  assert.deepEqual(mirrorEditPath(assembly, [3]), [1], "a mirror of a mirror leads to the first original");
  assert.deepEqual(mirrorEditPath(assembly, [6, 8]), [5, 7]);
  assert.deepEqual(mirrorEditPath(assembly, [1]), [1]);
  commitComponentEdit(source, { key: "p1", name: "Edited", parts: [{ id: "b", kind: "mesh", meshData: block(0, 6) }] });
  replayMirrors(assembly);
  assert.equal(assembly.components[1].def.name, "Edited", "the edit reaches the copy");
});

test("an unlinked copy has a definition of its own", () => {
  const source = partOf(1), assembly = { components: [source, linkedCopy(source, 2)] }, copy = assembly.components[1];
  assert.equal(copy.def, source.def);
  unlinkMirror(copy);
  copy.def.parts[0].color = "red";
  assert.equal(source.def.parts[0].color, undefined);
  assert.equal(copy.mirrorOf, undefined);
});

test("switching the original's configuration moves the copy to the same BOM line", () => {
  const source = partOf(1);
  source.def.configurations = [{ id: "A", name: "A" }, { id: "B", name: "B" }];
  setComponentConfiguration(source, "A");
  const assembly = { components: [source, linkedCopy(source, 2)], mates: [] };
  setComponentConfiguration(source, "B");
  flattenAssembly(assembly);
  assert.equal(assembly.components[1].configurationId, "B");
  assert.deepEqual(generateOccurrenceBOM(assembly.components).map(row => row.quantity), [2]);
});

test("an opposite-hand part is reused only while it is what the mirror built", () => {
  const source = partOf(1), signature = mirrorSourceSignature(source);
  const twin = markMirrorResult({ ...mirroredOccurrence(source, { id: 2, plane: mirrorPlane("right"), linked: false, name: "Twin", definition: { key: "p1-mirror", parts: [{ id: "b", kind: "box" }] }, modelKey: "p1-mirror" }), mirrorSource: signature });
  assert.equal(mirrorResultIntact(JSON.parse(JSON.stringify(twin))), true);
  const replaced = structuredClone(twin);
  replaceComponentDefinition(replaced, { key: "knob", name: "Knob", parts: [{ id: "k", kind: "cyl" }] });
  assert.equal(mirrorResultIntact(replaced), false);
  const edited = structuredClone(twin);
  commitComponentEdit(edited, { ...edited.def, parts: [{ id: "b", kind: "box", x1: 9 }] });
  assert.equal(mirrorResultIntact(edited), false);
  assert.equal(mirrorResultIntact({ mirrorSource: signature }), false, "an unmarked one is never trusted");
});

test("a rebuild's status does not make a copy out of date, another picked edge does", () => {
  const source = { id: 1, def: { key: "p", metadata: { authoringSystem: "parametric-v1" }, parts: [], features: [{ id: "f", type: "fillet", references: { sketches: [], features: [], topology: [{ persistentId: "e1", descriptor: { length: 3 } }], references: [] } }] } };
  const before = mirrorSourceSignature(source), feature = source.def.features[0];
  Object.assign(feature, { state: "rebuilt", diagnostics: [] });
  feature.references.topology[0].descriptor.length = 4;
  assert.equal(mirrorSourceSignature(source), before);
  feature.references.topology[0].persistentId = "e2";
  assert.notEqual(mirrorSourceSignature(source), before);
});

test("updating a mirrored sub-assembly keeps the names, numbers and keys its nested parts had", () => {
  const child = (id, key, more) => ({ id, name: "Leg " + id, modelKey: key, def: { key, name: key, parts: [] }, ...more });
  const prior = { key: "arm-mirror-1", components: [
    child(1, "leg-mirror-7", { name: "Left leg", customProperties: { PartNo: "L-100", Description: "typed here" } }),
    child(2, "peg-mirror-8", {}),
  ] };
  prior.components[0].def.customProperties = { PartNo: "LEG-M" };
  const next = { key: "arm-mirror-2", components: [
    child(1, "leg-mirror-9", { customProperties: { PartNo: "A-M" } }),
    child(2, "rod-mirror-9", { name: "Rod" }),
  ] };
  const [leg, rod] = keepMirrorIdentity(next, prior).components;
  assert.deepEqual([leg.name, leg.modelKey, leg.def.key, leg.customProperties, leg.def.customProperties],
    ["Left leg", "leg-mirror-7", "leg-mirror-7", { PartNo: "L-100", Description: "typed here" }, { PartNo: "LEG-M" }]);
  assert.deepEqual([rod.name, rod.modelKey], ["Rod", "rod-mirror-9"], "a part replaced in the original is a new part");
});

test("a number typed on a nested part gets the opposite-hand suffix", () => {
  const screw = partOf(12, { x: 1 });
  screw.customProperties = { PartNo: "P-9" };
  const asm = mirroredAssemblyDocument({ key: "a", components: [screw] }, child => ({ definition: { ...child.def, key: "opp" }, modelKey: "opp" }), "a-m", "A m");
  assert.equal(asm.components[0].customProperties.PartNo, "P-9-M");
});
