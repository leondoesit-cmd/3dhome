// In-browser model runtime: ONNX Runtime Web from vendor/onnxruntime-web,
// on the GPU through WebGPU where the browser has it, on the CPU (WASM)
// otherwise. Models live under /models (downloaded on demand, not in git).
// Pure helpers (preprocess, decodeDetr) take plain arrays so Node tests can
// run them without a browser.

const ORT_DIR = new URL("../../vendor/onnxruntime-web/", import.meta.url).href;
let ortPromise = null;

/** The ONNX Runtime module, loaded once. */
export function loadOrt() {
  if (!ortPromise) {
    ortPromise = import(ORT_DIR + "ort.webgpu.min.mjs").then((ort) => {
      ort.env.wasm.wasmPaths = ORT_DIR;
      // threads need cross-origin isolation (SharedArrayBuffer): the relay
      // sends COOP/COEP (server/relay.mjs ISOLATION_HEADERS); a host without
      // them, or Safari, runs the CPU path single-threaded
      ort.env.wasm.numThreads = globalThis.crossOriginIsolated ? Math.min(8, Math.max(1, (navigator.hardwareConcurrency || 2) - 1)) : 1;
      return ort;
    });
  }
  return ortPromise;
}

/** Whether this browser can give WebGPU an adapter (not just expose the API). */
export async function hasWebGpu() {
  try {
    return !!(navigator.gpu && (await navigator.gpu.requestAdapter()));
  } catch {
    return false;
  }
}

/** An inference session for `url` on "webgpu" or "wasm". */
export async function createSession(url, device = "webgpu") {
  const ort = await loadOrt();
  return ort.InferenceSession.create(url, { executionProviders: [device], graphOptimizationLevel: "all" });
}

/**
 * RGBA pixels (width × height) → a planar float tensor [1, 3, size, size]:
 * stretched to the square input, scaled to 0–1, and normalized with
 * mean/std when given (DETR family); YOLO takes plain 0–1.
 */
export function preprocess(rgba, width, height, size, { mean = null, std = null } = {}) {
  const out = new Float32Array(3 * size * size);
  const plane = size * size;
  for (let y = 0; y < size; y++) {
    const sy = Math.min(height - 1, Math.floor(((y + 0.5) * height) / size));
    for (let x = 0; x < size; x++) {
      const sx = Math.min(width - 1, Math.floor(((x + 0.5) * width) / size));
      const i = (sy * width + sx) * 4, o = y * size + x;
      for (let c = 0; c < 3; c++) {
        let v = rgba[i + c] / 255;
        if (mean) v = (v - mean[c]) / std[c];
        out[c * plane + o] = v;
      }
    }
  }
  return out;
}

/**
 * Detections from an Ultralytics end-to-end (NMS-free) export: rows of
 * [x0, y0, x1, y1, score, class] in input pixels. Same result shape as
 * decodeDetr, boxes normalized to 0–1 by the input size.
 */
export function decodeYoloE2E(rows, count, size, threshold = 0.3) {
  const found = [];
  for (let i = 0; i < count; i++) {
    const o = i * 6, score = rows[o + 4];
    if (score < threshold) continue;
    found.push({ label: Math.round(rows[o + 5]), score, box: [rows[o] / size, rows[o + 1] / size, rows[o + 2] / size, rows[o + 3] / size] });
  }
  return found.sort((a, b) => b.score - a.score);
}

/**
 * Detections from a classic Ultralytics export: output [1, 4 + C, N],
 * channel-major — cx, cy, w, h (input pixels), then one score per class —
 * thinned by non-maximum suppression. Same result shape as decodeDetr.
 */
export function decodeYoloRaw(data, channels, anchors, size, threshold = 0.3, iouMax = 0.5) {
  const found = [];
  for (let i = 0; i < anchors; i++) {
    let score = -Infinity, label = 0;
    for (let c = 4; c < channels; c++) {
      const v = data[c * anchors + i];
      if (v > score) { score = v; label = c - 4; }
    }
    if (score < threshold) continue;
    const cx = data[i], cy = data[anchors + i], w = data[2 * anchors + i], h = data[3 * anchors + i];
    found.push({ label, score, box: [(cx - w / 2) / size, (cy - h / 2) / size, (cx + w / 2) / size, (cy + h / 2) / size] });
  }
  return nms(found, iouMax);
}

/** Non-maximum suppression over [{ score, box: [x0, y0, x1, y1] }], best first. */
export function nms(found, iouMax = 0.5) {
  const iou = (a, b) => {
    const ix = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])), iy = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
    const u = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - ix * iy;
    return u > 0 ? (ix * iy) / u : 0;
  };
  const kept = [];
  for (const f of found.sort((a, b) => b.score - a.score)) if (!kept.some((g) => g.label === f.label && iou(g.box, f.box) > iouMax)) kept.push(f);
  return kept;
}

/** float32 values as IEEE half-precision bits (for fp16 model inputs). */
export function toFloat16(values) {
  const out = new Uint16Array(values.length), f = new Float32Array(1), u = new Uint32Array(f.buffer);
  for (let i = 0; i < values.length; i++) {
    f[0] = values[i];
    const x = u[0], sign = (x >>> 16) & 0x8000, exp = ((x >>> 23) & 0xff) - 127 + 15, mant = x & 0x7fffff;
    if (exp <= 0) out[i] = sign | (exp < -10 ? 0 : (mant | 0x800000) >> (14 - exp));
    else if (exp >= 31) out[i] = sign | 0x7c00;
    else out[i] = sign | (exp << 10) | (mant >> 13);
  }
  return out;
}

/**
 * Detections from DETR-style outputs: logits [N, C] (sigmoid scores) and
 * boxes [N, 4] as normalized cx, cy, w, h. Returns [{ label, score, box:
 * [x0, y0, x1, y1] in 0–1 }] above `threshold`, best first.
 */
export function decodeDetr(logits, boxes, numQueries, numClasses, threshold = 0.3) {
  const found = [];
  for (let q = 0; q < numQueries; q++) {
    let best = -Infinity, label = -1;
    for (let c = 0; c < numClasses; c++) {
      const v = logits[q * numClasses + c];
      if (v > best) { best = v; label = c; }
    }
    const score = 1 / (1 + Math.exp(-best));
    if (score < threshold) continue;
    const [cx, cy, w, h] = [0, 1, 2, 3].map((k) => boxes[q * 4 + k]);
    found.push({ label, score, box: [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2] });
  }
  return found.sort((a, b) => b.score - a.score);
}
