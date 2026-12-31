// The IDB subset used by project and attachment storage. Serialize transactions
// per database and publish their private copies only after all handlers finish.
export function memoryIDB(t, { beforeCommit } = {}) {
  const databases = new Map();
  const handles = new Set();
  const idb = { databases, handles, open };
  const previous = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
  Object.defineProperty(globalThis, "indexedDB", { configurable: true, writable: true, value: idb });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "indexedDB", previous);
    else delete globalThis.indexedDB;
  });
  return idb;

  function open(name, version) {
    const request = {};
    queueMicrotask(() => {
      const state = databases.get(name) ?? { version: 0, stores: new Map(), tail: Promise.resolve() };
      const next = version ?? (state.version || 1);
      if (next < state.version) {
        request.error = new DOMException("Older version", "VersionError");
        request.onerror?.();
        return;
      }
      const db = {
        name, version: next,
        objectStoreNames: { contains: key => state.stores.has(key) },
        close() { handles.delete(db); },
        createObjectStore(key, { keyPath = null } = {}) {
          if (!request.transaction) throw new DOMException("Outside upgrade", "InvalidStateError");
          if (state.stores.has(key)) throw new DOMException("Store exists", "ConstraintError");
          state.stores.set(key, { keyPath, records: new Map() });
        },
        transaction(names, mode = "readonly") {
          if (!handles.has(db)) throw new DOMException("Closed", "InvalidStateError");
          return transaction(state, name, [names].flat(), mode, beforeCommit);
        }
      };
      request.result = db;
      if (next > state.version) {
        for (const handle of handles) if (handle.name === name) handle.onversionchange?.();
        if ([...handles].some(handle => handle.name === name)) {
          request.onblocked?.();
          return;
        }
        const original = state.stores;
        state.stores = structuredClone(original);
        try {
          request.transaction = { abort() { throw new DOMException("Aborted", "AbortError"); } };
          request.onupgradeneeded?.({ oldVersion: state.version, newVersion: next });
          state.version = next;
          databases.set(name, state);
        } catch (error) {
          state.stores = original;
          request.error = error;
          request.onerror?.();
          return;
        } finally {
          request.transaction = null;
        }
      }
      handles.add(db);
      request.onsuccess?.();
    });
    return request;
  }
}

function transaction(state, name, names, mode, beforeCommit) {
  const jobs = [];
  let active = true;
  const tx = {
    abort() { tx.error = new DOMException("Aborted", "AbortError"); active = false; },
    objectStore(key) {
      const store = state.stores.get(key);
      if (!store || !names.includes(key)) throw new DOMException("No store", "NotFoundError");
      const { keyPath } = store;
      function enqueue(run) {
        if (!active) throw new DOMException("Inactive", "TransactionInactiveError");
        const request = {};
        jobs.push(records => {
          request.result = structuredClone(run(records.get(key)));
          request.onsuccess?.();
        });
        return request;
      }
      function write(run) {
        if (mode !== "readwrite") throw new DOMException("Read only", "ReadOnlyError");
        return enqueue(run);
      }
      return {
        keyPath,
        get: id => enqueue(map => map.get(id)),
        getAll: () => enqueue(map => [...map.values()]),
        getAllKeys: () => enqueue(map => [...map.keys()]),
        delete: id => write(map => { map.delete(id); }),
        put(value, ...keys) {
          const id = keyPath === null ? keys[0] : value?.[keyPath];
          if ((keyPath !== null && keys.length) || !["string", "number"].includes(typeof id) || Number.isNaN(id))
            throw new DOMException("Invalid key", "DataError");
          const copy = structuredClone(value);
          return write(map => { map.set(id, copy); return id; });
        }
      };
    }
  };
  state.tail = state.tail.then(async () => {
    const records = new Map(names.map(key => [key, new Map(state.stores.get(key).records)]));
    try {
      for (const job of jobs) {
        if (!active) break;
        job(records);
      }
      active = false;
      if (tx.error) throw tx.error;
      if (mode === "readwrite") {
        await beforeCommit?.(name, records);
        for (const [key, map] of records) state.stores.get(key).records = map;
      }
    } catch (error) {
      active = false;
      tx.error = error;
      tx.onabort?.();
      return;
    }
    tx.oncomplete?.();
  });
  return tx;
}

export function openDB(name, version, upgrade) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, version);
    request.onupgradeneeded = () => upgrade(request.result);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

export async function seed(name, keyPath, entries, version = 1) {
  const db = await openDB(name, version, db => db.createObjectStore("projects", { keyPath }));
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction("projects", "readwrite");
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
      const store = tx.objectStore("projects");
      for (const [key, value] of entries) {
        if (keyPath === null) store.put(value, key);
        else store.put(value);
      }
    });
  } finally { db.close(); }
}
