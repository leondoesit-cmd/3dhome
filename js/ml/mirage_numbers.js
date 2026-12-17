// Dimension numbers on a plan image read by Cactus Mirage (Apache-2.0,
// huggingface.co/Cactus-Compute/mirage; Latin script and digits only), in
// workers (js/ml/mirage_worker.js). On the gold sheets it finds 73% of the
// printed dimensions where the plan OCR finds 66%, and the two together 76%
// (blueprint_ocr.js mergeNumberLines). The image is read in 512 px tiles —
// the size Mirage works at — overlapping by 64 px; tiles with almost no ink
// are skipped. Cactus's WebAssembly engine is single-threaded, so the tiles
// are spread over a small pool of workers, each with its own engine and copy
// of the 22 MB weights. Returns lines like the plan OCR's: { text (digits),
// confidence (0–100), rotated: false, bbox } in the canvas's pixels. Rejects
// when models/mirage is not served.

const BASE = new URL("../../models/mirage/", import.meta.url).href;
let pool = null, nextId = 1;

/** How many engines to run: a quarter of the cores, 1 to 4 (the plan OCR needs the rest). */
export function poolSize(cores) {
  return Math.max(1, Math.min(4, Math.floor((cores || 4) / 4)));
}

function makeWorker() {
  const worker = new Worker(new URL("./mirage_worker.js", import.meta.url));
  const pending = new Map();
  worker.onmessage = (event) => {
    const { id, ok, result, error } = event.data;
    const p = pending.get(id);
    if (!p) return;
    pending.delete(id);
    ok ? p.resolve(result) : p.reject(new Error(error));
  };
  worker.onerror = (event) => {
    for (const p of pending.values()) p.reject(new Error(event.message || "mirage worker failed"));
    pending.clear();
  };
  const call = (message, transfer = []) => new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    worker.postMessage({ ...message, id }, transfer);
  });
  return { worker, call };
}

function load() {
  if (!pool) {
    const workers = Array.from({ length: poolSize(navigator.hardwareConcurrency) }, makeWorker);
    pool = Promise.all(workers.map((w) => w.call({ type: "load", base: BASE }))).then(() => workers).catch((error) => {
      for (const w of workers) w.worker.terminate();
      pool = null;
      throw error;
    });
  }
  return pool;
}

/** A dimension-like reading: 2–5 digits once the dashes and dots of "-289-" style labels are gone. */
export function numberText(text) {
  const digits = String(text || "").replace(/[^0-9]/g, "");
  return digits.length >= 2 && digits.length <= 5 ? digits : null;
}

/**
 * Whether an RGB tile carries enough ink to hold text: share of dark pixels
 * (luma under 160) at or above minShare. White margins and empty floor areas
 * are skipped.
 */
export function hasInk(rgb, minShare = 0.002) {
  const n = rgb.length / 3;
  let dark = 0;
  const need = Math.ceil(n * minShare);
  for (let i = 0; i < rgb.length; i += 3) {
    if (0.299 * rgb[i] + 0.587 * rgb[i + 1] + 0.114 * rgb[i + 2] < 160 && ++dark >= need) return true;
  }
  return false;
}

export async function readNumbers(canvas, { aborted, tile = 512, overlap = 64, minScore = 0.4 } = {}) {
  const workers = await load();
  const step = tile - overlap, jobs = [];
  const t = new OffscreenCanvas(tile, tile), g = t.getContext("2d", { willReadFrequently: true });
  for (let ty = 0; ty < Math.max(1, canvas.height - overlap); ty += step) {
    for (let tx = 0; tx < Math.max(1, canvas.width - overlap); tx += step) {
      // a partial tile at the edge is padded white, as the reference pads
      g.fillStyle = "#fff"; g.fillRect(0, 0, tile, tile);
      g.drawImage(canvas, tx, ty, tile, tile, 0, 0, tile, tile);
      const rgba = g.getImageData(0, 0, tile, tile).data, rgb = new Uint8Array(tile * tile * 3);
      for (let i = 0, j = 0; i < rgba.length; i += 4) { rgb[j++] = rgba[i]; rgb[j++] = rgba[i + 1]; rgb[j++] = rgba[i + 2]; }
      if (hasInk(rgb)) jobs.push({ tx, ty, rgb });
    }
  }
  const out = [];
  let next = 0;
  // each worker takes the next tile when it is free
  await Promise.all(workers.map(async (w) => {
    while (next < jobs.length && !aborted?.()) {
      const { tx, ty, rgb } = jobs[next++];
      const result = await w.call({ type: "describe", rgb, width: tile, height: tile, options: { sections: ["text"], fields: ["bbox", "score"] } }, [rgb.buffer]);
      for (const word of result.text || []) {
        const text = numberText(word.string);
        if (!text || word.score < minScore) continue;
        const [x0, y0, x1, y1] = word.bbox.map((v) => (v / 1000) * tile);
        out.push({ text, confidence: word.score * 100, rotated: false, bbox: { x0: tx + x0, y0: ty + y0, x1: tx + x1, y1: ty + y1 } });
      }
    }
  }));
  // tiles overlap: one reading per spot, the surer one
  const kept = [];
  for (const n of out.sort((a, b) => b.confidence - a.confidence)) {
    if (!kept.some((k) => Math.min(k.bbox.x1, n.bbox.x1) > Math.max(k.bbox.x0, n.bbox.x0) && Math.min(k.bbox.y1, n.bbox.y1) > Math.max(k.bbox.y0, n.bbox.y0))) kept.push(n);
  }
  return kept;
}
