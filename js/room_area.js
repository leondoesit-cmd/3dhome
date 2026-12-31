import { roomInteriorCorners, roomMeasurements } from './room_summary.js';
import { arcSectorsHitPolygon, normalizeWallKind, wallArcSectors, wallCurveGeom } from './wall_curves.js';
import { wallLayerBands, wallLocationOffset } from './wall_types.js';
import { roomTypeOf } from './room_types.js';
import { openingCorners } from './slab_openings.js';
import { polygonsOverlap } from './placement_resolver.js';
import { polygonBooleanArea } from './polygon_area.js';
import { clearFloorShape, closesOnItself, roomBevels } from './room_clear_shape.js';
import { roomCyclesOf } from './geometry.js';
import { boundaryWallIds, roomBoundaries } from './geometry/room_boundary.js';

// Geometric clear floor area, not a regulatory or whole-building measurement.
// An empty rectangle is measured from its faces; any other straight-walled room
// goes to room_clear_shape.js. Arcs and walls without a body stay unresolved.
const CONTACT_EPS = 1e-6;

function footprintBounds(points) {
  const xs = points.map(p => p.x), zs = points.map(p => p.z);
  return { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
}

function voidHitsRoom(opening, polygon) {
  const x = Number(opening?.x), z = Number(opening?.z);
  const w = Math.abs(Number(opening?.w)), d = Math.abs(Number(opening?.d));
  const rot = Number(opening?.rot);
  if (![x, z, w, d].every(Number.isFinite) || !(w > 0 && d > 0)) return false;
  return polygonsOverlap(polygon, openingCorners({ x, z, w, d, rot: Number.isFinite(rot) ? rot : 0 }), CONTACT_EPS);
}

// Rendering queries rooms individually. Reuse the analysis only after checking
// the complete JSON project inputs, including in-place layers/catalogue/node
// edits. A full-height opening at a node can remove a bevel's neighbour.
// Non-JSON node containers (supported by wallCurveGeom) use the uncached path.
const solidAnalyses = new WeakMap();
function withoutImages(key, value) {
  return typeof value === 'string' && value.startsWith('data:') ? undefined : value;
}
function projectSolidIndex(state, wallPool) {
  if (wallPool) return solidIndex(state, wallPool);
  if (!Array.isArray(state.nodes)) return solidIndex(state);
  const signature=JSON.stringify([state.nodes,state.walls,state.wallTypes || [],state.openings], withoutImages);
  const saved=solidAnalyses.get(state);
  if(saved?.signature===signature)return saved.index;
  const index=solidIndex(state);
  solidAnalyses.set(state,{signature,index});
  return index;
}

// Sorted x bounds plus prefix maxima let a room skip distant wall solids.
function solidIndex(state, walls = state.walls) {
  const bevels = roomBevels(state,walls);
  const catalog = JSON.parse(JSON.stringify({wallTypes:state.wallTypes || [],walls:[]}, withoutImages));
  const invalid = [], solids = [];
  for (const original of walls) {
    const wall = JSON.parse(JSON.stringify(original, withoutImages));
    const geom = wallCurveGeom(wall,state.nodes);
    if (!geom) { invalid.push(String(original.id)); continue; }
    const bands = wallLayerBands(wall,catalog);
    const offset = geom.kind === 'line' ? wallLocationOffset(wall, catalog) : 0;
    const lo = Math.min(...bands.map(b=>b.start))+offset;
    const hi = Math.max(...bands.map(b=>b.end))+offset;
    if (geom.kind !== 'line') {
      const sectors = wallArcSectors(geom, lo, hi);
      const radius = Math.max(...sectors.map(sector => sector.outer));
      solids.push({id:String(original.id),sectors,x0:geom.center.x-radius,x1:geom.center.x+radius,z0:geom.center.z-radius,z1:geom.center.z+radius});
    } else {
      const point = (p, d) => ({ x: p.x - geom.uz * d, z: p.z + geom.ux * d });
      const bevel = bevels.get(original);
      const points = bevel?.points || [bevel?.a?.[-1] ?? point(geom.a, lo), bevel?.b?.[1] ?? point(geom.b, lo),
        bevel?.b?.[-1] ?? point(geom.b, hi), bevel?.a?.[1] ?? point(geom.a, hi)];
      const bodiless = ['roomDivider','railing','half'].includes(normalizeWallKind(wall)), gone = ['demolition','demolish'].includes(wall.phase);
      solids.push({id:String(original.id),points,a:geom.a,b:geom.b,lo,hi,bodiless,gone,bevel,...footprintBounds(points)});
    }
  }
  solids.sort((a,b)=>a.x0-b.x0);
  const maxima = []; let maximum = -Infinity;
  for (const solid of solids) { maximum=Math.max(maximum,solid.x1); maxima.push(maximum); }
  return {invalid,solids,maxima,byId:new Map(walls.map(w=>[String(w.id),w]))};
}

function clearArea(state, room, getIndex, wallPool) {
  const measurement = roomMeasurements(state, room, wallPool);
  const polygon = roomInteriorCorners(measurement);
  if (!polygon) return {area:null, reason:'geometry'};
  const bounds = measurement.interiorBounds || footprintBounds(polygon);
  if ((state.slabOpenings || []).some((opening) => voidHitsRoom(opening, polygon))) return {area:null, reason:'voids'};
  const own = new Set(String(room.key).split(','));
  const {invalid,solids,maxima} = getIndex();
  if (invalid.some(id=>!own.has(id))) return {area:null,reason:'solids'};
  let low=0,high=solids.length;
  while(low<high){const mid=(low+high)>>>1;if(solids[mid].x0<=bounds.x1+CONTACT_EPS)low=mid+1;else high=mid;}
  for(let i=low-1;i>=0&&maxima[i]>=bounds.x0-CONTACT_EPS;i--){
    const solid=solids[i];
    if(own.has(solid.id))continue;
    if(solid.x1<bounds.x0-CONTACT_EPS||solid.z1<bounds.z0-CONTACT_EPS||solid.z0>bounds.z1+CONTACT_EPS)continue;
    const hits = solid.sectors ? arcSectorsHitPolygon(solid.sectors, polygon) : polygonsOverlap(polygon, solid.points, CONTACT_EPS);
    if (hits) return {area:null,reason:'solids'};
  }
  return {area:measurement.interior.width*measurement.interior.depth/10000,reason:null,bounds,polygon};
}

// The same question for a room clearArea() leaves open. Kept on the solid index,
// which is rebuilt whenever a node, wall or wall type changes.
function shapedArea(state, room, index, wallPool) {
  const voids = (state.slabOpenings || []).map(openingCorners);
  const key = JSON.stringify([room.key, room.pts, room.holes, room.edgeIds, room.holeWallIds, voids]), shapes = index.shapes ||= new Map();
  if (shapes.has(key)) return shapes.get(key);
  if (shapes.size >= 512) shapes.clear(); // dragging a slab opening asks for a new shape per step
  const own = new Set(String(room.key).split(',')), box = footprintBounds(room.pts);
  const usable = solid => !solid.sectors && !solid.bodiless && (wallPool || !solid.gone);
  const ownSolids = index.solids.filter(solid => own.has(solid.id));
  const candidates = index.solids.filter(solid => !own.has(solid.id) &&
    solid.x1 > box.x0 && solid.x0 < box.x1 && solid.z1 > box.z0 && solid.z0 < box.z1 &&
    bodyEntersRoom(solid, room));
  // Some callers supply only the outer trace, without the other cycles.
  let boundary = room;
  if (!room.holes && closesOnItself(candidates.filter(s=>!s.sectors))) {
    index.rooms ||= roomCyclesOf(wallPool || state.walls, state.nodes, state);
    boundary = index.rooms.find(r=>r.key===room.key) || room;
  }
  const inside = boundary === room ? candidates : candidates.filter(s=>bodyEntersRoom(s,boundary));
  // Solids store offsets from the authored lines. A face-located wall's
  // displayed axis has already moved, so use node loops here.
  const points = ids => ids.map(i=>state.nodes[i]);
  const holes = boundary.holeNodes?.map(points) ?? boundary.holes;
  const pts = boundary.nidx ? points(boundary.nidx) : room.pts;
  const shape = !index.invalid.length && ownSolids.length === own.size && [...ownSolids, ...inside].every(usable)
    ? clearFloorShape({ pts, own: ownSolids, inside, voids, holes,
        loops:roomBoundaries(boundary), wallById:id=>index.byId.get(id) }) : null;
  shapes.set(key, shape);
  return shape;
}

// Only the shell between the outer walk and its immediate islands belongs
// to this room. A wall crossing an island boundary can still affect it.
function bodyEntersRoom(solid, room) {
  if (solid.sectors) return arcSectorsHitPolygon(solid.sectors, room.pts, room.holes);
  return polygonBooleanArea([[solid.points], [room.pts], room.holes || []],
    ([body, floor, excluded]) => body && floor && !excluded) > CONTACT_EPS;
}

export function unsupportedRoomKeys(state, rooms, walls) {
  const {solids, invalid} = solidIndex(state, walls);
  const keys = new Set();
  for (const room of rooms) {
    const ids = new Set(boundaryWallIds(room));
    if (invalid.length || solids.some(s => ids.has(s.id) || bodyEntersRoom(s, room))) keys.add(room.key);
  }
  return keys;
}

function publicArea({ polygon, shape, ...area }) {
  return area;
}

function resolvedArea(state, room, getIndex, wallPool) {
  const result = clearArea(state, room, getIndex, wallPool);
  if (result.area !== null || !room?.pts?.length) return result;
  const shape = shapedArea(state, room, getIndex(), wallPool);
  return shape?.area == null ? result : { area: shape.area / 10000, reason: null, shape };
}

export function roomClearFloor(state, room, wallPool) {
  return resolvedArea(state, room, () => projectSolidIndex(state, wallPool), wallPool);
}

export function roomClearArea(state, room, wallPool) {
  return publicArea(roomClearFloor(state,room,wallPool));
}

function areaPass(state, wallPool) {
  let index;
  const getIndex=()=>index ||= projectSolidIndex(state, wallPool);
  // A list of bare outlines has no topology guaranteeing that shaped
  // floors are disjoint. Keep the rectangle overlap check for those lists.
  return room => room.nidx || room.holes?.length
    ? resolvedArea(state, room, getIndex, wallPool) : clearArea(state, room, getIndex, wallPool);
}

export function roomAreaPass(state, wallPool) {
  let index;
  const getIndex = () => index ||= projectSolidIndex(state, wallPool);
  return room => publicArea(resolvedArea(state, room, getIndex, wallPool));
}

export function floorClearAreas(state, rooms) {
  const area = areaPass(state);
  const entries = rooms.map(room=>({key:room.key,...area(room),type:roomTypeOf(state.roomMeta?.[room.key])}));
  const overlapping = new Set();
  const sorted=entries.map((entry,index)=>({entry,index})).filter(e=>e.entry.bounds).sort((a,b)=>a.entry.bounds.x0-b.entry.bounds.x0);
  for(let i=0;i<sorted.length;i++)for(let j=i+1;j<sorted.length&&sorted[j].entry.bounds.x0<sorted[i].entry.bounds.x1-CONTACT_EPS;j++){
    if (polygonsOverlap(sorted[i].entry.polygon, sorted[j].entry.polygon, CONTACT_EPS)) {
      overlapping.add(sorted[i].index);
      overlapping.add(sorted[j].index);
    }
  }
  let indoor=0,outdoor=0,unclassified=0,unresolved=0;
  entries.forEach((entry,index)=>{
    if(overlapping.has(index)){entry.area=null;entry.reason='overlap';}
    if(entry.area===null){unresolved++;return;}
    if(['balcony','terrace','serviceBalcony'].includes(entry.type))outdoor+=entry.area;
    else if(entry.type)indoor+=entry.area;
    else unclassified+=entry.area;
  });
  return {entries:entries.map(publicArea),indoor,outdoor,unclassified,unresolved};
}
