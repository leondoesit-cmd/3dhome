// Inlined by the cloud relay before any app script, never on the local relay.
// Settings and fallback saves live only for this page. Native IDB caches get
// a disposable namespace, including third-party stores opened by the planner.
(() => {
  const random = Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
  const prefix = "mf-tab-" + random + "-";
  function temporaryStorage() {
    const data = new Map();
    return {
      get length() { return data.size; },
      key(i) { return [...data.keys()][i] ?? null; },
      getItem(key) { return data.get(String(key)) ?? null; },
      setItem(key, value) { data.set(String(key), String(value)); },
      removeItem(key) { data.delete(String(key)); },
      clear() { data.clear(); },
    };
  }
  for (const name of ["localStorage", "sessionStorage"])
    Object.defineProperty(window, name, { value: temporaryStorage() });
  localStorage.setItem("home3d_start_done", "1");
  Object.defineProperty(window, "BroadcastChannel", { value: undefined });
  const databases = new Set();
  const native = window.indexedDB;
  if (native) Object.defineProperty(window, "indexedDB", { value: {
    open(name, ...args) {
      databases.add(prefix + name);
      return native.open(prefix + name, ...args);
    },
    deleteDatabase(name) { return native.deleteDatabase(prefix + name); },
    cmp: native.cmp.bind(native),
  } });
  window.addEventListener("pagehide", () => {
    for (const name of databases) native.deleteDatabase(name);
    document.documentElement.hidden = true;
  });
  window.addEventListener("pageshow", e => { if (e.persisted) location.reload(); });
  Object.defineProperty(window, "__modelForgeCloud", { value: true });
  window.addEventListener("planner-boot-ready", function showProjects() {
    // The inline loader counts both ready events later in the same dispatch.
    queueMicrotask(() => {
      if (!window.__home3dBooted) return;
      window.removeEventListener("planner-boot-ready", showProjects);
      import("/js/workspace.js").then(m => m.openWorkspace("project"));
    });
  });
})();
