// SolidWorks-style sketch inference: object snaps, automatic relations, and
// per-entity fully/under/over-defined colours. Pure helpers so the canvas and
// the tests share one vocabulary.

import { collapsedEntityIds, sketchEntitySizes, solveSketch } from "./sketch_solver.js";

const ORTHO_STEP = Math.PI / 2;
const ORTHO_ANGLE = 8 * Math.PI / 180;

function hypot(dx, dy) { return Math.hypot(dx || 0, dy || 0); }

function sketchPoint(sketch, id) {
  return (sketch.points || []).find(function (p) { return p.id === id; }) || null;
}

export function sketchStatusColor(status, flags) {
  flags = flags || {};
  if (flags.isDark) {
    if (flags.selected) return "#fb923c";
    if (flags.construction) return "#94a3b8";
    if (flags.drawing) return "#e2e8f0";
    if (status === "conflicting" || status === "over-defined") return "#fca5a5";
    if (status === "fully-defined") return "#f1f5f9";
    return "#38bdf8";
  }
  if (flags.selected) return "#e08030";
  if (flags.construction) return "#8394a6";
  if (flags.drawing) return "#18212b";
  if (status === "conflicting" || status === "over-defined") return "#d0342c";
  if (status === "fully-defined") return "#1b2733";
  return "#2684c7";
}

export function sketchSnapTargets(sketch, extras) {
  extras = extras || {};
  var ts = [];
  if (extras.includeOrigin !== false) ts.push({ u: 0, v: 0, k: "o" });
  (extras.poly || []).forEach(function (q) { ts.push({ u: q.u, v: q.v, k: "e" }); });
  (sketch && sketch.entities || []).forEach(function (entity) {
    if (extras.excludeEntity && entity === extras.excludeEntity) return;
    if (entity.type === "arc" || entity.type === "spline" || entity.type === "point") {
      const ids = entity.type === "point" ? [entity.p] : [entity.a, entity.b];
      for (const id of ids) {
        const point = sketchPoint(sketch, id);
        if (point) ts.push({u: point.x, v: point.y, k: "e", pointId: id, entityId: entity.id});
      }
    }
    if (entity.type === "line") {
      var a = sketchPoint(sketch, entity.a), b = sketchPoint(sketch, entity.b);
      if (!a || !b) return;
      ts.push({ u: a.x, v: a.y, k: "e", pointId: a.id, entityId: entity.id });
      ts.push({ u: b.x, v: b.y, k: "e", pointId: b.id, entityId: entity.id });
      ts.push({ u: (a.x + b.x) / 2, v: (a.y + b.y) / 2, k: "m", entityId: entity.id });
      return;
    }
    if (entity.type === "circle" || entity.type === "arc") {
      var c = sketchPoint(sketch, entity.c || entity.center);
      if (!c) return;
      ts.push({ u: c.x, v: c.y, k: "c", pointId: c.id, entityId: entity.id });
      const start = entity.type === "arc" ? sketchPoint(sketch, entity.a) : null;
      const end = entity.type === "arc" ? sketchPoint(sketch, entity.b) : null;
      var r = entity.type === "circle" ? Math.abs(Number(entity.r) || 0) : start ? hypot(start.x - c.x, start.y - c.y) : 0;
      if (r > 0.25) {
        const turn = 2 * Math.PI;
        const wrap = (angle) => (angle + turn) % turn;
        const from = start ? Math.atan2(start.y - c.y, start.x - c.x) : 0;
        const sweep = end ? wrap(Math.atan2(end.y - c.y, end.x - c.x) - from) : turn;
        [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([x, y], slot) => {
          if (wrap(Math.atan2(y, x) - from) <= sweep + 1e-8) {
            ts.push({u: c.x + r * x, v: c.y + r * y, k: "q", slot, entityId: entity.id});
          }
        });
      }
    }
  });
  return ts;
}

/* Nearest point ON each sketch circle, for the pointer at uv. Quadrants and
   centres are fixed spots; "down to the circumference" (HOUSING step 303)
   lands anywhere on the curve and still has to become Coincident-to-edge.
   Recomputed per pointer position, so it is not part of sketchSnapTargets. */
export function onCurveTargets(uv, sketch, origin, pxPerCm) {
  var out = [];
  if (!uv) return out;
  /* While a line is being drawn nearly vertical or horizontal, the spot on the
     curve is where THAT line meets it, not the radial projection of the
     cursor — otherwise "vertical line down to the circumference" lands a few
     millimetres sideways and loses its Vertical relation. */
  var ortho = origin ? inferOrthoSnap(uv, origin, pxPerCm, false).kind : null;
  (sketch && sketch.entities || []).forEach(function (entity) {
    if (!entity || entity.type !== "circle") return;
    var c = sketchPoint(sketch, entity.c || entity.center);
    var r = Math.abs(Number(entity.r) || 0);
    if (!c || !(r > 0)) return;
    if (ortho === "v" || ortho === "h") {
      var across = ortho === "v" ? origin.u - c.x : origin.v - c.y;
      if (Math.abs(across) > r) return;
      var half = Math.sqrt(r * r - across * across);
      var along = ortho === "v" ? uv.v - c.y : uv.u - c.x;
      var pick = Math.abs(along - half) <= Math.abs(along + half) ? half : -half;
      out.push(ortho === "v"
        ? { u: origin.u, v: c.y + pick, k: "on", entityId: entity.id }
        : { u: c.x + pick, v: origin.v, k: "on", entityId: entity.id });
      return;
    }
    var dx = uv.u - c.x, dy = uv.v - c.y, d = hypot(dx, dy);
    if (d < 1e-9) return;
    out.push({ u: c.x + (dx / d) * r, v: c.y + (dy / d) * r, k: "on", entityId: entity.id });
  });
  return out;
}

export function pickSnap(uv, targets, options) {
  options = options || {};
  if (options.suppress) return { snap: null, candidates: [] };
  var scale = options.scale > 0 ? options.scale : 1;
  /* 8 screen px, as a CAD inference pick radius. At 4 px a click aimed at a
     circle's quadrant from a zoomed-out model plane landed 6 px away, took the
     grid value (5.3 instead of 5.55625) and got no relation at all. */
  var thr = options.threshold != null ? options.threshold : 8 / scale;
  var hits = (targets || []).map(function (t) {
    return Object.assign({}, t, { d: hypot(uv.u - t.u, uv.v - t.v) });
  }).filter(function (t) { return t.d < thr; }).sort(function (a, b) {
    /* Inside the capture radius, sketch geometry outranks model footprint
       points. A footprint vertex of an extruded circle is a tessellation point
       of a 48-gon, not design intent: when it sat beside the circle's quadrant
       it won by a pixel and the line end got no relation (HOUSING step 300). */
    // point-like sketch snaps, then a spot on a sketch curve, then footprint points
    var rank = function (t) { return t.k === "on" ? 1 : t.pointId != null || t.entityId != null || t.k === "o" ? 0 : 2; };
    if (rank(a) !== rank(b)) return rank(a) - rank(b);
    // At the same location, prefer a real sketch point to a coordinate-only
    // target (notably the origin), so newly drawn geometry stays connected.
    if (Math.abs(a.d - b.d) < 1e-9) return Number(b.pointId != null) - Number(a.pointId != null);
    return a.d - b.d;
  });
  if (!hits.length) return { snap: null, candidates: [] };
  var index = ((options.cycleIndex || 0) % hits.length + hits.length) % hits.length;
  return { snap: hits[index], candidates: hits };
}

export function sketchSnapCandidateKey(snap) {
  return JSON.stringify([snap.k, snap.pointId, snap.pointId != null ? null : snap.entityId, snap.partId, snap.slot,
    snap.pointId != null || snap.slot != null || snap.k === "on" || snap.k === "m" ? null : [snap.u, snap.v]]);
}

export function resolveSnapCycle(picked, selected) {
  const candidates = [...new Map(picked.candidates.map((item) => [sketchSnapCandidateKey(item), item])).values()];
  const match = selected && candidates.find((item) => sketchSnapCandidateKey(item) === selected);
  const primary = picked.snap && candidates.find((item) => sketchSnapCandidateKey(item) === sketchSnapCandidateKey(picked.snap));
  return {snap: match || primary || null, candidates, selected: match ? selected : null};
}

export function inferOrthoSnap(point, origin, pxPerCm, suppress, hard = false) {
  if (suppress || !origin || !point) return { point: point, kind: null };
  var du = point.u - origin.u, dv = point.v - origin.v;
  var length = hypot(du, dv);
  if (length < 0.001) return { point: point, kind: null };
  var angle = Math.atan2(dv, du);
  var snapped = Math.round(angle / ORTHO_STEP) * ORTHO_STEP;
  var err = Math.abs(Math.atan2(Math.sin(angle - snapped), Math.cos(angle - snapped)));
  var pixelErr = Math.sin(err) * length * (pxPerCm || 2);
  if (!hard && (err > ORTHO_ANGLE || pixelErr > 8)) return { point: point, kind: null };
  var kind = Math.abs(Math.sin(snapped)) < 0.5 ? "h" : "v";
  return {
    point: { u: origin.u + Math.cos(snapped) * length, v: origin.v + Math.sin(snapped) * length },
    kind: kind,
  };
}

/* Parallel / perpendicular inference (after SolidCraft's line inference): a
   line being drawn from `origin` towards `point` snaps to the direction of an
   existing sketch line, or square to it, when it is within 3 degrees and 8 px
   at its end. Horizontal and vertical reference lines are left to
   inferOrthoSnap, which already gives those directions. `lines` are
   [{id, a:{u,v}, b:{u,v}}]; returns {point, kind:"par"|"perp", entityId} or
   {point, kind:null}. The closest match in angle wins; ties go to the nearer line. */
var DIRECTION_ANGLE = 3 * Math.PI / 180;
export function inferLineDirectionSnap(point, origin, lines, pxPerCm, suppress) {
  if (suppress || !origin || !point) return { point: point, kind: null };
  var du = point.u - origin.u, dv = point.v - origin.v, length = hypot(du, dv);
  if (length < 0.001) return { point: point, kind: null };
  var angle = Math.atan2(dv, du), best = null;
  (lines || []).forEach(function (line) {
    if (!line || !line.a || !line.b) return;
    var ldx = line.b.u - line.a.u, ldy = line.b.v - line.a.v, span = hypot(ldx, ldy);
    if (span < 1e-6) return;
    var direction = Math.atan2(ldy, ldx);
    // axis-aligned references are inferOrthoSnap's (H / V)
    if (Math.abs(Math.sin(2 * direction)) < 1e-6) return;
    [["par", direction], ["perp", direction + Math.PI / 2]].forEach(function (entry) {
      // a direction and its reverse are the same relation
      var target = entry[1], delta = Math.atan2(Math.sin(angle - target), Math.cos(angle - target));
      if (Math.abs(delta) > Math.PI / 2) { target += Math.PI; delta = Math.atan2(Math.sin(angle - target), Math.cos(angle - target)); }
      var err = Math.abs(delta), pixelErr = Math.sin(err) * length * (pxPerCm || 2);
      if (err > DIRECTION_ANGLE || pixelErr > 8) return;
      var near = pointToLineDistance(origin, line.a, line.b);
      if (!best || err < best.err - 1e-9 || (Math.abs(err - best.err) <= 1e-9 && near < best.near))
        best = { err: err, near: near, kind: entry[0], target: target, entityId: line.id };
    });
  });
  if (!best) return { point: point, kind: null };
  return {
    point: { u: origin.u + Math.cos(best.target) * length, v: origin.v + Math.sin(best.target) * length },
    kind: best.kind, entityId: best.entityId,
  };
}

/* Extension inference: the pointer within 8 px of an existing line's
   continuation, beyond either end, snaps onto that continuation (the end of a
   new line then lies "on the extension" of the old one: a pointOnLine
   relation, which the solver keeps on the infinite line). Inside the segment
   it is the curve snaps' job. Returns {point, kind:"ext", entityId} or {point, kind:null}. */
export function inferExtensionSnap(point, lines, pxPerCm, suppress) {
  if (suppress || !point) return { point: point, kind: null };
  var scale = pxPerCm || 2, best = null;
  (lines || []).forEach(function (line) {
    if (!line || !line.a || !line.b) return;
    var dx = line.b.u - line.a.u, dy = line.b.v - line.a.v, span = hypot(dx, dy);
    if (span < 1e-6) return;
    var t = ((point.u - line.a.u) * dx + (point.v - line.a.v) * dy) / (span * span);
    // beyond an end by more than a few pixels; on the segment is not an extension
    var beyond = t < 0 ? -t * span : t > 1 ? (t - 1) * span : 0;
    if (beyond * scale < 6) return;
    var foot = { u: line.a.u + t * dx, v: line.a.v + t * dy };
    var off = hypot(point.u - foot.u, point.v - foot.v) * scale;
    if (off > 8) return;
    if (!best || off < best.off) best = { off: off, foot: foot, entityId: line.id };
  });
  return best ? { point: best.foot, kind: "ext", entityId: best.entityId } : { point: point, kind: null };
}

export function pointToLineDistance(point, a, b) {
  var dx = b.u - a.u, dy = b.v - a.v, span = hypot(dx, dy);
  if (span < 1e-9) return hypot(point.u - a.u, point.v - a.v);
  return Math.abs((point.u - a.u) * dy - (point.v - a.v) * dx) / span;
}

export function inferTangentCircle(line, circles, options = {}) {
  if (!line || !line.a || !line.b) return null;
  var dx=line.b.u-line.a.u,dy=line.b.v-line.a.v,length2=dx*dx+dy*dy;
  if(length2<1e-12)return null;
  var best = null, bestErr = Infinity;
  (circles || []).forEach(function (circle) {
    if (!circle || !(circle.r > 0) || !circle.center) return;
    var tolerance=Math.min((Number(options.pixelTolerance)||4)/Math.max(1,Number(options.scale)||100),circle.r*.03);
    /* A line that starts or ends ON the circle is not a tangent request: the
       HOUSING top line leaves the quadrant and is later dimensioned below it
       (step 330), which an inferred tangent would refuse. */
    var onCircle = function (p) { return Math.abs(hypot(p.u - circle.center.u, p.v - circle.center.v) - circle.r) < 1e-4 * Math.max(1, circle.r); };
    if (onCircle(line.a) || onCircle(line.b)) return;
    var parameter=((circle.center.u-line.a.u)*dx+(circle.center.v-line.a.v)*dy)/length2;
    if(parameter<0 || parameter>1)return;
    var contact={u:line.a.u+parameter*dx,v:line.a.v+parameter*dy};
    if(circle.type==='arc'){
      var tau=2*Math.PI,angle=Math.atan2(contact.v-circle.center.v,contact.u-circle.center.u);
      var sweep=(circle.endAngle-circle.startAngle+tau)%tau,relative=(angle-circle.startAngle+tau)%tau;
      if(!Number.isFinite(relative) || relative>sweep+1e-8)return;
    }
    var err = Math.abs(hypot(contact.u-circle.center.u,contact.v-circle.center.v)-circle.r);
    if (err <= tolerance && err < bestErr) { bestErr = err; best = circle; }
  });
  return best;
}

export function inferLineRelations(line, from, to, snap, options) {
  options = options || {};
  if (!line || options.suppress) return [];
  var out = [];
  if (snap?.beforeWake) to = snap.beforeWake;
  if (snap && (snap.k === "par" || snap.k === "perp") && snap.entityId && snap.entityId !== line.id)
    out.push({ type: snap.k === "par" ? "parallel" : "perpendicular", a: line.id, b: snap.entityId });
  var dx = to.u - from.u, dy = to.v - from.v;
  if (Math.abs(dy) < 1e-4 && Math.abs(dx) > 1e-4) out.push({ type: "horizontal", entity: line.id });
  else if (Math.abs(dx) < 1e-4 && Math.abs(dy) > 1e-4) out.push({ type: "vertical", entity: line.id });
  if (snap && snap.k === "m" && snap.entityId) out.push({ type: "midpoint", point: line.b, entity: snap.entityId });
  if (snap && snap.k === "o") out.push({ type: "fixed", point: line.b, x: 0, y: 0 });
  if (snap && snap.k === "ext" && snap.entityId && snap.entityId !== line.id)
    out.push({ type: "pointOnLine", point: line.b, entity: snap.entityId });
  if (snap && snap.k === "c" && snap.pointId && line.b !== snap.pointId) out.push({ type: "coincident", a: line.b, b: snap.pointId });
  // a quadrant is ON the circle: ending there is Coincident-to-edge, as in SOLIDWORKS
  // (HOUSING step 300: centerline to the top edge of the converted circle)
  if (snap && (snap.k === "q" || snap.k === "on") && snap.entityId) out.push({ type: "pointOnCircle", point: line.b, entity: snap.entityId });
  if (options.tangentCircleId) out.push({ type: "tangent", a: line.id, b: options.tangentCircleId });
  return out;
}

// Keep the displayed direction. Probe later relations on a copy so a failed
// solve cannot move the new line or any of the existing sketch geometry.
export function compatibleDirectionRelations(sketch, relations) {
  if (!["parallel", "perpendicular"].includes(relations[0]?.type) || relations.length < 2) return relations;
  const kept = [relations[0]], sizes = sketchEntitySizes(sketch);
  for (const relation of relations.slice(1)) {
    const trial = structuredClone(sketch);
    trial.constraints.push(...kept, relation);
    if (solveSketch(trial).converged && !collapsedEntityIds(trial, sizes).length) kept.push(relation);
  }
  return kept;
}

function constraintTouches(constraint, id) {
  return constraint.entity === id || constraint.a === id || constraint.b === id || constraint.point === id;
}

export function entityStatuses(sketch, solveInfo) {
  var entities = sketch && sketch.entities || [];
  var points = sketch && sketch.points || [];
  var constraints = (sketch && sketch.constraints || []).filter(function (c) { return !c.suppressed; });
  var entityStatus = {};
  var pointStatus = {};
  var conflicts = new Set((solveInfo && solveInfo.conflicts) || []);
  var sketchStatus = solveInfo && solveInfo.status;

  if (sketchStatus === "fully-constrained") {
    entities.forEach(function (e) { entityStatus[e.id] = "fully-defined"; });
    points.forEach(function (p) { pointStatus[p.id] = "fully-defined"; });
    return { entityStatus: entityStatus, pointStatus: pointStatus };
  }

  var entityIds = new Set(entities.map(function (e) { return e.id; }));
  var pointIds = new Set(points.map(function (p) { return p.id; }));

  constraints.forEach(function (c) {
    if (!conflicts.has(c.id) && sketchStatus !== "conflicting") return;
    if (!conflicts.has(c.id) && sketchStatus === "conflicting" && conflicts.size) return;
    [c.entity, c.a, c.b, c.point].forEach(function (id) {
      if (!id) return;
      if (entityIds.has(id)) entityStatus[id] = "conflicting";
      if (pointIds.has(id)) pointStatus[id] = "conflicting";
    });
  });

  points.forEach(function (p) {
    if (pointStatus[p.id]) return;
    if (p.fixed) pointStatus[p.id] = "fully-defined";
  });

  var coincidentConstraints = constraints.filter(function (c) { return c.type === "coincident"; });
  var fixedConstraints = constraints.filter(function (c) { return c.type === "fixed"; });
  var constraintsByEntity = new Map();
  constraints.forEach(function (c) {
    if (c.entity) {
      var list = constraintsByEntity.get(c.entity);
      if (!list) { list = []; constraintsByEntity.set(c.entity, list); }
      list.push(c);
    }
  });
  var lineEntities = entities.filter(function (e) { return e.type === "line"; });

  var changed = true, guard = 0;
  while (changed && guard++ < 24) {
    changed = false;
    coincidentConstraints.forEach(function (c) {
      if (pointStatus[c.a] === "fully-defined" && pointStatus[c.b] !== "fully-defined" && pointStatus[c.b] !== "conflicting") {
        pointStatus[c.b] = "fully-defined"; changed = true;
      }
      if (pointStatus[c.b] === "fully-defined" && pointStatus[c.a] !== "fully-defined" && pointStatus[c.a] !== "conflicting") {
        pointStatus[c.a] = "fully-defined"; changed = true;
      }
    });
    fixedConstraints.forEach(function (c) {
      if (c.point && pointStatus[c.point] !== "conflicting") {
        if (pointStatus[c.point] !== "fully-defined") { pointStatus[c.point] = "fully-defined"; changed = true; }
      }
    });
    lineEntities.forEach(function (e) {
      var eConstraints = constraintsByEntity.get(e.id) || [];
      var hasH = eConstraints.some(function (c) { return c.type === "horizontal"; });
      var hasV = eConstraints.some(function (c) { return c.type === "vertical"; });
      var hasD = eConstraints.some(function (c) { return c.type === "distance" && !c.driven; });
      if (!(hasD && (hasH || hasV))) return;
      if (pointStatus[e.a] === "fully-defined" && pointStatus[e.b] !== "fully-defined" && pointStatus[e.b] !== "conflicting") {
        pointStatus[e.b] = "fully-defined"; changed = true;
      }
      if (pointStatus[e.b] === "fully-defined" && pointStatus[e.a] !== "fully-defined" && pointStatus[e.a] !== "conflicting") {
        pointStatus[e.a] = "fully-defined"; changed = true;
      }
    });
  }

  entities.forEach(function (e) {
    if (entityStatus[e.id]) return;
    if (e.type === "line") {
      entityStatus[e.id] = pointStatus[e.a] === "fully-defined" && pointStatus[e.b] === "fully-defined"
        ? "fully-defined" : "under-defined";
      return;
    }
    var centreId = e.c || e.center;
    var centreDefined = pointStatus[centreId] === "fully-defined";
    var eConstraints = constraintsByEntity.get(e.id) || [];
    var hasR = eConstraints.some(function (c) {
      return (c.type === "radius" || c.type === "diameter") && !c.driven;
    });
    entityStatus[e.id] = centreDefined && hasR ? "fully-defined" : "under-defined";
  });
  points.forEach(function (p) {
    if (!pointStatus[p.id]) pointStatus[p.id] = "under-defined";
  });
  return { entityStatus: entityStatus, pointStatus: pointStatus };
}

export function nextInferenceIndex(candidates, current) {
  var n = (candidates || []).length;
  if (n < 2) return 0;
  return ((current || 0) + 1) % n;
}

export function constraintAlreadyPresent(sketch, candidate) {
  return (sketch.constraints || []).some(function (old) {
    if (old.suppressed || old.type !== candidate.type) return false;
    if (candidate.entity && old.entity !== candidate.entity) return false;
    if (candidate.point && old.point !== candidate.point) return false;
    if (candidate.a && !(old.a === candidate.a && old.b === candidate.b || old.a === candidate.b && old.b === candidate.a)) return false;
    if (!candidate.a && !candidate.entity && !candidate.point) return false;
    return true;
  });
}

export { constraintTouches };

/* Hover-woken snap points (Fusion/SolidWorks style inference): a sketch point
   the pointer snaps to (end "e", midpoint "m", centre "c", origin "o") is
   remembered, up to four, newest last. With no stronger snap, the pointer
   then lines up horizontally or vertically with a woken point, which is how
   you start a line level with a corner you only hovered. No relation is
   added; it is a placement aid. */
var WAKE_KINDS = { e: 1, m: 1, c: 1, o: 1 };
var WAKE_MAX = 4;

function wakeKey(point) { return Math.round(point.u * 1e6) + ":" + Math.round(point.v * 1e6); }

export function wakeSnapPoint(woken, snap) {
  var list = (woken || []).slice();
  if (!snap || !WAKE_KINDS[snap.k] || !Number.isFinite(snap.u) || !Number.isFinite(snap.v)) return list;
  var key = wakeKey(snap);
  list = list.filter(function (p) { return wakeKey(p) !== key; });
  list.push({ u: snap.u, v: snap.v, k: snap.k });
  return list.slice(-WAKE_MAX);
}

/* Woken points still present among the current snap targets; a point whose
   geometry was deleted or moved stops guiding. */
export function liveWokenPoints(woken, targets) {
  var keys = new Set((targets || []).map(wakeKey));
  return (woken || []).filter(function (p) { return keys.has(wakeKey(p)); });
}

/* Line the point up with woken points. `lock` "h" keeps v (a horizontal line
   from its start), "v" keeps u; then only the free coordinate aligns. Returns
   {point, guides:[{from, to}]} or null; 8 px capture, nearest woken point per
   axis, and a point is never aligned with itself. */
export function inferWokenAlignment(point, woken, pxPerCm, lock) {
  if (!point || !woken || !woken.length) return null;
  var tol = 8 / (pxPerCm > 0 ? pxPerCm : 2);
  var best = { u: null, v: null };
  woken.forEach(function (p) {
    if (Math.abs(p.u - point.u) < 1e-9 && Math.abs(p.v - point.v) < 1e-9) return;
    var du = Math.abs(p.u - point.u), dv = Math.abs(p.v - point.v);
    if (lock !== "v" && du < tol && (!best.u || du < best.u.d)) best.u = { p: p, d: du };
    if (lock !== "h" && dv < tol && (!best.v || dv < best.v.d)) best.v = { p: p, d: dv };
  });
  if (best.u && best.v && best.u.p === best.v.p) {
    // the woken point itself is the stronger point snap's job
    if (best.u.d <= best.v.d) best.v = null; else best.u = null;
  }
  if (!best.u && !best.v) return null;
  var out = { u: best.u ? best.u.p.u : point.u, v: best.v ? best.v.p.v : point.v };
  var guides = [];
  if (best.u) guides.push({ from: { u: best.u.p.u, v: best.u.p.v }, to: out });
  if (best.v) guides.push({ from: { u: best.v.p.u, v: best.v.p.v }, to: out });
  return { point: out, guides: guides };
}
