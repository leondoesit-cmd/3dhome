import test from "node:test";
import assert from "node:assert/strict";
import { sourceFunctionText } from "./helpers/source_function.mjs";
import { moduleSource } from "./helpers/module_source.mjs";

/* The sheet reads every mesh of the built assembly except the marked overlays.
   An unmarked highlight of a picked edge became a 9 m hexagon on a table's drawing. */
const source = moduleSource("js/modeler.js");
class Vector3 { constructor(x, y, z) { Object.assign(this, { x, y, z }); } clone() { return new Vector3(this.x, this.y, this.z); } add() { return this; } sub() { return this; } lerp() { return this; } normalize() { return this; } multiplyScalar() { return this; } copy() { return this; } distanceTo() { return 1; } distanceToSquared() { return 1; } }
class Mesh { constructor() { this.userData = {}; this.position = new Vector3(0, 0, 0); this.quaternion = { setFromUnitVectors() {} }; } }
const Any = class {};
const THREE = { Vector3, Mesh, LineCurve3: Any, CatmullRomCurve3: Any, TubeGeometry: Any, CylinderGeometry: Any, MeshBasicMaterial: Any };
const run = (name, call, extra) => {
  const made = [], names = Object.keys(extra);
  new Function("THREE", "parent", ...names, `${sourceFunctionText(source, name)}; ${call}`)(THREE, { add: mesh => made.push(mesh) }, ...Object.values(extra));
  return made;
};

test("the glow of a picked edge never reaches a drawing", () => {
  const made = run("addPickEdgeGlow", "addPickEdgeGlow(parent, {}, [{x:0,y:0,z:0},{x:0,y:72.5,z:0}], true, false, 100)",
    { decorationWorldPerPixel: () => 0, set_decoratedWorldPerPixel() {}, hexNum: () => 0, E: {} });
  assert.equal(made.length, 1);
  assert.ok(made.every(mesh => mesh.userData.cadOverlay));
});
test("temporary axes never reach a drawing", () => {
  const made = run("addTemporaryAxes", "addTemporaryAxes(parent, { meshData: { topology: [] } })",
    { decorationWorldPerPixel: () => 0, set_decoratedWorldPerPixel() {}, E: { showTemporaryAxes: true }, topologyEntriesForPart: () => [], temporaryAxes: () => [{ from: { x: 0, y: 0, z: 0 }, to: { x: 0, y: 1, z: 0 } }] });
  assert.ok(made.length > 1);
  assert.ok(made.every(mesh => mesh.userData.cadOverlay));
});
