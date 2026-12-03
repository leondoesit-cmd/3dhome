/* User layers: named groups of furniture the user makes ("Kitchen", "Phase 2",
   "Rented"), each with its own visibility and padlock, on top of the five
   built-in work-set layers (js/layers.js).

   Scope, deliberately: a user layer holds PIECES (S.items), never walls or
   services. A piece carries the id of at most one user layer in `ulayer`; it
   still belongs to the Interior work-set layer, so every rule there applies
   first and a user layer can only take more away (hide, fade, lock), never
   give back what the Interior layer withholds.

   The list lives on the project (S.workspace.userLayers), not on a floor, so
   the same groups exist on every storey; a piece's `ulayer` travels with the
   piece (saved, cloned into floor snapshots, undone). A piece pointing at a
   layer that no longer exists simply belongs to none.

     vis "show"  — as usual;
         "ghost" — drawn faint, not pickable (the Interior layer's own rule);
         "hide"  — not drawn, not pickable, not snapped to.
     locked      — selectable, never dragged or deleted.

   geometry.js (hiddenSets), layers.js (canDrag), plan2d.js and view3d.js all
   read this policy, so its imports stay limited to state and item categories. */
import { S } from "./state.js";
import { ITEM_CATEGORIES, categoryKey, itemCategoryLocked, itemCategoryVis } from "./item_categories.js";

export function userLayers() {
  var ws = S.workspace;
  return ws && Array.isArray(ws.userLayers) ? ws.userLayers : [];
}
function list() {
  var ws = S.workspace;
  if (!ws) return [];
  if (!Array.isArray(ws.userLayers)) ws.userLayers = [];
  return ws.userLayers;
}

export function userLayerById(id) {
  if (!id) return null;
  var ls = userLayers();
  for (var i = 0; i < ls.length; i++) if (ls[i] && ls[i].id === id) return ls[i];
  return null;
}
export function userLayerOf(it) {
  return it && it.ulayer ? userLayerById(it.ulayer) : null;
}
export function itemUserVis(it) {
  if (!it) return "show";
  const userVis = userLayerOf(it)?.vis, categoryVis = itemCategoryVis(it);
  if (userVis === "hide" || categoryVis === "hide") return "hide";
  if (userVis === "ghost" || categoryVis === "ghost") return "ghost";
  return "show";
}
export function itemOwnUserLocked(it) {
  var L = userLayerOf(it);
  return !!(L && L.locked);
}

export function itemUserLocked(it) {
  return !!it && (itemOwnUserLocked(it) || itemCategoryLocked(it));
}

// A piece that may not be picked because its user layer or category is faded or hidden.
export function itemUserUnpickable(it) {
  return itemUserVis(it) !== "show";
}
/* Selection refs also include walls, openings, markers and nodes. Category
   locks only apply to placed items, including items without a catalog type. */
export function refLocked(r) {
  return !!(r && (r.locked || itemOwnUserLocked(r) || (itemCategoryLocked(r) && S.items?.includes(r))));
}

export function itemsOnUserLayer(id) {
  return (S.items || []).filter(function (it) {
    return it && it.ulayer === id;
  });
}
/* itemsOnUserLayer(id).length for every id at once, in one pass over the
   items (same membership rule): `.get(id) || 0`. For the per-paint counts. */
export function userLayerCounts() {
  var counts = new Map();
  (S.items || []).forEach(function (it) {
    if (it) counts.set(it.ulayer, (counts.get(it.ulayer) || 0) + 1);
  });
  return counts;
}

// Names stay short and unique-ish: "Layer 1", "Layer 2", ...
export function nextUserLayerName(base) {
  base = base || "Layer";
  var used = {};
  userLayers().forEach(function (l) {
    used[l.name] = 1;
  });
  for (var n = 1; ; n++) if (!used[base + " " + n]) return base + " " + n;
}

export function addUserLayer(name) {
  var L = {
    id: "ul-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    name: String(name || nextUserLayerName()).slice(0, 40),
    vis: "show",
    locked: false,
  };
  list().push(L);
  return L;
}

export function renameUserLayer(id, name) {
  var L = userLayerById(id);
  name = String(name || "").trim().slice(0, 40);
  if (!L || !name) return false;
  L.name = name;
  return true;
}

// History shares inactive scenes by identity. Copy only the branches we edit.
function withoutUserLayer(items, id) {
  if (!Array.isArray(items) || !items.some(it => it?.ulayer === id)) return items;
  return items.map(it => {
    if (it?.ulayer !== id) return it;
    const copy = { ...it };
    assignUserLayer([copy], null);
    return copy;
  });
}

// Remove the layer from the live storey and every stored storey.
export function removeUserLayer(id) {
  var ls = list(),
    i = ls.findIndex(function (l) {
      return l && l.id === id;
    });
  if (i < 0) return false;
  ls.splice(i, 1);
  assignUserLayer((S.items || []).filter(it => it?.ulayer === id), null);
  const ws = S.workspace;
  for (const floor of ws.floors || []) {
    const scene = floor?.scene;
    if (!scene || floor.id === ws.activeFloor) continue;
    const items = withoutUserLayer(scene.items, id);
    const instances = withoutUserLayer(scene.spatial?.instances, id);
    if (items !== scene.items || instances !== scene.spatial?.instances) {
      floor.scene = { ...scene };
      if (items !== scene.items) floor.scene.items = items;
      if (instances !== scene.spatial?.instances) floor.scene.spatial = { ...scene.spatial, instances };
    }
  }
  return true;
}

// Pass the known layers to treat unresolved ids from older saves as unassigned.
export function layerChoiceOf(items, layers) {
  const known = layers && new Set(layers.map(layer => layer.id));
  let id;
  for (const item of items || []) {
    if (!item) continue;
    const current = item.ulayer && (!known || known.has(item.ulayer)) ? item.ulayer : null;
    if (id !== undefined && current !== id) return { kind: "mixed", id: null };
    id = current;
  }
  return id ? { kind: "one", id } : { kind: "none", id: null };
}

// Put pieces on a layer (null takes them off every layer).
export function assignUserLayer(items, id) {
  var n = 0;
  (items || []).forEach(function (it) {
    if (!it) return;
    if (id) it.ulayer = id;
    else delete it.ulayer;
    n++;
  });
  return n;
}

/* Add pieces on hidden user layers or categories to a hiddenSets()
   item table (js/geometry.js), so the plan, the 3D build, picking and snapping
   all drop them through the path they already share for hidden rooms. */
export function hideUserLayerItems(into) {
  var off = null;
  userLayers().forEach(function (l) {
    if (l && l.vis === "hide") (off = off || new Set()).add(l.id);
  });
  const sub = S.layers?.furniture?.sub;
  const hasHiddenCategory = sub && ITEM_CATEGORIES.some(id => sub[id]?.vis === "hide");
  if (!off && !hasHiddenCategory) return into;
  (S.items || []).forEach(function (it) {
    if (it && ((it.ulayer && off?.has(it.ulayer)) || (hasHiddenCategory && itemCategoryVis(it) === "hide"))) into[it.id] = 1;
  });
  return into;
}

// What a cache keyed on visibility has to include (plan2d's room layer).
export function userLayerKey() {
  const userKey = userLayers()
    .map(function (l) {
      return l.id + ":" + l.vis;
    })
    .join(",");
  return userKey + "|" + categoryKey();
}
