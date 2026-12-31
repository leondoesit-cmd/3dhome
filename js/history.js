import { inRoom } from "./geometry/room_boundary.js";
import { floorList } from "./floor_scene.js";
import { conLabelText, setConReport, rememberWallSolve } from "./wall_constraints.js";
import { createHistoryValuePool } from "./core/history_value_pool.js";
import { historyPoolRoots, retainHistoryPool } from './core/history_pool_roots.js';
import { mergeBaselineArchives } from "./redesign.js";
// Undo/redo via JSON snapshots of the model (walls/rooms/openings/furniture/MEP).
// Display/environment settings (time, north, floor, wall color) are intentionally NOT tracked.
//
// The stack machinery lives in edit_history.js and is shared with the CAD
// modeler and the cabinet designer; what stays here is what is specific to the
// plan — which fields make up a snapshot, how one is put back, and the texture
// pool that keeps snapshots small.
import { createHistory } from "./edit_history.js";
import { createHistoryPanel } from "./ui_history.js";
import { canEditPlan, S, uid, cancelDraftGestures } from "./state.js";
import { planDocumentChanged } from "./plan_sync.js";
import { render2D } from "./plan2d.js";
import { fillProps, refreshTree, serialize, flash, syncDocumentControls } from "./ui.js";
import { startMsg } from "./studio_shell/start_strings.js";
import { withoutRoomPrompts } from "./ui_tree.js";
import { ensureMEP, nodeLabel, runLabel } from "./mep.js";
import { renderPanel as refreshMEPPanel } from "./ui_mep.js";
import { snapshotSmart, loadSmart } from "./smarthome.js";
import { markDirty, keepBeforeNavigation, recoveryLineage, restoreRecoveryLineage } from "./persist.js";
import { FURN, flabel } from "./furniture.js";
import { t } from "./i18n.js";
import { roomDisplayName } from "./generator/room_names.js";
import { roomByKey, roomName } from "./geometry.js";
import { select } from "./ui_props.js";
import {
  ensureParametricProject,
  importParametricProject,
  rebuildProject,
} from "./core/project.js";
import { exportSpatialProject, importSpatialProject } from "./core/spatial_project.js";
import { normalizeBlueprintReference, syncBlueprintTraceControls } from "./blueprint_trace.js";
import { captureFloor } from "./floors.js";

const CAP = 80;
const definitionPool = createHistoryValuePool();

/* ---- texture interning ---------------------------------------------------
   Uploaded wall/floor textures are stored on the model as base64 data URLs
   (wall.tex, roomMeta[k].floorTex). Serializing those into every snapshot made
   each undo entry carry a full copy of every texture in the scene — a 4-wall
   plan with one 29 KB texture already cost ~9 MB across the 80-entry cap, and
   a real apartment scales that by an order of magnitude.
   So snapshots store a short token instead, and the bytes live once in a pool.
   Collection retains tokens referenced by every available history branch and
   the live document. Independent checkpoints carry their own pool entries. */
const TEX_TOKEN = "@tex:";
var texById = new Map(), texKeyFor = new Map(), texSeq = 0;
function texPack(key, value) {
  if(key === "parametric" && value && typeof value === "object") return definitionPool.pack(value);
  if (typeof value !== "string" || value.lastIndexOf("data:", 0) !== 0) return value;
  var k = texKeyFor.get(value);
  if (!k) {
    k = TEX_TOKEN + ++texSeq;
    texKeyFor.set(value, k);
    texById.set(k, value);
  }
  return k;
}
function texUnpack(key, value) {
  if(key === "parametric") return definitionPool.unpack(value);
  // only swap back tokens we actually issued, so an unrelated string that
  // happens to look like one passes through untouched
  if (typeof value === "string" && texById.has(value)) return texById.get(value);
  return value;
}

// Gesture comparisons use the same texture pool as Undo.
export function gestureSpatial(saved) {
  return JSON.parse(saved.model,texUnpack).spatial;
}

/* ---- storey interning ----------------------------------------------------
   Floors are model content, not display state, so adding or removing a storey
   has to be as undoable as moving a wall — which means the workspace travels in
   every snapshot. Copying every storey's scene into all 80 of them does not:
   the entry would carry the whole building on each keystroke.

   Two observations make it cheap. The ACTIVE floor's scene is already in the
   entry, as `spatial` — so it is dropped here and re-captured on the way back
   in. And an INACTIVE floor's scene is not touched at all between edits, so it
   can be shared by reference: captureFloor() replaces the active floor's scene
   object, and cross-storey edits must also replace the scene they change.
   Each replacement receives a new token. Same bargain as
   the texture pool above, and collected against the same retained snapshots. */
const baselinePool = new Map();
let baselineTokens = new WeakMap();
let baselineSeq = 0, rollingBackBaseline = false;
const FLOOR_TOKEN = "@floor:";
var floorById = new Map(), floorTokenFor = new WeakMap(), floorSeq = 0;
const vectorById = new Map();
let vectorTokenFor = new WeakMap(), vectorSeq = 0;
function blueprintPack(reference) {
  if (!reference) return reference;
  const { opacity, visible, ...sheet } = reference;
  const vector = reference?.vector;
  if (!vector || typeof vector !== "object") return sheet;
  let token = vectorTokenFor.get(vector);
  if (!token || !vectorById.has(token)) {
    token = "@vector:" + ++vectorSeq;
    vectorTokenFor.set(vector, token);
    /* A vector normalizeBlueprintReference has checked is frozen through and
       through, so the pool can share it; anything else is copied so a later
       edit of the original cannot reach back into history. */
    vectorById.set(token, Object.isFrozen(vector) ? vector : structuredClone(vector));
  }
  return { ...sheet, vector: token };
}
/* Every undo hands back the same frozen vector: normalization returns a
   checked one as it is, and blueprint_trace keys its Path2D cache on that
   identity (a copy per undo rebuilt every path). */
function blueprintUnpack(reference) {
  const token = reference?.vector;
  const pooled = vectorById.has(token);
  if (pooled) reference.vector = vectorById.get(token);
  const restored = normalizeBlueprintReference(reference);
  // Normalization may replace an unchecked vector (one from a portable
  // checkpoint): from then on the pool holds the checked, frozen copy.
  if (restored?.vector && pooled) {
    vectorById.set(token, restored.vector);
    vectorTokenFor.set(restored.vector, token);
  }
  return restored;
}
function floorPack(workspace) {
  if (!workspace || !Array.isArray(workspace.floors)) return workspace || null;
  var out = Object.assign({}, workspace);
  if (Array.isArray(workspace.baselines)) {
    let token = baselineTokens.get(workspace.baselines);
    if (!token || !baselinePool.has(token)) { token = "@baseline:" + ++baselineSeq; baselineTokens.set(workspace.baselines, token); baselinePool.set(token, workspace.baselines); }
    out.baselines = token;
  }
  // the stored design options (js/design_options.js): a frozen list, replaced
  // whole on every change, so it is shared by identity like the baselines
  if (Array.isArray(workspace.designOptions)) {
    let token = baselineTokens.get(workspace.designOptions);
    if (!token || !baselinePool.has(token)) { token = "@baseline:" + ++baselineSeq; baselineTokens.set(workspace.designOptions, token); baselinePool.set(token, workspace.designOptions); }
    out.designOptions = token;
  }
  out.floors = workspace.floors.map(function (f) {
    if (!f || typeof f !== "object") return f;
    var copy = Object.assign({}, f);
    if (f.id === workspace.activeFloor) {
      copy.scene = null; // it IS `spatial`; apply() re-captures it
      return copy;
    }
    if (!f.scene || typeof f.scene !== "object") return copy;
    var token = floorTokenFor.get(f.scene);
    if (!token || !floorById.has(token)) {
      token = FLOOR_TOKEN + ++floorSeq;
      floorTokenFor.set(f.scene, token);
      floorById.set(token, f.scene);
    }
    copy.scene = token;
    return copy;
  });
  return out;
}
function floorUnpack(workspace) {
  if (!workspace || !Array.isArray(workspace.floors)) return workspace;
  if (baselinePool.has(workspace.baselines)) workspace.baselines = baselinePool.get(workspace.baselines);
  if (baselinePool.has(workspace.designOptions)) workspace.designOptions = baselinePool.get(workspace.designOptions);
  workspace.floors.forEach(function (f) {
    if (!f || typeof f.scene !== "string" || !floorById.has(f.scene)) return;
    /* Hand back a copy: the live model mutates whatever it is given, and the
       pooled scene has to stay exactly as the snapshot that referenced it left
       it. Registering the copy keeps the NEXT snapshot on one token instead of
       pooling the same storey again per undo. */
    var restored = JSON.parse(JSON.stringify(floorById.get(f.scene)));
    floorTokenFor.set(restored, f.scene);
    f.scene = restored;
  });
  return workspace;
}

/* What has to run after a snapshot is put back, registered by the modules that
   own it rather than reached for by name from here. The floor tab strip is the
   case that forced it: planner_chrome.js is its own <script type="module"> in
   index.html, deliberately outside main.js's graph, so this file cannot import
   it — and calling window.__plannerChrome.renderFloorTabs() instead meant a
   rename would silently stop undo from refreshing the storey tabs, with neither
   link_check nor module_check able to see it. A registration is a named import
   in the other direction, which both of them do check. Same shape as
   onAfterSolve (wall_constraints.js) and onAfterRender (plan2d.js). */
var afterRestore = [];
export function onAfterRestore(fn) {
  if (typeof fn === "function") afterRestore.push(fn);
}

let sharedHistoryHooks = null;
let navigationApplied = true, skippedStep = false;
let navigationOperation;
export function setSharedHistoryHooks(hooks) { sharedHistoryHooks = hooks; }
let resettingHistory = false;
export function resetSharedDocumentHistory() {
  sharedHistoryHooks?.reset();
  resettingHistory = true;
  try { H.clear().seed(); }
  finally { resettingHistory = false; }
}

// Project the existing history edges once, when the first visitor joins.
// A snapshot contains the active floor inline and pools the other floors.
export function sharedHistorySteps(readPlan) {
  const {nodes,pos} = H.saveSession(false);
  const active = new Set();
  for (let node = nodes.get(pos); node; node = nodes.get(node.parent)) active.add(node.id);
  const plans = new Map(), steps = [];
  const corners = new Map();
  const live = readPlan(S);
  function identify(scene, floor) {
    const nodes = floorList(scene, "nodes") ?? [];
    if (!nodes.some(n => !n.vid)) return;
    if (!corners.has(floor)) corners.set(floor, [...(live.get(floor)?.get("node")?.keys() || [])]);
    const ids = corners.get(floor);
    const used = new Set(nodes.map(n => n.vid));
    nodes.forEach((node, index) => {
      if (node.vid) return;
      if (!ids[index] || used.has(ids[index])) ids[index] = "v" + uid();
      node.vid = ids[index];
      used.add(node.vid);
    });
  }
  for (const node of nodes.values()) {
    const saved = JSON.parse(node.snap,texUnpack);
    if (saved.workspace?.documentKey !== S.workspace?.documentKey || saved.workspace?.id !== S.workspace?.id) continue;
    const workspace = floorUnpack(saved.workspace);
    const state = {...saved.documentSettings,...saved,workspace,blueprintTrace:blueprintUnpack(saved.blueprintTrace)};
    identify(state, workspace.activeFloor);
    for (const floor of workspace.floors || []) {
      if (floor.id !== workspace.activeFloor) identify(floor.scene, floor.id);
    }
    const before = plans.get(node.parent);
    const after = readPlan(state,before);
    plans.set(node.id,after);
    if (before) steps.push({id:node.id,active:active.has(node.id),before,after});
  }
  return steps;
}
function snap() {
  var m = S.mep;
  const project = ensureParametricProject(S);
  return JSON.stringify({
    spatial: exportSpatialProject(S, { detached: false }),
    workspace: floorPack(S.workspace),
    recoveryLineage: recoveryLineage(),
    // Restore document settings only across a document swap. Ordinary model
    // undo leaves the user's current drawing and display settings in place.
    documentSettings: { site: S.site, wallDrawDefaults: S.wallDrawDefaults, layers: S.layers,
      workSet: S.workSet, workSetPinned: S.workSetPinned, phaseView: S.phaseView, layerSolo: S.layerSolo,
      floorTex: S.floorTex, planStyle: S.planStyle, cutaway: S.cutaway, hour: S.hour,
      northAngle: S.northAngle, viewAxis: S.viewAxis, planRot: S.planRot,
      showCeiling: S.showCeiling, invisibleRoof: S.invisibleRoof, showDims: S.showDims, interiorDims: S.interiorDims },
    // acknowledged constraint warnings: "ignore this one" is an edit like any
    // other, so Ctrl+Z brings the glow back
    ignoredWarnings: S.ignoredWarnings || {},
    blueprintTrace: blueprintPack(S.blueprintTrace),
    roof: S.roof,
    wallColor: S.wallColor, // a paint or style for the whole home changes it
    idc: S.idc,
    parametric: { schemaVersion: project.schemaVersion, definitions: project.definitions, revision: project.revision },
    // MEP geometry is part of the model, so it belongs in the snapshot. ui_mep
    // always pushes history before mutating; while this was missing, every MEP
    // edit pushed a snapshot identical to the current geometry, so the first
    // Ctrl+Z appeared to do nothing and the second reverted an unrelated older
    // edit. Only nodes/runs are tracked — the view flags (show/xray/layer/vis)
    // are display state, like the environment settings above.
    mep: m ? { nodes: m.nodes, runs: m.runs, circuits: m.circuits || [], branches: m.branches || [], profile: m.profile, routePolicy: m.routePolicy || {},
      show: m.show, show3D: m.show3D, xray: m.xray, snapAngle: m.snapAngle, wallRoute: m.wallRoute,
      animate: m.animate, layer: m.layer, vis: m.vis, layerVis: m.layerVis } : null,
    smarthome: snapshotSmart(),
  }, texPack);
}
function apply(str, selection, restoreHistory, target, kind) {
  var s;
  try {
    s = JSON.parse(str, texUnpack);
  } catch (err) {
    // A corrupt undo entry is rare (quota / mid-write crash) but wiping the
    // live model for it is worse — keep the current scene and drop the entry.
    return false;
  }
  if (!s || typeof s !== "object") return false;
  const restoring = S.restoringHistory;
  S.restoringHistory = true;
  try {
    const shared = sharedHistoryHooks?.beforeRestore(target, s.workspace, restoreHistory || rollingBackBaseline, skippedStep);
    if (shared?.blocked) return "blocked";
    let documentSwap = false;
    if (!shared && s.workspace && typeof s.workspace === "object") {
      const previous = S.workspace;
      if (target != null && (previous?.documentKey !== s.workspace.documentKey || kind === "project-import")) {
        const source = H.position();
        const retry = navigationOperation || (() => H.jump(target));
        const kept = keepBeforeNavigation(serialize, ok => {
          if (H.position() !== source) return;
          if (!ok) flash(startMsg("keepHomeFailed"), "error");
          else retry();
        });
        if (!kept) {
          if (kept === false) flash(startMsg("keepHomeFailed"), "error");
          return "blocked";
        }
      }
      S.wallEditProposal = null;
      S.workspace = floorUnpack(JSON.parse(JSON.stringify(s.workspace)));
      restoreRecoveryLineage(s.recoveryLineage);
      planDocumentChanged();
      if ((kind === "project-import" || previous?.documentKey !== S.workspace.documentKey) && s.documentSettings) {
        Object.assign(S, s.documentSettings);
        documentSwap = true;
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("site:reload"));
          window.dispatchEvent(new CustomEvent("layers:changed"));
        }
      }
      if (!rollingBackBaseline && previous?.documentKey && previous.documentKey === S.workspace.documentKey)
        S.workspace.baselines = mergeBaselineArchives(previous.baselines, S.workspace.baselines);
    }
    if (shared || !s.workspace) S.wallEditProposal = null;
    if (!shared) {
      if (s.spatial) importSpatialProject(S,s.spatial);
      else {
        S.nodes = s.nodes || [];
        S.walls = s.walls || [];
        S.openings = s.openings || [];
        S.items = s.items || [];
        S.markers = s.markers || [];
        S.slabOpenings = s.slabOpenings || [];
        S.annotations = s.annotations || [];
        S.roomMeta = s.roomMeta || {};
        S.wallDefaults = s.wallDefaults || {};
        S.acceptedAngles = s.acceptedAngles || {};
      }
      S.ignoredWarnings = s.ignoredWarnings || {};
      const currentSheet = S.blueprintTrace;
      S.blueprintTrace = blueprintUnpack(s.blueprintTrace);
      if (currentSheet && S.blueprintTrace) {
        S.blueprintTrace.opacity = currentSheet.opacity;
        S.blueprintTrace.visible = currentSheet.visible;
      }
      S.roof = s.roof || null;
      if (Number.isFinite(s.wallColor)) S.wallColor = s.wallColor;
      syncBlueprintTraceControls();
      S.warnHover = S.warnSel = null;
      S.conHover = null;
      S.idc = s.idc || 1;
      importParametricProject(S, s.parametric || {});
      var m = ensureMEP();
      if (documentSwap && s.mep) Object.assign(m, s.mep);
      m.nodes = (s.mep && s.mep.nodes) || [];
      m.runs = (s.mep && s.mep.runs) || [];
      m.circuits = (s.mep && s.mep.circuits) || [];
      m.branches = (s.mep && s.mep.branches) || [];
      if (s.mep && s.mep.profile) m.profile = s.mep.profile;
      m.routePolicy = (s.mep && s.mep.routePolicy) || {};
      m.route = null; // an in-progress polyline can't survive a state swap
      m.place = null;
      if (!s.mep) S.mep = null;
      // Rebuilding a legacy item can add definition IDs, overrides and cached
      // dimensions. Build runtime data from a copy so the saved item stays exact.
      const runtimeState = { ...S, spatial: undefined, items: JSON.parse(JSON.stringify(S.items)),
        parametric: JSON.parse(JSON.stringify(S.parametric || {})), restoringHistory: false };
      rebuildProject(runtimeState, FURN);
      if (S.parametric) {
        S.parametric.runtime = runtimeState.parametric.runtime;
        S.parametric.derived = runtimeState.parametric.derived;
      }
      loadSmart(s.smarthome);
      if (documentSwap) {
        syncDocumentControls();
        if (typeof window !== "undefined") window.dispatchEvent(new Event("planner-navigation-restored"));
      }
    } else {
      navigationApplied = shared.changed;
      skippedStep = !!shared.skipped;
      if (shared.changed || target == null) sharedHistoryHooks.restore(shared.plan);
    }
    // Rebuild the active scene only after restoring its services and bindings.
    rememberWallSolve();
    if (S.workspace?.floors?.length) {
      try { captureFloor(); } catch (err) { /* floor IO not configured yet */ }
    }
    S.sel = selection ? checkpointSelection(selection.sel, true) : null;
    if (selection) {
      S.warnSel = selection.warnSel;
      S.wallOpenFocus = selection.wallOpenFocus;
      S.wallEditEnd = selection.wallEditEnd;
    }
    /* Undo can run while the wall tool is continuing from an existing endpoint,
       and every transient reference in S points into the model this swap has just
       replaced. One list, shared with the floor switch, which replaces the model
       for the same reason — see cancelDraftGestures() in state.js. */
    cancelDraftGestures();
    S.dirty3D = true;
    try {
      render2D();
      fillProps();
      // undo/redo restores whole layouts at once — those enclosures are not new
      // discoveries and must not each pop a "name this room?" prompt
      withoutRoomPrompts(refreshTree);
      afterRestore.forEach(function (fn) {
        try { fn(); } catch (err) { /* one bad listener must not eat the undo */ }
      });
      refreshMEPPanel();
      if (typeof window !== "undefined" && typeof window.__renderSmartHome === "function") window.__renderSmartHome();
    } finally {
      // A repaint can throw even after the saved model is back in place.
      restoreHistory?.();
    }
    return true;
  } finally {
    S.restoringHistory = restoring || false;
  }
}

/* ---- the object inventory -------------------------------------------------
   What the history TREE needs on top of the snapshots: which objects each step
   touched, and how they nest. Rather than make eighty-odd pushHistory() call
   sites declare that, it is derived — this reads a snapshot and lists what is
   in it with a signature per object, and edit_history diffs one list against
   the previous one. A step that moved a wall names that wall without the code
   that moved it knowing anything about history.

   The parent links are the ones that survive the model changing shape:
     opening -> the wall it is cut into
     device  -> the wall it is mounted on;  pipe/cable -> the device it feeds
     piece   -> the piece it is stacked on, or the point that reserves it
   Rooms deliberately do NOT parent their walls (a wall belongs to two rooms).
   The room's contents are resolved live instead, by subtree() below. */
function flattenSnap(s) {
  if (!s || typeof s !== "object") return s;
  if (!s.spatial) return s;
  return {
    nodes: s.spatial.nodes,
    walls: s.spatial.walls,
    openings: s.spatial.openings,
    items: s.spatial.instances || s.spatial.items,
    markers: s.spatial.markers,
    slabOpenings: s.spatial.slabOpenings,
    roomMeta: s.spatial.rooms || s.spatial.roomMeta,
    wallCons: s.spatial.wallCons,
    roomCons: s.spatial.roomCons,
    mep: s.mep,
  };
}
function scan(str) {
  var s;
  // no texUnpack: a texture stays the short token it was interned as, so a
  // signature costs a few characters instead of a megabyte of base64
  try {
    s = JSON.parse(str);
  } catch (err) {
    return [];
  }
  if (!s || typeof s !== "object") return [];
  s = flattenSnap(s);
  var out = [],
    nodes = s.nodes || [],
    heldBy = {};
  (s.markers || []).forEach(function (m) {
    if (m && m.itemId != null) heldBy[m.itemId] = m.id;
  });
  function pt(i) {
    var n = nodes[i];
    return n ? n.x + "," + n.z : "-";
  }
  (s.walls || []).forEach(function (w) {
    // a wall's corners are part of what the wall IS: dragging a corner is an
    // edit of the walls that meet there, not of an anonymous node index
    out.push({
      id: "wall:" + w.id,
      kind: "wall",
      label: t("wall") + " " + w.id,
      sig: JSON.stringify(w) + "|" + pt(w.a) + "|" + pt(w.b),
    });
  });
  (s.openings || []).forEach(function (o) {
    out.push({
      id: "opening:" + o.id,
      parent: o.wall != null ? "wall:" + o.wall : null,
      kind: "opening",
      label: t(o.type === "door" ? "door" : o.type === "passage" ? "passage" : "window"),
      sig: JSON.stringify(o),
    });
  });
  (s.items || []).forEach(function (it) {
    out.push({
      id: "item:" + it.id,
      parent: it.on != null ? "item:" + it.on : heldBy[it.id] != null ? "marker:" + heldBy[it.id] : null,
      kind: "item",
      label: flabel(it.type),
      sig: JSON.stringify(it),
    });
  });
  (s.markers || []).forEach(function (m, i) {
    out.push({
      id: "marker:" + m.id,
      kind: "marker",
      label: m.name || "P" + (i + 1),
      sig: JSON.stringify(m),
    });
  });
  (s.slabOpenings || []).forEach(function (o) {
    out.push({
      id: "slabvoid:" + o.id,
      kind: "slabvoid",
      label: o.name || "Void",
      sig: JSON.stringify(o),
    });
  });
  for (const c of [...(s.wallCons || []), ...(s.roomCons || [])]) {
    out.push({ id: "con:" + c.id, kind: "con", label: c.type.startsWith("room") ? t("cw_roomRule", {room: s.roomMeta?.[c.room]?.name || t("room")}) : conLabelText(c, t), sig: JSON.stringify(c) });
  }
  var rm = s.roomMeta || {};
  Object.keys(rm).forEach(function (k) {
    var m = rm[k] || {};
    // `hid` is the room's identity across wall edits (see geometry.js); the
    // key itself is a list of bounding walls and changes whenever they do
    out.push({
      id: "room:" + (m.hid || k),
      kind: "room",
      label: roomDisplayName(m) || t("room"),
      sig: JSON.stringify(m),
    });
  });
  var mp = s.mep || {};
  (mp.nodes || []).forEach(function (n) {
    out.push({
      id: "mepnode:" + n.id,
      parent: n.wall != null ? "wall:" + n.wall : null,
      kind: "mep",
      label: nodeLabel(n.sys, n.k),
      sig: JSON.stringify(n),
    });
  });
  (mp.runs || []).forEach(function (r) {
    out.push({
      id: "meprun:" + r.id,
      parent: r.a != null ? "mepnode:" + r.a : null,
      kind: "mep",
      label: runLabel(r.sys, r.k),
      sig: JSON.stringify(r),
    });
  });
  return out;
}

/* What "and everything under it" means for a plan object, resolved against the
   CURRENT model. Containment here is geometric — a room holds the pieces
   standing inside it, which no stored link records — so it cannot be read off
   a snapshot; edit_history unions this with the parent links above, which is
   what keeps a piece that was deleted five steps ago inside its room's
   history. */
function subtree(id) {
  var at = id.indexOf(":"),
    kind = id.slice(0, at),
    key = id.slice(at + 1),
    out = [];
  function stack(itemId) {
    S.items.forEach(function (o) {
      if (String(o.on) !== String(itemId)) return;
      out.push("item:" + o.id);
      stack(o.id);
    });
  }
  function onWall(wid) {
    (S.openings || []).forEach(function (o) {
      if (String(o.wall) === String(wid)) out.push("opening:" + o.id);
    });
    var m = S.mep;
    if (m)
      m.nodes.forEach(function (n) {
        if (String(n.wall) !== String(wid)) return;
        out.push("mepnode:" + n.id);
        fromNode(n.id);
      });
  }
  function fromNode(nid) {
    var m = S.mep;
    if (!m) return;
    m.runs.forEach(function (r) {
      if (String(r.a) === String(nid) || String(r.b) === String(nid)) out.push("meprun:" + r.id);
    });
  }
  if (kind === "item") stack(key);
  else if (kind === "wall") onWall(key);
  else if (kind === "mepnode") fromNode(key);
  else if (kind === "marker") {
    var mk = (S.markers || []).find(function (m) {
      return String(m.id) === key;
    });
    if (mk && mk.itemId != null) {
      out.push("item:" + mk.itemId);
      stack(mk.itemId);
    }
  } else if (kind === "room") {
    var rkey = roomKeyOf(key);
    if (!rkey) return out;
    rkey.split(",").forEach(function (wid) {
      out.push("wall:" + wid);
      onWall(wid);
    });
    var r = roomByKey(rkey);
    if (r) {
      S.items.forEach(function (it) {
        if (!inRoom(r, it.x, it.z)) return;
        out.push("item:" + it.id);
        stack(it.id);
      });
      (S.markers || []).forEach(function (m) {
        if (inRoom(r, m.x, m.z)) out.push("marker:" + m.id);
      });
      (S.slabOpenings || []).forEach(function (o) {
        if (inRoom(r, o.x, o.z)) out.push("slabvoid:" + o.id);
      });
    }
  }
  return out;
}

/* A room is identified by its metadata's `hid` when it has metadata, and by
   its wall-list key when it does not (an enclosure nobody has named yet still
   has contents worth scoping to). Both resolve to the key the geometry uses. */
function roomKeyOf(id) {
  var found = null;
  Object.keys(S.roomMeta).forEach(function (k) {
    var m = S.roomMeta[k];
    if (m && (m.hid === id || k === id)) found = k;
  });
  if (found) return found;
  return roomByKey(id) ? id : null;
}

/* The history panel's idea of "the selected object", and the way back: a chip
   on a step selects what it names, which re-scopes the panel to it. One
   selection model, read in both directions. */
function scopeId() {
  var sel = S.sel;
  if (!sel || !sel.ref) return null;
  if (sel.kind === "item") return "item:" + sel.ref.id;
  if (sel.kind === "wall") return "wall:" + sel.ref.id;
  if (sel.kind === "opening") return "opening:" + sel.ref.id;
  if (sel.kind === "marker") return "marker:" + sel.ref.id;
  if (sel.kind === "slabvoid") return "slabvoid:" + sel.ref.id;
  if (sel.kind === "mepNode") return "mepnode:" + sel.ref.id;
  if (sel.kind === "mepRun") return "meprun:" + sel.ref.id;
  if (sel.kind === "room") {
    var m = S.roomMeta[sel.ref];
    return "room:" + ((m && m.hid) || sel.ref);
  }
  return null; // a bare corner is not an object of its own — its walls are
}
/* What to call the scoped object in the panel's filter chip. The history's own
   record only knows objects a scan has seen, and an enclosure that was never
   named has no record at all — so the name comes from the live model, the same
   one the inspector shows. */
function labelFor(id) {
  var at = id.indexOf(":"),
    kind = id.slice(0, at),
    key = id.slice(at + 1);
  if (kind === "room") {
    var rkey = roomKeyOf(key);
    return (rkey && roomName(rkey)) || t("room");
  }
  if (kind === "item") {
    var it = S.items.find(function (o) {
      return String(o.id) === key;
    });
    if (it) return flabel(it.type);
  }
  if (kind === "wall") return t("wall") + " " + key;
  return "";
}

function pick(id) {
  var at = id.indexOf(":"),
    kind = id.slice(0, at),
    key = id.slice(at + 1);
  function byId(list) {
    return (list || []).find(function (o) {
      return String(o.id) === key;
    });
  }
  function as(k, list) {
    var ref = byId(list);
    return ref ? { kind: k, ref: ref } : null;
  }
  var m = S.mep,
    sel = null;
  if (kind === "item") sel = as("item", S.items);
  else if (kind === "wall") sel = as("wall", S.walls);
  else if (kind === "opening") sel = as("opening", S.openings);
  else if (kind === "marker") sel = as("marker", S.markers);
  else if (kind === "slabvoid") sel = as("slabvoid", S.slabOpenings);
  else if (kind === "mepnode") sel = m && as("mepNode", m.nodes);
  else if (kind === "meprun") sel = m && as("mepRun", m.runs);
  else if (kind === "room") {
    Object.keys(S.roomMeta).forEach(function (k) {
      var mm = S.roomMeta[k];
      if (mm && (mm.hid === key || k === key)) sel = { kind: "room", ref: k };
    });
  }
  // an object the step deleted has nothing to select; the panel keeps its
  // scope on it anyway, which is the only way to read its history at all
  if (!sel) return;
  select(sel);
  render2D();
  refreshTree();
  refreshHistoryPanel();
}

var poolCollectionTimer = null;
function schedulePoolCollection() {
  clearTimeout(poolCollectionTimer);
  poolCollectionTimer = setTimeout(function () {
    poolCollectionTimer = null;
    const roots = historyPoolRoots(H.retainedSnapshots().concat(snap()));
    retainHistoryPool(texById, roots, function (token, value) { if (texKeyFor.get(value) === token) texKeyFor.delete(value); });
    retainHistoryPool(floorById, roots);
    retainHistoryPool(baselinePool, roots);
    retainHistoryPool(vectorById, roots);
    definitionPool.retain(roots);
  }, 1500);
}
const H = createHistory({
  canNavigate: canEditPlan,
  // A Viewer reached by undoing a file open can retrace that document swap.
  canRedoStep: kind => kind === "project-import" && !S.sharedViewOnly && !S.joiningPlan,
  get: snap,
  set: (str, target, kind) => apply(str, undefined, undefined, target, kind),
  cap: CAP,
  scan: scan,
  subtree: subtree,
  onChange: function (reason) {
    S.wallEditProposal = null;
    sharedHistoryHooks?.step(H.position());
    sharedHistoryHooks?.schedule();
    if (!resettingHistory && reason !== "cancel") markDirty();
    refreshHistoryPanel();
    schedulePoolCollection();
  },
});

/* ---- command transaction boundary --------------------------------------
   Commands may batch several mutations into one undo step. The opaque token
   makes ownership explicit: legacy gesture helpers cannot commit, cancel or
   push over a command transaction, and a stale token cannot close a later
   transaction. These transactions are synchronous by design. */
var transactionSeq = 0,
  activeTransaction = null;

function requireNoCommandTransaction(action) {
  if (activeTransaction) throw new Error("Cannot " + action + " during an active history transaction");
}
function requireTransaction(token) {
  if (!activeTransaction || token !== activeTransaction) throw new Error("Invalid history transaction token");
}

export function beginHistoryTransaction(label) {
  if (activeTransaction || H.isPending() || gestureBegin) throw new Error("A history transaction is already active");
  prepareHistoryGesture();
  var token = Object.freeze({ id: ++transactionSeq });
  sharedHistoryHooks?.flush();
  H.begin(label || "");
  if (!H.isPending()) throw new Error("Could not begin history transaction");
  activeTransaction = token;
  return token;
}
export function commitHistoryTransaction(token, label) {
  requireTransaction(token);
  if (!H.commit(label)) throw new Error("Could not commit history transaction");
  sharedHistoryHooks?.flush();
  activeTransaction = null;
  return true;
}
export function abortHistoryTransaction(token) {
  requireTransaction(token);
  rollingBackBaseline = true;
  try { if (!H.abort()) throw new Error("Could not abort history transaction"); }
  finally { rollingBackBaseline = false; }
  activeTransaction = null;
  return true;
}

/* Read-only projections for commands, tutors and transports. H owns Maps,
   Sets and mutable node records; none of those references cross this module. */
function cloneJSON(value) {
  return JSON.parse(JSON.stringify(value));
}
export function currentHistoryId() {
  return H.position();
}
export function historyTree() {
  return cloneJSON(H.tree());
}
export function navigationEdge(direction, from) {
  return H.navigationEdge(direction, from);
}
export function historyTargets(id) {
  return cloneJSON(H.targetsOf(id));
}
export function historyObjects() {
  var out = [];
  H.objects().forEach(function (value, id) {
    out.push({
      id: id,
      label: value && value.label ? value.label : "",
      kind: value && value.kind ? value.kind : "",
      parent: value && value.parent != null ? value.parent : null,
    });
  });
  return cloneJSON(out);
}
export function historyScope(id) {
  return Array.from(H.scope(id), String);
}
export function historyTouches(nodeId, objectIds) {
  var ids = new Set((objectIds || []).map(String));
  return H.touches(nodeId, ids);
}

/* ---- the panel ----------------------------------------------------------- */
/* Redrawing the panel is NOT cheap, which is easy to miss because nothing in
   this file appears to snapshot: the tree it draws asks edit_history for the
   current step's targets, liveTargets() re-reads the live model through get(),
   and get() is snap() — a JSON.stringify of the whole project. So every
   refresh costs a full snapshot.
   The panel is mounted into #planHist, which index.html puts inside the
   toolbar's history dropdown; that menu is `display:none` until its trigger is
   clicked, i.e. essentially always. Two of the four snapshots the perf harness
   measured per drag gesture came from here, for a list nobody was looking at:
   one from the fillProps() on pointerdown, one from the onChange the commit
   fires. A refresh asked for while the panel is off screen is therefore
   remembered rather than performed, and paid back the moment it is shown. */
var panel = null,
  panelShown = false,
  panelStale = false;
export function mountHistoryPanel(host) {
  if (!host || panel) return;
  panel = createHistoryPanel(H, {
    head: false, // the sidebar section already has a heading
    showBaseline: true,
    scope: scopeId,
    scopeLabel: labelFor,
    onPick: pick,
  });
  host.appendChild(panel.el);
  watchPanelVisibility();
}
/* Visibility is observed, not polled and not asked of the DOM at refresh time:
   nothing tells history.js that the dropdown opened, and ui.js portals the open
   menu to <body>, so any check anchored on the host would go stale. An
   IntersectionObserver follows the element through that move and reports both
   edges, and the one that matters is the rising one — that is the moment a
   skipped refresh has to be paid back. Where there is no observer the panel is
   treated as permanently visible, which is exactly the old behaviour. */
function watchPanelVisibility() {
  if (typeof IntersectionObserver !== "function") {
    panelShown = true;
    return;
  }
  new IntersectionObserver(function (entries) {
    var e = entries[entries.length - 1];
    if (!e) return;
    panelShown = !!e.isIntersecting;
    if (panelShown && panelStale) {
      panelStale = false;
      panel.refresh();
    }
  }).observe(panel.el);
}
// selection changes re-scope the panel, so fillProps() calls this too
export function refreshHistoryPanel() {
  if (!panel) return;
  if (!panelShown) {
    panelStale = true;
    return;
  }
  panel.refresh();
}

// snapshot the CURRENT state as an undo point (call BEFORE mutating).
// Every model mutation in the app funnels through here or commitPending(), so
// these two are also the autosave triggers — no separate change detection.
// `tag` is optional and collapses a run of pushes carrying the same tag into
// one entry, for edits that fire repeatedly (a dimension typed digit by digit).
export function pushHistory(label, tag, kind) {
  requireNoCommandTransaction("push history");
  sharedHistoryHooks?.flush();
  prepareHistoryGesture();
  H.push(label, tag, undefined, kind);
}
// drag pattern: capture on pointerdown, commit only if a move actually happens
export function beginHistory() {
  requireNoCommandTransaction("begin history");
  sharedHistoryHooks?.flush();
  gestureCommitted = false;
  if (gestureCapture && !H.isPending()) { gestureBegin = true; return; }
  H.begin();
}
// Arm without reading the model or changing the history tree. Drag begin is
// deferred until commitPending (which callers invoke BEFORE changing geometry).
let gestureCapture = null, gestureBegin = false, gestureCommitted = false;
export function hasActiveHistoryOwner() {
  return !!(activeTransaction || H.isPending() || gestureCapture || gestureBegin);
}
export function armHistoryGesture(capture) {
  const before = gestureSelection();
  gestureCapture = capture && (() => capture(before));
  gestureBegin = false;
  gestureCommitted = false;
}
export function disarmHistoryGesture() {
  gestureCapture = null;
  gestureBegin = false;
  gestureCommitted = false;
}
export function prepareHistoryGesture() {
  const capture = gestureCapture;
  gestureCapture = null; // captureHistorySession itself reads/synchronizes H
  const checkpoint = capture?.();
  if (gestureBegin) { gestureBegin = false; H.begin(undefined, checkpoint?.model); return checkpoint?.model; }
}
/* Every drag in the plan goes through one commit, and the gesture already
   knows what it is (S.action). Naming the step here is what saves sprinkling a
   label over a dozen pointermove branches — and a drag is the one edit whose
   verb the diff cannot recover: a piece that moved and a piece that was
   resized both read as "the piece changed". */
const DRAG_LABEL = {
  item: "h_move",
  room: "h_moveRoom",
  node: "h_moveCorner",
  opening: "h_moveOpening",
  marker: "h_movePoint",
  markerElev: "h_pointElev",
  itemElev: "h_move",
  openingElev: "h_moveOpening",
  mep: "h_moveMEP",
};
export function commitPending(label) {
  requireNoCommandTransaction("commit pending history");
  const before = prepareHistoryGesture();
  if (H.commit(label || (DRAG_LABEL[S.action] ? t(DRAG_LABEL[S.action]) : ""), before)) gestureCommitted = true;
  else if (gestureCommitted) markDirty();
}
export function cancelPending() {
  requireNoCommandTransaction("cancel pending history");
  if (gestureBegin) { gestureBegin = false; return; }
  if (H.isPending()) prepareHistoryGesture();
  H.cancel();
}

let lastUndo = { changed: [], exact: false };
export function makeAngleReferences(ids) {
  const selected = new Set(ids);
  const angles = S.wallCons.filter(c => selected.has(c.id) && !c.report &&
    ["angle", "equalAngle", "wallAngle"].includes(c.type));
  if (!angles.length) return 0;
  pushHistory();
  for (const c of angles) setConReport(c.id, true);
  S.dirty3D = true;
  render2D();
  fillProps();
  return angles.length;
}

export function undoSummary() { return cloneJSON(lastUndo); }

// A wall's pending first point is no history step: Undo and Redo give it up
// first. The wall tool registers itself, so history needs no drawing code.
var cancelPendingPoint, hasPendingPoint; // registration can precede module initialization
export function onPendingPoint(cancel, pending) {
  cancelPendingPoint = cancel;
  hasPendingPoint = pending;
}
export function undo() {
  if (!canEditPlan()) return false;
  requireNoCommandTransaction("undo");
  if (cancelPendingPoint?.()) return true;
  if (sharedHistoryHooks?.queueNavigation?.("undo")) return true;
  return navigate("undo", undo, H.canUndo);
}
export function redo() {
  if (canEditPlan() && cancelPendingPoint?.()) return true;
  if (canEditPlan() && sharedHistoryHooks?.queueNavigation?.("redo")) return true;
  if (!canRedo()) return false;
  return navigate("redo", redo, H.canRedo);
}
function navigate(action, operation, canContinue) {
  requireNoCommandTransaction(action);
  navigationApplied = true;
  const previous = navigationOperation;
  navigationOperation = operation;
  let changed;
  try {
    skippedStep = false;
    let targets = action === "undo" ? H.targetsOf(H.position()) : [];
    changed = H[action]() && navigationApplied;
    // One conflicting step may be passed over; the next gets a normal attempt.
    if (skippedStep && canContinue()) {
      if (action === "undo") targets = H.targetsOf(H.position());
      changed = H[action]() && navigationApplied;
    }
    if (changed && action === "undo") {
      lastUndo = {
        changed: targets.map(({ kind, id, label, change }) => ({ kind, id, label, change })),
        exact: H.matchesCurrent(snap()),
      };
    }
  } finally {
    skippedStep = false;
    navigationOperation = previous;
  }
  if (changed && typeof window !== "undefined") window.dispatchEvent(new CustomEvent("plan-" + action));
  return changed;
}
export function canUndo() {
  return canEditPlan() && (hasPendingPoint?.() || H.canUndo());
}
export function canRedo() {
  return H.canRedo();
}

export function gestureSelection() {
  return {sel:S.sel, warnSel:S.warnSel, wallOpenFocus:S.wallOpenFocus, wallEditEnd:S.wallEditEnd};
}

// Peer replay can shift array indices. Keep the original slot as a tie breaker
// for old files with duplicate ids and for entries without a stable id.
function checkpointSelection(selection, restoring) {
  if (!selection) return null;
  const {kind} = selection;
  const list = {wall: S.walls, walls: S.walls, item: S.items, items: S.items,
    opening: S.openings, marker: S.markers, con: S.wallCons, slabvoid: S.slabOpenings,
    mepNode: S.mep?.nodes, mepRun: S.mep?.runs}[kind];
  if (!list) return selection.refs ? {...selection, refs: selection.refs.slice()} : {...selection};
  const result = {...selection};
  function resolve(ref) {
    if (!restoring) {
      const index = list.indexOf(ref);
      return index < 0 ? null : {index,id:ref.id};
    }
    const entry = list[ref.index];
    if (ref.id == null || entry?.id === ref.id) return entry;
    return list.find(row => row?.id === ref.id);
  }
  if ('ref' in selection) {
    result.ref = resolve(selection.ref);
    if (result.ref == null) return null;
  }
  if (selection.refs) {
    result.refs = selection.refs.map(resolve).filter(Boolean);
    if (!result.refs.length) return null;
  }
  return result;
}

export function checkpointCommandHistory() {
  const saved = captureHistorySession();
  return ()=>restoreHistorySession(saved,true);
}

export function captureHistorySession(portable=false, selection) {
  requireNoCommandTransaction("capture session");
  const model=snap(),history=H.saveSession(portable, model);
  // During a gesture keep references to current pool entries. This can also
  // pin a recently orphaned entry until pointerup, but requires no snapshot scan.
  const roots=portable && historyPoolRoots([model,history.lastFull,...[...history.nodes.values()].map(node=>node.snap)]);
  const select=pool=>roots ? [...pool].filter(([token])=>roots.has(token)) : [...pool];
  const pools={tex:select(texById),floors:select(floorById),baselines:select(baselinePool),vectors:select(vectorById),definitions:definitionPool.entries(roots),texSeq,floorSeq,baselineSeq,vectorSeq};
  if (portable) return {model,history,pools:structuredClone(pools)};
  selection ||= gestureSelection();
  return {model,history,pools,selection:{...selection, sel:checkpointSelection(selection.sel, false)}};
}
export function restoreHistorySession(saved, modelApplied = false) {
  requireNoCommandTransaction("restore session");
  if (!saved) return false;
  if(saved.pools){
    definitionPool.restore(saved.pools.definitions);
    for(const [k,v] of saved.pools.tex){texById.set(k,v);texKeyFor.set(v,k);}
    for(const [k,v] of saved.pools.floors)floorById.set(k,v);
    for(const [k,v] of saved.pools.baselines)baselinePool.set(k,v);
    for(const [k,v] of saved.pools.vectors || [])vectorById.set(k,v);
    // Portable checkpoints from another app session can reuse token numbers.
    // Rebuild reverse indexes so an overwritten token cannot alias old data.
    texKeyFor = new Map([...texById].map(([token,value])=>[value,token]));
    floorTokenFor = new WeakMap([...floorById].map(([token,value])=>[value,token]));
    baselineTokens = new WeakMap([...baselinePool].map(([token,value])=>[value,token]));
    vectorTokenFor = new WeakMap([...vectorById].map(([token,value])=>[value,token]));
    vectorSeq=Math.max(vectorSeq,saved.pools.vectorSeq || 0);
    texSeq=Math.max(texSeq,saved.pools.texSeq);floorSeq=Math.max(floorSeq,saved.pools.floorSeq);baselineSeq=Math.max(baselineSeq,saved.pools.baselineSeq);
  }
  if (modelApplied) {
    H.loadSession(saved.history, !("selection" in saved));
    return true;
  }
  rollingBackBaseline = true;
  try {
    return apply(saved.model, saved.selection, () => H.loadSession(saved.history, !("selection" in saved)));
  }
  finally { rollingBackBaseline = false; }
}
