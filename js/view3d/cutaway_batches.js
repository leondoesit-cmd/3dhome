/* Prepare nearby short walls in idle slices and retain finished tiles as
   more stubs come into view. Update a batch's indices only when its visible
   members change. The originals remain available between draws. */
import { mepBakeGeometries } from "../mep/merge3d.js";
import { meshDisplayBatchKey } from "./item_batches.js";
import { sameMaterial } from "./item_merge.js";

const TILE_SIZE = 840;
const MIN_PARTS = 4;
const MAX_TILE_VERTICES = 60000;
const MAX_CUTAWAY_VERTICES = 350000;
const stubRevisions = new WeakMap();
const changedStubTiles = new WeakMap();

export function setCutawayStubVisible(stub, visible) {
  if (!stub || stub.visible === visible) return;
  stub.visible = visible;
  if (stub.parent) stubRevisions.set(stub.parent, (stubRevisions.get(stub.parent) || 0) + 1);
}

function cutawayTileKey(origin) {
  return Math.floor(origin.x / TILE_SIZE) + ":" + Math.floor(origin.z / TILE_SIZE);
}

export function invalidateCutawayStubMaterial(root, mesh) {
  if (!root) return;
  let stub = mesh;
  while (stub.parent && stub.parent !== root) stub = stub.parent;
  const origin = stub.parent === root && stub.userData.cutawayOrigin;
  if (!origin) return;
  let changed = changedStubTiles.get(root);
  if (!changed) changedStubTiles.set(root, changed = new Set());
  changed.add(cutawayTileKey(origin));
}

function indexCutawayStubs(cache, root) {
  // The cutaway appends stubs until a structural rebuild replaces the root.
  for (let i = cache.count; i < root.children.length; i++) {
    const stub = root.children[i];
    const origin = stub.userData.cutawayOrigin;
    if (!origin) continue;
    const key = cutawayTileKey(origin);
    let tile = cache.tiles.get(key);
    if (!tile) {
      tile = { origin, stubs: [], batches: [], vertices: 0 };
      cache.tiles.set(key, tile);
    }
    tile.stubs.push(stub);
    cache.dirty.add(tile);
  }
  cache.count = root.children.length;
}

function cutawayParts(stubs) {
  const buckets = [];
  for (const stub of stubs) {
    stub.updateWorldMatrix(true, true);
    // Some stubs are hidden as a whole. Children individually hidden by the
    // cut (e.g. above-cut trim) cannot become visible during an orbit.
    for (const child of stub.children) child.traverseVisible(mesh => {
      const key = meshDisplayBatchKey(mesh);
      if (key === null || !(mesh.matrixWorld.determinant() > 0)) return;
      const vertices = mesh.geometry.attributes.position.count;
      let bucket = buckets.find(entry => entry.key === key &&
        entry.vertices + vertices <= MAX_TILE_VERTICES && sameMaterial(entry.material, mesh.material));
      if (!bucket) {
        bucket = { key, material: mesh.material, vertices: 0, parts: [] };
        buckets.push(bucket);
      }
      bucket.vertices += vertices;
      bucket.parts.push({ stub, mesh, indices: mesh.geometry.index?.count ?? vertices });
    });
  }
  return buckets;
}

function bakeCutawayBatch(bucket, tileInverse, origin, THREE) {
  const { material, parts } = bucket;
  const source = parts[0].mesh;
  const geometry = mepBakeGeometries(parts.map(({ mesh }) => ({
    geometry: mesh.geometry, matrix: tileInverse.clone().multiply(mesh.matrixWorld), updateMatrix() {},
  })), THREE);
  const allIndices = geometry.index.array;
  geometry.setIndex(new THREE.BufferAttribute(new allIndices.constructor(allIndices.length), 1).setUsage(THREE.DynamicDrawUsage));
  let offset = 0;
  for (const part of parts) {
    part.span = allIndices.subarray(offset, offset + part.indices);
    offset += part.indices;
  }
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "Cutaway display batch";
  mesh.position.set(origin.x, 0, origin.z);
  mesh.layers.mask = source.layers.mask;
  mesh.castShadow = source.castShadow;
  mesh.receiveShadow = source.receiveShadow;
  mesh.renderOrder = source.renderOrder;
  mesh.frustumCulled = source.frustumCulled;
  return { mesh, parts, visible: [] };
}

function updateCutawayIndices(batch) {
  let visibleIndex = 0;
  const same = batch.parts.every(({ stub, mesh }) => !stub.visible || batch.visible[visibleIndex++] === mesh);
  if (same && visibleIndex === batch.visible.length) return;
  const { geometry } = batch.mesh;
  const index = geometry.index;
  let count = 0;
  batch.visible.length = 0;
  for (const { stub, mesh, span } of batch.parts) {
    if (!stub.visible) continue;
    index.array.set(span, count);
    count += span.length;
    batch.visible.push(mesh);
  }
  geometry.setDrawRange(0, count);
  if (!count) return;
  index.clearUpdateRanges();
  index.addUpdateRange(0, count);
  index.needsUpdate = true;
}

function disposeCutawayBatches(batches) {
  for (const batch of batches) batch.mesh.geometry.dispose();
}

function discardStaleCutawayTiles(cache) {
  const changed = changedStubTiles.get(cache.root);
  if (!changed) return;
  changedStubTiles.delete(cache.root);
  for (const key of changed) {
    const tile = cache.tiles.get(key);
    if (!tile) continue;
    disposeCutawayBatches(tile.batches);
    cache.vertices -= tile.vertices;
    tile.batches = [];
    tile.vertices = 0;
    cache.dirty.add(tile);
  }
}

function bakeCutawayTile(tile, inverse, budget, THREE) {
  const batches = [], { origin } = tile;
  let vertices = 0;
  // Keep vertex coordinates close to the tile to retain local precision.
  const tileInverse = new THREE.Matrix4().makeTranslation(-origin.x, 0, -origin.z).multiply(inverse);
  for (const bucket of cutawayParts(tile.stubs)) {
    if (bucket.parts.length < MIN_PARTS || bucket.vertices > budget - vertices) continue;
    const batch = bakeCutawayBatch(bucket, tileInverse, origin, THREE);
    updateCutawayIndices(batch);
    batches.push(batch);
    vertices += bucket.vertices;
  }
  const freed = tile.vertices;
  const previous = tile.batches;
  tile.batches = batches;
  tile.vertices = vertices;
  disposeCutawayBatches(previous);
  return { delta: vertices - freed, redraw: previous.length > 0 || batches.length > 0 };
}

export function schedulePlannerBatches(run) {
  if (typeof requestIdleCallback === "function") requestIdleCallback(run, { timeout: 700 });
  else setTimeout(() => run({ timeRemaining: () => 0 }), 30);
}

export function createCutawayBatches(THREE, schedule, requestFrame) {
  let current;

  function prepare(scene, cache, canPrepare) {
    cache.scheduled = true;
    schedule(deadline => {
      cache.scheduled = false;
      if (current !== cache || cache.root.children.length < cache.count || !canPrepare()) return;
      indexCutawayStubs(cache, cache.root);
      scene.updateWorldMatrix(true, false);
      const inverse = scene.matrixWorld.clone().invert();
      let redraw = false;
      for (const tile of cache.dirty) {
        const budget = MAX_CUTAWAY_VERTICES - cache.vertices + tile.vertices;
        const update = bakeCutawayTile(tile, inverse, budget, THREE);
        cache.vertices += update.delta;
        redraw ||= update.redraw;
        cache.dirty.delete(tile);
        if (deadline.timeRemaining() <= 3) break;
      }
      if (redraw) requestFrame();
      if (cache.dirty.size) prepare(scene, cache, canPrepare);
    });
  }

  function draw(scene, stubs, render, canPrepare) {
    const count = stubs?.children.length || 0;
    if (!current || current.root !== stubs || count < current.count) {
      if (current) for (const tile of current.tiles.values()) disposeCutawayBatches(tile.batches);
      current = { root: stubs, count: 0, tiles: new Map(), dirty: new Set(), vertices: 0 };
    }
    const cache = current;
    discardStaleCutawayTiles(cache);
    if (!stubs?.visible || count < MIN_PARTS) return render();
    if (!cache.scheduled && (cache.count !== count || cache.dirty.size) &&
        canPrepare() && stubs.children.some(stub => stub.visible))
      prepare(scene, cache, canPrepare);
    const revision = stubRevisions.get(stubs) || 0;
    const visibilityChanged = cache.revision !== revision;
    const active = [];
    try {
      for (const tile of cache.tiles.values()) {
        for (const batch of tile.batches) {
          if (visibilityChanged) updateCutawayIndices(batch);
          if (!batch.visible.length) continue;
          active.push(batch);
          scene.add(batch.mesh);
          for (const mesh of batch.visible) mesh.visible = false;
        }
      }
      cache.revision = revision;
      return render();
    } finally {
      for (const batch of active) {
        for (const mesh of batch.visible) mesh.visible = true;
        scene.remove(batch.mesh);
      }
    }
  }
  return { draw };
}
