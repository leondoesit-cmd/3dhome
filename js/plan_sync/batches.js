import { roomCyclesOf } from "../geometry/room_cycles.js";
import { boundaryDirection, boundaryWallIds } from "../geometry/room_boundary.js";
import { dockFaceFinish, fusedWallZones } from "../wall_face_finish.js";
import { WALL_LOOK_FIELDS, isDockPaper } from "../zone_spans.js";
import { derivedWallFields } from "../wall_protection.js";
import { floorList, sceneLists } from "../floor_scene.js";
import { MAX_CABINET_PRESETS } from "../core/spatial_project.js";
import { arcFieldsMatch, carryWallArc, wallCurveGeom, pointAtWall, tangentAtWall } from "../wall_curves.js";
import { wallAxisNodes, wallClearLength } from "../geometry.js";
import { withWallDocument } from "../wall_context.js";
import { openingIssues, openingMoved, lockedOpeningChanged } from "../wall_validation.js";
import { manualLayerLocked } from "../layers.js";
import { stairSourceFloor } from "../stair_links.js";
import { localLayerOwners, mepKinds, unchanged, wireRecord } from "./changes.js";
import { MAX_VIEWS } from "../camera_views.js";
import { innerOf, isCorner } from "../cabinet.js";
import { canonicalChange, documentKinds, fieldKey, kinds, patchValue, rowId, workspaceFields, sceneFields, mepFields, personal, recordChanges, recordKey, rows, same, table } from "./changes.js";

const safe = key => !["__proto__", "constructor", "prototype"].includes(key);
const validId = id => Number.isSafeInteger(id) || typeof id === "string" && !!id && safe(id);
const point = p => Number.isFinite(p?.x) && Number.isFinite(p?.z);
const wireToleranceCm = 0.001;
function plain(value) {
  if (value == null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "object") return false;
  for (const key of Object.keys(value)) if (!safe(key) || !plain(value[key])) return false;
  return true;
}

// Name the broken relationship, including its target. Two bad references
// on the same piece are independent, even when they have the same cause.
function fault(floor, kind, id, reason, detail, repair) {
  return {floor, kind, id, reason, key:JSON.stringify([floor,kind,id,reason,detail]), repair};
}

function* constraintLinks(c) {
  for (const a of [c.a,c.b,c.point,c.joint,c.referenceAngle?.joint,c.drivenAngle?.joint])
    if (a?.k === "node" || a?.k === "wall") yield [a.k,a.id];
  for (const id of [c.w1,c.w2,c.wall,c.ref,c.axis?.id,...(c.walls || [])])
    if (id != null) yield ["wall",id];
  for (const id of [c.opening,...(c.openings || [])])
    if (id != null) yield ["opening",id];
  if (c.type === "openAlign") yield* [["opening",c.a],["opening",c.b]];
  for (const sector of [c.referenceAngle,c.drivenAngle])
    if (sector) yield* [["wall",sector.w1],["wall",sector.w2]];
}

function* itemFaults(floor, items, groups) {
  const visited = new Set();
  for (const it of items?.values() || []) {
    if (!it.type || typeof it.type !== "string") yield fault(floor,"item",it.id,"item","type");
    if (!Number.isFinite(it.x) || !Number.isFinite(it.z) || !Number.isFinite(it.w) ||
        !Number.isFinite(it.d) || !Number.isFinite(it.h)) {
      for (const field of ["x","z","w","d","h"])
        if (!Number.isFinite(it[field])) yield fault(floor,"item",it.id,"item",field);
    }
    if (it.on != null && !items.has(it.on))
      yield fault(floor,"item",it.id,"rider",it.on,{on:undefined,elev:undefined});
    if (it.on != null && !visited.has(it.id)) {
      const path = new Set();
      let rider = it;
      while (rider?.on != null && !visited.has(rider.id)) {
        if (path.has(rider.id)) {
          let member = rider;
          do {
            yield fault(floor,"item",member.id,"rider cycle",member.on,{on:undefined,elev:undefined});
            member = items.get(member.on);
          } while (member !== rider);
          break;
        }
        path.add(rider.id);
        rider = items.get(rider.on);
      }
      for (const id of path) visited.add(id);
    }
    if (it.hold && !groups.get("wall")?.has(it.hold.wall))
      yield fault(floor,"item",it.id,"hold",it.hold.wall,{hold:undefined});
    if (it.keep == null) continue;
    if (!Array.isArray(it.keep)) {
      yield fault(floor,"item",it.id,"keep","shape");
      continue;
    }
    for (const keep of it.keep) {
      const ref = keep.ref;
      const kind = ref?.kind === "wall-end" ? "wall" : ref?.kind;
      if (["item","opening","wall"].includes(kind) && !groups.get(kind)?.has(ref.id))
        yield fault(floor,"item",it.id,"keep",[ref.kind,ref.id],{keep});
    }
  }
}

function openingPose(scene, opening) {
  const wall = scene.walls.get(opening.wall);
  if (!wall) return null;
  const axis = wallAxisNodes(wall, scene.nodes, scene);
  const position = pointAtWall(wall, opening.s, axis);
  return position && {position, tangent:tangentAtWall(wall, opening.s, axis)};
}

function liveScene(groups) {
  return {
    groups,
    nodes:Object.fromEntries(groups?.get("node") || []),
    walls:groups?.get("wall") || new Map(),
    openings:groups?.get("opening") || new Map(),
    wallTypes:[...(groups?.get("wallType")?.values() || [])],
  };
}

function savedScene(floor, option) {
  const scene = sceneLists(floor?.scene);
  const groups = new Map();
  const nodes = scene.nodes.map((node,i) => node?.vid == null ? {...node,vid:i} : node);
  groups.set("node",new Map(nodes.map(node => [node.vid,node])));
  groups.set("room",new Map(Object.entries(scene.rooms)));
  for (const kind of Object.keys(selectionKinds)) {
    if (groups.has(kind)) continue;
    const key = kinds[kind];
    const list = mepKinds.includes(kind) ? scene.mep[key] :
      ["customModel","board"].includes(kind) ? floor?.scene?.[key] : floorList(floor?.scene,key);
    const records = new Map();
    for (const row of list ?? []) {
      const record = kind === "slab" && row.stairsId != null && row.stairsFloorId == null
        ? {...row,stairsFloorId:stairSourceFloor(row,{workspace:{floors:option?.floors}},floor.id)}
        : wireRecord(kind,row,nodes,floor.scene.parametric?.definitions);
      records.set(rowId(kind,row),record);
    }
    groups.set(kind,records);
  }
  return liveScene(groups);
}

const selectionKinds = {
  opening:"opening", wall:"wall", node:"node", item:"item", room:"room",
  slab:"slabvoid", device:"mepNode", run:"mepRun", marker:"marker", constraint:"con",
  wallType:"wallType", features:"features", roomConstraint:"roomConstraint", variable:"variable",
  annotation:"annotation", preset:"preset", circuit:"circuit", branch:"branch", customModel:"customModel", board:"board",
};

// A changed face reading is derived only when the new joint actually
// produces it. A client cannot disguise a typed length as a cache update.
function changedClearLength(before,after,old,next) {
  if (!next || old.clearL === next.clearL || next.clearL == null) return false;
  if (old.clearL == null && old.lockClearL === next.clearL) return false;
  if (old.dimUser !== next.dimUser) return true;
  function measure(scene,wall) {
    // Geometry readers may normalize legacy layer definitions. Keep wire
    // records immutable, including the neighbours read at a joint.
    const walls = [];
    for (const neighbour of scene.walls.values()) {
      if (wall.dimSide == null || neighbour.a === wall.a || neighbour.a === wall.b ||
          neighbour.b === wall.a || neighbour.b === wall.b)
        walls.push({...neighbour});
    }
    const document = {...scene,walls,openings:[...scene.openings.values()],wallTypes:scene.wallTypes.slice()};
    return withWallDocument(document,()=>wallClearLength({...wall}));
  }
  const reading = measure(after,next);
  return Math.abs(reading-next.clearL) > 1e-6 || Math.abs(reading-measure(before,old)) < 1e-8;
}

function sameEnds(before,after,old,next) {
  for (const end of ["a","b"]) {
    const a = before.nodes[old[end]], b = after.nodes[next[end]];
    if (a?.x !== b?.x || a?.z !== b?.z) return false;
  }
  return true;
}

// Reconstruct the dock from the two floor graphs. A client-supplied room
// label or a finish-only patch cannot establish that a wall was fused.
function dockTransfer(before, after, old, next) {
  if (old.locked !== true || next?.locked !== true || old.a !== next.a || old.b !== next.b ||
      !same(before.wallTypes,after.wallTypes)) return false;
  const fields = [...WALL_LOOK_FIELDS,"finishZones"];
  for (const key of new Set([...Object.keys(old), ...Object.keys(next)])) {
    if (!fields.includes(key) && !Object.hasOwn(derivedWallFields,key) && !same(old[key],next[key])) return false;
  }
  const drawn = w => (w.finishZones || []).filter(z=>!isDockPaper(z));
  if (!same(drawn(old),drawn(next))) return false;
  for (const side of [1,-1]) {
    const coat = dockFaceFinish(old,side);
    if (!coat || !same(coat,dockFaceFinish(next,side))) return false;
  }
  const axis = wallCurveGeom(old,before.nodes);
  if (axis?.kind !== "line") return false;
  const removed = [...before.walls.values()].filter(w=>!after.walls.has(w.id));
  if (!removed.length) return false;
  const cycles = scene => roomCyclesOf([...scene.walls.values()].map(w=>({...w})),scene.nodes,
    {...scene,wallTypes:scene.wallTypes.slice()});
  const prior = cycles(before), current = cycles(after);
  const faces = (rooms,w) => rooms.filter(room=>boundaryDirection(room,w));
  const kept = faces(prior,old), shared = faces(current,next);
  if (kept.length !== 1 || shared.length !== 2) return false;
  const keepSide = boundaryDirection(kept[0],old);
  const existing = shared.find(room=>boundaryDirection(room,next) === keepSide);
  const joined = shared.find(room=>boundaryDirection(room,next) === -keepSide);
  if (!existing || !joined || !same(boundaryWallIds(existing),boundaryWallIds(kept[0]))) return false;
  return removed.some(drop => {
    const incoming = faces(prior,drop);
    const other = wallCurveGeom(drop,before.nodes);
    if (drop.locked || incoming.length !== 1 || other?.kind !== "line" ||
        Math.abs(other.L-axis.L) > wireToleranceCm) return false;
    const expected = boundaryWallIds(incoming[0]).map(id=>id===String(drop.id) ? String(old.id) : id).sort();
    if (!same(expected,boundaryWallIds(joined).sort())) return false;
    const dropSide = boundaryDirection(incoming[0],drop);
    const reverse = dropSide === keepSide;
    const candidate = {...drop,a:reverse ? old.b : old.a,b:reverse ? old.a : old.b};
    const result = fusedWallZones(old,candidate,axis.L,{keepSide,dropSide,wallTypes:before.wallTypes});
    return result?.look && fields.every(key=>same(result.look[key],next[key]));
  });
}

function protectedRecords(before, after, floor, undo, state, option, copies = [], restored, dockUndo) {
  const moved = (old, next) => openingMoved(openingPose(before,old), openingPose(after,next), old.width);
  const undoPin = (kind,id) => {
    if (!undo) return false;
    if (option == null) return undo.has(recordKey({floor,kind,id}));
    return undo.has(JSON.stringify([option])) || undo.has(JSON.stringify([option,floor])) ||
      undo.has(JSON.stringify([option,floor,kinds[kind],id]));
  };
  const wallLocked = opening => {
    const host = before.walls.get(opening?.wall);
    if (!host) return false;
    return manualLayerLocked(state,"wall",host) || (host.locked && !undoPin("wall",host.id));
  };
  for (const [kind,selection] of Object.entries(selectionKinds)) {
    const prior = before.groups?.get(kind);
    const target = after.groups?.get(kind);
    if (prior === target && kind !== "wall" && kind !== "opening") continue;
    const reason = kind === "opening" ? "opening" : "locked";
    const layerLocked = row => row && (manualLayerLocked(state,selection,row) ||
      (kind === "opening" && wallLocked(row)));
    for (const [id,old] of prior || []) {
      const next = target?.get(id);
      if (old === next && kind !== "wall" && kind !== "opening") continue;
      const layer = layerLocked(old) || layerLocked(next);
      if (!layer && !old.locked) continue;
      if (kind === "wall" && next && !sameEnds(before,after,old,next)) return reason;
      if (old === next && kind !== "opening") continue;
      if (kind === "wall" && changedClearLength(before,after,old,next)) return reason;
      const equal = (a,b) => unchanged(kind,a,b,before.nodes,after.nodes);
      if (layer && !equal(old,next)) return reason;
      if (!layer && !next?.locked && undoPin(kind,id)) continue;
      if (kind === "wall" && !layer && old.locked && next?.locked && !equal(old,next) &&
          (dockTransfer(before,after,old,next) || (same(dockUndo?.get(recordKey({floor,kind,id})),next) &&
            dockTransfer(after,before,next,old)))) continue;
      if (kind === "opening" && lockedOpeningChanged(old,next,equal,moved)) return reason;
      if (kind !== "opening" && lockedOpeningChanged(old,next,equal,() => false)) return reason;
    }
    if (prior === target) continue;
    for (const [id,row] of target || []) {
      if (prior?.has(id) || !layerLocked(row)) continue;
      if (same(restored?.get(recordKey({floor,kind,id})),row)) continue;
      if (!copies.some(source=>{
        const original = source.groups.get(kind)?.get(id);
        return unchanged(kind,original,row,source.nodes,after.nodes) &&
          (kind !== "wall" || sameEnds(source,after,original,row) && !changedClearLength(source,after,original,row));
      })) return reason;
    }
  }
}

// A switch moves an option between the live tables and saved scenes.
// Compare each record with its own option, even when copies share all IDs.
function changedLocks(plan, draft, scope, undo, restored, restoredOptions, dockUndo) {
  const previous = rows(plan,null,"workspace").get("workspace");
  const userLayers = previous?.userLayers?.filter(layer =>
    !undo?.has(recordKey({floor:null,kind:"userLayer",id:layer.id})));
  const state = {workspace:{userLayers}, layers:localLayerOwners.get(plan)?.layers};
  const current = rows(draft,null,"workspace").get("workspace");
  const active = previous?.designOption?.active;
  const next = current?.designOption?.active;
  const stored = (ws,id) => ws?.designOptions?.find(option => option.id === id);
  const floorOf = (option,id) => option?.floors?.find(f => f.id === id);
  const outgoing = active != null && active !== next && stored(current,active);
  for (const id of outgoing ? plan.keys() : scope) {
    if (id === null) continue;
    const old = liveScene(plan.get(id));
    const target = outgoing ? savedScene(floorOf(outgoing,id),outgoing) : liveScene(draft.get(id));
    const reason = protectedRecords(old,target,id,undo,state,undefined,[],restored,dockUndo);
    if (reason) return reason;
    if (outgoing && !stored(previous,next)) {
      const copy = protectedRecords(old,liveScene(draft.get(id)),id,undefined,state);
      if (copy) return copy;
    }
  }
  if (!scope.has(null) || previous?.designOptions === current?.designOptions && active === next) return;
  for (const option of previous?.designOptions || []) {
    const inactive = stored(current,option.id);
    if (inactive === option && option.id !== next) continue;
    if (!inactive && option.id !== next && previous.designOption?.order?.some(o=>o.id === option.id) &&
        !current.designOption?.order?.some(o=>o.id === option.id)) continue;
    const ids = new Set([...(option.floors || []), ...(inactive?.floors || [])].map(f => f.id));
    for (const id of ids) {
      const target = option.id === next ? liveScene(draft.get(id)) : savedScene(floorOf(inactive,id),inactive);
      const reason = protectedRecords(savedScene(floorOf(option,id),option),target,id,undo,state,option.id);
      if (reason) return reason;
    }
  }
  for (const option of current?.designOptions || []) {
    if (option === outgoing || stored(previous,option.id)) continue;
    if (same(restoredOptions?.get(option.id),option)) continue;
    for (const floor of option.floors || []) {
      const copies = [liveScene(plan.get(floor.id))];
      for (const source of previous?.designOptions || []) copies.push(savedScene(floorOf(source,floor.id),source));
      const reason = protectedRecords(savedScene(),savedScene(floor,option),floor.id,undefined,state,option.id,copies);
      if (reason) return reason;
    }
  }
}

const curveFields = ["center","c","cx","cz","centerX","centerZ","radius","r",
  "sweep","sweepAngle","startAngle","endAngle","clockwise","cw","direction","largeArc","bulge"];

function straighten(wall) {
  const line = structuredClone(wall);
  for (const data of [line,line.geometry,line.curve]) {
    if (!data || typeof data !== "object") continue;
    for (const key of curveFields) delete data[key];
  }
  line.bulge = 0;
  return line;
}

function authoredCurve(old, wall) {
  return ["geometry","curve","geometryType","curveType",...curveFields].some(key=>!same(old[key],wall[key]));
}

function authoredLine(old, wall, current) {
  const prior = [old,old.geometry,old.curve];
  const next = [wall,wall.geometry,wall.curve];
  if (next.some((data,i)=>data?.bulge === 0 && prior[i]?.bulge !== 0)) return true;
  if (current?.kind !== "line") return false;
  return prior.some((data,i)=>data && curveFields.some(key=>data[key] != null && next[i]?.[key] == null));
}

// Use the saved chord to classify the wall. A sweep alone is never evidence
// of an arc. A journal restoration carries its own classification.
function repairedWall(old, before, wall, nodes, sweep) {
  const current = wallCurveGeom(wall,nodes);
  const previous = wallCurveGeom(old,before);
  if (sweep === null) return current?.kind === "arc" ? straighten(wall) : wall;
  if (sweep === undefined) {
    if (!previous) return wall;
    const edited = authoredCurve(old,wall);
    if (previous.kind === "arc" && edited && authoredLine(old,wall,current))
      return current?.kind === "arc" ? straighten(wall) : wall;
    if (edited && current?.kind === "arc") {
      const settled = [["a",old.a],["b",old.b]].every(([end,id])=>wall[end] === id && same(before.get(id),nodes.get(id)));
      // Only its own data changed: it is kept as given, spare fields included.
      if (settled || arcFieldsMatch(wall,nodes,current)) return wall;
      sweep = current.sweep;
    } else if (previous.kind === "line") {
      return !edited && current?.kind === "arc" ? straighten(wall) : wall;
    } else {
      sweep = previous.sweep;
    }
  }
  if (current?.kind === "arc" && Math.abs(current.sweep-sweep)<1e-9 &&
      arcFieldsMatch(wall,nodes,current)) return wall;
  const fixed = structuredClone(wall);
  return carryWallArc(fixed,Object.fromEntries(nodes),{sweep,bulge:Math.tan(sweep/4)}) ? fixed : null;
}

function repairArcs(plan, draft, scope, writable, touched, repairs, restored) {
  const previous = rows(plan,null,"workspace").get("workspace");
  const active = rows(draft,null,"workspace").get("workspace")?.designOption?.active;
  const switching = active !== previous?.designOption?.active;
  const option = switching ? previous?.designOptions?.find(o=>o.id === active) : undefined;
  for (const floor of scope) {
    if (floor === null) continue;
    const nodes = rows(draft,floor,"node");
    const saved = option && savedScene(option.floors?.find(f=>f.id === floor),option);
    const before = saved?.groups.get("node") || rows(plan,floor,"node");
    const prior = saved?.walls || rows(plan,floor,"wall");
    for (const [id,wall] of rows(draft,floor,"wall")) {
      const old = prior.get(id);
      const change = {floor,kind:"wall",id};
      const key = recordKey(change);
      const sweep = restored?.get(key);
      if (sweep === undefined && (!old || switching && !saved)) continue;
      if (old && nodes === before && old.a === wall.a && old.b === wall.b && !authoredCurve(old,wall))
        continue;
      const fixed = repairedWall(old,before,wall,nodes,sweep);
      if (!fixed) return false;
      if (fixed === wall) continue;
      writable(change).set(id,fixed);
      touched.set(key,change);
      repairs.set(key,{...change,was:wall});
    }
  }
  return true;
}

function* floorFaults(floor, groups, before) {
  const nodes = groups.get("node"), walls = groups.get("wall"), items = groups.get("item");
  const devices = groups.get("device");
  for (const node of nodes?.values() || [])
    if (!point(node)) yield fault(floor,"node",node.vid,"node");
  for (const w of walls?.values() || []) {
    for (const end of ["a","b"])
      if (!nodes?.has(w[end])) yield fault(floor,"wall",w.id,"wall",[end,w[end]]);
    if (w.a === w.b) yield fault(floor,"wall",w.id,"wall",["loop",w.a]);
    for (const field of ["thickness","height"])
      if (w[field] != null && !Number.isFinite(w[field])) yield fault(floor,"wall",w.id,"wall",field);
  }
  const openings = groups.get("opening") || new Map();
  for (const o of openings.values()) {
    if (!walls?.has(o.wall)) yield fault(floor,"opening",o.id,"opening",o.wall,null);
  }
  const lengthOf = id => wallCurveGeom(walls?.get(id), nodes)?.L;
  const previous = before?.get("opening");
  const options = {tolerance:wireToleranceCm, before:previous?.values(), same, checkLocks:false};
  for (const issue of openingIssues(openings.values(), lengthOf, options)) {
    yield fault(floor,"opening",issue.id,"opening",issue.detail);
  }
  for (const c of groups.get("constraint")?.values() || []) {
    if (!c.type || [c.walls,c.openings].some(list=>list != null && !Array.isArray(list))) {
      yield fault(floor,"constraint",c.id,"constraint");
      continue;
    }
    for (const [kind,id] of constraintLinks(c))
      if (!groups.get(kind)?.has(id)) yield fault(floor,"constraint",c.id,"constraint",[kind,id],null);
  }
  yield* itemFaults(floor,items,groups);
  for (const d of devices?.values() || []) {
    if (!point(d)) yield fault(floor,"device",d.id,"device");
    if (d.wall != null && (!walls?.has(d.wall) || !Number.isFinite(d.s)) || d.wall == null && d.s != null)
      yield fault(floor,"device",d.id,"device",d.wall,{wall:null,s:null});
    if (d.itemId != null && !items?.has(d.itemId))
      yield fault(floor,"device",d.id,"device item",d.itemId,{itemId:null});
  }
  for (const run of groups.get("run")?.values() || []) {
    if (!point(run.first) || !point(run.last) || !Array.isArray(run.bends) || !run.bends.every(point))
      yield fault(floor,"run",run.id,"run");
    for (const [end,p] of [["a",run.first],["b",run.last]]) {
      const id = run[end];
      if (id == null) continue;
      const d = devices?.get(id);
      if (!d || Math.hypot(d.x-p?.x,d.z-p?.z) > wireToleranceCm)
        yield fault(floor,"run",run.id,"wire endpoint",[end,id,d?.x,d?.z,p?.x,p?.z],{[end]:null});
    }
  }
}

function* faults(plan, scope, before) {
  const floors = rows(plan, null, "floor");
  if (!floors.size) yield fault(null,"floor",null,"floor");
  if (!scope || scope.has(null)) {
    const archives = rows(plan,null,"baseline");
    for (const [floor,project] of Object.entries(rows(plan,null,"redesign").get("redesign") || {}))
      if (archives.get(project?.baselineId)?.floorId !== floor)
        yield fault(null,"redesign","redesign","baseline",[floor,project?.baselineId],{[floor]:undefined});
  }
  for (const [floor,groups] of plan) {
    if (floor === null) continue;
    if (!scope || scope.has(floor)) {
      if (!floors.has(floor) && [...groups.values()].some(list => list.size))
        yield fault(floor,"floor",floor,"floor");
      yield* floorFaults(floor,groups,before?.get(floor));
    }
    for (const o of groups.get("slab")?.values() || []) {
      const source = o.stairsFloorId ?? floor;
      if (scope && !scope.has(floor) && !scope.has(source)) continue;
      if (!point(o) || !Number.isFinite(o.w) || !Number.isFinite(o.d)) yield fault(floor,"slab",o.id,"slab");
      if (o.stairsId != null && rows(plan,source,"item").get(o.stairsId)?.type !== "stairs")
        yield fault(floor,"slab",o.id,"stairs",[source,o.stairsId],null);
    }
  }
}

export function invalidPlan(plan) {
  return faults(plan).next().value?.reason;
}

function validChange(c) {
  if (!c || !validId(c.id) || !(c.floor === null ? documentKinds.includes(c.kind) :
      validId(c.floor) && Object.hasOwn(kinds, c.kind))) return false;
  if (c.field !== undefined && (typeof c.field !== "string" || !safe(c.field) ||
      ["id","vid"].includes(c.field))) return false;
  if (c.kind === "workspace" || c.kind === "redesign") {
    if (c.id !== c.kind || !c.field) return false;
  }
  if (c.kind === "workspace" && !workspaceFields.includes(c.field)) return false;
  if (c.kind === "settings" && (c.id !== "settings" || c.field && ![...sceneFields,"mep","presetOrder"].includes(c.field))) return false;
  if (c.path !== undefined) {
    if (!["settings","workspace","redesign"].includes(c.kind) &&
        !["smart","configuration","parameterOverrides","materialOverrides","cab","runtimeState"].includes(c.field)) return false;
    if (!Array.isArray(c.path) ||
        c.path.length > 64 || !c.path.every((k,i)=>typeof k === "string" ? safe(k) && !(k === "id" && typeof c.path[i-1] === "object") :
          k && typeof k === "object" && (validId(k.id) || k.order === true && i === c.path.length-1 || c.kind === "redesign" && validId(k.member)))) return false;
    if (c.field === "mep" && !mepFields.includes(c.path[0])) return false;
    if (c.field === "site" && personal.site.includes(c.path[0])) return false;
    const last = c.path.at(-1);
    if (last?.order) {
      if (!Array.isArray(c.now) || !c.now.every(validId) || new Set(c.now).size !== c.now.length) return false;
    } else if (typeof last === "object" && Object.hasOwn(last,"member")) {
      if (c.path.at(-2) !== "allowedWallIds" || typeof c.now !== "boolean") return false;
    } else if (typeof last === "object" && c.now !== undefined && c.now?.id !== last.id) return false;
  }
  if (c.kind === "floor" && c.field && !["name","elevation"].includes(c.field)) return false;
  if (c.kind === "run" && c.field === "pts") return false;
  if (c.kind === "baseline" && (c.field !== undefined || c.now === undefined)) return false;
  if (!plain(c.now)) return false;
  if (c.field !== undefined || c.now === undefined) return true;
  if (!c.now || typeof c.now !== "object" || Array.isArray(c.now)) return false;
  if (c.kind === "floor") return Object.keys(c.now).every(k => ["name","elevation"].includes(k));
  if (c.kind === "settings") return Object.keys(c.now).every(k=>sceneFields.includes(k) || k === "mep" || k === "presetOrder");
  if (c.kind === "room") return true;
  if (c.kind === "baseline" && (!c.now.scene || !c.now.floorId)) return false;
  return rowId(c.kind,c.now) === c.id;
}

// Only app-generated edits can complete a deletion. A remote request must
// already contain the dependent edits, including any changes to other floors.
function complete(issue, target) {
  const {id,repair} = issue;
  if (repair === null) return target.delete(id);
  const updated = {...target.get(id)};
  if (issue.reason === "keep") {
    updated.keep = updated.keep.filter(k => k !== repair.keep);
    if (!updated.keep.length) delete updated.keep;
  } else {
    for (const [field,value] of Object.entries(repair)) {
      if (value === undefined) delete updated[field];
      else updated[field] = value;
    }
  }
  target.set(id,updated);
}

function columnsFit(item) {
  const cab = item?.cab;
  if (!cab || isCorner(cab) || item.type !== "cabsys" && !cab.panel) return true;
  if (!Array.isArray(cab.cols) || !cab.cols.length) return false;
  if (!cab.cols.every(col=>col?.w > 0 && Number.isFinite(col.w))) return false;
  const {w,wall} = innerOf(cab,item.w,item.h);
  const used = cab.cols.reduce((sum,col)=>sum + col.w,0) + (cab.cols.length-1)*wall;
  // normalizeSpec rounds each column separately to a tenth of a centimetre.
  return Math.abs(used-w) <= cab.cols.length * 0.05 + wireToleranceCm;
}

// A split copies the source's door, sections and fittings as well as its
// width. Bind the new row to the exact source seen by the splitting editor.
export function guardSplits(plan, changes) {
  for (const c of changes) {
    if (c.kind !== "item" || c.field !== "cab" || c.path?.[0] !== "cols" ||
        c.path.length !== 2 || c.was !== undefined || !c.now) continue;
    const source = c.path[1].after;
    if (source == null || !changes.some(w=>recordKey(w) === recordKey(c) && w.field === "cab" &&
        w.path?.[0] === "cols" && w.path[1]?.id === source && w.path[2] === "w")) continue;
    c.source = rows(plan,c.floor,"item").get(c.id)?.cab?.cols?.find(col=>col.id === source);
  }
}

// Copy just the affected tables. No live record is mutated during validation.
// The accepted list carries the host's actual previous values for Undo.
export function applyBatch(plan, changes, allowed = () => true, {local = false, authoritative = false, revert = false, undo, restored, removed, restoredOptions, dockUndo} = {}) {
  const draft = new Map(plan), touched = new Map(), fields = new Set();
  localLayerOwners.set(draft, localLayerOwners.get(plan));
  const scope = new Set();
  function writable({floor,kind}) {
    if (draft.get(floor) === plan.get(floor)) draft.set(floor, new Map(plan.get(floor)));
    if (rows(draft, floor, kind) === rows(plan, floor, kind)) draft.get(floor).set(kind, new Map(rows(plan,floor,kind)));
    return table(draft, floor, kind);
  }
  if (!Array.isArray(changes)) return {reason:"batch"};
  try {
    for (const raw of changes) {
      if (!validChange(raw)) return {reason:"change"};
      const c = canonicalChange(raw,draft);
      if (fields.has(fieldKey(c))) return {reason:"change"};
      fields.add(fieldKey(c));
      if (!allowed(c)) continue;
      const {floor,kind,id,field,now} = c;
      const key = recordKey(c);
      const previous = rows(plan, floor, kind);
      const target = writable(c);
      const old = target.get(id);
      if (c.source !== undefined && !same(c.source,previous.get(id)?.cab?.cols?.find(col=>col.id === c.source.id)))
        return {reason:"conflict"};
      if (revert) {
        let value = field === undefined ? old : old?.[field];
        for (const key of c.path || []) {
          if (key.order) value = value?.map(row=>row.id);
          else if (typeof key === "object") value = value?.find(row=>row.id === key.id);
          else value = value?.[key];
        }
        if (!same(value,c.was)) return {reason:"conflict"};
      }
      if (kind === "item" && field === "cab" && c.path?.[0] === "cols" && c.path[2] === "w" &&
          c.was !== undefined && old?.cab?.cols?.find(col=>col.id === c.path[1]?.id)?.w !== c.was)
        return {reason:"width"};
      if (kind === "node" && typeof id !== "string") return {reason:"corner"};
      if (field === undefined) {
        if (touched.has(key) || now !== undefined && old && !["definition","customModel","meshModel"].includes(kind))
          return {reason:"duplicate"};
        if (now === undefined) target.delete(id);
        else target.set(id, structuredClone(now));
      } else {
        if (!old || !previous.has(id)) return {reason:"deleted"};
        const updated = {...old};
        const value = patchValue(old[field],c.path || [],structuredClone(now));
        if (value === undefined) delete updated[field];
        else updated[field] = value;
        target.set(id, updated);
      }
      touched.set(key, c);
      scope.add(floor);
      if (kind === "floor") scope.add(id);
    }
    for (const {floor,kind,id} of touched.values()) {
      if (kind !== "item") continue;
      const item = rows(draft,floor,kind).get(id);
      const previous = rows(plan,floor,kind).get(id);
      if (item?.cab && (!same(previous?.cab,item.cab) || item.w !== previous.w) && !columnsFit(item))
        return {reason:"width"};
    }
    for (const floor of scope) {
      if (floor === null) {
        const views = rows(draft,null,"workspace").get("workspace")?.cameraViews;
        if (views?.length > MAX_VIEWS) return {reason:"capacity"};
      } else if (rows(draft,floor,"preset").size > MAX_CABINET_PRESETS) return {reason:"capacity"};
    }
    // A saved fault is grandfathered only for the same record and link.
    // Removing an opening may in turn invalidate a keep or constraint.
    let existing, repaired;
    const repairs = new Map();
    const additions = new Map();
    for (const [key,c] of touched) {
      if (c.kind === "wall" || removed?.has(recordKey({floor:null,kind:"floor",id:c.floor})))
        additions.set(key,removed?.get(key));
    }
    if ((!authoritative || local || undo) && !repairArcs(plan,draft,scope,writable,touched,repairs,restored)) return {reason:"squareBlocked"};
    do {
      repaired = false;
      if (authoritative && !local) break;
      for (const issue of faults(draft,scope,plan)) {
        existing ||= new Set(Array.from(faults(plan,scope), f => f.key));
        if (existing.has(issue.key)) continue;
        if (local && issue.repair !== undefined) {
          const key = recordKey(issue);
          if (!repairs.has(key)) repairs.set(key,{...issue,was:rows(draft,issue.floor,issue.kind).get(issue.id)});
          complete(issue,writable(issue));
          touched.set(key,issue);
          repaired = true;
        } else if (!authoritative) return {reason:issue.reason};
      }
    } while (repaired);
    if (!authoritative || local) {
      const reason = changedLocks(plan,draft,scope,undo,additions,restoredOptions,dockUndo);
      if (reason) return {reason};
    }
    const accepted = [];
    for (const {floor,kind,id} of touched.values())
      recordChanges(accepted, floor, kind, id, rows(plan,floor,kind).get(id), rows(draft,floor,kind).get(id));
    const corrections = [];
    for (const {floor,kind,id,was} of repairs.values())
      recordChanges(corrections,floor,kind,id,was,rows(draft,floor,kind).get(id));
    return {plan:draft, changes:accepted, corrections};
  } catch {
    return {reason:"invalid"};
  }
}

// Compare only records that can have changed during confirmation and replay.
export function touchedChanges(before, after, changes) {
  const result = [], seen = new Set();
  for (const c of changes) {
    const key = recordKey(c);
    if (seen.has(key)) continue;
    seen.add(key);
    const {floor,kind,id} = c;
    recordChanges(result, floor, kind, id, rows(before,floor,kind).get(id), rows(after,floor,kind).get(id));
  }
  return result;
}
