// A shadow map is a shader binding. Keep its light id, class, filter and
// texture fixed. The scene still owns the real emitters (including their
// transforms, photometry, room masks and selection). Only the render list
// substitutes the slot's light, just before Three reads its cache key.
import { selectShadowCasters } from "../room_bounce.js";

const bindings = new WeakMap();
// A spot borrowing a cube still illuminates just its cone. Remember that
// projection at depth-draw time so a distant drag can skip all six faces.
const beamFrusta = new WeakMap();
export function rememberShadowBeam(light) {
  const slot = light.plannerCaster;
  if (!light.isSpotLight || !slot?.isPointLight) return;
  let beam = beamFrusta.get(slot);
  if (!beam) {
    beam = new light.shadow.constructor();
    beamFrusta.set(slot, beam);
  }
  beam.camera.near = slot.shadow.camera.near;
  light.updateWorldMatrix(true, false);
  light.target.updateWorldMatrix(true, false);
  beam.updateMatrices(light);
}

export function shadowBeam(light) {
  const slot = light.plannerCaster;
  return slot?.isPointLight ? beamFrusta.get(slot) : (slot || light).shadow;
}

function slotFor(anchor) {
  let slot = bindings.get(anchor);
  if (!slot) {
    slot = new anchor.constructor();
    slot.castShadow = true;
    slot.shadow = anchor.shadow;
    slot.matrixAutoUpdate = slot.matrixWorldAutoUpdate = false;
    if (slot.target) slot.target.matrixAutoUpdate = slot.target.matrixWorldAutoUpdate = false;
    bindings.set(anchor, slot);
  }
  return slot;
}

export function syncCasterSlot(src) {
  const slot = src.plannerCaster;
  if (!slot) return src;
  slot.matrixWorld.copy(src.matrixWorld);
  slot.position.setFromMatrixPosition(src.matrixWorld);
  slot.color.copy(src.color);
  slot.intensity = src.intensity;
  slot.distance = src.distance;
  slot.decay = src.decay;
  slot.userData = src.userData;
  if (slot.isSpotLight) {
    slot.target.matrixWorld.copy(src.target.matrixWorld);
    slot.angle = src.angle;
    slot.penumbra = src.penumbra;
  }
  return slot;
}

// A cube can cover a cone, but a perspective map cannot cover a hemisphere.
// Reserve the planar maps for spots first. Keep the previous assignment
// wherever possible so one changed beam normally costs just one depth pass.
function assignCasters(anchors, candidates) {
  const free = new Set(Array.from(anchors, slotFor));
  const cubes = [...free].filter(s => s.isPointLight).length;
  const choice = selectShadowCasters(candidates, free.size, cubes);
  const result = new Map();
  function bind(l, slot) {
    if (slot && free.delete(slot)) result.set(l, slot);
  }
  for (const point of [false, true]) {
    const group = [...choice].filter(l => !!l.isPointLight === point);
    for (const l of group) {
      const old = l.plannerCaster;
      if (old && !!old.isPointLight === point) bind(l, old);
    }
    for (const l of group) if (!result.has(l)) {
      const own = bindings.get(l);
      bind(l, free.has(own) ? own : [...free].find(s => !!s.isPointLight === point));
    }
  }
  for (const l of choice) if (!result.has(l)) bind(l, free.values().next().value);
  // Park unused bindings on dark emitters. Even an all-off scene needs
  // the same number of slots, otherwise the next switch is a cold build.
  for (const slot of [...free].sort((a, b) => Number(!!a.isPointLight) - Number(!!b.isPointLight))) {
    const l = [...anchors].find(a => !result.has(a) && (slot.isPointLight || a.isSpotLight));
    bind(l, slot);
  }
  return result;
}

export function bindShadowSlots(anchors, candidates, lights, drawn, dynamic) {
  const owners = dynamic ? assignCasters(anchors, candidates)
    : new Map(Array.from(anchors, l => [l, slotFor(l)]));
  for (const l of lights) {
    l.plannerAnchor = anchors.has(l);
    l.plannerCaster = owners.get(l);
    if (l.castShadow && !l.plannerCaster) l.castShadow = false;
  }
  for (const [l, slot] of owners) {
    if (slot.plannerEmitter !== l) drawn.delete(slot.shadow);
    slot.plannerEmitter = l;
    l.castShadow = true;
  }
}
