import { sceneLists } from "./floor_scene.js";
/* Mirror or quarter-turn a whole storey as plain data (no DOM, no three).

   planIsometry(op, box)     the rigid map for op "flipH" | "flipV" | "cw" | "ccw"
                             about a box { x0, z0, x1, z1 }
   transformScene(scene, T, opts)
                             moves everything a storey holds, in place. `scene`
                             is the live S or a saved floor scene (either the
                             flat shape or one with a `spatial` document).

   The box edges are swapped rather than turned about a centre, so grid
   coordinates stay on the grid, a second flip or a fourth turn gives the first
   plan back exactly, and storeys moved with one box stay stacked.

   Walls keep their a -> b direction. A reflection therefore changes only what
   is said about a wall's SIDE (measured face, layer order, bulge, the face a
   door opens to); stations along the wall, hinge ends, height profiles and
   joints per end stay as they are. */
import { mirrorFaces } from "./wall_face_finish.js";
import { mirrorStair } from "./stair_layout.js";
import { itemPartAxes, TRACK_HEADS } from "./item_adjustments.js";

export const PLAN_OPS = ["flipH", "flipV", "cw", "ccw"];
const fin = Number.isFinite;
const deg = (a) => { const r = ((a % 360) + 360) % 360; return Math.abs(r - 360) < 1e-9 || Object.is(r, -0) ? 0 : r; };
const neg = (v) => (v === 0 ? 0 : -v);

export function planIsometry(op, box) {
  const { x0, z0, x1, z1 } = box;
  const T = {
    flipH: { point: (p) => ({ x: x0 + x1 - p.x, z: p.z }), vec: (v) => ({ x: neg(v.x), z: v.z }), angle: (a) => deg(-a), bearing: (a) => 180 - a, mirror: true, swap: false },
    flipV: { point: (p) => ({ x: p.x, z: z0 + z1 - p.z }), vec: (v) => ({ x: v.x, z: neg(v.z) }), angle: (a) => deg(180 - a), bearing: (a) => -a, mirror: true, swap: false },
    cw: { point: (p) => ({ x: x0 + (z1 - p.z), z: z0 + (p.x - x0) }), vec: (v) => ({ x: neg(v.z), z: v.x }), angle: (a) => deg(a + 90), bearing: (a) => a + 90, mirror: false, swap: true },
    ccw: { point: (p) => ({ x: x0 + (p.z - z0), z: z0 + (x1 - p.x) }), vec: (v) => ({ x: v.z, z: neg(v.x) }), angle: (a) => deg(a - 90), bearing: (a) => a - 90, mirror: false, swap: true },
  }[op];
  if (!T || ![x0, z0, x1, z1].every(fin)) throw new Error("Unknown plan transform " + op);
  return { op, ...T };
}

export { sceneLists };

export function sceneBox(scenes) {
  const box = { x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity };
  const add = (p) => {
    if (!p || !fin(p.x) || !fin(p.z)) return;
    box.x0 = Math.min(box.x0, p.x); box.x1 = Math.max(box.x1, p.x);
    box.z0 = Math.min(box.z0, p.z); box.z1 = Math.max(box.z1, p.z);
  };
  const lists = scenes.map(sceneLists);
  lists.forEach((l) => {
    const used = new Set(l.walls.flatMap((w) => [w.a, w.b]));
    l.nodes.forEach((n, i) => { if (used.has(i)) add(n); });
  });
  if (!fin(box.x0)) lists.forEach((l) => [l.items, l.markers, l.slabOpenings, l.annotations].forEach((list) => list.forEach(add)));
  return fin(box.x0) ? box : null;
}

function movePoint(p, T) {
  if (p && fin(p.x) && fin(p.z)) Object.assign(p, T.point(p));
}

const CURVE_NUMBERS = ["bulge", "sweep", "sweepAngle"];
const TURNED = { cw: "ccw", ccw: "cw", clockwise: "counterclockwise", counterclockwise: "clockwise", anticlockwise: "clockwise" };
function transformCurve(c, T) {
  if (!c || typeof c !== "object") return;
  if (T.mirror) {
    CURVE_NUMBERS.forEach((k) => { if (fin(c[k])) c[k] = neg(c[k]); });
    ["clockwise", "cw"].forEach((k) => { if (typeof c[k] === "boolean") c[k] = !c[k]; });
    if (typeof c.direction === "string") c.direction = TURNED[c.direction.toLowerCase()] || c.direction;
  }
  [["cx", "cz"], ["centerX", "centerZ"]].forEach(([kx, kz]) => {
    if (!fin(c[kx]) || !fin(c[kz])) return;
    const p = T.point({ x: c[kx], z: c[kz] });
    c[kx] = p.x; c[kz] = p.z;
  });
  ["center", "c", "a", "b"].forEach((k) => { if (c[k] && typeof c[k] === "object") movePoint(c[k], T); });
}

function layered(w, types) {
  if (w.datum && w.datum !== "center") return true;
  const own = Array.isArray(w.layers) && w.layers.length ? w.layers : null;
  const type = own ? null : types.find((t) => t && t.id === w.wallTypeId);
  const layers = own || (type && type.layers);
  return !Array.isArray(layers) || layers.length > 1;
}

function transformWall(w, T, types) {
  transformCurve(w, T);
  transformCurve(w.curve, T);
  transformCurve(w.geometry, T);
  if (fin(w.lockAng)) {
    const a = deg(T.bearing(w.lockAng));
    w.lockAng = a > 180 ? a - 360 : a;
  }
  if (!T.mirror) return;
  if (w.dimSide === 1 || w.dimSide === -1) w.dimSide = -w.dimSide;
  // a finish zone stays on the face of the room it was laid in
  if (Array.isArray(w.finishZones)) w.finishZones = w.finishZones.map((z) => ({ ...z, side: -z.side }));
  mirrorFaces(w);
  const reversed = !!(w.layersReversed ?? w.reverseLayers) || !!w.flip;
  delete w.flip;
  delete w.reverseLayers;
  w.layersReversed = layered(w, types) ? !reversed : reversed;
}

const FACE = { R_IN: "R_OUT", R_OUT: "R_IN", L_IN: "L_OUT", L_OUT: "L_IN" };
function transformOpening(o, T) {
  if (T.mirror && (o.type === "door" || o.swingDir)) o.swingDir = FACE[o.swingDir || "R_IN"] || o.swingDir;
}

/* ---- pieces -------------------------------------------------------------- */

/* Catalogue models that are the same seen in a mirror. Everything else that has
   no left/right setting of its own is drawn flipped (`it.mirrored`, applied to
   the built mesh by js/item_look.js). */
const SYMMETRIC = new Set([
  "island", "sink", "oven", "armchair", "table", "chair", "tv", "rug", "nightstand", "dresser", "toilet",
  "upper", "sideTable", "tvunit", "roundTable", "barstool", "piano", "mirror", "wallMirror", "ac", "shoeCab",
  "hood", "bench", "pouf", "dressTable", "ceilingLight", "pendant", "tableLamp", "lightStrip",
  "led_grow_light", "shade_net", "desktop_pc", "laptop", "monitor", "man", "woman", "boy", "girl", "console",
  "stool", "recliner", "pantry", "filingCab", "floorMirror", "clock", "speaker", "soundbar", "kettle",
  "chandelier", "wallLamp", "tvWall", "acDucted", "acDiffuser", "acReturn", "acCassette", "motionSensor",
  "tempSensor", "smartPlug", "car", "hedge", "patioSet", "trackLight",
]);
const HANDED = { sectionalL: "sectionalR", sectionalR: "sectionalL" };

/* A modular cabinet is mirrored in its design, so its cut list, hinges and
   drawings follow. A diagonal corner unit has its walls behind and to its left:
   its mirror image is the same unit with the sides exchanged, turned 90°. */
function mirrorCabinet(it) {
  const sp = it.cab = JSON.parse(JSON.stringify(it.cab));
  (sp.cols || []).forEach((col) => {
    [col.door, ...(col.secs || []).map((s) => s && s.door)].forEach((d) => {
      if (d && (d.hinge === "L" || d.hinge === "R")) d.hinge = d.hinge === "L" ? "R" : "L";
    });
  });
  if (Array.isArray(sp.cols)) sp.cols.reverse();
  if (sp.corner !== "diag") return;
  [it.w, it.d] = [it.d, it.w];
  if (it.parameterOverrides) {
    const p = it.parameterOverrides;
    it.parameterOverrides = { ...p, width: it.w, depth: it.d };
  }
  it.rot = deg((Number(it.rot) || 0) + 90);
}

function mirrorParts(it) {
  const cfg = it.configuration, track = it.type === "trackLight";
  const flipHead = (key) => key.replace(/\d+$/, (n) => TRACK_HEADS - 1 - n);
  if (cfg.partAngles) {
    const axes = track ? [0, 1, 2].flatMap((i) => itemPartAxes(it, i)) : itemPartAxes(it);
    const next = {};
    Object.entries(cfg.partAngles).forEach(([key, value]) => {
      const axis = axes.find((a) => a.key === key);
      // an axis that turns both ways about the upright is a yaw
      const yaw = axis && axis.min === -axis.max;
      next[track ? flipHead(key) : key] = yaw && fin(value) ? neg(value) : value;
    });
    cfg.partAngles = next;
  }
  if (track && cfg.bulbs)
    cfg.bulbs = Object.fromEntries(Object.entries(cfg.bulbs).map(([key, value]) => [flipHead(key), value]));
}

export function mirrorItemHand(it) {
  if (it.cab) return mirrorCabinet(it);
  if (it.configuration) {
    it.configuration = JSON.parse(JSON.stringify(it.configuration));
    mirrorParts(it);
    if (it.configuration.stair) {
      it.configuration.stair = mirrorStair(it.configuration.stair);
      return;
    }
  }
  if (HANDED[it.variant]) { it.variant = HANDED[it.variant]; return; }
  if (SYMMETRIC.has(it.type) || (it.type === "stairs" && !["L", "curved"].includes(it.variant))) return;
  if (it.mirrored) delete it.mirrored;
  else it.mirrored = true;
}

function transformItem(it, T) {
  movePoint(it, T);
  it.rot = T.angle(Number(it.rot) || 0);
  if (Array.isArray(it.keep)) it.keep = it.keep.map((k) => {
    const next = { ...k };
    if (k.axis && typeof k.axis === "object") next.axis = { ...k.axis, ...T.vec(k.axis) };
    if (T.mirror && k.ref && fin(k.ref.side)) next.ref = { ...k.ref, side: neg(k.ref.side) };
    return next;
  });
  if (!T.mirror) return;
  if (it.hold && fin(it.hold.side)) it.hold = { ...it.hold, side: neg(it.hold.side) };
  mirrorItemHand(it);
}

/* ---- dimensions the user stated ------------------------------------------ */

const AXIS_SWAP = {
  alignX: "alignZ", alignZ: "alignX", axisDistX: "axisDistZ", axisDistZ: "axisDistX",
  horizontal: "vertical", vertical: "horizontal",
};
const flipSector = (s) => { if (s) [s.w1, s.w2] = [s.w2, s.w1]; };
function transformCon(c, T) {
  if (c.type === "axisDistX" || c.type === "axisDistZ") {
    const isX = c.type === "axisDistX";
    const v = T.vec(isX ? { x: c.value, z: 0 } : { x: 0, z: c.value });
    if (fin(c.value)) c.value = v.x || v.z || 0;
  }
  if (c.type === "openAlign" && T.swap) c.axis = c.axis === "x" ? "z" : "x";
  if (T.swap && AXIS_SWAP[c.type]) c.type = AXIS_SWAP[c.type];
  if (c.type === "fixed") movePoint(c, T);
  if (c.cornerDir) c.cornerDir = T.vec(c.cornerDir);
  if (!T.mirror) return;
  // Angles are read clockwise from the first wall; seen in a mirror the same
  // corner is read from the second one.
  if (c.type === "angle") flipSector(c);
  else if (c.type === "equalAngle") { flipSector(c.referenceAngle); flipSector(c.drivenAngle); }
  else if (c.type === "wallAngle" && fin(c.value)) c.value = deg(-c.value);
  else if (c.type === "offset" || c.type === "pointWallDist") {
    if (c.type === "offset" && c.offsetSign) c.offsetSign = -c.offsetSign;
    else if (fin(c.value)) c.value = neg(c.value);
    ["wallFace", "refFace"].forEach((k) => { if (fin(c[k])) c[k] = neg(c[k]); });
  }
}

/* A note, dimension, symbol or drawn section: whatever points it carries. */
function transformNote(a, T) {
  if (!a || typeof a !== "object") return;
  if (Array.isArray(a)) { a.forEach((v) => transformNote(v, T)); return; }
  movePoint(a, T);
  for (const n of ["1", "2", "3"]) if (fin(a["x" + n]) && fin(a["z" + n])) {
    const p = T.point({ x: a["x" + n], z: a["z" + n] });
    a["x" + n] = p.x; a["z" + n] = p.z;
  }
  if (fin(a.rot)) a.rot = T.angle(a.rot);
  Object.values(a).forEach((v) => { if (v && typeof v === "object") transformNote(v, T); });
}

function transformRoof(roof, T) {
  const p = T.point({ x: roof.x0, z: roof.z0 }), q = T.point({ x: roof.x1, z: roof.z1 });
  if (![p.x, p.z, q.x, q.z].every(fin)) return;
  roof.x0 = Math.min(p.x, q.x); roof.x1 = Math.max(p.x, q.x);
  roof.z0 = Math.min(p.z, q.z); roof.z1 = Math.max(p.z, q.z);
}

/* A saved camera view (js/camera_views.js) turned with the storey it looks at,
   as a new record. The orbit angle is measured from +x to +z, the walk's yaw
   from +z to +x (js/view3d/see_through.js, js/view3d/walk_mode.js). */
export function transformView(view, T) {
  const nav = view?.nav;
  if (!nav) return view;
  const moved = (p) => (p && fin(p.x) && fin(p.z) ? { ...p, ...T.point(p) } : p);
  const out = { ...nav, position: moved(nav.position) };
  if (fin(nav.yaw)) {
    const f = T.vec({ x: Math.sin(nav.yaw), z: Math.cos(nav.yaw) });
    out.yaw = Math.atan2(f.x, f.z);
  }
  if (nav.orbit) {
    out.orbit = { ...nav.orbit, target: moved(nav.orbit.target) };
    if (fin(nav.orbit.theta)) {
      const d = T.vec({ x: Math.cos(nav.orbit.theta), z: Math.sin(nav.orbit.theta) });
      out.orbit.theta = Math.atan2(d.z, d.x);
    }
  }
  return { ...view, nav: out };
}

/* The compass of the drawing, 0 = up the page, clockwise. */
export function turnedNorth(north, T) {
  const a = (Number(north) || 0) * Math.PI / 180;
  const v = T.vec({ x: Math.sin(a), z: -Math.cos(a) });
  return Math.round(deg(Math.atan2(v.x, -v.z) * 180 / Math.PI) * 1e6) / 1e6 % 360;
}

export function transformScene(scene, T, { north = true } = {}) {
  const l = sceneLists(scene);
  l.nodes.forEach((n) => movePoint(n, T));
  l.walls.forEach((w) => transformWall(w, T, l.wallTypes));
  l.openings.forEach((o) => transformOpening(o, T));
  l.items.forEach((it) => transformItem(it, T));
  l.markers.forEach((m) => {
    movePoint(m, T);
    if (m.nx || m.nz) { const n = T.vec({ x: m.nx || 0, z: m.nz || 0 }); m.nx = n.x; m.nz = n.z; }
  });
  l.slabOpenings.forEach((o) => { movePoint(o, T); o.rot = T.angle(Number(o.rot) || 0); });
  l.annotations.forEach((a) => transformNote(a, T));
  l.surveyFeatures.forEach((f) => (f.points || []).forEach((p) => movePoint(p, T)));
  l.wallCons.forEach((c) => transformCon(c, T));
  Object.values(l.rooms).forEach((m) => {
    if (!m || !fin(m.cx) || !fin(m.cz)) return;
    const p = T.point({ x: m.cx, z: m.cz });
    m.cx = p.x; m.cz = p.z;
  });
  (l.mep.nodes || []).forEach((n) => movePoint(n, T));
  (l.mep.runs || []).forEach((r) => (r.pts || []).forEach((p) => movePoint(p, T)));
  if (scene.roof) transformRoof(scene.roof, T);
  if (north) {
    scene.northAngle = turnedNorth(scene.northAngle, T);
    if (scene.site) {
      const off = T.vec({ x: scene.site.offX || 0, z: scene.site.offZ || 0 });
      Object.assign(scene.site, { groundRot: neg(scene.northAngle), offX: off.x, offZ: off.z });
    }
  }
  // a traced image can be turned with the plan; its mirror image cannot be drawn
  const trace = scene.blueprintTrace;
  if (trace && !T.mirror) {
    const o = T.point({ x: trace.originX || 0, z: trace.originZ || 0 });
    scene.blueprintTrace = { ...trace, originX: o.x, originZ: o.z,
      rotation: (Number(trace.rotation) || 0) + (T.op === "cw" ? Math.PI / 2 : -Math.PI / 2),
      ...(Array.isArray(trace.guidePoints) ? { guidePoints: trace.guidePoints.map((p) => T.point(p)) } : {}) };
  }
  return scene;
}

/* After a mirror each wall is measured on the face it was measured on before:
   `sides` are the faces (±1, 0 = leave alone) read off before the mirror. */
export function keepMeasuredFaces(walls, sides, sideOf) {
  sides.forEach((side, i) => { if (side && sideOf(walls[i]) !== -side) walls[i].dimSide = -side; });
}
