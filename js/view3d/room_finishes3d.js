/* The 3D view's room finishes: the automatic baseboard, the skirting, cornices
   and finish zones a wall carries, and the designed ceilings with their cove
   lights. The shapes come from js/room_finishes.js, js/wall_finish_zones.js and
   js/room_ceiling.js; this piece only makes meshes, materials and lights.

   What stands on a wall hangs in that wall's group, so the cutaway, the
   see-through walls and the x-ray treat it as part of the wall. Everything of
   one finish is one mesh: a wall gets one per finish, a ceiling one or two. */
import { wallXrayOpacity } from "../build3d_prefs.js";
import { pointInPoly, roomHidden, roomName } from "../geometry.js";
import { clipCeilingBuffer, bufferArea, COVE_LAMP, COVE_YIELD, ceilingGeometry, ceilingOf, coveFalloff, distanceToLoop, limitCoveLights } from "../room_ceiling.js";
import { corniceOf, newBuffer, paintCoats, skirtingOf, trimBuffer, wallRoomFaces, wallTrims } from "../room_finishes.js";
import { S } from "../state.js";
import { THREE } from "../three_lazy.js";
import { phaseWallDemolish, effectivePhaseView } from "../phase_view.js";
import { wallPhase } from "../wall_types.js";
import { resolvedZones, wallZones, zoneArea, zoneBuffer, zoneScale } from "../wall_finish_zones.js";
import { materialFromRef } from "../material_library.js";
import { paintRoughness } from "../material_finishes.js";
import { facesDiffer, wallPaperCoat } from "../wall_face_finish.js";
import { ceilingDrawn } from "./hidden_ceilings.js";
import { ghostSwap } from "./items_layers.js";
import { driveFixture, installFixture } from "./lighting.js";
import { clipBelow, cutH, wallBandFinish } from "./site_cutaway.js";
import { trackSurfaceMaterial } from "./surface_refresh.js";
import { mepXray } from "./walk_mode.js";
import { releaseItemLights, takeLight } from "./wall_build.js";
import { itemsRoot, structureRoot, walk } from "../view3d.js";

const WHITE = 0xf3efe6;

export const triangulateOutline = pts => THREE.ShapeUtils.triangulateShape(pts.map(p => new THREE.Vector2(p.x, p.z)), []);

function geometryOf(buf) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(buf.pos, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(buf.nrm, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(buf.uv, 2));
  return geo;
}

/* uv everywhere here is in cm, as on the walls, so a finish repeats at size. */
function finishMaterial(look, fallback, rough, xray) {
  const color = look.color ?? fallback, tex = look.tex || null;
  const scale = look.scale || materialFromRef(tex)?.sizeCm || 200;
  const build = () => {
    const roughness = look.sheen ? paintRoughness(look.sheen) : rough;
    return wallBandFinish({ texScale: scale, texBump: look.bump, sheen: look.sheen }, tex, color, { roughness }, false, xray);
  };
  return tex && !xray ? trackSurfaceMaterial(build) : build();
}

const demolished = w => phaseWallDemolish(wallPhase(w), effectivePhaseView(S.phaseView, S.walls));

const roomPaint = key => S.roomMeta?.[key]?.wall ?? S.wallColor;

/* Does this wall carry more than the automatic baseboard? Such a wall is built
   fresh each time: the reuse key knows nothing of its rooms' settings. */
export function wallDressed(w) {
  if (wallZones(w).length) return true;
  if (facesDiffer(w)) return true;
  const faces = wallRoomFaces(w);
  if (!w.tex && faces.some(f => roomPaint(f.room.key) !== roomPaint(faces[0].room.key))) return true;
  return faces.some(f => { const m = S.roomMeta?.[f.room.key]; return !!(skirtingOf(m) || corniceOf(m)); });
}

/* The baseboard every straight wall gets until its room says otherwise: one
   board through the wall, showing on both faces. */
export function addAutoSkirting(w, g, shapes, depth, mitre, color, xray) {
  if (!shapes.length) return;
  const own = wallTrims(w).own;
  if (own[1] && own[-1]) return;
  const z0 = own[-1] ? 0 : -depth / 2, z1 = own[1] ? 0 : depth / 2;
  const geo = new THREE.ExtrudeGeometry(shapes, { depth: z1 - z0, bevelEnabled: false });
  geo.translate(0, 0, z0);
  mitre(geo);
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.9, flatShading: true });
  if (xray) { mat.transparent = true; mat.opacity = wallXrayOpacity(); mat.depthWrite = false; mat.userData.wallXray = true; }
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = mesh.castShadow = !xray;
  g.add(mesh);
}

/* Skirting, cornices and finish zones of a wall, into its finished group. */
export function dressWall(w, group, wallColor) {
  if (!group?.userData || group.userData.wall !== w || !wallDressed(w) || demolished(w)) return;
  const xray = mepXray("walls"), looks = new Map(), faces = wallRoomFaces(w);
  function look(key, spec, fallback, rough) {
    if (!looks.has(key)) looks.set(key, { spec, fallback, rough, buf: newBuffer(), zones: [] });
    return looks.get(key);
  }
  const board = new THREE.Color(wallColor).multiplyScalar(0.8).getHex();
  wallTrims(w).trims.forEach(t => {
    const fallback = t.kind === "skirting" ? board : WHITE, key = [t.spec.tex || t.spec.color || fallback, t.spec.scale, "trim"].join("|");
    trimBuffer(t, look(key, t.spec, fallback, 0.6).buf);
  });
  resolvedZones(w, S.openings, paintCoats(w, wallColor, roomPaint)).forEach(r => {
    const z = wallPaperCoat(w,r.zone), coat = String(z.id).startsWith("paint:");
    const buf = zoneBuffer(w, r), scale = zoneScale(z);
    const key = [z.tex || z.color, z.tex && scale, z.bump, coat ? "coat" + (z.sheen || "") : "zone"].join("|");
    const one = look(key, { ...z, scale }, WHITE, coat ? paintRoughness(w.sheen) : 0.75);
    for (const k of ["pos", "nrm", "uv"]) for (const v of buf[k]) one.buf[k].push(v);
    one.zones.push({ side: z.side, area: zoneArea(w, r), room: faces.find(f => f.side === z.side)?.room.key });
  });
  const dress = new THREE.Group();
  looks.forEach(l => {
    if (!l.buf.pos.length) return;
    const mesh = new THREE.Mesh(geometryOf(l.buf), finishMaterial(l.spec, l.fallback, l.rough, xray));
    mesh.castShadow = !xray && !l.zones.length; // a finish lies on the wall that casts
    mesh.receiveShadow = !xray;
    if (l.zones.length) mesh.userData.finishZones = l.zones;
    dress.add(mesh);
  });
  // the shapes are in plan space; the group has the wall's own frame
  group.updateMatrix();
  dress.applyMatrix4(group.matrix.clone().invert());
  dress.updateMatrix();
  dress.children.forEach(m => m.geometry.applyMatrix4(dress.matrix));
  dress.position.set(0, 0, 0); dress.quaternion.identity(); dress.scale.set(1, 1, 1);
  if (cutH() < w.height) clipBelow(dress, cutH());
  [...dress.children].forEach(m => group.add(m));
}

const triangleArea = (pos, at) => bufferArea({ pos: pos.slice(at, at + 9) });

/* ---- ceilings ---- */
const coveRigs = new Map(); // room key → {group, sig}
let coves = new Map(); // room key → the cove of the last build

export function buildCeilings(rooms) {
  coves = new Map();
  const shown = ceilingDrawn(S, walk) && !isFinite(cutH()), xray = mepXray("ceiling");
  rooms.forEach(room => {
    const spec = ceilingOf(S.roomMeta?.[room.key]);
    if (!spec || roomHidden(room.key)) return;
    const { parts, cove } = ceilingGeometry(room, spec, triangulateOutline);
    // a dark strip keeps its lights at zero: a changed set of lights recompiles every material
    if (cove) coves.set(room.key, { room, spec, cove });
    // from outside, with the ceilings off, the slab alone keeps the shadows
    if (!shown) return;
    parts.forEach(part => {
      if (!part.buf.pos.length) return;
      const mesh = new THREE.Mesh(geometryOf(part.buf), finishMaterial(part, WHITE, 0.9, xray));
      mesh.castShadow = mesh.receiveShadow = !xray;
      // what faces the floor stands for that much of the ceiling
      const down = part.buf.nrm.reduce((s, v, i) => i % 9 === 1 && v < -0.9 ? s + triangleArea(part.buf.pos, i - 1) : s, 0);
      Object.assign(mesh.userData, { bounceArea: down, role: "ceilingDesign", roomKey: room.key, roomLabel: roomName(room.key) || "", ceilingPart: part.role });
      structureRoot.add(mesh);
    });
  });
}

/* The glow of the strip on the ceiling as a picture: one texel per few cm. */
function glowTexture(cove) {
  const xs = cove.panel.map(p => p.x), zs = cove.panel.map(p => p.z), x0 = Math.min(...xs), z0 = Math.min(...zs);
  const w = Math.max(...xs) - x0, d = Math.max(...zs) - z0, cell = Math.max(3, Math.max(w, d) / 160);
  const nx = Math.max(2, Math.ceil(w / cell)), nz = Math.max(2, Math.ceil(d / cell)), data = new Uint8Array(nx * nz * 4);
  let sum = 0, cells = 0;
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const x = x0 + (i + 0.5) / nx * w, z = z0 + (j + 0.5) / nz * d, v = coveFalloff(distanceToLoop(x, z, cove.loop), cove.height);
    if (pointInPoly(x, z, cove.panel) && !cove.holes.some(h => pointInPoly(x, z, h)) && !(cove.hole && pointInPoly(x, z, cove.hole))) { sum += v; cells++; }
    // stored in sRGB: the dark end needs the steps
    const byte = Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));
    data.set([byte, byte, byte, 255], (j * nx + i) * 4);
  }
  const tex = new THREE.DataTexture(data, nx, nz);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return { tex, mean: sum / (cells || 1), uv: (x, z) => [(x - x0) / w, (z - z0) / d] };
}

function dropRig(key) {
  const rig = coveRigs.get(key);
  if (!rig) return;
  ghostSwap(rig.group, false); // while the furniture is ghosted the meshes wear clones
  releaseItemLights(rig.group);
  rig.group.parent?.remove(rig.group);
  rig.group.traverse(o => { if (o.isMesh) { o.geometry.dispose(); o.material.emissiveMap?.dispose(); o.material.dispose(); } });
  coveRigs.delete(key);
}

/* The strip as the lamp the fixture code knows how to drive. */
const stripItem = ({ room, spec, cove }) => ({ id: "cove:" + room.key, type: "lightStrip", x: cove.lights[0].x, z: cove.lights[0].z, rot: 0, w: cove.length, d: 1, h: 1,
  lightOn: spec.led.on && spec.led.level > 0, lightI: spec.led.level, lightColor: spec.led.color });

function buildRig({ room, cove }) {
  const group = new THREE.Group(), origin = cove.lights[0];
  group.userData = { item: null, physicsRole: "ignore", cove: room.key, coveMeshes: [] };
  const surfaces = [], lamp = () => new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffffff, roughness: 1 });
  const glow = glowTexture(cove), strip = new THREE.Mesh(geometryOf(cove.strip), lamp());
  const flat = newBuffer(), outline = cove.panel.map(p => [p.x, p.z]);
  triangulateOutline(cove.panel).forEach(t => {
    let [a, b, c] = t.map(i => outline[i]);
    if ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) < 0) [b, c] = [c, b];
    for (const [x, z] of [a, b, c]) { flat.pos.push(x, cove.y, z); flat.nrm.push(0, -1, 0); flat.uv.push(...glow.uv(x, z)); }
  });
  const panel = new THREE.Mesh(geometryOf(clipCeilingBuffer(flat, cove.holes)), lamp());
  // the paint under the glow answers the room's own light as the slab does
  panel.material.color.setHex(WHITE).multiplyScalar(0.85);
  panel.material.emissiveMap = glow.tex;
  /* A lit ceiling is the lamp here: its share of the strip's flux is what the
     lights below carry, and what the camera sees on it is the same flux over
     its area. The map peaks at 1, so the level is raised by its mean. */
  surfaces.push({ material: panel.material, fraction: COVE_YIELD / glow.mean, area: cove.area, bulbIndex: 0 });
  surfaces.push({ material: strip.material, fraction: 1, area: cove.length * 2.2, bulbIndex: 0 });
  // the photo tracer has no lit pictures: it works the same falloff out itself
  panel.userData.photoGlow = { loop: cove.loop.flatMap(p => [p.x, p.z]), height: cove.height };
  for (const mesh of [panel, strip]) {
    mesh.material.userData.glow = true;
    mesh.castShadow = false;
    mesh.receiveShadow = mesh === panel;
    mesh.raycast = () => {}; // a click means the ceiling, the wall or the room
    mesh.position.set(-origin.x, 0, -origin.z);
    group.userData.coveMeshes.push(mesh);
    group.add(mesh);
  }
  group.position.set(origin.x, 0, origin.z);
  const parts = cove.lights.map(p => ({ position: new THREE.Vector3(p.x - origin.x, p.y, p.z - origin.z), fraction: COVE_YIELD / cove.lights.length,
    // a broad source: no crisp shadow to draw, so it asks for no shadow map
    radius: 25, sign: -1, angle: Math.PI / 2, penumbra: 1, pitch: 0, diffuseShade: true, bulbIndex: 0 }));
  installFixture(group, { parts, surfaces }, takeLight);
  // facing down only, also for the tracer, whose lamps otherwise shine all round
  group.fixture.lights.forEach(l => { l.userData.photoCone = { direction: [0, -1, 0], cone: [0, 1] }; });
  return group;
}

/* The lit coves, as fixtures among the furniture's: lighting.js finds them
   there, so they share its room masks, bounce, relighting and photo export. */
export function syncCoves() {
  const drawn = ceilingDrawn(S, walk) && !isFinite(cutH()) && !mepXray("ceiling");
  for (const key of [...coveRigs.keys()]) if (!coves.has(key)) dropRig(key);
  limitCoveLights([...coves.values()].map(c => c.cove));
  coves.forEach((entry, key) => {
    const { cove } = entry, sig = JSON.stringify([cove.y, cove.panel, cove.hole, cove.holes, cove.loop, cove.height, cove.lights]);
    let rig = coveRigs.get(key);
    if (rig?.sig !== sig || rig.group.parent !== itemsRoot) {
      dropRig(key);
      coveRigs.set(key, rig = { group: buildRig(entry), sig });
      itemsRoot.add(rig.group);
    }
    rig.group.userData.item = stripItem(entry);
    driveFixture(rig.group, rig.group.userData.item, COVE_LAMP);
    rig.group.userData.coveMeshes.forEach(mesh => { mesh.visible = drawn; mesh.userData.exportSkip = !drawn; });
  });
}
