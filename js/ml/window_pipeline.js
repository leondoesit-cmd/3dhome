// Windows of a vector PDF plan, decided in the browser by two small models:
// the window detector (models/label_v4, YOLO26n tiles at 0.35 px per plan
// cm) proposes windows the recognizer did not find as wall gaps, and the
// wall-gap classifier (models/gaps_v2) votes window / not-window on every
// gap and proposal (js/plan_recog/window_refine.js applies the votes).
// Without the models (folder missing, no WebGPU and no WASM) the plan keeps
// the recognizer's own windows and a warning says so.
import { createSession, loadOrt, preprocess, decodeYoloRaw, nms, toFloat16, hasWebGpu } from "./ort_runtime.js";
import { classifyGaps } from "./gap_classifier.js";
import { windowCandidates, applyWindowVotes } from "../plan_recog/window_refine.js";
import { fixtureScale, shouldRescale } from "../plan_recog/fixture_scale.js";

const MODELS = new URL("../../models/", import.meta.url);
// minScore: below 0.2 the detector's proposals cost more precision than the
// recall they add, even after the classifier (held-out sweep, 2026-11-29)
const DETECTOR = { name: "label_v4", file: "model_fp16.onnx", pxPerCm: 0.35, tile: 640, minScore: 0.2 };
const CLASSIFIER = { name: "gaps_v2", file: "model.onnx" };
const sessions = new Map();

async function session(name, file, device) {
  const key = name + "/" + file + "@" + device;
  if (!sessions.has(key)) sessions.set(key, createSession(new URL(name + "/" + file, MODELS).href, device).catch((e) => { sessions.delete(key); throw e; }));
  return sessions.get(key);
}

const halfToFloat = (h) => {
  const s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 0x1f, m = h & 0x3ff;
  return e === 0 ? s * m * 2 ** -24 : e === 31 ? s * Infinity : s * (1 + m / 1024) * 2 ** (e - 15);
};

/** The page drawn at `scale` px per sheet unit: { rgba, width, height, scale, canvas }. */
export async function renderPage(page, scale) {
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(viewport.width); canvas.height = Math.round(viewport.height);
  const g = canvas.getContext("2d", { willReadFrequently: true });
  g.fillStyle = "#fff"; g.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: g, viewport }).promise;
  return { canvas, rgba: g.getImageData(0, 0, canvas.width, canvas.height).data, width: canvas.width, height: canvas.height, scale };
}

/** Tile origins covering w × h with 20% overlap (tools/ml_render.py tiles). */
export function tileOrigins(w, h, size) {
  const step = Math.round(size * 0.8), xs = [], ys = [];
  for (let x = 0; x <= Math.max(0, w - size); x += step) xs.push(x);
  for (let y = 0; y <= Math.max(0, h - size); y += step) ys.push(y);
  if (xs[xs.length - 1] + size < w) xs.push(w - size);
  if (ys[ys.length - 1] + size < h) ys.push(h - size);
  return ys.flatMap((y) => xs.map((x) => [Math.max(0, x), Math.max(0, y)]));
}

// every symbol the detector finds (windows and fixtures), boxes in sheet units
async function detectSymbols(ort, page, cmPerUnit, device, config) {
  const s = await session(DETECTOR.name, DETECTOR.file, device);
  const view = await renderPage(page, Math.min(6, Math.max(0.75, DETECTOR.pxPerCm * cmPerUnit)));
  const T = DETECTOR.tile, tile = document.createElement("canvas");
  tile.width = tile.height = T;
  const tg = tile.getContext("2d", { willReadFrequently: true });
  let found = [];
  for (const [tx, ty] of tileOrigins(view.width, view.height, T)) {
    tg.fillStyle = "#fff"; tg.fillRect(0, 0, T, T);
    tg.drawImage(view.canvas, tx, ty, T, T, 0, 0, T, T);
    const input = preprocess(tg.getImageData(0, 0, T, T).data, T, T, T);
    const tensor = /fp16/.test(DETECTOR.file) ? new ort.Tensor("float16", toFloat16(input), [1, 3, T, T]) : new ort.Tensor("float32", input, [1, 3, T, T]);
    const o = (await s.run({ [s.inputNames[0]]: tensor }))[s.outputNames[0]];
    const data = o.data instanceof Uint16Array ? Float32Array.from(o.data, halfToFloat) : o.data;
    for (const f of decodeYoloRaw(data, o.dims[1], o.dims[2], T, DETECTOR.minScore)) {
      found.push({ ...f, cls: config.id2label[String(f.label)], box: [tx + f.box[0] * T, ty + f.box[1] * T, tx + f.box[2] * T, ty + f.box[3] * T] });
    }
  }
  found = nms(found, 0.5);
  return found.map((f) => ({ cls: f.cls, x0: f.box[0] / view.scale, y0: f.box[1] / view.scale, x1: f.box[2] / view.scale, y1: f.box[3] / view.scale, score: f.score }));
}

/**
 * plan: recognizeVectorPlan of `page` (a pdf.js page). Returns { plan,
 * windows, added, rescaled, warning }: the plan with classifier-decided
 * windows, or the input plan and a warning when the models cannot run.
 * rescale(k), when given, reads the page again at a forced scale: the
 * detected fixtures are a second opinion on a weak scale
 * (js/plan_recog/fixture_scale.js), and rescaled says it was taken.
 */
export async function refinePlanWindows(plan, page, { onProgress, rescale } = {}) {
  if (!plan.walls.length) return { plan, windows: 0, added: 0, warning: null };
  try {
    const ort = await loadOrt();
    const device = (await hasWebGpu()) ? "webgpu" : "wasm";
    const [detConfig, clsConfig] = await Promise.all([DETECTOR.name, CLASSIFIER.name].map(async (n) => {
      const r = await fetch(new URL(n + "/config.json", MODELS));
      if (!r.ok) throw new Error("model " + n + " missing");
      return r.json();
    }));
    onProgress?.("detect");
    let symbols = [];
    // the detector only adds proposals; a failure there still leaves the gaps
    try { symbols = await detectSymbols(ort, page, plan.cmPerUnit, device, detConfig); } catch (e) { console.warn("window detector", e); }
    // boxes are in sheet units, so they stay valid at a corrected scale
    let rescaled = false;
    const est = fixtureScale(symbols);
    if (rescale && shouldRescale({ cmPerUnit: plan.cmPerUnit, source: plan.scale?.source }, est)) {
      const again = rescale(est.cmPerUnit);
      if (again?.walls?.length) {
        plan = { ...again, scale: { ...again.scale, source: "fixtures", support: est.support, was: plan.scale } };
        rescaled = true;
      }
    }
    const candidates = windowCandidates(plan, symbols.filter((b) => b.cls === "window"));
    onProgress?.("classify");
    const view = await renderPage(page, Math.min(6, Math.max(0.75, clsConfig.crop.pxPerCm * plan.cmPerUnit)));
    const cls = await session(CLASSIFIER.name, CLASSIFIER.file, device);
    const scores = await classifyGaps(ort, cls, clsConfig, view, candidates, plan.cmPerUnit);
    const res = applyWindowVotes(plan, candidates, scores);
    return { plan: res.plan, windows: res.windows, added: res.added, rescaled, warning: null };
  } catch (e) {
    console.warn("window models", e);
    return { plan, windows: plan.openings.filter((o) => o.type === "window").length, added: 0, rescaled: false, warning: "window-models" };
  }
}
