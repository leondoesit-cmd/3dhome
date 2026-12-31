import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import * as THREE from "../vendor/three/three.core.js";
import { jointContext, jointOpenings } from "../js/geometry.js";
import { moduleFunctionTexts } from "./helpers/module_function_lookup.mjs";
import { moduleSource } from "./helpers/module_source.mjs";
import { sourceFunctionText, withSetters } from "./helpers/source_function.mjs";

const view3dDeclarationNames = [
  "setupSkyAndWalkControls",
  "setOrbitCamera",
  "buildStraightWall",
  "straightWallCuts",
  "straightOpeningFrames",
  "addAutoSkirting",
  "wallBandFinish",
  "addWallFraming",
  "framingColor",
  "disposeStorey",
  "addSampledRailing",
  "addRailSegment",
  "warmFadePipelines",
  "warmKey",
];
const view3dDeclarationTexts = moduleFunctionTexts("js/view3d.js", view3dDeclarationNames);
const view3dDeclarations = new Map(view3dDeclarationNames.map((name, index) => [name, view3dDeclarationTexts[index]]));

const noop = () => {};

test("inspector sight lines keep both ordinary and custom obstructions after a move", () => {
  const dyn = new THREE.Group(), camera = new THREE.PerspectiveCamera();
  camera.position.z = 10;
  const selectionBox = new THREE.Box3(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1));
  const makeBlocker = () => new THREE.Mesh(new THREE.BoxGeometry(5, 5, 1), new THREE.MeshBasicMaterial());
  const wall = makeBlocker(), custom = makeBlocker(), selected = makeBlocker();
  custom.raycast = function (ray, hits) { THREE.Mesh.prototype.raycast.call(this, ray, hits); };
  wall.position.z = 5;
  custom.position.z = 7;
  selected.position.z = 8;
  dyn.add(wall, custom, selected);
  const ctx = { THREE, camera, getDynGroup: () => dyn, selectionBox, center: new THREE.Vector3(),
    belongsToSelection: o => o === selected, S: {} };
  vm.runInNewContext(sourceFunctionText(moduleSource("js/inspector_preview.js"), "previewOccluders"), ctx);
  assert.deepEqual(new Set(ctx.previewOccluders()), new Set([wall, custom]));
  wall.position.x = 20;
  assert.deepEqual(new Set(ctx.previewOccluders()), new Set([custom]));
  const hidden = new THREE.Group();
  dyn.add(hidden); hidden.add(custom); hidden.visible = false;
  custom.raycast = () => { throw new Error("hidden mesh was ray-tested"); };
  assert.equal(ctx.previewOccluders().length, 0);
});
test("wall drag rays prune moving and faded pieces before triangle tests", () => {
  const root = new THREE.Group(), ray = new THREE.Raycaster(new THREE.Vector3(0,0,20), new THREE.Vector3(0,0,-1));
  const wall = { id:1 }, chair = { id:2 }, rider = { id:3 }, faded = { id:4 }, other = { id:5 };
  const calls = [];
  function block(z, data) {
    const group = new THREE.Group(); group.position.z = z; Object.assign(group.userData, data); root.add(group);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(4,4,1));
    mesh.raycast = function(r, hits) {calls.push(data.item || data.wall); THREE.Mesh.prototype.raycast.call(this, r, hits);};
    group.add(mesh);
    return group;
  }
  block(4, {wall}); block(7, {item:chair}); block(9, {item:rider}); block(12, {item:faded});
  const blocker = block(14, {item:other});
  root.updateMatrixWorld(true);
  const ctx = {THREE, camera:{}, ready3D:true, extTick:null, pointerRay:()=>ray,
    xyz:v=>({x:v.x,y:v.y,z:v.z}), descendantsOf:(it,set)=>set.add(rider),
    itemUserUnpickable:it=>it===faded, pickableRoots:rank=>rank?[]:[root], cutAway:()=>false,
    targetOf:o=>o.parent.userData.wall ? {kind:"wall",ref:wall} : {kind:"item",ref:o.parent.userData.item}};
  const src = moduleSource("js/view3d/drag_probe.js");
  vm.runInNewContext(["faceNormal","dragProbe3D"].map(name=>sourceFunctionText(src, name)).join("\n"),ctx);
  assert.equal(ctx.dragProbe3D(0,0,[chair]).wall, null, "solid furniture blocks the wall");
  assert.deepEqual(calls,[wall,other]);
  blocker.userData.seeThrough = true;
  calls.length = 0;
  ctx.pointerRay = () => { throw new Error("prepared pointer ray was rebuilt"); };
  assert.equal(ctx.dragProbe3D(0,0,[chair],{ caster:ray }).wall.id,1);
  assert.deepEqual(calls,[wall]);
});
function harness(names, context) {
  const code = names.map(n => view3dDeclarations.get(n)).join("\n");
  vm.runInNewContext(withSetters(code), context);
  return context;
}

test("orbit requested before 3D startup retains the queued pose", () => {
  const el = {addEventListener: noop, parentNode: {appendChild: noop}};
  const state = harness(["setupSkyAndWalkControls", "setOrbitCamera"], {
    THREE: {...THREE, PointsNodeMaterial: class extends THREE.MeshBasicMaterial { constructor() { super(); } }},
    TSL: {attribute: noop}, S: {}, setQualityPreset: noop, window: el,
    document: {createElement: () => ({firstElementChild: {...el, firstElementChild: el}})},
    renderer: {init: () => new Promise(noop), domElement: el}, scene: new THREE.Scene(),
    editUp: noop, view3dLocals: {}, tgt: null, upd: noop, clamp: THREE.MathUtils.clamp,
  });
  const pose = {radius: 905, theta: 2, phi: 0.8, target: {x: 15, y: 42, z: -100}};
  state.setOrbitCamera(pose);
  state.setupSkyAndWalkControls();
  assert.equal(state.pendingOrbitCamera, null);
  assert.deepEqual([state.radius, state.theta, state.phi], [905, 2, 0.8]);
  assert.deepEqual(state.tgt.toArray(), [15, 42, -100]);
});

test("straight wall and skirt respect display opacity and contain their correctly positioned studs", () => {
  const w = {id: 8, a: 0, b: 1, wallTypeId: "generic", height: 240};
  const band = {start: -5, end: 5, center: 0, id: "frame", material: "generic-masonry"};
  const studs = [20, 40].map(s => ({s, layerId: band.id, point: {x: 10, z: 70+s},
    material: "wood", tangent: {x: 0, z: 1}, bottom: 0, length: 240, width: 5, depth: 8}));
  const structureRoot = new THREE.Group();
  const api = harness(["buildStraightWall", "straightWallCuts", "straightOpeningFrames", "addAutoSkirting", "wallBandFinish", "addWallFraming", "framingColor"], {
    THREE, S: {walls: [w], openings: []}, structureRoot, normalizeWall: noop, jointOpenings,
    wallGeom: () => ({L: 100, dx: 0, dz: 100, ux: 0, uz: 1, a: {x: 10, z: 70}}),
    wallThickness: () => 10, tJoinStep: () => null, cutH: () => Infinity,
    wallLayerBands: () => [band], wallFraming: () => ({members: studs}), addWallCaps: noop, addWallCores: noop, wallCoresAt: () => [],
    mepXray: () => true, wallXrayOpacity: () => 0.43, isSharedSurface: () => false,
    pbrEntryFor: () => null, limitPaintReflectance: noop, paintRoughness: () => 0.9, MAT_PROPS: {},
    wallTrims: () => ({own: {1: false, "-1": false}}),
  });
  const joints = jointContext(undefined, [w]);
  joints.openings = new Map();
  api.buildStraightWall(w, 0xffffff, null, joints);
  const [wall] = structureRoot.children, meshes = wall.children.filter(c => c.isMesh);
  assert.equal(meshes.length, 2);
  for (const mesh of meshes) {
    assert.equal(mesh.material.opacity, 0.43);
    assert.equal(mesh.material.userData.wallXray, true);
  }
  const frame = wall.children.find(c => c.userData.wallFraming === w.id);
  assert.equal(frame.children.length, 2);
  assert.equal(frame.children[0].material, frame.children[1].material);
  for (const [i, stud] of frame.children.entries()) {
    const p = stud.getWorldPosition(new THREE.Vector3());
    assert.ok(p.distanceTo(new THREE.Vector3(10, 120, studs[i].point.z)) < 1e-8);
  }
});

test("discarding a storey frees even nested unmerged item resources once, keeping shared finishes", () => {
  const group = new THREE.Group(), item = new THREE.Group(), pivot = new THREE.Group();
  const geo = new THREE.BoxGeometry(), finish = new THREE.MeshStandardMaterial();
  const map = new THREE.Texture(); finish.map = map;
  item.userData.item = {id: 1};
  group.add(item); item.add(pivot);
  item.add(new THREE.Mesh(geo, finish)); pivot.add(new THREE.Mesh(geo, [finish, finish]));
  const shell = new THREE.Mesh(); shell.userData.ownGeometry = true; group.add(shell);
  const disposed = [];
  for (const resource of [geo, finish, map, shell.geometry, shell.material]) {
    resource.addEventListener("dispose", () => disposed.push(resource));
  }
  harness(["disposeStorey"], {releaseItemLights: noop}).disposeStorey(group);
  assert.deepEqual(disposed, [geo, finish, shell.geometry]);
});

test("sampled railing rails and posts share their finish", () => {
  const group = new THREE.Group();
  harness(["addSampledRailing", "addRailSegment"], {
    THREE, S: {}, wallThickness: () => 8, wallXrayOpacity: () => 0.33,
    wallPointAt: (_w, s) => ({x: s, z: 12}),
  }).addSampledRailing(group, {}, {L: 200}, {top: 100, bottom: 0}, 0xffffff, true);
  assert.ok(group.children.length > 3);
  assert.equal(new Set(group.children.map(c => c.material)).size, 1);
  assert.equal(group.children[0].material.opacity, 0.33);
});

test("fade compilation uses a detached group and releases its cloned material on failure", async () => {
  const scene = new THREE.Scene(), structureRoot = new THREE.Group();
  const wall = new THREE.Mesh(); structureRoot.add(wall); scene.add(structureRoot);
  let compiled = false, disposed = false;
  const api = harness(["warmFadePipelines", "warmKey"], {
    THREE, scene, structureRoot, camera: {}, cutStyle: () => "fade", warmQueued: false,
    warmRoot: null, warmKeys: new Set(), tgt: new THREE.Vector3(), requestIdleCallback: f => f(),
    renderer: {compileAsync(root, camera, target) {
      assert.equal(target, scene); assert.equal(root.parent, null);
      root.children[0].material.addEventListener("dispose", () => { disposed = true; });
      compiled = true;
      return Promise.reject(new Error("compile failed"));
    }},
  });
  api.warmFadePipelines();
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(compiled && disposed);
  assert.equal(api.warmRoot.children.length, 0);
});
