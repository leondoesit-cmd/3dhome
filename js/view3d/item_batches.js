// Display batches are detached between frames. Picking, exports, bounds and
// physics keep the originals, including their individual furniture identities.
import { mepBakeGeometries } from "../mep/merge3d.js";
import { sameMaterial } from "./item_merge.js";

const FURNITURE_TILE = 840;
const MIN_BATCH = 6;
const MAX_BATCH_VERTICES = 60000;
const MAX_DISPLAY_VERTICES = 1000000;
const FURNITURE_ATTRIBUTES = { position: 3, normal: 3, uv: 2 };

export function meshDisplayBatchKey(mesh) {
  const { geometry, material } = mesh;
  if (mesh.type !== "Mesh" || !mesh.visible || !mesh.matrixAutoUpdate || mesh.children.length ||
      !(material?.type === "MeshStandardMaterial" || (material?.type === "MeshPhysicalMaterial" && !material.transmission)) || !material.visible || material.transparent ||
      material.alphaTest || material.displacementMap || material.clippingPlanes ||
      material.userData.glow || material.userData.lampShade ||
      !geometry?.attributes.position || !geometry.attributes.normal ||
      Object.keys(geometry.morphAttributes).length ||
      geometry.drawRange.start !== 0 || geometry.drawRange.count !== Infinity ||
      Object.entries(geometry.attributes).some(([name, attr]) =>
        FURNITURE_ATTRIBUTES[name] !== attr.itemSize || attr.isInterleavedBufferAttribute) ||
      ["onBeforeRender", "onAfterRender", "onBeforeShadow", "onAfterShadow"].some(name => Object.hasOwn(mesh, name)) ||
      Object.hasOwn(material, "onBeforeCompile")) return null;
  return [mesh.castShadow, mesh.receiveShadow, mesh.layers.mask, mesh.frustumCulled,
    mesh.renderOrder, Boolean(geometry.attributes.uv)].join("|");
}

function furnitureBatchShape(group, root) {
  if (group.parent !== root || !group.visible || !group.matrixAutoUpdate || !group.userData.partsMerged ||
      group.userData.userGhost || group.renderOrder || !group.userData.item ||
      !Number.isFinite(group.position.x) || !Number.isFinite(group.position.z) ||
      !group.children.every(mesh => meshDisplayBatchKey(mesh) !== null)) return null;
  group.updateMatrix();
  return group.matrix.determinant() > 0 ? group : null;
}

function furniturePose(object) {
  return { position: object.position.clone(), quaternion: object.quaternion.clone(), scale: object.scale.clone() };
}

function sameFurniturePose(object, pose) {
  return pose.position.equals(object.position) && pose.quaternion.equals(object.quaternion) && pose.scale.equals(object.scale);
}

function furnitureBatchTile(THREE, candidates, sceneInverse, budget) {
  const batches = [];
  for (const group of candidates) {
    group.updateWorldMatrix(true, true);
    for (const mesh of group.children) {
      if (!(mesh.matrixWorld.determinant() > 0)) continue;
      const key = meshDisplayBatchKey(mesh);
      const vertices = mesh.geometry.attributes.position.count;
      let bucket = batches.find(entry => entry.key === key &&
        entry.vertices + vertices <= MAX_BATCH_VERTICES && sameMaterial(entry.material, mesh.material));
      if (!bucket) {
        bucket = { key, material: mesh.material, vertices: 0, meshes: [] };
        batches.push(bucket);
      }
      bucket.vertices += vertices;
      bucket.meshes.push(mesh);
    }
  }
  const output = new THREE.Group();
  output.name = "Furniture display batch";
  const originals = [];
  const poses = new Map();
  let vertices = 0;
  for (const bucket of batches) {
    if (bucket.meshes.length < MIN_BATCH || vertices + bucket.vertices > budget) continue;
    vertices += bucket.vertices;
    const source = bucket.meshes[0];
    const parts = bucket.meshes.map(mesh => {
      originals.push({ mesh, parent: mesh.parent, material: mesh.material, geometry: mesh.geometry,
        pose: furniturePose(mesh), cast: mesh.castShadow, receive: mesh.receiveShadow,
        layer: mesh.layers.mask, culled: mesh.frustumCulled, order: mesh.renderOrder });
      if (!poses.has(mesh.parent)) poses.set(mesh.parent, furniturePose(mesh.parent));
      return { geometry: mesh.geometry, matrix: sceneInverse.clone().multiply(mesh.matrixWorld), updateMatrix() {} };
    });
    const merged = new THREE.Mesh(mepBakeGeometries(parts, THREE), source.material);
    merged.castShadow = source.castShadow;
    merged.receiveShadow = source.receiveShadow;
    merged.layers.mask = source.layers.mask;
    merged.frustumCulled = source.frustumCulled;
    merged.renderOrder = source.renderOrder;
    output.add(merged);
  }
  return originals.length ? { output, originals, poses, vertices } : null;
}

function furnitureTileCurrent(tile, root) {
  for (const [group, pose] of tile.poses) {
    if (group.parent !== root || !group.visible || !group.matrixAutoUpdate ||
        group.renderOrder || !sameFurniturePose(group, pose)) return false;
  }
  return tile.originals.every(({ mesh, parent, material, geometry, pose, cast, receive, layer, culled, order }) =>
    mesh.parent === parent && mesh.visible && mesh.matrixAutoUpdate && !mesh.children.length &&
    mesh.material === material && material.visible && !material.transparent && !material.alphaTest &&
    mesh.geometry === geometry &&
    mesh.castShadow === cast && mesh.receiveShadow === receive && mesh.layers.mask === layer &&
    mesh.frustumCulled === culled && mesh.renderOrder === order && sameFurniturePose(mesh, pose));
}

export function createFurnitureBatches(THREE, schedule, requestFrame) {
  const tiles = new Map();
  let root, scheduled, dirty = true, preparedMatrix, preparedCount, vertices = 0;

  function discard(tile) {
    for (const mesh of tile.output.children) mesh.geometry.dispose();
    vertices -= tile.vertices;
  }

  function draw(scene, items, render, canPrepare) {
    if (!items || items.children.length < MIN_BATCH) {
      for (const tile of tiles.values()) discard(tile);
      tiles.clear();
      root = null;
      return render();
    }
    items.updateWorldMatrix(true, false);
    if (root !== items || (preparedMatrix && !preparedMatrix.equals(items.matrixWorld))) {
      for (const tile of tiles.values()) discard(tile);
      tiles.clear();
      root = items;
      dirty = true;
      preparedMatrix = items.matrixWorld.clone();
    }
    if (preparedCount !== items.children.length) dirty = true;
    if (items.visible && !items.userData.ghostHeld && dirty && !scheduled && canPrepare()) {
      scheduled = true;
      schedule(() => {
        scheduled = false;
        if (root !== items || !items.visible || items.userData.ghostHeld || !canPrepare()) return;
        const candidates = new Map();
        for (const object of items.children) {
          const group = furnitureBatchShape(object, items);
          if (!group) continue;
          const key = Math.floor(group.position.x / FURNITURE_TILE) + ":" + Math.floor(group.position.z / FURNITURE_TILE);
          if (!candidates.has(key)) candidates.set(key, []);
          candidates.get(key).push(group);
        }
        scene.updateWorldMatrix(true, false);
        const sceneInverse = scene.matrixWorld.clone().invert();
        const remaining = candidates.entries();
        const prepare = deadline => {
          if (root !== items || !canPrepare()) { scheduled = false; return; }
          let entry;
          do {
            entry = remaining.next();
            if (entry.done) break;
            const [key, groups] = entry.value;
            if (tiles.has(key)) continue;
            const live = groups.filter(group => furnitureBatchShape(group, items));
            if (live.length < MIN_BATCH) continue;
            const tile = furnitureBatchTile(THREE, live, sceneInverse, MAX_DISPLAY_VERTICES - vertices);
            if (tile) {
              tiles.set(key, tile);
              vertices += tile.vertices;
            }
          } while (!deadline || deadline.timeRemaining() > 3);
          if (!entry.done) schedule(prepare);
          else {
            scheduled = false;
            dirty = false;
            preparedCount = items.children.length;
            if (tiles.size) requestFrame();
          }
        };
        schedule(prepare);
      });
    }
    if (!items.visible || items.userData.ghostHeld || !tiles.size) return render();
    const active = [];
    for (const [key, tile] of tiles) {
      if (!furnitureTileCurrent(tile, items)) {
        discard(tile);
        tiles.delete(key);
        dirty = true;
        continue;
      }
      active.push(tile);
    }
    try {
      for (const tile of active) {
        scene.add(tile.output);
        for (const { mesh } of tile.originals) mesh.visible = false;
      }
      return render();
    } finally {
      for (const tile of active) {
        for (const { mesh } of tile.originals) mesh.visible = true;
        scene.remove(tile.output);
      }
    }
  }
  return { draw };
}
