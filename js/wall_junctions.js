/* Wall junction rules (split out of js/geometry.js; it shares the editor's
   state through live imports from ./geometry.js).

   Three things are kept apart here:
   - the FACE MEETING POINT (faceMeetShift): where a wall's face line meets the
     neighbour's face line, the mitre arithmetic. Every measurement uses it, so
     no stated length depends on how a corner is built (the clear length
     reads it through faceClearShift, which also stops at an arm standing on
     the measured side of a straight-through joint);
   - the JUNCTION RULE (junctionRole): at a two-arm corner, the same assembly
     wraps (mitre, seam hidden on the plan), different assemblies give the
     stronger wall the corner ("owner") and square the other against it
     ("butt"); a manual `w.join[end]` sets the pair;
   - the face shifts the drawn/built outline uses (faceShiftAt).
   No three, no DOM. */
import { S } from "./wall_context.js";
import {
  clampShift, cutLimit, jointContext, jointOpenings, straightThroughAt, tJoinStep, wallGeom, wallNodeGeom, wallOffset, wallOffsetVec, wallSolidAtNode, wallSolidTop,
} from "./geometry.js";
import { BUILTIN_WALL_TYPES, usesCoreFace, wallPhase } from "./wall_types.js";
import { normalizeWallKind } from "./wall_curves.js";
import { acceptJoint } from "./wall_joint_guard.js";
import { jointCuts } from "./wall_dependencies.js";

/* The face meeting point, for MEASURING: how far the face on `side` of a
   segment leaving `nodeId` in direction (ux,uz) starts after the node, as the
   mitre of the two face lines. A manual join never moves it (it changes what
   is built, not where a visible face ends). */
export function faceMeetShift(nodeId, ux, uz, side, except, myHalf, atHeight, context) {
  if (!side) return 0;
  context ||= jointContext([nodeId]);
  if (straightThroughAt(nodeId, ux, uz, except, atHeight, context)) return 0;
  return meetLines(nodeId, ux, uz, side, except, myHalf || 0, atHeight, context, "wrap");
}

/* The face meeting point for the CLEAR LENGTH (wallCuts, pendingCuts): the
   tape stops where the visible face stops. That is faceMeetShift everywhere
   except at a straight-through joint, where the face runs on unless another
   arm stands on the MEASURED side: then the face stops at that arm's near face
   line (oblique arms included; of several, the one reaching furthest along the
   face wins). An arm on the far side, or none, leaves the cut at 0, so adding
   a wall beyond a node never changes the reading of a face it does not touch.
   The sheet's dimension chains keep faceMeetShift (context.measure), where a
   through-run must stay one continuous line. */
export function faceClearShift(nodeId, ux, uz, side, except, myHalf, atHeight, context) {
  if (!side) return 0;
  context ||= jointContext([nodeId]);
  var mode = straightThroughAt(nodeId, ux, uz, except, atHeight, context) ? "clear" : "wrap";
  return meetLines(nodeId, ux, uz, side, except, myHalf || 0, atHeight, context, mode, true);
}

/* How far the face on `side` of a segment leaving `nodeId` in direction
   (ux,uz) starts AFTER the node (positive) or BEFORE it (negative) in the
   OUTLINE, given the other walls standing at that corner. Half the
   neighbour's thickness, divided by sin of the angle between them (a shallow
   joint eats more), signed by whether the neighbour leans toward that face or
   away from it. Walls running straight on (a split wall) are not corners and
   are skipped. At a two-arm corner the junction rule picks the face line
   (junctionRole); with three or more arms each face meets the wall next to
   it (nextArm). */
export function faceShiftAt(nodeId, ux, uz, side, except, myHalf, atHeight, context, checkedEnd=false) {
  if (!side) return 0;
  context ||= jointContext([nodeId]);
  const end = !checkedEnd && (bevelEnd(except, nodeId, atHeight, context) || branchEnd(except,nodeId,atHeight,context));
  if (end?.[side]) {
    const g = wallGeom(except), p = except.a === nodeId ? g.a : g.b;
    return (end[side].x - p.x) * ux + (end[side].z - p.z) * uz;
  }
  if (context.measure) return faceMeetShift(nodeId, ux, uz, side, except, myHalf, atHeight, context);
  var hm = myHalf || 0,
    role = except ? junctionRole(except, nodeId, atHeight, context) : null;
  if (role) return meetLines(nodeId, ux, uz, side, except, hm, atHeight, context, role);
  /* Both walls' lines used to pass through the shared node, so the joint was
     decided by thicknesses and the angle alone. With location lines they no
     longer do, and every intersection below picks up ONE extra term: the
     lateral gap between the two lines, seen along the neighbour's direction.
     At `loc: "center"` this is 0 and the arithmetic is bit-identical. */
  var vMe = wallOffsetVec(except),
    manualJoin = manualJoinAt(except, nodeId);
  if (manualJoin === "through") {
    var throughExtension = 0;
    (context.arms.get(nodeId) || []).forEach(function (ow) {
      if (ow === except || !wallSolidAtNode(ow, nodeId, atHeight, context)) return;
      var other = ow.a === nodeId ? ow.b : ow.b === nodeId ? ow.a : null;
      if (other == null || !S.nodes[nodeId] || !S.nodes[other]) return;
      var tp = S.nodes[nodeId], tq = S.nodes[other], tdx = tq.x - tp.x, tdz = tq.z - tp.z,
        tl = Math.hypot(tdx, tdz);
      if (tl < 1) return;
      tdx /= tl; tdz /= tl;
      var crossAbs = Math.abs(ux * tdz - uz * tdx);
      if (crossAbs < 0.08) return;
      throughExtension = Math.max(
        throughExtension,
        ((ow.thickness || 0) / 2 + Math.abs(lineGap(vMe, ow, tdx, tdz))) / crossAbs,
      );
    });
    return -throughExtension;
  }
  /* A manual butt join gives this wall a square end at the nearest face of
     the adjoining wall. Both of this wall's faces receive the same shift, so
     the cut stays perpendicular instead of becoming a mitre. */
  if (manualJoin === "butt") {
    var butt = null;
    (context.arms.get(nodeId) || []).forEach(function (ow) {
      if (ow === except || !wallSolidAtNode(ow, nodeId, atHeight, context)) return;
      var other = ow.a === nodeId ? ow.b : ow.b === nodeId ? ow.a : null;
      if (other == null || !S.nodes[nodeId] || !S.nodes[other]) return;
      var bp = S.nodes[nodeId], bq = S.nodes[other], bdx = bq.x - bp.x, bdz = bq.z - bp.z,
        bl = Math.hypot(bdx, bdz);
      if (bl < 1) return;
      bdx /= bl; bdz /= bl;
      var crossAbs = Math.abs(ux * bdz - uz * bdx);
      if (crossAbs < 0.08) return;
      var bgap = lineGap(vMe, ow, bdx, bdz),
        shift = Math.min(
          Math.abs(bgap - (ow.thickness || 0) / 2),
          Math.abs(bgap + (ow.thickness || 0) / 2),
        ) / crossAbs;
      if (butt == null || shift < butt) butt = shift;
    });
    return butt || 0;
  }
  /* A branch meeting a straight-through run is a T, not two separate mitred
     elbows.  Keep the through wall square at the shared centre node and let
     the branch butt into its outside face.  Without this ownership rule each
     half of the through wall chased a different face of the branch, producing
     the long triangular spike visible at the left side of a T-junction. */
  if (manualJoin !== "miter" && manualJoin !== "mitre" && straightThroughAt(nodeId, ux, uz, except, atHeight, context)) return 0;
  function meet(turn) {
    var next = nextArm(nodeId, ux, uz, turn, except, atHeight, context);
    return { next: next, shift: meetLines(nodeId, ux, uz, turn, except, hm, atHeight, context, "wrap", false, next) };
  }
  var own = meet(side);
  if (!own.next || !(hm > 0)) return own.shift;
  // both faces in one fixed order, so that they agree on the cut
  var plus = side > 0 ? own.shift : meet(1).shift, minus = side > 0 ? meet(-1).shift : own.shift,
    ends = reachStop(nodeId, ux, uz, except, hm, atHeight, context, plus, minus);
  return side > 0 ? ends.plus : ends.minus;
}
/* Where the walls behind a thick arm lean away from it, its two faces can run
   past the corner those walls make with each other, and its end would lie over
   them. The end then turns about its farther face until it passes through
   that corner; the gap left beside it is filled by the corner's patch
   (js/wall_cores.js). */
function reachStop(nodeId, ux, uz, except, hm, atHeight, context, plus, minus) {
  var vMe = wallOffsetVec(except);
  (context.arms.get(nodeId) || []).forEach(function (ow) {
    if (sameWall(ow, except) || !wallSolidAtNode(ow, nodeId, atHeight, context)) return;
    var d = armDir(ow, nodeId), ho = (ow.thickness || 0) / 2, v = wallOffsetVec(ow);
    if (!d) return;
    [1, -1].forEach(function (s) {
      var beside = nextArm(nodeId, d.x, d.z, s, ow, atHeight, context);
      if (!beside || sameWall(beside, except)) return;
      var t = straightThroughAt(nodeId, d.x, d.z, ow, atHeight, context) ? 0
          : meetLines(nodeId, d.x, d.z, s, ow, ho, atHeight, context, "wrap", false, beside),
        x = d.x * t - d.z * s * ho + v.x - vMe.x,
        z = d.z * t + d.x * s * ho + v.z - vMe.z,
        across = z * ux - x * uz,
        over = x * ux + z * uz - (plus * (hm + across) + minus * (hm - across)) / (2 * hm);
      if (Math.abs(across) >= hm - 0.01 || over <= 0.01) return;
      if (across > -0.01) plus += over * 2 * hm / (hm + across);
      else minus += over * 2 * hm / (hm - across);
    });
  });
  return { plus: plus, minus: minus };
}
// The 3D builder joins with a copy of a wall it has cut lower: compare ids.
function sameWall(a, b) {
  return a === b || !!a && !!b && a.id != null && String(a.id) === String(b.id);
}
/* Where three or more walls meet, a face meets only the wall next to it: the
   first one met turning from (ux,uz) toward this face. A wall on the far side
   of the corner must not cut it. Null leaves the choice to meetLines: fewer
   than three walls, or a next wall lying along this one. */
function nextArm(nodeId, ux, uz, side, except, atHeight, context) {
  var best = null, turn = Infinity, count = 0;
  (context.arms.get(nodeId) || []).forEach(function (ow) {
    if (sameWall(ow, except) || !wallSolidAtNode(ow, nodeId, atHeight, context)) return;
    var d = armDir(ow, nodeId);
    if (!d) return;
    count++;
    var a = Math.atan2((ux * d.z - uz * d.x) * side, ux * d.x + uz * d.z);
    if (a < 0) a += Math.PI * 2;
    if (a < turn) { turn = a; best = ow; }
  });
  return count > 1 && Math.abs(Math.sin(turn)) >= 0.08 ? best : null;
}
/* Where this face line meets the neighbours' face lines. `mode` picks which of
   each neighbour's two face lines: "wrap" is the mitre (the far line on the
   convex side, the near one on the concave side), "owner" runs both faces to
   the far line, "butt" stops both on the near line; "clear" (a straight-through
   joint, see faceClearShift) is "wrap" for the arms on the measured side only. */
function meetLines(nodeId, ux, uz, side, except, hm, atHeight, context, mode, measuring, only) {
  var nx = -uz * side,
    nz = ux * side,
    best = null,
    vMe = wallOffsetVec(except);
  (context.arms.get(nodeId) || []).forEach(function (ow) {
    if (sameWall(ow, except) || only && !sameWall(ow, only) || !wallSolidAtNode(ow, nodeId, atHeight, context)) return;
    var o = ow.a === nodeId ? ow.b : ow.b === nodeId ? ow.a : null;
    if (o == null) return;
    var p = S.nodes[nodeId],
      q = S.nodes[o];
    if (!p || !q) return;
    var dx = q.x - p.x,
      dz = q.z - p.z,
      L = Math.hypot(dx, dz) || 1;
    dx /= L;
    dz /= L;
    var cross = ux * dz - uz * dx;
    if (Math.abs(cross) < 0.08) return; // in line with us: a split wall, not a corner
    /* Where our face line meets the neighbour's. Both of the neighbour's face
       lines are candidates; the corner picks the far one on the convex side
       (the face runs PAST the node) and the near one on the concave side (it
       stops short). At a right angle the cos term drops out and this is the
       old +/- half-a-thickness; the difference is entirely the oblique case,
       where the shift also depends on OUR half-thickness. */
    var ho = (ow.thickness || 0) / 2,
      core = measuring && usesCoreFace(ow),
      datum = core ? -wallOffset(ow) * (ow.a === nodeId ? 1 : -1) : 0,
      cos = ux * dx + uz * dz,
      gap = lineGap(vMe, ow, dx, dz),
      t1 = (gap - (core && datum > 0 ? datum : ho) + hm * side * cos) / cross,
      t2 = (gap - (core && datum < 0 ? datum : -ho) + hm * side * cos) / cross,
      concave = dx * nx + dz * nz > 0;
    if (mode === "clear" && !concave) return;
    var far = mode === "owner" || (mode === "wrap" && !concave),
      shift = far ? Math.min(t1, t2) : Math.max(t1, t2);
    if (best === null || shift > best) best = shift;
  });
  return best || 0;
}
/* (neighbour's line - mine) x (neighbour's direction): how far apart the two
   walls' own lines run at the shared node, in the units the intersections
   above are solved in. Zero unless a location line is in play. */
function lineGap(vMe, ow, dx, dz) {
  var vo = wallOffsetVec(ow);
  if (!vo.x && !vo.z && !vMe.x && !vMe.z) return 0;
  return (vo.x - vMe.x) * dz - (vo.z - vMe.z) * dx;
}

function manualJoinAt(w, nodeId) {
  var end = w && w.a === nodeId ? "a" : w && w.b === nodeId ? "b" : null;
  return end && w.join ? w.join[end] : null;
}
// a manual join value as the role it claims for its own wall
function manualRole(w, nodeId) {
  var m = manualJoinAt(w, nodeId);
  return m === "miter" || m === "mitre" ? "wrap" : m === "through" ? "owner" : m === "butt" ? "butt" : null;
}

/* The role of `w` at `nodeId`: "wrap" | "owner" | "butt" at a corner of
   exactly two solid straight arms at an angle; null everywhere else (a free
   end, a split wall, a T or crossing, a curved arm), where the old rule
   stands. Decided once per node for both arms, so the pair always agrees. */
export function junctionRole(w, nodeId, atHeight, context) {
  if (!w || (w.a !== nodeId && w.b !== nodeId)) return null;
  context ||= jointContext([nodeId]);
  var roles = cornerRoles(nodeId, atHeight, context);
  if (!roles) return null;
  if (!roles.has(w)) w = [...roles.keys()].find(function (ow) { return sameWall(ow, w); });
  return roles.get(w) || null;
}
function cornerRoles(nodeId, atHeight, context) {
  var cache = context.roles || (context.roles = new Map()),
    key = nodeId + "|" + (atHeight == null ? "" : atHeight);
  if (!cache.has(key)) cache.set(key, resolveCorner(nodeId, atHeight, context));
  return cache.get(key);
}

/* At a bevel the two cuts compete for the SAME short piece. Resolve the
   whole pair before limiting any single face. The two incident walls read
   the very same points, ordered by side looking away from the node. */
export function bevelEnd(w, node, height, context) {
  if (context.historic || !w || w.a !== node && w.b !== node) return null;
  if (!(context.arms.get(node)?.length>=2)) return null;
  const end = proposedEnd(jointCuts(context,height,node).bevels,w,node);
  if (context.runsOnly && !end?.run) return null;
  return end && (end.proven || acceptJoint(w,node,height,context)) ? end : null;
}

function bridgeEnd(w, node, height, context) {
  const roles = cornerRoles(node, height, context);
  if (!roles) return null;
  if (roles.bridgeEnds!==undefined) return roles.bridgeEnds?.get(w) ||
    roles.bridgeEnds?.get([...roles.keys()].find(a=>sameWall(a,w))) || null;
  const arms = [...roles.keys()];
  if (!arms.some(arm => sameWall(arm, w))) return null;
  const cache = context.bevels ||= new Map();
  let level = cache.get(height);
  if (!level) cache.set(height, level = new Map());
  let solution = null;
  for (const k of arms) {
    if (!level.has(k)) level.set(k, solveBevel(k, height, context));
    const candidate = level.get(k);
    if (candidate && (!solution || candidate.length < solution.length ||
        candidate.length===solution.length && compareIds(k.id,solution.bridge.id)<0)) solution = candidate;
  }
  if (!solution) {
    roles.bridgeEnds=null;
    return null;
  }
  const { bridge, walls, ends, proven } = solution, points = ends.get(node);
  roles.bridgeEnds=new Map();
  for (const arm of arms) {
    const middle=arm===bridge, sign=middle ? 1 : -1;
    roles.bridgeEnds.set(arm,{1:points[sign],[-1]:points[-sign],bridge:middle,walls,proven});
  }
  return roles.bridgeEnds.get(w) || roles.bridgeEnds.get(arms.find(a=>sameWall(a,w)));
}

function proposedEnd(table,w,node) {
  const ends=table.get(node);
  if (!ends) return null;
  return ends.get(w) || ends.get([...ends.keys()].find(arm=>sameWall(arm,w))) || null;
}

// Start at actual corners, never at arbitrary seams. A through piece only
// needs its continuation when it cannot carry the requested cut itself.
// Index both directions once, before asking the guard about any one wall.
export function solveJointCuts(context,height,record,bevels) {
  const paths=new Map(), candidates=new Set(), requests=new Map();
  const other=(w,n)=>w.a===n ? w.b:w.a;
  for (const [n,arms] of context.arms) {
    if (arms.length<2 || !S.nodes[n]) continue;
    const roles=cornerRoles(n,height,context);
    // A sub-centimetre split can carry a run cut even though it has
    // no armDir and cannot be a bridge. Keep the run's original test.
    const incident=arms.length===2 && roles ? arms : arms.filter(a=>wallSolidAtNode(a,n,height,context));
    if (!roles && incident.length!==2) continue;
    for (const piece of roles ? roles.keys() : incident) {
      const next=other(piece,n);
      if (context.arms.get(next)?.length>=3) candidates.add(next);
      const bridge=bridgeEnd(piece,n,height,context);
      if (bridge) {
        record(piece,n,bridge);
        continue;
      }
      if (incident.length!==2 || context.arms.get(next)?.length<2) continue;
      const mate=incident.find(a=>a!==piece), d=mate && armDir(mate,n);
      if (!d) continue;
      const g=wallGeom(piece), sign=piece.a===n ? 1:-1, ux=g.ux*sign, uz=g.uz*sign;
      if (Math.abs(ux*d.z-uz*d.x)<.08 || isArc(mate) || cornerPair(piece,mate,n)[0]!=="wrap") continue;
      const shift=s=>meetLines(n,ux,uz,s,piece,piece.thickness/2,height,context,"wrap");
      const extent=Math.max(Math.abs(shift(1)),Math.abs(shift(-1)));
      if (extent<=cutLimit(g)) continue;
      if (!requests.has(n)) requests.set(n,new Map());
      requests.get(n).set(piece,{mate,d,shift,extent});
      const path=[];
      let w=piece, from=n;
      while (w) {
        const to=other(w,from), length=wallGeom(w).L;
        path.push({w,from,to,length});
        const opposite=paths.get(w);
        if (opposite) {
          // The two cuts share material. Join their paths at the first
          // common piece, keeping a single station for each seam.
          path.push(...opposite.slice(0,opposite.findIndex(e=>e.w===w)).reverse()
            .map(e=>({...e,from:e.to,to:e.from})));
          break;
        }
        if (extent<=cutLimit({L:length})) break;
        const next=continuation(w,to);
        if (!next || continuation(next,to)!==w) break;
        from=to;
        w=next;
      }
      if (path.length>1) for (const e of path) paths.set(e.w,path);
    }
  }
  for (const path of new Set(paths.values())) {
    // Canonical direction fixes the order of floating point sums.
    if (compareIds(path[0].w.id,path.at(-1).w.id)>0) {
      path.reverse();
      for (const e of path) [e.from,e.to]=[e.to,e.from];
    }
    const seams=runProfile(path,height,context,requests);
    if (!seams) continue;
    for (const [n,entries] of seams) for (const [w,cut] of entries) {
      record(w,n,cut.seam);
      if (cut.tip) {
        const turn=other(w,n);
        record(w,turn,cut.tip);
        record(cut.mate,turn,cut.turn);
      }
    }
  }
  for (const n of candidates) for (const arm of context.arms.get(n)) {
    const end=solveBranch(arm,n,height,context,bevels);
    if (end) record(arm,n,end,true);
  }
  // Use coincident face lines, not the much wider T classification
  // tolerance. Stop at a material change, a void or an ambiguous seam.
  function continuation(piece,n) {
    const incident=context.arms.get(n);
    if (!incident || incident.length<2) return null;
    const p=S.nodes[n], q=S.nodes[other(piece,n)];
    if (!p || !q || manualRole(piece,n)) return null;
    const dx=q.x-p.x, dz=q.z-p.z, length=Math.hypot(dx,dz);
    if (length<1e-6) return null;
    let found;
    for (const arm of incident) {
      if (arm===piece || arm.thickness!==piece.thickness || arm.height!==piece.height) continue;
      const r=S.nodes[other(arm,n)];
      if (!r || dx*(r.x-p.x)+dz*(r.z-p.z)>=-1e-6*length ||
          Math.abs(dx*(r.z-p.z)-dz*(r.x-p.x))>=1e-7*length) continue;
      if (manualRole(arm,n) || !wallSolidAtNode(piece,n,height,context) ||
          !wallSolidAtNode(arm,n,height,context) || isArc(arm) || isArc(piece) ||
          !sameAssembly(piece,arm,n,true)) continue;
      const origin=w=>w.a===n ? wallGeom(w).a : wallGeom(w).b;
      if (distBetween(origin(piece),origin(arm))>1e-7) continue;
      if (found) return null;
      found=arm;
    }
    return found;
  }
}

// A corner can reach past several splits. Compute the two requested
// cuts first, then intersect their station bounds at every seam. Keep
// 2 mm of each piece on each face, the same margin as cutLimit.
function runProfile(path,height,context,requests) {
  const first=path[0], last=path.at(-1), h=first.w.thickness/2;
  const length=path.reduce((sum,e)=>sum+e.length,0);
  const walls=path.map(e=>e.w);
  function corner(piece,n) {
    const request=requests.get(n)?.get(piece);
    if (!request || request.extent>cutLimit({L:length})) return null;
    const {mate,d,shift}=request;
    const mg=wallGeom(mate), start=mate.a===n ? mg.a : mg.b, mh=mate.thickness/2;
    const tip={walls,run:true,path}, turn={walls,run:true,path};
    for (const s of [1,-1]) {
      const t=meetLines(n,d.x,d.z,s,mate,mh,height,context,"wrap");
      if (Math.abs(t)>cutLimit(mg)) return null;
      tip[-s]=turn[s]={x:start.x+d.x*t-d.z*s*mh,z:start.z+d.z*t+d.x*s*mh};
    }
    walls.push(mate);
    return {tip,turn,mate,shift};
  }
  const a=corner(first.w,first.from), b=corner(last.w,last.to);
  if (!a && !b) return null;
  const cuts=new Map();
  let station=0;
  for (let i=1;i<path.length;i++) {
    const prev=path[i-1], next=path[i], n=next.from;
    station+=prev.length;
    const g=wallGeom(next.w), sign=next.w.a===n ? 1:-1;
    const origin=sign>0 ? g.a:g.b, ux=g.ux*sign, uz=g.uz*sign;
    const forward={walls,run:true,path}, reverse={walls,run:true,path};
    for (const s of [1,-1]) {
      const lo=a ? a.shift(s)+.2*i : -Infinity;
      const hi=b ? length-b.shift(-s)-.2*(path.length-i) : Infinity;
      if (lo>hi+1e-8) return null;
      const move=Math.max(lo,Math.min(hi,station))-station;
      forward[s]=reverse[-s]={x:origin.x+ux*move-uz*s*h,z:origin.z+uz*move+ux*s*h};
    }
    cuts.set(n,new Map([[prev.w,{seam:reverse,...(i===1 && a)}],
                        [next.w,{seam:forward,...(i===path.length-1 && b)}]]));
  }
  return cuts;
}

function solveBevel(k, height, context) {
  // A one-wall query initially indexed just its two nodes. Extend it only
  // for a second turn, and stay in the same phase / preview wall pool.
  if (!context.arms.has(k.a) || !context.arms.has(k.b))
    context = context.full ||= jointContext(null, context.walls);
  const a = cornerRoles(k.a, height, context), b = cornerRoles(k.b, height, context);
  if (!a?.has(k) || !b?.has(k)) return null;
  const left = [...a.keys()].find(w => w !== k), right = [...b.keys()].find(w => w !== k);
  if (left === right || !(k.thickness > 0 && left.thickness > 0 && right.thickness > 0)) return null;
  const g = wallGeom(k), lim = cutLimit(g);
  function cut(node, sign, side, role) {
    return meetLines(node, g.ux*sign, g.uz*sign, side*sign, k, k.thickness/2, height, context, role);
  }
  const sides = [1,-1];
  // An owner can eat the bridge even while the visible mitres still fit.
  // Conversely an owner's footprint can hide a reversed measured face.
  function exhausted(side, wrap) {
    const u = cut(k.a, 1, side, wrap ? "wrap" : a.get(k));
    const v = cut(k.b, -1, side, wrap ? "wrap" : b.get(k));
    return u > lim || v > lim || u + v >= g.L;
  }
  const wraps=a.get(k)==="wrap" && b.get(k)==="wrap";
  if (!sides.some(s => exhausted(s, false) || !wraps && exhausted(s, true))) return null;

  // Orient the two adjoining axes outwards. Each face is a line with a
  // station measured from the shared end, including any location offset.
  function arm(w, node, sign, roles) {
    const geom = wallGeom(w), p = w.a === node ? geom.a : geom.b, d = armDir(w, node);
    const h = w.thickness/2, limit = cutLimit(geom);
    const face = {};
    for (const s of sides) {
      const side = -sign*s;
      const at = t => ({ x:p.x + d.x*t - d.z*side*h, z:p.z + d.z*t + d.x*side*h });
      const shift = mode => meetLines(node, d.x, d.z, side, w, h, height, context, mode);
      const raw = shift("wrap"), owner = roles.get(w) === "owner" ? shift("owner") : raw;
      const point=at(clampShift(raw,limit));
      face[s] = { at, raw, point, cap:raw===owner ? point : at(clampShift(owner, limit)),
        clipped:Math.abs(owner) > limit && roles.get(w) === "owner" };
    }
    return { d, face, limit };
  }
  const u = arm(left,k.a,1,a), v = arm(right,k.b,-1,b);
  const cross = (p,q) => p.x*q.z - p.z*q.x;
  const sub = (p,q) => ({x:p.x-q.x,z:p.z-q.z});
  function intersect(arm, s, p, d) {
    const line = arm.face[s], det = cross(arm.d,d);
    if (Math.abs(det) < 1e-9) return null;
    const t = cross(sub(p,line.at(0)),d)/det;
    return Math.abs(t) <= arm.limit ? line.at(t) : null;
  }
  // If the spanning owner's far tip was limited, the outside line is its
  // actual end cut. Stop that line at the opposite arm's outside face.
  for (const [owner,other] of [[u,v],[v,u]]) for (const s of sides) {
    const face = owner.face[s], far = owner.face[-s];
    if (!far.clipped || distBetween(face.cap,face.point) > 1e-6) continue;
    const d = sub(far.cap,face.cap), tip = intersect(other,s,face.cap,d);
    if (tip && distBetween(tip,face.cap) < distBetween(far.cap,face.cap) &&
        distBetween(tip,far.cap) < distBetween(far.cap,face.cap)) other.face[s].point = tip;
  }
  const start = {}, end = {};
  const oppositeTurns = cross(u.d,{x:g.ux,z:g.uz}) * cross(v.d,{x:g.ux,z:g.uz}) < 0;
  for (const s of sides) {
    let p = u.face[s].point, q = v.face[s].point;
    // Once the face runs backwards it no longer borders the solid. The
    // adjoining face lines meet directly and the bridge becomes a triangle.
    if ((q.x-p.x)*g.ux + (q.z-p.z)*g.uz <= 1e-8) {
      // In a reverse bend (a jog between parallel runs, for example)
      // the arms need not intersect at all. Section them at the two
      // nodes, normal to their mean bearing, so the cuts cannot cross.
      if (oppositeTurns) {
        const run = sub(v.d,u.d), normal = {x:-run.z,z:run.x};
        for (const side of sides) {
          start[side] = intersect(u,side,g.a,normal);
          end[-side] = intersect(v,side,g.b,normal);
          if (!start[side] || !end[-side]) return null;
        }
        // When both arms span a narrow jog, a normal section can
        // project beyond the bridge on the wider side. Cut each arm
        // on its near bridge face instead, keeping the entire taper
        // between the two face lines. Never rescue a folded section.
        const axis={x:g.ux,z:g.uz}, half=k.thickness/2;
        const beyond=p=>Math.abs(cross(axis,sub(p,g.a)))>half+1e-8;
        if (a.get(left)==="owner" && b.get(right)==="owner" &&
            sides.some(s=>beyond(start[s]) || beyond(end[s])) &&
            validBridge(start[1],end[-1],end[1],start[-1])) {
          for (const [arm,points] of [[u,start],[v,end]]) {
            const h=Math.sign(cross(axis,arm.d))*half;
            const near={x:g.a.x-axis.z*h,z:g.a.z+axis.x*h};
            for (const side of sides) {
              const p=intersect(arm,side,near,axis);
              if (!p) return null;
              points[arm===u ? side:-side]=p;
            }
          }
        }
        break;
      }
      const apex = intersect(u,s,v.face[s].at(0),v.d);
      if (!apex || distBetween(apex,v.face[s].at(0)) > v.limit) return null;
      p = q = apex;
    }
    start[s] = p;
    end[-s] = q;
  }
  // Reject the shared solution before *any* of the three walls adopts it.
  // A consumed face contributes the same apex twice to the four slots.
  if (!validBridge(start[1],end[-1],end[1],start[-1])) return null;
  // Cheap containment proof for an isolated, folded pair of mitres.
  // With unclipped wrap cuts and an overall turn <= 90 degrees, the
  // outside perimeter is unchanged. Each old inside tip lies on the
  // other arm or inside it. Replacing the two crossing seams by their
  // common apex partitions that same union into three convex pieces.
  // Every interpolated layer is therefore contained. A further arm,
  // shifted axis or clipped tip needs the full polygon comparison.
  const free=(w,n)=>context.arms.get(w.a===n ? w.b:w.a)?.length===1;
  const proven=!oppositeTurns && u.d.x*v.d.x+u.d.z*v.d.z<=1e-10 &&
    (start[1]===end[-1] || start[-1]===end[1]) &&
    wraps && ![left,k,right].some(w=>jointOpenings(context,w.id).length) &&
    k.thickness===left.thickness && k.thickness===right.thickness &&
    !wallOffset(k) && !wallOffset(left) && !wallOffset(right) &&
    context.arms.get(k.a).length===2 && context.arms.get(k.b).length===2 &&
    free(left,k.a) && free(right,k.b) &&
    Math.abs(u.face[1].raw)<=Math.min(lim,u.limit) &&
    Math.abs(v.face[1].raw)<=Math.min(lim,v.limit);
  return { bridge:k, walls:[left,k,right], length:g.L, proven, ends:new Map([[k.a,start],[k.b,end]]) };
}

function validBridge(a,b,c,d) {
  const turn = (p,q,r) => (q.x-p.x)*(r.z-p.z)-(q.z-p.z)*(r.x-p.x);
  // Outlines run clockwise in x,z. Work relative to a vertex to avoid
  // subtracting two large world-coordinate areas.
  if (!(turn(a,b,c)+turn(a,c,d) < -1e-8)) return false;
  if (a===b || c===d) return true;
  function separate(p,q,r,s) {
    const u=turn(p,q,r), v=turn(p,q,s);
    return u>1e-8 && v>1e-8 || u< -1e-8 && v< -1e-8;
  }
  // Each non-adjacent pair needs a separating line. Include endpoint
  // touches and collinear foldbacks in the rejected cases.
  return (separate(a,b,c,d) || separate(c,d,a,b)) &&
    (separate(b,c,d,a) || separate(d,a,b,c));
}

function distBetween(p,q) {
  return Math.hypot(q.x-p.x,q.z-p.z);
}

/* The near face of a through-run is finite. Where a branch misses it,
   continue along the exposed edge of the next piece, retaining each turn
   inside the branch. Coordinates and side signs look OUT from the T, as
   in bevelEnd. A fitting end takes the original path without re-rounding. */
export function branchEnd(w, node, height, context) {
  if (context.historic || context.runsOnly || !(w?.thickness > 0) || (context.arms.get(node)?.length || 0) < 3 || manualRole(w,node)) return null;
  const end=proposedEnd(jointCuts(context,height,node).branches,w,node);
  return end && acceptJoint(w,node,height,context) ? end : null;
}

function solveBranch(w, node, height, context, bevels) {
  if (!(w.thickness>0) || manualRole(w,node)) return null;
  const u = armDir(w,node);
  if (!u || isArc(w)) return null;
  const g = wallGeom(w), origin = w.a === node ? g.a : g.b, h = w.thickness/2;
  const cross = (a,b) => a.x*b.z-a.z*b.x;
  const offset = p => u.x*(p.z-origin.z)-u.z*(p.x-origin.x);
  const along = p => (p.x-origin.x)*u.x + (p.z-origin.z)*u.z;
  const result = { bends:[], walls:[] };
  const arms = context.arms.get(node).filter(arm=>!sameWall(w,arm) && wallSolidAtNode(arm,node,height,context));
  const dirs = arms.map(arm=>armDir(arm,node));
  // Test for a through pair among the OTHER arms. At a shallow angle
  // the usual straightness tolerance can count the branch itself.
  if (dirs.some(d=>d && Math.abs(cross(d,u))<1e-9 && d.x*u.x+d.z*u.z<0)) return null;
  for (const [i,run] of arms.entries()) {
    const d = dirs[i];
    if (!d || isArc(run) || Math.abs(cross(d,u))<1e-9 ||
        !dirs.some(v=>v && Math.abs(cross(d,v))<.08 && d.x*v.x+d.z*v.z<-.996)) continue;
    const turn = run.a === node ? run.b : run.a;
    let full = context.arms.has(turn) ? context : context.full ||= jointContext(null,context.walls);
    const roles = cornerRoles(turn,height,full);
    if (!roles?.has(run)) continue;
    const k = [...roles.keys()].find(arm => arm !== run);
    const far = k.a === turn ? k.b : k.a;
    if (!full.arms.has(far)) full = context.full ||= jointContext(null,context.walls);
    const other = cornerRoles(far,height,full);
    if (!other?.has(k)) continue;
    const last = [...other.keys()].find(arm => arm !== k);
    // For a longer bevel the two ordinary mitres still fit. For a short
    // one the shared solution can have an outside edge off the axis line.
    const side = Math.sign(cross(d,u)), toward = -side;
    function tipAt(id, s) {
      const end = proposedEnd(bevels,k,id);
      if (end) return end[s];
      const kg = wallGeom(k), p = k.a === id ? kg.a : kg.b, v = armDir(k,id);
      const t = faceMeetShift(id,v.x,v.z,s,k,k.thickness/2,height,full);
      return {x:p.x+v.x*t-v.z*s*k.thickness/2,z:p.z+v.z*t+v.x*s*k.thickness/2};
    }
    const tip = tipAt(turn,side), start = toward*offset(tip);
    if (start >= h-1e-8) continue;
    const end = tipAt(far,-side), finish = toward*offset(end);
    if (finish <= start+1e-8) continue;
    const path = [tip,end];
    if (finish < h-1e-8) {
      const v = armDir(last,far), length = wallGeom(last).L;
      path.push({x:end.x+v.x*length,z:end.z+v.z*length});
    }
    function hit(y) {
      for (let i=1;i<path.length;i++) {
        const p=path[i-1], q=path[i], lo=toward*offset(p), hi=toward*offset(q);
        if (hi < y-1e-8 || hi <= lo) continue;
        const t = (y-lo)/(hi-lo);
        return {x:p.x+t*(q.x-p.x),z:p.z+t*(q.z-p.z)};
      }
    }
    const outer = hit(h), inner = start < -h ? hit(-h) : null;
    if (!outer || start < -h && !inner || [outer,inner].some(p => p && Math.abs(along(p)) > cutLimit(g))) continue;
    if (result[toward] || inner && result[-toward]) return null;
    result[toward] = outer;
    if (inner) result[-toward] = inner;
    else if (Math.abs(cross(d,u))<.08) {
      const t = (-h-start)/Math.abs(cross(d,u));
      result[-toward] = {x:tip.x+t*d.x,z:tip.z+t*d.z};
    }
    for (const p of [tip,end]) if (Math.abs(offset(p)) < h-1e-8) result.bends.push(p);
    result.walls.push(run,k,last);
  }
  if (!result.walls.length) return null;
  result.bends.sort((a,b) => offset(a)-offset(b));
  // Compute the local step on the original through faces, before a
  // remote tip changes either face station. Both vertices have offset
  // zero. Their order follows the outgoing arm, even at the b end.
  const atA = w.a === node;
  const step = tJoinStep(w,atA ? "a" : "b",height,{...context,historic:true});
  if (step) {
    let i = result.bends.findIndex(p=>offset(p)>0);
    if (i<0) i=result.bends.length;
    const joints = [step.minusJoint,step.plusJoint];
    result.bends.splice(i,0,...(atA ? joints : joints.reverse()));
  }
  return result;
}

function resolveCorner(nodeId, atHeight, context) {
  var arms = [];
  (context.arms.get(nodeId) || []).forEach(function (ow) {
    if (!wallSolidAtNode(ow, nodeId, atHeight, context)) return;
    var d = armDir(ow, nodeId);
    if (d) arms.push({ wall: ow, d: d });
  });
  if (arms.length !== 2) return null;
  var w0 = arms[0].wall, w1 = arms[1].wall;
  if (w0 === w1 || isArc(w0) || isArc(w1)) return null;
  if (Math.abs(arms[0].d.x * arms[1].d.z - arms[0].d.z * arms[1].d.x) < 0.08) return null; // in line: R1
  var pair = cornerPair(w0, w1, nodeId), out = new Map();
  out.set(w0, pair[0]);
  out.set(w1, pair[1]);
  return out;
}
/* [role of w0, role of w1]. A manual value on one wall sets the pair; two
   conflicting manual values: the wall the automatic rule would favour keeps
   its own. Otherwise the same assembly wraps and different ones are ranked. */
function cornerPair(w0, w1, nodeId) {
  var m0 = manualRole(w0, nodeId), m1 = manualRole(w1, nodeId);
  function claim(i, m) {
    if (m === "wrap") return ["wrap", "wrap"];
    var theirs = m === "owner" ? "butt" : "owner";
    return i === 0 ? [m, theirs] : [theirs, m];
  }
  if (m0 && m1) {
    var c0 = claim(0, m0), c1 = claim(1, m1);
    if (c0[0] === c1[0] && c0[1] === c1[1]) return c0;
    return ownerOrder(w0, w1) > 0 ? c0 : c1;
  }
  if (m0) return claim(0, m0);
  if (m1) return claim(1, m1);
  if (sameAssembly(w0, w1, nodeId)) return ["wrap", "wrap"];
  return ownerOrder(w0, w1) > 0 ? ["owner", "butt"] : ["butt", "owner"];
}
function armDir(w, nodeId) {
  var other = w.a === nodeId ? w.b : w.b === nodeId ? w.a : null;
  if (other == null) return null;
  var p = S.nodes[nodeId], q = S.nodes[other];
  if (!p || !q) return null;
  var dx = q.x - p.x, dz = q.z - p.z, L = Math.hypot(dx, dz);
  return L < 1 - 1e-9 ? null : { x: dx / L, z: dz / L };
}
function isArc(w) {
  return wallNodeGeom(w).kind === "arc";
}

/* ---- assemblies ---------------------------------------------------------- */

/* The wall's layers from side -1 to side +1 of its a->b direction, read
   without normalising (and so without writing to) the wall: its own layer
   override, else its type from the project catalogue or the built-ins, else
   one generic core as thick as the wall. A legacy wall with no type whose
   thickness is not the generic type's is that one core, as normalizeWall
   would make it. */
export function wallAssemblyLayers(w) {
  if (!w) return [];
  var layers = Array.isArray(w.layers) && w.layers.length ? w.layers : null;
  if (!layers) {
    var id = typeof w.wallTypeId === "string" ? w.wallTypeId : null,
      type = (id && findType(S.wallTypes, id)) || (id && findType(BUILTIN_WALL_TYPES, id)) || null;
    if (!type) {
      var generic = findType(S.wallTypes, "generic") || findType(BUILTIN_WALL_TYPES, "generic"),
        gl = (generic && generic.layers) || [],
        gt = gl.reduce(function (s, l) { return s + (+l.thickness || 0); }, 0),
        t = +w.thickness || 0;
      layers = t > 0 && Math.abs(t - gt) > 1e-9
        ? [{ thickness: t, material: "generic-masonry", role: "core", main: true, structural: true }]
        : gl;
    } else layers = type.layers || [];
  }
  var reversed = !!(w.layersReversed ?? w.reverseLayers);
  return reversed ? layers.slice().reverse() : layers.slice();
}
function findType(list, id) {
  return Array.isArray(list) ? list.find(function (t) { return t && t.id === id; }) || null : null;
}
export function wallAssemblyMain(w) {
  var layers = wallAssemblyLayers(w);
  return layers.find(function (l) { return l && l.main; }) ||
    layers.find(function (l) { return l && l.structural; }) ||
    layers.reduce(function (best, l) { return !best || (+l.thickness || 0) > (+best.thickness || 0) ? l : best; }, null);
}

/* What a layer is made of, for drawing and ranking: "concrete" | "masonry" |
   "insulation" | "membrane" | "finish". The sheet's hatch (bandKind in
   js/drawing_sheet/hatches.js) refines "masonry" into partition/masonry. */
export function layerMaterialKind(material, role) {
  var m = String(material || "").toLowerCase(), r = String(role || "");
  if (r === "glazing" || /glass/.test(m)) return "finish";
  if (r === "insulation" || /insulat|mineral-wool|wool|eps|xps|pir/.test(m)) return "insulation";
  if (/membrane|waterproof/.test(m)) return "membrane";
  if (r.indexOf("finish") === 0 || /plaster|render|gypsum|board|tile|paint|cladding/.test(m)) return "finish";
  if (/stud|cavity|air/.test(m)) return "finish";
  if (/concrete/.test(m) && !/block/.test(m)) return "concrete";
  return "masonry";
}
/* The core class of a wall's main layer: "concrete" > "masonry" > "light". */
export function wallCoreClass(w) {
  var main = wallAssemblyMain(w), k = main ? layerMaterialKind(main.material, main.role) : "masonry";
  return k === "concrete" || k === "masonry" ? k : "light";
}
const CORE_RANK = { concrete: 2, masonry: 1, light: 0 };
const PHASE_RANK = { existing: 2, new: 1, demolition: 0 };

/* The wall's layers read across the joint in one physical direction: from the
   left of the direction it leaves `nodeId` in, to its right. Layers are listed
   from side -1 to side +1 of a->b, and side +1 is the left of a->b. */
function layersLeftToRight(w, nodeId) {
  var layers = wallAssemblyLayers(w);
  return w.a === nodeId ? layers.reverse() : layers;
}
/* Same assembly at a joint: same kind, phase and solid top, and the same
   layers (material and thickness) read from the corner's outer side to its
   inner side. One arm is read left to right of the way it leaves the node;
   across the joint the same physical side is the other arm's right, so its
   list is compared reversed (this holds for an L and a split wall alike). */
export function sameAssembly(w0, w1, nodeId, requireSection=false) {
  if (!w0 || !w1) return false;
  if (normalizeWallKind(w0) !== normalizeWallKind(w1)) return false;
  if (wallPhase(w0) !== wallPhase(w1)) return false;
  if (Math.abs(wallSolidTop(w0) - wallSolidTop(w1)) > 1e-6) return false;
  var l0 = layersLeftToRight(w0, nodeId), l1 = layersLeftToRight(w1, nodeId).reverse();
  if (l0.length !== l1.length) return false;
  for (var i = 0; i < l0.length; i++) {
    if (requireSection && (l0[i].role!==l1[i].role || !!l0[i].main!==!!l1[i].main ||
        !!l0[i].structural!==!!l1[i].structural)) return false;
    if (String(l0[i].material || "") !== String(l1[i].material || "")) return false;
    if (Math.abs((+l0[i].thickness || 0) - (+l1[i].thickness || 0)) > 1e-6) return false;
  }
  return true;
}
/* > 0 when `a` owns a corner shared with `b`, < 0 when `b` does. The first
   difference decides: phase (existing over new; a wall being demolished never
   owns), core material, structural main layer, thickness, length, and the
   lower id only so the answer is deterministic. */
export function ownerOrder(a, b) {
  var d = (PHASE_RANK[wallPhase(a)] ?? 1) - (PHASE_RANK[wallPhase(b)] ?? 1);
  if (d) return d;
  d = CORE_RANK[wallCoreClass(a)] - CORE_RANK[wallCoreClass(b)];
  if (d) return d;
  var ma = wallAssemblyMain(a), mb = wallAssemblyMain(b);
  d = (ma && ma.structural ? 1 : 0) - (mb && mb.structural ? 1 : 0);
  if (d) return d;
  d = (+a.thickness || 0) - (+b.thickness || 0);
  if (Math.abs(d) > 1e-6) return d;
  d = nodeLength(a) - nodeLength(b);
  if (Math.abs(d) > 1e-6) return d;
  return compareIds(b.id, a.id);
}
function nodeLength(w) {
  var p = S.nodes[w.a], q = S.nodes[w.b];
  return p && q ? Math.hypot(q.x - p.x, q.z - p.z) : 0;
}
function compareIds(x, y) {
  var nx = Number(x), ny = Number(y);
  if (isFinite(nx) && isFinite(ny) && nx !== ny) return nx - ny;
  var sx = String(x), sy = String(y);
  return sx < sy ? -1 : sx > sy ? 1 : 0;
}
