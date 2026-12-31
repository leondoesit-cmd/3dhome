/* The clear floor area of a room that is not a plain empty rectangle: L-shaped,
   out of square, with a stub wall standing in it, or with a hole in its slab.
   room_area.js measures rectangles from their four faces and asks here for the
   rest. The answer is exact (polygon difference) or null, never an estimate:
   curved walls, walls without a full-height body, and traces that do not follow
   the wall axes stay unresolved. Pure geometry over plain data. */
import { polygonDifferenceArea } from "./polygon_area.js";
import { boundaryWallAt, roomBoundaries } from "./geometry/room_boundary.js";
import { wallLayerBands, wallLocationOffset } from "./wall_types.js";
import { jointContext, wallOutline } from "./geometry.js";
import { bevelEnd, branchEnd } from "./wall_junctions.js";
import { withWallDocument } from "./wall_context.js";

// Room tools also ask about detached documents. Resolve corners against
// their own walls and openings, without altering the saved boundary walk.
export function roomBevels(state, walls) {
  return withWallDocument({ ...state, walls, openings:state.openings || [] }, () => {
    const context = jointContext(null,walls), cuts = new Map();
    for (const w of walls) {
      const a = bevelEnd(w,w.a,undefined,context) || branchEnd(w,w.a,undefined,context);
      const b = bevelEnd(w,w.b,undefined,context) || branchEnd(w,w.b,undefined,context);
      if (a || b) cuts.set(w,{a,b,points:a?.bends || b?.bends ? wallOutline(w,undefined,context) : null});
    }
    return cuts;
  });
}

const NODE_EPS = 1e-3, PARALLEL = 1e-6;
const near = (p, q) => Math.abs(p.x - q.x) < NODE_EPS && Math.abs(p.z - q.z) < NODE_EPS;

function signedArea(pts) {
  let s = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) s += pts[j].x * pts[i].z - pts[i].x * pts[j].z;
  return s / 2;
}

/* How far each edge's wall reaches into the room. `side` is +1 when the
   interior lies along (-uz, ux), the direction a wall's lo/hi are measured in. */
function tracedEdges(pts, wallAt, outward = false) {
  const side = (Math.sign(signedArea(pts)) || 1) * (outward ? -1 : 1), edges = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    const length = Math.hypot(q.x - p.x, q.z - p.z);
    if (length < NODE_EPS) continue;
    const wall = wallAt(i, p, q);
    if (!wall) return null;
    const reach = (side > 0) === near(wall.a, p) ? wall.hi : -wall.lo;
    if (!(reach >= 0)) return null;
    const ux = (q.x - p.x) / length, uz = (q.z - p.z) / length;
    const forward = near(wall.a,p);
    const corner = (forward ? wall.bevel?.a : wall.bevel?.b)?.[side];
    const end = forward ? wall.bevel?.b : wall.bevel?.a;
    edges.push({ p, ux, uz, nx: -uz * side, nz: ux * side, reach, corner, stop:end?.bends && end[-side] });
  }
  return edges;
}

// Only bare outer traces lack a walk. An island must always use its saved
// edge, even when a second wall occupies exactly the same line.
function boundaryEdges(pts, walls, loop, wallById) {
  if (!loop?.nidx) {
    if (loop?.inner) return null;
    return tracedEdges(pts, (_,p,q) => walls.find(w =>
      near(w.a,p) && near(w.b,q) || near(w.a,q) && near(w.b,p)));
  }
  const byId = new Map(walls.map(w=>[w.id,w]));
  return tracedEdges(pts, i => {
    const w = boundaryWallAt(loop,i,wallById);
    return w && byId.get(String(w.id));
  }, loop.inner);
}

/* A wall's body ends square at its node, so where the room turns around an
   outside corner the two bodies leave a notch that the built, mitred corner
   fills. One pair of triangles per corner; null when a corner is too sharp for
   the mitre to mean anything. */
function cornerWedges(edges, face) {
  const wedges = [];
  for (let i = 0; i < edges.length; i++) {
    const e = edges[(i + edges.length - 1) % edges.length], f = edges[i];
    const corner = f.corner || e.stop;
    if (corner) {
      // This cut is already in both bodies. A square-end wedge would put
      // back the part of the bevel that disappeared.
      if (face && (!face.length || !near(face.at(-1),corner))) face.push(corner);
      continue;
    }
    const turn = e.ux * f.uz - e.uz * f.ux;
    if (Math.abs(turn) < PARALLEL) {
      if (face) {
        // Parallel fragments can change thickness at the junction.
        const at = line => ({x:f.p.x+line.nx*line.reach,z:f.p.z+line.nz*line.reach});
        if (!near(at(e),at(f))) face.push(at(e));
        face.push(at(f));
      }
      continue;
    }
    // the point at distance e.reach from one face line and f.reach from the other
    const along = (f.reach - e.reach * (e.nx * f.nx + e.nz * f.nz)) / (e.ux * f.nx + e.uz * f.nz);
    const node = f.p;
    const tip = { x: node.x + e.nx * e.reach + e.ux * along, z: node.z + e.nz * e.reach + e.uz * along };
    if (Math.hypot(tip.x - node.x, tip.z - node.z) > 3 * (e.reach + f.reach) + NODE_EPS) return null;
    face?.push(tip);
    wedges.push([node, { x: node.x + e.nx * e.reach, z: node.z + e.nz * e.reach }, tip],
      [node, tip, { x: node.x + f.nx * f.reach, z: node.z + f.nz * f.reach }]);
  }
  return wedges;
}

// The floor side of an island follows the same outside mitres as its area.
// Use authored nodes for the offsets, since the displayed axes already
// include the datum. Retain the traced ring for an unsupported boundary.
export function roomHoleFaces(state, room) {
  if (!room.holeNodes?.length) return room.holes || [];
  const bevels = roomBevels(state,state.walls);
  const byId = new Map(state.walls.map(w=>[String(w.id),w]));
  const catalog = {wallTypes:state.wallTypes,walls:[]};
  return roomBoundaries(room).slice(1).map(loop=>{
    const points = loop.nidx.map(n=>state.nodes[n]), face = [];
    const edges = tracedEdges(points, i=>{
      const original = boundaryWallAt(loop,i,id=>byId.get(id));
      if (!original) return null;
      const w = {...original}, bands = wallLayerBands(w,catalog), offset = wallLocationOffset(w,catalog);
      return {a:state.nodes[w.a], bevel:bevels.get(original),
        lo:offset+Math.min(...bands.map(b=>b.start)),hi:offset+Math.max(...bands.map(b=>b.end))};
    },true);
    return edges && cornerWedges(edges,face) && face.length>=3 ? face : loop.pts;
  });
}

/* Free-standing walls that close on themselves hold a room of their own, whose
   floor is not this room's. */
export function closesOnItself(walls) {
  const nodes = [], parent = [];
  const id = p => {
    let i = nodes.findIndex(n => near(n, p));
    if (i < 0) { i = nodes.push(p) - 1; parent.push(i); }
    return i;
  };
  const root = i => { while (parent[i] !== i) i = parent[i]; return i; };
  for (const wall of walls) {
    const a = root(id(wall.a)), b = root(id(wall.b));
    if (a === b) return true;
    parent[a] = b;
  }
  return false;
}

/* pts: the room outline along the wall axes. own / inside: the walls the
   outline follows and any others standing in the room, each
   {a, b, lo, hi, points}: axis ends, face offsets along (-uz, ux), body.
   voids: slab-opening polygons. Keep the operands for solid exports. */
export function clearFloorShape({ pts, own, inside = [], voids = [], holes = [], loops = [], wallById }) {
  if (!Array.isArray(pts) || pts.length < 3 || !holes.length && closesOnItself(inside)) return null;
  const edges = boundaryEdges(pts, own, loops[0], wallById);
  if (!edges || edges.length < 3) return null;
  const wedges = cornerWedges(edges);
  if (!wedges) return null;
  // On an island the face looking into this room is the OUTSIDE face.
  // Union the mitres, bodies, floor cutouts and slab voids before subtracting.
  for (const [i,hole] of holes.entries()) {
    const boundary = loops[i+1] && boundaryEdges(hole, inside, loops[i+1], wallById);
    const corners = boundary && cornerWedges(boundary);
    if (!corners) return null;
    wedges.push(...corners);
  }
  // A union of cuts can consume the entire floor. Preserve both zero and
  // polygonDifferenceArea's null for invalid input.
  const cuts = [...own.map(w => w.points), ...inside.map(w => w.points), ...wedges, ...holes, ...voids];
  return { pts, cuts, area: polygonDifferenceArea([pts], cuts) };
}

export function clearShapeArea(input) {
  return clearFloorShape(input)?.area ?? null;
}
