// Both old apps open this database at v1. Its existing keyPath is immutable.
export const LEGACY_DB = "home3d_projects";
export const NAMED_DB = "home3d_named_projects";

export function openDatabase(name, upgrade) {
  return new Promise((resolve, reject) => {
    const request = upgrade ? indexedDB.open(name, 1) : indexedDB.open(name);
    let blocked = false;
    request.onblocked = () => {
      blocked = true;
      reject(new Error("Database blocked by another tab"));
    };
    request.onupgradeneeded = () => {
      if (blocked) request.transaction.abort();
      else upgrade?.(request.result);
    };
    request.onerror = () => reject(request.error || new Error("Database open failed"));
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) { db.close(); return; }
      db.onversionchange = () => db.close();
      resolve(db);
    };
  });
}

export function openLegacy() {
  return openDatabase(LEGACY_DB, db => db.createObjectStore("projects"));
}

export function openNamed() {
  return openDatabase(NAMED_DB, db => {
    db.createObjectStore("projects", { keyPath: "id" });
    db.createObjectStore("migration");
    db.createObjectStore("local");
  });
}

// Resolve after commit, including for reads where a later abort can invalidate
// a successful request. Queue follow-up requests inside IDB event handlers.
export function transact(db, stores, mode, operation) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    let result;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(tx.error || new Error("Database transaction aborted"));
    try {
      operation(tx, value => { result = value; });
    } catch (error) {
      tx.abort();
      reject(error);
    }
  });
}

export function storeRequest(db, store, mode, operation) {
  return transact(db, store, mode, (tx, setResult) => {
    const request = operation(tx.objectStore(store));
    request.onsuccess = () => setResult(request.result);
  });
}
