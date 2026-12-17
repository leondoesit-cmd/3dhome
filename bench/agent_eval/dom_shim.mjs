// Minimal browser globals so planner modules that touch window/document at import time load in Node.
// Every element is an inert stub; nothing here renders.
function stub() {
  const fn = function () { return stub(); };
  return new Proxy(fn, {
    get(t, k) {
      if (k === Symbol.toPrimitive) return () => "";
      if (k === Symbol.iterator) return function* () {};
      if (k === "then") return undefined;
      if (k === "length") return 0;
      if (k in t) return t[k];
      return stub();
    },
    set(t, k, v) { t[k] = v; return true; },
    apply() { return stub(); },
    construct() { return stub(); },
  });
}
const store = new Map();
const g = globalThis;
g.window = g;
g.self = g;
g.addEventListener = () => {};
g.removeEventListener = () => {};
g.dispatchEvent = () => true;
g.document = stub();
g.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k), clear: () => store.clear(), key: () => null, length: 0 };
g.sessionStorage = g.localStorage;
g.requestAnimationFrame = (f) => setTimeout(() => f(performance.now()), 0);
g.cancelAnimationFrame = (h) => clearTimeout(h);
g.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
g.getComputedStyle = () => stub();
g.devicePixelRatio = 1; g.innerWidth = 1280; g.innerHeight = 800;
g.location = { href: "http://localhost/", search: "", hash: "", origin: "http://localhost", pathname: "/" };
for (const name of ["HTMLElement", "Element", "Node", "HTMLCanvasElement", "Image", "ResizeObserver", "MutationObserver", "IntersectionObserver", "Worker", "CustomEvent", "Event", "FileReader", "DOMParser", "XMLSerializer", "OffscreenCanvas", "BroadcastChannel"])
  if (!(name in g)) g[name] = class { constructor() { return stub(); } };
if (!("navigator" in g) || !g.navigator.userAgent) { try { g.navigator = { userAgent: "node", language: "en", languages: ["en"], hardwareConcurrency: 8, maxTouchPoints: 0 }; } catch {} }
