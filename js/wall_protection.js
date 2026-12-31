import { manuallyLocked } from "./layers.js";
import { sceneDefaults } from "./core/spatial_project.js";
import { wallCurveGeom, pointAtWall, tangentAtWall, projectToWall } from "./wall_curves.js";
import { withWallDocument } from "./wall_context.js";
import { consForWall, conError, anchorNode } from "./wall_constraints.js";
import { wallAxisNodes } from "./geometry.js";
import { openingMoved } from "./wall_validation.js";
import { checkpointPlanIds, wallSharing } from "./state.js";
import { wallProfileSpan } from "./wall_vertical.js";
import { WALL_LOOK_FIELDS, isDockPaper, zonesOfSpan } from "./zone_spans.js";

// The lock applies to the authored wall. These values are refreshed by the
// planner when neighbours change. A typed length also sets dimUser.
export const derivedWallFields = {
  lockL: "centreline length",
  lockAng: "bearing",
  lockClearL: "measured face span",
  clearL: "measured face span, except for a typed dimension",
  jointDisplay: "joint display",
  roomKey: "face trace",
};

function equal(a,b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b))
    return false;
  return Object.keys(a).every(key=>equal(a[key],b[key])) &&
    Object.keys(b).every(key=>equal(a[key],b[key]));
}

function normalized(record,defaults) {
  const result = {...record};
  for (const [field,value] of Object.entries(defaults)) result[field] ??= value;
  return result;
}

function wallRecord(wall,nodes) {
  const {a,b,...record} = wall;

  for (const field of Object.keys(derivedWallFields)) delete record[field];
  const ends = [nodes[a],nodes[b]].map(n=>n && [n.x,n.z]);
  const curve = wallCurveGeom(wall,nodes);
  return {ends,record:normalized(record,sceneDefaults.wall),bulge:curve?.bulge};
}

function openingPose(state,opening) {
  const wall = state.walls.find(w=>w.id===opening.wall);
  if (!wall) return null;
  const axis = wallAxisNodes({...wall},state.nodes,{wallTypes:state.wallTypes,walls:[]});
  const position = pointAtWall(wall,opening.s,axis);
  return position && {position,tangent:tangentAtWall(wall,opening.s,axis)};
}

// Keep the original ends even when a split transfers the far end to a tail.
// Compare directed poses in world coordinates, independent of the new host ID.
export function preserveWallLandings(state, edit) {
  const ends = new Map();
  for (const wall of state.walls) {
    for (const index of [wall.a, wall.b]) {
      const {x,z} = state.nodes[index];
      ends.set(index, {x,z});
    }
  }
  const openings = state.openings.map(o => ({...o, pose:openingPose(state,o)}));
  const result = edit();
  if (result?.ok === false) return result;
  const used = new Set(state.walls.flatMap(w => [w.a,w.b]));
  const close = (a,b) => a && b && Math.hypot(a.x-b.x,a.z-b.z) <= 1e-6;
  const sameSize = (a,b) => a === b || Math.abs(a-b) <= 1e-6;
  const intact = openings.every(old => {
    const next = state.openings.find(o => o.id === old.id);
    if (!next || next.type !== old.type || next.kind !== old.kind ||
        !sameSize(next.width,old.width) || !sameSize(next.height,old.height)) return false;
    const pose = openingPose(state,next);
    return close(old.pose?.position,pose?.position) && close(old.pose?.tangent,pose?.tangent);
  });
  const keptEnd = ([i,p]) => close(p,state.nodes[i]) &&
    (used.has(i) || [...used].some(j=>close(p,state.nodes[j])));
  if (intact && [...ends].every(keptEnd)) return result;
  refuseWallEdit(state,"wall_opening_blocked");
  return {ok:false, reason:"LANDING_CHANGED"};
}

export function protectedOpening(state,o) {
  const wall = state.walls?.find(w=>w.id === o.wall);
  return !!(state.structLocked || manuallyLocked(state,"opening",o) ||
    (wall && manuallyLocked(state,"wall",wall)));
}

export function protectedBoundary(state,wall) {
  return state.structLocked || manuallyLocked(state,"wall",wall) ||
    state.openings.some(o=>o.wall===wall.id && manuallyLocked(state,"opening",o));
}

export function hasWallProtection(state) {
  const layers = state.workspace?.userLayers;
  const userLocks = layers?.some(layer=>layer.locked);
  return !!(state.structLocked || state.layers?.structure?.locked || state.layers?.openings?.locked ||
    state.walls?.some(w=>w.locked || (userLocks && w.ulayer)) ||
    state.openings?.some(o=>o.locked || (userLocks && o.ulayer)));
}

export function captureWallLocks(state) {
  if (!hasWallProtection(state)) return null;
  const walls = new Map(), openings = new Map();
  for (const wall of state.walls || []) {
    if (state.structLocked || manuallyLocked(state,"wall",wall))
      walls.set(wall.id,structuredClone(wallRecord(wall,state.nodes)));
  }
  for (const opening of state.openings || []) {
    if (walls.has(opening.wall) || manuallyLocked(state,"opening",opening))
      openings.set(opening.id,{
        record:structuredClone(normalized(opening,sceneDefaults.opening)),
        pose:openingPose(state,opening)
      });
  }
  if (!walls.size && !openings.size) return null;
  return {walls,openings};
}

export function wallLocksIntact(before,state) {
  if (!before) return true;
  const seen = new Set();
  for (const wall of state.walls || []) {
    const old = before.walls.get(wall.id);
    if (!old) continue;
    if (seen.has(wall.id) || !equal(old,wallRecord(wall,state.nodes))) return false;
    seen.add(wall.id);
  }
  if (seen.size !== before.walls.size) return false;
  seen.clear();
  for (const opening of state.openings || []) {
    const old = before.openings.get(opening.id);
    if (!old && !before.walls.has(opening.wall)) continue;
    if (!old || seen.has(opening.id)) return false;
    const record = normalized(opening,sceneDefaults.opening);
    const pieces = before.splits?.get(old.record.wall);
    if (pieces?.includes(opening.wall)) {
      // Only the owner and its local station may change. Compare the jambs
      // in world space below, including openings protected by the host.
      record.wall = old.record.wall;
      record.s = old.record.s;
      if (!old.pose) return false;
    }
    if (!equal(old.record,record)) return false;
    if (old.pose && openingMoved(old.pose,openingPose(state,opening),opening.width)) return false;
    seen.add(opening.id);
  }
  return seen.size === before.openings.size;
}

// Keep the original graph, including the workspace and its stored scenes.
// Copy each mutable object's own slots once. A replaced scene is restored by
// reference, and an in-place edit restores the same objects held by the UI.
function checkpoint(state) {
  const values = new Map();
  const bindings = [];
  function remember(value) {
    if (!value || typeof value !== "object" || values.has(value)) return;
    if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype) return;
    const saved = Object.getOwnPropertyDescriptors(value);
    values.set(value,saved);
    for (const [key,slot] of Object.entries(saved)) {
      if ("value" in slot) remember(slot.value);
      else if (slot.set) {
        const current = value[key];
        bindings.push([value,key,current]);
        remember(current);
      }
    }
  }
  remember(state);
  const restoreIds = checkpointPlanIds(state);
  return ()=>{
    for (const [object,saved] of values) {
      for (const key of Object.keys(object))
        if (!Object.hasOwn(saved,key)) Reflect.deleteProperty(object,key);
      // Deleting a texture or an arc and then assigning it back would change
      // the order of keys in the saved document. Reinstall the affected tail.
      const keys = Object.keys(object);
      const original = Object.keys(saved).filter(key=>saved[key].enumerable);
      const first = original.findIndex((key,i)=>keys[i] !== key);
      if (first !== -1 && !Array.isArray(object)) {
        for (const key of original.slice(first)) {
          if (saved[key].configurable) Reflect.deleteProperty(object,key);
        }
      }
      for (const [key,slot] of Object.entries(saved)) {
        if (!Object.hasOwn(object,key) || ("value" in slot && object[key] !== slot.value))
          Reflect.defineProperty(object,key,slot);
      }
    }
    // Rebind corner indices only after their node list is back. Getter-only
    // lists already close over the original corners.
    for (const [object,key,value] of bindings)
      if (object[key] !== value) Reflect.set(object,key,value);
    restoreIds();
  };
}

const active = new WeakMap();

// Docking adds a room on the formerly outside face. The existing room's
// finish can move from whole-wall to per-face storage, even on a locked
// survivor. Only accept that transfer against the intact original record.
export function transferDockFinish(state, wall, look) {
  const protectedWall = active.get(state)?.before?.walls.get(wall.id);
  const drawn = finish => (finish.finishZones || []).filter(z=>!isDockPaper(z));
  const intact = protectedWall && equal(protectedWall,wallRecord(wall,state.nodes)) &&
    equal(drawn(protectedWall.record),drawn(look));
  function replace(target, finish) {
    for (const key of [...WALL_LOOK_FIELDS,"finishZones"]) {
      if (Object.hasOwn(finish,key)) target[key] = finish[key];
      else delete target[key];
    }
  }
  replace(wall,look);
  if (intact) {
    replace(protectedWall.record,structuredClone(look));
    if (wallSharing?.active()) active.get(state).checkDock = true;
  }
}

export function afterWallEdit(state,notify) {
  const pending = active.get(state);
  if (pending) pending.notices.push(notify);
  else notify();
}

export function refuseWallEdit(state, message) {
  const transaction = active.get(state);
  if (transaction) {
    transaction.refused = true;
    transaction.refusal ??= message;
  }
  return !!transaction;
}

// Capture stations and driving rules while the original wall still exists.
// The final check runs after all cuts, anchor transfers and junction repairs.
export function splitDependencies(state, wall, station, length) {
  const transaction = active.get(state);
  if (!transaction) throw new Error("splitDependencies requires an active wall edit");
  const openings = (state.openings || []).filter(o=>o.wall===wall.id);
  if (openings.some(o=>Math.abs(o.s-station)<o.width/2-1e-6)) {
    refuseWallEdit(state,"wall_opening_blocked");
    return null;
  }
  // Sample the original authored line before a splitter changes its ends.
  const cut = transaction.keepsLocks && transaction.before?.walls.has(wall.id)
    ? pointAtWall(wall,station,state.nodes) : null;
  let held = (state.items || []).filter(item=>item.hold?.wall===wall.id);
  if (held.length) {
    const axis = wallAxisNodes({...wall},state.nodes,state);
    held = held.filter(item=>projectToWall(wall,item.x,item.z,axis)?.s > station);
  }
  if (state.wallCons?.length) {
    withWallDocument({...state,openings:state.openings || []},()=>{
      for (const rule of consForWall(wall)) {
        if (rule.off || rule.report) continue;
        const sectors = rule.type === "equalAngle" ? [rule.referenceAngle,rule.drivenAngle] : [rule];
        const ambiguous = ["equalLength","equalLengthSet","equalSpacing","midpoint"].includes(rule.type) ||
          sectors.some(sector=>sector && (sector.w1===wall.id || sector.w2===wall.id) &&
            anchorNode(sector.joint)===wall.b) ||
          [rule.a,rule.b,rule.point].some(a=>a?.k==="wall" && a.id===wall.id && a.end==="b");
        (transaction.splitRules ??= []).push({rule,ambiguous,error:conError(rule)});
      }
    });
  }
  return tail => {
    if (wall.profile || wall.heightProfile || wall.wallProfile || wall.baseProfile) {
      Object.assign(tail,wallProfileSpan(wall,length,station,length));
      Object.assign(wall,wallProfileSpan(wall,length,0,station));
      delete wall.heightProfile;
      delete wall.wallProfile;
    }
    if (wall.finishZones) {
      tail.finishZones = zonesOfSpan(wall.finishZones,station,length);
      wall.finishZones = zonesOfSpan(wall.finishZones,0,station);
    }
    for (const entry of [...openings,...(state.mep?.nodes || [])]) {
      if (entry.wall!==wall.id || !(entry.s>station)) continue;
      entry.wall = tail.id;
      entry.s -= station;
    }
    const before = transaction.before;
    if (transaction.keepsLocks && before) {
      const original = before.walls.get(wall.id);
      if (original) {
        const copied = [wall,tail].every(piece=>!!piece.locked === original.record.locked &&
          piece.ulayer === original.record.ulayer && (state.structLocked || manuallyLocked(state,"wall",piece)));
        const node = state.nodes[wall.b];
        const onWall = cut && node && tail.a===wall.b && cut.t>0 && cut.t<1 &&
          Math.abs(cut.s-station)<=1e-6 &&
          Math.hypot(node.x-cut.x,node.z-cut.z)<=1e-6;
        if (!copied || !onWall) refuseWallEdit(state,"ROOM_LOCKED");
        else before.walls.delete(wall.id);
      }
      (before.splits ??= new Map()).set(wall.id,[wall.id,tail.id]);
    }
    for (const item of held) item.hold.wall = tail.id;
  };
}

function checkSplitRules(state, transaction) {
  if (!transaction.splitRules) return;
  withWallDocument({...state,openings:state.openings || []},()=>{
    for (const {rule,ambiguous,error} of transaction.splitRules) {
      const current = state.wallCons.find(c=>c.id===rule.id);
      const next = current && conError(current);
      if (!ambiguous && current && (error == null || next != null && next <= error+1e-7)) continue;
      transaction.relation = rule;
      transaction.refused = true;
      break;
    }
  });
}

export function pointerEdit(state) {
  const edit = active.get(state);
  return edit?.kind === "pointer" ? edit : null;
}

// A synchronous reader (including recovery) can interrupt a held press.
// A serializer called from inside an edit must never see the tentative scene.
export function settleBeforeRead(state) {
  const gesture = pointerEdit(state);
  if (!gesture) return;
  if (gesture.running) throw new Error("Plan edit in progress");
  gesture.cancel();
}

function openEdit(state,transaction = {}) {
  transaction.notices = [];
  transaction.refused = false;
  active.set(state,transaction);
  transaction.capture = (before,saveHistory)=>{
    if (transaction.restore) return;
    transaction.before = before;
    transaction.restore = checkpoint(state);
    transaction.rollback = saveHistory?.();
  };
  transaction.finish = accept=>{
    if (active.get(state) !== transaction) return false;
    let committed = false;
    try {
      if (accept && !transaction.refused) checkSplitRules(state,transaction);
      if (accept && !transaction.refused && transaction.checkDock && !wallSharing?.checkDock?.())
        refuseWallEdit(state,"fl_plan_locked");
      committed = accept && !transaction.refused && wallLocksIntact(transaction.before,state);
    } finally {
      try {
        if (!committed) {
          transaction.restore?.();
          transaction.rollback?.();
        }
      } finally {
        active.delete(state);
        transaction.settle?.();
      }
    }
    if (!committed) return false;
    for (const notify of transaction.notices) notify();
    return true;
  };
  return transaction;
}

export function beginPointerEdit(state,gesture) {
  gesture.kind = "pointer";
  gesture.settled = new Promise(resolve=>{ gesture.settle = resolve; });
  return openEdit(state,gesture);
}

export function beginWallEdit(state,saveHistory,force = false) {
  const before = captureWallLocks(state);
  if (!before && !force) return null;
  const transaction = openEdit(state);
  try {
    transaction.capture(before,saveHistory);
  } catch (error) {
    transaction.finish(false);
    throw error;
  }
  return transaction.finish;
}

// Nested operations (a room, its four sides and their splits) share one
// checkpoint. A preview executes the same edit and always restores it.
// `keepsLocks`: the edit carries locks over itself (a split locks both pieces).
export function guardWallEdit(state,edit,reason="ROOM_LOCKED",options={}) {
  const outer = active.get(state);
  if (outer && !options.preview) {
    outer.prepare?.();
    const result = edit();
    if (result?.ok === false) outer.refused = true;
    return result;
  }
  // A disposable document needs the same lock checks and queued effects,
  // but has no live objects or history to restore.
  const finish = options.detached ? openEdit(state, {before:captureWallLocks(state)}).finish
    : beginWallEdit(state,options.checkpoint,options.force || options.keepsLocks || state.wallCons?.length > 0);
  if (!finish) return options.preview ? null : edit();
  const transaction = active.get(state);
  const {before} = transaction;
  transaction.keepsLocks = options.keepsLocks;
  let result, accepted = false;
  try {
    result = edit(before);
    if (options.preview && result?.ok !== false) {
      checkSplitRules(state,transaction);
      if (transaction.refused || !wallLocksIntact(before,state)) result = {ok:false,reason};
    }
    accepted = !options.preview && result?.ok !== false;
  } finally {
    try {
      const committed = finish(accepted);
      if (accepted && !committed) result = {ok:false,reason};
    } finally {
      if (outer) active.set(state,outer);
    }
  }
  return transaction.relation ? {ok:false,reason:"SPLIT_RELATION",relation:transaction.relation} : result;
}
