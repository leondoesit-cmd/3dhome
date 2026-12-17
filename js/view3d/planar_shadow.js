/* A stationary light with a 2D shadow map can retain depth outside the old
   and new caster bounds. Crop the projection to the affected texels so
   Three culls geometry against the same rectangle it redraws. */
import { TSL } from "../three_lazy.js";

const installed = new WeakSet();
const clearQuads = new WeakMap();
const EDGE_TEXELS = 3;
const MAX_REGION_FRACTION = 0.65;

export function planarShadowRegion(THREE, camera, box, width, height) {
  if (!box?.isBox3 || box.isEmpty() || !(width > 0 && height > 0)) return null;
  // A perspective box that crosses the near plane needs clipping before
  // projecting its corners. Redraw the map when a caster is that close.
  if (camera.isPerspectiveCamera && box.clone().applyMatrix4(camera.matrixWorldInverse).max.z >= -camera.near)
    return null;
  const projection = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  const bounds = box.clone().applyMatrix4(projection);
  const x = Math.max(0, Math.floor((bounds.min.x + 1) * width / 2) - EDGE_TEXELS);
  const y = Math.max(0, Math.floor((1 - bounds.max.y) * height / 2) - EDGE_TEXELS);
  const w = Math.min(width, Math.ceil((bounds.max.x + 1) * width / 2) + EDGE_TEXELS) - x;
  const h = Math.min(height, Math.ceil((1 - bounds.min.y) * height / 2) + EDGE_TEXELS) - y;
  if (!(w > 0 && h > 0 && w * h < width * height * MAX_REGION_FRACTION)) return null;
  return { x, y, w, h };
}

function clearDepthRegion(THREE, renderer) {
  let quad = clearQuads.get(renderer);
  if (!quad) {
    const material = new THREE.MeshBasicNodeMaterial({
      colorWrite: false, depthTest: true, depthWrite: true, depthFunc: THREE.AlwaysDepth,
    });
    material.depthNode = TSL.uniform(renderer.getClearDepth());
    quad = new THREE.QuadMesh(material);
    quad.name = "Planner regional depth clear";
    quad.frustumCulled = false;
    clearQuads.set(renderer, quad);
  }
  quad.material.depthNode.value = renderer.getClearDepth();
  quad.render(renderer);
}

function renderShadowRegion(THREE, renderer, scene, camera, map, region, light) {
  const { x, y, w, h } = region;
  const viewport = map.viewport.clone(), scissor = map.scissor.clone();
  const projection = camera.projectionMatrix.clone(), inverse = camera.projectionMatrixInverse.clone();
  // Stretch the selected clip-space rectangle to fill the viewport. Keep
  // the original z and w so existing depth outside the tile stays comparable.
  const crop = new THREE.Matrix4().set(
    map.width / w, 0, 0, (map.width - 2 * x - w) / w,
    0, map.height / h, 0, (2 * y + h - map.height) / h,
    0, 0, 1, 0,
    0, 0, 0, 1,
  );
  const autoClear = renderer.autoClear, scissorTest = renderer.getScissorTest();
  const { autoClearColor, autoClearDepth, autoClearStencil } = renderer;
  const webgl = renderer.backend.isWebGLBackend === true;
  const draw = renderer.getRenderObjectFunction(), name = scene.name;
  try {
    renderer.autoClear = webgl;
    renderer.setScissorTest(true);
    map.viewport.set(x, y, w, h);
    map.scissor.set(x, y, w, h);
    if (webgl) {
      // WebGL applies the scissor before clearing during the same pass.
      renderer.autoClearColor = false;
      renderer.autoClearDepth = true;
      renderer.autoClearStencil = false;
    } else {
      // WebGPU attachment clears cover the whole map. A depth-writing quad
      // clears only the selected rectangle.
      renderer.setRenderObjectFunction(null);
      clearDepthRegion(THREE, renderer);
      renderer.setRenderObjectFunction(draw);
    }
    camera.projectionMatrix.premultiply(crop);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    scene.name = `Shadow Map [ ${light.name || "ID: " + light.id} region ]`;
    renderer.render(scene, camera);
  } finally {
    camera.projectionMatrix.copy(projection);
    camera.projectionMatrixInverse.copy(inverse);
    scene.name = name;
    renderer.setRenderObjectFunction(draw);
    renderer.autoClear = autoClear;
    if (webgl) {
      renderer.autoClearColor = autoClearColor;
      renderer.autoClearDepth = autoClearDepth;
      renderer.autoClearStencil = autoClearStencil;
    }
    renderer.setScissorTest(scissorTest);
    map.viewport.copy(viewport);
    map.scissor.copy(scissor);
  }
}

function sameShadowTarget(saved, renderer, camera, shadow, map) {
  return saved?.renderer === renderer && saved.map === map &&
    saved.depth === map.depthTexture && saved.version === map.depthTexture.version &&
    saved.width === map.width && saved.height === map.height &&
    saved.width === shadow.mapSize.width && saved.height === shadow.mapSize.height &&
    saved.layers === camera.layers.mask && saved.clearDepth === renderer.getClearDepth() &&
    saved.coordinateSystem === renderer.coordinateSystem && saved.coordinateSystem === camera.coordinateSystem &&
    saved.reversedDepth === camera.reversedDepth;
}

/** Only called by the Planner's r185 opt-in hooks. */
export function installPlanarShadowRegions(THREE, plannerRenderers) {
  const proto = THREE.ShadowNode?.prototype;
  if (typeof proto?.renderShadow !== "function" || installed.has(proto)) return;
  const original = proto.renderShadow, maps = new WeakMap();
  installed.add(proto);
  proto.renderShadow = function (frame) {
    const { light, shadow, shadowMap: map } = this;
    const { renderer, scene } = frame;
    if (!(light.isDirectionalLight || light.isSpotLight) || !plannerRenderers.has(renderer))
      return original.apply(this, arguments);

    const camera = shadow.camera;
    const eligible = (camera.isOrthographicCamera || camera.isPerspectiveCamera) && !camera.view?.enabled &&
      map?.depthTexture && map.depth === 1 && !map.samples &&
      renderer.shadowMap.type === THREE.PCFShadowMap && !renderer.shadowMap.transmitted;
    const saved = maps.get(this);
    maps.delete(this);
    if (eligible && saved?.scene === scene && shadow.plannerRegionRenderer === renderer &&
        shadow.plannerRegion && !shadow.needsUpdate &&
        renderer.getRenderTarget() === map && sameShadowTarget(saved, renderer, camera, shadow, map)) {
      shadow.updateMatrices(light);
      if (saved.view.equals(camera.matrixWorldInverse) && saved.projection.equals(camera.projectionMatrix)) {
        const region = planarShadowRegion(THREE, camera, shadow.plannerRegion, map.width, map.height);
        if (region) {
          renderShadowRegion(THREE, renderer, scene, camera, map, region, light);
          maps.set(this, saved);
          return;
        }
      }
    }
    const result = original.apply(this, arguments);
    if (eligible) maps.set(this, {
      renderer, scene, map, depth: map.depthTexture, version: map.depthTexture.version,
      width: map.width, height: map.height, layers: camera.layers.mask,
      clearDepth: renderer.getClearDepth(), coordinateSystem: camera.coordinateSystem, reversedDepth: camera.reversedDepth,
      view: camera.matrixWorldInverse.clone(), projection: camera.projectionMatrix.clone(),
    });
    return result;
  };
}
