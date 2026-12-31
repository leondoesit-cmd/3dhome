/* The project, every storey, as the plain model js/quant/ifc.js writes.
   Walls being demolished and room dividers are left out; heights of furniture
   come from the built pieces (itemSpan), their shape is the footprint box. */
import { projectStoreys, roomFacts, wallFootprint, wallBodyHeight, wallReach, solidWalls, polygonArea } from "./facts.js";
import { polygonCells } from "../polygon_area.js";
import { wallAxisNodes } from "../geometry.js";
import { pointAtWall, tangentAtWall, normalizeWallKind, normalizeWallProfile, wallCurveGeom } from "../wall_curves.js";
import { wallPhase } from "../wall_types.js";
import { floorSurface, openingCorners } from "../slab_openings.js";
import { baseProfile, wallVerticalAt } from "../wall_vertical.js";

const SLAB_CM = 15, LEAF_CM = 4;

function band(point, tangent, width, from, to) {
  const n = { x: -tangent.z, z: tangent.x };
  const at = (along, across) => ({ x: point.x + tangent.x * along + n.x * across, z: point.z + tangent.z * along + n.z * across });
  return [at(-width / 2, from), at(width / 2, from), at(width / 2, to), at(-width / 2, to)];
}

/* A straight wall whose top or foot is not level, as its outline in elevation
   (s along the axis from end a, y up). null for a level wall, and for a curved
   one, which stays a box at its full height. */
function slopedOutline(wall, nodes, { lo, hi }) {
  const geom = wallCurveGeom(wall, nodes);
  if (!geom || geom.kind !== "line" || !(geom.length > 0)) return null;
  const length = geom.length;
  const stations = [0, length, ...normalizeWallProfile({ ...wall, length }).map((p) => p.s), ...baseProfile(wall, length).map((p) => p.s)];
  const spans = [...new Set(stations)].sort((a, b) => a - b).map((s) => ({ s, ...wallVerticalAt(wall, s, length) }));
  if (spans.every((p) => Math.abs(p.top - spans[0].top) < 0.05 && Math.abs(p.bottom - spans[0].bottom) < 0.05)) return null;
  return {
    origin: pointAtWall(wall, 0, nodes), tangent: tangentAtWall(wall, 0, nodes), lo, hi,
    points: spans.map((p) => ({ s: p.s, y: p.bottom })).concat(spans.reverse().map((p) => ({ s: p.s, y: p.top }))),
  };
}

function wallModel(scene, wall, index, label) {
  const kind = normalizeWallKind(wall);
  if (kind === "roomDivider" || wallPhase(wall) === "demolition") return null;
  const footprint = wallFootprint(scene, wall);
  if (!footprint) return null;
  const height = wallBodyHeight(wall, scene.wallTypes), { lo, hi } = wallReach(wall, scene), nodes = wallAxisNodes(wall, scene.nodes);
  const openings = (scene.openings || []).filter((o) => o.wall === wall.id).map((o) => {
    const point = pointAtWall(wall, o.s, nodes), tangent = tangentAtWall(wall, o.s, nodes);
    if (!point || !tangent) return null;
    const sill = Math.max(0, Number(o.sill) || 0), high = Math.min(height, sill + (Number(o.height) || 0)), middle = (lo + hi) / 2;
    return {
      id: o.id, kind: o.type, name: label.opening(o), width: Number(o.width) || 0, sill, height: high - sill,
      footprint: band(point, tangent, Number(o.width) || 0, lo - 1, hi + 1),
      leaf: band(point, tangent, Number(o.width) || 0, middle - LEAF_CM / 2, middle + LEAF_CM / 2),
    };
  }).filter(Boolean);
  return { id: wall.id, name: label.wall(wall, index), footprint, height, outline: slopedOutline(wall, nodes, { lo, hi }), railing: kind === "railing", openings };
}

// Slabs meet at wall axes. Spaces stop at the room-side faces, including
// the outside faces of islands. Clip the same openings against both surfaces.
function roomSolids(room, openings, label) {
  const slab = { id: room.key, name: label.room(room), footprint: room.axisOutline, thickness: SLAB_CM };
  const space = {
    id: room.key, name: String(room.index), longName: label.room(room), footprint: room.outline, height: room.heightCm,
    estimated: room.estimated, areaM2: room.areaM2, perimeterM: room.perimeterCm / 100, volumeM3: room.volumeM3,
    finishes: { floor: label.finish(room.floor), wall: label.wallFinish(room.wallFinish) },
  };
  // Export stored cuts at their measured sizes, independent of the drawing tool's minimum.
  const structural = floorSurface({ pts: room.axisOutline, holes: room.axisHoles }, openings, { includeVoids: true, minSize: 0 });
  const clear = floorSurface({ pts: room.outline, holes: room.holes }, openings, { minSize: 0 });
  if (structural.cells) slab.cells = structural.cells;
  else if (room.axisHoles?.length) slab.holes = structural.holes;
  else slab.voids = structural.voids;

  // A slab's IfcRelVoidsElement does not cut the separate IfcSpace solid.
  // Prefer compact profiles. If they miss material (e.g. a partition that
  // ends inside the room), sweep the same union of cuts as the net quantity.
  const shape = room.floorShape;
  if (shape) {
    const sum = loops => loops.reduce((a, p) => a + Math.abs(polygonArea(p)), 0);
    const area = clear.cells ? sum(clear.cells) : Math.abs(polygonArea(room.outline)) - sum(clear.holes);
    if (Math.abs(area - shape.area) > 1e-6) {
      space.cells = polygonCells(shape.pts, shape.cuts);
      return { slab, space };
    }
  }
  Object.assign(space, clear);
  return { slab, space };
}

/* label: { floor(storey, i), wall(wall, i), opening(o), room(facts), roomType(facts),
   item(item), finish(id), wallFinish(id) }; itemSpan(item) -> { lo, hi } cm. */
export function ifcModel(state, { label, itemSpan, timestamp }) {
  const storeys = projectStoreys(state).map((storey, levelIndex) => {
    const scene = storey.scene, rooms = roomFacts(scene, { includeFloorShape: true });
    const solids = rooms.map(room => roomSolids(room, scene.slabOpenings || [], label));
    return {
      id: storey.id, name: label.floor(storey, levelIndex), elevation: storey.elevation,
      walls: solidWalls(scene).map((wall, i) => wallModel(scene, wall, i, label)).filter(Boolean),
      slabs: solids.map(({ slab }) => slab),
      spaces: solids.map(({ space }) => space),
      items: (scene.items || []).filter((it) => it.w > 0 && it.d > 0).map((it) => {
        const span = itemSpan(it);
        return { id: it.id, type: it.type, name: label.item(it), footprint: openingCorners(it), bottom: span.lo, height: span.hi - span.lo };
      }),
    };
  });
  return { name: state.workspace?.name || "Home project", key: state.workspace?.documentKey || state.workspace?.id || "home", timestamp, storeys };
}
