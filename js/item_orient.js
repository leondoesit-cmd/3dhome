/* Which way a dropped piece faces — decided from what is around it.
   ---------------------------------------------------------------------------
   Dragging a piece only ever moved it. Every angle was the user's problem, so
   a sink landed on the counter with its bowl pointing sideways into the wall,
   a bed arrived across the room with its headboard in mid-air, and the fix was
   the same twelve taps on the 15° button every single time.

   The rules here are the ones a person applies without thinking, in the order
   they apply them:

     1. STANDING ON SOMETHING TAKES ITS ANGLE. A sink dropped on a base cabinet,
        a toaster on a worktop, a TV on its unit — the host already decided
        which way this face of the kitchen looks, and disagreeing with it is
        never what was meant.
     2. A RUN MATCHES ITS RUN. Cabinets, appliances and vanities dropped beside
        an existing one join that line rather than starting a new angle.
     3. A SEAT FACES WHAT IT IS PULLED UP TO. A chair near a table faces the
        table, from whichever side it was dropped on.
     4. EVERYTHING ELSE PUTS ITS BACK TO THE NEAREST WALL. Furniture's front is
        local +Z (see js/view3d.js buildItem), so this is one angle from the
        wall's normal — and it works on oblique and curved walls, because the
        normal is read at the point the piece is actually near.

   Two escapes, because a smart default that cannot be overruled is a bug:
   turning a piece by hand marks it `rotUser` and nothing here touches it
   again, and Alt held during a drag suspends the whole thing for that gesture.
   `S.autoFace = false` turns it off for good. */
import { S } from "./state.js";
import { wallProject, wallTangentAt, wallGeom } from "./geometry.js";
import { itemVSpan } from "./furniture_api.js";
import { descendantsOf, withStackIndex } from "./stack.js";
import { footReach, resolveItemDrag } from "./item_wall_snap.js";
import { wallDatumOffset } from "./wall_types.js";
import { SEAT_TYPES, SEAT_TARGETS } from "./placement_resolver.js";
export { SEAT_TYPES, SEAT_TARGETS };

function norm(deg) {
  return ((deg % 360) + 360) % 360;
}
function num(v) {
  return typeof v === "number" && isFinite(v) ? v : 0;
}

/* Pieces whose angle carries no meaning (a rug, a round table, anything that
   hangs from the slab) or is a statement about the room rather than about the
   nearest wall (a person). Turning these on drop is pure noise. */
export var FREE_TYPES = {
  rug: 1, table: 1, roundTable: 1, coffee: 1, island: 1, sideTable: 1,
  pouf: 1, plant: 1, aquarium: 1, stairs: 1, laundryBasket: 1,
  ceilingLight: 1, pendant: 1, chandelier: 1, ceilingFan: 1,
  trackLight: 1, lightStrip: 1, floorLamp: 1, tableLamp: 1,
  acDiffuser: 1, acReturn: 1, acCassette: 1, acDucted: 1,
  man: 1, woman: 1, boy: 1, girl: 1, oldman: 1, oldwoman: 1,
  grow_tent: 1, shade_net: 1, water_reservoir_60l: 1, water_chiller: 1,
  dwc_bucket: 1, rdwc_header: 1, ebb_flow_tray: 1,
  tower_commercial: 1, tower_diy_pvc: 1,
};

/* A "run": pieces that are installed in a line and must all look the same way.
   A dishwasher dropped next to a base cabinet belongs to that cabinet's run
   even when the wall behind them is not the nearest one to its centre. */
export var RUN_TYPES = {
  base: 1, tall: 1, upper: 1, pantry: 1, cabsys: 1, sink: 1, cooktop: 1,
  oven: 1, dishwasher: 1, hood: 1, microwave: 1, fridge: 1, wineFridge: 1,
  washer: 1, dryer: 1, vanity: 1, wardrobe: 1,
};

/* Things that live ON a wall. They get a much longer reach, because a piece
   that is nowhere near a wall is a mistake to be corrected, not a decision to
   be respected. */
export var HUNG_TYPES = {
  tvWall: 1, art: 1, mirror: 1, wallMirror: 1, clock: 1, curtain: 1,
  whiteboard: 1, wallShelf: 1, wallLamp: 1, ac: 1, towelRail: 1,
  waterHeater: 1, radiator: 1, soundbar: 1, monitor: 1,
};

/* Wall cabinets: built at a height on a wall (js/furniture_models.js builds
   `upper` at 145 cm and `hood` at 150 cm) but faced as members of a kitchen
   run, so they are not HUNG_TYPES. (`wallShelf`, built at 150 cm, is hung.) */
export var WALL_CABINET_TYPES = { upper: 1, hood: 1 };

/* A piece that lives ON a wall: it is dragged across the wall's face
   (js/interaction/wall_plane_drag.js), not over the floor. Hung types and wall
   cabinets always; any other piece once the user puts it on a wall
   (`hold.onWall`, the planner action itemOnWall). A hung type standing on a
   host (a monitor on a desk) is on that host, not on a wall. */
export function onWallByType(type) {
  return !!(type && (HUNG_TYPES[type] || WALL_CABINET_TYPES[type]));
}
export function isOnWall(it) {
  if (!it) return false;
  if (it.hold && it.hold.onWall) return true;
  if (it.on != null) return false;
  return onWallByType(it.type);
}

/* How far a piece's back may be from a wall face and still be understood as
   "against that wall" (cm). Deliberately generous compared to the flush snap
   in interaction.js: this only turns the piece, it never moves it, so being
   wrong costs one press of the rotate button and being timid costs the whole
   feature. */
export var WALL_REACH = 65;
export var HUNG_REACH = 220;
// how far past a wall's ends a piece may sit and still belong to it
var SPAN_SLACK = 25;
// clear space allowed between two pieces of one run, along the run...
var RUN_GAP = 30;
// ...and how far off that run's line the new piece may still be
var RUN_LINE = 15;
// how far a seat may be from its table
var SEAT_REACH = 110;

export function orientMode(type) {
  if (!type) return "wall";
  if (FREE_TYPES[type]) return "free";
  if (SEAT_TYPES[type]) return "seat";
  if (RUN_TYPES[type]) return "run";
  if (HUNG_TYPES[type]) return "hung";
  return "wall";
}

export function autoFaceOn() {
  return S.autoFace !== false;
}

/* How far one press of a rotate button (or the R key) turns a piece. 15° is
   right for nudging a chair and absurd for the commonest edit there is —
   putting a cabinet on the next wall is 90°, i.e. six presses. The step is a
   setting rather than a second pair of buttons, so one choice drives the
   buttons, the R key and room rotation together. */
export var ROT_STEPS = [15, 45, 90];
export function rotStep() {
  var v = Number(S.rotStep);
  return ROT_STEPS.indexOf(v) === -1 ? 15 : v;
}
export function setRotStep(v) {
  S.rotStep = ROT_STEPS.indexOf(Number(v)) === -1 ? 15 : Number(v);
  return S.rotStep;
}

/* The user turned this piece by hand: from now on it keeps the angle it was
   given. Called from every manual rotation path (inspector, buttons, R key,
   "same rotation"), so there is no way to turn a piece and still have the
   editor argue with you about it. */
export function markManualRot(it) {
  if (it) it.rotUser = 1;
  return it;
}
export function clearManualRot(it) {
  if (it) delete it.rotUser;
  return it;
}

// world angle whose FRONT (local +Z) points along (dx,dz)
function rotFacing(dx, dz) {
  if (!dx && !dz) return null;
  var deg = (Math.atan2(-dx, dz) * 180) / Math.PI;
  var r = norm(deg);
  // walls are usually axis-aligned; kill the float dust so the inspector reads
  // 90 rather than 89.99999
  var snapped = Math.round(r / 90) * 90;
  if (Math.abs(norm(snapped - r + 180) - 180) < 0.75) r = norm(snapped);
  else r = Math.round(r * 10) / 10;
  return r;
}

/* The nearest wall's outward normal, at the point of it the piece is beside.
   Returns the angle that puts the piece's back on that wall, or null. */
export function backToWallRot(it, x, z, reach) {
  var fit = backToWallFit(it, x, z, reach);
  return fit ? fit.rot : null;
}

/* backToWallRot's wall, with where the piece's centre goes for its back to
   sit on that wall's face: { rot, x, z } or null. */
export function backToWallFit(it, x, z, reach, requiredRot) {
  var best = null,
    bestGap = reach == null ? WALL_REACH : reach;
  (S.walls || []).forEach(function (w) {
    if (w.physical === false) return;
    var g = wallGeom(w),
      hit = wallProject(w, x, z);
    if (!g || !hit || !isFinite(g.L) || g.L <= 0) return;
    var alongEnd = (x - hit.x) * hit.tangent.x + (z - hit.z) * hit.tangent.z;
    if (Math.abs(alongEnd) > SPAN_SLACK) return;
    var tan = wallTangentAt(w, hit.s) || { x: g.ux, z: g.uz },
      nx = -tan.z,
      nz = tan.x,
      side = (x - hit.x) * nx + (z - hit.z) * nz;
    // point the normal at the side the piece is on — that is the face it backs
    // onto, and on a curved wall it is read at the piece, not at the chord
    if (side < 0) {
      nx = -nx;
      nz = -nz;
    }
    // the gap between the piece's BACK and the wall's face; |…| so a piece
    // dropped straddling the wall still resolves rather than being ignored
    var rot = rotFacing(nx, nz);
    if (requiredRot != null && rot !== norm(requiredRot)) return;
    var off = wallContactOffset({ ...it, rot }, w, g, hit, side < 0 ? -1 : 1);
    if (!Number.isFinite(off)) return;
    var gap = Math.abs(Math.abs(hit.signedOffset) - off);
    if (gap < bestGap) {
      bestGap = gap;
      best = { rot, x: hit.x + nx * off, z: hit.z + nz * off, wall: w };
    }
  });
  return best;
}

// Centre distance from the reference line for contact with a finished face.
// Inside a circular wall the back corners touch first. Their radial distances
// must both fit the inner radius even when the footprint is oblique.
export function wallContactOffset(it, wall, geom, hit, side) {
  const datum = wall.datum && wall.datum !== "center" ? wallDatumOffset(wall, S) : 0;
  const face = num(wall.thickness)/2 - side*datum;
  const tx = hit.tangent.x, tz = hit.tangent.z, nx = -tz*side, nz = tx*side;
  let offset = face + footReach(it, nx, nz);
  if (!geom.curve || Math.sign(geom.curve.sweep) !== side) return offset;
  const radius = geom.curve.radius, inner = radius - face;
  const a = num(it.rot)*Math.PI/180, c = Math.cos(a), s = Math.sin(a);
  for (const u of [-it.w/2,it.w/2]) for (const v of [-it.d/2,it.d/2]) {
    const dx = u*c-v*s, dz = u*s+v*c, tangent = dx*tx+dz*tz;
    if (Math.abs(tangent) >= inner) return Infinity;
    offset = Math.max(offset, radius-Math.sqrt(inner*inner-tangent*tangent)-dx*nx-dz*nz);
  }
  return offset;
}

/* Where a piece dropped near a wall stands: back on the wall's face. Facing
   alone left it centred on the click, so a bed's headboard went 30 cm into the
   wall and a desk floated a hand's width off it; the drag's flush snap only
   engages from 9 cm, which a click almost never is. Only for rule 4 — a piece
   on a host, beside its run or at a table was placed by those — and only when
   the piece faces that wall. Returns { x, z } or null. */
export function flushToWall(it, x, z, ctx) {
  if (!it || it.locked || it.rotUser || !autoFaceOn() || S.orientHold) return null;
  var mode = orientMode(it.type);
  if (mode === "free") return null;
  if (ctx && ctx.host && ctx.host !== it) return null;
  if (mode === "run" && runNeighbour(it, x, z)) return null;
  if (mode === "seat" && seatTarget(it, x, z)) return null;
  var fit = backToWallFit(it, x, z, mode === "hung" ? HUNG_REACH : WALL_REACH);
  if (!fit || fit.rot == null) return null;
  var turn = norm(fit.rot - norm(num(it.rot)));
  if (turn > 0.5 && turn < 359.5) return null;
  return { x: fit.x, z: fit.z };
}

/* The neighbouring piece of the same run, if the drop lands BESIDE one — read
   in that neighbour's own frame, which is the only frame in which "beside"
   means anything. Along its width the two may be a cabinet's gap apart; across
   its depth they must be on the same line, or a fridge on the far wall of the
   kitchen counts as the neighbour of a sink and hands it the wrong angle. */
export function runNeighbour(it, x, z) {
  var best = null,
    bd = Infinity;
  (S.items || []).forEach(function (o) {
    if (!o || o === it || !RUN_TYPES[o.type]) return;
    var a = (num(o.rot) * Math.PI) / 180,
      ca = Math.cos(a),
      sa = Math.sin(a),
      dx = x - o.x,
      dz = z - o.z,
      // the neighbour's local axes: +X = (cos,sin) is its width, the run line
      along = Math.abs(dx * ca + dz * sa),
      across = Math.abs(-dx * sa + dz * ca);
    if (along > (num(o.w) + num(it.w)) / 2 + RUN_GAP) return;
    if (across > Math.max(num(o.d), num(it.d)) / 2 + RUN_LINE) return;
    if (along >= bd) return;
    bd = along;
    best = o;
  });
  return best;
}

// the table/desk a seat was pulled up to
export function seatTarget(it, x, z) {
  var best = null,
    bd = Infinity;
  (S.items || []).forEach(function (o) {
    if (!o || o === it || !SEAT_TARGETS[o.type]) return;
    var reach = Math.max(num(o.w), num(o.d)) / 2 + Math.max(num(it.w), num(it.d)) / 2 + SEAT_REACH;
    var d = Math.hypot(o.x - x, o.z - z);
    if (d > reach || d >= bd) return;
    bd = d;
    best = o;
  });
  return best;
}

/* Face `target` from wherever the seat is. A rectangular table is faced
   SQUARE ON from the side the seat is on — six chairs round a table should
   read as two tidy rows, not as a fan of slightly different bearings. Round
   tables have no sides, so those get the true bearing. */
export function faceTargetRot(it, x, z, target) {
  var dx = target.x - x,
    dz = target.z - z;
  if (!dx && !dz) return null;
  if (target.type === "roundTable") return rotFacing(dx, dz);
  var a = (num(target.rot) * Math.PI) / 180,
    ca = Math.cos(a),
    sa = Math.sin(a),
    // the seat's offset in the target's own frame (local +X = (cos,sin))
    lx = -dx * ca - dz * sa,
    lz = dx * sa - dz * ca,
    hw = Math.max(num(target.w), 1) / 2,
    hd = Math.max(num(target.d), 1) / 2;
  if (Math.abs(lx) / hw > Math.abs(lz) / hd)
    return norm(num(target.rot) + (lx > 0 ? 90 : -90));
  return norm(num(target.rot) + (lz > 0 ? 180 : 0));
}

/* The whole decision, in one call. `ctx.host` is the piece this one would be
   standing on at (x,z) — the caller knows it, and re-deriving it here would
   mean this module reaching into the stacking rules. Returns an angle in
   degrees, or null for "no opinion, leave it alone". */
export function autoFaceRot(it, x, z, ctx) {
  if (!it) return null;
  var mode = orientMode(it.type);
  if (mode === "free") return null;
  var host = ctx && ctx.host;
  if (host && host !== it) return norm(num(host.rot));
  if (mode === "run") {
    var nb = runNeighbour(it, x, z);
    if (nb) return norm(num(nb.rot));
  }
  if (mode === "seat") {
    var tgt = seatTarget(it, x, z);
    if (tgt) {
      var r = faceTargetRot(it, x, z, tgt);
      if (r != null) return r;
    }
  }
  return backToWallRot(it, x, z, mode === "hung" ? HUNG_REACH : WALL_REACH);
}

/* Apply the decision to a piece being placed or dragged at (x,z). Returns the
   angle it was turned BY (0 when nothing changed), so a caller holding a stack
   can spin the riders with stack.js rotateWith — this module deliberately does
   not import the stacking rules, because it is loaded by item_align.js, which
   has to stay free of anything that pulls in three.js. */
export function applyAutoFace(it, x, z, ctx) {
  if (!it || it.locked || it.rotUser || !autoFaceOn()) return 0;
  if (S.orientHold) return 0; // Alt held: this gesture is manual
  var want = autoFaceRot(it, x, z, ctx);
  if (want == null) return 0;
  var cur = norm(num(it.rot)),
    delta = norm(want - cur);
  if (delta < 0.25 || delta > 359.75) return 0;
  it.rot = norm(want);
  return delta;
}

/* "Face it by what is around it" as an explicit command: forget that the piece
   was turned by hand and re-run the decision where it stands. This is the way
   back from a manual angle, and the only place `rotUser` is cleared. */
export function refaceItem(it, ctx) {
  if (!it || it.locked) return 0;
  clearManualRot(it);
  var hold = S.orientHold;
  S.orientHold = false;
  var delta = applyAutoFace(it, it.x, it.z, ctx);
  S.orientHold = hold;
  return delta;
}

/* ---- walls for js/item_wall_snap.js -------------------------------------
   The plan's walls as the plain segments resolveItemDrag takes: a straight
   wall on its own line (wallGeom, so a face-located wall is where it is
   drawn), an arc as its chords. */
function passableOpenings(subject) {
  const gaps = new Map();
  if (!subject || !S.openings?.length) return gaps;
  const apertures = S.openings.filter(o => o.type === "passage" || (o.type === "door" && o.open === true));
  if (!apertures.length) return gaps;
  const roots = Array.isArray(subject) ? subject : [subject];
  const spans = withStackIndex(() => {
    const seen = new Set(roots), pieces = roots.slice();
    for (const root of roots) descendantsOf(root, seen, pieces);
    return pieces.map(itemVSpan);
  });
  for (const o of apertures) {
    const sill = Number(o.sill) || 0, head = sill + Number(o.height);
    if (!spans.every(span => span.lo >= sill && span.hi <= head)) continue;
    const key = String(o.wall);
    if (!gaps.has(key)) gaps.set(key, []);
    gaps.get(key).push([o.s - o.width / 2, o.s + o.width / 2]);
  }
  return gaps;
}

export function wallSnapSegments(subject) {
  var out = [];
  const gaps = passableOpenings(subject);
  (S.walls || []).forEach(function (w) {
    var g = wallGeom(w);
    if (!g || !isFinite(g.L) || g.L <= 0) return;
    var t = num(w.thickness), phys = w.physical !== false;
    const datum = w.datum && w.datum !== "center" ? wallDatumOffset(w, S) : 0;
    const curve = g.curve;
    function point(s) {
      if (!curve) return { x: g.a.x + g.ux*s + g.uz*datum, z: g.a.z + g.uz*s - g.ux*datum };
      const angle = curve.startAngle + curve.sweep * s / g.L;
      const radius = curve.radius + Math.sign(curve.sweep) * datum;
      return { x: curve.center.x + Math.cos(angle)*radius, z: curve.center.z + Math.sin(angle)*radius };
    }
    const holes = gaps.get(String(w.id)) || [];
    if (!curve && !holes.length) {
      out.push({ id: w.id, a: {x:g.a.x + g.uz*datum, z:g.a.z - g.ux*datum},
        b: {x:g.b.x + g.uz*datum, z:g.b.z - g.ux*datum}, t, physical: phys });
      return;
    }
    const steps = curve ? Math.max(4, Math.min(48, Math.ceil(g.L / 40))) : 1;
    const cuts = Array.from({ length: steps + 1 }, (_, i) => g.L * i / steps);
    for (const [a,b] of holes) cuts.push(Math.max(0,a), Math.min(g.L,b));
    cuts.sort((a,b) => a-b);
    for (let i = 1; i < cuts.length; i++) {
      const a = cuts[i-1], b = cuts[i], mid = (a+b)/2;
      if (a < 0 || b > g.L || b <= a || holes.some(([lo,hi]) => lo < mid && mid < hi)) continue;
      const seg = { id: w.id, a: point(a), b: point(b), t, physical: phys };
      if (curve) Object.assign(seg, { station: a, endStation: b });
      out.push(seg);
    }
  });
  return out;
}

/* A new library piece dropped at (x, z) — the click (js/ui.js placeFurnAt)
   and its 3D preview (js/build3d_pose.js) both come here, so they agree:
   facing, the click's flush-to-wall nudge, then the drag's wall resolver
   (a hung piece lands on its wall; nothing is placed inside a wall). A piece
   standing on a host is not pulled to a wall, only kept out of it. */
export function seatNewPiece(it, x, z, ctx) {
  if (!it) return null;
  applyAutoFace(it, x, z, ctx);
  var p = flushToWall(it, x, z, ctx) || { x: x, z: z };
  var onHost = !!(ctx && ctx.host && ctx.host !== it);
  var r = resolveItemDrag({
    item: { type: it.type, w: it.w, d: it.d, rot: it.rot, x: p.x, z: p.z },
    target: p, walls: wallSnapSegments(it), mode: orientMode(it.type),
    free: !!S.orientHold, snap: S.snapObj !== false && !onHost && !it.locked,
  });
  it.x = Math.round(r.x * 10) / 10;
  it.z = Math.round(r.z * 10) / 10;
  return r;
}
