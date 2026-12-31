import { inRoom, roomBoundaries, roomsOnSides } from "../geometry/room_boundary.js";
import { sceneLists } from "../floor_scene.js";
/* What every quantity, estimate, schedule, acoustic, daylight and IFC figure is
   computed from: one plain description of each storey and of each room on it.

   Areas are the app's own numbers (js/room_area.js, the same call the room
   label and inspector make). A reference estimate subtracts slab cuts and
   is never used around an island, where it would count the inner floor twice.
   The inner outline used
   for perimeters, wall faces and slabs is the traced room offset inward by each
   wall's own reach. Pure: everything comes from the scene passed in. */
import { sceneCycles } from "../geometry/room_cycles.js";
import { wallAxisNodes } from "../geometry.js";
import { roomClearFloor } from "../room_area.js";
import { polygonDifferenceArea } from "../polygon_area.js";
import { openingCorners } from "../slab_openings.js";
import { roomMeasurements, roomInteriorCorners } from "../room_summary.js";
import { wallCurveGeom, projectToWall, pointAtWall, tangentAtWall, normalizeWallKind, normalizeWallProfile, verticalSegments, wallProfileHeight } from "../wall_curves.js";
import { wallLayerBands } from "../wall_types.js";
import { roomTypeOf } from "../room_types.js";
import { roomDisplayName } from "../generator/room_names.js";
import { roomPreset } from "../room_presets.js";

export const OUTDOOR_ROOM_TYPES = Object.freeze(["balcony", "terrace", "serviceBalcony"]);
export const WET_ROOM_TYPES = Object.freeze(["bathroom", "ensuite", "wc"]);

/* A stored storey (floor.scene, saved with `spatial`) in the live field names. */
export function sceneFromStored(data) {
  const d = data || {};
  const { nodes, walls, wallTypes, openings, items, slabOpenings, rooms } = sceneLists(d);
  return {
    nodes, walls, wallTypes, openings, items, slabOpenings, roomMeta: rooms,
    floorTex: d.floorTex || "wood", wallColor: d.wallColor,
  };
}

/* Every storey of the project, lowest first. The active one is the live state
   (its stored copy is stale while it is being edited). */
export function projectStoreys(state) {
  const ws = state.workspace || {};
  const floors = Array.isArray(ws.floors) ? ws.floors.filter(Boolean) : [];
  if (!floors.length) return [{ id: ws.activeFloor || "floor-1", name: "", elevation: 0, active: true, scene: state }];
  return floors.map((floor) => ({
    id: floor.id, name: floor.name || "", elevation: Number(floor.elevation) || 0,
    active: floor.id === ws.activeFloor,
    scene: floor.id === ws.activeFloor ? state : sceneFromStored(floor.scene),
  })).sort((a, b) => a.elevation - b.elevation);
}

export function polygonArea(pts) {
  let s = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) s += pts[j].x * pts[i].z - pts[i].x * pts[j].z;
  return s / 2;
}

function distanceToOutline(point, pts) {
  let best = Infinity;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length], dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz;
    const t = l2 ? Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.z - a.z) * dz) / l2)) : 0;
    best = Math.min(best, Math.hypot(point.x - a.x - t * dx, point.z - a.z - t * dz));
  }
  return best;
}

export function wallBodyHeight(wall, wallTypes) {
  const segments = verticalSegments(wall, new Map((wallTypes || []).map((type) => [type.id, type])));
  const height = segments.reduce((sum, s) => sum + (s.solid === false ? 0 : Math.max(0, s.top - s.bottom)), 0);
  return height || (normalizeWallKind(wall) === "roomDivider" ? 0 : Number(wall.height) || 270);
}

export function wallReach(wall, scene) {
  if (normalizeWallKind(wall) === "roomDivider") return { lo: 0, hi: 0 };
  const bands = wallLayerBands(JSON.parse(JSON.stringify(wall)), { wallTypes: JSON.parse(JSON.stringify(scene.wallTypes || [])), walls: [] });
  return { lo: Math.min(...bands.map((b) => b.start)), hi: Math.max(...bands.map((b) => b.end)) };
}

/* The room's walls-inner outline and, per edge, the wall it lies on. */
export function innerOutline(scene, room) {
  const { pts, inner, ids: wallIds } = room;
  // A reverse walk is offset outwards, toward the containing room.
  const side = (Math.sign(polygonArea(pts)) || 1) * (inner ? -1 : 1);
  const ids = new Set(wallIds || String(room.key).split(","));
  const walls = scene.walls.filter((w) => ids.has(String(w.id)))
    .map((wall) => ({ wall, nodes: wallAxisNodes(wall, scene.nodes, scene), reach: wallReach(wall, scene) }));
  const traced = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length], length = Math.hypot(q.x - p.x, q.z - p.z);
    if (length < 0.05) continue;
    const ux = (q.x - p.x) / length, uz = (q.z - p.z) / length, nx = -uz * side, nz = ux * side;
    let best = null;
    for (const entry of walls) {
      const hit = projectToWall(entry.wall, (p.x + q.x) / 2, (p.z + q.z) / 2, entry.nodes);
      if (hit && (!best || hit.d < best.d)) best = { d: hit.d, hit, entry };
    }
    let reach = 0, wall = null;
    if (best) {
      const t = best.hit.tangent, toward = -t.z * nx + t.x * nz;
      reach = Math.max(0, toward >= 0 ? best.entry.reach.hi : -best.entry.reach.lo);
      wall = best.entry.wall;
    }
    traced.push({ p, q, ux, uz, nx, nz, reach, wall });
  }
  const shift = (edge, point) => ({ x: point.x + edge.nx * edge.reach, z: point.z + edge.nz * edge.reach });
  const points = [], edges = [];
  const push = (point, edge) => { points.push(point); edges.push(edge); };
  for (let i = 0; i < traced.length; i++) {
    const before = traced[(i + traced.length - 1) % traced.length], edge = traced[i], node = edge.p;
    const a = shift(before, node), b = shift(edge, node);
    const cross = before.ux * edge.uz - before.uz * edge.ux;
    if (Math.abs(cross) > 1e-4) {
      const t = ((b.x - a.x) * edge.uz - (b.z - a.z) * edge.ux) / cross;
      const meet = { x: a.x + before.ux * t, z: a.z + before.uz * t };
      if (Math.hypot(meet.x - node.x, meet.z - node.z) <= 3 * (before.reach + edge.reach) + 1) { push(meet, edge); continue; }
    }
    // parallel (or a needle corner): the step between the two faces is wall too
    if (Math.hypot(b.x - a.x, b.z - a.z) > 0.05) push(a, edge);
    push(b, edge);
  }
  return { points, edges: points.map((from, i) => {
    const to = points[(i + 1) % points.length], edge = edges[i];
    return { a: from, b: to, length: Math.hypot(to.x - from.x, to.z - from.z), wall: edge.wall, nx: edge.nx, nz: edge.nz };
  }) };
}

function openingPose(scene, opening, wall) {
  const nodes = wallAxisNodes(wall, scene.nodes, scene);
  const point = pointAtWall(wall, Number(opening.s) || 0, nodes), tangent = tangentAtWall(wall, Number(opening.s) || 0, nodes);
  return point && tangent ? { point, tangent } : null;
}

/* The room's openings, each with the direction into this room and whether the
   other side of its wall is outdoors (no room there, or a balcony/terrace). */
function roomOpenings(scene, room, loops, rooms) {
  const out = [];
  for (const opening of scene.openings || []) {
    const wall = scene.walls.find((w) => w.id === opening.wall);
    if (!wall) continue;
    const pose = openingPose(scene, opening, wall);
    if (!pose || !loops.some(loop => loop.ids.includes(String(wall.id)) && distanceToOutline(pose.point, loop.pts) <= 6)) continue;
    const nx = -pose.tangent.z, nz = pose.tangent.x;
    const reach = wallReach(wall, scene), thick = Math.max(1, reach.hi - reach.lo);
    const { a, b } = roomsOnSides(rooms, wall, pose.point, { x: nx, z: nz }, thick + 5);
    const sign = a === room ? 1 : -1;
    const other = sign === 1 ? b : a;
    const otherType = other ? roomTypeOf(scene.roomMeta?.[other.key]) : null;
    out.push({
      id: opening.id, type: opening.type || "door", width: Number(opening.width) || 0, height: Number(opening.height) || 0,
      sill: Number(opening.sill) || 0, wallId: wall.id, point: pose.point, tangent: pose.tangent, inward: { x: nx * sign, z: nz * sign },
      thickness: thick, exterior: !other || OUTDOOR_ROOM_TYPES.includes(otherType), toOutdoorRoom: !!other && OUTDOOR_ROOM_TYPES.includes(otherType),
    });
  }
  return out;
}

/* Walls whose corners exist; anything else has no geometry to report. */
export const solidWalls = (scene) => (scene.walls || []).filter((w) => scene.nodes?.[w.a] && scene.nodes[w.b]);

function sceneEnclosures(scene) {
  const walls = solidWalls(scene);
  return walls.length ? sceneCycles(scene, walls) : [];
}

export function sceneRooms(scene, enclosures = sceneEnclosures(scene)) {
  return enclosures.filter(room => !scene.roomMeta?.[room.key]?.noRoom);
}

/* The face under a sloped or stepped top, up to the ceiling, in cm². */
function shapedFace(scene, wall, length, ceilH) {
  const L = wall && wallCurveGeom(wall, wallAxisNodes(wall, scene.nodes, scene))?.length, shaped = L && { ...wall, length: L };
  if (!L || !normalizeWallProfile(shaped).length) return undefined;
  const steps = 240, at = (i) => Math.min(ceilH, wallProfileHeight(shaped, L * i / steps, wall.height));
  let sum = 0;
  for (let i = 0; i < steps; i++) sum += (at(i) + at(i + 1)) / 2;
  return length * sum / steps;
}

/* Facts for every room of one storey. Lengths in cm, areas in m². */
export function roomFacts(scene, { includeFloorShape = false } = {}) {
  const enclosures = sceneEnclosures(scene);
  const rooms = sceneRooms(scene, enclosures);
  const voids = (scene.slabOpenings || []).map(openingCorners);
  return rooms.map((room, index) => {
    const meta = scene.roomMeta?.[room.key] || {}, type = roomTypeOf(meta);
    const clear = roomClearFloor(scene, room);
    const loops = roomBoundaries(room), outlines = loops.map(loop => innerOutline(scene, loop));
    const measure = roomMeasurements(scene, room);
    const rect = measure && roomInteriorCorners(measure);
    const edges = outlines.flatMap(outline => outline.edges).map((edge) => {
      const kind = edge.wall ? normalizeWallKind(edge.wall) : "normal";
      const bodiless = !edge.wall || kind === "roomDivider" || kind === "railing";
      const area = bodiless ? undefined : shapedFace(scene, edge.wall, edge.length, room.ceilH);
      return {
        a: edge.a, b: edge.b, length: edge.length, nx: edge.nx, nz: edge.nz, kind, wallId: edge.wall?.id ?? null,
        height: bodiless ? 0 : Math.min(room.ceilH, wallBodyHeight(edge.wall, scene.wallTypes)),
        ...(area === undefined ? {} : { area }),
      };
    });
    const openings = roomOpenings(scene, room, loops, enclosures);
    const estimate = clear.area == null && !room.holes?.length
      ? (voids.length ? polygonDifferenceArea([room.pts], voids) : room.area) : null;
    const areaM2 = estimate == null ? clear.area : estimate / 10000;
    return {
      key: room.key, index: index + 1, name: roomDisplayName(meta), type, preset: type ? roomPreset(type) : null,
      outdoor: OUTDOOR_ROOM_TYPES.includes(type), areaM2, reference: clear.area == null, estimated: estimate != null,
      grossAreaM2: room.area / 10000,
      outline: rect || outlines[0].points, axisOutline: room.pts, edges, openings,
      ...(includeFloorShape && clear.shape ? { floorShape: clear.shape } : {}),
      ...(room.holes ? { axisHoles: room.holes, holes: outlines.slice(1).map(o => o.points) } : {}),
      perimeterCm: edges.reduce((sum, e) => sum + e.length, 0), heightCm: room.ceilH,
      volumeM3: areaM2 == null ? null : areaM2 * room.ceilH / 100, floor: meta.floorTex ? "custom" : meta.floor || scene.floorTex || "wood",
      wallColor: meta.wall ?? scene.wallColor, wallFinish: meta.wallFinish || (WET_ROOM_TYPES.includes(type) ? "tile" : "paint"),
      center: { x: room.cx, z: room.cz },
      items: (scene.items || []).filter((it) => inRoom(room, it.x, it.z)),
    };
  });
}

/* A wall body's footprint as a polygon, mitred into the one neighbour at a
   corner and cut back to the face of a wall that runs through the joint. */
export function wallFootprint(scene, wall) {
  const nodes = wallAxisNodes(wall, scene.nodes, scene), geom = wallCurveGeom(wall, nodes);
  if (!geom) return null;
  const { lo, hi } = wallReach(wall, scene);
  if (geom.kind !== "line") {
    const steps = Math.max(8, Math.ceil(Math.abs(geom.sweep) / (Math.PI / 36))), left = [], right = [];
    for (let i = 0; i <= steps; i++) {
      const s = geom.length * i / steps, p = pointAtWall(wall, s, nodes), t = tangentAtWall(wall, s, nodes);
      left.push({ x: p.x - t.z * hi, z: p.z + t.x * hi });
      right.push({ x: p.x - t.z * lo, z: p.z + t.x * lo });
    }
    return left.concat(right.reverse());
  }
  const u = { x: geom.ux, z: geom.uz }, n = { x: -u.z, z: u.x };
  const corner = (end, offset) => {
    const node = end === "a" ? wall.a : wall.b, point = end === "a" ? geom.a : geom.b;
    const away = end === "a" ? 1 : -1;
    const square = { x: point.x + n.x * offset, z: point.z + n.z * offset };
    const others = scene.walls.filter((w) => w !== wall && (w.a === node || w.b === node) && normalizeWallKind(w) !== "roomDivider")
      .map((w) => {
        const far = scene.nodes[w.a === node ? w.b : w.a], here = scene.nodes[node];
        const length = Math.hypot(far.x - here.x, far.z - here.z) || 1;
        return { wall: w, x: (far.x - here.x) / length, z: (far.z - here.z) / length };
      });
    if (!others.length) return square;
    const mine = { x: u.x * away, z: u.z * away };
    const opposed = (p, q) => p.x * q.x + p.z * q.z < -0.999;
    // a stem meeting a run that continues through the joint butts into its face
    const through = others.find((o) => others.some((p) => p !== o && opposed(o, p)));
    const stem = through && !others.some((o) => opposed(mine, o));
    if (others.length > 1 && !stem) return square;
    const other = stem ? through : others[0], cross = mine.x * other.z - mine.z * other.x;
    if (Math.abs(cross) < 0.05) return square;
    const reach = wallReach(other.wall, scene), half = (reach.hi - reach.lo) / 2;
    // the neighbour's face on the matching side: inner meets inner, outer outer
    const dot = mine.x * other.x + mine.z * other.z, qx = mine.x - dot * other.x, qz = mine.z - dot * other.z;
    const inner = stem || n.x * offset * other.x + n.z * offset * other.z > 0;
    const h = (inner ? half : -half) / (Math.hypot(qx, qz) || 1);
    const t = ((qx * h - n.x * offset) * other.z - (qz * h - n.z * offset) * other.x) / cross;
    const limit = (half + Math.abs(offset)) * 3, shift = Math.max(-limit, Math.min(limit, t));
    return { x: square.x + mine.x * shift, z: square.z + mine.z * shift };
  };
  return [corner("a", lo), corner("b", lo), corner("b", hi), corner("a", hi)];
}
