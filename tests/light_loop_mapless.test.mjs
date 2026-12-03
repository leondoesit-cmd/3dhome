import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// Browser import map for the real node generator.
registerHooks({ resolve(name, context, next) {
  if (name !== "three" && !name.startsWith("three/")) return next(name, context);
  const path = name === "three" || name === "three/webgpu" ? "three.webgpu.js"
    : name === "three/tsl" ? "three.tsl.js" : name.slice(6);
  return { url: new URL("../vendor/three/" + path, import.meta.url).href, shortCircuit: true };
} });
globalThis.window = { addEventListener() {}, location: { search: "" } };
globalThis.location = window.location;
await import("../js/view3d.js");
const { THREE, TSL, loadThree } = await import("../js/three_lazy.js");
await loadThree();
const { createRoomBounce } = await import("../js/room_bounce.js");
const { createLightLoop, sceneShadowBudget } = await import("../js/light_loop.js");
const { plannerCubePCF, plannerPlanePCF } = await import("../js/view3d/renderer_setup.js");

/* The fragment shader of one lit material under the full shadow budget:
   on a surface that receives no shadow every shadowed lamp is lit like an
   unshadowed one, so the light loop carries it: the shader holds the room
   mask and wall-path walk once, not one pasted copy per shadowed lamp. A
   receiver keeps three's per-light code, which samples the maps. */
function litShader(forceWebGL, receives = false) {
  const r = new THREE.WebGPURenderer({ canvas: { width: 1, height: 1, style: {} }, forceWebGL });
  r.backend.renderer = r;
  r.hasFeature = () => false;
  r.hasCompatibility = f => f === THREE.Compatibility.TEXTURE_COMPARE;
  r.shadowMap.enabled = true;
  r.shadowMap.type = THREE.PCFShadowMap;
  const scene = new THREE.Scene(), bounce = createRoomBounce(THREE, TSL);
  bounce.register(r);
  const loop = createLightLoop(THREE, TSL, bounce.loopMasks);
  r.lighting = loop.lighting;
  const mat = new THREE.MeshStandardNodeMaterial();
  mat.map = new THREE.DataTexture(new Uint8Array(16), 2, 2);
  const env = new THREE.DataTexture(new Uint16Array(4), 768, 1024, THREE.RGBAFormat, THREE.HalfFloatType);
  env.mapping = THREE.CubeUVReflectionMapping;
  scene.environment = env;
  bounce.confineSky(scene);
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(), mat);
  mesh.receiveShadow = receives; // no map here: every shadowed lamp walks the walls
  const lights = [bounce.light, new THREE.DirectionalLight()];
  const budget = sceneShadowBudget([mesh], 8);
  for (let i = 1; i < budget; i++) lights.push(i % 2 ? new THREE.PointLight() : new THREE.SpotLight());
  for (const l of lights.slice(1)) {
    l.castShadow = true;
    l.shadow.filterNode = l.isPointLight ? plannerCubePCF(TSL) : plannerPlanePCF(TSL);
  }
  const halo = new THREE.PointLight();
  halo.userData.sourceRadius = 15;
  lights.push(halo);
  scene.add(mesh, ...lights);
  const b = r.backend.createNodeBuilder(mesh, r);
  b.scene = scene;
  b.camera = new THREE.PerspectiveCamera();
  b.lightsNode = loop.lighting.getNode(scene).setLights(lights);
  b.environmentNode = scene.environmentNode;
  b.build();
  return { shader: b.fragmentShader, punctual: lights.filter(l => l.isPointLight || l.isSpotLight).length };
}

// the record header read that starts each wall walk's loop body
const wallWalks = shader => (shader.match(/\* 1024\.0 \) \+ plannerWallHeader\.y/g) || []).length;

for (const forceWebGL of [false, true]) {
  const backend = forceWebGL ? "WebGL2" : "WebGPU";
  test(`a surface without shadow maps lights every lamp in one loop on ${backend}`, () => {
    const { shader, punctual } = litShader(forceWebGL, false);
    console.log(`${backend} non-receiver fragment shader ${(shader.length / 1024).toFixed(1)} KB, ` +
      `${punctual} punctual lights, ${wallWalks(shader)} wall walks`);
    assert.ok(punctual >= 7, "the scene exercises several shadowed lamps");
    assert.equal(wallWalks(shader), 1, "the loop's walk only: no copy per shadowed lamp");
    assert.ok(shader.length < 70 * 1024, "a non-receiver no longer grows with the shadowed lamps");
  });
  test(`a receiving surface keeps each lamp's shadow map on ${backend}`, () => {
    const { shader } = litShader(forceWebGL, true);
    console.log(`${backend} receiver fragment shader ${(shader.length / 1024).toFixed(1)} KB, ${wallWalks(shader)} wall walks`);
    assert.equal(wallWalks(shader), 1, "mapped lamps are occluded by their maps; the loop walks");
    assert.match(shader, forceWebGL ? /samplerCubeShadow/ : /texture_depth_cube/, "the point lamps' cube maps stay bound");
    assert.match(shader, forceWebGL ? /sampler2DShadow/ : /texture_depth_2d/, "the spot lamps' maps stay bound");
  });
}

test("a caster crowded out of a full loop changes the lights key", async () => {
  const { createLightLoop, LOOP_MAX } = await import("../js/light_loop.js");
  const { lighting } = createLightLoop(THREE, TSL, {});
  const caster = new THREE.SpotLight();
  caster.castShadow = true;
  const fill = n => Array.from({ length: n }, () => new THREE.PointLight());
  const node = lighting.getNode(new THREE.Scene());
  const below = fill(LOOP_MAX - 1), at = [...below, new THREE.PointLight()];
  node.setLights([...below, caster]);
  const keyBelow = node.getCacheKey(true), loopedBelow = node._mapless.length;
  node.setLights([...at, caster]);
  const keyAt = node.getCacheKey(true), loopedAt = node._mapless.length;
  assert.equal(loopedBelow, 1, "one free slot: the loop carries the caster on mapless surfaces");
  assert.equal(loopedAt, 0, "a full loop: the caster keeps its own block everywhere");
  assert.notEqual(keyBelow, keyAt, "the two shaders differ, so they must not share a key");
});
