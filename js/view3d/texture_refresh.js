import { matchesTextureRefresh } from "../texture_dependencies.js";
import { isPhysicsEnabled } from "../physics_facade.js";
import { S } from "../state.js";
import { extTick, gameRendererLock, itemCache } from "../view3d.js";
import { structureTexturePending } from "./items_layers.js";
import { queueTextureRefresh } from "./rebuild_hold.js";
import { refreshSurfaceMaterials } from "./surface_refresh.js";

let completedTextures = new Set();

export function schedulePlannerTextureRefresh(event) {
  completedTextures.add(event.detail?.textureKey ?? null);
  queueTextureRefresh(refreshPlannerTextures);
}

function refreshPlannerTextures() {
  const completed = completedTextures;
  completedTextures = new Set();
  const conservative = completed.has(null) || isPhysicsEnabled() || gameRendererLock || extTick;
  const structure = structureTexturePending(completed);
  const surfaceRebuild = refreshSurfaceMaterials(completed, structure || conservative || S.dirty3D);
  const full = structure || surfaceRebuild || conservative;
  let furniture = false;
  for (const [id, entry] of itemCache) {
    if (!matchesTextureRefresh(entry.missingTextures, completed)) continue;
    entry.sig = null;
    entry.textureRefresh = true;
    furniture = true;
    if (!full) S.items3D.set(id, "build");
  }
  return structure || surfaceRebuild || (furniture && !!full);
}
