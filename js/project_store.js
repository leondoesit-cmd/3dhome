import { openLegacy, openNamed, storeRequest, transact } from "./core/project_databases.js";

const STORE = "projects";
const MAX_VERSIONS = 30;
const MIGRATION = "legacy-projects";

function isNamed(record) {
  return record && typeof record === "object" && record.id != null && typeof record.json === "string";
}

async function legacyProjects() {
  const db = await openLegacy();
  try {
    if (!db.objectStoreNames.contains(STORE)) return [];
    const records = await storeRequest(db, STORE, "readonly", store => store.getAll());
    return records.filter(isNamed);
  } finally {
    db.close();
  }
}

// Keep the old database readable. The marker commits with the verified copies,
// so a failed move retries and a later deletion cannot resurrect an old record.
async function migrate(db) {
  const done = await storeRequest(db, "migration", "readonly", store => store.get(MIGRATION));
  if (done) return;
  const records = await legacyProjects();
  await transact(db, [STORE, "migration"], "readwrite", tx => {
    const migration = tx.objectStore("migration");
    const projects = tx.objectStore(STORE);
    const check = migration.get(MIGRATION);
    check.onsuccess = () => {
      if (check.result) return;
      let remaining = records.length;
      if (!remaining) migration.put(true, MIGRATION);
      for (const record of records) {
        const existing = projects.get(record.id);
        existing.onsuccess = () => {
          if (existing.result === undefined) projects.put(record);
          const verify = projects.get(record.id);
          verify.onsuccess = () => {
            if (JSON.stringify(verify.result) !== JSON.stringify(record)) {
              tx.abort();
              return;
            }
            if (--remaining === 0) migration.put(true, MIGRATION);
          };
        };
      }
    };
  });
}

async function withProjects(operation) {
  const db = await openNamed();
  try {
    await migrate(db);
    return await operation(db);
  } finally {
    db.close();
  }
}

function tx(mode, operation) {
  return withProjects(db => storeRequest(db, STORE, mode, operation));
}

export async function listProjects() {
  const records = await tx("readonly", (store) => store.getAll());
  return records.filter(isNamed).sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getProject(id) {
  return tx("readonly", (store) => store.get(id));
}

/* Read, version and write in ONE readwrite transaction: IndexedDB runs
   overlapping readwrite transactions on a store one after another, so two
   saves (two tabs, a double click) each see the other's version instead of
   both reading the same record and the second write dropping the first's. */
export async function saveProject(id, name, json, note) {
  return withProjects(db => transact(db, STORE, "readwrite", (transaction, setResult) => {
      const store = transaction.objectStore(STORE);
      const read = store.get(id);
      read.onsuccess = () => {
        const now = Date.now();
        const old = read.result || null;
        const versions = (old && old.versions) || [];
        const last = versions[versions.length - 1];
        // Skip a full duplicate snapshot when the user hits Save twice with no edits
        // (or only changes the version note). Large scenes with textures make each
        // version expensive in IndexedDB.
        if (last && last.json === json) {
          if (note) last.note = String(note).slice(0, 120);
          last.at = now;
        } else {
          versions.push({
            // the time alone repeated for two saves in one millisecond
            id: "v-" + now.toString(36) + "-" + Math.random().toString(36).slice(2, 7),
            at: now,
            note: String(note || "").slice(0, 120),
            json,
          });
          if (versions.length > MAX_VERSIONS) versions.splice(0, versions.length - MAX_VERSIONS);
        }
        const record = {
          id,
          name: String(name || "Home project").slice(0, 80),
          createdAt: old ? old.createdAt : now,
          updatedAt: now,
          json,
          versions,
        };
        store.put(record);
        setResult(record);
      };
  }));
}

export async function deleteProject(id) {
  return tx("readwrite", (store) => store.delete(id));
}

export async function restoreVersion(projectId, versionId) {
  const project = await getProject(projectId);
  if (!project) return null;
  const version = (project.versions || []).find((v) => v.id === versionId);
  return version ? version.json : null;
}
