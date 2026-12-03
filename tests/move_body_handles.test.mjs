import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "../vendor/three/three.core.js";
import { applyHandleDrag, distancePointToSegment2d, dragStepFor, dragStepText, instant3dDisplayValue, moveBodyHandlePoses,
  sidewaysPixels, snapInstant3dParameter } from "../js/modeler_instant3d.js";
import { modelerFunctionTexts } from "./helpers/modeler_source.mjs";

const [
  addInstant3dArrowSource,
  hitInstant3dSource,
  projectInstant3dSegmentSource,
  beginInstant3dDragSource,
  beginMoveBodyHandleDragSource,
  moveBodyPreviewPartSource,
  positionMoveBodyPreviewSource,
  syncFeatureFormValueSource,
] = modelerFunctionTexts([
  "addInstant3dArrow",
  "hitInstant3d",
  "projectInstant3dSegment",
  "beginInstant3dDrag",
  "beginMoveBodyHandleDrag",
  "moveBodyPreviewPart",
  "positionMoveBodyPreview",
  "syncFeatureFormValue",
]);

const bounds = { x0: -6, x1: 10, y0: 2, y1: 6, z0: -10, z1: 6 };
const center = { x: 2, y: 4, z: -2 };
const offsets = { dx: 2, dy: -3, dz: 4 };

test("Move Body offers three signed translation handles at the bounds centre", () => {
  const poses = moveBodyHandlePoses(bounds, offsets);
  assert.deepEqual(poses.map(({ key, origin, direction, type, value }) => ({ key, origin, direction, type, value })), [
    { type: "moveBody", key: "dx", origin: center, direction: { x: 1, y: 0, z: 0 }, value: 2 },
    { type: "moveBody", key: "dy", origin: center, direction: { x: 0, y: 1, z: 0 }, value: -3 },
    { type: "moveBody", key: "dz", origin: center, direction: { x: 0, y: 0, z: 1 }, value: 4 },
  ]);
  assert.ok(poses.every(pose => pose.length > 0));
});

test("Move Body poses and rendered arrows are sized to the body and viewport", () => {
  const addArrow = new Function("THREE", "E", "instant3dScale",
    addInstant3dArrowSource + "\nreturn addInstant3dArrow;");
  const small = { x0: 0, x1: 4, y0: 0, y1: 2, z0: 0, z1: 3 };
  const large = { x0: -2, x1: 3, y0: -50, y1: 50, z0: 0, z1: 5 };
  for (const [body, length, perPixel, drawnLength] of [
    [small, 2.4, 0.04, 2.4], [large, 40, 1, 40], [large, 40, 0.2, 20],
  ]) {
    const group = new THREE.Group();
    const addInstant3dArrow = addArrow(THREE, {}, () => perPixel);
    for (const pose of moveBodyHandlePoses(body)) {
      assert.equal(pose.length, length);
      addInstant3dArrow(group, pose);
      assert.ok(Math.abs(pose.hitLength - drawnLength) < 1e-9);
      const pickMesh = group.children.at(-1).children[2];
      assert.equal(pickMesh.geometry.parameters.height, pose.hitLength);
    }
  }
});

test("Instant3D fallback picks the visible shaft when the tip crosses the near or far plane", () => {
  const functions = [hitInstant3dSource, projectInstant3dSegmentSource].join("\n");
  const pickScratch = () => ({ params: { Line: {} }, setFromCamera() {}, intersectObjects: () => [] });
  const hitInstant3d = new Function("THREE", "retainingExactPreview", "pickScratch", "pickPointer",
    "distancePointToSegment2d", functions + "\nreturn hitInstant3d;")(
    THREE, () => false, pickScratch, new THREE.Vector2(), distancePointToSegment2d);
  const rect = { left: 266, top: 185, width: 1174, height: 769 };
  for (const coordinateSystem of [THREE.WebGLCoordinateSystem, THREE.WebGPUCoordinateSystem]) {
    const cam = new THREE.PerspectiveCamera(60, rect.width / rect.height, 1, 10);
    cam.coordinateSystem = coordinateSystem;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    for (const [origin, tip, expected] of [
      [new THREE.Vector3(-1, 0, -4), new THREE.Vector3(1, 0, 1), true],
      [new THREE.Vector3(-1, 0, -4), new THREE.Vector3(5, 0, -14), true],
      [new THREE.Vector3(-1, 0, 1), new THREE.Vector3(1, 0, -11), true],
      [new THREE.Vector3(-1, 0, -12), new THREE.Vector3(5, 0, -14), false],
    ]) {
      assert.ok(tip.clone().project(cam).z > 1);
      const direction = tip.clone().sub(origin);
      const pose = { origin, hitLength: direction.length(), direction: direction.normalize() };
      const view = { cam, rr: { domElement: { getBoundingClientRect: () => rect } },
        grp: { traverse: visit => visit({ isMesh: true, userData: { instant3d: pose } }) } };
      const point = origin.clone().lerp(tip, 0.4).project(cam);
      const event = { clientX: rect.left + (point.x + 1) * rect.width / 2,
        clientY: rect.top + (1 - point.y) * rect.height / 2 + 12 };
      assert.equal(hitInstant3d(event, view), expected ? pose : null);
    }
  }
});

test("Move Body projects signed motion onto only the axis being dragged", () => {
  const delta = { x: -8, y: 7, z: -4 };
  const params = Object.freeze({ ...offsets, angle: 25, copy: true });
  for (const pose of moveBodyHandlePoses(bounds, params)) {
    const axis = pose.key.slice(1);
    assert.deepEqual(applyHandleDrag("moveBody", params, delta, pose.direction),
      { ...params, [pose.key]: params[pose.key] + delta[axis] });
  }
  assert.equal(snapInstant3dParameter("moveBody", "dx", 0.2, 1, "cm"), 0);
});

function dragFixture(options = {}) {
  const listeners = new Map(), updates = [], steps = [];
  const preview = { id: "preview:moveBody" };
  const form = { params: { ...offsets, ...options } };
  const E = { def: {}, authoring: { featureType: "moveBody", featurePreviewState: form, previewParts: [preview] } };
  const poses = moveBodyHandlePoses(bounds, form.params);
  const liveGrp = new THREE.Group(), body = new THREE.Group();
  body.userData.cadPartRoot = preview.id;
  const handles = poses.map(instant3d => {
    const handle = new THREE.Group();
    Object.assign(handle.userData, { instant3d, moveBodyCenter: { ...center } });
    return handle;
  });
  liveGrp.add(body, ...handles);
  const view = { liveGrp, rr: { domElement: { style: {} } }, render() {} };
  const bindings = {
    E, Event, moveBodyHandleDrags: new WeakMap(), document: { activeElement: null },
    window: { addEventListener: (key, run) => listeners.set(key, run), removeEventListener: key => listeners.delete(key) },
    hitInstant3d: () => poses[2], instant3dValueChip: () => ({}), modelLengthUnit: () => "cm",
    instant3dAuthoringState: () => ({ type: "moveBody", params: form.params, preview: true }),
    instant3dFormControl: key => ({ type: "number", dispatchEvent(event) {
      assert.equal(event.type, "input");
      updates.push({ key, value: this.value });
    } }),
    screenDeltaAlongAxis: (_view, _start, event, axis) => {
      assert.equal(axis, "z");
      return { z: event.clientX / 10 };
    },
    arrowScreenDirection: () => ({ x: 1, y: 0 }),
    syncInstant3dStepLabel: (_view, _event, step) => steps.push(step),
    hideInstant3dStepLabel() {},
    queueNewFeaturePreview: () => assert.fail("a drag queued a preview rebuild"),
    applyHandleDrag, dragStepFor, dragStepText, instant3dDisplayValue, sidewaysPixels, snapInstant3dParameter,
  };
  const functions = [beginInstant3dDragSource, beginMoveBodyHandleDragSource, moveBodyPreviewPartSource, positionMoveBodyPreviewSource, syncFeatureFormValueSource].join("\n");
  const api = new Function(...Object.keys(bindings),
    functions + "\nreturn {beginInstant3dDrag,positionMoveBodyPreview};")(...Object.values(bindings));
  api.positionMoveBodyPreview(view, liveGrp, preview, form.params);
  assert.equal(api.beginInstant3dDrag({ clientX: 0, clientY: 0, preventDefault() {} }, view), true);
  return { E, poses, form, updates, steps, body, handles, listeners,
    move: (clientX, clientY) => listeners.get("pointermove")({ clientX, clientY }),
    up: (type = "pointerup") => listeners.get(type)({ type }) };
}

test("the Move Body pointermove wiring transforms the existing mesh and defers form input to release", () => {
  const f = dragFixture();
  f.move(15, 40);
  assert.deepEqual(f.body.matrix.elements.slice(12, 15), [2, -3, 6]);
  assert.deepEqual(f.handles.map(handle => handle.position.toArray()), Array(3).fill([4, 1, 4]));
  assert.equal(f.E._instant3dPose.value, 6);
  f.move(-46, 40);
  assert.deepEqual(f.body.matrix.elements.slice(12, 15), [2, -3, -1]);
  assert.deepEqual(f.steps, ["1 cm", "1 cm"]);
  assert.deepEqual(f.updates, []);
  assert.deepEqual(f.form.params, offsets);
  f.up();
  assert.deepEqual(f.updates, [{ key: "dz", value: "-1" }]);
  assert.equal(f.listeners.size, 0);
});

test("pointer cancellation restores the matrix and leaves the form alone", () => {
  const f = dragFixture({ dx: 0, dy: 0, dz: 0, copy: true });
  assert.equal(f.body.visible, false);
  f.move(30, 0);
  assert.equal(f.body.visible, true);
  assert.equal(f.E._instant3dPose.value, 3);
  f.up("pointercancel");
  assert.equal(f.body.visible, false);
  assert.deepEqual(f.body.matrix.elements.slice(12, 15), [0, 0, 0]);
  assert.deepEqual(f.updates, []);
});
