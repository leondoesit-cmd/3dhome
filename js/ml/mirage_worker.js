/* Cactus Mirage (models/mirage: cactus.js + cactus.wasm, Cactus's own
   WebAssembly engine, and mirage.cact, 22 MB) in a classic worker: the engine
   is single-threaded and one 512 px tile takes seconds, so it must not run on
   the page's thread. js/ml/mirage_numbers.js drives it.
   Messages in:  { id, type: "load", base }
                 { id, type: "describe", rgb (Uint8Array), width, height, options }
   Messages out: { id, ok: true, result } or { id, ok: false, error } */
let engine = null;

function cString(M, text) {
  const bytes = new TextEncoder().encode(text);
  const p = M._malloc(bytes.length + 1);
  M.HEAPU8.set(bytes, p);
  M.HEAPU8[p + bytes.length] = 0;
  return p;
}

function readString(M, p) {
  let end = p;
  while (M.HEAPU8[end]) end++;
  return new TextDecoder().decode(M.HEAPU8.subarray(p, end));
}

async function load(base) {
  if (engine) return engine;
  // cactus.js is a classic script that defines self.createCactus
  self.importScripts(base + "cactus.js");
  // in a worker this build looks for cactus.wasm beside the worker script and
  // never asks locateFile, so the engine bytes are handed over directly
  const wasmBinary = await (await fetch(base + "cactus.wasm")).arrayBuffer();
  const M = await self.createCactus({ wasmBinary, locateFile: (file) => base + file });
  const weights = new Uint8Array(await (await fetch(base + "mirage.cact")).arrayBuffer());
  const p = M._malloc(weights.length);
  M.HEAPU8.set(weights, p);
  let code;
  try { code = M._cactus_load(p, weights.length); } catch { code = M._cactus_load(p, BigInt(weights.length)); }
  if (code < 0) throw new Error("mirage load: " + readString(M, M._cactus_last_error()));
  const cap = 4 << 20;
  engine = { M, out: M._malloc(cap), cap };
  return engine;
}

function describe({ rgb, width, height, options }) {
  const { M, out, cap } = engine;
  const image = M._malloc(rgb.length);
  M.HEAPU8.set(rgb, image);
  const opts = cString(M, JSON.stringify(options || {}));
  try {
    const code = M._cactus_describe(image, width, height, opts, 0, 0, out, cap);
    if (code < 0) throw new Error("mirage describe: " + readString(M, M._cactus_last_error()));
    return JSON.parse(readString(M, out));
  } finally {
    M._free(image);
    M._free(opts);
  }
}

self.onmessage = async (event) => {
  const msg = event.data;
  try {
    if (msg.type === "load") { await load(msg.base); self.postMessage({ id: msg.id, ok: true }); return; }
    if (!engine) throw new Error("mirage not loaded");
    self.postMessage({ id: msg.id, ok: true, result: describe(msg) });
  } catch (error) {
    self.postMessage({ id: msg.id, ok: false, error: String((error && error.message) || error) });
  }
};
