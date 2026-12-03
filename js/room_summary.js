import { wallCurveGeom, wallNodePoints, normalizeWallKind } from './wall_curves.js';
import { wallLayerBands } from './wall_types.js';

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
  return { ...m, interior: m.interior && { ...m.interior }, ...(m.interiorBounds ? { interiorBounds: { ...m.interiorBounds } } : {}) };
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

// the uncached measurement (exported for the cache's equivalence tests)
export function measureRoom(state, room, wallPool) {
  const xs=room.pts.map(p=>p.x), zs=room.pts.map(p=>p.z);
  const x0=Math.min(...xs), x1=Math.max(...xs), z0=Math.min(...zs), z1=Math.max(...zs);
  const result={referenceWidth:x1-x0,referenceDepth:z1-z0,interior:null};
  const ids=new Set(String(room.key).split(','));
  const walls=(wallPool || state.walls).filter(w=>ids.has(String(w.id)));
  if (!walls.length || Math.abs(room.area-(x1-x0)*(z1-z0))>0.01) return result;
  const catalog=JSON.parse(JSON.stringify({wallTypes:state.wallTypes||[],walls:[]}));
  const sides={left:[],right:[],top:[],bottom:[]};
  for(const original of walls){
    const w=JSON.parse(JSON.stringify(original,withoutImages)),g=wallCurveGeom(w,state.nodes);
    if(!g || g.kind!=='line' || ['roomDivider','railing','half'].includes(normalizeWallKind(w)) || (!wallPool && ['demolition','demolish'].includes(w.phase))) return result;
    const bands=wallLayerBands(w,catalog);
    const low=Math.min(...bands.map(b=>b.start)),high=Math.max(...bands.map(b=>b.end));
    const offset=w.loc==='face' && Math.abs(w.dimSide)===1 ? -w.dimSide*w.thickness/2 : 0;
    const nx=-g.uz,nz=g.ux,ax=g.a.x+nx*offset,az=g.a.z+nz*offset;
    if(Math.abs(g.a.x-g.b.x)<1e-6){
      const left=Math.abs(g.a.x-x0)<1e-6,right=Math.abs(g.a.x-x1)<1e-6;
      if(!left&&!right)return result;
      sides[left?'left':'right'].push(ax+(left?Math.max(nx*low,nx*high):Math.min(nx*low,nx*high)));
    }else if(Math.abs(g.a.z-g.b.z)<1e-6){
      const top=Math.abs(g.a.z-z0)<1e-6,bottom=Math.abs(g.a.z-z1)<1e-6;
      if(!top&&!bottom)return result;
      sides[top?'top':'bottom'].push(az+(top?Math.max(nz*low,nz*high):Math.min(nz*low,nz*high)));
    }else return result;
  }
  if(Object.values(sides).some(values=>!values.length||Math.max(...values)-Math.min(...values)>1e-6))return result;
  const width=sides.right[0]-sides.left[0],depth=sides.bottom[0]-sides.top[0];
  if(width>0&&depth>0){
    result.interior={width,depth};
    result.interiorBounds={x0:sides.left[0],x1:sides.right[0],z0:sides.top[0],z1:sides.bottom[0]};
  }
  return result;
}

export const ROOM_FLOORS=Object.freeze(['wood','laminate','darkwood','parquet','deck','tiles','porcelain','mosaic','hexTile','checker','balcony','marble','marbleDark','terrazzo','granite','slate','brick','pebble','carpet','carpetGrey','vinyl','epoxy','concrete']);
