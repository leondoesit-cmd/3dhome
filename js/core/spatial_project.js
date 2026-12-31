import { normalizeSurveyFeatures } from "../survey.js";
const clone=(value)=>value==null?value:typeof structuredClone==="function"?structuredClone(value):JSON.parse(JSON.stringify(value));

export const SPATIAL_SCHEMA_VERSION=4;
const aliases={surveyFeatures:"surveyFeatures",nodes:"nodes",walls:"walls",wallTypes:"wallTypes",wallDefaults:"wallDefaults",acceptedAngles:"acceptedAngles",openings:"openings",items:"instances",roomMeta:"rooms",markers:"markers",slabOpenings:"slabOpenings",annotations:"annotations",wallCons:"wallCons",roomCons:"roomCons",planVars:"planVars"};
const installedAliases=new WeakMap();

export const MAX_CABINET_PRESETS = 30;

// Defaults supplied by the scene readers. Missing optional values and their
// JSON null spelling are equivalent on the wire.
export const sceneDefaults = {
  node: {}, opening: {}, room: {}, annotation: {}, constraint: {}, roomConstraint: {},
  variable: {}, features: {label:"",category:"site",locked:false}, wallType: {}, preset: {}, circuit: {}, branch: {},
  customModel: {}, board: {}, definition: {}, settings: {},
  wall: {
    locked:false, wallTypeId:"generic", thickness:10, height:270, datum:"center",
    loc:"center", kind:"normal", phase:"new", flip:false, layersReversed:false,
    coreFace:false,
  },
  item: {rot:0, locked:false, on:null, elev:null, hold:null, keep:null, rotUser:null},
  marker: {y:0, name:"", surface:"floor", wall:null, nx:0, nz:0, req:null, note:"", itemId:null},
  slab: {rot:0, name:""},
  device: {
    wall:null, s:null, label:"", sourceId:null, circuitId:null, branchId:null,
    branchIds:[], itemId:null, switchId:null, roomKey:null, generated:false,
  },
  run: {a:null, b:null, elev:null, color:null, fall:0, circuitId:null, explicit:false,
    branchId:null, generated:false},
};

// Reserve every original name before assigning deterministic names to legacy
// rows. New parts and presets use random ids at creation time.
function repairIds(list, field, prefix) {
  const reserved = new Set(list.map(row=>row?.[field]));
  const seen = new Set();
  let next = 0;
  for (const row of list) {
    if (!row || typeof row !== "object") continue;
    if (row[field] == null || row[field] === "" || seen.has(row[field])) {
      do { row[field] = prefix + ++next; } while (reserved.has(row[field]));
    }
    seen.add(row[field]);
  }
}

function repairParts(cab) {
  if (!Array.isArray(cab?.cols)) return;
  const parts = cab.cols.flatMap(col=>[col,...(Array.isArray(col?.secs) ? col.secs : [])]);
  repairIds(parts,"hid","p");
  for (const part of parts) if (part) part.id = part.hid;
}

export function repairPresetIds(list) {
  if (!Array.isArray(list)) return;
  repairIds(list,"id","u-legacy-");
  for (const preset of list) repairParts(preset?.cab);
}

export function repairProjectPresets(state) {
  function validIds(list, field) {
    const ids = new Set();
    for (const row of list) {
      if (!row || typeof row !== "object") continue;
      const id = row[field];
      if (id == null || id === "" || ids.has(id)) return false;
      ids.add(id);
    }
    return true;
  }

  function validParts(cab) {
    if (!Array.isArray(cab?.cols)) return true;
    const parts = cab.cols.flatMap(col=>[col,...(Array.isArray(col?.secs) ? col.secs : [])]);
    return validIds(parts,"hid") && parts.every(part=>!part || part.id === part.hid);
  }

  function repair(scene) {
    if (!scene) return;
    repairPresetIds(scene.cabinetPresets);
    for (const item of scene.instances ?? scene.items ?? []) repairParts(item?.cab);
  }
  repair(state.spatial || state);

  function reuseRows(original, repaired) {
    const result = repaired.map((row,i)=>{
      const old = original[i];
      return row === old || JSON.stringify(row) === JSON.stringify(old) ? old : row;
    });
    return result.some((row,i)=>row !== original[i]) ? result : original;
  }

  function repairedScene(scene) {
    const data = scene?.spatial ?? scene;
    if (!data) return scene;
    const items = data.instances ?? data.items;
    const presets = data.cabinetPresets;
    const fixPresets = Array.isArray(presets) &&
      (!validIds(presets,"id") || presets.some(preset=>!validParts(preset?.cab)));
    const fixItems = items?.some(item=>!validParts(item?.cab));
    if (!fixPresets && !fixItems) return scene;
    const next = {...data};
    if (fixPresets) {
      const repaired = clone(presets);
      repairPresetIds(repaired);
      next.cabinetPresets = reuseRows(presets,repaired);
    }
    if (fixItems) {
      const key = data.instances ? "instances" : "items";
      const repaired = items.map(item=>{
        if (validParts(item?.cab)) return item;
        const copy = clone(item);
        repairParts(copy.cab);
        return copy;
      });
      next[key] = repaired;
    }
    return scene.spatial ? {...scene,spatial:next} : next;
  }

  function repairedFloors(floors) {
    let changed = false;
    const result = floors?.map(floor=>{
      const scene = repairedScene(floor.scene);
      if (scene === floor.scene) return floor;
      changed = true;
      return {...floor,scene};
    });
    return changed ? result : floors;
  }

  const workspace = state.workspace;
  if (!workspace) return;
  const floors = repairedFloors(workspace.floors);
  if (floors !== workspace.floors) workspace.floors = floors;
  const options = workspace.designOptions?.map(option=>{
    const floors = repairedFloors(option.floors);
    return floors === option.floors ? option : {...option,floors};
  });
  if (options?.some((option,i)=>option !== workspace.designOptions[i])) workspace.designOptions = options;
}

/* STOREYS ARE NOT PART OF THE SPATIAL DOCUMENT. They live in
   state.workspace.floors, and each of those carries a `scene` — which is itself
   a document containing a spatial project. Copying the floor list in here made
   that recursive: every floor scene embedded the whole floor list as it stood
   one generation earlier, so each duplicate/switch round-trip multiplied the
   saved size. Measured on the ten-item demo scene, duplicating a storey twice
   took the project from 130 KB to 10 MB — in every save, every autosave and
   (since storeys became undoable) every history entry. Nothing outside this
   file ever read the copy. A legacy document that still carries one is dropped
   on import; workspace.floors has always been written alongside it. */
export function installSpatialProject(state) {
  if (!state.spatial) state.spatial={schemaVersion:SPATIAL_SCHEMA_VERSION,id:state.workspace?.id || "project-default",nodes:state.nodes || [],walls:state.walls || [],wallTypes:state.wallTypes || [],openings:state.openings || [],instances:state.items || [],rooms:state.roomMeta || {},markers:state.markers || [],slabOpenings:state.slabOpenings || [],annotations:state.annotations || [],wallCons:state.wallCons || [],roomCons:state.roomCons || [],planVars:state.planVars || [],cabinetPresets:state.cabinetPresets || [],revision:1};
  state.spatial.schemaVersion=SPATIAL_SCHEMA_VERSION;
  if (state.spatial.floors) delete state.spatial.floors;
  if (!Array.isArray(state.spatial.slabOpenings)) state.spatial.slabOpenings = state.slabOpenings || [];
  if (!Array.isArray(state.spatial.annotations)) state.spatial.annotations = state.annotations || [];
  spatialFeatures();
  function spatialFeatures() { if (!Array.isArray(state.spatial.surveyFeatures)) state.spatial.surveyFeatures=normalizeSurveyFeatures(state.surveyFeatures); }
  let bindings=installedAliases.get(state);
  if(!bindings){bindings={};installedAliases.set(state,bindings);}
  Object.entries(aliases).forEach(([legacy,canonical])=>{
    let binding=bindings[legacy];
    const descriptor=Object.getOwnPropertyDescriptor(state,legacy);
    // Check the actual descriptor: deletion/redefinition must still be repaired.
    // Accessors resolve state.spatial dynamically, including document replacement.
    if(binding&&descriptor?.get===binding.get&&descriptor?.set===binding.set&&descriptor.configurable&&descriptor.enumerable)return;
    const current=state[legacy];
    if (current!==undefined && state.spatial[canonical]===undefined) state.spatial[canonical]=current;
    if(!binding)binding=bindings[legacy]={configurable:true,enumerable:true,get(){return state.spatial[canonical];},set(value){state.spatial[canonical]=value;state.spatial.revision=(Number(state.spatial.revision)||0)+1;}};
    Object.defineProperty(state,legacy,binding);
  });
  return state.spatial;
}

// detached:false is for immediate serialization only; never keep or mutate it.
export function exportSpatialProject(state, { detached = true } = {}) {
  const spatial=installSpatialProject(state);
  const document={schemaVersion:spatial.schemaVersion,id:spatial.id,nodes:spatial.nodes,walls:spatial.walls,wallTypes:spatial.wallTypes,openings:spatial.openings,instances:spatial.instances,rooms:spatial.rooms,markers:spatial.markers,slabOpenings:spatial.slabOpenings || [],annotations:spatial.annotations || [],surveyFeatures:normalizeSurveyFeatures(spatial.surveyFeatures),wallCons:spatial.wallCons,roomCons:spatial.roomCons,planVars:spatial.planVars,cabinetPresets:spatial.cabinetPresets || [],revision:spatial.revision};
  for (const field of ["wallDefaults", "acceptedAngles"]) {
    if (spatial[field] && Object.keys(spatial[field]).length) document[field] = spatial[field];
  }
  return detached ? clone(document) : document;
}

export function importSpatialProject(state,source={}) {
  const spatial=installSpatialProject(state);
  spatial.surveyFeatures=normalizeSurveyFeatures(source.surveyFeatures);
  spatial.id=source.id || spatial.id; spatial.nodes=clone(source.nodes || []); spatial.walls=clone(source.walls || []); spatial.wallTypes=clone(source.wallTypes || []); spatial.openings=clone(source.openings || []);
  spatial.wallDefaults=clone(source.wallDefaults || {}); spatial.acceptedAngles=clone(source.acceptedAngles || {});
  spatial.instances=clone(source.instances || source.items || []); spatial.rooms=clone(source.rooms || source.roomMeta || {}); spatial.markers=clone(source.markers || []); spatial.slabOpenings=clone(source.slabOpenings || []); spatial.annotations=clone(source.annotations || []); spatial.wallCons=clone(source.wallCons || []); spatial.roomCons=clone(source.roomCons || []); spatial.planVars=clone(source.planVars || []); spatial.cabinetPresets=clone(source.cabinetPresets || []); spatial.revision=Number(source.revision)||1;
  return spatial;
}

export function touchSpatialProject(state) { const spatial=installSpatialProject(state); spatial.revision=(Number(spatial.revision)||0)+1; return spatial.revision; }
