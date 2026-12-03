/* Kept distances in the planner, the editing half (the reading half, the
   plan as a scene, is js/item_keep_scene.js).

   - setDistance(it, src, cm, opts): "type a number" — moves the piece (one
     undo step) so the distance `src` measured becomes `cm`; with opts.keep it
     also keeps it. addKeep / removeKeep / setKeepValue edit `it.keep`.
   - reseatKeptItems(opts): pieces with kept distances re-solved after an
     edit, in keepOrder; settleKept(it) after a piece is dropped / turned.
     The drag rule: a piece with keeps drags freely; on drop its keeps apply
     again (only along the directions they fix), so a drop that broke one
     settles back, with a short message naming it. With Alt held (S.conOverride,
     as for the wall dimensions) the drop leaves its keeps alone and they
     show as not met. A locked piece is never moved by a keep.
   Every move goes through moveItemBy: the stack riding on the piece moves
   with it, a held piece's hold.gap follows (js/item_align.js reseatHeldItems
   would pull it back otherwise), the 3D view is told per piece. */
import { S, touchItem3D } from "./state.js";
import { flabel, itemVSpan } from "./furniture.js";
import { carryChildren, descendantsOf, detach as stackDetach, hostOf, inLockedStack, refreshSupport, releaseLockedRiders, reseat as stackReseat, selectedStackRoots } from "./stack.js";
import { canDrag } from "./layers.js";
import { refLocked } from "./user_layers.js";
import { pushHistory } from "./history.js";
import { broadcastPlanOp, itemMovePlanOps } from "./plan_sync.js";
import { render2D } from "./plan2d.js";
import { fillProps, flash } from "./ui.js";
import { fmtLen } from "./display_units.js";
import { reachName } from "./wall_plane_strings.js";
import { distanceText, num } from "./distance_strings.js";
import { normalizeKeeps } from "./item_keep.js";
import { checkAddKeep, holdGap, keepStates, planDistance, pruneAll, reseatKept, shiftedItem, toKeep } from "./item_keep_plan.js";
import { keepItem, keepScene } from "./item_keep_scene.js";
import { ceilingForItem } from "./measure_cache.js";
import { pointInPolygon } from "./clearance.js";
import { obstacleOutline } from "./item_outline.js";

function n(v, d) { v = Number(v); return Number.isFinite(v) ? v : d; }

function allKeeps() {
  return (S.items || []).filter(function (o) { return o && Array.isArray(o.keep) && o.keep.length; })
    .map(function (o) { return { id: o.id, keep: o.keep }; });
}

/* Move a piece (and what stands on it) by a translation; dy re-hangs it. */
function moveItemBy(it, d) {
  var out = [], dx = n(d.dx, 0), dz = n(d.dz, 0), dy = n(d.dy, 0);
  if (dx || dz || dy) releaseLockedRiders(it);
  if (dx || dz) {
    it.x = n(it.x, 0) + dx; it.z = n(it.z, 0) + dz;
    carryChildren(it, dx, dz, new Set([it]), out);
    if (!dy && it.on != null) refreshSupport(it);
  }
  if (dy) {
    var sp = itemVSpan(it), lo = sp && Number.isFinite(sp.lo) ? sp.lo : n(it.elev, 0);
    if (it.on != null) stackDetach(it);
    it.elev = Math.max(0, Math.round((lo + dy) * 1000) / 1000);
    stackReseat(it);
    descendantsOf(it, new Set([it].concat(out)), out);
  }
  syncHoldGap(it);
  touchItem3D(it, "move");
  out.forEach(function (c) { touchItem3D(c, "move"); });
}
/* A held piece keeps the gap it now has, so the hold does not undo the move. */
function syncHoldGap(it) {
  if (!it.hold || it.hold.wall == null) return;
  var g = holdGap(it.hold, keepItem(it), keepScene());
  if (g != null) it.hold.gap = Math.round(g * 1000) / 1000;
}

function sync(list) {
  if (!list.length) return;
  try { itemMovePlanOps(list, S.items).forEach(broadcastPlanOp); } catch (_) { /* offline */ }
}
function repaint() {
  S.dirty3D = true;
  render2D();
  try { fillProps(); } catch (_) { /* inspector not built (tests) */ }
}

/** Re-solve pieces with kept distances (no history step: it runs inside the
 *  edit that called it). opts: { only: [id] the pieces that changed (others
 *  kept to them follow); skip(it) leaves a piece where it is }. Returns the
 *  pieces it moved (already broadcast). */
export function reseatKeptItems(opts) {
  opts = opts || {};
  var skip = function (it) { return refLocked(it) || (opts.skip && opts.skip(it)); };
  var r = reseatKept(S.items, { scene: keepScene, me: keepItem, move: moveItemBy, skip: skip }, opts.only ? { only: opts.only } : null);
  sync(r.moved);
  return r.moved;
}
/** After a piece was dropped / turned / resized: its keeps apply again
 *  (unless Alt is held), and the pieces kept to it follow. */
export function settleKept(it) {
  if (!it || it.id == null) return [];
  var alt = !!S.conOverride || altHeld, x = it.x, z = it.z, mine = Array.isArray(it.keep) && it.keep.length;
  var moved = reseatKeptItems({ only: [String(it.id)], skip: alt ? function (o) { return o === it; } : null });
  if (mine && !alt) reportKeptCorrection(it, x, z);
  return moved;
}

function reportKeptCorrection(it, x, z) {
  if (Math.hypot(n(it.x, 0) - n(x, 0), n(it.z, 0) - n(z, 0)) <= 0.5) return false;
  const k = normalizeKeeps(it.keep)[0];
  if (!k) return false;
  flash(distanceText("keptBack", { what: keepName(k), value: num(fmtLen(k.value, { domain: "furniture" })) }));
  return true;
}
export function settleGroupKeeps(roots) {
  const selected = new Set(roots);
  const skip = S.conOverride || altHeld ? it => selected.has(it) : undefined;
  const before = skip ? [] : roots.filter(it => it.keep?.length).map(it => ({ it, x:it.x, z:it.z }));
  const moved = reseatKeptItems({ only: roots.map(it => String(it.id)), skip });
  before.some(({ it, x, z }) => reportKeptCorrection(it, x, z));
  return moved;
}
/** Dropped pieces: the roots plus whatever their keeps moved, for broadcasting. */
export function keptAfterDrop(roots) {
  var list = (roots || []).slice();
  (roots || []).forEach(function (it) {
    settleKept(it).forEach(function (m) { if (list.indexOf(m) === -1) list.push(m); });
  });
  return list;
}
/** After a delete: keeps that name what is gone are dropped (nothing moves). */
export function pruneKeptRefs() {
  var changed = pruneAll(S.items, keepScene());
  sync(changed);
  return changed;
}

/** What a keep is kept to, in words. */
export function keepName(k) {
  var r = k && k.ref;
  if (!r) return "";
  if (r.kind === "item") {
    var o = (S.items || []).find(function (x) { return x && String(x.id) === String(r.id); });
    return distanceText("to-item", { name: o ? (o.name || flabel(o.type)) : distanceText("piece") });
  }
  if (r.kind === "opening") {
    var op = (S.openings || []).find(function (x) { return x && String(x.id) === String(r.id); });
    return op ? reachName(String(op.type || "opening")) : distanceText("to-opening");
  }
  return distanceText("to-" + r.kind);
}

function groupKeepsHold(members, roots, plan, scene) {
  const selected = new Set(members);
  // Leaving a stationary support would also lower that branch and break
  // the group's vertical offsets. A single-piece edit can still drop it.
  for (const root of roots) {
    const host = hostOf(root);
    if ((plan.dx || plan.dz) && host && !selected.has(host) &&
        !pointInPolygon({x:root.x + plan.dx,z:root.z + plan.dz}, obstacleOutline(host))) return false;
    if (plan.dy < 0 && keepItem(root).lo + plan.dy < -1e-6) return false;
  }
  const constrained = members.filter(it => it.keep?.length);
  if (!constrained.length) return true;
  const byId = new Map(S.items.map(it => [String(it.id),it]));
  const after = { ...scene, items: scene.items.map(row => ({ ...row })) };
  const rows = new Map(after.items.map(row => [String(row.id),row])), poses = new Map();
  function shift(it, d) {
    const me = shiftedItem(poses.get(it) || keepItem(it), d);
    me.ceiling = ceilingForItem(me);
    poses.set(it,me);
    const row = rows.get(String(it.id));
    if (row) { row.outline = me.outline; row.lo += d.dy; row.hi += d.dy; }
  }
  for (const it of members) shift(it,plan);
  // An external reference may itself follow the group. Use the same solve
  // order as the commit, on projected footprints and private keep records.
  const movingAnchor = constrained.some(it => it.keep.some(k => {
    const ref = k?.ref?.kind === "item" && byId.get(String(k.ref.id));
    return ref && !selected.has(ref) && (ref.keep?.length || ref.on != null);
  }));
  let rigid = true;
  if (movingAnchor) {
    const copies = S.items.filter(it => it.keep?.length).map(it => ({...it}));
    reseatKept(copies, {
      scene: () => after,
      me: it => poses.get(byId.get(String(it.id))) || keepItem(it),
      skip(copy) {
        const it = byId.get(String(copy.id));
        return refLocked(it) || selected.has(it);
      },
      move(copy,d) {
        const it = byId.get(String(copy.id)), host = hostOf(it);
        if (host && !d.dy && !pointInPolygon({x:it.x+d.dx,z:it.z+d.dz},obstacleOutline(host))) rigid = false;
        for (const piece of [it,...descendantsOf(it)]) {
          if (selected.has(piece)) rigid = false;
          shift(piece,d);
        }
      },
    },{only:members.map(it => it.id)});
  }
  return rigid && constrained.every(it => keepStates(it.keep, poses.get(it), after).every(k => k.ok));
}

/** Type a distance. src: a keep, a floor hit or a wall-plane { dim, frame,
 *  wall }; cm: the new distance. opts: { keep: also keep it }.
 *  -> { ok: true, keep } | { error } (js/item_keep.js codes, "locked",
 *  "cycle", canAddKeep's reasons). One undo step. */
export function setDistance(it, src, cm, opts) {
  opts = opts || {};
  if (!it) return { error: "invalid" };
  if (!canEditDistance(it)) return { error: "locked" };
  const group = opts.group;
  if (group && opts.keep) return { error: "invalid" }; // saved keeps belong to an individual piece
  if (group && (!group.includes(it) || group.some(o => !S.items.includes(o) || !canEditDistance(o)))) return { error: "locked" };
  var scene = keepScene(), me = keepItem(it, group), keep = toKeep(src, me, scene);
  if (!keep) return { error: "invalid" };
  var keeps = group ? [] : normalizeKeeps(it.keep), plan = planDistance(keeps, keep, cm, me, scene);
  if (plan.error) return plan;
  if (opts.keep && plan.index < 0) {
    var chk = checkAddKeep(allKeeps(), it.id, keeps, plan.keep, plan.me, scene);
    if (!chk.ok) return { error: chk.reason };
  }
  const roots = group ? selectedStackRoots(group) : [it];
  const members = new Set(roots);
  if (group) {
    for (const root of roots) descendantsOf(root, members);
    if (!groupKeepsHold([...members], roots, plan, scene)) return { error: "parallel-conflict" };
  }
  pushHistory();
  for (const root of roots) moveItemBy(root, plan);
  if (plan.index >= 0) { keeps[plan.index].value = plan.keep.value; it.keep = keeps; }
  else if (opts.keep) { keeps.push(plan.keep); it.keep = keeps; }
  var moved = reseatKeptItems({ only: Array.from(members, o => String(o.id)), skip: o => members.has(o) });
  sync(roots.concat(moved));
  repaint();
  return { ok: true, keep: plan.keep };
}

/** Keep a distance as it is now (keep.value, else the current distance). */
export function addKeep(it, src) {
  if (!it) return { error: "invalid" };
  if (!canEditDistance(it)) return { error: "locked" };
  var scene = keepScene(), me = keepItem(it), keep = toKeep(src, me, scene);
  if (!keep) return { error: "invalid" };
  var keeps = normalizeKeeps(it.keep), chk = checkAddKeep(allKeeps(), it.id, keeps, keep, me, scene);
  if (!chk.ok) return { error: chk.reason };
  pushHistory();
  keeps.push(keep);
  it.keep = keeps;
  sync([it]);
  repaint();
  return { ok: true, keep: keep };
}
export function removeKeep(it, index) {
  if (!canEditDistance(it)) return { error: "locked" };
  var keeps = normalizeKeeps(it && it.keep);
  if (!keeps[index]) return { error: "invalid" };
  pushHistory();
  keeps.splice(index, 1);
  if (keeps.length) it.keep = keeps;
  else delete it.keep;
  sync([it]);
  repaint();
  return { ok: true };
}

export function canEditDistance(it) {
  return !!it && S.workspace?.role !== "viewer" && canDrag({ kind: "item", ref: it }) && !inLockedStack(it);
}
/** Change a kept distance's value: the piece moves to it (one undo step). */
export function setKeepValue(it, index, cm) {
  var keeps = normalizeKeeps(it && it.keep);
  if (!keeps[index]) return { error: "invalid" };
  return setDistance(it, keeps[index], cm);
}

// Alt as the drop happens (the 3D pane's drag does not set S.conOverride)
var altHeld = false;
if (typeof window !== "undefined" && window.addEventListener) {
  var setAlt = function (e) { altHeld = !!(e && e.altKey); };
  window.addEventListener("pointerup", setAlt, true);
  window.addEventListener("keydown", setAlt, true);
  window.addEventListener("keyup", setAlt, true);
  window.addEventListener("blur", function () { altHeld = false; });
}
