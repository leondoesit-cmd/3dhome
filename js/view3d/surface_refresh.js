import { captureTextureMisses, matchesTextureRefresh } from "../texture_dependencies.js";
import { THREE } from "../three_lazy.js";
import { dyn, renderer, requestRender, retireGroup, structureRoot, stubRoot } from "../view3d.js";
import { invalidateCutawayStubMaterial } from "./cutaway_batches.js";
import { fitBounceLights } from "./lighting.js";
import { makeSeeFadeMaterial } from "./see_through.js";

const pendingSurfaces = new Map();

export function resetSurfaceRefresh() {
  pendingSurfaces.clear();
}

export function trackSurfaceMaterial(build) {
  const { result, keys } = captureTextureMisses(build);
  if (keys.size) pendingSurfaces.set(result, { build, keys });
  return result;
}

// These finishes use the same UVs and opacity before and after loading. Swap
// them on every live mesh that shares the fallback, including shadow copies.
export function refreshSurfaceMaterials(completed, rebuilding) {
  const affected = new Map();
  for (const [material, pending] of pendingSurfaces) {
    if (matchesTextureRefresh(pending.keys, completed)) affected.set(material, []);
  }
  if (!affected.size) return false;
  if (rebuilding || completed.has(null) || structureRoot?.userData.ghostHeld || renderer.shadowMap.transmitted)
    return true;

  dyn.traverse(object => affected.get(object.userData.seeBase || object.material)?.push(object));
  const replaced = [];
  for (const [material, meshes] of affected) {
    const { build } = pendingSurfaces.get(material);
    pendingSurfaces.delete(material);
    if (!meshes.length) continue;
    const upgraded = trackSurfaceMaterial(build);
    if (upgraded === material) continue;
    for (const mesh of meshes) {
      invalidateCutawayStubMaterial(stubRoot, mesh);
      if (mesh.userData.seeBase) {
        const fade = makeSeeFadeMaterial(upgraded);
        fade.opacity = mesh.material.opacity;
        replaced.push(mesh.material);
        mesh.userData.seeBase = upgraded;
        mesh.material = fade;
      } else mesh.material = upgraded;
    }
    replaced.push(material);
  }
  if (replaced.length) {
    const holder = new THREE.Group();
    const materials = new THREE.Object3D();
    materials.material = replaced;
    holder.add(materials);
    retireGroup(holder);
    fitBounceLights();
    requestRender();
    window.dispatchEvent(new Event("scene3d:surfaces"));
  }
  return false;
}
