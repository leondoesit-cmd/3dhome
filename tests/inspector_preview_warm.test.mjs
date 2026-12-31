import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as THREE from "../vendor/three/three.core.js";
import { offscreenPictureIdleStep, setInspectorPictureCompile } from "../js/picture_idle.js";
import { sourceFunctionText } from "./helpers/source_function.mjs";

const src = readFileSync(new URL("../js/inspector_preview.js", import.meta.url), "utf8");
const fn = name => sourceFunctionText(src, name);

function previewFixture(overrides = {}) {
  const scene = new THREE.Scene(), overlayScene = new THREE.Scene(), overlayRoot = new THREE.Group();
  const S = { sel: null, invisibleRoof: false };
  const window = new EventTarget(), host = new EventTarget();
  const classes = new Set(), state = {classList: {add: key => classes.add(key), remove: key => classes.delete(key), contains: key => classes.has(key)}};
  host.getBoundingClientRect = () => ({ width: 100, height: 100 });
  host.classList = { contains: () => false, remove() {} };
  host.prepend = () => {};
  overlayScene.add(overlayRoot);
  let sources = [];
  const deps = {
    THREE, S, window, overlayScene, overlayRoot,
    document: {
      getElementById: id => id === "inspectorPreview" ? host : id === "inspectorPreviewCanvas" ? {} : id === "inspectorPreviewState" ? state : null,
      createElement: () => ({ setAttribute() {} }),
    },
    renderer: { shadowMap: { enabled: false }, setSize() {}, coordinateSystem: THREE.WebGPUCoordinateSystem },
    t() {}, onLangChange() {}, fitSelection: () => true, scheduleRender() {},
    onPointerDown() {}, onPointerMove() {}, onPointerUp() {}, threeHere: () => true,
    canvasDisplayed: () => true, ensureRenderer() {}, itemTransformHeld: () => false,
    pictureIdleStep: () => ({}), getMainScene: () => scene, updateCamera() {}, shadowRevision: () => 0,
    getSelectionObjects3D: () => sources, stopShadowSetPrewarm: () => false, previewOccluders: () => [],
    renderGPU() { return true; }, warmPreview() {},
    ...overrides,
  };
  return {
    S, scene, window, overlayScene, overlayRoot, classes,
    select(mesh, id) { sources = mesh ? [mesh] : []; S.sel = mesh ? { kind: "item", ref: { id } } : null; },
    ...Function(...Object.keys(deps), `
      let host, canvas, stateEl, resetBtn, roofBtn, syncPending, pointerId, resetPending;
      let visible, sceneRevision = 0, overlayDirty = true, selectionKey = "";
      let heldPaint, paintSince, shadersWarming, seenShadowRev, previewWidth, previewHeight, drawRetries=0;
      let releaseOverlay, plannerLights = true, pieceFirst = false;
      const SUPPORTED = { item: true }, initialized = true, camera = new THREE.PerspectiveCamera();
      let mainVariants = new WeakMap();
      const overlayVariants = new WeakMap();
      const ownLights = { invalidate() {}, swapIn() {}, swapOut() {} };
      ${["ensureElements", "keyForSelection", "syncInspectorPreview", "rebuildSelectionOverlay",
          "trackOverlayRenderObjects", "paint", "pendingVariants", "syncOverlayMatrices", "renderSelectionOverlay"]
        .map(fn).join("\n")}
      return { sync: syncInspectorPreview, paint, mainVariants,
        track(objects) { releaseOverlay = trackOverlayRenderObjects(objects, overlayScene); } };
    `)(...Object.values(deps)),
  };
}

test("preview readiness follows a successful draw of the current selection", () => {
  let rendered = false;
  const fixture = previewFixture({renderGPU: () => rendered});
  fixture.S.invisibleRoof = true;
  fixture.select(new THREE.Mesh(new THREE.BoxGeometry()), 1);
  fixture.sync(); fixture.paint();
  assert.equal(fixture.classes.has("ready"), false);
  rendered = true; fixture.paint();
  assert.equal(fixture.classes.has("ready"), true);
  fixture.select(new THREE.Mesh(new THREE.BoxGeometry()), 2); fixture.sync();
  assert.equal(fixture.classes.has("ready"), false);
});

test("a persistent unavailable renderer exhausts two retries and each selection can recover", () => {
  let queued=0, draws=0, available=false;
  const fixture=previewFixture({scheduleRender:()=>queued++, renderGPU:()=>{draws++;return available;}});
  fixture.S.invisibleRoof=true;
  fixture.select(new THREE.Mesh(new THREE.BoxGeometry()),1); fixture.sync();
  queued=1;
  while(queued && draws<8){queued--;fixture.paint();}
  assert.equal(draws,3); assert.equal(queued,0); assert.equal(fixture.classes.has("ready"),false);
  available=true;
  fixture.select(new THREE.Mesh(new THREE.BoxGeometry()),2); fixture.sync(); fixture.paint();
  assert.equal(fixture.classes.has("ready"),true);
});

test("a failed scene initialization waits for a usable scene before rescheduling", async () => {
  let dyn=null, resumed=0;
  const check=Function("threeLoaded","getDynGroup","init3D","syncInspectorPreview","THREE",
    "let selectionBox,center;"+fn("threeHere")+";return threeHere;")(
      ()=>true,()=>dyn,()=>Promise.resolve(),()=>resumed++,THREE);
  assert.equal(check(),false); await Promise.resolve(); assert.equal(resumed,0);
  assert.equal(check(),false); dyn={}; await Promise.resolve(); assert.equal(resumed,1);
  assert.equal(check(),true);
});

test("known shader inputs skip culling until a pipeline input changes", t => {
  const camera = new THREE.PerspectiveCamera(55,1,.1,100);
  const scan = Function("THREE","camera","renderer",fn("pendingVariants")+";return pendingVariants;")(
    THREE,camera,{coordinateSystem:THREE.WebGPUCoordinateSystem});
  const scene = new THREE.Scene(), mesh = new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshStandardMaterial());
  mesh.position.z=-4;scene.add(mesh);
  const known=new WeakMap(), cull=t.mock.method(THREE.Frustum.prototype,"intersectsObject");
  function warm(){
    const [entry]=scan(scene,known);assert.equal(entry[0],mesh);
    known.set(mesh,{key:entry[1],failures:0});
    assert.equal(scan(scene,known).length,0);
  }
  warm();
  const previous=cull.mock.callCount(); camera.position.x=.1;
  assert.equal(scan(scene,known).length,0);assert.equal(cull.mock.callCount(),previous);
  mesh.material.needsUpdate=true;warm();
  mesh.scale.x=-1;warm();
  mesh.receiveShadow=true;warm();
  mesh.geometry=new THREE.SphereGeometry();warm();
  mesh.material=[mesh.material,new THREE.MeshStandardMaterial()];warm();
  mesh.material[1].needsUpdate=true;warm();
});

test("overlay retirement keeps draw records and listeners bounded across selections", () => {
  let preview;
  preview = previewFixture({
    renderer: { shadowMap: {}, setSize() {}, clearDepth() {}, coordinateSystem: THREE.WebGPUCoordinateSystem },
    warmPreview(scene, entries, known) {
      for (const [mesh, key] of entries) known.set(mesh, { key, failures: 0 });
    },
    renderGPU(renderer, scene) {
      if (scene === preview.overlayScene) draw(preview.overlayRoot.children[0], scene);
      return true;
    },
  });
  const sources = [new THREE.Mesh(new THREE.BoxGeometry()), new THREE.Mesh(new THREE.BoxGeometry())];
  sources.forEach(mesh => { mesh.frustumCulled = false; });
  const active = new Set();
  const objects = {
    createRenderObject(nodes, geometries, renderer, mesh, material) {
      const dispose = () => record.dispose(), update = () => {};
      const record = {
        onDispose: () => active.delete(record),
        dispose() {
          material.removeEventListener("dispose", dispose);
          mesh.geometry.removeEventListener("dispose", update);
          record.onDispose();
        },
      };
      material.addEventListener("dispose", dispose);
      mesh.geometry.addEventListener("dispose", update);
      active.add(record);
      return record;
    },
  };
  preview.track(objects);
  const draw = (mesh, scene) => objects.createRenderObject(null, null, null, mesh, mesh.material, scene);
  sources.forEach(mesh => draw(mesh, preview.scene));
  for (let n = 0; n < 20; n++) {
    preview.select(sources[n % 2], n % 2);
    preview.sync();
    preview.paint();
    preview.paint();
    assert.equal(active.size, 3);
    assert.equal(sources.reduce((sum, mesh) => sum + mesh.geometry._listeners.dispose.length, 0), 3);
    assert.equal(sources.reduce((sum, mesh) => sum + mesh.material._listeners.dispose.length, 0), 3);
  }
});

test("a hidden inspector replaces the old model when another project reuses its selected ID", () => {
  const preview = previewFixture();
  const old = new THREE.Mesh(new THREE.BoxGeometry()), replacement = new THREE.Mesh(new THREE.SphereGeometry());
  preview.select(old, 7);
  preview.sync();
  preview.paint();
  assert.equal(preview.overlayRoot.children[0].previewSource, old);
  preview.select(null);
  preview.sync();
  preview.window.dispatchEvent(new Event("scene3d:rebuilt"));
  preview.select(replacement, 7);
  preview.sync();
  preview.paint();
  assert.equal(preview.overlayRoot.children[0].previewSource, replacement);
});

test("a rejected inspector compile replays a pending paint and retries the failing variant once", async () => {
  let reject, queued = 0, logged = 0;
  const renderer = {
    _nodes: { getForRenderAsync: async () => {} },
    _renderContexts: { get() {} },
    _createObjectPipeline() {},
    async compileAsync() {
      await this._nodes.getForRenderAsync({ object: bad });
      await new Promise((resolve, fail) => { reject = fail; });
    },
  };
  const api = Function("renderer", "THREE", "pictureIdleStep", "forgetLightKeys", "canvasDisplayed", "scheduleRender", "console",
    "setInspectorPictureCompile",
    `const camera = new THREE.PerspectiveCamera();
     let sceneRevision = 0, paintSince = 0, shadersWarming = false;
     ${fn("warmPreview")}
     ${fn("pendingVariants")}
     ${fn("notePreviewCompileFailure")}
     return { warmPreview, pendingVariants, painting: () => shadersWarming };`)(
    renderer, THREE, () => ({}), () => {}, () => true, () => { queued++; }, { error() { logged++; } }, setInspectorPictureCompile);
  const scene = new THREE.Scene(), known = new WeakMap();
  const bad = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
  const good = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
  bad.frustumCulled = good.frustumCulled = false;
  // The vendored Camera's coordinate system normally comes from an initialized renderer.
  renderer.coordinateSystem = THREE.WebGPUCoordinateSystem;
  scene.add(bad, good);
  const turn = () => new Promise(resolve => setImmediate(resolve));
  for (let attempt = 1; attempt <= 2; attempt++) {
    api.warmPreview(scene, api.pendingVariants(scene, known), known);
    await turn();
    assert.equal(api.painting(), true, "a repaint during compilation waits for completion");
    assert.equal(offscreenPictureIdleStep(false, 0).waitMs, 50, "background readbacks wait for the inspector pipeline");
    assert.deepEqual(offscreenPictureIdleStep(true, 0), { go: true }, "explicit picture demand keeps priority");
    reject(new Error("bad variant"));
    await turn();
    assert.equal(api.painting(), false);
    assert.equal(offscreenPictureIdleStep(false, 0).waitMs, undefined, "a rejected compile releases background work");
    assert.equal(queued, attempt, "the pending paint was scheduled again");
  }
  assert.deepEqual(api.pendingVariants(scene, known).map(([mesh]) => mesh), [good]);
  assert.equal(logged, 2);
  let held = true, draws = 0;
  const preview = previewFixture({
    renderer: { shadowMap: { enabled: true }, setSize() {}, coordinateSystem: THREE.WebGPUCoordinateSystem },
    itemTransformHeld: () => held,
    pictureIdleStep: () => held ? { waitMs: 700 } : {},
    renderGPU(renderer, scene) {
      assert.equal(scene, preview.scene);
      assert.ok(bad.visible && scene.children.includes(bad), "Invisible roof paints the selected mesh itself");
      draws++;
      return true;
    },
  });
  preview.S.invisibleRoof = true;
  preview.scene.add(bad);
  preview.select(bad, 1);
  preview.sync();
  preview.mainVariants.set(bad, known.get(bad));
  preview.paint();
  assert.equal(draws, 0, "an ordinary draw still waits for the held gesture");
  held = false;
  preview.paint();
  assert.equal(draws, 1);
  bad.material.needsUpdate = true;
  scene.add(bad);
  assert.equal(api.pendingVariants(scene, known).length, 2, "a new version can warm");
});

test("a cold preview shows the selected piece while its surroundings still compile", () => {
  const warmed = [], drawn = [];
  const preview = previewFixture({
    renderer: { shadowMap: {}, setSize() {}, clearDepth() {}, setClearColor() {}, coordinateSystem: THREE.WebGPUCoordinateSystem },
    warmPreview(scene, entries, known) {
      warmed.push(scene === preview.overlayScene ? "piece" : "room");
      if (scene === preview.overlayScene || preview.roomReady)
        for (const [mesh, key] of entries) known.set(mesh, { key, failures: 0 });
    },
    renderGPU(renderer, scene) { drawn.push(scene === preview.overlayScene ? "piece" : "room"); return true; },
    drawPieceAlone: scene => { drawn.push("alone"); return true; },
  });
  const mesh = new THREE.Mesh(new THREE.BoxGeometry());
  mesh.frustumCulled = false;
  preview.scene.add(mesh);
  preview.select(mesh, 1); preview.sync();
  preview.paint();
  assert.deepEqual(warmed, ["piece"], "the few shaders of the piece come first");
  assert.equal(preview.classes.has("ready"), false);
  preview.paint();
  assert.deepEqual([warmed, drawn], [["piece", "room"], ["alone"]]);
  assert.equal(preview.classes.has("ready"), true, "the loading note goes as soon as the piece shows");
  preview.roomReady = true;
  preview.paint(); preview.paint();
  assert.deepEqual(drawn, ["alone", "room", "piece"], "then the whole view, once");
});
