/* The 3D view's WebGPURenderer creation, backend fallback and shadow setup,
   lifted out of build3D, split out of js/view3d.js. It shares the editor's
   state through live imports from ../view3d.js. */
import { configurePlannerOutput } from "./backdrop.js";
import { surfaceBounceNode } from "./surface_bounce.js";
import { daylightOverviewActive, openShadows } from "./site_cutaway.js";
import { LUX, createRenderer } from "../gpu.js";
import { createLightLoop } from "../light_loop.js";
import { UNMASKED, createRoomBounce, roomInspectionFill } from "../room_bounce.js";
import { watchPlannerDevice } from "./render_recovery.js";
import { plannerStartup, showPlannerUnavailable } from "./startup_progress.js";
import { S } from "../state.js";
import { ADDONS, THREE, TSL } from "../three_lazy.js";
import { setupSkyAndWalkControls } from "../view3d/sky_walk.js";
import { lightLoopWanted } from "../view3d/wall_build.js";
import {
  SHADOW_ONLY_LAYER, aoPass, camera, dyn, envSrcCanvas, envSrcTex,
  gameRendererLock, hemi, lightLoop, post, ready3D, relightHooks, renderer,
  roomBounce, scene, set_aoPass, set_camera, set_dyn, set_envSrcCanvas,
  set_envSrcTex, set_hemi, set_lightLoop, set_pmrem, set_post,
  set_prewarmPass, set_ready3D, set_renderer, set_roomBounce, set_scene,
  set_sun, set_traaPass, set_usePost, set_velUniforms, sun, traaPass,
  requestRender, shadowRevision, stopShadowSetPrewarm, velUniforms, walk,
} from "../view3d.js";

export function failPlannerRendering(error) {
  if (!ready3D) return;
  if (error) console.error("Planner 3D rendering stopped:", error);
  set_ready3D(false);
  stopShadowSetPrewarm();
  if (!plannerStartup.fail("prepare3dFailed")) showPlannerUnavailable("view3d_stopped");
}

export let finePlannerShadows = false;
let changeIndirectQuality;
export function setPlannerLightingQuality(high) {
  finePlannerShadows = high;
  if (sun) sun.shadow.plannerPCFSamples = high ? 24 : 5;
  if (changeIndirectQuality) changeIndirectQuality(high);
}

// Contact occlusion, shared by both tiers. The radius is in WORLD units
// (scene units are centimetres): wide enough to ground a sofa or a chair leg,
// too narrow to grey out a whole wall beside a corner.
export function tuneContactAO(pass) {
  pass.radius.value = 40;
  // r185 marches six times per side at 16 samples. The first step is
  // at most 40 / 6^1.8 ≈ 1.6 cm, inside a thin leg instead of past it.
  pass.distanceExponent.value = 1.8;
  pass.thickness.value = 40; // view-depth rejection also needs to admit a low seat
  pass.distanceFallOff.value = 1;
  pass.scale.value = 1.5;
  pass.samples.value = 16;
  pass.useTemporalFiltering = true; // TRAA averages the rotated slices; fixed ones left a dotted band
  return pass;
}

// Occlusion only blocks indirect light, which a post pass cannot separate.
// Surfaces bright enough to be lit directly, and lamps themselves, fade it out.
export function withContactAO(beauty, aoPass) {
  // GTAO's target is single-channel: broadcast it, or green and blue go black.
  const open = TSL.vec3(aoPass.getTextureNode().r).toVar();
  // Light bouncing inside a corner refills it, more so between pale surfaces
  // (Jimenez et al. 2016). The lit colour (rooted: most of a room is dim) stands in for the albedo: white
  // plaster keeps clean corners while wood and fabric get a firm warm contact.
  const albedo = beauty.rgb.max(0).sqrt().min(0.65);
  const a = albedo.mul(2.0404).sub(0.3324), b = albedo.mul(-4.7951).add(0.6417), c = albedo.mul(2.7552).add(0.6903);
  const occlusion = open.max(open.mul(a).add(b).mul(open).add(c).mul(open));
  const direct = TSL.smoothstep(0.9, 2.8, TSL.luminance(beauty.rgb));
  return beauty.mul(TSL.vec4(TSL.mix(occlusion, TSL.vec3(1), direct), 1));
}

// Shade the actual receiving face before transparent materials blend over
// it. A hidden ceiling must not replace a visible wall's reflected light.
function indirectPipeline(cameraVelocity) {
  const root = scene, pass = TSL.pass(root, camera, { samples: 0 });
  const bounce = surfaceBounceNode(scene, roomBounce, shadowRevision,
    TSL.positionWorld, TSL.normalWorldGeometry, roomBounce.fragmentRoom(),
    () => finePlannerShadows && scene === root && !gameRendererLock, requestRender);
  pass.setMRT(TSL.mrt({ output: TSL.vec4(TSL.output.rgb.add(bounce.mul(TSL.diffuseColor.rgb)), TSL.output.a) }));
  const beauty = pass.getTextureNode("output"), depth = pass.getTextureNode("depth");
  const contact = tuneContactAO(ADDONS.ao(depth, null, camera));
  const aa = ADDONS.traa(withContactAO(beauty, contact), depth, cameraVelocity(depth), camera);
  const pipeline = new THREE.RenderPipeline(renderer);
  pipeline.outputNode = openShadows(aa);
  return { pass, pipeline, aa };
}

function shadowSampleCount(tsl, shadow) {
  return shadow.plannerPCFSamples == null ? 5 :
    tsl.reference("plannerPCFSamples", "int", shadow).setGroup(tsl.renderGroup);
}

// Three's disk PCF compares every neighbour to the centre depth. On a
// long wall at a grazing angle the receiver itself changes depth across the
// disk. Compare each tap at its point on that plane.
export function plannerPlanePCF(tsl) {
  return tsl.Fn(function ({ depthTexture, shadowCoord, shadow, depthLayer }) {
    var dx = shadowCoord.dFdx(), dy = shadowCoord.dFdy();
    var det = dx.x.mul(dy.y).sub(dx.y.mul(dy.x));
    var slope = tsl.vec2(dx.z.mul(dy.y).sub(dy.z.mul(dx.y)),
      dx.x.mul(dy.z).sub(dy.x.mul(dx.z)));
    var inverse = det.sign().div(det.abs().max(1e-12));
    var gradient = slope.mul(inverse).toVar();
    var radius = tsl.reference("radius", "float", shadow).setGroup(tsl.renderGroup);
    var size = tsl.reference("mapSize", "vec2", shadow).setGroup(tsl.renderGroup);
    const samples = shadowSampleCount(tsl, shadow);
    var sum = tsl.float(0).toVar();
    tsl.Loop(samples, ({ i }) => {
      // Keep the disk fixed in the light's projection when the camera orbits.
      var offset = tsl.vogelDiskSample(i, samples, tsl.float(0)).mul(radius).div(size);
      var sample = tsl.texture(depthTexture, shadowCoord.xy.add(offset));
      if (depthTexture.isArrayTexture) sample = sample.depth(depthLayer);
      sum.addAssign(sample.compare(shadowCoord.z.add(gradient.dot(offset))));
    });
    return sum.div(tsl.float(samples));
  });
}

// A cube shadow stores perspective depth along the dominant face axis. At
// each offset, intersect that ray with the receiver plane and convert its
// face-axis distance back to the comparison depth. This also handles taps
// crossing a cube edge, where even a flat receiver changes depth basis.
export function plannerCubePCF(tsl) {
  return tsl.Fn(function ({ depthTexture, bd3D, dp, shadow }, builder) {
    const normal = tsl.normalFlat.transformNormalByInverseViewMatrix(tsl.cameraViewMatrix).toVar();
    const facing = normal.dot(bd3D).toVar();
    const major = v => v.x.abs().max(v.y.abs()).max(v.z.abs());
    const up = tsl.select(bd3D.y.abs().greaterThan(0.9), tsl.vec3(1, 0, 0), tsl.vec3(0, 1, 0));
    const tangent = bd3D.cross(up).normalize().toVar(), bitangent = bd3D.cross(tangent).toVar();
    const faceExtent = major(bd3D).toVar();
    const radius = tsl.reference("radius", "float", shadow).setGroup(tsl.renderGroup);
    const size = tsl.reference("mapSize", "vec2", shadow).setGroup(tsl.renderGroup);
    const near = tsl.reference("near", "float", shadow.camera).setGroup(tsl.renderGroup);
    const far = tsl.reference("far", "float", shadow.camera).setGroup(tsl.renderGroup);
    const limit = (builder.renderer.reversedDepthBuffer ? near.negate() : far).div(far.sub(near)).toVar();
    const samples = shadowSampleCount(tsl, shadow);
    const sum = tsl.float(0).toVar();
    tsl.Loop(samples, ({ i }) => {
      const offset = tsl.vogelDiskSample(i, samples, tsl.float(0)).mul(radius).div(size.x);
      const ray = bd3D.add(tangent.mul(offset.x)).add(bitangent.mul(offset.y));
      const invScale = normal.dot(ray).mul(faceExtent).mul(facing.sign())
        .div(facing.abs().max(1e-6).mul(major(ray)));
      const comparison = tsl.select(invScale.greaterThan(0), limit.add(dp.sub(limit).mul(invScale)), dp);
      sum.addAssign(tsl.cubeTexture(depthTexture, ray).compare(comparison));
    });
    return sum.div(tsl.float(samples));
  });
}

// lifted out of build3D()
function setupRendererAndShadows() {
  set_scene(new THREE.Scene());
  scene.background = new THREE.Color(0xeef0f3);
  // WebGPURenderer drives a WebGPU backend where the browser has it and silently
  // falls back to its own WebGL2 backend where it does not (WebKitGTK, older
  // Safari) — same API, same node materials, so there is only one code path to
  // maintain. See gpu.js for the backend policy and the forceWebGL test switch.
  // looked up per call: the bounce (and its room map) is made just below
  set_lightLoop(createLightLoop(THREE, TSL, {
    on: lightLoopWanted(),
    maskRoom: function (l, r) { return roomBounce ? roomBounce.loopMasks.maskRoom(l, r) : UNMASKED; },
    lightOpen: function (m, p) { return roomBounce ? roomBounce.loopMasks.lightOpen(m, p) : TSL.float(1); },
    hoist: function () { return roomBounce ? roomBounce.loopMasks.hoist() : []; },
  }));
  set_renderer(createRenderer({
    lighting: lightLoop.lighting,
    canvas: document.getElementById("v3d"),
    // antialias:false is deliberate. MSAA makes the scene pass multisampled while
    // the depth/normal targets GTAO and TRAA read from are single-sampled, and the
    // per-frame depth copy then fails with a sample-count validation error. TRAA
    // is the antialiasing here — it resolves edges temporally instead, which also
    // beats MSAA on the alpha-tested foliage and thin trim in these scenes.
    antialias: false,

  }));
  watchPlannerDevice(renderer, failPlannerRendering);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  // PCF, not PCFSoft: in r185 PCFSoftShadowFilter is a fixed 3×3-texel gather
  // that never reads shadow.radius, so every penumbra this rig sets (the sun
  // widening at dusk, the night practicals) came out as the same hard edge.
  // PCFShadowFilter samples a Vogel disk scaled by shadow.radius, rotated per
  // pixel — the penumbra the radius asks for. Point lights use their own
  // filter, which reads radius either way.
  renderer.shadowMap.type = THREE.PCFShadowMap;
  // Shadows are camera-independent, so there's no reason to re-render the (4K)
  // shadow map every frame while the user just orbits. They update on demand —
  // only when geometry or the sun actually moved (see shadowsDirty) — per light,
  // through syncShadowUpdates: WebGPURenderer has no renderer-wide switch.
  configurePlannerOutput(renderer, THREE);
  // Image-based lighting: prefilter the gradient sky into an environment map so
  // every PBR material gets sky-directional ambient + real reflections (kills the flat look).
  // The procedural sky can prefilter as soon as the backend is ready, using
  // the real cube-UV target instead of an extra compile against the screen.
  set_pmrem(new THREE.PMREMGenerator(renderer));
  set_envSrcCanvas(document.createElement("canvas"));
  envSrcCanvas.width = 128;
  envSrcCanvas.height = 64;
  set_envSrcTex(new THREE.CanvasTexture(envSrcCanvas));
  envSrcTex.mapping = THREE.EquirectangularReflectionMapping;
  // near=10 (not 1): with far=12000 a near of 1 wastes almost all depth
  // precision, z-fighting the 1mm wall-joint overlaps into dashed seams.
  set_camera(new THREE.PerspectiveCamera(45, 1, 10, 50000));
  set_hemi(new THREE.HemisphereLight(0xffffff, 0x9c8d6f, LUX * 0.6));
  scene.add(hemi);
  set_sun(new THREE.DirectionalLight(0xfff3df, LUX * 0.95));
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  sun.shadow.camera.near = 1;
  sun.shadow.filterNode = plannerPlanePCF(TSL);
  // scene units are centimeters. The plane-aware filter above biases each tap
  // along the receiver's own depth slope, so the old 3.5 cm normalBias (which
  // cleared ~1 cm texels and the proud baseboard/door-frame trim, but lifted
  // small contact shadows off the floor) is down to 0.4. Acne would show as
  // zigzags along wall edges and trim: check those first if it comes back.
  sun.shadow.bias = -0.00004;
  sun.shadow.normalBias = 0.4;
  sun.shadow.radius = 6; // penumbra width; needs PCFShadowMap to have any effect
  // the sun also sees what the view hides (see shadowRoot); a mask beyond
  // layer 0 stops the shadow camera inheriting the view camera's layers
  sun.shadow.camera.layers.enable(SHADOW_ONLY_LAYER);
  scene.add(sun);
  scene.add(sun.target);
  set_dyn(new THREE.Group());
  scene.add(dyn);
  // on `scene`, not `dyn`: one light for the life of the view (see fitBounceLights).
  // Its plan map also keeps the sky and every unshadowed light out of the
  // rooms they cannot reach (see fitLightMasks); a game grading the house
  // with its own rig holds the masks off.
  set_roomBounce(createRoomBounce(THREE, TSL, {
    masks: function () { return !gameRendererLock && !relightHooks.length; },
    inspection: function () {
      return roomInspectionFill({
        walk, showCeiling: S.showCeiling, covered: !!S.roof && !S.invisibleRoof,
        daylight: S.dayK,
        physicalMode: gameRendererLock || relightHooks.length > 0 || daylightOverviewActive(),
      });
    },
  }));
  roomBounce.register(renderer);
  roomBounce.confineSky(scene);
  scene.add(roomBounce.light);
  /* From here on there IS a scene, so the has3D()/ready3D guards must open:
     the rest of this function calls applyEnv() and rebuild3D(), which are two
     of them. Everything they need (scene, renderer, camera, dyn) exists. */
  set_ready3D(true);

  // Post-processing: AO gives the contact/corner darkening that makes interiors
  // read as real instead of "floating"; TRAA cleans the edges the raster pass
  // leaves behind. Built as a TSL node graph rather than a pass chain — the
  // scene pass writes colour, normal and velocity into one MRT so AO and AA can
  // share it instead of each re-rendering the scene.
  try {
    set_post(new THREE.RenderPipeline(renderer));
    // samples:0 pins the scene pass to single-sampled. PassNode otherwise
    // inherits renderer.samples, and a multisampled colour target with the
    // single-sampled depth GTAO/TRAA read produces a per-frame WebGPU
    // sample-count validation error on the depth copy.
    var scenePass = TSL.pass(scene, camera, { samples: 0 });
    // three's velocity node keeps the previous CAMERA view matrix in the
    // per-object uniform group, so every camera move dirtied every object's
    // uniform buffer: one upload per mesh per frame, which on the WebGPU
    // backend (a queue.writeBuffer each) was the bulk of an orbit frame. The
    // value is per camera, like the previous projection beside it, so it
    // belongs to the render group: uploaded once per pass, and a static mesh's
    // own buffer stays untouched while the view moves.
    if (TSL.velocity.previousCameraViewMatrix && TSL.renderGroup)
      TSL.velocity.previousCameraViewMatrix.setGroup(TSL.renderGroup);
    /* No per-object velocity in the MRT. With a velocity target bound, three
       refreshes EVERY object's uniforms on every frame (needsVelocity), even
       a static wall, even inside a recorded bundle: ~7 ms of an orbit frame
       on the ~830 meshes of a furnished flat (half the frame). TRAA gets a camera-motion
       velocity instead, rebuilt from depth and last frame's camera — exact
       for everything that stands still, which in a planner is everything but
       the piece being dragged, and TRAA's variance clipping keeps that one
       from smearing. Matrices are the unjittered ones, as three's own
       velocity uses (see syncCameraVelocity). */
    scenePass.setMRT(TSL.mrt({ output: TSL.output }));
    set_prewarmPass(scenePass);
    var colorNode = scenePass.getTextureNode("output");
    var depthNode = scenePass.getTextureNode("depth");
    set_velUniforms({
      curViewProj: TSL.uniform(new THREE.Matrix4()),
      prevViewProj: TSL.uniform(new THREE.Matrix4()),
      projInv: TSL.uniform(new THREE.Matrix4()),
      world: TSL.uniform(new THREE.Matrix4()),
      primed: false,
    });
    function cameraVelocity(depthTexture) {
      return TSL.convertToTexture(TSL.Fn(function () {
        var uvN = TSL.uv();
        var depth = depthTexture.load(uvN.mul(depthTexture.size())).r;
        var view = TSL.getViewPosition(uvN, depth, velUniforms.projInv);
        var world = velUniforms.world.mul(TSL.vec4(view, 1));
        var cur = velUniforms.curViewProj.mul(world), prev = velUniforms.prevViewProj.mul(world);
        return TSL.vec4(cur.xy.div(cur.w).sub(prev.xy.div(prev.w)), 0, 1);
      })());
    }
    var velocityNode = cameraVelocity(depthNode);

    /* Normals from depth, not from a normal target: the walls are flat-shaded
       and re-cut by the dollhouse, and their vertex normals disagreed with the
       depth GTAO marches through — every wall seen from above read as ~40%
       occluded (dark grey) on open, flat plaster. Depth is the truth GTAO
       measures against anyway, and dropping the normal target saves a
       full-screen write per frame. */
    set_aoPass(ADDONS.ao(depthNode, null, camera));
    tuneContactAO(aoPass);

    // AO multiplies the beauty pass, then TRAA resolves the result.
    var lit = withContactAO(colorNode, aoPass);
    set_traaPass(ADDONS.traa(lit, depthNode, velocityNode, camera));
    // ?post=raw|ao|traa (or localStorage home3d_post) bisects the graph when the
    // image comes out wrong — "raw" is the bare scene pass, "ao" adds GTAO.
    var stage = (/[?&]post=(\w+)/.exec(location.search) || [])[1] ||
      (function () { try { return localStorage.getItem("home3d_post"); } catch (e) { return null; } })() ||
      "traa";
    // "vel" shows TRAA's camera velocity (|ndc offset| × 20) for checking reprojection,
    // "aoonly" the ambient occlusion alone
    post.outputNode = stage === "raw" ? colorNode : stage === "ao" ? lit
      : stage === "vel" ? TSL.vec4(velocityNode.sample(TSL.uv()).xy.abs().mul(20), 0, 1)
      : stage === "aoonly" ? TSL.vec4(TSL.vec3(aoPass.getTextureNode().r), 1) : openShadows(traaPass);
    const balanced = { pass: scenePass, pipeline: post, aa: traaPass };
    let detailed;
    changeIndirectQuality = high => {
      if (stage !== "traa") return;
      const next = high ? (detailed ??= indirectPipeline(cameraVelocity)) : balanced;
      if (post === next.pipeline) return;
      set_post(next.pipeline);
      set_prewarmPass(next.pass);
      set_traaPass(next.aa);
      next.aa.setSize(1, 1); // discard history from the last visit to this tier
    };
    set_usePost(true);
  } catch (e) {
    console.warn("post-processing unavailable, falling back to direct render:", e);
    set_post(null);
    set_usePost(false);
  }
  setupSkyAndWalkControls();
}

export { setupRendererAndShadows };
