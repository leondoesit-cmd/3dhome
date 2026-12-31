/* 2D plan view transform: world centimetres ↔ canvas pixels, including the
   CAD-style plan rotation around the canvas centre.

   Kept free of the canvas, THREE, and the furniture catalog so the mapping
   can be unit-tested in Node. plan2d.js is the drawing layer on top. */
import { S } from "./state.js";
import { displayUnit } from "./display_units.js";
import { PLANNING_UNITS } from "./planning_units.js";

export function planRotRad() {
  return ((S.planRot || 0) * Math.PI) / 180;
}

let drawnViewport = [];
export function rememberModelViewport() {
  drawnViewport = [S.SC, S.OX, S.OY, S.planRot, S.CW, S.CH];
}
export function modelViewportChanged() {
  return drawnViewport[0] !== S.SC || drawnViewport[1] !== S.OX || drawnViewport[2] !== S.OY ||
    drawnViewport[3] !== S.planRot || drawnViewport[4] !== S.CW || drawnViewport[5] !== S.CH;
}

export function rotateAboutCanvas(px, py, a) {
  if (!a) return { x: px, y: py };
  var cx = S.CW / 2, cy = S.CH / 2, dx = px - cx, dy = py - cy;
  return {
    x: cx + dx * Math.cos(a) - dy * Math.sin(a),
    y: cy + dx * Math.sin(a) + dy * Math.cos(a),
  };
}
export function unrotatePx(px, py) {
  return rotateAboutCanvas(px, py, -planRotRad());
}
export function rotatePx(px, py) {
  return rotateAboutCanvas(px, py, planRotRad());
}

// sx/sz map world→screen in the UNROTATED base frame. The plan view rotation is
// applied as a canvas transform around the centre in render2D, so drawing code
// keeps using sx/sz unchanged; only the world↔pixel inversion (wx/wz) and the
// pan/zoom math need to account for the rotation.
export function sx(x) {
  return S.OX + x * S.SC;
}
export function sz(z) {
  return S.OY + z * S.SC;
}
export function wx(px, py) {
  var b = unrotatePx(px, py);
  return (b.x - S.OX) / S.SC;
}
export function wz(px, py) {
  var b = unrotatePx(px, py);
  return (b.y - S.OY) / S.SC;
}
export function toBasePx(px, py) {
  return unrotatePx(px, py);
}

/* Put a world point in the middle of the plan view — used when a warning is
   picked from the message list and the offending corner is off screen. */
export function centerOn(x, z) {
  if (!(S.SC > 0) || !(S.CW > 0) || !(S.CH > 0)) return;
  S.OX = S.CW / 2 - x * S.SC;
  S.OY = S.CH / 2 - z * S.SC;
}

/* Pure framing math, kept out of the canvas module so the zero-size boot race
   has a real regression test. Invalid/hidden viewports return null and never
   manufacture the absorbing zoom value 0. */
export function fitTransform(bb, width, height, pad) {
  var W = Number(width), H = Number(height), opts = typeof pad === "object" && pad ? pad : {},
    pixelPad = Math.max(0, Number(typeof pad === "number" ? pad : opts.pixelPad) || 0),
    worldPad = Math.max(0, Number(opts.worldPad) || 0),
    minSpan = Math.max(0, opts.minSpan == null || opts.minSpan === "" || !Number.isFinite(Number(opts.minSpan)) ? 30 : Number(opts.minSpan));
  if (!bb || !(W > 0) || !(H > 0)) return null;
  var minx = Number(bb.minx), minz = Number(bb.minz),
    maxx = Number(bb.maxx), maxz = Number(bb.maxz);
  if (![minx, minz, maxx, maxz].every(isFinite)) return null;
  var rawW = maxx - minx, rawD = maxz - minz,
    w = Math.max(minSpan, rawW) + worldPad * 2,
    d = Math.max(minSpan, rawD) + worldPad * 2,
    sc = Math.min(Math.max(1, W - pixelPad * 2) / w, Math.max(1, H - pixelPad * 2) / d);
  if (!(sc > 0) || !isFinite(sc)) return null;
  return {
    sc: sc,
    ox: (W - rawW * sc) / 2 - minx * sc,
    oy: (H - rawD * sc) / 2 - minz * sc,
  };
}
/* fitTransform for the plan as it is drawn: turned by the plan rotation about
   the canvas centre, and framed in the canvas above a bottom strip `under`
   px tall that the touch dock floats over. fitTransform alone fits the
   unrotated box and centres it in W×(H−under); rotated about the FULL canvas
   centre that put a south-up plan under the dock and cut a turned oblong. */
export function fitPlanTransform(bb, W, H, under, pad) {
  var u = Math.max(0, Math.min(H * 0.4, Number(under) || 0)), a = planRotRad();
  var minx = Number(bb.minx), minz = Number(bb.minz), maxx = Number(bb.maxx), maxz = Number(bb.maxz);
  if (![minx, minz, maxx, maxz].every(isFinite)) return null;
  if (bb.emptyRecreation && W > 0 && H > 0) {
    const sc = W / 1350;
    const center = { x: W / 2 - u / 2 * Math.sin(a), y: H / 2 - u / 2 * Math.cos(a) };
    return { sc, ox: center.x - (minx + maxx) / 2 * sc, oy: center.y - (minz + maxz) / 2 * sc };
  }
  var c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a)),
    w = maxx - minx, d = maxz - minz, cx = (minx + maxx) / 2, cz = (minz + maxz) / 2,
    rw = w * c + d * s, rd = w * s + d * c;
  var tx = fitTransform({ minx: cx - rw / 2, minz: cz - rd / 2, maxx: cx + rw / 2, maxz: cz + rd / 2 }, W, H - u, pad);
  if (!tx || !a) return tx;
  // the centre sits at base (W/2, H/2 − u/2); it must land there on SCREEN,
  // i.e. at base centre + R(−a)·(0, −u/2)
  tx.ox += -u / 2 * Math.sin(a);
  tx.oy += u / 2 - u / 2 * Math.cos(a);
  return tx;
}
/* Is the view still exactly what Fit left, with no pan or zoom since? Then a
   resize refits it in both directions: going 3D → Split lays the plan pane out
   small for a moment, and the plan fitted there stayed tiny once it grew. */
var lastFit = null;
export function rememberFit() { lastFit = { sc: S.SC, ox: S.OX, oy: S.OY }; }
export function viewIsFitted() {
  return !!lastFit && S.SC === lastFit.sc && S.OX === lastFit.ox && S.OY === lastFit.oy;
}
/* Is every corner of a world box inside a W×H canvas (default: the current
   one) under the current view transform? plan2d.js asks it of the plan's
   content to decide whether a resize should reframe. */
export function boundsInCanvas(bb, W, H) {
  if (!(S.SC > 0) || !isFinite(S.SC) || !(S.CW > 0) || !(S.CH > 0)) return false;
  W = W || S.CW; H = H || S.CH;
  if (!bb || ![bb.minx, bb.minz, bb.maxx, bb.maxz].every(isFinite)) return false;
  var cw = S.CW, ch = S.CH;
  S.CW = W; S.CH = H; // rotatePx turns about the centre of the canvas asked about
  try {
    return [[bb.minx, bb.minz], [bb.maxx, bb.minz], [bb.maxx, bb.maxz], [bb.minx, bb.maxz]].every(function (p) {
      var q = rotatePx(sx(p[0]), sz(p[1]));
      return q.x >= -2 && q.y >= -2 && q.x <= W + 2 && q.y <= H + 2;
    });
  } finally {
    S.CW = cw; S.CH = ch;
  }
}

function clipPlanBounds(points, axis, edge, direction) {
  const clipped = [];
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    const da = (a[axis] - edge) * direction, db = (b[axis] - edge) * direction;
    if (da >= 0) clipped.push(a);
    if ((da >= 0) !== (db >= 0)) {
      const t = da / (da - db);
      clipped.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  return clipped;
}

/* Keep a view when the visible portion occupies a useful share of either
   the drawing or the viewport. Clip the rotated box itself, including when
   none of its corners are visible because it surrounds the viewport. */
export function planBoundsHaveUsefulOverlap(bb, under = 0, angle = planRotRad()) {
  const { CW, CH, SC } = S;
  if (!(SC > 0) || !Number.isFinite(SC) || !(CW > 0) || !(CH > 0) ||
      !bb || ![bb.minx, bb.minz, bb.maxx, bb.maxz].every(Number.isFinite)) return false;
  const height = CH - Math.max(0, Math.min(CH * 0.4, under));
  const planArea = (bb.maxx - bb.minx) * (bb.maxz - bb.minz) * SC * SC;
  if (!(planArea > 0)) return false;
  let points = [[bb.minx, bb.minz], [bb.maxx, bb.minz], [bb.maxx, bb.maxz], [bb.minx, bb.maxz]]
    .map(([x, z]) => rotateAboutCanvas(sx(x), sz(z), angle));
  points = clipPlanBounds(points, "x", 0, 1);
  points = clipPlanBounds(points, "x", CW, -1);
  points = clipPlanBounds(points, "y", 0, 1);
  points = clipPlanBounds(points, "y", height, -1);
  const area = Math.abs(points.reduce((sum, a, i) => {
    const b = points[(i + 1) % points.length];
    return sum + a.x * b.y - b.x * a.y;
  }, 0)) / 2;
  return area >= 0.25 * Math.min(planArea, CW * height);
}

export function isOnScreen(x, z, margin) {
  var m = margin == null ? 60 : margin;
  if (!(S.SC > 0) || !(S.CW > 0) || !(S.CH > 0)) return false;
  /* sx/sz are in the unrotated base frame. The plan rotation is applied around
     the canvas centre, so a point that is "inside" that AABB can sit off the
     visible pane after a 90° view — and the warning list would then refuse to
     centre on it. Test the pixel the user actually sees. */
  var scr = rotatePx(sx(x), sz(z));
  return scr.x > m && scr.y > m && scr.x < S.CW - m && scr.y < S.CH - m;
}

/* Keep a typed rubber-band (or any small set of world points) inside the plan
   pane. Auto-pan follows the mouse, so a length typed while the cursor stays
   put can run hundreds of centimetres off-screen; this pans, and zooms out
   only when the span is wider than the current view. It never zooms in. */
// `covered` is how much of the bottom a floating card hides.
export function ensurePointsVisible(points, margin, covered = 0) {
  if (!(S.SC > 0) || !(S.CW > 0) || !(S.CH > 0)) return false;
  var m = margin == null || margin === "" ? 56 : Math.max(16, Number.isFinite(Number(margin)) ? Number(margin) : 56);
  var bottom = S.CH - Math.min(Math.max(m, covered), S.CH / 2);
  var pts = [];
  (points || []).forEach(function (p) {
    if (p && isFinite(p.x) && isFinite(p.z)) pts.push(p);
  });
  if (!pts.length) return false;

  function screenBox() {
    var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    pts.forEach(function (p) {
      var scr = rotatePx(sx(p.x), sz(p.z));
      minX = Math.min(minX, scr.x);
      maxX = Math.max(maxX, scr.x);
      minY = Math.min(minY, scr.y);
      maxY = Math.max(maxY, scr.y);
    });
    return { minX: minX, maxX: maxX, minY: minY, maxY: maxY };
  }

  var box = screenBox();
  if (box.minX >= m && box.minY >= m && box.maxX <= S.CW - m && box.maxY <= bottom)
    return false;

  var minx = Infinity, maxx = -Infinity, minz = Infinity, maxz = -Infinity;
  pts.forEach(function (p) {
    minx = Math.min(minx, p.x);
    maxx = Math.max(maxx, p.x);
    minz = Math.min(minz, p.z);
    maxz = Math.max(maxz, p.z);
  });
  var worldW = Math.max(maxx - minx, 1e-6),
    worldD = Math.max(maxz - minz, 1e-6),
    availW = Math.max(1, S.CW - m * 2),
    availH = Math.max(1, bottom - m),
    fitSc = Math.min(availW / worldW, availH / worldD),
    cx = (minx + maxx) / 2,
    cz = (minz + maxz) / 2,
    changed = false;

  if (fitSc < S.SC) {
    S.SC = fitSc;
    S.OX = S.CW / 2 - cx * S.SC;
    S.OY = (m + bottom) / 2 - cz * S.SC;
    if (!S.planRot) return true;
    changed = true;
  }

  box = screenBox();
  var dx = 0, dy = 0;
  if (box.minX < m && box.maxX > S.CW - m) dx = S.CW / 2 - (box.minX + box.maxX) / 2;
  else if (box.minX < m) dx = m - box.minX;
  else if (box.maxX > S.CW - m) dx = S.CW - m - box.maxX;
  if (box.minY < m && box.maxY > bottom) dy = (m + bottom) / 2 - (box.minY + box.maxY) / 2;
  else if (box.minY < m) dy = m - box.minY;
  else if (box.maxY > bottom) dy = bottom - box.maxY;
  if (!dx && !dy) return changed;

  var pa = -planRotRad();
  S.OX += dx * Math.cos(pa) - dy * Math.sin(pa);
  S.OY += dx * Math.sin(pa) + dy * Math.cos(pa);
  return true;
}

/* Where a newly created room/item should land, in world cm.

   The natural answer is "the middle of what the user is looking at", i.e. the
   plan's screen centre. But the plan canvas is `display:none` whenever the 2D
   pane is hidden — 3D maximized on desktop, and the 3D tab on phones — and then
   `S.CW/S.CH/S.SC` are all 0, so `wx()/wz()` divide by zero and hand back NaN.
   That silently produced furniture at {x:NaN,z:NaN} (invisible, but still
   counted in the cost estimate, and dropped on the next load) and rooms whose
   four walls collapsed onto the origin after a save.

   So: use the view centre only when the transform is actually usable, and
   otherwise fall back to the model — the centre of the existing walls, or the
   origin in an empty scene. Always returns finite numbers. */
export function dropPoint() {
  if (S.SC > 0 && S.CW > 0 && S.CH > 0) {
    var x = wx(S.CW / 2, S.CH / 2),
      z = wz(S.CW / 2, S.CH / 2);
    if (isFinite(x) && isFinite(z)) return { x: x, z: z };
  }
  var n = S.nodes && S.nodes.length ? S.nodes.filter(function (p) {
    return p && isFinite(p.x) && isFinite(p.z);
  }) : [];
  if (!n.length) return { x: 0, z: 0 };
  var minx = Infinity, maxx = -Infinity, minz = Infinity, maxz = -Infinity;
  n.forEach(function (p) {
    if (p.x < minx) minx = p.x;
    if (p.x > maxx) maxx = p.x;
    if (p.z < minz) minz = p.z;
    if (p.z > maxz) maxz = p.z;
  });
  return { x: (minx + maxx) / 2, z: (minz + maxz) / 2 };
}

export function niceScaleCm(sc) {
  var unit = displayUnit();
  var nice;
  if (unit === "ft") nice = [30.48, 60.96, 152.4, 304.8, 609.6, 1524, 3048, 6096, 15240];
  else if (unit === "in") nice = [2.54, 5.08, 12.7, 25.4, 30.48, 60.96, 152.4, 304.8, 609.6];
  else if (unit === "m") nice = [50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000];
  else if (unit === "mm") nice = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000];
  else nice = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000, 10000, 20000, 50000];
  if (!(sc > 0) || !isFinite(sc)) return nice[2] || PLANNING_UNITS[unit] || 10;
  var best = nice[0],
    bestDiff = Infinity;
  for (var i = 0; i < nice.length; i++) {
    var px = nice[i] * sc;
    var diff = px < 55 ? 55 - px : px > 170 ? px - 170 : 0;
    if (diff < bestDiff) {
      bestDiff = diff;
      best = nice[i];
    }
  }
  return best;
}
