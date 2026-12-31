import { sceneDefaults } from "../core/spatial_project.js";
import { derivedWallFields } from "../wall_protection.js";
import { wallCurveGeom } from "../wall_curves.js";
import { defaultLayerFor, nodeKindDef, runKindDef } from "../mep.js";
import { floorList } from "../floor_scene.js";
import { FURN } from "../furniture_models.js";
import { projectBoards } from "../cabinet/custom_boards.js";
import { stairSourceFloor } from "../stair_links.js";

// A plan is a map of floors, then kinds, then stable ids. The null floor
// holds document-wide records. Values are detached and shared only while
// immutable. A missing was/now on the wire means absence, including for fields.
export const kinds = {
  node: "nodes", wall: "walls", opening: "openings", room: "rooms",
  item: "instances", slab: "slabOpenings", device: "nodes", run: "runs",
  features: "surveyFeatures", constraint: "wallCons", roomConstraint: "roomCons",
  variable: "planVars", wallType: "wallTypes", marker:"markers", annotation:"annotations",
  preset:"cabinetPresets", circuit:"circuits", branch:"branches", customModel:"customModels",
  board:"cabinetBoards", definition:"definitions", settings:"settings"
};
export const documentKinds = ["workspace", "baseline", "redesign", "floor", "meshModel"];
export const workspaceFields = ["wallDefaults","guidance","survey","navigationProfile","name","constraints","comments","designOptions",
  "designOption","drawings","draftingStandard","sheetInfo","estimate","codeProfile","safeRoomPeriod","cameraViews","sun",
  "userLayers","referenceDatum","backdrop","softLight"];
export const floorFields = ["name", "elevation"];
export const sceneFields = ["acceptedAngles","wallDrawDefaults","floorTex","wallColor","roof","ignoredWarnings","hour",
  "northAngle","site","blueprintTrace","smarthome"];
export const mepFields = ["profile","routePolicy","snapAngle","wallRoute"];
export const personal = {
  root:["idc","clearRule","showCeiling","invisibleRoof","showDims","interiorDims","planStyle","cutaway","planRot","viewAxis"],
  workspace:["activeFloor","referenceFloor","showReferenceFloor","showAllFloors","referenceFollows","role","quality","compass"],
  mep:["show","show3D","xray","animate","layer","vis","layerVis"],
  spatial:["schemaVersion","id","revision"],parametric:["schemaVersion","revision"],
  site:["show","show2D","show3D","opacity","overlayOpacity","streetView"],
  blueprintTrace:["visible","opacity"]
};
export const shared = {
  root:[...sceneFields,"wallDefaults","workspace","spatial","mep","parametric","customModels","cabinetBoards","meshModels"],
  workspace:[...workspaceFields,"id","documentKey","floors","baselines","redesign"],
  floor:["id","scene",...floorFields],
  spatial:["acceptedAngles","wallDefaults","nodes","walls","wallTypes","openings","instances","rooms","markers","slabOpenings","annotations",
    "surveyFeatures","wallCons","roomCons","planVars","cabinetPresets"],
  mep:[...mepFields,"nodes","runs","circuits","branches"],parametric:["definitions"]
};
export const mepKinds = ["device","run","circuit","branch"];
export const rowId = (kind,row) => kind === "node" ? row.vid :
  kind === "customModel" || kind === "meshModel" ? row.key ?? row.id : row.id ?? row.name;
const empty = new Map();
export const rows = (plan, floor, kind) => plan.get(floor)?.get(kind) || empty;
export const optionOf = plan => rows(plan,null,"workspace").get("workspace")?.designOption?.active ?? null;
export function table(plan, floor, kind) {
  if (!plan.has(floor)) plan.set(floor, new Map());
  const groups = plan.get(floor);
  if (!groups.has(kind)) groups.set(kind, new Map());
  return groups.get(kind);
}

export function same(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  for (const key in a) if (!same(a[key], b[key])) return false;
  for (const key in b) if (a[key] === undefined && b[key] !== undefined) return false;
  return true;
}

function equivalent(kind, field, a, b) {
  if (a === b) return true;
  const fallback = sceneDefaults[kind]?.[field];
  if (kind === "item" && field === "keep") {
    if (Array.isArray(a) && !a.length) a = null;
    if (Array.isArray(b) && !b.length) b = null;
  }
  return same(a ?? fallback, b ?? fallback);
}

function measuredWall(wall,nodes) {
  const geometry = wallCurveGeom(wall,nodes);
  if (!geometry) return wall;
  const result = {...wall};
  delete result.a;
  delete result.b;
  for (const key of ["geometry","curve","geometryType","curveType","center","c","cx","cz",
    "centerX","centerZ","radius","r","sweep","sweepAngle","startAngle","endAngle",
    "clockwise","cw","direction","largeArc","bulge"]) delete result[key];
  result.bulge = geometry.bulge;
  for (const field of Object.keys(derivedWallFields)) delete result[field];
  return result;
}

function serviceDefaults(kind, row) {
  const device = kind === "device";
  const def = device ? nodeKindDef(row.sys,row.k) : runKindDef(row.sys,row.k);
  if (!def) return row;
  const layer = row.layer ?? defaultLayerFor(row.sys,row.k,device ? "node" : "run");
  if (device) return {...row,layer,elev:row.elev ?? def.elev ?? 100};
  return {...row,layer,dia:row.dia ?? def.dia ?? 2,exposed:row.exposed ?? !!def.exposed};
}

export function unchanged(kind, a, b, beforeNodes, afterNodes) {
  if (!a || !b) return false;
  if (a === b && kind !== "wall") return true;
  if (kind === "device" || kind === "run") {
    a = serviceDefaults(kind,a);
    b = serviceDefaults(kind,b);
  }
  if (kind === "wall") {
    if (beforeNodes && afterNodes) {
      a = measuredWall(a,beforeNodes);
      b = measuredWall(b,afterNodes);
      if (Math.abs(a.bulge-b.bulge) < 1e-8) b.bulge = a.bulge;
    } else {
      if (a.clearL == null && a.lockClearL != null) a = {...a,clearL:a.lockClearL};
      if (b.clearL == null && b.lockClearL != null) b = {...b,clearL:b.lockClearL};
    }
  }
  for (const key in b) if (a[key] !== b[key] && !equivalent(kind, key, a[key], b[key])) return false;
  for (const key in a) if (b[key] === undefined && !equivalent(kind, key, a[key], undefined)) return false;
  return true;
}

export function wireRecord(kind, row, nodes, definitions) {
  if (kind === "item") return itemRecord(row,definitions);
  if (kind === "wall") {
    const wall = {...row, a:nodes[row.a]?.vid, b:nodes[row.b]?.vid};
    for (const key of ["center","c"]) {
      for (const field of ["geometry","curve",null]) {
        const spec = field ? wall[field] : wall;
        const node = nodes[spec?.[key]];
        if (!node || typeof spec[key] === "object") continue;
        if (field) wall[field] = {...spec,[key]:node.vid};
        else wall[key] = node.vid;
      }
    }
    return wall;
  }
  if (kind === "run") {
    const {pts, ...rest} = row;
    return {...rest, first:pts?.[0], last:pts?.at(-1), bends:pts?.slice(1,-1)};
  }
  return row;
}

function readFloor(plan, previous, floor, scene, state) {
  const settings = select(scene,sceneFields);
  const angles = floorList(scene, "acceptedAngles");
  delete settings.acceptedAngles;
  if (angles) settings.acceptedAngles = angles;
  const presets = floorList(scene, "cabinetPresets");
  if (presets?.length) settings.presetOrder = presets.map(p=>({id:p.id}));
  if (settings.site) {
    settings.site = {...settings.site};
    for (const key of personal.site) delete settings.site[key];
  }
  if (settings.smarthome) settings.smarthome = select(settings.smarthome,["bindings","scenes","automations"]);
  if (settings.blueprintTrace) {
    settings.blueprintTrace = {...settings.blueprintTrace};
    for (const key of personal.blueprintTrace) delete settings.blueprintTrace[key];
  }
  const services = floorList(scene, "mep");
  const mep = select(services || {},mepFields);
  if (Object.keys(mep).length) settings.mep = mep;
  store(table(plan,floor,"settings"),rows(previous,floor,"settings"),"settings","settings",settings);
  const definitions = scene.parametric?.definitions || {};
  for (const [id,def] of Object.entries(definitions)) {
    if (def.metadata?.source === "built-in-library" && def.revision <= 1 && !rows(previous,floor,"definition").has(id)) continue;
    const {lastRebuild, ...design} = def;
    store(table(plan,floor,"definition"),rows(previous,floor,"definition"),"definition",id,design);
  }
  const nodes = floorList(scene, "nodes") ?? [];
  for (const kind in kinds) {
    const key = kinds[kind];
    if (kind === "settings" || kind === "definition") continue;
    let list = mepKinds.includes(kind) ? services?.[key] :
      ["customModel","board"].includes(kind) ? scene[key] : floorList(scene, key);
    if (scene === state && kind === "board") list = projectBoards(floorList(scene, "instances")) || list;
    if (scene === state && kind === "customModel") {
      const models = new Map((list || []).map(m=>[rowId(kind,m),m]));
      for (const item of floorList(scene, "instances") || []) {
        const model = FURN[item.type]?.custom;
        if (model) models.set(rowId(kind,model),model);
      }
      list = models.values();
    }
    if (!list) continue;
    const old = rows(previous, floor, kind);
    const next = table(plan, floor, kind);
    if (kind === "room") {
      for (const id of Object.keys(list)) store(next, old, kind, id, list[id]);
      continue;
    }
    for (const row of list) {
      if (!row) continue;
      const id = rowId(kind,row);
      const record = kind === "slab" && row.stairsId != null && row.stairsFloorId == null
        ? {...row, stairsFloorId:stairSourceFloor(row,state,floor)} : wireRecord(kind,row,nodes,definitions);
      store(next, old, kind, id, record);
    }
  }
}

// The builder projects dimensions and default rules onto instances. Compare
// the authored values even when a floor was reloaded into fresh objects.
function itemRecord(row, definitions = {}) {
  if (!row.definitionId || row.definitionId !== "builtin:"+row.type) return row;
  const copy = {...row};
  delete copy.definitionId;
  const configuration = definitions[row.definitionId]?.rules?.configuration || {};
  if (same(row.configuration,configuration)) delete copy.configuration;
  if (row.parameterOverrides) {
    const overrides = {...row.parameterOverrides};
    if (overrides.width === row.w) delete overrides.width;
    if (overrides.depth === row.d) delete overrides.depth;
    if (overrides.height === row.h) delete overrides.height;
    if (Object.keys(overrides).length) copy.parameterOverrides = overrides;
    else delete copy.parameterOverrides;
  }
  return copy;
}

function store(next, old, kind, id, row) {
  if (id == null || next.has(id)) throw new Error("Invalid or duplicate " + kind + " id");
  const prior = old.get(id);
  // Most rows are unchanged flat instances. Do not allocate a replacement or
  // run default/geometry normalization on the common path.
  next.set(id, prior && (same(prior,row) || unchanged(kind,prior,row)) ? prior : structuredClone(row));
}

function select(source, fields) {
  const record = {};
  for (const field of fields) if (source[field] !== undefined) record[field] = source[field];
  return record;
}

// Stored scenes can be flat or wrapped. Only the live planner exposes
// items and roomMeta as accessors. Copy just the branches that need repair.
export function canonicalScene(scene) {
  const spatial = scene?.spatial ?? scene;
  if (!spatial || typeof spatial !== "object") return scene;
  const flat = scene.spatial && [...shared.spatial,"items","roomMeta"].some(key => key in scene);
  if (!flat && !("items" in spatial || "roomMeta" in spatial)) return scene;
  const {items, roomMeta, ...data} = spatial;
  if (items != null) data.instances = floorList(scene, "instances");
  if (roomMeta != null) data.rooms = floorList(scene, "rooms");
  if (!scene.spatial) return data;
  const result = {...scene,spatial:data};
  for (const key of [...shared.spatial,"items","roomMeta"]) delete result[key];
  return result;
}

function canonicalOption(option) {
  if (!Array.isArray(option?.floors)) return option;
  let changed = false;
  const floors = option.floors.map(floor => {
    const scene = canonicalScene(floor?.scene);
    if (scene === floor?.scene) return floor;
    changed = true;
    return {...floor,scene};
  });
  return changed ? {...option,floors} : option;
}

// Older peers can patch a saved option at any level, including a single
// field under a flat item or room. Translate at the wire boundary.
export function canonicalChange(change, plan) {
  if (change?.kind !== "workspace" || change.field !== "designOptions") return change;
  let path = change.path || [];
  if (path[3] === "scene" && path.length > 4) {
    const options = rows(plan,null,"workspace").get("workspace")?.designOptions;
    const option = options?.find(o => o.id === path[0]?.id);
    const stored = option?.floors?.find(f => f.id === path[2]?.id)?.scene;
    if (stored?.spatial && (shared.spatial.includes(path[4]) || ["items","roomMeta"].includes(path[4]))) {
      path = [...path.slice(0,4),"spatial",...path.slice(4)];
    } else if (stored && !stored.spatial && path[4] === "spatial" && path.length > 5) {
      path = [...path.slice(0,4),...path.slice(5)];
    }
  }
  const depth = path.length;
  const scene = path[3] === "scene";
  const at = path[4] === "spatial" ? 5 : 4;
  const alias = scene && (path[at] === "items" ? "instances" : path[at] === "roomMeta" ? "rooms" : null);
  if (alias) {
    const keys = path.slice();
    keys[at] = alias;
    return {...change,path:keys};
  }
  const convert = value => {
    if (depth === 0 && Array.isArray(value)) return value.map(canonicalOption);
    if (depth === 1) return canonicalOption(value);
    if (depth === 2 && Array.isArray(value)) return canonicalOption({floors:value}).floors;
    if (depth === 3 && value?.scene) return {...value,scene:canonicalScene(value.scene)};
    if (scene && depth === at) return canonicalScene(value);
    return value;
  };
  return {...change,...(path.length && {path}),was:convert(change.was),now:convert(change.now)};
}

// Work-set locks are local preferences. Read the current table at admission,
// including when the host has replaced it since the last shared edit.
export const localLayerOwners = new WeakMap();

export function readPlan(state, previous = empty) {
  const plan = new Map();
  localLayerOwners.set(plan, state);
  const ws = state.workspace || {};
  const active = ws.activeFloor || "floor-1";
  const floors = ws.floors?.length ? ws.floors : [{id:active}];
  for (const floor of floors) {
    store(table(plan, null, "floor"), rows(previous, null, "floor"), "floor", floor.id, select(floor, floorFields));
    readFloor(plan, previous, floor.id, floor.id === active ? state : canonicalScene(floor.scene) || {}, state);
  }
  const meshes = new Map((state.meshModels || []).map(m=>[m.key,m]));
  for (const floor of floors) {
    for (const item of rows(plan,floor.id,"item").values()) {
      const model = FURN[item.type]?.meshModel;
      if (model) meshes.set(model.key,model);
    }
  }
  for (const [id,model] of meshes) store(table(plan,null,"meshModel"),rows(previous,null,"meshModel"),"meshModel",id,model);
  for (const baseline of ws.baselines || [])
    store(table(plan, null, "baseline"), rows(previous, null, "baseline"), "baseline", baseline.id, baseline);
  const workspace = select(ws, workspaceFields);
  if (Array.isArray(workspace.designOptions)) workspace.designOptions = workspace.designOptions.map(canonicalOption);
  const defaults = (state.spatial || state).wallDefaults;
  if (defaults) workspace.wallDefaults = defaults;
  for (const [kind, record] of [["workspace", workspace], ["redesign", ws.redesign || {}]])
    store(table(plan, null, kind), rows(previous, null, kind), kind, kind, record);
  return plan;
}

export function recordChanges(out, floor, kind, id, was, now) {
  if (was === now) return;
  if (!was || !now) {
    out.push({floor, kind, id, was, now});
    return;
  }
  if (["definition","customModel","meshModel"].includes(kind)) {
    out.push({floor,kind,id,was,now});
    return;
  }
  for (const field of new Set([...Object.keys(was), ...Object.keys(now)])) {
    if (equivalent(kind,field,was[field],now[field])) continue;
    const change = {floor,kind,id,field,was:was[field],now:now[field]};
    // The first or last option changes the presence of the list itself.
    // A keyed row deletion alone would restore an empty list on Undo.
    if (kind === "workspace" && ["designOption","designOptions"].includes(field) &&
        (change.was === undefined || change.now === undefined)) {
      out.push(change);
      continue;
    }
    if (["workspace","redesign","settings"].includes(kind) || ["smart","configuration","parameterOverrides",
        "materialOverrides","cab","runtimeState"].includes(field)) nestedChanges(out,change,[]);
    else out.push(change);
  }
}

function nestedChanges(out, change, path) {
  const {was,now} = change;
  if (same(was,now)) return;
  if (change.kind === "redesign" && path.at(-1) === "allowedWallIds" &&
      [was,now].every(v=>v === undefined || Array.isArray(v))) {
    const a = new Set(was), b = new Set(now);
    for (const member of new Set([...a,...b])) if (a.has(member) !== b.has(member))
      out.push({...change,path:[...path,{member}],was:a.has(member),now:b.has(member)});
    return;
  }
  const sample = now ?? was;
  const array = Array.isArray(sample);
  const compatible = v => v === undefined || v && typeof v === "object" && Array.isArray(v) === array;
  if (!sample || typeof sample !== "object" || !compatible(was) || !compatible(now) ||
      (array && ![...(was || []),...(now || [])].every(row=>row?.id != null))) {
    out.push(path.length ? {...change,path} : change);
    return;
  }
  const a = new Map(array ? (was || []).map(row=>[row.id,row]) : Object.entries(was || {}));
  const b = new Map(array ? (now || []).map(row=>[row.id,row]) : Object.entries(now || {}));
  const keys = new Set([...a.keys(),...b.keys()]);
  if (!keys.size) out.push(path.length ? {...change,path} : change);
  for (const key of keys) {
    const next = {...change,was:a.get(key),now:b.get(key)};
    const sub = [...path,array ? {id:key} : key];
    if (array && (!next.was || !next.now)) {
      const list = next.now ? now : was;
      const index = list.findIndex(row=>row.id === key);
      sub[sub.length-1] = {id:key, after:list[index-1]?.id ?? null, before:list[index+1]?.id ?? null};
      out.push({...next,path:sub});
    }
    else nestedChanges(out,next,sub);
  }
  if (array) {
    const oldOrder = [...a.keys()].filter(id=>b.has(id));
    const newOrder = [...b.keys()].filter(id=>a.has(id));
    if (!same(oldOrder,newOrder)) out.push({...change,path:[...path,{order:true}],was:oldOrder,now:newOrder});
  }
}

export function patchValue(value, path, now, index = 0) {
  if (index === path.length) return now;
  const key = path[index];
  if (typeof key === "object") {
    if (Object.hasOwn(key,"member")) {
      const members = new Set(value);
      if (now) members.add(key.member);
      else members.delete(key.member);
      return [...members].sort();
    }
    const list = [...(value || [])];
    if (key.order) {
      const byId = new Map(list.map(row=>[row.id,row]));
      const ordered = now.filter(id=>byId.has(id)).map(id=>byId.get(id));
      const ids = new Set(now);
      return list.map(row=>ids.has(row.id) ? ordered.shift() : row);
    }
    const at = list.findIndex(row=>row.id === key.id);
    if (at < 0 && index + 1 < path.length) throw Error("Missing nested record");
    const row = patchValue(list[at],path,now,index+1);
    if (at < 0 && row !== undefined) {
      const before = list.findIndex(r=>r.id === key.before);
      const after = list.findIndex(r=>r.id === key.after);
      const index = before >= 0 ? before : after >= 0 ? after+1 : key.after === null ? 0 : list.length;
      list.splice(index,0,row);
    }
    else if (at >= 0 && row === undefined) list.splice(at,1);
    else if (at >= 0) list[at] = row;
    return list;
  }
  const object = {...value};
  const next = patchValue(object[key],path,now,index+1);
  if (next === undefined) delete object[key];
  else object[key] = next;
  return Object.keys(object).length ? object : undefined;
}

export function diffPlans(before, after) {
  const out = [];
  for (const floor of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(floor), b = after.get(floor);
    for (const kind of new Set([...(a?.keys() || []), ...(b?.keys() || [])])) {
      const old = rows(before, floor, kind), next = rows(after, floor, kind);
      for (const [id, was] of old) {
        const now = next.get(id);
        if (now === was) continue;
        if (mepKinds.includes(kind) && unchanged(kind,was,now)) continue;
        recordChanges(out, floor, kind, id, was, now);
      }
      for (const [id, now] of next) if (!old.has(id)) recordChanges(out, floor, kind, id, undefined, now);
    }
  }
  return out;
}

export function diffStates(a, b) {
  const before = readPlan(a);
  return diffPlans(before, readPlan(b, before));
}

export const recordKey = ({floor,kind,id}) => JSON.stringify([floor,kind,id]);
export const fieldKey = change => JSON.stringify([change.floor,change.kind,change.id,change.field,
  change.path?.map(k=>k?.id == null ? k : {id:k.id})]);
export const inverse = changes => changes.map(c => ({...c, was:c.now, now:c.was}));
