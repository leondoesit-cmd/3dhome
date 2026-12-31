import { t, onLangChange } from "./i18n.js";
// Quarter-screen, selection-fitted 3D preview for the Properties inspector.
// It deliberately shares the live planner scene (so nearby walls, floors and
// furniture remain visible) but owns a small renderer and an orbit-only camera.
import { THREE, TSL, threeLoaded } from "./three_lazy.js";
import { S } from "./state.js";
import { createRenderer, forgetLightKeys, ready, render as renderGPU, retainShaderCaches } from "./gpu.js";
import { getDynGroup, getMainScene, getSelectionBox3D, getSelectionObjects3D, init3D, registerPlannerLights, roomBounce, stopShadowSetPrewarm, shadowRevision } from "./view3d.js";
import { wallById, wallGeom, wallTangentAt } from "./geometry.js";
import { createInspectorLights } from "./inspector_lights.js";
import { itemTransformHeld, pictureIdleStep, setInspectorPictureCompile } from "./picture_idle.js";
import { createLightLoop } from "./light_loop.js";

var seenShadowRev = -1, // shadowRevision() the stand-in maps were last invalidated at
  shadowRepaintT = 0;
var host = null,
  canvas = null,
  stateEl = null,
  resetBtn = null,
  roofBtn = null,
  renderer = null,
  previewWidth = 0,
  previewHeight = 0,
  plannerLights = false, // registerPlannerLights has run on this renderer
  // stand-ins for the lights that can cast: their shadow nodes are this renderer's alone (js/inspector_lights.js)
  ownLights = createInspectorLights(),
  camera = null,
  overlayScene = null,
  overlayRoot = null,
  releaseOverlay = null,
  overlayDirty = true,
  resizeObserver = null,
  initialized = false,
  visible = false,
  syncPending = false,
  resetPending = false,
  renderQueued = false,
  drawRetries = 0,
  paintSince = null,
  heldPaint = false,
  selectionKey = "",
  // three is late-bound, so these two cannot be built at module scope any more.
  // ensureThreeHere() fills them in before anything reads them.
  selectionBox = null,
  center = null,
  radius = 20,
  theta = Math.PI * 0.25,
  phi = Math.PI * 0.34,
  pointerId = null,
  pointerX = 0,
  pointerY = 0,
  shadersWarming = false,
  pieceFirst = false, // the piece alone is on the canvas while its surroundings compile
  sceneRevision = 0,
  mainVariants = new WeakMap(),
  overlayVariants = new WeakMap();

var SUPPORTED = {
  item: true,
  items: true,
  wall: true,
  walls: true,
  opening: true,
  room: true,
};

function keyForSelection() {
  var sel = S.sel;
  if (!sel) return "";
  if (sel.ref && sel.ref.id != null) return sel.kind + ":" + sel.ref.id;
  if (sel.kind === "room") return "room:" + String(sel.ref);
  if (sel.refs) return sel.kind + ":" + sel.refs.map(function (ref) {
    return ref && ref.id != null ? ref.id : String(ref);
  }).join(",");
  return sel.kind;
}

function ensureElements() {
  if (host) return true;
  host = document.getElementById("inspectorPreview");
  canvas = document.getElementById("inspectorPreviewCanvas");
  stateEl = document.getElementById("inspectorPreviewState");
  resetBtn = document.getElementById("inspectorPreviewReset");
  if (!host || !canvas) return false;
  roofBtn = document.getElementById("inspectorPreviewRoof");
  const toggle = document.createElement("button");
  toggle.className = "inspector-preview-toggle";
  toggle.setAttribute("aria-expanded", "false");
  const label = () => { toggle.textContent = t(host.classList.contains("preview-expanded") ? "workflow_preview_hide" : "workflow_preview_show"); };
  toggle.onclick = () => { const expanded = host.classList.toggle("preview-expanded"); toggle.setAttribute("aria-expanded", String(expanded)); label(); canvasResized(); };
  host.prepend(toggle); label(); onLangChange(label);

  function syncRoof() {
    if (roofBtn) roofBtn.setAttribute("aria-pressed", String(!!S.invisibleRoof));
    scheduleRender();
  }
  syncRoof();
  window.addEventListener("planner-navigation-restored", syncRoof);
  if (roofBtn) roofBtn.addEventListener("click", function () {
    var cb = document.getElementById("cb_invisible_roof");
    if (cb) { cb.checked = !S.invisibleRoof; cb.dispatchEvent(new Event("change")); }
  });

  host.addEventListener("pointerdown", onPointerDown);
  host.addEventListener("pointermove", onPointerMove);
  host.addEventListener("pointerup", onPointerUp);
  host.addEventListener("pointercancel", onPointerUp);
  host.addEventListener("wheel", function (event) {
    // The preview is intentionally orbit-only. Consume the wheel over it so a
    // trackpad cannot accidentally zoom either this camera or the main view.
    event.preventDefault();
  }, { passive: false });
  host.addEventListener("dblclick", function (event) {
    if (event.target.closest("button")) return;
    resetView();
  });
  if (resetBtn) resetBtn.addEventListener("click", function (event) {
    event.preventDefault();
    event.stopPropagation();
    resetView();
  });
  if (typeof ResizeObserver === "function") {
    resizeObserver = new ResizeObserver(canvasResized);
    resizeObserver.observe(host);
    resizeObserver.observe(canvas);
  }
  // A drawer slides into view without changing the canvas dimensions.
  if (typeof IntersectionObserver === "function")
    new IntersectionObserver(canvasResized).observe(canvas);
  function syncPreviewMaterials() {
    sceneRevision++;
    overlayDirty = true;
    if (visible) scheduleRender();
  }
  window.addEventListener("scene3d:rebuilt", function () {
    ownLights.invalidate();
    syncPreviewMaterials();
  });
  window.addEventListener("scene3d:surfaces", syncPreviewMaterials);
  window.addEventListener("customTextureLoaded", scheduleRender);
  // the main view marked shadows stale (a piece moved or resized in place):
  // with shadows on, repaint once things settle so the stand-ins redraw
  // (paint compares shadowRevision); trailing, so a drag is one repaint
  window.addEventListener("scene3d:shadows", function () {
    if (!visible || !S.invisibleRoof) return;
    clearTimeout(shadowRepaintT);
    shadowRepaintT = setTimeout(scheduleRender, 150);
  });
  return true;
}

function canvasDisplayed() {
  if (!visible) return false;
  const rect = canvas.getClientRects()[0];
  return !!rect && rect.right - rect.left > 2 && rect.bottom - rect.top > 2 &&
    rect.right > 0 && rect.bottom > 0 && rect.left < window.innerWidth && rect.top < window.innerHeight;
}

function canvasResized() {
  if (syncPending && canvasDisplayed()) { drawRetries = 0; syncInspectorPreview(); }
  else scheduleRender();
}

function ensureRenderer() {
  if (renderer || !canvas) return;
  try {
    // Use the planner's same masked light equations, with a uniform loop for
    // punctual lights that have no map in this renderer. In the default
    // preview even a light assigned a map by the main view has no map here.
    const { lighting } = createLightLoop(THREE, TSL, {
      ...roomBounce?.loopMasks,
      shadows: () => !!renderer?.shadowMap.enabled,
    });
    renderer = createRenderer({
      canvas: canvas,
      antialias: true,
      alpha: false,
      lighting,
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.shadowMap.enabled = false;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    camera = new THREE.PerspectiveCamera(42, 1, 0.5, 50000);
    overlayScene = new THREE.Scene();
    lighting.getNode(overlayScene).loopOn = false;
    overlayRoot = new THREE.Group();
    overlayRoot.name = "Inspector selection overlay";
    overlayScene.add(new THREE.HemisphereLight(0xffffff, 0x857966, Math.PI * 0.92));
    var overlaySun = new THREE.DirectionalLight(0xfff2df, Math.PI * 1.35);
    overlaySun.position.set(500, 750, 360);
    overlayScene.add(overlaySun);
    overlayScene.add(overlayRoot);
    ready(renderer).then(function () {
      retainShaderCaches(renderer, 1024);
      releaseOverlay = trackOverlayRenderObjects(renderer._objects, overlayScene);
      // Node building continues after compileAsync restores the render tree.
      // Keep the main view's GPU-owned PMREM out of both preview cache keys
      // and its builders, without changing the shared scene across an await.
      const nodes = renderer._nodes;
      const environment = nodes.getEnvironmentNode;
      nodes.getEnvironmentNode = function (scene) {
        return scene === getMainScene() ? null : environment.call(this, scene);
      };
      initialized = true;
      scheduleRender();
    }).catch(function (error) {
      if (window.console && console.error) console.error("Inspector 3D preview failed:", error);
    });
  } catch (error) {
    if (window.console && console.error) console.error("Inspector 3D preview failed:", error);
  }
}

function fitSelection(resetAngles) {
  // A scene rebuild can arrive before the first lazy preview initialization.
  if (!selectionBox || !center || !canvasDisplayed()) return false;
  var box = getSelectionBox3D();
  if (!box || box.isEmpty()) return false;
  var sphere = box.getBoundingSphere(new THREE.Sphere());
  selectionBox.copy(box);
  center.copy(sphere.center);
  radius = Math.max(5, sphere.radius);
  if (resetAngles) {
    var front = frontOrbit();
    theta = front.theta;
    phi = front.phi;
  }
  return true;
}

// The authored furniture convention is local +Z = front. placeItem rotates the
// model by -rot around Y, so its world-facing vector is (-sin(rot), cos(rot)).
// A wall/opening uses the perpendicular to its tangent. The camera starts on
// that forward normal, almost level with the selection, rather than at the old
// generic bird's-eye diagonal. Dragging can still orbit away from this view.
function frontOrbit() {
  var sel = S.sel,
    thetaFront = Math.PI * 0.25,
    phiFront = Math.PI * 0.47;
  if (!sel) return { theta: thetaFront, phi: phiFront };
  var item = sel.kind === "item" ? sel.ref
    : sel.kind === "items" && sel.refs && sel.refs.length ? sel.refs[0]
      : null;
  if (item) {
    var rotation = THREE.MathUtils.degToRad(Number(item.rot) || 0);
    thetaFront = Math.PI / 2 + rotation;
    return { theta: thetaFront, phi: phiFront };
  }
  var wall = sel.kind === "wall" ? sel.ref
    : sel.kind === "walls" && sel.refs && sel.refs.length ? sel.refs[0]
      : sel.kind === "opening" && sel.ref ? wallById(sel.ref.wall)
        : null;
  if (wall) {
    var geom = wallGeom(wall),
      station = sel.kind === "opening" ? Number(sel.ref.s) || geom.L / 2 : geom.L / 2,
      tangent = wallTangentAt(wall, station) || { x: geom.ux, z: geom.uz },
      nx = -(tangent.z != null ? tangent.z : tangent.uz),
      nz = tangent.x != null ? tangent.x : tangent.ux;
    thetaFront = Math.atan2(nz, nx);
  }
  return { theta: thetaFront, phi: phiFront };
}

function updateCamera(width, height) {
  if (!camera) return;
  camera.aspect = width / Math.max(1, height);
  var halfVertical = THREE.MathUtils.degToRad(camera.fov * 0.5),
    halfHorizontal = Math.atan(Math.tan(halfVertical) * camera.aspect),
    limitingHalfFov = Math.max(0.08, Math.min(halfVertical, halfHorizontal)),
    distance = radius / Math.sin(limitingHalfFov) * 1.12,
    sinPhi = Math.sin(phi);
  camera.near = Math.max(0.25, distance - radius * 2.2);
  camera.far = Math.max(50000, distance + radius * 30);
  camera.position.set(
    center.x + distance * sinPhi * Math.cos(theta),
    center.y + distance * Math.cos(phi),
    center.z + distance * sinPhi * Math.sin(theta),
  );
  camera.lookAt(center);
  camera.updateProjectionMatrix();
}

function scheduleRender() {
  if (!visible) {
    syncPending = false;
    paintSince = null;
    return;
  }
  if (renderQueued) return;
  paintSince ??= performance.now();
  renderQueued = true;
  const frame = () => requestAnimationFrame(function () {
    renderQueued = false;
    if (!canvasDisplayed()) { syncPending = visible; paintSince = null; return; }
    syncPending = false;
    // Selection can change before the same pointerdown establishes its drag.
    // Wait for that gesture to settle before starting a cold backend.
    if (itemTransformHeld()) heldPaint = true;
    if (heldPaint && pictureIdleStep(false, paintSince).waitMs) { scheduleRender(); return; }
    if (!threeHere()) { paintSince = null; return; }
    ensureRenderer();
    paint();
  });
  if (itemTransformHeld()) heldPaint = true;
  const wait = heldPaint ? pictureIdleStep(false, paintSince).waitMs : 0;
  if (wait) setTimeout(frame, wait);
  else frame();
}

function paint() {
  if (!visible || !initialized || !renderer || !camera || !host || host.hidden) return;
  if (itemTransformHeld()) heldPaint = true;
  if (heldPaint && pictureIdleStep(false, paintSince).waitMs) { scheduleRender(); return; }
  heldPaint = false;
  // Warm-up completion always replays the latest paint request. Until then the
  // piece on its own can still be turned.
  if (shadersWarming) {
    if (pieceFirst && !overlayDirty) {
      updateCamera(previewWidth, previewHeight);
      syncOverlayMatrices();
      drawPieceAlone(getMainScene());
    }
    return;
  }
  var scene = getMainScene();
  if (!scene) { paintSince = null; return; }
  var rect = host.getBoundingClientRect(),
    width = Math.max(2, Math.round(rect.width)),
    height = Math.max(2, Math.round(rect.height));
  if (width <= 2 || height <= 2) { syncPending = true; paintSince = null; return; }
  if (!fitSelection(resetPending)) { paintSince = null; return; }
  resetPending = false;
  // the selection's own copy follows a rebuild even while the draw waits below
  if (overlayDirty) rebuildSelectionOverlay();
  // Give the interactive preview priority over main-view background builds.
  if (stopShadowSetPrewarm()) { scheduleRender(); return; }
  const shadows = !!S.invisibleRoof;
  if (renderer.shadowMap.enabled !== shadows) mainVariants = new WeakMap();
  renderer.shadowMap.enabled = shadows;
  // the planner's light classes (room bounce, and the masks that stop the
  // sky and every light without a drawn shadow map at walls and ceilings);
  // stock nodes here showed light through every wall
  if (!plannerLights) plannerLights = registerPlannerLights(renderer);
  if (width !== previewWidth || height !== previewHeight) {
    renderer.setSize(width, height, false);
    previewWidth = width;
    previewHeight = height;
  }
  updateCamera(width, height);
  syncOverlayMatrices();
  let occluders = [], drawn = false;
  // never the main view's lights that can cast: three shares their shadow nodes
  // between renderers (see js/inspector_lights.js); a new set of them
  // re-keys the lights, which three would otherwise look up by draw count
  // a piece moved or resized in place is no rebuild, but the main view marks
  // its shadows dirty (shadowRevision): the stand-ins' maps are stale too
  var rev = shadowRevision();
  if (rev !== seenShadowRev) {
    seenShadowRev = rev;
    ownLights.invalidate();
  }
  if (ownLights.swapIn(scene, camera)) {
    mainVariants = new WeakMap();
    forgetLightKeys(renderer);
  }
  try {
    const main = pendingVariants(scene, mainVariants);
    const overlay = !shadows && pendingVariants(overlayScene, overlayVariants);
    /* The surroundings take many shaders and the piece takes a few, so a cold
       preview shows the piece first and the room around it when it is ready. */
    if (main.length && overlay && !overlay.length && !stateEl?.classList.contains("ready") && drawPieceAlone(scene)) {
      pieceFirst = true;
      stateEl?.classList.add("ready");
    }
    if (main.length || overlay?.length) {
      // the piece's few shaders wait only for a drag to end, the room's for quiet
      const pieceWaits = overlay && !!overlay.length;
      const { waitMs } = pictureIdleStep(pieceWaits, paintSince);
      if (waitMs) {
        heldPaint = true;
        scheduleRender();
      } else if (overlay?.length) {
        warmPreview(overlayScene, overlay, overlayVariants, true);
      } else {
        warmPreview(scene, main, mainVariants);
      }
      return;
    }
    // Compile even the occluders in the frame. Orbiting can expose them
    // again, and visibility here only affects the pixels, never the keys.
    // Variants that exhausted their async retries use this ordinary draw.
    // The held-gesture check above also covers that first synchronous draw.
    occluders = previewOccluders();
    occluders.forEach(function (object) { object.visible = false; });
    drawn = renderGPU(renderer, scene, camera);
    if (!drawn) {
      paintSince = null;
      if (drawRetries++ < 2) scheduleRender();
      return;
    }
    drawRetries = 0;
    pieceFirst = false;
    if (!shadows) renderSelectionOverlay();
    stateEl?.classList.add("ready");
    paintSince = null;
  } finally {
    occluders.forEach(function (object) { object.visible = true; });
    ownLights.swapOut(drawn && shadows);
  }
}

function pendingVariants(scene, known) {
  camera.coordinateSystem = renderer.coordinateSystem;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  scene.updateMatrixWorld();
  const matrix = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  const frustum = new THREE.Frustum().setFromProjectionMatrix(matrix, camera.coordinateSystem, camera.reversedDepth);
  const entries = [];
  scene.traverseVisible(object => {
    const material = object.material, geometry = object.geometry;
    if (!material || !geometry || !camera.layers.test(object.layers)) return;
    const previous = known.get(object);
    // A compiled material stays compiled when the camera moves. Its mesh
    // need not run a frustum test or rebuild a string key on every warm draw.
    if (previous?.material === material && previous.version === material.version &&
        previous.geometry === geometry && previous.receiveShadow === object.receiveShadow &&
        previous.mirrored === (object.matrixWorld.determinant() < 0) && previous.failures !== 1) return;
    if (object.frustumCulled && !frustum.intersectsObject(object)) return;
    const materials = Array.isArray(material) ? material : [material];
    const mirrored = object.matrixWorld.determinant() < 0;
    const key = [geometry.id, object.receiveShadow, mirrored,
      ...materials.map(m => m.id + ":" + m.version)].join(",");
    if (previous?.key !== key || previous.failures === 1) entries.push([object, key]);
    else if (!Array.isArray(material))
      Object.assign(previous, { material, version: material.version, geometry, receiveShadow: object.receiveShadow, mirrored });
  });
  return entries;
}

function warmPreview(scene, entries, known, urgent = false) {
  const revision = sceneRevision, since = paintSince;
  const keys = new Map(entries);
  const nodes = renderer._nodes, getForRender = nodes.getForRenderAsync;
  const context = renderer._renderContexts, getContext = context.get;
  const queuePipeline = renderer._createObjectPipeline;
  const obsolete = new Error("Preview compile superseded");
  let building;
  const readyToBuild = async () => {
    while (canvasDisplayed() && revision === sceneRevision) {
      const { waitMs } = pictureIdleStep(urgent, since);
      if (!waitMs) return;
      await new Promise(resolve => setTimeout(resolve, waitMs));
    }
    throw obsolete;
  };
  nodes.getForRenderAsync = async function (object) {
    // Check again after an asynchronous node build, before three uploads its
    // resources or requests a pipeline for it.
    await readyToBuild();
    if (building !== object.object && keys.has(building)) {
      known.set(building, { key: keys.get(building), failures: 0 });
    }
    building = object.object;
    const state = await getForRender.call(this, object);
    await readyToBuild();
    return state;
  };
  context.get = function (target, mrt, depth) {
    return getContext.call(this, target, mrt, depth ?? 0);
  };
  renderer._createObjectPipeline = function (object) {
    // Background meshes are generated by three and never in scene.children.
    if (keys.has(object) || !object.parent) return queuePipeline.apply(this, arguments);
  };
  forgetLightKeys(renderer);
  shadersWarming = true;
  setInspectorPictureCompile(true);
  let build;
  try {
    build = renderer.compileAsync(scene, camera);
  } catch (error) {
    build = Promise.reject(error);
  } finally {
    context.get = getContext;
    renderer._createObjectPipeline = queuePipeline;
  }
  build.then(() => {
    for (const [object, key] of entries) known.set(object, { key, failures: 0 });
  }, error => {
    if (error === obsolete || revision !== sceneRevision) return;
    notePreviewCompileFailure(known, keys, building);
    console.error("Inspector 3D preview compile failed:", error);
  }).finally(() => {
    nodes.getForRenderAsync = getForRender;
    shadersWarming = false;
    setInspectorPictureCompile(false);
    scheduleRender();
  });
}

function notePreviewCompileFailure(known, keys, building) {
  // Compile aborts the queue on the first failure. Keep the rest eligible.
  // If no object was reached, the failure was in compile setup for this batch.
  for (const [object, key] of keys.has(building) ? [[building, keys.get(building)]] : keys) {
    const previous = known.get(object);
    const failures = previous?.key === key ? previous.failures + 1 : 1;
    known.set(object, { key, failures });
  }
}

function trackOverlayRenderObjects(objects, overlayScene) {
  const live = new Set(), create = objects.createRenderObject;
  objects.createRenderObject = function (nodes, geometries, renderer, object, material, scene) {
    const renderObject = create.apply(this, arguments);
    if (scene === overlayScene) {
      live.add(renderObject);
      const dispose = renderObject.onDispose;
      renderObject.onDispose = () => {
        live.delete(renderObject);
        dispose();
      };
    }
    return renderObject;
  };
  // Three attaches listeners to the shared geometry and material. Release
  // only the overlay's draw records, keeping the source resources intact.
  return () => { for (const renderObject of live) renderObject.dispose(); };
}

function rebuildSelectionOverlay() {
  if (!overlayRoot) return;
  releaseOverlay?.();
  overlayRoot.clear();
  getSelectionObjects3D().forEach(function (source) {
    source.updateWorldMatrix(true, true);
    var clone = source.clone(true);
    clone.previewSource = source;
    clone.matrixAutoUpdate = false;
    clone.visible = true;
    clone.traverse(function (object) {
      object.visible = true;
      object.castShadow = false;
      object.receiveShadow = false;
    });
    overlayRoot.add(clone);
  });
  overlayDirty = false;
}

function syncOverlayMatrices() {
  for (const clone of overlayRoot.children) {
    clone.previewSource.updateWorldMatrix(true, false);
    clone.matrix.copy(clone.previewSource.matrixWorld);
    clone.matrixWorldNeedsUpdate = true;
  }
}

function renderSelectionOverlay() {
  if (!renderer || !overlayScene || !overlayRoot || !overlayRoot.children.length) return;
  // Keep the already-painted surroundings, but start the selected model with a
  // fresh depth buffer. It therefore appears in front of an occluding wall,
  // while its own tabletop, legs, shelves and glass still depth-test against
  // one another exactly as they do in the main 3D view.
  renderer.autoClear = false;
  renderer.clearDepth();
  try {
    renderGPU(renderer, overlayScene, camera);
  } finally {
    renderer.autoClear = true;
  }
}

/* The selected piece on a plain ground, before its surroundings are drawn. */
function drawPieceAlone(scene) {
  if (!overlayRoot || !overlayRoot.children.length) return false;
  renderer.setClearColor(scene?.background?.isColor ? scene.background : 0xd8d4ce, 1);
  return renderGPU(renderer, overlayScene, camera);
}

function belongsToSelection(object) {
  var sel = S.sel,
    refs = sel && sel.refs || [],
    node = object;
  if (!sel) return false;
  while (node) {
    var data = node.userData || {};
    if (sel.kind === "item" && data.item === sel.ref) return true;
    if (sel.kind === "items" && refs.indexOf(data.item) >= 0) return true;
    if (sel.kind === "wall" && data.wall === sel.ref) return true;
    if (sel.kind === "walls" && refs.indexOf(data.wall) >= 0) return true;
    if (sel.kind === "opening" && data.opening === sel.ref) return true;
    node = node.parent;
  }
  return false;
}

function previewOccluders() {
  var dyn = getDynGroup();
  if (!dyn || !camera || selectionBox.isEmpty()) return [];
  dyn.updateWorldMatrix(true, true);
  // Every sight line lies inside the box enclosing the camera and selection.
  // Keep custom raycasts (including their child traversal) intact.
  var corridor = selectionBox.clone().expandByPoint(camera.position),
    bounds = new THREE.Sphere(), candidates = [], custom = [];
  function collect(node) {
    if (!node.visible) return;
    if (node.raycast === THREE.Mesh.prototype.raycast && !node.morphTargetInfluences) {
      if (!belongsToSelection(node)) {
        if (!node.geometry.boundingSphere) node.geometry.computeBoundingSphere();
        bounds.copy(node.geometry.boundingSphere).applyMatrix4(node.matrixWorld);
        if (corridor.intersectsSphere(bounds)) candidates.push(node);
      }
    } else if (node.raycast !== THREE.Object3D.prototype.raycast) {
      custom.push(node);
      return;
    }
    node.children.forEach(collect);
  }
  collect(dyn);
  var min = selectionBox.min,
    max = selectionBox.max,
    samples = [center.clone()],
    raycaster = new THREE.Raycaster(),
    entry = new THREE.Vector3(),
    direction = new THREE.Vector3(),
    blocked = new Set();
  [min.x, max.x].forEach(function (x) {
    [min.y, max.y].forEach(function (y) {
      [min.z, max.z].forEach(function (z) {
        samples.push(new THREE.Vector3(x, y, z));
      });
    });
  });
  samples.forEach(function (sample) {
    direction.subVectors(sample, camera.position).normalize();
    raycaster.set(camera.position, direction);
    if (!raycaster.ray.intersectBox(selectionBox, entry)) return;
    var entryDistance = camera.position.distanceTo(entry);
    raycaster.far = Math.max(0, entryDistance - 0.5);
    var hits = raycaster.intersectObjects(candidates, false);
    if (custom.length) raycaster.intersectObjects(custom, true, hits);
    hits.forEach(function (hit) {
      var object = hit.object;
      if (!object || !object.isMesh || belongsToSelection(object)) return;
      for (let ancestor = object; ancestor; ancestor = ancestor.parent) if (!ancestor.visible) return;
      if (S.invisibleRoof && object.userData.role === "ceilingHidden") return;
      blocked.add(object);
    });
  });
  return Array.from(blocked);
}

function resetView() {
  fitSelection(true);
  scheduleRender();
}

function onPointerDown(event) {
  if (!canvasDisplayed() || !threeLoaded() || event.button !== 0 || event.target.closest("button")) return;
  pointerId = event.pointerId;
  pointerX = event.clientX;
  pointerY = event.clientY;
  host.classList.add("dragging");
  host.setPointerCapture(pointerId);
  event.preventDefault();
}

function onPointerMove(event) {
  if (event.pointerId !== pointerId) return;
  var dx = event.clientX - pointerX,
    dy = event.clientY - pointerY;
  pointerX = event.clientX;
  pointerY = event.clientY;
  theta -= dx * 0.0105;
  phi = THREE.MathUtils.clamp(phi + dy * 0.0085, 0.18, Math.PI * 0.49);
  scheduleRender();
  event.preventDefault();
}

function onPointerUp(event) {
  if (event.pointerId !== pointerId) return;
  if (host.hasPointerCapture(pointerId)) host.releasePointerCapture(pointerId);
  pointerId = null;
  host.classList.remove("dragging");
}

/* The preview mirrors the main 3D scene, so it needs three AND a built scene.
   It can be reached from a session that has never opened the 3D pane (a phone
   on "plan" that selects a wall), so bounce off the build and come back rather
   than throwing.

   init3D(), not loadThree(): loadThree() only populates the three namespace,
   while everything the preview reads — getSelectionObjects3D(), getMainScene()
   — lives on the `dyn` group that build3D() creates. Gating on the library
   alone left the preview waiting forever on a scene nobody had asked for, and
   the animate loop that drains S.dirty3D lives inside build3D too, so pending
   rebuilds were dropped as well. init3D() is idempotent and returns its own
   promise, so repeated selections while it is in flight cost nothing. */
function threeHere() {
  if (!threeLoaded() || !getDynGroup()) {
    init3D().then(function () {
      if (threeLoaded() && getDynGroup()) syncInspectorPreview();
    }, function () {});
    return false;
  }
  if (!selectionBox) {
    selectionBox = new THREE.Box3();
    center = new THREE.Vector3();
  }
  return true;
}

/** World bounds of the selection the preview last drew, or null (tests read
    it to prove the overlay follows the scene it mirrors). */
export function inspectorOverlayBounds() {
  if (!overlayRoot || !overlayRoot.children.length) return null;
  overlayRoot.updateMatrixWorld(true);
  var box = new THREE.Box3().setFromObject(overlayRoot);
  return box.isEmpty() ? null : { min: box.min.toArray(), max: box.max.toArray() };
}

export function syncInspectorPreview() {
  if (!ensureElements()) return;
  var nextVisible = !!(S.sel && SUPPORTED[S.sel.kind]);
  visible = nextVisible;
  host.hidden = !nextVisible;
  if (!nextVisible) {
    if (selectionKey) sceneRevision++;
    selectionKey = "";
    syncPending = false;
    pointerId = null;
    host.classList.remove("dragging");
    return;
  }
  // Track the latest selection even when a collapsed preview has deferred its first frame.
  var nextKey = keyForSelection(), changed = nextKey !== selectionKey;
  selectionKey = nextKey;
  if (changed) {
    drawRetries = 0;
    overlayDirty = true;
    sceneRevision++;
  }
  if (changed) pieceFirst = false;
  if (changed && stateEl) stateEl.classList.remove("ready");
  resetPending ||= changed;
  // Selection updates the inspector DOM during pointer-down. Read the
  // canvas bounds in its scheduled frame, after those changes can lay out.
  scheduleRender();
}
