import { wallCurveGeom, wallNodePoints, normalizeWallKind } from './wall_curves.js';
import { wallLayerBands, wallLocationOffset } from './wall_types.js';

// A private copy of a wall for the normalizers below, without its uploaded
// image data (wall.tex can be a data URL of hundreds of KB): nothing here
// reads it, and this runs for every room on every model paint.
function withoutImages(key,value){
  return typeof value==='string' && value.startsWith('data:') ? undefined : value;
}

/* Every model paint asks for every room twice (dimension chains, room labels),
   and a measurement deep-copies the wall catalogue and the room's walls: on an
   18-room plan that was ~4 ms of a ~10 ms paint. The answer depends only on
   the room outline, its walls (as JSON, images left out), the nodes they read
   and the catalogue, so it is kept under exactly that text. Walls and the
   catalogue are edited in place, so object identity cannot be the key.
   Planner state is plain JSON data (it is saved, loaded and undone as JSON):
   the key does not see non-enumerable properties, boxed primitives or a
   custom toJSON on the outline or nodes, none of which the planner writes. */
const measured = new Map();
const MEASURED_MAX = 512;
/* Values the measurement reads live (the outline, the nodes) in a typed
   spelling: JSON alone folds NaN and Infinity into null, -0 into 0 and a
   missing value into nothing, and a string could spell a tagged number. */
function typed(key, value) {
  if (typeof value === "string") return "s" + value;
  if (typeof value === "number" && (!Number.isFinite(value) || Object.is(value, -0))) return "n" + (Object.is(value, -0) ? "-0" : value);
  return value;
}
function measurementKey(state, room, walls, wallPool) {
  // the catalogue and the walls are read through JSON copies (measureRoom),
  // so their JSON text is exactly what the measurement sees
  const parts = [JSON.stringify({ wallTypes: state.wallTypes || [], walls: [] }), wallPool ? 1 : 0,
    JSON.stringify({ key: room.key, area: room.area, pts: room.pts }, typed)];
  for (const original of walls) {
    const text = JSON.stringify(original, withoutImages), w = JSON.parse(text); // measureRoom's copy
    // the points wallCurveGeom reads from the nodes for that copy, by its own calls
    parts.push(text, JSON.stringify(wallNodePoints(w, state.nodes), typed));
  }
  return parts.join("\n");
}
// a copy per caller: a cached answer must not be changed through one of them
function copyMeasurement(m) {
  return {
    ...m,
    interior: m.interior && { ...m.interior },
    ...(m.interiorBounds ? { interiorBounds: { ...m.interiorBounds } } : {}),
    ...(m.interiorFrame ? { interiorFrame: { ...m.interiorFrame, bounds: { ...m.interiorFrame.bounds } } } : {}),
    ...(m.referenceBounds ? { referenceBounds: { ...m.referenceBounds } } : {}),
  };
}

// Face-to-face dimensions only when all four inner faces form a rectangle.
// Keep reference-line bounds separate; neither value is a usable-area claim.
// An explicit wall pool supplies the physical boundaries for a phase sheet.
export function roomMeasurements(state, room, wallPool) {
  if (!room?.pts?.length) return null;
  const ids = new Set(String(room.key).split(','));
  const key = measurementKey(state, room, (wallPool || state.walls).filter(w => ids.has(String(w.id))), wallPool);
  let m = measured.get(key);
  if (!m) {
    m = measureRoom(state, room, wallPool);
    if (measured.size >= MEASURED_MAX) measured.clear();
    measured.set(key, m);
  }
  return copyMeasurement(m);
}

const FACE_EPS = 1e-6;

function boundsOf(pts) {
  const xs = pts.map(p => p.x), zs = pts.map(p => p.z);
  return { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
}

function rectangleFrame(points) {
  const origin = points[0];
  const end = points.find(p => Math.hypot(p.x - origin.x, p.z - origin.z) > FACE_EPS);
  if (!end) return null;
  const dx = end.x - origin.x, dz = end.z - origin.z;
  if (Math.abs(dx) <= FACE_EPS || Math.abs(dz) <= FACE_EPS) return null;
  // The local width follows the axis closest to global x, as on an unrotated plan.
  // Use the same positive axis for a reversed or perpendicular room edge.
  const length = Math.hypot(dx, dz);
  const diff = (Math.abs(dx) - Math.abs(dz)) / length;
  const followsEdge = Math.abs(diff) < 1e-12 ? dx * dz > 0 : diff > 0;
  const [x, z] = followsEdge ? [dx, dz] : [-dz, dx];
  return { x: origin.x, z: origin.z, ux: Math.abs(x) / length, uz: Math.sign(x) * z / length };
}

export function pointToRoomFrame(point, frame) {
  if (!frame) return point;
  const dx = point.x - frame.x, dz = point.z - frame.z;
  return { x: dx * frame.ux + dz * frame.uz, z: dz * frame.ux - dx * frame.uz };
}

export function pointFromRoomFrame(point, frame) {
  if (!frame) return point;
  return {
    x: frame.x + point.x * frame.ux - point.z * frame.uz,
    z: frame.z + point.x * frame.uz + point.z * frame.ux,
  };
}

export function roomInteriorCorners(m) {
  const frame = m?.interiorFrame;
  const bounds = frame?.bounds || m?.interiorBounds;
  if (!bounds) return null;
  const { x0, x1, z0, z1 } = bounds;
  return [{ x: x0, z: z0 }, { x: x1, z: z0 }, { x: x1, z: z1 }, { x: x0, z: z1 }]
    .map(p => pointFromRoomFrame(p, frame));
}

function continuousFace(segments, low, high) {
  if (!segments.length) return false;
  let covered = low;
  for (const segment of segments.sort((a, b) => a.from - b.from)) {
    if (segment.from > covered + FACE_EPS || Math.abs(segment.face - segments[0].face) > FACE_EPS) return false;
    covered = Math.max(covered, segment.to);
  }
  return covered >= high - FACE_EPS;
}

// The uncached measurement (exported for the cache's equivalence tests).
export function measureRoom(state, room, wallPool, { enclosure = false } = {}) {
  const world = boundsOf(room.pts);
  const result = { referenceWidth: world.x1 - world.x0, referenceDepth: world.z1 - world.z0, interior: null };
  const ids = new Set(String(room.key).split(','));
  const walls = (wallPool || state.walls).filter(w => ids.has(String(w.id))).map(original => {
    const wall = JSON.parse(JSON.stringify(original, withoutImages));
    return { wall, geom: wallCurveGeom(wall, state.nodes) };
  });
  if (!walls.length || walls.some(({ wall, geom }) => !geom || geom.kind !== 'line' ||
    // Drawing checks the extent of every boundary band, even when its
    // kind deliberately supplies no finished floor-area measurement.
    (!enclosure && ['roomDivider', 'railing', 'half'].includes(normalizeWallKind(wall))) ||
    (!wallPool && ['demolition', 'demolish'].includes(wall.phase)))) return result;
  // The room trace follows each centreline separately. Face-located walls
  // can leave small diagonal cap steps in that trace, while the connected
  // authored wall axes and the four continuous inner faces form a rectangle.
  const faceLocated = walls.some(({ wall }) => wall.loc === 'face' && Math.abs(wall.dimSide) === 1);
  const references = faceLocated ? walls.flatMap(({ geom }) => [geom.a, geom.b]) : room.pts;
  const frame = rectangleFrame(references);
  const local = p => pointToRoomFrame(p, frame);
  const outline = references.map(local);
  const referenceBounds = frame || faceLocated ? boundsOf(outline) : world;
  const { x0, x1, z0, z1 } = referenceBounds;
  const referenceWidth = x1 - x0, referenceDepth = z1 - z0;
  if (!(referenceWidth > 0 && referenceDepth > 0)) return result;
  if (!faceLocated && !(Math.abs(room.area - referenceWidth * referenceDepth) <= 0.01)) return result;
  const near = (a, b) => Math.abs(a - b) < FACE_EPS;
  if (outline.some(p => !near(p.x, x0) && !near(p.x, x1) && !near(p.z, z0) && !near(p.z, z1))) return result;
  const catalog=JSON.parse(JSON.stringify({wallTypes:state.wallTypes||[],walls:[]}));
  const sides={left:[],right:[],top:[],bottom:[]};
  for(const { wall: w, geom: g } of walls){
    const bands=wallLayerBands(w,catalog);
    const low=Math.min(...bands.map(b=>b.start)),high=Math.max(...bands.map(b=>b.end));
    const offset=wallLocationOffset(w,catalog);
    const a = local(g.a), b = local(g.b);
    const nx = -(b.z - a.z) / g.length, nz = (b.x - a.x) / g.length;
    const ax = a.x + nx * offset, az = a.z + nz * offset;
    const thickness = high-low;
    if(near(a.x,b.x)){
      const left=near(a.x,x0),right=near(a.x,x1);
      if(!left&&!right)return result;
      sides[left?'left':'right'].push({ thickness, face: ax+(left?Math.max(nx*low,nx*high):Math.min(nx*low,nx*high)), from: Math.min(a.z,b.z), to: Math.max(a.z,b.z) });
    }else if(near(a.z,b.z)){
      const top=near(a.z,z0),bottom=near(a.z,z1);
      if(!top&&!bottom)return result;
      sides[top?'top':'bottom'].push({ thickness, face: az+(top?Math.max(nz*low,nz*high):Math.min(nz*low,nz*high)), from: Math.min(a.x,b.x), to: Math.max(a.x,b.x) });
    }else return result;
  }
  if (!continuousFace(sides.left, z0, z1) || !continuousFace(sides.right, z0, z1) ||
      !continuousFace(sides.top, x0, x1) || !continuousFace(sides.bottom, x0, x1)) return result;
  const bounds = { x0: sides.left[0].face, x1: sides.right[0].face, z0: sides.top[0].face, z1: sides.bottom[0].face };
  const width = bounds.x1 - bounds.x0, depth = bounds.z1 - bounds.z0;
  if(width>0&&depth>0){
    Object.assign(result, { referenceWidth, referenceDepth, interior: { width, depth } });
    if (enclosure) {
      const band = side => Math.max(...side.map(s => s.thickness));
      result.outside = {
        width: width + band(sides.left) + band(sides.right),
        depth: depth + band(sides.top) + band(sides.bottom),
      };
    }
    // Axis-specific edit tools use interiorBounds as world coordinates.
    if (frame) result.interiorFrame = { ...frame, bounds };
    else result.interiorBounds = bounds;
    if (faceLocated) result.referenceBounds = referenceBounds;
  }
  return result;
}

export const ROOM_FLOORS=Object.freeze(['wood','laminate','darkwood','parquet','deck','tiles','porcelain','mosaic','hexTile','checker','balcony','marble','marbleDark','terrazzo','granite','slate','brick','pebble','carpet','carpetGrey','vinyl','epoxy','concrete']);
