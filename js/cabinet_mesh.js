// Cabinet mesh builder — the only cabinet module that talks to Three.js.
// layoutCab / BOM / checks stay in cabinet.js so Node tests can run them
// without a WebGL renderer.
import { THREE } from "./three_lazy.js";
import { S, CAB, TOP, STEEL, DARK, GLASS, WOOD, FABRIC } from "./state.js";
import { box, cyl, sph, applyTextureToMaterial } from "./primitives.js";
import { layoutCab, HW, FINISH, BOARD_ROLES } from "./cabinet.js";
import { cabinetPartIdentity, cabinetPanelLayoutIds } from "./cabinet_production_parts.js";
import { boardsRevision, customFinish } from "./cabinet/custom_boards.js";
import { grainPlaces } from "./cabinet/grain_match.js";
import { isPrism } from "./cabinet/shapes.js";
import { runOwned, runSliceParts } from "./cabinet/run_parts.js";
import { slabWithHoles } from "./furniture_helpers.js";
import { textureMisses } from "./pbr_material.js";
import { cabinetRuntimeMeshKey, placeCabinetUnit } from "./core/cabinet_mesh_reuse.js";

const runtimeMeshes = new WeakMap();
let catalogRevision = 0;
let textureRevision = 0;
if (typeof window !== "undefined") {
  window.addEventListener("catalogUpdated", () => { catalogRevision++; });
  window.addEventListener("customTextureLoaded", () => { textureRevision++; });
}

export function cabinetMeshNeedsTextureRefresh(group) {
  const cached = runtimeMeshes.get(group);
  return !!cached?.missedTexture && cached.textureRevision !== textureRevision;
}

// Reuse only a mesh built from the same complete structural input. Runtime
// thresholds may reveal garments or other parts, so compare the fresh layout
// as well as the item's finishes and definition.
export function updateCabinetRuntimeMesh(group, item) {
  const cached = runtimeMeshes.get(group);
  if (!cached || cached.boards !== boardsRevision() || cached.catalogRevision !== catalogRevision || cabinetMeshNeedsTextureRefresh(group)) return false;
  if (group.children.length !== cached.children.length || group.children.some((child, index) => child !== cached.children[index])) return false;
  const layout = layoutCab(item), key = cabinetRuntimeMeshKey(item, layout, S.parametric?.definitions?.[item.definitionId]);
  if (!key || key !== cached.key) return false;
  for (const [index, pivot] of Object.entries(cached.groups)) {
    if (!layout.units[index] || pivot.parent !== group) return false;
  }
  for (const [index, pivot] of Object.entries(cached.groups)) placeCabinetUnit(pivot, layout.units[index], layout.sp.elev || 0);
  return true;
}

/* ========================= 3D ========================= */

// "Body and shelves" is joinery only: mirrors, screens, appliances and clothes keep their own look
export const BODY_MATS = new Set(["carcass", "back"]);
const MAT = {
  carcass: { col: CAB, opt: { rough: 0.72 } },
  front: { col: CAB, opt: { rough: 0.5 } },
  doorPanel: { col: CAB, opt: { rough: 0.55 } },
  batten: { col: CAB, opt: { rough: 0.5 } },
  glazing: { col: GLASS, opt: { trans: true, opacity: 0.3, rough: 0.06, metal: 0.1 } },
  back: { col: 0xb5a68b, opt: { rough: 0.85 } },
  top: { col: TOP, opt: { metal: 0.05, rough: 0.35 } },
  handle: null, // resolved from the chosen finish
  rail: { col: 0xc2c8cc, opt: { metal: 0.85, rough: 0.22, seg: 12 } },
  metal: { col: STEEL, opt: { metal: 0.8, rough: 0.32, seg: 12 } },
  dark: { col: DARK, opt: { rough: 0.6 } },
  glass: { col: GLASS, opt: { trans: true, opacity: 0.34, rough: 0.08, metal: 0.1 } },
  // a touch off full metalness, so a mirror still reads as one in previews
  // that have no environment map to reflect
  mirror: { col: 0xdae4e9, opt: { metal: 0.6, rough: 0.08 } },
  // a television screen reads as a screen only if it is darker and flatter than
  // any joinery around it; an appliance is a painted white-goods shell
  screen: { col: 0x101318, opt: { rough: 0.18, metal: 0.15 } },
  appliance: { col: 0xdcdfe2, opt: { rough: 0.34, metal: 0.12 } },
  fabric: { col: FABRIC, opt: { rough: 0.95 } },
  leather: { col: 0x6b4a2f, opt: { rough: 0.6 } },
  led: { col: 0xfff2cf, opt: { emis: 0xfff0c0, emisI: 1.2, rough: 0.4 } },
  garment: { col: WOOD, opt: { rough: 0.92 } },
};
const GARMENT_TONES = [0x6f7a86, 0x8a6a5a, 0x6a7a62, 0x7a6a86, 0x8a8272];

function matOf(p, sp) {
  if (p.mat === "handle") {
    var f = HW.finish[sp.hw.finish] || HW.finish.steel;
    return { col: f.col, opt: { metal: f.metal, rough: f.rough, seg: 12 } };
  }
  /* A chosen finish is a literal colour, so it survives the item's style
     variant; "auto" keeps painting with the shared CAB constant and therefore
     keeps following that variant, exactly like every other model. */
  if (p.mat === "front" || p.mat === "carcass" || p.mat === "doorPanel" || p.mat === "batten") {
    var id = p.mat === "carcass" ? sp.finCarcass : p.fin || sp.finFront, own = customFinish(id);
    // a board of the user's own: its photographed face, or its colour
    if (own) return { col: own.col, opt: { rough: own.rough, metal: 0.02, ...(own.tex ? { tex: own.tex, texScale: own.texCm } : {}) } };
    var fin = FINISH[id];
    if (fin && fin.col != null) return { col: fin.col, opt: { rough: fin.rough, metal: fin.metal || 0.02 } };
  }
  if (p.mat === "garment") return { col: GARMENT_TONES[p.tone % 5], opt: { rough: 0.92 } };
  if (p.mat === "rail" && sp.hw.rail === "led") return { col: 0xfff3d4, opt: { emis: 0xfff0c0, emisI: 0.9, metal: 0.4, rough: 0.3, seg: 12 } };
  return MAT[p.mat] || MAT.carcass;
}

/* A board whose outline is a polygon rather than a rectangle, extruded through
   its thickness. On axis y the outline is a plan view (a corner unit's boards, a
   mitred cornice); a board cut to a sloped ceiling or a scribe runs along z or
   x (js/cabinet/shapes.js). */
function polyBoard(parent, p, o, dy, m, opt) {
  var shape = new THREE.Shape(), flat = !isPrism(p);
  p.pts.forEach(function (q, i) {
    var u = flat ? q.x : p.axis === "x" ? -q.u : q.u, v = flat ? -q.z : q.v;
    if (i === 0) shape.moveTo(u, v);
    else shape.lineTo(u, v);
  });
  shape.closePath();
  var depth = flat ? Math.abs(p.y1 - p.y0) : p.axis === "x" ? p.x1 - p.x0 : p.z1 - p.z0,
    geo = new THREE.ExtrudeGeometry(shape, { depth: depth, bevelEnabled: false });
  if (flat) {
    geo.rotateX(-Math.PI / 2); // the profile is drawn in plan, so stand it up
    geo.translate(-o.x, p.y0 - o.y + dy, -o.z);
  } else if (p.axis === "x") {
    geo.rotateY(Math.PI / 2); // drawn as (-z, y), extruded towards +x
    geo.translate(p.x0 - o.x, -o.y + dy, -o.z);
  } else geo.translate(-o.x, -o.y + dy, p.z0 - o.z);
  boardUV(geo, p);
  var mat = new THREE.MeshStandardMaterial({
    color: m.col,
    metalness: opt.metal != null ? opt.metal : 0.08,
    roughness: opt.rough != null ? opt.rough : 0.8,
    transparent: !!opt.trans,
    opacity: opt.opacity != null ? opt.opacity : 1,
  });
  var b = p.board;
  if (b) applyTextureToMaterial(mat, opt, b.gw, b.gl, 0);
  else applyTextureToMaterial(mat, opt, p.bw, p.y1 - p.y0, p.bd);
  var mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

/* An extrusion's texture coordinates come out in centimetres; a box's run 0..1
   across each face, and the texture's repeat is set for that. Bring a shaped
   board's to the same scale, so its face carries the same size of pattern as
   the rectangular board beside it — with the pattern along the board's grain. */
function boardUV(geo, p) {
  if (!p.board) return;
  var pos = geo.attributes.position, nor = geo.attributes.normal, uv = geo.attributes.uv, b = p.board;
  geo.computeBoundingBox();
  var lo = geo.boundingBox.min;
  for (var i = 0; i < pos.count; i++) {
    var ax = Math.abs(nor.getX(i)), ay = Math.abs(nor.getY(i)), az = Math.abs(nor.getZ(i)),
      x = pos.getX(i) - lo.x, y = pos.getY(i) - lo.y, z = pos.getZ(i) - lo.z,
      across = ay > ax && ay > az ? (p.axis === "x" ? x : z) : ax > az ? z : x,
      along = ay > ax && ay > az ? (p.axis === "x" ? z : x) : y;
    if (p.mitre) { along = ax > az ? z : x; across = y; }
    uv.setXY(i, across / b.gw, along / b.gl);
  }
}

/* Fronts cut from one blank continue one another's grain: move this front's
   texture by where it sits in its set. Works for any mapping that is linear
   over the face, whichever path (picture, library material) made it. */
function continueGrain(mesh, p, place) {
  var geo = mesh.geometry, pos = geo.attributes.position, nor = geo.attributes.normal, uv = geo.attributes.uv;
  if (!uv || !nor) return;
  var idx = [];
  for (var i = 0; i < pos.count; i++) if (nor.getZ(i) > 0.99) idx.push(i);
  if (idx.length < 3) return;
  // least squares would do; three far-apart corners of a flat face are exact
  var a = idx[0], b = a, c = a;
  idx.forEach(function (i) {
    if (Math.abs(pos.getX(i) - pos.getX(a)) > Math.abs(pos.getX(b) - pos.getX(a))) b = i;
    if (Math.abs(pos.getY(i) - pos.getY(a)) > Math.abs(pos.getY(c) - pos.getY(a))) c = i;
  });
  var x1 = pos.getX(b) - pos.getX(a), y1 = pos.getY(b) - pos.getY(a), x2 = pos.getX(c) - pos.getX(a), y2 = pos.getY(c) - pos.getY(a),
    det = x1 * y2 - x2 * y1;
  if (Math.abs(det) < 1e-6) return;
  var ox = p.x0 - place.x0, oy = p.y0 - place.y0;
  [["getX", "setX"], ["getY", "setY"]].forEach(function (m) {
    var d1 = uv[m[0]](b) - uv[m[0]](a), d2 = uv[m[0]](c) - uv[m[0]](a),
      gx = (d1 * y2 - d2 * y1) / det, gy = (x1 * d2 - x2 * d1) / det, shift = gx * ox + gy * oy;
    // the mapping starts at this board's own corner or centre: measure from the set's
    idx.forEach(function (i) { uv[m[1]](i, uv[m[0]](i) + shift); });
  });
  uv.needsUpdate = true;
}

export function buildCab(g, it) {
  const missesBefore = textureMisses();
  var L = layoutCab(it),
    sp = L.sp,
    groups = {},
    // the layout is drawn in the cabinet's own frame (floor of the carcass at
    // y=0); a wall-hung unit is lifted to its mount height here, so the
    // elevation editor and the cut list never have to know about it
    yo = sp.elev || 0;

  function target(p) {
    if (p.unit == null) return g;
    if (groups[p.unit]) return groups[p.unit];
    var u = L.units[p.unit],
      gr = new THREE.Group();
    placeCabinetUnit(gr, u, yo);
    g.add(gr);
    groups[p.unit] = gr;
    return gr;
  }
  function off(p) {
    // children of a pivoted group are placed relative to the pivot
    if (p.unit == null) return { x: 0, y: 0, z: 0 };
    var u = L.units[p.unit];
    return { x: u.px || 0, y: u.py || 0, z: u.pz || 0 };
  }

  const panelIds = cabinetPanelLayoutIds(L), grain = grainPlaces(L);
  L.parts.forEach(function (p, index) {
    var m = matOf(p, sp),
      gr = target(p),
      o = off(p),
      opt = Object.assign({}, m.opt);
    // Cabinet part textures are semantic (doors/body/top), not colour based.
    // Resolve them here so explicit finishes still work when a variant changes
    // the underlying colour or when a polygonal corner board is used.
    var pt = it.texParts || {};
    var role = p.role || p.mat || "";
    var partTex = null;
    if (pt.doors && (p.mat === "front" || p.mat === "doorPanel" || p.mat === "batten" ||
      role === "door" || role === "doorPanel" || role === "drawerFront" || role === "batten")) {
      partTex = pt.doors;
    } else if (pt.top && (p.mat === "top" || p.mat === "worktop" || role === "top" || role === "worktop")) {
      partTex = pt.top;
    } else if (pt.body && BODY_MATS.has(p.mat || "carcass") && role !== "top" && role !== "worktop") {
      partTex = pt.body;
    }
    // one material over the whole cabinet also covers a board with its own photo
    if (!partTex && opt.tex && it.tex) partTex = it.tex;
    if (partTex) {
      opt.tex = partTex;
      if (it.texScale) opt.texScale = it.texScale;
      if (it.texBump != null) opt.texBump = it.texBump;
    }
    // parts of a pivoted unit are placed relative to that pivot, which already
    // carries the mount height; loose parts carry it themselves
    var dy = p.unit == null ? yo : 0;
    var before = gr.children.length;
    if (p.k === "box") {
      if (p.role === "worktop" && p.cutouts?.length) {
        slabWithHoles(gr, p.x0 - o.x, p.x1 - o.x, p.y0 - o.y + dy, p.y1 - o.y + dy, p.z0 - o.z, p.z1 - o.z,
          p.cutouts.map(hole => ({ x0: hole.x0 - o.x, x1: hole.x1 - o.x, z0: hole.z0 - o.z, z1: hole.z1 - o.z })), m.col, opt);
      } else {
        var me = box(gr, p.x0 - o.x, p.x1 - o.x, p.y0 - o.y + dy, p.y1 - o.y + dy, p.z0 - o.z, p.z1 - o.z, m.col, opt);
      }
      if (me && p.tilt) me.rotation.x = p.tilt; // tilted shoe shelves
    } else if (p.k === "poly") {
      // a corner unit's pentagon boards: the only parts here that are not boxes
      polyBoard(gr, p, o, dy, m, opt);
    } else if (p.k === "cyl") {
      if (p.rx != null) opt.rx = p.rx;
      if (p.rz != null) opt.rz = p.rz;
      cyl(gr, p.x - o.x, p.y - o.y + dy, p.z - o.z, p.r, p.hgt, m.col, opt);
    } else if (p.k === "sph") {
      sph(gr, p.x - o.x, p.y - o.y + dy, p.z - o.z, p.r, m.col, opt);
    }
    if (grain.has(p.unit) && (role === "door" || role === "drawerFront"))
      gr.children.slice(before).forEach(function (child) { if (child.isMesh) continueGrain(child, p, grain.get(p.unit)); });
    if (runOwned(p)) gr.children.slice(before).forEach(function (child) { child.userData.runOwned = true; });
    if (BOARD_ROLES.includes(role) && it.id != null) {
      const id = cabinetPartIdentity(it.id, panelIds[index]);
      gr.children.slice(before).forEach(child => { child.userData.cabinetPanelId = id; });
    }
  });
  runtimeMeshes.set(g, {
    key: cabinetRuntimeMeshKey(it, L, S.parametric?.definitions?.[it.definitionId]),
    groups,
    children: g.children.slice(),
    catalogRevision,
    boards: boardsRevision(),
    textureRevision,
    missedTexture: textureMisses() !== missesBefore,
  });
}

/* The designer shows one unit: draw its stretch of what the run's first unit
   carries (worktop with its openings, cornice, light rail, equipment). The room draws
   the whole run from the first unit, so it never calls this. */
export function addRunParts(g, it) {
  const sp = it.cab, parts = runSliceParts(it, S.items);
  if (!parts.length) return;
  // the first unit built the run's own slab: show just its stretch of it
  g.children.filter((c) => c.userData.runOwned).forEach((c) => { g.remove(c); c.geometry?.dispose(); });
  const dy = sp.elev || 0, o = { x: 0, y: 0, z: 0 };
  for (const p of parts) {
    const m = matOf(p, sp), opt = Object.assign({}, m.opt), tex = it.texParts?.[p.mat === "top" ? "top" : "body"];
    if (tex) Object.assign(opt, { tex }, it.texScale ? { texScale: it.texScale } : {}, it.texBump != null ? { texBump: it.texBump } : {});
    if (p.k === "poly") polyBoard(g, p, o, dy, m, opt);
    else if (p.k === "cyl") cyl(g, p.x, p.y + dy, p.z, p.r, p.hgt, m.col, { ...opt, rx: p.rx });
    else if (p.cutouts?.length) slabWithHoles(g, p.x0, p.x1, p.y0 + dy, p.y1 + dy, p.z0, p.z1, p.cutouts, m.col, opt);
    else box(g, p.x0, p.x1, p.y0 + dy, p.y1 + dy, p.z0, p.z1, m.col, opt);
  }
  // the extra meshes belong to this build, so the door animation can reuse it
  const cached = runtimeMeshes.get(g);
  if (cached) cached.children = g.children.slice();
}
