// Furniture runtime API: build, vertical spans, item factory, default scene.
import { THREE, loadThree, threeLoaded } from "./three_lazy.js";
import { S, uid, fin, MOUNTH, WALL_H, WALL_T } from "./state.js";
import { setSkin, clearGroup } from "./primitives.js";
import { captureTextureMisses } from "./texture_dependencies.js";
import { FURN, variantOf } from "./furniture_models.js";
import { finishSwaps } from "./item_finishes.js";
import { ensureItemDefinition, rebuildItem } from "./core/project.js";
import { cloneDomain } from "./core/schema.js";
import { catalogEmbedding, placementBottom, itemBoundsKey as vSpanKey, cachePlacementFootprint,
  clearPlacementFootprints, invalidatePlacementFootprint } from "./item_embedding.js";
import { designNewStairs } from "./stair_floors.js";
import { setLayoutSetId } from "./group_frame.js";
import { reseat } from "./stack.js";
import { setPieceHeights } from "./commands/room_resize.js";
import { finishSkin, mirrorBuiltItem } from "./item_look.js";

// build a piece into `g` with its variant finish applied. Every caller that
// renders furniture (3D scene, vertical-span probe, modeler import) goes
// through here so the skin is always set AND always cleared.
export function buildItem(g, it, projectState = S) {
  var f = FURN[it.type];
  if (!f || !f.build) return;
  // Procedural furniture builders are derived-representation adapters. Resolve
  // their canonical definition/parameters before asking them for meshes.
  if (it && it.id != null) {
    var definition = ensureItemDefinition(projectState, it, f),
      cached = projectState.parametric.derived[it.id],
      overrides = it.parameterOverrides || {};
    if (!cached || cached.definitionId !== definition.id ||
        cached.definitionRevision !== definition.revision ||
        cached.parameters.width !== overrides.width ||
        cached.parameters.depth !== overrides.depth ||
        cached.parameters.height !== overrides.height) rebuildItem(projectState, it, f);
  }
  var sk = variantOf(it);
  if (it && (it.tex || it.texParts)) {
    var customSwap = {};
    if (sk && sk.swap) Object.assign(customSwap, sk.swap);
    if (it.tex) {
      var texObj = { tex: it.tex };
      if (it.texTint) {
        texObj.col = parseInt(it.texTint.replace("#", "0x"), 16);
        texObj.texColor = texObj.col;
      }
      if (it.texScale) texObj.texScale = it.texScale;
      [0x9aa6a8, 0xd0b48c, 0xe2ded4, 0x4a4d52].forEach(function(c) {
        customSwap[c] = texObj;
      });
    }
    if (it.texParts) {
      if (it.texParts.doors) customSwap[0xd0b48c] = { tex: it.texParts.doors, texScale: it.texScale };
      if (it.texParts.body) customSwap[0xe2ded4] = { tex: it.texParts.body, texScale: it.texScale };
      if (it.texParts.top) customSwap[0x4a4d52] = { tex: it.texParts.top, texScale: it.texScale };
    }
    // Keep the legacy colour swaps for intentional accents, but also expose a
    // finish-wide texture fallback.  Primitive helpers use it for every
    // eligible surface that did not have a more specific texture mapping.
    sk = {
      swap: customSwap,
      allTex: it.tex || null,
      allTexScale: it.texScale,
      allTexBump: it.texBump,
      allTexColor: it.texTint ? parseInt(it.texTint.replace("#", "0x"), 16) : null,
    };
  }
  if (it && it.finishColor) sk = finishSkin(sk, f, it.finishColor);
  // finishes chosen part by part go over the variant's own colours
  const parts = it && finishSwaps(it.materialOverrides);
  if (parts) sk = { ...sk, swap: { ...(sk && sk.swap), ...parts } };
  setSkin(sk);
  try {
    // a piece with a cabinet design is that design: what the parts list and quote are for
    (it && it.cab ? FURN.cabsys : f).build(g, it);
    if (it && it.mirrored) mirrorBuiltItem(g, THREE);
  } finally {
    setSkin(null);
  }
}

export function buildItemPicture(g, source) {
  const item = cloneDomain(source);
  const definitions = {};
  const definition = S.parametric?.definitions?.[item.definitionId];
  if (definition) definitions[item.definitionId] = cloneDomain(definition);
  buildItem(g, item, { parametric: { definitions } });
  return item;
}
// plan/elevation/thumbnail fill color, honoring the variant's own `col`
export function fcolor(it) {
  if (it.finishColor) return it.finishColor;
  var v = variantOf(it);
  return (v && v.col) || (FURN[it.type] && FURN[it.type].col) || "#c9bfa6";
}

/* ---- vertical span -------------------------------------------------------
   How high off the floor a piece actually sits. There is no declarative mount
   height to read: each build() bakes its own Y offsets (a ceiling light draws
   near MOUNTH, a wall AC starts at y=212, a sofa starts at 0), so the only
   source of truth that cannot drift from the 3D view is the geometry itself.
   Build the piece once into a throwaway group and measure its bounding box.

   Used by the elevation views, which previously assumed `it.elev || 0` — a
   field nothing ever writes — and so drew every wall- and ceiling-mounted item
   sitting on the floor.

   The group is never added to a scene or rendered, so no GPU buffers are
   allocated and it is plain garbage once measured. Results are cached per
   type+size. */
var vSpanCache = new Map();
export function clearVSpanCache(type) {
  clearPlacementFootprints(type);
  if (type === undefined) return vSpanCache.clear();
  const prefix = type + ":";
  for (const key of vSpanCache.keys()) {
    if (key.startsWith(prefix)) vSpanCache.delete(key);
  }
}

export function invalidateItemVSpan(it) {
  invalidatePlacementFootprint(it);
  vSpanCache.delete(vSpanKey(it));
}

// Cabinet edits can change linked instances and a run's shared top or trim.
export function clearCabinetVSpanCache() {
  const types = new Set(["cabsys"]);
  for (const item of S.items) if (item.cab) types.add(item.type);
  for (const type of types) clearVSpanCache(type);
}

// Include only material geometry, in the item's own frame even if already
// placed. Runtime lights, targets and helper lines do not occupy wall space.
export function itemMeshBox(group) {
  const bounds = new THREE.Box3(), box = new THREE.Box3(), matrix = new THREE.Matrix4();
  group.updateWorldMatrix(true, true);
  const inverse = group.matrixWorld.clone().invert();
  group.traverse(object => {
    if (!object.isMesh || object.userData.helper || !object.geometry) return;
    const source = object.boundingBox === undefined ? object.geometry : object;
    if (!source.boundingBox) source.computeBoundingBox();
    matrix.multiplyMatrices(inverse, object.matrixWorld);
    bounds.union(box.copy(source.boundingBox).applyMatrix4(matrix));
  });
  return bounds;
}
// The span the piece's own geometry occupies, before any per-item offset.
function baseVSpan(it) {
  var f = it && FURN[it.type];
  if (!f) return { lo: 0, hi: (it && it.h) || 0 };
  var key = vSpanKey(it);
  var hit = vSpanCache.get(key);
  if (hit) return hit;
  /* three is late-bound, and this probe is on the 2D path (stack labels,
     elevations, marker clearances) — it can be asked before anything has
     wanted a scene. Answer with the floor-standing fallback WITHOUT caching
     it, fetch three, and repaint when it lands so the next paint gets the
     real bounding box. Caching the fallback would pin a wall-hung toilet to
     the floor for the rest of the session. (Nothing measured is cached before
     three lands, so there is nothing to drop then: the only entries are spans
     seeded from pictures kept on disk, which are real measurements.) */
  if (!threeLoaded()) {
    whenThree();
    return { lo: 0, hi: (it && it.h) || 0 };
  }
  var span = null,
    g = null;
  try {
    g = new THREE.Group();
    // A temporary height probe must not make a surrounding structure build
    // depend on a furniture finish it never draws.
    captureTextureMisses(() => buildItem(g, it));
    var bb = itemMeshBox(g);
    if (fin(bb.min.y) && fin(bb.max.y) && bb.max.y > bb.min.y) {
      span = { lo: bb.min.y, hi: bb.max.y };
      cachePlacementFootprint(key, footprintOfBox(bb), true);
    }
  } catch (e) {
    // a builder that needs more than a bare group — fall back to floor-standing
  } finally {
    // The probe is one-shot, as a thumbnail build is: dispose its materials,
    // which also releases their counted shares of the shared texture repeats
    // (pbr_material.js) — an abandoned probe held them, and an evicted
    // repeat's GPU copy, for good. Textures themselves stay (shared caches).
    if (g) clearGroup(g);
  }
  if (!span) span = { lo: 0, hi: it.h };
  vSpanCache.set(key, span);
  return span;
}
function footprintOfBox({ min, max }) {
  return { w: max.x - min.x, d: max.z - min.z, offsetX: (min.x + max.x) / 2, offsetZ: (min.z + max.z) / 2 };
}
// The sprite cache persists this record, including the local footprint.
export function spanOfBox(box, it) {
  return box && box.min && box.max && fin(box.min.y) && fin(box.max.y) && box.max.y > box.min.y
    ? { lo: box.min.y, hi: box.max.y, footprint: footprintOfBox(box) } : { lo: 0, hi: (it && it.h) || 0 };
}
/* A caller that has just built the piece anyway (the presentation-plan
   picture bake, js/plan_sprites.js) hands its bounding box over, so the
   piece is not built a second time only to learn its height. `box` is the
   Box3 of buildItem(group, it) — the same build baseVSpan() measures.
   Returns true when it was new. */
export function rememberVSpan(it, box) {
  if (!it || !FURN[it.type] || !box || !threeLoaded()) return false;
  const key = vSpanKey(it), span = spanOfBox(box, it);
  cachePlacementFootprint(key, span.footprint, true);
  return seedVSpan(key, span);
}
/* The cache key of a piece's span, and a span learnt elsewhere under it:
   the presentation plan keeps each picture's span with the picture on disk,
   so a reloaded plan knows which pieces hang above the cut without building
   them. Works before three has loaded: the kept pictures' index is read at
   boot, and a switch to the presentation plan right after a reload must not
   wait for every piece to be built again to learn its height. */
export function vSpanKeyOf(it) {
  return it && FURN[it.type] ? vSpanKey(it) : null;
}
export function seedVSpan(key, span) {
  if (!key || !span || !fin(span.lo) || !fin(span.hi)) return false;
  cachePlacementFootprint(key, span.footprint, false);
  if (vSpanCache.has(key)) return false;
  vSpanCache.set(key, { lo: span.lo, hi: span.hi });
  toMeasure.delete(key);
  return true;
}
// Store the ceiling datum, not a guess at a pendant's unmeasured drop.
export function mountAtCeiling(it, ceilingTop) {
  if (fin(ceilingTop)) it.configuration = { ...it.configuration, ceilingTop };
  return it;
}

/* An explicit mount height is the world Y of the piece's bottom. A ceiling
   fitting instead meets its mount at the top. Both use the built span so
   resizing the piece keeps the mounting face fixed. */
export function elevOffset(it) {
  if (!it) return 0;
  if (fin(it.elev)) return it.elev - baseVSpan(it).lo;
  const ceiling = it.configuration?.ceilingTop;
  return fin(ceiling) ? ceiling - baseVSpan(it).hi : 0;
}
export function itemVSpan(it) {
  if (it?.cab) {
    const lo = placementBottom(it);
    return { lo, hi: lo + it.h };
  }
  var b = baseVSpan(it);
  var off = elevOffset(it);
  return off ? { lo: b.lo + off, hi: b.hi + off } : b;
}
setPieceHeights(itemVSpan);

/* For paint paths, where measuring is too slow to do inline: a first paint
   of a generated home would build every distinct piece (~90 ms of one task)
   just to learn which ones hang above the plan cut. knownVSpan() answers
   only from the cache (null when the piece has not been measured yet), and
   measureVSpanSoon() measures it in idle moments, a few pieces per slice,
   then dispatches "vspan:ready" once so the plan repaints. */
export function knownVSpan(it) {
  if (!it || it.cab || !FURN[it.type]) return itemVSpan(it);
  return vSpanCache.has(vSpanKey(it)) ? itemVSpan(it) : null;
}
/* Before three has loaded nothing can be measured: a span asked for then waits
   in `awaitingThree` (not queued again on every paint) until three lands, and
   a slice that measured nothing new announces nothing. Announcing anyway made
   a loop: "vspan:ready" -> repaint -> the painter asks again -> another empty
   slice -> "vspan:ready", once per idle slice until three loaded, and for
   good when it never did. */
var toMeasure = new Map(), measureAsked = false, awaitingThree = new Set(), threeHooked = false;
function whenThree() {
  if (threeHooked) return;
  threeHooked = true;
  loadThree().then(function () {
    awaitingThree.clear();
    // A home may have been furnished using the provisional catalogue heights.
    // Use the current document: the user may have moved a lamp or changed
    // floors while the geometry library was loading.
    const hosts = new Set(S.items.filter(it => it.on != null).map(it => it.on));
    if (hosts.size) {
      for (const it of S.items) if (it.on == null && hosts.has(it.id)) reseat(it);
      S.dirty3D = true;
    }
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("vspan:ready"));
  }, function () { /* three never came: what waits stays unmeasured, quietly */ });
}
export function measureVSpanSoon(it) {
  if (!it || !FURN[it.type]) return;
  var key = vSpanKey(it);
  if (vSpanCache.has(key) || toMeasure.has(key) || awaitingThree.has(key)) return;
  toMeasure.set(key, it);
  if (measureAsked) return;
  measureAsked = true;
  var idle = typeof requestIdleCallback === "function"
    ? function (fn) { requestIdleCallback(fn, { timeout: 200 }); }
    : function (fn) { setTimeout(function () { fn({ timeRemaining: function () { return 8; } }); }, 16); };
  var measured = 0;
  var slice = function (deadline) {
    var t0 = Date.now();
    toMeasure.forEach(function (piece, k) {
      // budget: what the idle period has left, at least a few ms when it timed out
      if (Date.now() - t0 > Math.max(4, deadline.timeRemaining() - 2)) return;
      toMeasure.delete(k);
      if (!threeLoaded()) { awaitingThree.add(k); whenThree(); return; }
      try { baseVSpan(piece); } catch (e) { /* measured as floor-standing on the next ask */ }
      if (vSpanCache.has(k)) measured++;
    });
    if (toMeasure.size && threeLoaded()) return void idle(slice);
    toMeasure.forEach(function (_, k) { awaitingThree.add(k); });
    if (toMeasure.size) whenThree();
    toMeasure.clear();
    measureAsked = false;
    if (measured && typeof window !== "undefined") window.dispatchEvent(new CustomEvent("vspan:ready"));
  };
  idle(slice);
}

export function isLamp(it) {
  return it && FURN[it.type] && !!FURN[it.type].lamp;
}
export function lampColor(it) {
  return it.lightColor != null ? it.lightColor : FURN[it.type].lamp.color;
}

export function mkItem(type, x, z, rot, host) {
  var f = FURN[type] || { w: 60, d: 60, h: 80 };
  // a new flight of stairs starts with a design fitted to the code and the
  // floor above (js/stair_floors.js), inside the same undo step as the place
  if (type === "stairs") return designNewStairs({ id: uid(), type: type, x: x, z: z, w: f.w, d: f.d, h: f.h, rot: rot || 0 });
  return {
    id: uid(),
    type: type,
    x: x,
    z: z,
    w: f.w || 60,
    d: f.d || 60,
    h: f.h || 80,
    rot: rot || 0,
    ...(f.embed && f.embed !== catalogEmbedding(type) && { embed: cloneDomain(f.embed) }),
    ...(host && { on: host.id, elev: itemVSpan(host).hi }),
  };
}

export function emptyScene() {
  S.nodes = [];
  S.walls = [];
  S.openings = [];
  S.items = [];
  S.markers = [];
  S.slabOpenings = [];
  S.roomMeta = {};
  S.sel = null;
  S.rectDraft = null;
  S.placeType = null;
  S.wallCons = [];
  S.acceptedAngles = {};
}

export function defaultScene() {
  S.slabOpenings = [];
  S.nodes = [
    { x: 0, z: 0 },
    { x: 400, z: 0 },
    { x: 400, z: 300 },
    { x: 0, z: 300 },
  ];
  var w = [
    { id: uid(), a: 0, b: 1, thickness: WALL_T, height: WALL_H },
    { id: uid(), a: 1, b: 2, thickness: WALL_T, height: WALL_H },
    { id: uid(), a: 2, b: 3, thickness: WALL_T, height: WALL_H },
    { id: uid(), a: 3, b: 0, thickness: WALL_T, height: WALL_H },
  ];
  S.walls = w;
  S.openings = [
    {
      id: uid(),
      type: "door",
      wall: w[3].id,
      s: 150,
      width: 90,
      height: 205,
      sill: 0,
    },
    {
      id: uid(),
      type: "window",
      wall: w[0].id,
      s: 100,
      width: 120,
      height: 120,
      sill: 90,
    },
    {
      id: uid(),
      type: "window",
      wall: w[1].id,
      s: 150,
      width: 120,
      height: 120,
      sill: 90,
    },
  ];
  const kitchenGroup = uid();
  let runEnd = WALL_T / 2;
  const kitchen = ["base", "sink", "cooktop", "fridge"].map(type => {
    const { w, d } = FURN[type];
    const unit = mkItem(type, runEnd + w / 2, WALL_T / 2 + d / 2, 0);
    runEnd += w;
    unit.functionalZone = "kitchen";
    return setLayoutSetId(unit, kitchenGroup);
  });
  const tv = mkItem("tv", runEnd + FURN.tv.w / 2, WALL_T / 2 + FURN.tv.d / 2, 0);
  const sofa = mkItem("sofa", tv.x, 300 - WALL_T / 2 - FURN.sofa.d / 2, 180);
  sofa.w = 120; // the bay beside the run accommodates a loveseat
  sofa.facesId = tv.id;
  tv.facesId = sofa.id;
  S.items = [
    sofa,
    mkItem("coffee", tv.x, 145, 0),
    tv,
    mkItem("plant", 55, 250, 0),
    ...kitchen,
    mountAtCeiling(mkItem("ceilingLight", 200, 150, 0), WALL_H),
    mkItem("floorLamp", 245, 250, 0),
  ];
  S.sel = null;
}
