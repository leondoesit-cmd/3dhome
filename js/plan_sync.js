import { requestSurveyPhotos, handleSurveyPhoto, forgetSurveyPhotoPeer } from "./survey_photo_sync.js";
import { pointerEdit } from "./wall_protection.js";
import { markDirty, onSharedEdit } from "./persist.js";
import { FURN } from "./furniture_models.js";
import { registerProjectMeshModels } from "./mesh_models.js";
import { loadModeler, modelerNow } from "./modeler_launch.js";
import { refreshCatalogSelect } from "./model_catalog.js";
import { t } from "./i18n.js";
import { rebuildItem, syncDimensionOverrides } from "./core/project.js";
import { normalizeBaselines, normalizeRedesign } from "./redesign.js";
import { S, installWallSharing, advancePlanIds, reservePlanIds, usePlanIds, canEditPlan, syncProjectRole, uid } from "./state.js";
import { NET, on, sendData, sendLarge, receiveLarge, isHome, peerName, roomOwner, acceptRemote, remoteContext, sameProject, pageIdentity } from "./net.js";
import { switchFloorAndWait } from "./floors.js";
import { loadProjectBoards } from "./cabinet/custom_boards.js";
import { createBlobChannel } from "./plan_sync/blobs.js";
import { canonicalScene, readPlan, diffPlans, personal, optionOf, fieldKey, rows, same } from "./plan_sync/changes.js";
import { applyBatch } from "./plan_sync/batches.js";
import { createHost, createGuest, createSteps, decisionLimit } from "./plan_sync/replica.js";
import { restoreNavigationBranch } from "./edit_history.js";
import { prepareCorners, writePlan } from "./plan_sync/scene.js";
import { createVisit, planVersion } from "./plan_sync/visit.js";
import { closeCabinetForViewer } from "./pro_shell.js";
import "./plan_sync/plan_strings.js";

export const cursors = {};
const guests = new Map(), channels = new Map();
let steps = createSteps();
let start;
const author = () => NET.code + "/" + start;
let friendOwner, hostStart, offline = false, switching;
function channel(code) {
  if (!channels.has(code)) channels.set(code,{codec:createBlobChannel(),tail:Promise.resolve()});
  return channels.get(code);
}
let listening = false, applyingRemote = false, scheduled = false;
let host, guest, local, step, sequence = 0, epoch = 0, ui, history;
let paused = 0, snapshotBarrier, resumeSnapshots;
let incoming = Promise.resolve(), waiting = false, room, lastCursor = 0;
let endGesture;
const projectId = () => S.workspace?.id;
const documentId = () => ({projectId:projectId(), documentKey:S.workspace?.documentKey});
const sameDocument = d => sameProject(projectId(), d?.projectId) && d.documentKey === S.workspace?.documentKey;
export const currentPlanRev = () => host?.rev ?? guest?.rev ?? 0;
export const isApplyingRemote = () => applyingRemote;
export const hasSharedPlan = () => !!live();
const live = () => host?.plan || guest?.live;

export const planSyncState = new class extends EventTarget {
  get refused() { return !!guest && guestRefused; }
  get pending() { return (guest?.pending.size || 0) + navigationQueue.length; }
  get status() {
    if (waiting || visit.joining) return "resyncing";
    if (offline || host && !NET.connected) return "offline";
    if (!live()) return "alone";
    return this.pending ? "pending" : "synced";
  }
}();
let lastStatus = "alone", lastPending = 0, guestRefused = false, lastRefused = false;
function updateSyncState() {
  const {status,pending,refused} = planSyncState;
  if (lastStatus === status && lastPending === pending && lastRefused === refused) return;
  lastRefused = refused;
  lastStatus = status;
  lastPending = pending;
  planSyncState.dispatchEvent(new Event("change"));
}

let cabinetBoundary = 0;
export function cabinetCheckpoint() {
  if (!live()) return;
  syncStructureIfChanged();
  cabinetBoundary = sequence;
  return {authority:host ? start : hostStart, sequence, floor:S.workspace.activeFloor, option:optionOf(live())};
}

export function restoreSharedCabinet(item, saved, confirmed) {
  const checkpoint = saved.shared;
  const current = cabinetCheckpoint();
  const placed = S.items.find(it=>it.id === item.id);
  if (!current || !checkpoint || !canEditPlan() || (placed && placed !== item) ||
      (!checkpoint.draft && item.id !== saved.id) ||
      checkpoint.authority !== current.authority || checkpoint.floor !== current.floor ||
      checkpoint.option !== current.option) {
    refusedNotice("conflict");
    return false;
  }
  const result = (host || guest).cabinetChanges(author(),checkpoint,{...saved,id:item.id});
  if (result.reason) {
    refusedNotice(result.reason);
    return false;
  }
  const preview = applyBatch(live(),result.changes,undefined,{revert:true});
  const target = result.concurrent && !preview.reason ? rows(preview.plan,checkpoint.floor,"item").get(item.id) : saved;
  const matches = plan => {
    const actual = rows(plan,checkpoint.floor,"item").get(item.id);
    if (checkpoint.draft) return actual === undefined;
    return actual && ["cab","w","h","d","cabinetWidthBinding"].every(k=>same(actual[k],target[k]));
  };
  if (preview.reason || !matches(preview.plan)) {
    refusedNotice(preview.reason || "conflict");
    return false;
  }
  if (!result.changes.length) return true;
  if (!submit(result.changes,step,false,true)) return false;
  if (guest && confirmed) {
    guest.pending.get(sequence).confirmed = ok => confirmed(ok && !!guest && matches(guest.confirmed) && matches(live()));
    return "pending";
  }
  return matches(live());
}

function notice(key, vars) {
  if (typeof document !== "undefined") ui?.flash(t(key,vars), key === "fl_plan_joining" ? "success" : "error");
}
function refusedNotice(reason, requiredOption) {
  if (reason === "option" && requiredOption != null) {
    const name = S.workspace.designOption?.order.find(o=>o.id === requiredOption)?.name;
    if (name) return notice("fl_plan_open_option",{name});
  }
  const messages = {option:"option_conflict", conflict:"cabinet_conflict", width:"width",
    busy:"busy", content:"content", dependency:"dependency", history:"history",
    locked:"locked", opening:"opening"};
  notice("fl_plan_" + (messages[reason] || "refused"));
}
function accessChanged() {
  const right = visit.access;
  if (!right?.edit || offline || navigationQueue[0]?.version !== right.version) cancelNavigation();
  S.joiningPlan = offline || visit.joining && (sameDocument(visit.target) || friendOwner === roomOwner());
  S.sharedViewOnly = !!right && !right.edit;
  usePlanIds(right?.edit ? right.firstId : undefined, roomOwner());
  syncProjectRole();
  updateSyncState();
}

const visit = createVisit({changed:accessChanged, expired:() => abandon()});
function suspend() {
  clearAcknowledgements();
  endGesture?.();
  endGesture = undefined;
  waiting = false;
  channels.delete(roomOwner());
  offline = !!guest;
  visit.start(documentId(),{admitted:false});
  if (offline) notice("fl_plan_waiting");
}
function abandon(key = "fl_plan_unavailable") {
  if (guest) {
    suspend();
    notice(key);
    return;
  }
  guest = undefined;
  onSharedEdit(null);
  waiting = false;
  visit.reset();
  notice(key);
}

function clearSession(parked = false) {
  cancelNavigation();
  const resetPersonal = host && !parked;
  clearAcknowledgements();
  endGesture?.();
  endGesture = undefined;
  if (guest?.pending.size) notice("fl_plan_refused");
  for (const batch of guest?.pending.values() || []) batch.confirmed?.(false);
  offline = false;
  hostStart = undefined;
  channels.clear();
  guest = host = undefined;
  cabinetBoundary = 0;
  onSharedEdit(null);
  guests.clear();
  waiting = false;
  visit.reset();
  if (resetPersonal) {
    history.resetSharedDocumentHistory();
    notice("fl_plan_personal_history");
  }
}

export function parkHomeHistory() {
  syncStructureIfChanged();
  const saved = {host,steps};
  steps = createSteps();
  if (host && isHome()) closeSharedHome(local,true);
  else clearSession(true);
  return saved;
}

export function resumeHomeHistory(saved) {
  clearSession();
  host = saved.host;
  steps = saved.steps;
  local = documentId();
  if (host) onSharedEdit(schedulePlanCommit);
  updateSyncState();
}

function hello() {
  if (!NET.joined || isHome() || !visit.target || !NET.peers[roomOwner()]) return;
  cancelNavigation();
  waiting = true;
  updateSyncState();
  visit.wait();
  const packet = {k:"plan_hello", ...visit.target, friend:friendOwner === roomOwner(), planVersion, page:start, session:visit.session, rev:guest?.rev, pending:guest && [...guest.pending.keys()]};
  if (!sendData(packet, roomOwner())) abandon();
}

export function followFriendPlan(code) {
  friendOwner = code;
  if (NET.joined && !waiting && (!guest || offline)) join();
}

function join() {
  if (isHome()) return;
  visit.start(documentId(), {admitted:NET.joined});
  if (NET.joined) notice("fl_plan_joining");
  hello();
}

let reopeningShared = false;
// The handshake rotates the key. Versions from this same sharing session
// still identify the original document, even after another rotation.
const sharedKeys = new Set();
export function isSharedCopy(workspace) {
  return workspace.id === projectId() && !!workspace.documentKey &&
    (workspace.documentKey === S.workspace.documentKey || sharedKeys.has(workspace.documentKey));
}
export function reopenSharedDocument() {
  sharedKeys.add(S.workspace.documentKey);
  reopeningShared = true;
}

export function closeSharedHome(previous = local, parked = false) {
  sharedKeys.clear();
  clearSession(parked);
  NET.admissions = Object.create(null);
  epoch++;
  if (NET.connected) sendData({k:"plan_project", ...previous, start, epoch, closed:true});
}

export function planDocumentChanged() {
  syncProjectRole();
  if (!listening || sameDocument(local)) return;
  const previous = local;
  const closing = isHome() && !reopeningShared && (host || Object.keys(NET.admissions).length);
  if (!reopeningShared) sharedKeys.clear();
  reopeningShared = false;
  local = documentId();
  if (applyingRemote) return;
  friendOwner = undefined;
  if (closing) return closeSharedHome(previous);
  clearSession();
  steps.clear();
  epoch++;
  if (!NET.connected) return;
  if (isHome()) {
    sendData({k:"plan_project", ...local, start, epoch, previousId:previous?.projectId, previousKey:previous?.documentKey});
  } else join();
}

function announce(packet) {
  const session = visit.session;
  const follow = visit.announce(packet, documentId(),friendOwner === roomOwner());
  if (visit.session !== session && !sameDocument(packet)) {
    cancelNavigation();
    if (guest?.pending.size) notice("fl_plan_refused");
    guest = undefined;
    onSharedEdit(null);
    waiting = false;
    steps.clear();
  }
  if (follow) {
    channels.delete(roomOwner());
    hello();
  }
  accessChanged();
}

function send(packet, to) {
  if (isHome()) packet.targetPage = guests.get(to)?.page;
  const connection = channel(to);
  const transmission = connection.tail.then(async()=>{
    const envelope = await connection.codec.encode(packet);
    if (channels.get(to) !== connection) return {ok:false};
    if (!Object.keys(envelope.blobs).length && !connection.hasBlobs) return {ok:sendLarge(envelope.payload,to)};
    connection.hasBlobs = true;
    return {ok:sendLarge({...envelope,k:packet.k,...documentId(),start:packet.start,sequence:packet.sequence,session:packet.session,
      targetPage:packet.targetPage,page:packet.page},to)};
  });
  connection.tail = transmission.catch(()=>({ok:false}));
  connection.tail.then(result=>result.ok).then(ok => {
    if (channels.get(to) !== connection) return;
    if (ok || !NET.joined) return;
    if (isHome()) {
      if (guests.get(to)?.session !== packet.session) return;
      guests.delete(to);
      sendData({k:"plan_failed", ...documentId(), session:packet.session, targetPage:packet.targetPage, reason:"transfer"}, to);
      notice("fl_plan_failed");
    } else if (packet.session === visit.session) {
      channels.delete(to);
      notice("fl_plan_failed");
      hello();
    }
  });
}

function grant(peer, right) {
  peer.access = peer.compatible && right === "edit" && canEditPlan() ? "edit" : "view";
  if (peer.access === "edit") {
    peer.firstId = reservePlanIds(S);
    if (!peer.firstId) peer.access = "view";
  }
  peer.rightVersion++;
  return {start,planVersion, targetPage:peer.page, session:peer.session, access:peer.access, firstId:peer.firstId, rightVersion:peer.rightVersion};
}

function changeRight({code, right}) {
  const peer = guests.get(code);
  if (!peer) return;
  const access = grant(peer, right);
  if (!sendData({k:"plan_right", ...documentId(), ...access}, code)) notice("fl_plan_failed");
}

export function pauseStructureSync() {
  if (!paused++) snapshotBarrier = new Promise(resolve => { resumeSnapshots = resolve; });
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    if (!--paused) {
      snapshotBarrier = undefined;
      resumeSnapshots();
      schedulePlanCommit();
    }
  };
}

export async function readPlanSnapshot(sceneObject) {
  while (snapshotBarrier) await snapshotBarrier;
  while (pointerEdit(S)) await pointerEdit(S).settled;
  return {scene:sceneObject(true), rev:currentPlanRev()};
}

async function sendSnapshot(from, packet) {
  while (snapshotBarrier) await snapshotBarrier;
  while (pointerEdit(S)) await pointerEdit(S).settled;
  if ((!packet.friend && !sameDocument(packet)) || !acceptRemote("plan_hello", from, remoteContext())) {
    if (NET.joined && isHome()) sendData({k:"plan_project", ...documentId(), start, epoch}, from);
    return;
  }
  const prior = guests.get(from);
  const samePage = prior && prior.page === packet.page;
  if (samePage && !prior.disconnected && packet.session < prior.session) return;
  channels.delete(from);
  const compatible = packet.planVersion === planVersion;
  const peer = samePage && !prior.disconnected && prior.session === packet.session && prior.compatible === compatible ? prior :
    {page:packet.page, author:from + "/" + packet.page, session:packet.session, compatible, rightVersion:prior?.rightVersion || 0};
  if (peer !== prior) {
    guests.set(from,peer);
    if (samePage && prior.access === NET.admissions[from] && prior.compatible === compatible) {
      Object.assign(peer,{access:prior.access,firstId:prior.firstId});
    } else grant(peer, NET.admissions[from]);
    if (!compatible) sendData({k:"chat",text:t("fl_plan_upgrade")},from);
  }
  if (!host) {
    prepareCorners(S, uid);
    let candidate;
    const seeded = createSteps();
    try {
      candidate = createHost(readPlan(S));
      candidate.seed(history.sharedHistorySteps?.(readPlan) || [],author(),seeded);
    } catch (error) {
      guests.delete(from);
      channels.delete(from);
      throw error;
    }
    steps = seeded;
    host = candidate;
    updateSyncState();
    onSharedEdit(schedulePlanCommit);
  } else {
    onSharedEdit(schedulePlanCommit);
    syncStructureIfChanged();
  }
  const {scene,rev} = await readPlanSnapshot(ui.sceneObject);
  if (guests.get(from) !== peer || !packet.friend && !sameDocument(packet)) return;
  const decisions = (packet.pending || []).map(sequence=>host.decision(peer.author,sequence)?.packet).filter(Boolean)
    .map(({origin,sequence,reason,rev})=>({origin,sequence,reason,rev}));
  send({k:"plan_sync", start, epoch, history:host.snapshot(), ...documentId(), planVersion, session:peer.session, access:peer.access,
    firstId:peer.firstId, rightVersion:peer.rightVersion, scene:structuredClone(scene), rev, decisions},from);
}

async function applyScene(packet, from) {
  if (friendOwner === from && packet.session === visit.session && !visit.hostStart && !sameDocument(packet)) {
    announce(packet);
    return;
  }
  if (!visit.matches(packet) || !packet.scene || !acceptRemote("plan_sync", from, remoteContext())) return;
  const previous = guest;
  const restart = hostStart !== packet.start;
  if (previous && !restart && packet.rev < previous.rev) return;
  const newDocument = !sameDocument(packet);
  const scene = packet.scene;
  const incoming = {...scene, workspace:{...scene.workspace, role:S.workspace?.role || "editor", quality:S.workspace?.quality || "auto"}};
  if (previous && !newDocument) {
    for (const key of personal.root) incoming[key] = S[key];
    for (const key of personal.workspace) if (key !== "activeFloor") incoming.workspace[key] = S.workspace[key];
    if (incoming.mep) for (const key of personal.mep) incoming.mep[key] = S.mep?.[key];
    const active = incoming.workspace.floors?.find(f=>f.id === S.workspace.activeFloor);
    if (active?.scene && active.id !== incoming.workspace.activeFloor) {
      const selected = canonicalScene(active.scene);
      Object.assign(incoming,selected);
      const defaults = (scene.spatial || scene).wallDefaults;
      if (selected.spatial) incoming.spatial = {...selected.spatial, wallDefaults:defaults};
      else {
        delete incoming.spatial;
        incoming.wallDefaults = defaults;
      }
      incoming.workspace.activeFloor = active.id;
    }
  }
  applyingRemote = true;
  try {
    const ok = await ui.applyData(incoming, {beforeApply() {
      if (!visit.matches(packet)) throw new Error("Visit ended");
    }});
    if (!visit.matches(packet)) return;
    if (!ok) return abandon();
    prepareCorners(S,uid);
    const plan = readPlan(S);
    if (!previous || newDocument || restart) {
      cancelNavigation();
      if (previous && restart && previous.pending.size) notice("fl_plan_restarted");
      for (const batch of previous?.pending.values() || []) batch.confirmed?.(false);
      guestRefused = false;
      guest = createGuest(plan, packet.rev, author(), (reason,token,batch,decision) => {
        guestRefused = true;
        if (batch.navigation) {
          cancelNavigation();
          const {saved,to,ids} = batch.navigation;
          for (const id of ids) steps.reverse(id);
          const current = history.captureHistorySession();
          if (step === to && current.history.seq === saved.history.seq)
            history.restoreHistorySession(saved,true);
          else if (restoreNavigationBranch(current.history,saved.history,to,steps.inactive))
            history.restoreHistorySession(current,true);
        } else steps.reject(token);
        const required = decision.requiredOption ?? (batch.option !== optionOf(guest.live) ? batch.option : null);
        refusedNotice(reason,batch.navigation && required);
      },packet.history);
      if (newDocument || previous && restart) history.resetSharedDocumentHistory();
    } else {
      guest.snapshot(plan, packet.rev, packet.decisions,{restart,history:packet.history});
      install(guest.live, diffPlans(plan,guest.live));
    }
    waiting = offline = false;
    clearAcknowledgements();
    hostStart = packet.start;
    visit.adopt(packet);
    for (const batch of guest.pending.values()) {
      if (batch.deferred && guest.pending.size >= decisionLimit) continue;
      transmit(batch);
    }
    onSharedEdit(schedulePlanCommit);
    if (visit.access && !visit.access.edit) notice(visit.access.compatible ? "fl_viewer_ro" : "fl_plan_upgrade");
    requestSurveyPhotos(S.workspace?.survey,from,projectId(),sendData).catch(()=>{});
  } finally {
    applyingRemote = false;
  }
  drainNavigation();
}

function install(plan, changes, restoring = S.restoringHistory) {
  if (!changes.length) return;
  const activation = writePlan(S, plan, changes, switchFloorAndWait);
  markDirty({remote:true});
  if (activation) {
    switching = activation.finally(()=>{
      switching = undefined;
      drainNavigation();
    });
    return;
  }
  const active = S.workspace.activeFloor;
  const items = new Map(S.items.map(item=>[item.id,item]));
  const rebuild = new Set();
  const definitions = new Set();
  const kinds = new Set(changes.map(c=>c.kind));
  if (kinds.has("baseline")) S.workspace.baselines = normalizeBaselines(S.workspace.baselines);
  if (kinds.has("redesign")) S.workspace.redesign = normalizeRedesign(S.workspace.redesign,S.workspace.baselines);
  for (const c of changes) {
    if (c.floor !== active) continue;
    if (c.kind === "definition") definitions.add(c.id);
    if (c.kind !== "item") continue;
    if (c.field === undefined && !c.now) {
      delete S.parametric?.derived?.[c.id];
      delete S.parametric?.runtime?.[c.id];
    } else if (c.field === undefined || ["type","definitionId","parameterOverrides","w","d","h"].includes(c.field)) {
      rebuild.add(c.id);
    }
  }
  if (definitions.size) for (const item of S.items) if (definitions.has(item.definitionId)) rebuild.add(item.id);
  const runtime = restoring && rebuild.size ? {items:[], parametric:structuredClone(S.parametric || {})} : null;
  for (const id of rebuild) {
    const item = items.get(id);
    if (!item) continue;
    if (!restoring) rebuildItem(S,item,FURN[item.type]);
    else {
      // Built-in size overrides are derived from the wire dimensions.
      if (item.definitionId === "builtin:" + item.type && item.parameterOverrides) syncDimensionOverrides(item);
      const copy = structuredClone(item);
      runtime.items.push(copy);
      rebuildItem(runtime,copy,FURN[item.type]);
      S.parametric.runtime[id] = runtime.parametric.runtime[id];
      S.parametric.derived[id] = runtime.parametric.derived[id];
    }
  }
  advancePlanIds(S, S.idc);
  if (S.sel?.ref && changes.some(c => !c.field && !c.now && c.id === S.sel.ref.id)) S.sel = null;
  S.dirty3D = true;
  import("./plan2d.js").then(p => p.render2D({remote:true}));
  refreshPanels?.(changes);
}

async function register(packet) {
  const models = kind => packet.changes.filter(c=>c?.kind === kind && !c.field && c.now).map(c=>c.now);
  const customModels = models("customModel"), meshModels = models("meshModel");
  const builder = customModels?.length ? modelerNow() || await loadModeler() : null;
  if (!sameDocument(packet) || !NET.joined) return false;
  loadProjectBoards(models("board"));
  let added = registerProjectMeshModels(meshModels);
  for (const def of customModels || []) if (builder.registerCustomModel(def)) added++;
  if (added) refreshCatalogSelect();
  return packet.changes.every(c => c.kind !== "item" || c.field !== "type" && (c.field || !c.now) ||
    Object.hasOwn(FURN, c.field ? c.now : c.now.type));
}

function publish(packet) {
  for (const [to, peer] of guests) {
    if (peer.disconnected) continue;
    if (!peer.compatible) {
      sendSnapshot(to, {...documentId(), session:peer.session, page:peer.page}).catch(() => notice("fl_plan_failed"));
      continue;
    }
    send({k:"plan_op", ...documentId(), start, session:peer.session, ...packet}, to);
  }
}

function reply(from,peer,result) {
  const {origin,sequence,rev,reason,requiredOption} = result;
  send({k:reason ? "plan_failed" : "plan_op", ...documentId(), start,session:peer.session,
    origin,sequence,rev,reason,requiredOption},from);
}

async function hostRequest(from, packet) {
  const peer = guests.get(from);
  if (!host || peer?.disconnected || !peer?.compatible || packet.session !== peer.session || packet.start !== start ||
      peer.page !== packet.page || !sameDocument(packet) || !Number.isSafeInteger(packet.sequence)) return;
  const prior = host.decision(peer.author,packet.sequence);
  if (prior) return reply(from,peer,prior.packet);
  const allowed = () => guests.get(from) === peer && peer.access === "edit" && canEditPlan() &&
    packet.rightVersion === peer.rightVersion && acceptRemote("plan_op_req", from, remoteContext()) && sameDocument(packet);
  let refused;
  if (!allowed()) refused = "access";
  else if (packet.option !== optionOf(live())) refused = "option";
  else if (!Array.isArray(packet.changes) || !await register(packet)) refused = "model";
  while (snapshotBarrier) await snapshotBarrier;
  while (pointerEdit(S)) await pointerEdit(S).settled;
  if (!allowed()) refused = "access";
  if (!refused) syncStructureIfChanged();
  if (!refused && packet.option !== optionOf(host.plan)) refused = "option";
  if (!host || guests.get(from) !== peer) return;
  const result = host.accept(packet,peer.author,{refused,rightVersion:peer.rightVersion});
  if (result.reason) return reply(from,peer,result);
  install(host.plan,result.changes);
  publish(result);
}

// Allow a slow transfer and several round trips before starting the separate
// 30-second snapshot wait. A later send must never extend an older deadline.
const acknowledgements = new Map();
function clearAcknowledgements() {
  for (const timer of acknowledgements.values()) clearTimeout(timer);
  acknowledgements.clear();
}
function transmit(batch) {
  batch.deferred = false;
  if (!acknowledgements.has(batch.sequence)) {
    const timer = setTimeout(()=>{
      if (!guest?.pending.has(batch.sequence)) return;
      clearAcknowledgements();
      offline = true;
      accessChanged();
      notice("fl_plan_unsynced");
      channels.delete(roomOwner());
      hello();
    },15000);
    timer.unref?.();
    acknowledgements.set(batch.sequence,timer);
  }
  const {sequence,changes,rightVersion,pending,group,option,baseRev,revert} = batch;
  send({k:"plan_op_req", ...documentId(),start:hostStart,session:visit.session,
    page:start,option,sequence,changes,rightVersion,pending,group,baseRev,revert},roomOwner());
}

async function guestPacket(packet) {
  if (!guest || !visit.matches(packet) || waiting || !visit.access?.compatible) return;
  // A contiguous acknowledgement can settle independently. Replay keeps
  // earlier requests visible and their own deadlines still cover lost replies.
  // Reconcile a missing refusal before it can leave the decision window.
  if (packet.origin === author() && guest.pending.has(packet.sequence) &&
      packet.sequence - guest.pending.keys().next().value >= decisionLimit - 1) return hello();
  if (!packet.reason && !packet.changes && packet.rev > guest.rev) return hello();
  visit.stop();
  if (packet.changes && !await register(packet)) return hello();
  while (pointerEdit(S)) await pointerEdit(S).settled;
  if (!visit.matches(packet)) return;
  syncStructureIfChanged();
  const changes = guest.receive(packet);
  if (!changes) return hello();
  if (packet.origin === author()) {
    clearTimeout(acknowledgements.get(packet.sequence));
    acknowledgements.delete(packet.sequence);
  }
  install(guest.live, changes);
  updateSyncState();
  if (guest.pending.size < decisionLimit) {
    const deferred = [...guest.pending.values()].find(batch=>batch.deferred);
    if (deferred) transmit(deferred);
  }
  drainNavigation();
}

// Reserve one unsent slot. Only replace assignments with the same keys in
// the same history group, keeping the original dependency list and sequence.
function queueGuest(batch, optimistic) {
  // A later acknowledgement can free a slot while an older reply is missing.
  // Keep that older decision retrievable even if the guest keeps editing.
  const oldest = guest.pending.keys().next().value ?? batch.sequence;
  if (batch.sequence - oldest < decisionLimit - 1) return guest.submit(batch,{local:optimistic});
  const last = [...guest.pending.values()].at(-1);
  if (last.deferred) {
    if (!optimistic || last.navigation || last.revert || batch.group !== last.group || batch.option !== last.option ||
        batch.changes.length !== last.changes.length || batch.changes.some((c,i)=>
          c.field === undefined || c.path?.at(-1)?.id != null || fieldKey(c) !== fieldKey(last.changes[i])))
      return {reason:"busy"};
    batch.sequence = last.sequence;
    batch.pending = last.pending;
    batch.baseRev = last.baseRev;
  } else if (batch.sequence - oldest >= decisionLimit) return {reason:"busy"};
  batch.deferred = true;
  const result = guest.submit(batch,{local:optimistic});
  if (last.deferred && !result.reason) {
    batch.changes = batch.changes.map((c,i)=>({...c,was:last.changes[i].was}));
  }
  return result;
}

function submit(changes, position, optimistic, revert, unavailable) {
  if (!changes.length || !live() || offline) return false;
  if (optimistic) cancelNavigation();
  const group = steps.group(position);
  const batch = {sequence:++sequence, changes, revert, baseRev:currentPlanRev(),
    group:group && cabinetBoundary ? group + "/cabinet/" + cabinetBoundary : group,
    option:optionOf(live()), token:author() + "/" + sequence,
    rightVersion:visit.access?.version,pending:guest && [...guest.pending.keys()]};
  const result = host ? host.accept(batch, author(), {local:optimistic}) : queueGuest(batch,optimistic);
  if (result.reason) {
    if (optimistic) install(live(), diffPlans(readPlan(S), live()));
    if (unavailable) unavailable(result);
    else refusedNotice(result.reason);
    return false;
  }
  if (host) {
    const {corrections, ...packet} = result;
    steps.add(position, packet);
    publish(packet);
  } else {
    steps.add(position, batch);
    updateSyncState();
    if (!batch.deferred) transmit(batch);
  }
  if (result.skipped) notice("fl_plan_refused");
  if (!optimistic) install(live(), result.changes, !!changes[0]?.undo);
  else install(live(), result.corrections);
  return true;
}

// Check the proposed dock while its pointer checkpoint still owns the
// geometry, history and queued success notice.
function checkDock() {
  const before = live();
  if (!before) return false;
  try {
    prepareCorners(S, uid);
    const changes = diffPlans(before,readPlan(S,before));
    return !applyBatch(before,changes,undefined,{local:true}).reason;
  } catch {
    return false;
  }
}

export function syncStructureIfChanged(paint = false) {
  if (paint || paused || applyingRemote || switching || pointerEdit(S) || S.action) return false;
  endGesture?.();
  endGesture = undefined;
  if (!live() || !host && !NET.joined && !offline) return false;
  prepareCorners(S, uid);
  const before = live();
  // Local writes bypass install() and its rebuild. Project legacy size edits
  // before the diff, which omits matching built-in dimension overrides.
  const items = rows(before, S.workspace.activeFloor, "item");
  for (const item of S.items) {
    const old = items.get(item.id);
    if (item.parameterOverrides && old && (old.w !== item.w || old.h !== item.h || old.d !== item.d))
      syncDimensionOverrides(item);
  }
  const changes = diffPlans(before, readPlan(S, before));
  if (!canEditPlan()) {
    if (offline && changes.length) notice("fl_plan_unsynced");
    install(before, changes);
    return false;
  }
  return submit(changes, step, true);
}

export function schedulePlanCommit() {
  if (scheduled || !(live() || endGesture) || paused || applyingRemote || switching || pointerEdit(S) || S.action) return;
  scheduled = true;
  queueMicrotask(() => {
    scheduled = false;
    syncStructureIfChanged();
  });
}

// The tree calls this hook before removing a slab. Coalescing until the end
// of the current turn includes the removal and all dependent edits.
export const broadcastPlanOp = schedulePlanCommit;

function skipHistory(id,tree = history.historyTree()) {
  if (!steps.skip(id)) return false;
  const label = tree.find(n=>n.i === id)?.label || String(id);
  notice("fl_plan_skipped",{label});
  return true;
}

// Consecutive steps in one direction touch distinct edges. A reversal
// must wait for those decisions before it can revisit any of them.
const navigationQueue = [];
let draining = false;
function cancelNavigation() {
  if (!navigationQueue.length) return;
  navigationQueue.length = 0;
  notice("fl_plan_queue_cancelled");
  updateSyncState();
}

function navigating() {
  return guest && [...guest.pending.values()].findLast(batch=>batch.navigation)?.navigation;
}
function queueNavigation(direction) {
  if (draining) return false;
  const pending = navigating();
  const previous = navigationQueue.at(-1);
  if (!previous && (!pending || pending.direction === direction)) return false;
  const edge = history.navigationEdge(direction, previous?.to);
  const reverse = previous ? previous.from : pending.saved.history.pos;
  if (!edge || (!previous || previous.direction !== direction) && edge.to !== reverse) {
    notice("fl_plan_queue_cancelled");
    return true;
  }
  const id = direction === "undo" ? edge.from : edge.to;
  navigationQueue.push({...edge, version:visit.access?.version, tokens:steps.tokens(id)});
  updateSyncState();
  notice("fl_plan_queued");
  return true;
}
function drainNavigation() {
  if (draining || switching || navigating()) return;
  while (navigationQueue.length && !navigating() && !switching) {
    const queued = navigationQueue[0];
    const {direction,from,to,generation,tokens,version} = queued;
    const edge = history.navigationEdge(direction);
    const id = direction === "undo" ? from : to;
    if (!canEditPlan() || !visit.access?.edit || version !== visit.access.version ||
        edge?.generation !== generation || edge.from !== from || edge.to !== to ||
        !tokens || steps.tokens(id) !== tokens) return cancelNavigation();
    draining = true;
    try {
      navigationQueue.shift();
      if (!history[direction]()) {
        navigationQueue.unshift(queued);
        return cancelNavigation();
      }
    } finally {
      draining = false;
      updateSyncState();
    }
  }
}

function refusedStep(id,result,tree,afterSkip) {
  const {reason,requiredOption,switchConflict} = result;
  if (reason === "history" && !afterSkip) return skipHistory(id,tree);
  if (reason === "conflict" || switchConflict) {
    if (!afterSkip && steps.refused(id,reason)) return skipHistory(id,tree);
    const label = tree.find(n=>n.i === id)?.label || String(id);
    notice("fl_plan_retry_skip",{label});
  } else refusedNotice(reason,requiredOption);
  return false;
}

function beforeRestore(target, workspace, rollback, afterSkip) {
  if (!live()) return;
  if (!sameProject(projectId(), workspace?.id) || workspace.documentKey !== local.documentKey)
    return target != null ? {blocked:true} : {plan:live(),changed:false}; // another home: the cursor stays here
  let changed = false;
  if (target != null && !rollback) {
    if (guest && (offline || waiting || visit.joining)) {
      notice("fl_plan_unsynced");
      return {blocked:true};
    }
    syncStructureIfChanged();
    const tree = history.historyTree();
    const parents = new Map(tree.map(n => [n.i,n.parent]));
    const path = id => {
      const result = [];
      while (id != null) {
        result.push(id);
        id = parents.get(id);
      }
      return result;
    };
    const from = path(step), to = path(target);
    while (from.length && to.length && from.at(-1) === to.at(-1)) {
      from.pop();
      to.pop();
    }
    const ids = [...from,...to.reverse()];
    const direction = from.length ? "undo" : "redo";
    const pending = navigating();
    if (pending && (pending.direction !== direction || ids.length !== 1)) {
      notice("fl_plan_unsynced");
      return {blocked:true};
    }
    const changes = ids.flatMap(id=>steps.reverse(id));
    // A step that changed nothing is passed over, or it would block every older one.
    if (!changes.length) return {plan:live(),changed};
    const saved = guest && history.captureHistorySession();
    let skipped = false;
    changed = submit(changes, target, false, false, result=>{
      for (const id of ids) steps.reverse(id);
      if (draining) return;
      if (ids.length === 1) skipped = refusedStep(ids[0],result,tree,afterSkip);
      else refusedNotice(result.reason);
    });
    if (!changed) {
      if (skipped) return {plan:live(),changed:false,skipped:true};
      return {blocked:true};
    }
    if (guest) guest.pending.get(sequence).navigation = {saved,to:target,ids,direction,
      confirmed:()=>ids.forEach(id=>steps.confirm(id))};
    else for (const id of ids) steps.confirm(id);
  }
  return {plan:live(),changed};
}

function restore(plan) {
  prepareCorners(S, uid);
  install(plan, diffPlans(readPlan(S),plan));
}

// A cancelled gesture can clear the action without requesting a repaint.
// Check only while an incoming operation is actually waiting.
function waitForGesture() {
  return new Promise(resolve => {
    let timer;
    endGesture = () => {
      clearTimeout(timer);
      resolve();
    };
    function check() {
      if (pointerEdit(S) || S.action || paused || switching || applyingRemote) timer = setTimeout(check,16);
      else syncStructureIfChanged();
    }
    check();
  });
}

function onData({from,data}) {
  if (!data) return;
  if (data.targetPage !== undefined && data.targetPage !== start) return;
  if (!acceptRemote(data.k, from, remoteContext()) &&
      !(data.k === "plan_op_req" && acceptRemote("plan_hello",from,remoteContext()))) return;
  if (data.k === "plan_project" && data.closed) {
    if (visit.hostStart && data.start !== visit.hostStart || data.epoch <= visit.epoch) return;
    clearSession();
    return import("./visit.js").then(({sharedHomeClosed}) => sharedHomeClosed());
  }
  if (data.k === "plan_project") return announce(data);
  if (data.k === "plan_right") {
    const editing = visit.access?.edit;
    visit.grant(data);
    if (visit.access && !visit.access.edit) {
      const closed = editing && closeCabinetForViewer();
      notice(closed ? "fl_cabinet_viewer" : "fl_viewer_ro");
      if (editing) syncStructureIfChanged();
    }
    return;
  }
  if (data.k === "plan_cursor" && sameProject(projectId(),data.projectId)) {
    cursors[from] = {x:data.x,z:data.z,name:peerName(from),at:Date.now()};
    import("./plan2d.js").then(p => p.requestRenderHUD());
    return;
  }
  if (data.k?.startsWith("survey_photo_") && sameProject(projectId(),data.projectId)) {
    handleSurveyPhoto(data,from,S.workspace?.survey,projectId(),sendData,remoteContext).catch(()=>{});
    return;
  }
  if (data.k === "plan_failed" && data.reason === "transfer" && visit.matches(data)) return abandon();
  if (!["plan_hello","plan_sync","plan_op_req","plan_op","plan_failed"].includes(data.k)) return;
  incoming = incoming.then(async () => {
    if (!acceptRemote(data.k, from, remoteContext()) && data.k !== "plan_op_req") return;
    if (switching) await switching;
    while (snapshotBarrier) await snapshotBarrier;
    if (data.payload) {
      if (isHome() && data.page !== guests.get(from)?.page) return;
      if (data.session !== (isHome() ? guests.get(from)?.session : visit.session)) return;
      const connection = channel(from);
      try {
        data = await connection.codec.decode(data);
      } catch (error) {
        if (connection !== channels.get(from)) return;
        if (isHome()) {
          const peer = guests.get(from);
          if (data.k !== "plan_op_req" || data.start !== start || !sameDocument(data) ||
              !peer?.compatible || !Number.isSafeInteger(data.sequence)) throw error;
          const result = host.accept({sequence:data.sequence,changes:[]},peer.author,{refused:"content"});
          reply(from,peer,result);
          await sendSnapshot(from,{...data,planVersion,pending:[data.sequence]});
        } else if (visit.matches(data)) {
          channels.delete(from);
          hello();
        }
        return;
      }
      if (connection !== channels.get(from)) return;
    }
    // Keep pointer references and indices stable until the local gesture
    // settles. Cursor and admission messages are handled above immediately.
    while (pointerEdit(S) || (S.action && !paused)) {
      await (pointerEdit(S)?.settled ?? waitForGesture());
      if (!acceptRemote(data.k, from, remoteContext()) && data.k !== "plan_op_req") return;
    }
    if (data.k === "plan_hello") return sendSnapshot(from,data);
    if (data.k === "plan_sync") return applyScene(data,from);
    if (data.k === "plan_op_req") return hostRequest(from,data);
    return guestPacket(data);
  }).catch(() => {
    if (isHome()) {
      const peer = guests.get(from);
      if (peer && data.k === "plan_op_req") reply(from,peer,{origin:peer.author,sequence:data.sequence,reason:"invalid"});
      else sendData({k:"plan_failed", ...documentId(), session:data.session, targetPage:data.page, reason:"transfer"}, from);
      notice("fl_plan_failed");
    } else if (visit.matches(data)) abandon();
  });
}

function forgetPeer({code}) {
  channels.delete(code);
  const peer = guests.get(code);
  if (peer) {
    peer.disconnected = true;
  }
  delete cursors[code];
  forgetSurveyPhotoPeer(code);
  if (code === roomOwner() && !isHome()) suspend();
}

let refreshPanels;
export function initPlanSync({refresh} = {}) {
  refreshPanels = refresh ?? refreshPanels;
  if (listening) return;
  listening = true;
  start = pageIdentity();
  local = documentId();
  room = NET.room;
  import("./ui.js").then(module => { ui = module; });
  import("./history.js").then(module => {
    history = module;
    installWallSharing({active: hasSharedPlan, publish: schedulePlanCommit, undo: history.undo, checkDock});
    step = history.currentHistoryId();
    history.setSharedHistoryHooks({reset:()=>{
      cancelNavigation();
      steps.clear();
    },step:id => {
      step = id;
      if (live()) steps.prune(new Set(history.historyTree().map(n=>n.i)));
    }, flush:syncStructureIfChanged, schedule:schedulePlanCommit, queueNavigation, beforeRestore, restore});
  });
  on("data", onData);
  for (const kind of ["plan_sync","plan_op","plan_op_req"])
    receiveLarge(kind, (from,header) => (sameProject(projectId(),header.projectId) ||
      kind === "plan_sync" && from === friendOwner) && acceptRemote(kind,from,remoteContext()));
  on("transfer", ev => {
    if (!ev.kind.startsWith("plan_") || ev.from !== roomOwner() || isHome()) return;
    if (ev.state === "start") visit.wait();
    if (ev.state === "done" && !waiting) visit.stop();
    if (ev.state === "failed" && visit.target) hello();
  });
  on("joining", () => {
    room = NET.room;
    clearSession();
    if (!isHome()) join();
  });
  on("pending", () => { if (!isHome()) suspend(); });
  on("denied", () => abandon());
  on("admitted", () => {
    if (isHome() || !visit.target) return;
    visit.admit();
    notice("fl_plan_joining");
    hello();
  });
  on("status", connected => {
    if (!connected && guest) suspend();
    else if (!connected && host) {
      channels.clear();
      for (const peer of guests.values()) peer.disconnected = true;
    }
    else if (!connected) clearSession();
    else if (!isHome()) join();
    updateSyncState();
  });
  on("room", () => {
    if (NET.room !== room) {
      clearSession();
      room = NET.room;
    }
    if (!isHome() && NET.joined && visit.target && !waiting && (!guest || offline)) hello();
  });
  on("peer-join", ({code}) => {
    if (code === roomOwner() && !isHome() && !waiting && (!guest || offline)) {
      if (visit.target) hello();
      else join();
    }
    if (isHome()) sendData({k:"plan_project", ...documentId(), start, epoch},code);
  });
  on("peer-leave", forgetPeer);
  on("guest-right", changeRight);
  let photoPeerIndex=0, photoRetryBusy=false;
  setInterval(async()=>{
    if(photoRetryBusy||!NET.connected||!S.workspace?.survey?.photos?.length)return;
    const peers=Object.keys(NET.peers).filter(code=>acceptRemote("survey_photo_chunk",code,remoteContext()));
    if(!peers.length)return;
    photoRetryBusy=true;
    try{await requestSurveyPhotos(S.workspace.survey,peers[photoPeerIndex++%peers.length],projectId(),sendData);}
    catch{/* Retry after connectivity or storage recovers. */}
    finally{photoRetryBusy=false;}
  },15000);
}

export function sendPlanCursor(x,z) {
  const now = Date.now();
  if (now - lastCursor < 80) return;
  lastCursor = now;
  sendData({k:"plan_cursor",projectId:projectId(),x,z});
}

export function pruneCursors(maxAge = 4000) {
  const now = Date.now();
  for (const code of Object.keys(cursors))
    if (now - cursors[code].at > maxAge) delete cursors[code];
}
