// The solver records the walls of each proposed cut, including proposals
// that the footprint test may reject. A new or disappearing cut changes
// membership on BOTH sides of the joint, even on a previously cold pass.
import { jointContext, jointOpenings, wallSolidAtNode, wallSolidTop } from "./geometry.js";
import { solveJointCuts } from "./wall_junctions.js";
import { wallCoresAt } from "./wall_cores.js";

// A height change can only propagate through shared nodes. Discover the
// requested component on demand, retaining the order of each fan.
function component(context,node) {
  const full=context.complete ? context : context.full ||= jointContext(null,context.walls);
  const index=full.components ||= new Map();
  if (index.has(node)) return index.get(node);
  const arms=new Map(), walls=new Set(), tops=new Set();
  const part={arms,complete:true,levels:new Map(),source:full};
  function visit(n) {
    if (arms.has(n)) return;
    const fan=full.arms.get(n) || [];
    arms.set(n,fan);
    index.set(n,part);
    for (const w of fan) walls.add(w);
  }
  visit(node);
  for (const w of walls) {
    visit(w.a);
    visit(w.b);
    tops.add(wallSolidTop(w));
  }
  if (!full.openings && walls.size) jointOpenings(full,walls.values().next().value.id);
  part.openings=full.openings;
  part.walls=[...walls];
  part.tops=[...tops].sort((a,b)=>a-b);
  return part;
}

export function jointCuts(context,height,node) {
  const part=component(context,node);
  // Between consecutive tops wallSolidAtNode sees the same arms.
  let level;
  if (height!=null) for (const top of part.tops) {
    if (top>height+.5) break;
    level=top-.5;
  }
  return cutsAt(part,level);
}

function cutsAt(full,height) {
  const levels=full.levels;
  if (levels.has(height)) return levels.get(height);
  // Match document order even if the first query came from the opposite
  // end of the component (competing cuts must see the same order).
  if (!levels.size) {
    const source=full.source;
    if (source.arms.size===full.arms.size) full.arms=source.arms;
    else {
      const order=source.nodeOrder ||= new Map(Array.from(source.arms.keys(),(n,i)=>[n,i]));
      full.arms=new Map([...full.arms].sort(([a],[b])=>order.get(a)-order.get(b)));
    }
  }
  const recorded=new Set(), groups=new Map(), bevels=new Map(), branches=new Map();
  function record(w,node,end,branch=false) {
    const table=branch ? branches : bevels;
    if (!table.has(node)) table.set(node,new Map());
    const at=table.get(node);
    if (at.has(w)) return;
    at.set(w,end);
    let group=groups.get(w);
    if (!group) {
      group={members:new Set([w])};
      groups.set(w,group);
    }
    function include(arm) {
      const prior=groups.get(arm);
      if (prior===group) return;
      if (prior) {
        for (const a of prior.members) {
          groups.set(a,group);
          group.members.add(a);
        }
      } else {
        groups.set(arm,group);
        group.members.add(arm);
      }
    }
    // All seams of a profile share one wall list. Link it only once.
    if (!recorded.has(end.walls)) {
      recorded.add(end.walls);
      for (const arm of end.walls) include(arm);
    }
    for (const arm of full.arms.get(node)) if (wallSolidAtNode(arm,node,height,full)) include(arm);
  }
  solveJointCuts(full,height,record,bevels);
  for (const group of new Set(groups.values())) {
    const arms=group.arms=new Map(), walls=group.walls=new Set();
    for (const w of group.members) for (const n of [w.a,w.b]) {
      if (arms.has(n)) continue;
      const incident=full.arms.get(n);
      arms.set(n,incident);
      for (const a of incident) walls.add(a);
    }
  }
  const result={groups,bevels,branches};
  levels.set(height,result);
  return result;
}

// A build also samples below and above neighbouring half walls. Between
// consecutive tops the set of solid arms is constant.
function activeGroups(part,vertical) {
  if (!vertical) return [cutsAt(part).groups];
  if (!part.activeGroups) {
    const levels=[cutsAt(part).groups];
    for (const top of part.tops.slice(0,-1)) levels.push(cutsAt(part,top-.5).groups);
    part.activeGroups=levels.filter(level=>level.size);
  }
  return part.activeGroups;
}

// A patch clips against entire neighbouring bands, including their far
// cuts. With a single height the absence of a patch can be checked once
// per node. If a later edit creates one, the extended key changes too.
function needsCoreReach(wall,part,pool) {
  const multi=n=>part.arms.get(n)?.length>=3;
  if (!multi(wall.a) && !multi(wall.b)) return false;
  if (part.tops.length>1) return true;
  pool.baseCores ||= new Map();
  return wallCoresAt(wall,0,pool).length>0;
}

export function jointDependencies(wall,context,ink=false,emptyCore) {
  const pool=context.standing || context;
  const part=component(pool,wall.a);
  const walls=new Set([wall]);
  function addFan(w) {
    for (const a of context.arms.get(w.a) || []) walls.add(a);
    for (const a of context.arms.get(w.b) || []) walls.add(a);
  }
  addFan(wall);
  const near=[...walls];
  for (const w of near) addFan(w);
  if (!ink) {
    for (const w of [...walls]) addFan(w);
    // A complete component needs no solver pass to determine membership.
    if (walls.size===part.walls.length && part.arms.has(wall.b) && pool.arms===context.arms) return walls;
    // Retain the three-hop topology even for an empty patch. In that case
    // distant coordinates can affect reuse only by creating a patch or
    // changing a shared cut. Always key the direct fans and cuts in full.
    if (emptyCore && !needsCoreReach(wall,part,pool)) {
      for (const a of walls) if (!near.includes(a)) emptyCore.add(a);
    }
  }
  for (const level of activeGroups(part,context.vertical)) {
    const seen=new Set();
    for (const w of near) {
      const group=level.get(w);
      if (!group || seen.has(group)) continue;
      seen.add(group);
      for (const a of group.walls) {
        walls.add(a);
        emptyCore?.delete(a);
      }
    }
  }
  return walls;
}
