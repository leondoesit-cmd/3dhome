// The planner's light rig (js/view3d.js): physical light paths (a hidden
// ceiling is still a ceiling, nothing shines through a blind wall), penumbra
// settings that take effect, a shadow budget inside WebGPU's per-stage texture
// limit, and shadow redraws scoped to what moved. These are source checks —
// the rig only exists on a GPU.
import test from "node:test";
import { moduleSource } from "./helpers/module_source.mjs";
import { sourceFunctionText, withSetters } from "./helpers/source_function.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const src = moduleSource("js/view3d.js");
// whole top-level functions by name: a split of view3d.js can put neighbours in other files
const fn = (...names) => names.map((name) => sourceFunctionText(src, name)).join("\n");
const between = (a, b) => {
  const i = src.indexOf(a);
  assert.ok(i >= 0, "missing: " + a);
  return src.slice(i, src.indexOf(b, i));
};

test("shadows use the PCF filter that reads shadow.radius", () => {
  // r185's PCFSoftShadowFilter is a fixed 3×3 gather: every radius was ignored
  assert.match(src, /renderer\.shadowMap\.type = THREE\.PCFShadowMap;/);
  assert.doesNotMatch(src, /shadowMap\.type = THREE\.PCFSoftShadowMap/);
});

test("no light reaches a room except through its openings", () => {
  // wiring only — which surface each mask lets light reach is in room_bounce.test.mjs
  // no fill light: a shadowless directional shone through every wall and ceiling
  assert.doesNotMatch(src, /new THREE\.DirectionalLight\(0xeaf0ff/);
  assert.doesNotMatch(src, /SKY_CASTER_LAYER/);
  const fit = fn("fitPracticalLights");
  assert.match(fit, /!room && gap < o\.distance/, "a lamp outside every room that reaches the house is found");
  assert.match(fit, /rank: 0/, "and it is first in line for a shadow");
  assert.match(fit, /fitLightMasks\(\);/, "whatever is left without a shadow is masked to its room");
  const masks = fn("fitLightMasks");
  assert.match(masks, /lightMaskRoom\(rooms, l\.position\.x, l\.position\.z, l\.castShadow\)/, "window daylight");
  assert.match(masks, /lightMaskRoom\(rooms, p\.x, p\.z, o\.castShadow\)/, "lamps");
  assert.match(masks, /hemi\.userData\.maskRoom = SKY_ONLY;/, "the sky light stops at the ceilings");
  assert.match(masks, /sun\.castShadow && renderer && renderer\.shadowMap\.enabled \? UNMASKED : SKY_ONLY/,
    "and so does a sun with no shadow map");
  assert.match(fn("buildBounceLights"), /fitLightMasks\(\);/,
    "renumbered rooms re-mask the lights");
  const ops = fn("applyItemOps").split("// Zero opacity keeps")[0];
  assert.match(ops, /fitPracticalLights\(movedLampGroups\)/, "a dragged lamp takes its mask and shadow along");
});

test("the shaders read the room map the masks are written in", async () => {
  // GPU-only: Node cannot build the node materials
  const rb = (await readFile(join(root, "js/room_bounce.js"), "utf8")).replace(/\r\n/g, "\n");
  assert.match(rb, /planTexelNode = TSL\.texture\(map, TSL\.vec2\(u, v\)\)\.level\(0\)/,
    "mip 0 always: the environment pass samples at its roughness level, and the map has no other mips");
  assert.match(rb, /var v = TSL\.clamp\(uv\.y, edge, 1 - edge\)\.add\(place\.x\)\.div\(STOREY_LAYERS\);/,
    "each storey reads its own layer, never the next one's");
  assert.match(rb, /var place = createPlaceInput\(THREE, TSL, activePlace\);/, "a mesh's storey comes from its own tag (tests/light_place_uniform.test.mjs)");
  assert.match(rb, /map\.magFilter = map\.minFilter = THREE\.NearestFilter;/, "room numbers are never blended");
  assert.match(rb, /nodes\.set\(THREE\.PointLight, maskedLightNode\(THREE\.PointLightNode\)\);/);
  assert.match(rb, /nodes\.set\(THREE\.SpotLight, maskedLightNode\(THREE\.SpotLightNode\)\);/);
  assert.match(rb, /nodes\.set\(THREE\.DirectionalLight, maskedLightNode\(THREE\.DirectionalLightNode\)\);/);
  assert.match(rb, /nodes\.set\(THREE\.HemisphereLight, SkyHemisphereLightNode\);/);
  assert.match(rb, /node = pmrem\.mul\(skyOpen\(\)\);/, "the environment map stops at the ceilings");
});

test("every casting light shares one budget under the 16-texture stage limit", () => {
  assert.match(src, /var MAX_SHADOW_MAPS = [1-8];/);
  const fit = fn("fitPracticalLights");
  assert.match(fit, /budget - \(sun && sun\.castShadow \? 1 : 0\)/, "the sun takes a slot by day");
  assert.doesNotMatch(fit, /S\.(artK|dayK|hour)/, "the same casters serve every hour");
  assert.match(fit, /!gameRendererLock/, "games never pay for the planner's shadows");
  assert.doesNotMatch(fn("applyEnv"), /sun\.castShadow\s*=/);
});

test("a drag redraws only the shadows that reach it, at a capped rate", () => {
  const ops = fn("applyItemOps").split("// Zero opacity keeps")[0];
  assert.match(ops, /markShadowRegion\(region\);/);
  assert.doesNotMatch(ops, /shadowsDirty = true/, "a drag must not invalidate every map in the house");
  assert.match(fn("lightReaches"), /box\.distanceToPoint\(_lightPos\) < o\.distance/);
  assert.match(src, /time - regionShadowT < 100/, "region redraws follow a drag at ~10 Hz");
});

test("orbit frames skip per-object uniform refreshes", () => {
  // a velocity target in the scene MRT makes three refresh every object's
  // uniforms on every frame; TRAA reprojects from depth + camera instead
  assert.match(src, /scenePass\.setMRT\(TSL\.mrt\(\{ output: TSL\.output \}\)\);/);
  assert.doesNotMatch(src, /velocity: TSL\.velocity/);
  assert.match(src, /(?:traaPass = |set_traaPass\()ADDONS\.traa\(lit, depthNode, velocityNode, camera\)\)?;/);
  const loop = between("var live = doorsMoving", "updateViewGizmo();");
  assert.match(loop, /syncCameraVelocity\(\);/, "the camera history advances once per painted frame");
});

test("window lights receive the calibrated aperture illuminance and colour", () => {
  const env = fn("applyEnv");
  assert.ok(env.includes("var skyRGB = photometry.windowRGB"));
  assert.ok(env.includes("o.intensity = o.userData.baseI * S.windowSkyK"));
  assert.ok(env.includes("o.color.copy(sun.userData.windowSkyColor)"));
});

test("a rebuild keeps the shaders it already has", () => {
  const memo = fn("surfaceMaterial");
  assert.match(memo, /var hit = surfaceMemo\.get\(key\);/, "one material per distinct surface, across rebuilds");
  assert.match(memo, /mat\.dispose = keepShared;/, "every disposal path passes a shared surface by");
  assert.doesNotMatch(src.replace(memo, ""), /[^.\w]pbrSurfaceMaterial\((?!entry)/, "planner surfaces all go through the memo");
  assert.match(src, /if \(isSharedSurface\(mat\)\) mat = mat\.clone\(\);/, "x-ray never changes a shared surface");
  assert.match(fn("rebuild3D"), /retireGroup\(dyn\);/,
    "the old scene is disposed after the new one has painted");
  assert.match(src, /if \(retired\.length\) disposeRetired\(\);/);
  assert.doesNotMatch(src, /renderer\.compile\(scene, camera\)/, "never the synchronous whole-scene compile");
});

test("the planner gives the status a paint before compiling first-frame shaders", () => {
  // the tier probe would create a throwaway WebGL context (~0.7 s blocked)
  assert.match(fn("init3D"), /Promise\.all\(\[loadThree\(\), primeGpuTier\(\)\]\)/);
  const loop = fn("wireRenderLoopAndGestures");
  assert.doesNotMatch(loop, /compileAsync\(/);
  assert.match(loop, /if \(!firstCompiled\) \{\s+if \(!plannerStartup\.sceneReady\) return;/);
  assert.match(loop, /if \(!document\.hidden && !canvasHidden\(\)\) \{\s+set_compileGate\(true\);\s+return;/);
});

test("the sky prefilter keeps the latest environment while graphics starts", () => {
  const renderer = { initialized: false }, rendered = [];
  let pending;
  const update = new Function(
    "renderer", "pmrem", "envSrcCanvas", "lastEnvKey", "set_lastEnvKey",
    "hdrSkyTexture", "prefilterSky", "set_envDeferred",
    fn("updateEnvMap") + "\nreturn updateEnvMap;",
  )(renderer, {}, {}, "", () => {}, (...args) => args, args => rendered.push(args), run => { pending = run; });
  const tint = { getHexString: () => "123456" };
  const sun = { x: 1, y: 0, z: 0 };
  update(tint, tint, "889977", sun, tint, 1);
  update(tint, tint, "889977", sun, tint, 0.4);
  assert.deepEqual(rendered, []);
  renderer.initialized = true;
  pending();
  assert.deepEqual(rendered, [[tint, tint, "889977", sun, tint, 0.4]]);
});

test("library bitmaps are decoded away from the render thread", async () => {
  // library bitmaps are decoded off the main thread, not by the upload
  const pbr = (await readFile(join(root, "js/pbr_material.js"), "utf8")).replace(/\r\n/g, "\n");
  const load = pbr.slice(pbr.indexOf("function loadTexture("), pbr.indexOf("/** Shared textures for an entry"));
  assert.match(load, /createImageBitmap\(blob, \{ imageOrientation: "flipY", premultiplyAlpha: "none", colorSpaceConversion: "none" \}\)/);
  assert.match(load, /tx\.flipY = false;/, "WebGL2 ignores UNPACK_FLIP_Y for bitmaps");
});

test("texture completions route through the planner refresh queue", () => {
  const evAt = src.indexOf('window.addEventListener("customTextureLoaded"');
  assert.match(src.slice(evAt, src.indexOf("\n", evAt)), /schedulePlannerTextureRefresh\)/);
  assert.match(fn("buildAndCache"), /captureTextureMisses\(\(\) => buildItem\(it\)\)/);
});

test("each lit room fills itself with the light that enters it", () => {
  // wiring only — the arithmetic and the no-leak rule are in room_bounce.test.mjs
  const fit = fn("fitBounceLights");
  assert.match(fit, /windowLights\.forEach/, "daylight entering through the room's windows");
  assert.match(fit, /fixtureLamp\(FURN\[it\.type\]\)/, "and its lamps at night");
  assert.match(fit, /roomBounce\.setIrradiance\(roomIrradiance\(/);
  assert.match(between("function build3D()", "ready3D = true;"),
    /roomBounce\.register\(renderer\);\n  roomBounce\.confineSky\(scene\);\n  scene\.add\(roomBounce\.light\);/,
    "one light, registered with the renderer, for the life of the view");
  assert.doesNotMatch(fn("buildBounceLights", "fitLightMasks", "lightFlux", "fitBounceLights"), /\.visible =|takeLight\(/,
    "never toggled or swapped: the light set every shader is keyed on stays put");
  assert.match(fn("applyEnv"), /fitBounceLights\(\);/);
});

test("ambient occlusion reads normals from depth, not a normal target", () => {
  assert.match(src, /(?:aoPass = |set_aoPass\()ADDONS\.ao\(depthNode, null, camera\)\)?;/);
  assert.match(src, /scenePass\.setMRT\(TSL\.mrt\(\{ output: TSL\.output \}\)\);/);
});

test("a light that stops casting keeps its shadow node", async () => {
  const gpu = (await readFile(join(root, "js/gpu.js"), "utf8")).replace(/\r\n/g, "\n");
  assert.match(gpu, /function keepShadowNodes\(\)/);
  assert.match(gpu, /this\.shadowNode = null;.*\n\s*try \{ return setup\.call\(this, builder\); \} finally \{ this\.shadowNode = keep; \}/);
  assert.match(gpu, /export function createRenderer\(opts\) \{\n  keepShadowNodes\(\);/);
});

test("the inspector preview draws the planner scene with the planner's light masks", async () => {
  const preview = (await readFile(join(root, "js/inspector_preview.js"), "utf8")).replace(/\r\n/g, "\n");
  assert.match(preview, /if \(!plannerLights\) plannerLights = registerPlannerLights\(renderer\);/);
  assert.match(fn("registerPlannerLights"), /roomBounce\.register\(r\);/);
  // each light keeps the mask it would have without a shadow map (effectiveMaskRoom)
  const fit = fn("fitLightMasks");
  assert.match(fit, /l\.userData\.maskRoomUnshadowed = lightMaskRoom\(rooms, l\.position\.x, l\.position\.z, false\);/);
  assert.match(fit, /o\.userData\.maskRoomUnshadowed = lightMaskRoom\(rooms, p\.x, p\.z, false\);/);
  assert.match(fit, /sun\.userData\.maskRoomUnshadowed = SKY_ONLY;/);
});

test("hidden planner variants warm in the scene pass context and leave it available to the frame", () => {
  const loop = between("var live = doorsMoving", "if (needsRender || live || settle > 0) {");
  assert.match(loop, /prewarmHolds\(\);/);
  assert.match(loop, /pictureIdleStep\(false, time\)\.waitMs/);
  assert.match(src, /if \(prewarmRun && \(S\.dirty3D \|\| S\.items3D\.size \|\| S\.mep3D\)\) \{\s*prewarmRun\.stop = true;\s*finishPrewarm\(\);/);
  assert.match(fn("applyEnv").split("shadowsDirty = true;")[0], /prewarmRun\.envPending = true;\s*return;/);
  assert.match(fn("finishPrewarm"), /if \(run\.envPending\) applyEnv\(\);/);
});

test("a held drag aborts outline shader work at the next yield and the main draw avoids the cold key", async t => {
  await exercisePrewarm(t, true, true);
});

test("outline and stars prewarm with the actual direct render keys", async t => {
  await exercisePrewarm(t, false, false);
});

async function cpuWebGpuRenderer(t) {
  const THREE = await import("../vendor/three/three.webgpu.js");
  const renderer = new THREE.WebGPURenderer({ canvas: { width: 16, height: 16, style: {} } });
  globalThis.self = {
    requestAnimationFrame() {}, cancelAnimationFrame() {},
    scheduler: { yield: () => Promise.resolve() },
  };
  t.after(() => { delete globalThis.self; });
  renderer.backend.init = async () => { renderer.backend.renderer = renderer; };
  renderer.hasFeature = () => false;
  await renderer.init();
  // Run three's renderer, node compiler and cache logic on the CPU. Stub
  // resource allocation and GPU submission at their boundaries.
  const noop = () => {};
  renderer.backend.beginRender = renderer.backend.finishRender = noop;
  renderer._renderOutput = noop;
  renderer._textures.updateRenderTarget = target => Object.assign(renderer._textures.get(target),
    { textures: target.textures, depthTexture: target.depthTexture, width: target.width, height: target.height });
  renderer._geometries.updateForRender = renderer._bindings.updateForRender = noop;
  renderer._pipelines.getForRender = renderer._pipelines.updateForRender = noop;
  renderer._pipelines.isReady = () => true;
  return { THREE, renderer };
}

test("planner shadow draws preserve discard in an opaque custom color node", async t => {
  await exerciseCustomShadow(t, (THREE, material) => {
    const { Fn, positionLocal, vec4 } = THREE.TSL;
    material.colorNode = Fn(() => {
      positionLocal.x.lessThan(0).discard();
      return vec4(1);
    })();
  }, state => assert.match(state.fragmentShader, /\bdiscard\b/));
});

test("a custom shadow position node sees the caster's receiveShadow flag", async t => {
  const observed = [];
  await exerciseCustomShadow(t, (THREE, material) => {
    const { Fn, positionLocal } = THREE.TSL;
    material.castShadowPositionNode = Fn(builder => {
      observed.push(builder.object.receiveShadow);
      return positionLocal.add(builder.object.receiveShadow ? 9 : 0);
    })();
  }, state => {
    assert.ok(state.vertexShader);
    assert.deepEqual(observed, [true]);
  });
});

async function exerciseCustomShadow(t, configure, verify) {
  const { THREE, renderer } = await cpuWebGpuRenderer(t);
  const { installPlannerGpuPatches } = await import("../js/planner_gpu_patches.js");
  installPlannerGpuPatches(THREE, renderer);
  const source = new THREE.MeshBasicNodeMaterial();
  configure(THREE, source);
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(), source);
  mesh.position.z = -4;
  mesh.castShadow = mesh.receiveShadow = true;
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  scene.add(mesh);
  const shadow = new THREE.NodeMaterial();
  shadow.isShadowPassMaterial = true;
  shadow.colorNode = THREE.TSL.vec4(0, 0, 0, 1);
  shadow.blending = THREE.NoBlending;
  scene.overrideMaterial = shadow;
  const states = [];
  renderer.backend.draw = ro => states.push(renderer._nodes.getForRender(ro));
  renderer.render(scene, camera);
  assert.equal(states.length, 1);
  verify(states[0]);
}

async function exercisePrewarm(t, usePost, interrupt) {
  const { THREE, renderer } = await cpuWebGpuRenderer(t);
  renderer.shadowMap.enabled = usePost;
  let held = false, pause = interrupt, resume;
  globalThis.self.scheduler.yield = () => pause ? new Promise(resolve => { resume = resolve; }) : Promise.resolve();
  const drawKeys = new Map(), asyncKeys = new Map();
  renderer.backend.draw = ro => drawKeys.set(ro.object, ro.initialCacheKey);
  const getAsync = renderer._nodes.getForRenderAsync;
  renderer._nodes.getForRenderAsync = async function (ro) {
    const state = await getAsync.call(this, ro);
    asyncKeys.set(ro.object, ro.initialCacheKey);
    return state;
  };
  let stages = 0, syncBuilds = 0;
  const create = renderer.backend.createNodeBuilder.bind(renderer.backend);
  renderer.backend.createNodeBuilder = (...args) => {
    const builder = create(...args), setStage = builder.setShaderStage, build = builder.build;
    builder.setShaderStage = function (stage) { stages++; return setStage.call(this, stage); };
    builder.build = function () { syncBuilds++; return build.call(this); };
    return builder;
  };
  const scene = new THREE.Scene(), outer = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  const prewarmPass = THREE.TSL.pass(scene, camera);
  prewarmPass.setMRT(THREE.TSL.mrt({ output: THREE.TSL.output }));
  outer.onBeforeRender = () => {
    const target = renderer.getRenderTarget(), mrt = renderer.getMRT();
    renderer.setRenderTarget(prewarmPass.renderTarget);
    renderer.setMRT(prewarmPass._mrt);
    renderer.render(scene, camera);
    renderer.setRenderTarget(target);
    renderer.setMRT(mrt);
  };
  const outline = new THREE.Box3Helper(new THREE.Box3(new THREE.Vector3(-1, -1, -4), new THREE.Vector3(1, 1, -2)));
  outline.material.transparent = true;
  const starGeo = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute([0, 0, -3], 3));
  const stars = new THREE.Points(starGeo, new THREE.PointsNodeMaterial());
  scene.add(outline, stars);
  let selected = false;
  stars.visible = outline.visible = false;
  const syncSelectionOutline = () => { outline.visible = selected; return outline; };
  const api = Function("renderer", "scene", "camera", "prewarmPass", "usePost", "stars", "syncSelectionOutline",
    "itemTransformHeld", withSetters(`
      let prewarmDue, prewarmRun, starsWarm, lastPrewarmKey;
      const warmedOutlines = new WeakMap(), gameRendererLock = false, itemsRoot = {}, PREWARM_IDLE_MS = 1000;
      ${fn("startPrewarm", "scenePassDepth", "plannerPassDepth", "plannerLightSetKey", "plannerPrewarmKey", "schedulePrewarm",
        "trackPrewarmState", "compileHiddenVariant", "compileForScenePass", "syncOutlineForFrame")}
      return { startPrewarm, syncOutlineForFrame, trackPrewarmState, run: () => prewarmRun, due: () => prewarmDue };
    `))(renderer, scene, camera, prewarmPass, usePost, stars, syncSelectionOutline, () => held);
  const draw = () => renderer.render(usePost ? outer : scene, camera);
  draw(); // Discover the scene pass depth from a real nested render.
  api.trackPrewarmState();

  const callerTarget = new THREE.RenderTarget(8, 8), callerMRT = THREE.TSL.mrt({ output: THREE.TSL.output });
  function warm() {
    renderer.setRenderTarget(callerTarget, 3, 2);
    renderer.setMRT(null); // the direct planner path targets the canvas
    // The main frame typically has no MRT. Use a distinct MRT for the
    // nested path to also exercise restoration of that attachment state.
    if (usePost) renderer.setMRT(callerMRT);
    api.startPrewarm();
    assert.equal(renderer.getRenderTarget(), callerTarget);
    assert.equal(renderer.getActiveCubeFace(), 3);
    assert.equal(renderer.getActiveMipmapLevel(), 2);
    assert.equal(renderer.getMRT(), usePost ? callerMRT : null);
    renderer.setRenderTarget(null);
    renderer.setMRT(null);
  }
  const turn = () => new Promise(resolve => setImmediate(resolve));
  warm();
  if (interrupt) {
    assert.equal(typeof resume, "function");
    const parkedStage = stages;
    held = selected = true;
    api.syncOutlineForFrame();
    draw();
    assert.equal(drawKeys.has(outline), false);
    assert.equal(syncBuilds, 0);
    pause = false;
    resume();
    await turn();
    assert.equal(stages, parkedStage, "neither the next shader stage nor three's fallback builder may run");
    assert.equal(api.run().stop, true);
    assert.equal(api.run().busy, false);
    assert.equal(asyncKeys.size, 0);
    held = false;
    warm();
  }
  await turn();
  assert.equal(api.run().busy, false);
  assert.equal(asyncKeys.size, 2);
  held = selected = stars.visible = true;
  api.syncOutlineForFrame();
  draw();
  assert.deepEqual(drawKeys, asyncKeys, "real draws use the warmed shader keys for both objects");
  assert.equal(syncBuilds, 0);

  const oldOutlineKey = drawKeys.get(outline);
  held = selected = stars.visible = false;
  // Three restores the previous lights binding after rendering. Use a
  // separate array so the main render list can change independently of it.
  const lightsNode = renderer.lighting.getNode(scene);
  const previousLights = lightsNode.getLights().slice();
  lightsNode.setLights(previousLights);
  const point = new THREE.PointLight();
  scene.add(point);
  api.syncOutlineForFrame();
  draw();
  api.trackPrewarmState();
  assert.equal(lightsNode.getLights(), previousLights);
  assert.ok(api.due() > performance.now(), "adding a point light schedules idle prewarm");
  drawKeys.clear();
  asyncKeys.clear();
  held = selected = true;
  api.syncOutlineForFrame();
  draw();
  assert.equal(drawKeys.has(outline), false, "the cold outline stays hidden while held");
  assert.equal(syncBuilds, 0);

  held = selected = false;
  warm();
  await turn();
  assert.ok(asyncKeys.has(outline));
  assert.notEqual(asyncKeys.get(outline), oldOutlineKey);
  held = selected = true;
  api.syncOutlineForFrame();
  draw();
  assert.equal(drawKeys.get(outline), asyncKeys.get(outline));
  assert.equal(syncBuilds, 0);

  held = false;
  point.position.set(2, 1, -4);
  drawKeys.clear();
  draw();
  api.trackPrewarmState();
  assert.equal(api.due(), 0, "moving the point light leaves the warm-up timer clear");
  assert.equal(drawKeys.get(outline), asyncKeys.get(outline));
  assert.equal(syncBuilds, 0);
  if (usePost) return;

  for (const change of [() => { renderer.shadowMap.enabled = true; },
    () => { renderer.shadowMap.type = THREE.BasicShadowMap; },
    () => { renderer.outputColorSpace = THREE.LinearSRGBColorSpace; },
    () => { renderer.toneMapping = THREE.ACESFilmicToneMapping; }]) {
    const previous = drawKeys.get(outline);
    held = selected = stars.visible = false;
    change();
    api.trackPrewarmState();
    assert.ok(api.due() > performance.now(), "changed renderer state schedules another idle prewarm");
    asyncKeys.clear();
    drawKeys.clear();
    warm();
    await turn();
    assert.notEqual(asyncKeys.get(outline), previous);
    held = selected = stars.visible = true;
    api.syncOutlineForFrame();
    draw();
    assert.equal(drawKeys.size, 2, "both re-warmed variants draw while held");
    assert.deepEqual(drawKeys, asyncKeys);
    assert.equal(syncBuilds, 0);
  }
}

test("submitted frames hold their queue slots until completion or device loss", async () => {
  const pending = [];
  const renderer = { backend: { isWebGPUBackend: true, device: { queue: {
    onSubmittedWorkDone: () => new Promise((resolve, reject) => pending.push({ resolve, reject })),
  } } } };
  const { track, inFlight } = Function("gameRendererLock", "extTick", `
    let plannerFramesInFlight = 0;
    ${fn("trackPlannerFrame")}
    return { track: trackPlannerFrame, inFlight: () => plannerFramesInFlight };
  `)(false, null);
  track(renderer);
  track(renderer);
  assert.equal(inFlight(), 2);
  pending[0].resolve();
  await Promise.resolve();
  assert.equal(inFlight(), 1);
  pending[1].reject(new Error("device lost"));
  await Promise.resolve();
  assert.equal(inFlight(), 0);
  assert.match(fn("wireRenderLoopAndGestures"), /if \(plannerFramesInFlight >= 2 && !gameRendererLock && !extTick\) return;/);
});
