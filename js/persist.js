// Session safety net: autosave, crash recovery, an unsaved-changes guard, and a
// last-resort handler for errors that would otherwise leave a blank page.
//
// Deliberately dependency-light: it takes serialize/applyData/flash/openModal
// from main.js rather than importing ui.js, so there is no import cycle with
// the module it protects. history.js and ui.js only import the tiny
// markDirty/markSaved pair from here.
import {isExtensionOriginError} from "./core/error_origin.js";
import { t, onLangChange } from "./i18n.js";
import {
  CLEAN_SESSION_LIMIT, isCleanSnapshot, isSessionAlive, needsRecovery, pruneCleanSessions, recoveryCandidates,
} from "./recovery.js";

const AUTO_KEY = "home3d_auto"; // legacy key and prefix for per-session fallback copies
const LEGACY_DB_ID = "latest";
const LIVE_KEY = "home3d_live"; // {sessionId: heartbeat timestamp}
const CLEAN_KEY = "home3d_clean"; // {sessionId: clean-shutdown timestamp}
const CHANNEL = "home3d_sessions";
const DEBOUNCE_MS = 1500;
const BEAT_MS = 5000; // how often a live session refreshes its heartbeat
const STALE_MS = 20000; // no beat for this long ⇒ that session died
const RECOVERY_DB = "home3d_recovery";
const RECOVERY_STORE = "snapshots";

var api = null; // { serialize, applyData, flash, openModal }
var dirty = false; // model changed since the last explicit save/export
var dirtyRevision = 0;
var gestureSave = null;
var timer = null;
var lastWritten = null; // avoid rewriting an identical payload
var latestAutoWrite = 0;
var lastRecoverableWrite = 0;
var quotaWarned = false;
var sessionId = makeSessionId();
var sessionChannel = null;
var probes = new Map();

function autoLocalKey(id) { return AUTO_KEY + ":" + id; }

function makeSessionId() {
  try {
    var a = new Uint32Array(4);
    crypto.getRandomValues(a);
    return Array.from(a, function (n) { return n.toString(36); }).join("-");
  } catch (_) {
    return Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
  }
}

function recoveryDB() {
  return new Promise(function (resolve, reject) {
    if (typeof indexedDB === "undefined") return reject(new Error("IndexedDB unavailable"));
    var req = indexedDB.open(RECOVERY_DB, 1);
    req.onupgradeneeded = function () {
      if (!req.result.objectStoreNames.contains(RECOVERY_STORE))
        req.result.createObjectStore(RECOVERY_STORE, { keyPath: "id" });
    };
    req.onsuccess = function () { resolve(req.result); };
    req.onerror = function () { reject(req.error); };
  });
}
async function updateAutoDB(update) {
  var database = await recoveryDB();
  return new Promise(function (resolve, reject) {
    var tx = database.transaction(RECOVERY_STORE, "readwrite");
    update(tx.objectStore(RECOVERY_STORE));
    tx.oncomplete = function () { database.close(); resolve(); };
    tx.onerror = function () { database.close(); reject(tx.error); };
    /* A quota failure at commit ABORTS the transaction without a request
       error: without this the promise never settled, the localStorage
       fallback never ran and the connection stayed open. close() and the
       promise are idempotent, so error + abort both firing is harmless. */
    tx.onabort = function () { database.close(); reject(tx.error || new Error("autosave aborted")); };
  });
}
function writeAutoDB(snap) {
  return updateAutoDB(function (store) {
    store.put(Object.assign({ id: snap.session }, snap));
  });
}
async function readAutoDB(sessionsOnly = false) {
  var database = await recoveryDB();
  return new Promise(function (resolve, reject) {
    var tx = database.transaction(RECOVERY_STORE, "readonly");
    var store = tx.objectStore(RECOVERY_STORE);
    var req = sessionsOnly ? store.getAllKeys() : store.getAll();
    req.onsuccess = function () {
      if (!sessionsOnly || !req.result.includes(LEGACY_DB_ID)) {
        resolve(req.result);
        return;
      }
      // New records are keyed by session ID. The legacy key needs a value lookup.
      var legacy = store.get(LEGACY_DB_ID);
      legacy.onsuccess = function () {
        resolve(req.result.filter(function (id) { return id !== LEGACY_DB_ID; }).concat(legacy.result?.session));
      };
    };
    req.onerror = function () { reject(req.error); };
    tx.oncomplete = function () { database.close(); };
    tx.onabort = function () { database.close(); reject(tx.error || new Error("read aborted")); };
  });
}
function deleteAutoDBIf(store, id, matches) {
  var req = store.get(id);
  req.onsuccess = function () {
    if (req.result && matches(req.result)) store.delete(id);
  };
}

/* ---- dirty tracking ------------------------------------------------------
   Called from the app's existing mutation choke points, so autosave does not
   need its own notion of what counts as an edit. */
export function markDirty() {
  gestureSave = null;
  dirtyRevision++;
  if (!dirty) { dirty = true; syncSaveStatus(); }
  if (!api) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(writeAuto, DEBOUNCE_MS);
}
export function getDirtyRevision() { return dirtyRevision; }
// A drop can settle constraints after the last pointermove. Only a gesture
// explicitly saved while held needs this final serialized comparison.
export function rememberGestureSave(json) { gestureSave = json; }
export function finishGestureSave() {
  const saved = gestureSave;
  gestureSave = null;
  if (saved !== null && api && api.serialize() !== saved) markDirty();
}
export function markSaved(expectedRevision) {
  if (expectedRevision !== undefined && expectedRevision !== dirtyRevision) return;
  dirty = false;
  syncSaveStatus();
}
function syncSaveStatus() {
  if (typeof document === "undefined") return;
  var el = document.getElementById("planSaveStatus");
  if (!el) return;
  var label = t(dirty ? "save_status_dirty" : "save_status_saved");
  if (el.textContent !== label) el.textContent = label;
  el.classList.toggle("is-dirty", dirty);
  el.title = label + ". " + t("save_status_hint");
}
onLangChange(syncSaveStatus);
export function isDirty() {
  return dirty;
}

function writeAuto() {
  timer = null;
  if (!api) return;
  var json;
  try {
    json = api.serialize();
  } catch (e) {
    return; // a serializer failure must never break editing
  }
  if (json === lastWritten) return;
  var snap = { json: json, at: Date.now(), session: sessionId };
  var write = ++latestAutoWrite;
  lastWritten = json;
  // Only the latest attempt owns retry and warning state. An older attempt
  // can still provide a recovery copy until a newer write has kept its JSON.
  writeAutoDB(snap).then(function () {
    if (write < lastRecoverableWrite) return;
    lastRecoverableWrite = write;
    // Startup reads IndexedDB directly, so this marker is best effort.
    try { localStorage.setItem(autoLocalKey(snap.session), JSON.stringify({ at: snap.at, session: snap.session, indexedDB: true })); }
    catch (_) {}
    if (write === latestAutoWrite) quotaWarned = false;
  }, function () {
    if (write < lastRecoverableWrite) return;
    if (json.length < 500000) {
      try {
        localStorage.setItem(autoLocalKey(snap.session), JSON.stringify(snap));
        lastRecoverableWrite = write;
        if (write === latestAutoWrite) quotaWarned = false;
        return;
      } catch (_) {}
    }
    // Leave the previous recovery record intact and let this revision retry.
    if (write === latestAutoWrite) {
      lastWritten = null;
      warnQuota();
    }
  });
}
function warnQuota() {
  if (!quotaWarned) {
    quotaWarned = true;
    api.flash(t("f_autoQuota"), "error");
  }
}

/* ---- crash recovery ------------------------------------------------------
   A live session refreshes LIVE_KEY every BEAT_MS and clears it on a clean
   exit. At startup a *stale* heartbeat means the previous session died without
   unwinding (crash, kill, OS restart) and its autosave is worth offering back.

   The heartbeat is what makes this multi-tab safe: a plain "is it set?" flag
   would make every second tab think the first one had crashed. A fresh
   timestamp means another tab is alive right now, so we stay quiet.

   A normal reload or close exits cleanly and is never prompted about — that
   case is covered by the beforeunload guard instead. */
function readLocalAuto(key) {
  var raw = localStorage.getItem(key);
  try { return raw ? JSON.parse(raw) : null; } catch (_) { return null; }
}
function readLocalAutos() {
  var records = [];
  for (var i = 0; i < localStorage.length; i++) {
    var key = localStorage.key(i);
    if (key !== AUTO_KEY && !key?.startsWith(AUTO_KEY + ":")) continue;
    var snap = readLocalAuto(key);
    if (snap) records.push({ snap, localKey: key });
  }
  return records;
}
function sameSnapshot(a, b) {
  return a && a.session === b.session && a.at === b.at && a.json === b.json;
}
async function clearRecovery(records) {
  var dbRecords = records.filter(function (record) { return !record.localKey; });
  if (dbRecords.length) {
    await updateAutoDB(function (store) {
      dbRecords.forEach(function ({ snap }) {
        deleteAutoDBIf(store, snap.id, function (current) { return sameSnapshot(current, snap); });
      });
    });
  }
  records.forEach(function ({ snap, localKey }) {
    if (localKey && sameSnapshot(readLocalAuto(localKey), snap)) localStorage.removeItem(localKey);
  });
}
function readMap(key) {
  try {
    var raw = localStorage.getItem(key);
    if (!raw) return {};
    if (/^\d+$/.test(raw)) return { legacy: parseInt(raw, 10) };
    var value = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch (_) { return {}; }
}
function writeMap(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) {}
}
function beat() {
  var leases = readMap(LIVE_KEY), now = Date.now();
  Object.keys(leases).forEach(function (id) {
    // Keep the old single lease as crash evidence for sessionless snapshots.
    if (id === "legacy") return;
    if (!isFinite(leases[id]) || now - leases[id] > STALE_MS * 3) delete leases[id];
  });
  leases[sessionId] = now;
  writeMap(LIVE_KEY, leases);
}
function dropLease() {
  var leases = readMap(LIVE_KEY);
  delete leases[sessionId];
  writeMap(LIVE_KEY, leases);
}
function markClean() {
  var clean = readMap(CLEAN_KEY);
  clean[sessionId] = Date.now();
  writeMap(CLEAN_KEY, clean);
  pruneCleanMarkers().catch(function () {});
}
async function pruneCleanMarkers() {
  var before = readMap(CLEAN_KEY);
  if (Object.keys(before).length <= CLEAN_SESSION_LIMIT) return;
  // Recheck the records that still exist, including copies whose deletion failed
  // or whose contents changed. Session keys avoid loading the plan JSON again.
  var retained = typeof indexedDB === "undefined" ? [] : await readAutoDB(true);
  readLocalAutos().forEach(function ({ snap }) { retained.push(snap.session); });
  var clean = readMap(CLEAN_KEY);
  var ids = Object.keys(clean);
  // A peer may have closed while the IDB lookup was in progress.
  ids.forEach(function (id) { if (clean[id] !== before[id]) retained.push(id); });
  var kept = pruneCleanSessions(clean, retained);
  if (Object.keys(kept).length < ids.length) writeMap(CLEAN_KEY, kept);
}
function installSessionChannel() {
  if (typeof BroadcastChannel !== "function") return;
  try {
    sessionChannel = new BroadcastChannel(CHANNEL);
    sessionChannel.onmessage = function (event) {
      var m = event.data || {};
      if (m.type === "probe" && m.session === sessionId)
        sessionChannel.postMessage({ type: "alive", nonce: m.nonce });
      else if (m.type === "alive" && probes.has(m.nonce)) {
        probes.get(m.nonce)(true);
        probes.delete(m.nonce);
      }
    };
  } catch (_) { sessionChannel = null; }
}
function probeSession(target) {
  if (!sessionChannel || !target) return Promise.resolve(null);
  return new Promise(function (resolve) {
    var nonce = sessionId + ":" + Date.now() + ":" + Math.random();
    var done = false;
    probes.set(nonce, function (value) {
      if (done) return;
      done = true;
      resolve(value);
    });
    sessionChannel.postMessage({ type: "probe", session: target, nonce: nonce });
    setTimeout(function () {
      if (done) return;
      done = true;
      probes.delete(nonce);
      resolve(false);
    }, 250);
  });
}
function offerRecovery({ snap, records }) {
  if (!snap || !snap.json) return;

  var when = "";
  try {
    when = new Date(snap.at).toLocaleString();
  } catch (e) {}

  var m = api.openModal(t("rec_title"));
  var p = document.createElement("p");
  p.className = "warn-text";
  p.textContent = t("rec_body") + (when ? " (" + when + ")" : "");
  m.body.appendChild(p);

  var restore = document.createElement("button");
  restore.className = "btn-primary";
  restore.textContent = t("rec_restore");
  restore.addEventListener("click", function () {
    try {
      // applyData may need to fetch the model builder before it can apply a
      // project carrying custom definitions — report success only once it has.
      Promise.resolve(api.applyData(JSON.parse(snap.json))).then(function (applied) {
        // applyData resolves false when a newer apply overtook this one while
        // the model builder was being fetched — nothing was restored, so say so
        // rather than marking an unloaded scene as recovered.
        if (!applied) { api.flash(t("rec_fail"), "error"); return; }
        // A recovered plan has not yet been explicitly saved in this session.
        markDirty();
        clearRecovery(records).catch(function () {});
        api.flash(t("rec_done"), "success");
      }, function () { api.flash(t("rec_fail"), "error"); });
    } catch (e) {
      api.flash(t("rec_fail"), "error");
    }
    m.close();
  });

  var fresh = document.createElement("button");
  fresh.textContent = t("rec_fresh");
  fresh.addEventListener("click", function () {
    clearRecovery(records).catch(function () {});
    m.close();
  });

  m.actions.appendChild(fresh);
  m.actions.appendChild(restore);
  restore.focus();
}

async function recoverOnStartup(leasesBeforeBeat) {
  var cleanBeforeRead = readMap(CLEAN_KEY);
  var dbSnaps = await readAutoDB().catch(function () { return []; });
  var records = dbSnaps.map(function (snap) { return { snap }; });
  try { records = records.concat(readLocalAutos()); } catch (_) {}
  var sessions = [...new Set(records.map(function ({ snap }) { return snap.session; })
    .filter(function (id) { return id && id !== sessionId; }))];
  var replies = await Promise.all(sessions.map(probeSession));
  var now = Date.now();
  var cleanAfterProbe = readMap(CLEAN_KEY);
  var legacy = { now: now, staleMs: STALE_MS, legacyLeaseAt: leasesBeforeBeat.legacy };
  var states = new Map(sessions.map(function (id, i) {
    // Keep markers we saw before probing if another tab has since pruned them.
    var cleanAt = cleanBeforeRead[id];
    var latest = cleanAfterProbe[id];
    if (Number.isFinite(latest) && (!Number.isFinite(cleanAt) || latest > cleanAt)) cleanAt = latest;
    return [id, { now: now, staleMs: STALE_MS, cleanAt: cleanAt, alive: replies[i], leaseAt: leasesBeforeBeat[id] }];
  }));

  var first = recoveryCandidates(records).find(function ({ snap }) {
    return snap.session !== sessionId && needsRecovery(snap, states.get(snap.session) || legacy);
  });
  if (first) offerRecovery(first);

  var cleanDB = [], cleanLocal = [];
  records.forEach(function (record) {
    var state = states.get(record.snap.session);
    if (state && isCleanSnapshot(record.snap, state.cleanAt) && !isSessionAlive(state))
      (record.localKey ? cleanLocal : cleanDB).push(record);
  });
  // A failed IndexedDB delete can be retried on startup without blocking the fallback cleanup.
  await Promise.allSettled([clearRecovery(cleanDB), clearRecovery(cleanLocal)]);
  await pruneCleanMarkers().catch(function () {});
}

/* ---- global failure net --------------------------------------------------
   Without this an exception during module init leaves a white page with the
   reason only in devtools. Show something a person can act on. */
function showFatal(msg) {
  if (document.getElementById("fatal-banner")) return;
  var b = document.createElement("div");
  b.id = "fatal-banner";
  b.setAttribute("role", "alert");
  b.textContent = msg;
  (document.body || document.documentElement).appendChild(b);
}
function installErrorNet() {
  window.addEventListener("error", function (e) {
    if (isExtensionOriginError(e)) return;
    var el = e && e.target && e.target !== window ? e.target : null;
    if (el && el.tagName) {
      // A resource failed. Only code and styles are load-bearing enough to
      // warrant a page-level banner — a decorative image that did not resolve
      // (an empty catalog thumbnail, say) must stay silent, or the app cries
      // wolf on a perfectly healthy page.
      var tag = el.tagName.toUpperCase();
      if (tag === "SCRIPT" || tag === "LINK") showFatal(t("err_asset"));
      return;
    }
    var msg = (e && (e.message || (e.error && e.error.message))) || "";
    if (/getSupportedExtensions|WebGL|WebGPU|GPUAdapter|three\.webgpu/i.test(msg)) return;
    if (api && api.flash) api.flash(t("err_generic"), "error");
    else showFatal(t("err_generic"));
  }, true);
  window.addEventListener("unhandledrejection", function (e) {
    if (isExtensionOriginError(e)) return;
    var reason = (e && (e.reason && (e.reason.message || e.reason.stack) || String(e.reason))) || "";
    if (/getSupportedExtensions|WebGL|WebGPU|GPUAdapter|three\.webgpu/i.test(reason)) return;
    if (api && api.flash) api.flash(t("err_generic"), "error");
  });
}

export function initPersistence(deps) {
  api = deps;
  syncSaveStatus();
  installErrorNet();

  // Read previous state before adding this tab's lease. BroadcastChannel tells
  // a real second tab apart from a freshly-reopened crashed session.
  var leasesBeforeBeat = readMap(LIVE_KEY);
  installSessionChannel();
  beat();
  setInterval(beat, BEAT_MS);

  // Warn before losing edits to an accidental reload or tab close. Modern
  // browsers ignore the message and show their own, but returnValue must be set.
  window.addEventListener("beforeunload", function (e) {
    if (!dirty) return;
    writeAuto(); // one last copy before we go
    e.preventDefault();
    e.returnValue = "";
    return "";
  });
  // pagehide is the reliable "we are actually leaving" signal on mobile Safari,
  // where beforeunload often never fires.
  window.addEventListener("pagehide", function () {
    if (dirty) writeAuto();
    markClean();
    dropLease();
    if (sessionChannel) sessionChannel.close();
  });
  // backgrounding a tab is the last moment we are guaranteed to run on mobile
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden" && dirty) writeAuto();
  });

  recoverOnStartup(leasesBeforeBeat);
}
