/* Both map pickers share one copy of the vendored Leaflet assets. */
let loading;

export function loadLeaflet() {
  if (loading) return loading;

  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = new URL("../vendor/leaflet/leaflet.css", import.meta.url).href;
  const script = document.createElement("script");
  script.src = new URL("../vendor/leaflet/leaflet.js", import.meta.url).href;
  const add = element => new Promise((resolve, reject) => {
    element.onload = resolve;
    element.onerror = () => reject(new Error("Leaflet asset failed to load"));
    document.head.appendChild(element);
  });

  loading = Promise.all([add(css), globalThis.L || add(script)]).then(() => {
    if (!globalThis.L) throw new Error("Leaflet did not initialize");
    return globalThis.L;
  }).catch(error => {
    css.remove();
    script.remove();
    loading = null;
    throw error;
  });
  return loading;
}
