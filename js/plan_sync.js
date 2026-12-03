import { requestSurveyPhotos, handleSurveyPhoto, forgetSurveyPhotoPeer } from './survey_photo_sync.js';
import { normalizeSurvey, normalizeSurveyFeatures } from "./survey.js";
import { markDirty } from "./persist.js";
import { createPlanAcknowledgments, createSharedPlanHistory, sameSharedTopology } from "./core/shared_plan_history.js";
import { syncStairVoids } from "./stair_floors.js";
import { normalizeNavigationProfile } from "./navigation_profile.js";
import { normalizeBaselines, normalizeRedesign, mergeBaselineArchives } from "./redesign.js";
/* Live shared plan over the existing WebSocket relay.

   The relay is a dumb room broadcast (server/relay.mjs), so ordering has to be
   imposed here. THE HOST IS THE ONLY SEQUENCER: it owns `planRev`, and it is
   the only peer that stamps one. A guest applies its edit locally (every op is
   an absolute set, so re-applying the host's echo is a no-op) and sends it as
   a REQUEST; the host applies it, stamps the next revision and rebroadcasts.

   Before this, every peer incremented its own counter and broadcast a stamped
   op. Two people editing at once both reached rev N, each saw the other's N
   while already at N, both failed the `next === planRev + 1` check, both asked
   for a resync, and the host answered each with a full applyData that wiped
   local selection and any in-flight edit. Two cursors is the case this is for,
   so it had to be the case that worked.

   Remote ops apply WITHOUT pushing the local undo stack: Ctrl+Z stays "what
   I did", not "what the other person did". */

import { normalizePlanningGuide } from "./planning_guide.js";
import { S } from "./state.js";
import { NET, on, sendData, sendLarge, receiveLarge, isHome, peerName, roomOwner, acceptRemote, remoteContext, sameProject as projectMatches } from "./net.js";

export const cursors = {}; // peerCode -> {x, z, name, at}

var planRev = 0;
var listening = false;
var applyingRemote = false;
const sharedHistory = createSharedPlanHistory();
const acknowledgments = createPlanAcknowledgments();

/* Fields a peer is allowed to set on an opening. The transport is
   JSON.parse (js/net.js), which creates `__proto__` as a real own enumerable
   key, and `o[k] = v` then runs the Object.prototype setter and swaps the
   opening's prototype. Copying whatever arrives is never worth it. */
const OPENING_FIELDS = {
  s: 1, width: 1, height: 1, sill: 1, swingDir: 1,
  isSliding: 1, isPocket: 1, isDouble: 1, leafA: 1, leafB: 1, slideDir: 1, type: 1,
};

/* Rebuild a value from scratch, dropping any `__proto__` key at every level.
   JSON.parse creates it as a real own property, so a nested wall layer or an
   arc's geometry could carry one in and swap a prototype on assignment. */
function plainCopy(value) {
  if (Array.isArray(value)) return value.map(plainCopy);
  if (!value || typeof value !== "object") return value;
  var out = {};
  Object.keys(value).forEach(function (k) {
    if (k === "__proto__") return;
    out[k] = plainCopy(value[k]);
  });
  return out;
}

/* The fields a wall is allowed to arrive with: the list splitWallAt carries
   onto a new half, the two that describe its own shape, and the DIMENSION
   LOCKS.

   The locks are the reason this list is written out rather than copied
   wholesale, and the reason it is worth checking against a real plan. They are
   what makes a wall hold the length somebody typed (js/constraint_engine.js);
   a peer whose walls arrive without them gets geometry that looks identical
   and comes apart the first time anything is solved, because every wall has
   quietly forgotten what it was holding. */
const WALL_FIELDS = [
  "thickness", "height", "tex", "wallTypeId", "layers", "layersReversed", "datum",
  "kind", "phase", "upperWallTypeId", "splitHeight", "profile", "railing", "join",
  "layerOverrides", "dimSide", "loc", "geometry", "curve", "bulge", "radius", "cornerTreatment",
  "clearL", "lock", "lockL", "lockClearL", "lockAng",
];

function sanitizeWall(w) {
  if (!w || w.id == null) return null;
  if (!Number.isInteger(w.a) || !Number.isInteger(w.b) || w.a < 0 || w.b < 0) return null;
  var out = { id: w.id, a: w.a, b: w.b };
  WALL_FIELDS.forEach(function (k) {
    if (w[k] !== undefined) out[k] = plainCopy(w[k]);
  });
  return out;
}

function sanitizeOpening(o) {
  if (!o || o.id == null || o.wall == null || !Number.isFinite(Number(o.s))) return null;
  var out = { id: o.id, wall: o.wall, s: Number(o.s) };
  Object.keys(OPENING_FIELDS).forEach(function (k) {
    if (o[k] !== undefined) out[k] = plainCopy(o[k]);
  });
  return out;
}

const ROOM_META_FIELDS = {
  name: 1, floor: 1, wall: 1, floorTex: 1, floorScale: 1, floorBump: 1, locked: 1, hidden: 1, noRoom: 1, isCorridor: 1,
  layoutPreferences: 1, relationships: 1, shape: 1, roomType: 1, preset: 1, cx: 1, cz: 1, hid: 1, autoOpenings: 1, tex: 1, ceilTex: 1,
};

function sanitizeRoomMeta(meta) {
  var out = {};
  Object.keys(meta).forEach(function (key) {
    if (key === "__proto__") return;
    var entry = meta[key];
    if (!entry || typeof entry !== "object") return;
    var copy = {};
    Object.keys(ROOM_META_FIELDS).forEach(function (k) {
      if (entry[k] !== undefined) copy[k] = plainCopy(entry[k]);
    });
    out[key] = copy;
  });
  return out;
}

export function isApplyingRemote() {
  return applyingRemote;
}

export function currentPlanRev() {
  return planRev;
}

export function resetPlanRev(n) {
  planRev = Number(n) || 0;
}

function projectId() {
  return (S.workspace && S.workspace.id) || null;
}

/* A friend can be sitting in a completely different project. Applying their
   scene over yours because you share a relay room is data loss, not sync. */
function sameProject(d) {
  return projectMatches(projectId(), d && d.projectId);
}

function sceneGetter() {
  return import("./ui.js").then(function (ui) { return ui.sceneObject(true); });
}

function applyScene(scene, from) {
  return import("./ui.js").then(function (ui) {
    /* The guard has to span the WHOLE apply: applyData is asynchronous when it
       must fetch the model builder first, and dropping the flag at the end of
       this tick would let the tail of that apply echo back as a local edit. */
    /* Set the flag INSIDE the chain: applyData throws synchronously on a
       malformed payload ("Invalid scene data"), and that throw would escape
       before Promise.resolve() existed to attach the finally — leaving
       applyingRemote stuck true, which silently stops every local edit from
       reaching peers for the rest of the session. */
    return Promise.resolve().then(async function () {
      applyingRemote = true;
      if (!acceptRemote("plan_sync", from, remoteContext())) return false;
      // Document metadata travels with the snapshot; access and display preferences stay local.
      const incoming = scene.workspace ? { ...scene, workspace: { ...scene.workspace, role: S.workspace?.role || "editor", quality: S.workspace?.quality || "auto" } } : scene;
      const previousId = S.workspace?.id, previousKey = S.workspace?.documentKey, previousFloor = S.workspace?.activeFloor;
      const snapshot = { type:"snapshot" };
      const before = sharedHistory.capture(S, snapshot);
      const result = await ui.applyData(incoming);
      if (result === false) return false;
      const changedDocument = previousId !== S.workspace?.id || previousKey !== S.workspace?.documentKey;
      if (changedDocument || previousFloor !== S.workspace?.activeFloor) {
        if (changedDocument) sharedHistory.clear();
        acknowledgments.reset();
        const { resetSharedDocumentHistory } = await import("./history.js");
        resetSharedDocumentHistory();
        markDirty();
      } else if (sharedHistory.record(S, snapshot, before)) markDirty();
      return result;
    }).finally(function () {
      applyingRemote = false;
      // the adopted scene is the baseline, for the same reason as applyIncoming
      rebaseStructure();
    });
  });
}

export function applyPlanOp(op, state) {
  var st = state || S;
  if (!op || typeof op !== "object") return false;
  const structural = ["structSet", "openingSet", "nodeMove"].includes(op.type);
  const pending = structural && st === S && S.action && commonStructure && structureDiffers(structureSignature());
  const base = commonStructure;
  let local;
  if (pending && op.type === "structSet" && sameSharedTopology(base, st)) {
    local = createSharedPlanHistory();
    local.record(st, fullStructure, base);
  }
  var applied = applyPlanOpTo(op, st);
  // Advance the last received state while keeping any unsent local edits
  // visible to the release-time broadcaster.
  if (applied && st === S) {
    if (op.type === "structSet") {
      rememberStructure();
      if (local && sameSharedTopology(base, st)) {
        // A concurrent peer's full packet includes unchanged corners of our
        // room. Keep our in-flight edits and let actual peer conflicts win.
        const peer = createSharedPlanHistory();
        peer.record(st, fullStructure, base);
        local.restore(st);
        peer.restore(st);
      }
      if (st.sel?.kind === "opening" || st.sel?.kind === "wall") {
        const list = st.sel.kind === "opening" ? st.openings : st.walls;
        const ref = list.find(e => e.id === st.sel.ref?.id);
        st.sel = ref ? {...st.sel, ref} : null;
      }
    } else if (structural) {
      if (!pending) lastStructure = structureSignature();
      if (commonStructure) {
        for (const [key, next] of sharedHistory.capture(S, op).records) {
          const existing = commonStructure.records.get(key);
          if (!existing) continue;
          const fields = op.type === "nodeMove" ? ["x","z"].filter(f => Number.isFinite(op[f])) : Object.keys(next.value);
          for (const field of fields) existing.value[field] = structuredClone(next.value[field]);
        }
      }
    }
    if (op.type === "structSet" || op.type === "redesignSet") lastRedesign = redesignSignature();
  }
  return applied;
}

function applyPlanOpTo(op, st) {
  if (op.type === "redesignSet") {
    if (!st.workspace || typeof op.documentKey !== "string" || !op.documentKey) return false;
    // Adopt document identity through a scene/structure snapshot first.
    if (st.workspace.documentKey && st.workspace.documentKey !== op.documentKey) return false;
    const incoming = normalizeBaselines(op.baselines);
    st.workspace.documentKey = op.documentKey;
    st.workspace.baselines = mergeBaselineArchives(st.workspace.baselines, incoming);
    st.workspace.redesign = normalizeRedesign(op.redesign, st.workspace.baselines);
    return true;
  }
  if (op.type === "itemMove") {
    var it = (st.items || []).find(function (x) { return x.id === op.id; });
    if (!it) return false;
    if (Number.isFinite(op.x)) it.x = op.x;
    if (Number.isFinite(op.z)) it.z = op.z;
    if (Number.isFinite(op.rot)) it.rot = op.rot;
    if (Object.prototype.hasOwnProperty.call(op, "elev")) {
      if (Number.isFinite(op.elev)) it.elev = op.elev;
      else delete it.elev;
    }
    if (Object.prototype.hasOwnProperty.call(op, "on")) {
      if (op.on != null) it.on = op.on;
      else delete it.on;
    }
    if (Object.prototype.hasOwnProperty.call(op, "hold")) {
      if (op.hold != null) it.hold = JSON.parse(JSON.stringify(op.hold));
      else delete it.hold;
    }
    if (Object.prototype.hasOwnProperty.call(op, "keep")) {
      if (Array.isArray(op.keep) && op.keep.length) it.keep = JSON.parse(JSON.stringify(op.keep.slice(0, 3)));
      else delete it.keep;
    }
    if (Object.prototype.hasOwnProperty.call(op, "rotUser")) {
      if (op.rotUser != null) it.rotUser = op.rotUser;
      else delete it.rotUser;
    }
    if (st === S && it.type === "stairs") syncStairVoids(it);
    return true;
  }
  if (op.type === "openingSet") {
    var o = (st.openings || []).find(function (x) { return x.id === op.id; });
    if (!o || !op.fields || typeof op.fields !== "object") return false;
    var touched = false;
    Object.keys(op.fields).forEach(function (k) {
      if (!Object.prototype.hasOwnProperty.call(OPENING_FIELDS, k)) return;
      o[k] = op.fields[k];
      touched = true;
    });
    return touched;
  }
  if (op.type === "slabMove") {
    var v = (st.slabOpenings || []).find(function (x) { return x.id === op.id; });
    if (!v) return false;
    if (Number.isFinite(op.x)) v.x = op.x;
    if (Number.isFinite(op.z)) v.z = op.z;
    if (Number.isFinite(op.rot)) v.rot = op.rot;
    return true;
  }
  if (op.type === "slabAdd") {
    if (!op.opening || op.opening.id == null) return false;
    if (!st.slabOpenings) st.slabOpenings = [];
    if (st.slabOpenings.some(function (x) { return x.id === op.opening.id; })) return true;
    st.slabOpenings.push(JSON.parse(JSON.stringify(op.opening)));
    return true;
  }
  if (op.type === "slabRemove") {
    st.slabOpenings = (st.slabOpenings || []).filter(function (x) { return x.id !== op.id; });
    return true;
  }
  /* Structure, as an absolute set: the corners, the walls, the openings and
     the room metadata, wholesale.
   *
     Everything else in this protocol addresses an entity by a stable id. Walls
     cannot: they hold their corners as INDICES into st.nodes, so a corner's
     identity is its position in an append-only array. That works only while
     every peer's array is the same array, and nothing kept it that way — the
     nodeMove op below carries a length and refuses when it disagrees, which
     was an honest guard over a real hole rather than a fix for it. The moment
     anybody drew a wall, stamped a room or erased a partition, the two plans
     diverged and stayed diverged until somebody triggered a full resync.

     Sending the structure entire is what makes index identity survive: after
     this op both peers hold the same arrays in the same order by construction,
     so every id and every index means the same thing again. It is the same
     absolute-set discipline as the rest of the protocol, and it is strictly
     cheaper than the full-scene resync it replaces — that one carries the
     furniture, the finishes and the site as well.

     Nothing here is copied by reference. The transport is JSON.parse, which
     makes `__proto__` a real own key, and assigning a wall wholesale would run
     Object.prototype's setter; see the note on OPENING_FIELDS. */
  if (op.type === "structSet") {
    if (!Array.isArray(op.nodes) || !Array.isArray(op.walls)) return false;
    if (st.workspace && typeof op.documentKey === "string" && op.documentKey && st.workspace.documentKey !== op.documentKey) {
      st.workspace.documentKey = op.documentKey; st.workspace.baselines = Object.freeze([]); st.workspace.redesign = {};
    }
    st.nodes = op.nodes.map(function (n) {
      if (!n || !Number.isFinite(Number(n.x)) || !Number.isFinite(Number(n.z))) return null;
      var node = { x: Number(n.x), z: Number(n.z) };
      /* `vid` is the corner's STABLE identity, and the only thing a dimension
         anchor resolves through (js/wall_constraints.js). An index says where
         a corner is in the array; a vid says which corner it is. Dropping it
         would hand the peer a plan whose every constraint quietly stopped
         resolving — the geometry would look right and the dimensions would
         not hold. */
      if (typeof n.vid === "string") node.vid = n.vid;
      return node;
    });
    st.walls = op.walls.map(sanitizeWall).filter(function (w) {
      return w && st.nodes[w.a] && st.nodes[w.b] && w.a !== w.b;
    });
    var liveWalls = {};
    st.walls.forEach(function (w) { liveWalls[w.id] = 1; });
    st.openings = (Array.isArray(op.openings) ? op.openings : [])
      .map(sanitizeOpening)
      .filter(function (o) { return o && liveWalls[o.wall]; });
    if (op.roomMeta && typeof op.roomMeta === "object") st.roomMeta = sanitizeRoomMeta(op.roomMeta);
    if (op.survey && st.workspace) st.workspace.survey=normalizeSurvey(op.survey);
    if (op.navigationProfile && st.workspace) st.workspace.navigationProfile=normalizeNavigationProfile(op.navigationProfile);
    if (op.surveyFeatures) st.surveyFeatures=normalizeSurveyFeatures(op.surveyFeatures);
    if (op.guidance && st.workspace) st.workspace.guidance = normalizePlanningGuide(op.guidance);
    /* Dimensions are not carried by this op, so the ones already here have to
       be checked against the walls that just arrived. A constraint anchored to
       a wall this structure does not contain cannot be solved and cannot be
       drawn; keeping it would put a permanent unresolvable warning on the
       peer's plan for a wall they can no longer see. */
    if (Array.isArray(st.wallCons) && st.wallCons.length) {
      st.wallCons = st.wallCons.filter(function (c) {
        return !c || ["wall", "ref"].every(function (k) {
          return c[k] == null || liveWalls[c[k]];
        }) && ["a", "b"].every(function (k) {
          return !c[k] || c[k].wall == null || liveWalls[c[k].wall];
        });
      });
    }
    /* Never backwards: a peer that has already handed out an id locally must
       not be told to hand it out again. */
    if (Number.isFinite(op.idc)) st.idc = Math.max(Number(st.idc) || 1, op.idc);
    return true;
  }
  if (op.type === "nodeMove") {
    /* Nodes are addressed by array index (walls store a/b as indices), and no
       op syncs wall creation — so the moment one peer draws a wall the arrays
       diverge and an index means two different corners. Carry the length and
       refuse the op when it does not match; the caller resyncs instead. */
    var nodes = st.nodes || [];
    if (Number.isFinite(op.n) && op.n !== nodes.length) return false;
    var n = nodes[op.index];
    if (!n) return false;
    if (Number.isFinite(op.x)) n.x = op.x;
    if (Number.isFinite(op.z)) n.z = op.z;
    return true;
  }
  return false;
}

export function itemMovePlanOp(item) {
  if (!item || item.id == null) return null;
  return { type: "itemMove", id: item.id, x: item.x, z: item.z, rot: item.rot,
    elev: item.elev == null ? null : item.elev,
    on: item.on == null ? null : item.on,
    hold: item.hold == null ? null : JSON.parse(JSON.stringify(item.hold)),
    keep: Array.isArray(item.keep) && item.keep.length ? JSON.parse(JSON.stringify(item.keep)) : null,
    rotUser: item.rotUser == null ? null : item.rotUser };
}

/* Expand selected roots to their complete carried stacks. A child selected
   alongside its parent is emitted once, and nested riders are included for
   both single-item and multi-select 2D/3D gestures. */
export function itemMovePlanOps(roots, items) {
  var byParent = new Map(), seen = new Set(), out = [];
  (items || []).forEach(function(item) {
    if (!item || item.on == null) return;
    var key = String(item.on);
    if (!byParent.has(key)) byParent.set(key, []);
    byParent.get(key).push(item);
  });
  function add(item) {
    if (!item || seen.has(String(item.id))) return;
    seen.add(String(item.id));
    var op = itemMovePlanOp(item);
    if (op) out.push(op);
    (byParent.get(String(item.id)) || []).forEach(add);
  }
  (roots || []).forEach(add);
  return out;
}

function paint() {
  S.dirty3D = true;
  import("./plan2d.js").then(function (p) { p.render2D(); });
}

// Snapshot application is asynchronous. Buffering spans both transport and apply,
// so a host edit can never be written to the old scene and then overwritten.
export function createPlanFollower({ applyScene, applyOp, sendHello, covered = () => {}, paint = () => {},
  getRev, setRev, now = () => Date.now(), maxBuffered = 2000 }) {
  let revision = 0, phase = null, waitingAt = 0, buffer = [], overflow = false, generation = 0;
  getRev = getRev || function() { return revision; };
  setRev = setRev || function(value) { revision = value; };
  function clear() { phase = null; buffer = []; overflow = false; }
  function expire() {
    if (phase === "waiting" && now() - waitingAt >= 15000) clear();
  }
  function request() {
    expire();
    if (phase) return false;
    phase = "waiting"; waitingAt = now(); buffer = []; overflow = false;
    sendHello(); return true;
  }
  function apply(d, from, replay) {
    const next = Number(d.rev);
    if (replay && Number.isFinite(next) && next <= getRev()) { covered(d); return true; }
    if (Number.isFinite(next) && next !== getRev() + 1) return false;
    try { if (!applyOp(d.op, from, d)) return false; } catch (_) { return false; }
    if (Number.isFinite(next)) setRev(next);
    return true;
  }
  return {
    request,
    get syncing() { expire(); return !!phase; },
    get rev() { return getRev(); },
    reset() { generation++; clear(); },
    transfer(ev) {
      if (ev.state === "start") { phase = "transfer"; }
      else if (ev.state === "failed") { generation++; clear(); request(); }
    },
    op(d, from) {
      expire();
      if (phase) {
        if (buffer.length < maxBuffered) buffer.push({ d, from }); else overflow = true;
        return;
      }
      if (apply(d, from, false)) paint(); else request();
    },
    async snapshot(d, from) {
      const current = ++generation;
      phase = "applying";
      let applied = false;
      try { applied = await applyScene(d.scene, from); } catch (_) {}
      if (current !== generation) return false;
      if (!applied) { clear(); return false; }
      setRev(Number(d.rev) || 0);
      let gap = overflow;
      if (!gap) for (const packet of buffer) {
        if (!apply(packet.d, packet.from, true)) { gap = true; break; }
      }
      clear();
      if (gap) request();
      paint();
      return true;
    },
  };
}

export function createPlanSyncTriggers({ guestRoom, owner, request, changed = () => {} }) {
  let previous = null;
  return {
    disconnected() { previous = null; changed(); },
    room() {
      const current = guestRoom();
      if (current === previous) return;
      previous = current; changed();
      if (current !== null) request();
    },
    peerJoin(ev) { if (guestRoom() !== null && ev?.code === owner()) request(); },
  };
}

const follower = createPlanFollower({ applyScene, applyOp: applyIncoming,
  covered(d) { if (d.origin === NET.code) acknowledgments.take(d.requestSequence); },
  sendHello: function() { sendData({ k: "plan_hello", projectId: projectId(), requestSequence:acknowledgments.version() }, roomOwner()); },
  paint, getRev: function() { return planRev; }, setRev: function(value) { planRev = value; } });
function requestResync() { return follower.request(); }

function applyIncoming(op, from, packet) {
  const arrival = acknowledgments.classify(NET.code, packet);
  if (arrival !== "remote") {
    const sent = acknowledgments.take(packet.requestSequence);
    if (arrival === "echo") {
      const structural = ["structSet","openingSet","nodeMove"].includes(op.type);
      const pending = structural && S.action && structureDiffers(structureSignature());
      const touched = sharedHistory.acknowledge(S, op, sent, (key,field,value,row) => {
        if (!structural || !commonStructure) return;
        if (field === null) {
          if (row) commonStructure.records.set(key,structuredClone(row));
          else commonStructure.records.delete(key);
        } else {
          const existing = commonStructure.records.get(key);
          if (existing) existing.value[field] = structuredClone(value);
        }
      });
      if (touched.size) {
        if (structural && !pending) lastStructure = structureSignature();
        if (op.type === "itemMove") syncStairVoids(S.items.find(it => it.id === op.id));
        markDirty();
      }
    }
    return true;
  }
  const photos = op.type === "structSet" && op.survey ? S.workspace?.survey?.photos || [] : null;
  const before = sharedHistory.capture(S, op);
  applyingRemote = true;
  try {
    if (!applyPlanOp(op, S)) return false;
    if (sharedHistory.record(S, op, before)) markDirty();
    if (photos) {
      const known = new Set(photos.map(photo => photo.attachmentId));
      if (S.workspace?.survey?.photos?.some(photo => !known.has(photo.attachmentId)))
        requestSurveyPhotos(S.workspace.survey, from, projectId(), sendData).catch(() => {});
    }
    return true;
  }
  finally { applyingRemote = false; }
}

function onData(ev) {
  var from = ev.from, d = ev.data;
  if (!d || typeof d !== "object") return;
  if (!sameProject(d)) return;
  if (!acceptRemote(d.k, from, remoteContext())) return;
  if(d.k?.startsWith('survey_photo_')){handleSurveyPhoto(d,from,S.workspace?.survey,projectId(),sendData,remoteContext).catch(()=>{});return;}

  if (d.k === "plan_cursor") {
    if (from === NET.code) return;
    cursors[from] = { x: d.x, z: d.z, name: peerName(from), at: Date.now() };
    // cursors live on the HUD (drawPlanCursors in renderHUD): no model repaint
    import("./plan2d.js").then(function (p) { p.requestRenderHUD(); });
    return;
  }

  if (d.k === "plan_hello") {
    if (!isHome()) return;
    sceneGetter().then(function (scene) {
      if (!sameProject(d) || !acceptRemote(d.k, from, remoteContext())) return;
      sendLarge({ k: "plan_sync", projectId: projectId(), rev: planRev, throughRequest:d.requestSequence, scene: scene }, from);
    });
    return;
  }

  if (d.k === "plan_sync") {
    if (!d.scene || isHome()) return; // the host never adopts someone else's scene
    follower.snapshot(d, from).then(function (applied) {
      if (!applied) return;
      acknowledgments.discardThrough(d.throughRequest);
      requestSurveyPhotos(S.workspace?.survey,from,projectId(),sendData).catch(()=>{});
    });
    return;
  }

  /* A guest's edit. Only the host acts on it: apply, stamp, rebroadcast. */
  if (d.k === "plan_op_req") {
    if (!isHome() || !d.op) return;
    if (!applyIncoming(d.op, from)) {
      // the host could not apply it, so the guest is out of date — resync them
      sceneGetter().then(function (scene) {
        if (!sameProject(d) || !acceptRemote(d.k, from, remoteContext())) return;
        sendLarge({ k: "plan_sync", projectId: projectId(), rev: planRev, throughRequest:d.requestSequence, scene: scene }, from);
      });
      return;
    }
    planRev += 1;
    sendData({ k: "plan_op", projectId: projectId(), rev: planRev, origin: from, requestSequence: d.requestSequence, op: d.op });
    paint();
    return;
  }

  /* A sequenced op from the host. Includes the echo of a guest's own request,
     which is harmless: every op is an absolute set. */
  if (d.k === "plan_op") {
    if (isHome() || !d.op) return;
    follower.op(d, from);
  }
}

function forgetPeer(code) {
  if (code && cursors[code]) delete cursors[code];
  if(code)forgetSurveyPhotoPeer(code);
}

export function initPlanSync() {
  if (listening) return;
  listening = true;
  import("./history.js").then(({setSharedHistoryHooks}) => setSharedHistoryHooks({
    version: () => ({remote:sharedHistory.version(), local:acknowledgments.version()}),
    beforeRestore() {
      if (!NET.connected) return null;
      return new Map(S.items.map(it => [it.id, JSON.stringify(itemMovePlanOp(it))]));
    },
    restore(version) {
      const moved = sharedHistory.restore(S, version);
      if (S.workspace?.baselines && !Object.isFrozen(S.workspace.baselines))
        S.workspace.baselines = normalizeBaselines(S.workspace.baselines);
      for (const it of S.items) if (moved.has(it.id)) syncStairVoids(it);
    },
    publish(previous) {
      if (!previous) return;
      for (const it of S.items) {
        const op = itemMovePlanOp(it);
        if (previous.has(it.id) && previous.get(it.id) !== JSON.stringify(op)) broadcastPlanOp(op);
      }
    }
  }));
  let photoPeerIndex=0,photoRetryBusy=false;
  setInterval(async()=>{
    if(photoRetryBusy||!NET.connected||!S.workspace?.survey?.photos?.length)return;
    const peers=Object.keys(NET.peers).filter(code=>acceptRemote('survey_photo_chunk',code,remoteContext()));if(!peers.length)return;
    photoRetryBusy=true;
    try{await requestSurveyPhotos(S.workspace.survey,peers[photoPeerIndex++%peers.length],projectId(),sendData);}catch{/* Retry after connectivity or storage recovers. */}
    finally{photoRetryBusy=false;}
  },15000);
  on("data", onData);
  receiveLarge("plan_sync", function(from, header) {
    return sameProject(header) && acceptRemote("plan_sync", from, remoteContext());
  });
  on("transfer", function(ev) {
    if (ev.kind === "plan_sync" && ev.from === roomOwner() && NET.joined && !isHome()) follower.transfer(ev);
  });
  const triggers = createPlanSyncTriggers({ guestRoom: function() { return NET.joined && !isHome() ? NET.room : null; },
    owner: roomOwner, request: requestResync, changed: function() { acknowledgments.reset(); follower.reset(); } });
  on("room", triggers.room);
  on("status", function (connected) { if (connected) rebaseStructure(); else triggers.disconnected(); });
  /* Imported lazily, and only here: plan2d pulls in most of the planner, and
     this module is loaded by anything that touches a plan op. */
  import("./plan2d.js").then(function (p) { p.onAfterRender(syncStructureIfChanged); });
  on("peer-join", triggers.peerJoin);
  // a cursor that never prunes is a ghost collaborator on the plan
  on("peer-leave", function (ev) { forgetPeer(ev && (ev.code || ev.from)); });
}

var lastCursor = 0;
export function sendPlanCursor(x, z) {
  var now = Date.now();
  if (now - lastCursor < 80) return;
  lastCursor = now;
  sendData({ k: "plan_cursor", projectId: projectId(), x: x, z: z });
}

/* The local edit already happened. The host stamps and broadcasts it; a guest
   asks the host to. */
export function broadcastPlanOp(op) {
  if (applyingRemote || !op) return;
  // Diagnostic/test seam: this records an accepted local operation request
  // before the transport gate; it does not mean a network packet was sent.
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function")
    window.dispatchEvent(new CustomEvent("planner-plan-op-requested", { detail: op }));
  if (!NET.connected) return;
  if (isHome()) {
    planRev += 1;
    sendData({ k: "plan_op", projectId: projectId(), rev: planRev, op: op });
  } else {
    const requestSequence = acknowledgments.sent(op, sharedHistory.capture(S,op), sharedHistory.version());
    sendData({ k: "plan_op_req", projectId: projectId(), requestSequence, op: op }, roomOwner());
  }
}

/* ---- keeping the structure in step --------------------------------------

   ONE HOOK, NOT A CALL AT EVERY EDIT. Walls are created, split, welded,
   de-duplicated and erased from a dozen places — the wall tool, the room
   stamp, a room drop, an edge resize, the eraser, the bite, the apartment
   generator, the blueprint importer, a scan merge — and a broadcast bolted to
   each of them is a list that is wrong the day somebody adds the thirteenth.
   Instead the plan says what it looks like after every render, and a change in
   that answer is the trigger. Nothing can edit the structure without the plan
   redrawing, so nothing can slip past.

   The signature covers geometry AND topology, because a room drag moves four
   corners without touching a single wall. It deliberately runs only when a
   gesture has ENDED: mid-drag the finer-grained nodeMove op already carries
   the live corner, and re-sending the whole structure sixty times a second to
   describe one wall sliding would be indefensible. */
var lastStructure = [], lastRedesign = "";
var baselineStale = false;
// A locally moving room needs its geometry baseline. The survey, archive
// and other project metadata do not take part in that gesture.
const fullStructure = {type:"gestureStructure"};
let commonStructure;
function structureDiffers(signature) {
  return signature.length !== lastStructure.length || signature.some((value, i) => !Object.is(value, lastStructure[i]));
}
function rememberStructure(signature = structureSignature()) {
  lastStructure = signature;
  commonStructure = structuredClone(sharedHistory.capture(S, fullStructure));
}
/* The plan as it stands is what peers already have: taken when the socket
   opens, and on the first connected paint if that came first. */
export function rebaseStructure() {
  rememberStructure();
  lastRedesign = redesignSignature();
  baselineStale = false;
}
function redesignSignature() {
  const w = S.workspace || {};
  return JSON.stringify([w.documentKey, (w.baselines || []).map(b => b.id), w.redesign]);
}
export function redesignPlanOp() {
  const w = S.workspace || {};
  return { type: "redesignSet", documentKey: w.documentKey, baselines: w.baselines || [], redesign: w.redesign || {} };
}

const objectField = Symbol("structured field");
const openingFields = Object.keys(OPENING_FIELDS);
const roomFields = Object.keys(ROOM_META_FIELDS);

function structureSignature() {
  // Scalar values, including full texture URLs, can be compared directly.
  // Snapshot nested fields so an in-place edit to a layer is observable.
  var nodes = S.nodes || [], walls = S.walls || [], openings = S.openings || [];
  var roomKeys = Object.keys(S.roomMeta || {}).sort();
  var out = [nodes.length, walls.length, openings.length, roomKeys.length];
  function field(value) {
    if (value && typeof value === "object") out.push(objectField, JSON.stringify(value));
    else out.push(value);
  }
  nodes.forEach(n => out.push(n?.x, n?.z, n?.vid));
  walls.forEach(w => {
    out.push(w.id, w.a, w.b);
    WALL_FIELDS.forEach(k => field(w[k]));
  });
  openings.forEach(o => {
    out.push(o.id, o.wall);
    openingFields.forEach(k => field(o[k]));
  });
  roomKeys.forEach(key => {
    out.push(key);
    roomFields.forEach(k => field(S.roomMeta[key]?.[k]));
  });
  out.push(JSON.stringify([S.workspace && S.workspace.guidance || null, S.workspace && S.workspace.documentKey,S.workspace?.survey,S.workspace?.navigationProfile,S.surveyFeatures]));
  return out;
}

export function structurePlanOp() {
  return {
    type: "structSet",
    documentKey: S.workspace && S.workspace.documentKey,
    nodes: (S.nodes || []).map(function (n) {
      if (!n) return null;
      var out = { x: n.x, z: n.z };
      if (typeof n.vid === "string") out.vid = n.vid;
      return out;
    }),
    walls: (S.walls || []).map(sanitizeWall).filter(Boolean),
    openings: (S.openings || []).map(sanitizeOpening).filter(Boolean),
    roomMeta: sanitizeRoomMeta(S.roomMeta || {}),
    guidance: normalizePlanningGuide(S.workspace && S.workspace.guidance),
    survey:normalizeSurvey(S.workspace?.survey),navigationProfile:normalizeNavigationProfile(S.workspace?.navigationProfile),surveyFeatures:normalizeSurveyFeatures(S.surveyFeatures),
    idc: Number(S.idc) || 1,
  };
}

/* Called after every plan render. Cheap and silent unless something actually
   changed AND there is somebody to tell. */
export function syncStructureIfChanged() {
  if (applyingRemote) return false;
  if (!NET.connected) {
    // Alone: nobody to tell, so do not build the signatures on every paint
    // (they serialize the survey). Connecting re-bases (rebaseStructure, on
    // "status"), so joining a room later does not look like an edit that
    // never happened.
    baselineStale = true;
    return false;
  }
  if (baselineStale) rebaseStructure();
  if (S.action) return false; // mid-gesture; the release will render again
  const redesignNow = redesignSignature();
  const redesignChanged = redesignNow !== lastRedesign;
  var now = structureSignature();
  const structureChanged = structureDiffers(now);
  if (structureChanged) { rememberStructure(now); broadcastPlanOp(structurePlanOp()); }
  // Adopt a new document identity before sending its archive and permissions.
  if (redesignChanged) { lastRedesign = redesignNow; broadcastPlanOp(redesignPlanOp()); }
  return structureChanged || redesignChanged;
}

export function pruneCursors(maxAge) {
  var now = Date.now(), age = maxAge || 4000;
  Object.keys(cursors).forEach(function (code) {
    if (now - cursors[code].at > age) delete cursors[code];
  });
}
