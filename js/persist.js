// Session safety net: autosave, crash recovery, an unsaved-changes guard, and a
// last-resort handler for errors that would otherwise leave a blank page.
//
// Deliberately dependency-light: it takes serialize/applyData/flash/openModal
// from main.js rather than importing ui.js, so there is no import cycle with
// the module it protects. history.js and ui.js only import the tiny
// markDirty/markSaved pair from here.
import {isExtensionOriginError} from "./core/error_origin.js";
import { getLang, t, onLangChange } from "./i18n.js";
import { startMsg } from "./studio_shell/start_strings.js";
import {
  CLEAN_SESSION_LIMIT, homeSummary, isCleanSnapshot, isSessionAlive, needsRecovery, pruneCleanSessions, recoveryCandidates, recoveryContent,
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
const LOCAL_LIMIT = 5 * 1024 * 1024;

var api = null; // { serialize, applyData, flash, openModal }
var dirty = false; // model changed since the last explicit save/export
var dirtyRevision = 0;
var gestureSave = null;
var timer = null;
let lineage = 0, nextLineage = 0;
const restored = new Map();
let failedRevision, confirmedRevision;

export function recoveryLineage() { return lineage; }
export function restoreRecoveryLineage(value = 0) {
  if (value !== lineage && opened?.lineage === lineage && opened.revision === dirtyRevision)
    retireImport(opened.json).catch(() => {});
  lineage = value;
  nextLineage = Math.max(nextLineage, value);
}
let opened;
function unchangedImport(json) {
  return opened?.lineage === lineage && opened.revision === dirtyRevision && sameContent(opened.json,json);
}

async function retireImport(json) {
  const id = recoveryId(json);
  const snap = writes.get(id)?.snap || durable.get(id);
  if (snap && sameContent(snap.json,json)) await retireSavedHome(json, recoveryRevision());
}

export function startRecoveryLineage(json) {
  lineage = ++nextLineage;
  opened = json && {json, revision:dirtyRevision, lineage};
  if (opened) markReopened(json);
}
export function recoveryRevision() { return {lineage, revision:dirtyRevision, sequence:latestAutoWrite}; }

export function confirmFileBackup(revision) {
  if (revision !== failedRevision || revision !== dirtyRevision || !api?.openModal) return;
  const dialog = api.openModal(startMsg("confirmBackup"));
  const button = document.createElement("button");
  button.textContent = startMsg("savedContinue");
  button.addEventListener("click", () => {
    if (revision === dirtyRevision) {
      confirmedRevision = revision;
      failedRevision = undefined;
    }
    dialog.close();
  });
  dialog.actions.appendChild(button);
}
let parkedHome = null;
const writes = new Map();
var latestAutoWrite = 0;
const committedSequence = new Map();
const retiredThrough = new Map();
const promoted = new Set();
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
    const id = snap.id || snap.session;
    const request = store.get(id);
    request.onsuccess = () => {
      if ((request.result?.sequence || 0) <= snap.sequence && (committedSequence.get(id) || 0) <= snap.sequence &&
          !(snap.sequence <= retiredThrough.get(id)))
        store.put({...snap, id});
    };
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
        resolve(sessionsOnly ? req.result.map(id => id.split(":")[0]) : req.result);
        return;
      }
      // New records are keyed by session ID. The legacy key needs a value lookup.
      var legacy = store.get(LEGACY_DB_ID);
      legacy.onsuccess = function () {
        resolve(req.result.filter(id => id !== LEGACY_DB_ID).map(id => id.split(":")[0]).concat(legacy.result?.session));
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
let sharedEdit;
export function onSharedEdit(schedule) { sharedEdit = schedule; }
export function markDirty({remote = false} = {}) {
  if (remote) remoteRevision++;
  else sharedEdit?.();
  gestureSave = null;
  dirtyRevision++;
  if (!dirty) { dirty = true; syncSaveStatus(); }
  if (!api) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(autosaveDue, DEBOUNCE_MS);
}
// Reading the plan ends a held press. An autosave due from the edit before
// must not drop the piece now in the hand: it waits for the release.
function autosaveDue() {
  if (!api?.busy?.()) return writeAuto();
  timer = setTimeout(autosaveDue, 250);
}
export function getDirtyRevision() { return dirtyRevision; }
// How many edits of other people this plan has taken in.
let remoteRevision = 0;
export function getRemoteRevision() { return remoteRevision; }
// A read ends a held press, so a save that had to wait for something reads
// only after the release, in the same turn as this check.
async function whenReleased() {
  while (api?.busy?.()) await api.settled();
}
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

// A home left for a visit can hold unsaved work of its own.
export function hasUnsavedWork() {
  return dirty || !!parkedHome?.dirty;
}
// The cloud saves only on request and keeps no copy on this computer, so work
// about to be replaced is the person's to give up. The answer holds only while
// `replace` runs: a replacement that fails leaves the work as unsaved as before.
let discarding;
export function confirmDiscard() {
  return !hasUnsavedWork() || discarding === dirtyRevision || window.confirm(startMsg("discardUnsaved"));
}
export async function replaceUnsaved(replace) {
  if (!confirmDiscard()) return false;
  discarding = dirtyRevision;
  try { return await replace(); } finally { discarding = undefined; }
}
// Leaving for good, by the person's own answer.
export function abandonWork() {
  if (parkedHome) parkedHome.dirty = false;
  markSaved();
}

// A visit edits a temporary scene. Its personal recovery and dirty flag
// belong to the parked home for the entire trip, including the return load.
export function parkPersonalHome(json) {
  parkedHome = {json, dirty};
}
export function resumePersonalHome() {
  if (!parkedHome) return;
  dirty = parkedHome.dirty;
  parkedHome = null;
  syncSaveStatus();
}

function homeKey(json) {
  const workspace = JSON.parse(json).workspace;
  return workspace?.documentKey ? JSON.stringify([workspace.id, workspace.documentKey]) : null;
}

function recoveryId(json, branch = lineage) {
  const key = homeKey(json);
  let id = key ? sessionId + ":" + key + ":" + branch : sessionId;
  while (promoted.has(id)) id += ":next";
  return id;
}

// Under quota pressure publish an exact fallback by changing only the saved
// project's pointer. Its payload is immutable until a later Save replaces it.
export function readLocalProject() {
  const value = localStorage.getItem("home3d");
  return value?.startsWith(AUTO_KEY + ":") ? readLocalAuto(value)?.json : value;
}

export function writeLocalProject(raw, cutoff) {
  const previous = localStorage.getItem("home3d");
  try {
    localStorage.setItem("home3d", raw);
  } catch (error) {
    if (error.name !== "QuotaExceededError") throw error;
    const id = recoveryId(raw, cutoff.lineage);
    const key = autoLocalKey(id);
    const snap = readLocalAuto(key);
    if (snap?.json === raw && snap.session === sessionId && snap.sequence <= cutoff.sequence) {
      localStorage.setItem("home3d", key);
      promoted.add(id);
    } else {
      // The pointer already owns a full payload. Replace it atomically,
      // keeping the saved key distinct from the next recovery write.
      if (!previous?.startsWith(AUTO_KEY + ":") || !readLocalAuto(previous)?.json) throw error;
      localStorage.setItem(previous, JSON.stringify({id:previous.slice(AUTO_KEY.length + 1),
        json:raw, at:Date.now(), session:sessionId, sequence:cutoff.sequence, revision:cutoff.revision}));
    }
    cutoff.id = id;
  }
  if (previous?.startsWith(AUTO_KEY + ":")) {
    try { if (previous !== localStorage.getItem("home3d")) localStorage.removeItem(previous); } catch {}
  }
}

// Only the observed revisions of this editing lineage can be retired.
async function retireCopies(id, cutoff, replacement = false) {
  const obsolete = snap => (snap.id || snap.session) === id && snap.session === sessionId &&
    snap.revision <= cutoff.revision && (replacement ? snap.sequence < cutoff.sequence : snap.sequence <= cutoff.sequence);
  const localKey = autoLocalKey(id);
  try {
    const snap = readLocalAuto(localKey);
    if (snap && !promoted.has(id) && (obsolete(snap) || (snap.indexedDB && snap.session === sessionId &&
        snap.id === id && snap.sequence <= cutoff.sequence && !replacement))) {
      localStorage.removeItem(localKey);
    }
  } catch {}
  if (typeof indexedDB !== "undefined") {
    await updateAutoDB(store => deleteAutoDBIf(store, id, obsolete));
  }
}

async function retireRestored(id) {
  const records = restored.get(id);
  if (!records) return;
  await clearRecovery(records);
  if (restored.get(id) === records) restored.delete(id);
}

export async function retireSavedHome(json, cutoff) {
  try {
    const id = cutoff.id || recoveryId(json, cutoff.lineage);
    retiredThrough.set(id, Math.max(retiredThrough.get(id) || 0, cutoff.sequence));
    // An old open request may never finish. Its eventual callbacks are
    // fenced above, so a new edit can write independently of that request.
    if (writes.get(id)?.snap.sequence <= cutoff.sequence) writes.delete(id);
    if (durable.get(id)?.sequence <= cutoff.sequence) durable.delete(id);
    const cleanup = Promise.allSettled([retireRestored(id), retireCopies(id, cutoff),
      retireEquivalent(json, cutoff.sequence)]);
    let timeout;
    await Promise.race([cleanup, new Promise(resolve => { timeout = setTimeout(resolve, 1000); })]);
    clearTimeout(timeout);
  } catch { /* The save succeeded. Keep any copies we could not verify. */ }
}

// Wait for the committed copy, then check that the user or a guest has
// not edited the scene again during the write.
export async function keepHome(serialize, current = () => true) {
  if (globalThis.__modelForgeCloud) return !current() || confirmDiscard();
  try {
    while (dirty && current()) {
      if (api?.busy?.()) { await whenReleased(); continue; }
      const json = serialize();
      const revision = dirtyRevision;
      if (confirmedRevision === revision) return true;
      if (unchangedImport(json)) {
        await retireImport(json);
        if (revision === dirtyRevision && current()) return true;
        continue;
      }
      const verified = await verifyCommitted(json);
      if (!current() || !dirty || revision !== dirtyRevision) continue;
      if (!verified && !await writeAuto(json, true)) {
        failedRevision = revision;
        return false;
      }
      if (api?.busy?.()) await whenReleased();
      if (current() && json === serialize()) return true;
    }
  } catch { if (dirty && current()) failedRevision = dirtyRevision; return false; }
  return current();
}

const durable = new Map();
let verifiedUndo;

function sameContent(a, b) {
  return a === b || recoveryContent(a) === recoveryContent(b);
}

function markReopened(json) {
  for (const snap of durable.values()) {
    if (sameContent(snap.json, json)) snap.reopened = true;
  }
}

async function retireEquivalent(json, sequence, except) {
  for (const [id, snap] of durable) {
    if (id === except || snap.sequence > sequence || !sameContent(snap.json, json)) continue;
    snap.reopened = true;
    await retireCopies(id, snap).catch(() => {});
    if (durable.get(id) === snap) durable.delete(id);
  }
}

function writeLocal(id, snap) {
  const key = autoLocalKey(id);
  const value = JSON.stringify(snap);
  // The browser may impose a smaller quota, or other data may use part of it.
  // Count the actual stored strings, including JSON escaping and key names.
  let size = key.length + value.length;
  const candidates = [];
  for (let i = 0; i < localStorage.length; i++) {
    const localKey = localStorage.key(i);
    if (localKey === key || !localKey?.startsWith(AUTO_KEY + ":" + sessionId + ":") ||
        localKey === localStorage.getItem("home3d")) continue;
    const raw = localStorage.getItem(localKey);
    if (!raw) continue;
    size += localKey.length + raw.length;
    candidates.push({localKey, raw});
  }
  if (key.length + value.length > LOCAL_LIMIT) throw new Error("Recovery copy is too large");
  function tryWrite() {
    if (size > LOCAL_LIMIT) return false;
    try {
      localStorage.setItem(key, value);
      return true;
    } catch (error) {
      if (error.name !== "QuotaExceededError") throw error;
      return false;
    }
  }
  if (tryWrite()) return;
  if (unchangedImport(snap.json)) throw new Error("Imported home already available");
  // Only independently backed copies can be reclaimed automatically.
  // A failed replacement must never depend on being able to write them back.
  for (const record of candidates) {
    record.snap = JSON.parse(record.raw);
    const previous = durable.get(record.snap.id);
    record.safe = record.snap.indexedDB === true ||
      (previous?.reopened === true && sameSnapshot(previous, record.snap));
  }
  candidates.sort((a,b) => Number(b.safe) - Number(a.safe) || a.snap.at - b.snap.at);
  for (const record of candidates) {
    if (!record.safe) {
      if (size - record.localKey.length - record.raw.length <= LOCAL_LIMIT) offerDiscard(record, snap);
      break;
    }
    if (localStorage.getItem(record.localKey) !== record.raw) continue;
    localStorage.removeItem(record.localKey);
    durable.delete(record.snap.id);
    size -= record.localKey.length + record.raw.length;
    if (tryWrite()) return;
  }
  throw new Error("Recovery storage is full");
}

function offerDiscard(record, snap) {
  if (!api?.openModal || snap.revision !== dirtyRevision || snap.sequence !== latestAutoWrite) return;
  const dialog = api.openModal(startMsg("recoveryDiscarded"));
  const label = document.createElement("p");
  label.textContent = recoveryLabel(record.snap);
  dialog.body.appendChild(label);
  const button = document.createElement("button");
  button.textContent = startMsg("recoveryDelete");
  button.addEventListener("click", () => {
    dialog.close();
    if (snap.revision !== dirtyRevision || snap.sequence !== latestAutoWrite ||
        localStorage.getItem(record.localKey) !== record.raw ||
        localStorage.getItem("home3d") === record.localKey) return;
    localStorage.removeItem(record.localKey);
    durable.delete(record.snap.id);
    writeAuto();
  });
  dialog.actions.appendChild(button);
}

function localCopy(id, json, keep = true) {
  let snap;
  try { snap = readLocalAuto(autoLocalKey(id)); } catch { return false; }
  if (snap?.json !== json || snap.sequence < committedSequence.get(id)) return false;
  if (keep && !snap.kept) {
    snap.kept = true;
    try { localStorage.setItem(autoLocalKey(id), JSON.stringify(snap)); } catch {}
  }
  durable.set(id, snap);
  return true;
}

async function verifyCommitted(json) {
  const id = recoveryId(json);
  await writes.get(id)?.pending;
  if (localCopy(id, json)) return true;
  if (typeof indexedDB === "undefined") return false;
  const snap = (await readAutoDB().catch(() => [])).find(record => record.id === id);
  if (snap?.json !== json || snap.sequence < committedSequence.get(id)) return false;
  if (!snap.kept) {
    snap.kept = true;
    await writeAutoDB(snap).catch(() => {});
  }
  durable.set(id, snap);
  return true;
}

export function keepBeforeNavigation(serialize, retry) {
  // Redo still holds what an Undo leaves, and the cloud keeps no copy here.
  if (!dirty || parkedHome || confirmedRevision === dirtyRevision || globalThis.__modelForgeCloud) return true;
  try {
    const json = serialize();
    const id = recoveryId(json);
    if (verifiedUndo === json || (!writes.get(id)?.pending && localCopy(id, json))) return true;
    const snap = {id, json, at:Date.now(), session:sessionId, kept:true, revision:dirtyRevision, sequence:++latestAutoWrite};
    try {
      writeLocal(id, snap);
    } catch {
      if (unchangedImport(json)) return true;
      if (retry && typeof indexedDB !== "undefined") {
        const revision = dirtyRevision;
        verifyCommitted(json).catch(() => false).then(async ok => {
          if (api?.busy?.()) await whenReleased();
          if (revision !== dirtyRevision || serialize() !== json) return;
          if (!ok) { failedRevision = revision; retry(false); return; }
          verifiedUndo = json;
          try { retry(true); } finally { verifiedUndo = undefined; }
        }).catch(() => {});
        return null;
      } else failedRevision = dirtyRevision;
      return false;
    }
    committedSequence.set(id, snap.sequence);
    durable.set(id, snap);
    retireEquivalent(json, snap.sequence, id).catch(() => {});
    retireRestored(id).catch(() => {});
    retireCopies(id, snap, true).catch(() => {});
    return true;
  } catch { return false; }
}

function writeAuto(saved, kept = false) {
  if (timer) clearTimeout(timer);
  timer = null;
  if (globalThis.__modelForgeCloud) return false; // private projects never reach this computer's storage
  if (!kept && (!api || !(parkedHome?.dirty ?? dirty))) return;
  var json, id;
  try {
    json = saved ?? parkedHome?.json ?? api.serialize();
    id = recoveryId(json);
  } catch (e) {
    return false;
  }
  var snap = { json: json, at: Date.now(), session: sessionId };
  if (id !== sessionId) snap.id = id;
  if (kept || parkedHome || durable.get(id)?.kept) snap.kept = true;
  if (!snap.kept && [...durable.values()].some(old => old.kept && sameContent(old.json, json))) snap.kept = true;
  const previous = writes.get(id);
  if (!kept && previous?.snap.json === json && (!snap.kept || previous.snap.kept)) return;
  if (!kept && !writes.has(id) && durable.get(id)?.json === json && localCopy(id, json, false)) return;
  var write = ++latestAutoWrite;
  snap.sequence = write;
  snap.revision = dirtyRevision;
  const pending = storeAuto(snap, id, write).then(async ok => {
    if (ok && committedSequence.get(id) === write && !(write <= retiredThrough.get(id))) {
      durable.set(id, snap);
      await retireEquivalent(json, write, id).catch(() => {});
      await retireRestored(id).catch(() => {});
      if (id !== sessionId) await retireCopies(id, snap, true).catch(() => {});
    }
    if (writes.get(id)?.pending === pending) {
      // A failed attempt must retry even if an older write commits late.
      if (ok) writes.delete(id);
      else writes.set(id, null);
    }
    return ok;
  });
  writes.set(id, {snap, pending});
  return pending;
}

async function storeAuto(snap, id, write) {
  const {json} = snap;
  const previous = writes.get(id)?.pending;
  if (previous && id !== sessionId) await previous;
  // Only the latest attempt owns retry and warning state. An older attempt
  // can still provide a recovery copy until a newer write has kept its JSON.
  try {
    await writeAutoDB(snap);
    if (write <= retiredThrough.get(id)) {
      await retireCopies(id, snap).catch(() => {});
      return false;
    }
    if (write < committedSequence.get(id)) {
      // An Undo can commit locally while this transaction is already open.
      const newer = durable.get(id);
      if (newer) await retireCopies(id, newer, true).catch(() => {});
      return false;
    }
    committedSequence.set(id, write);
    // Startup reads IndexedDB directly, so this marker is best effort.
    try {
      localStorage.setItem(autoLocalKey(id), JSON.stringify({ id, at: snap.at, session: snap.session, sequence:write, indexedDB: true }));
    }
    catch (_) {}
    if (write === latestAutoWrite) quotaWarned = false;
    return true;
  } catch (_) {
    if (write < committedSequence.get(id) || write <= retiredThrough.get(id) || unchangedImport(json)) return false;
    // Use the same atomic replacement as navigation saves. The actual
    // encoded size and available storage decide whether the copy fits.
    try {
      writeLocal(id, snap);
      snap.local = true;
      committedSequence.set(id, write);
      if (write === latestAutoWrite) quotaWarned = false;
      return true;
    } catch (_) {}
    // Leave the previous recovery record intact and let this revision retry.
    if (write === latestAutoWrite) {
      if (api) warnQuota();
    }
    return false;
  }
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

   Leaving with everything saved is a clean exit and is never prompted about.
   Leaving with unsaved changes is offered back too: the beforeunload guard
   asks first on a desktop, but a phone often never fires it. */
function readLocalAuto(key) {
  var raw = localStorage.getItem(key);
  try { return raw ? JSON.parse(raw) : null; } catch (_) { return null; }
}
function readLocalAutos() {
  var records = [];
  const saved = localStorage.getItem("home3d");
  for (var i = 0; i < localStorage.length; i++) {
    var key = localStorage.key(i);
    if (key === saved || key !== AUTO_KEY && !key?.startsWith(AUTO_KEY + ":")) continue;
    var snap = readLocalAuto(key);
    if (snap) records.push({ snap, localKey: key });
  }
  return records;
}
function sameSnapshot(a, b) {
  return a && a.session === b.session && a.at === b.at && a.sequence === b.sequence && a.json === b.json;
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
    if (localKey && localStorage.getItem("home3d") !== localKey && sameSnapshot(readLocalAuto(localKey), snap))
      localStorage.removeItem(localKey);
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
  // A promoted autosave may still be waiting for its kept flag to commit.
  // Its original payload must survive even if that transaction aborts.
  if ([...durable.values()].some(snap => snap.kept)) return;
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
function whenText(at) {
  try {
    return new Date(at).toLocaleString(getLang() === "he" ? "he-IL" : undefined, { dateStyle: "medium", timeStyle: "short" });
  } catch { return ""; }
}
function recoveryLabel(snap) {
  const home = homeSummary(snap.json), when = whenText(snap.at);
  return (home?.name || startMsg("recoveryUnnamed")) + (when ? " (\u2068" + when + "\u2069)" : "");
}
function contentText(home) {
  const he = getLang() === "he";
  const say = (n, en, ens, one, many) => n && (he ? (n === 1 ? one : n + " " + many) : n + " " + (n === 1 ? en : ens));
  return [say(home.walls, "wall", "walls", "קיר אחד", "קירות"), say(home.openings, "door or window", "doors and windows", "פתח אחד", "דלתות וחלונות"),
    say(home.items, "object", "objects", "פריט אחד", "פריטים")].filter(Boolean).join(" · ") || (he ? "ריק" : "Empty");
}

/* One home to choose: which it is, its name and time, and what is in it. */
function recoveryRow(heading, json, at, newest) {
  const home = homeSummary(json) || {}, row = document.createElement("div");
  row.className = "rec-row";
  const line = (className, text) => {
    const p = document.createElement("p");
    p.className = className;
    p.textContent = text;
    row.appendChild(p);
  };
  line("rec-kind", heading + (newest ? " · " + startMsg("recoveryNewest") : ""));
  line("rec-name", home.name || startMsg("recoveryUnnamed"));
  line("rec-what", [at ? "\u2068" + whenText(at) + "\u2069" : "", contentText(home)].filter(Boolean).join(" · "));
  const actions = document.createElement("div");
  actions.className = "rec-actions";
  row.appendChild(actions);
  return { row, actions };
}

/* The saved plan stands beside the unsaved copies: a copy may be an older trial
   with the same name, and restoring it looks as if the save had been lost. */
function offerRecovery(candidates, saved) {
  const m = api.openModal(t("rec_title"));
  let decided = false;
  const done = () => { decided = true; m.close(); };
  m.onClose?.(() => { if (!decided) api.flash(startMsg("recoveryLater")); });
  const note = document.createElement("p");
  note.className = "rec-note";
  note.textContent = saved ? startMsg("recoveryNote") : t("rec_body");
  m.body.appendChild(note);
  const latest = Math.max(...candidates.map(c => c.snap.at || 0)), savedFirst = saved?.at > latest;
  const choices = candidates.map(candidate => {
    const { row, actions } = recoveryRow(startMsg("recoveryCopy"), candidate.snap.json, candidate.snap.at,
      saved?.at && !savedFirst && candidate.snap.at === latest);
    return { row, main: recoveryActions(candidate, actions, done) };
  });
  if (saved) {
    const { row, actions } = recoveryRow(startMsg("recoverySaved"), saved.raw, saved.at, savedFirst);
    const open = document.createElement("button");
    open.textContent = startMsg("recoveryOpenSaved");
    open.addEventListener("click", () => { done(); api.openSaved(saved.raw); });
    actions.appendChild(open);
    choices[savedFirst ? "unshift" : "push"]({ row, main: open });
  }
  for (const { row } of choices) m.body.appendChild(row);
  choices[0].main.className = "btn-primary";
  choices[0].main.focus();
}

function recoveryActions({ snap, records }, actions, close) {
  var restore = document.createElement("button");
  restore.textContent = t("rec_restore");
  restore.addEventListener("click", function () {
    try {
      // applyData may need to fetch the model builder before it can apply a
      // project carrying custom definitions — report success only once it has.
      Promise.resolve((api.importProject || api.applyData)(JSON.parse(snap.json), {recovered:true})).then(function (applied) {
        // applyData resolves false when a newer apply overtook this one while
        // the model builder was being fetched — nothing was restored, so say so
        // rather than marking an unloaded scene as recovered.
        if (!applied) { api.flash(t("rec_fail"), "error"); return; }
        // A recovered plan has not yet been explicitly saved in this session.
        markDirty();
        restored.set(recoveryId(api.serialize()), records);
        api.flash(t("rec_done"), "success");
      }, function () { api.flash(t("rec_fail"), "error"); });
    } catch (e) {
      api.flash(t("rec_fail"), "error");
    }
    close();
  });

  var fresh = document.createElement("button");
  fresh.textContent = startMsg("recoveryDelete");
  fresh.addEventListener("click", function () {
    clearRecovery(records).catch(() => api.flash(t("rec_fail"), "error"));
    close();
  });

  actions.appendChild(fresh);
  actions.appendChild(restore);
  return restore;
}

/* A reload comes back to the home that was saved, not to the sample one. Only
   while the plan on screen is still the untouched sample: an edit made in the
   meantime, a start page still asking or a shared home comes first. */
async function openLastSave(revision, current) {
  const saved = await api.savedHome?.().catch(() => null);
  if (!saved || !homeSummary(saved.raw)) return;
  const wanted = () => dirtyRevision === revision && !remoteRevision && api.mayOpenSaved?.() !== false;
  // Preparation takes its own generation. Check the startup generation only
  // before handing over, then let the importer guard its own request.
  if (current() && wanted()) await api.openLast?.(saved.raw, wanted);
}

async function recoverOnStartup(leasesBeforeBeat, current) {
  const revision = dirtyRevision;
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

  var candidates = recoveryCandidates(records).filter(function ({ snap }) {
    return snap.session !== sessionId && needsRecovery(snap, states.get(snap.session) || legacy);
  });
  if (candidates.length) {
    const saved = await api.savedHome?.().catch(() => null);
    offerRecovery(candidates, saved && homeSummary(saved.raw) ? saved : null);
  } else {
    await openLastSave(revision, current).catch(() => api.flash(t("f_loadFail"), "error"));
  }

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
  const scene = api.sceneRequestGuard?.(), visit = api.visitRequestGuard?.();
  const current = () => (!scene || scene()) && (!visit || visit());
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
    if (!dirty && !(globalThis.__modelForgeCloud && hasUnsavedWork())) return;
    writeAuto(); // one last copy before we go
    e.preventDefault();
    e.returnValue = "";
    return "";
  });
  // pagehide is the reliable "we are actually leaving" signal on mobile Safari,
  // where beforeunload often never fires.
  window.addEventListener("pagehide", function () {
    // A phone closes a page without ever asking, so work that was not saved is
    // offered back at the next start; only a saved plan leaves cleanly.
    if (dirty) writeAuto();
    else markClean();
    dropLease();
    if (sessionChannel) sessionChannel.close();
  });
  // backgrounding a tab is the last moment we are guaranteed to run on mobile
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden" && dirty) writeAuto();
  });

  if (!globalThis.__modelForgeCloud) recoverOnStartup(leasesBeforeBeat, current);
}
