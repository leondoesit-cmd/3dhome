import { effectivePhaseView, phaseWallDemolish, phaseWallShown } from "../phase_view.js";
import { wallPhase } from "../wall_types.js";
import { jointContext } from "../geometry.js";
import { withWallDocument } from "../wall_context.js";
import { jointDependencies } from "../wall_dependencies.js";
import { mayCurve, wallNodePoints } from "../wall_curves.js";

// Keep full coordinates and document order for each local fan and any
// shared cuts. Unsupported builders bypass reuse.
export function wallBuildKey(state, wall, options) {
  return createWallBuildKeys(state)(wall, options);
}

/* An uploaded finish (wall.tex: a base64 data URL, a megabyte for a photo)
   enters a key as a token, not as itself. Textured walls are never reused, but
   their untextured neighbours are, and stringifying every wall up front put
   each photo through JSON.stringify on every rebuild: 8 walls under one
   1.1 MB photo took 7.9 ms against 0.1 ms. The token is the wall's own and
   lasts exactly as long as its finish does (a new string, even with the same
   bytes, is a new token: a miss, never a false match). Reuse already needs
   the same wall object, so keying by it loses nothing. */
const texTokens = new WeakMap();
let texSeq = 0;
function texToken(wall) {
  let entry = texTokens.get(wall);
  if (!entry || entry.tex !== wall.tex) texTokens.set(wall, entry = { tex: wall.tex, token: '@tex:' + ++texSeq });
  return entry.token;
}

export function createWallBuildKeys(state,joints) {
  const phaseView = effectivePhaseView(state.phaseView, state.walls);
  // Only reuse candidates ask for a key. Serialize a wall's data at first use.
  let types = null;
  let openingIndexes = null;
  const data=new Map(), topology=new Map();
  const topologyOf = wall => {
    if (!topology.has(wall)) {
      const {id,a,b}=wall;
      topology.set(wall,JSON.stringify([{id,a,b},"empty core"]));
    }
    return topology.get(wall);
  };
  const dataOf = wall => {
    if (data.has(wall)) return data.get(wall);
    const value = typeof wall.tex === 'string' ? { ...wall, tex: texToken(wall) } : wall;
    const fields=[value, state.nodes[wall.a], state.nodes[wall.b]];
    if (mayCurve(wall)) fields.push(wallNodePoints(wall,state.nodes));
    const json=JSON.stringify(fields);
    data.set(wall,json);
    return json;
  };
  const order=new Map();
  state.walls.forEach((wall,index)=>order.set(wall,index));
  // Share the builder's cuts. Only the local visibility check needs
  // the complete fans when a phase view leaves walls out.
  const pool=joints || jointContext(null,phaseView==="all" ? state.walls :
    state.walls.filter(w=>phaseWallShown(wallPhase(w),phaseView)));
  const context={standing:pool, vertical:true, arms:pool.walls===state.walls ?
    pool.arms : jointContext(null,state.walls).arms};
  return function key(wall, options) {
    if (types === null) types = JSON.stringify(JSON.stringify(state.wallTypes)) ?? "null";
    if (openingIndexes === null) {
      openingIndexes = new Map();
      const indexOpenings=!pool.openings;
      if (indexOpenings) pool.openings=new Map();
      state.openings.forEach((opening, index) => {
        const id = String(opening.wall);
        if (!openingIndexes.has(id)) openingIndexes.set(id, []);
        openingIndexes.get(id).push(index);
        if (indexOpenings) {
          if (!pool.openings.has(id)) pool.openings.set(id,[]);
          pool.openings.get(id).push(opening);
        }
      });
    }
    const emptyCore=new Set();
    const near=withWallDocument(state,()=>jointDependencies(wall,context,false,emptyCore));
    const neighbors=[...near].sort((a,b)=>order.get(a)-order.get(b));
    let openings=[];
    if (openingIndexes.size) {
      const ids=new Set(neighbors.map(other=>String(other.id)));
      openings=[...ids].flatMap(id=>openingIndexes.get(id)||[]).sort((a,b)=>a-b).map(i=>state.openings[i]);
    }
    const standing=neighbors.map(other=>phaseWallShown(wallPhase(other),phaseView));
    // Encode the shared catalogue once, retaining the original JSON slots.
    const args=JSON.stringify([options,phaseWallDemolish(wallPhase(wall),phaseView),standing]);
    const records=neighbors.map(a=>emptyCore.has(a) ? topologyOf(a):dataOf(a));
    return "["+JSON.stringify(records)+","+JSON.stringify(openings)+","+types+","+args.slice(1);
  };
}
