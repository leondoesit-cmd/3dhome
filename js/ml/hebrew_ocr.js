// Hebrew + Latin + digit OCR for plan images, in the browser: Rivok Labs'
// finetunes of PaddleOCR (Apache-2.0, github.com/RivoksLab/paddleocr-hebrew)
// — a DBNet word detector (word_det.onnx, 4.6 MB) and a PPLCNetV3 CTC word
// recognizer (word_rec.onnx, 7.4 MB) with a 120-character charset — served
// from models/hebocr/. Pre- and post-processing follow the project's
// validated pipeline (tools/ml_ocr_numbers.py is the Python twin):
//   detect: RGB, ImageNet mean/std, padded to a multiple of 32; probability
//           > 0.4; each blob's box grown by area × 1.3 / perimeter
//   read:   the crop in BGR order, height 48, width rounded up to 16 and
//           padded white, (x / 255 − 0.5) / 0.5; greedy CTC (blank = 0,
//           space last)
// Output lines match readBlueprintText's: { text, confidence (0–100),
// rotated, bbox: { x0, y0, x1, y1 } } in the input canvas's pixels.
import { createSession, loadOrt } from "./ort_runtime.js";

const MODELS = new URL("../../models/hebocr/", import.meta.url);
const MEAN = [0.485, 0.456, 0.406], STD = [0.229, 0.224, 0.225];

/**
 * Word boxes from a DBNet probability map (w × h, row-major): 4-connected
 * blobs above `thresh`, each box grown by d = area × unclip / perimeter (the
 * polygon offset DBNet's training shrank the text by), tiny blobs dropped.
 */
export function boxesFromProb(prob, w, h, { thresh = 0.4, unclip = 1.3, minArea = 3, minSide = 6 } = {}) {
  const seen = new Uint8Array(w * h), stack = new Int32Array(w * h), out = [];
  for (let start = 0; start < w * h; start++) {
    if (seen[start] || prob[start] <= thresh) continue;
    let top = 0, area = 0, x0 = w, y0 = h, x1 = -1, y1 = -1, edge = 0;
    stack[top++] = start; seen[start] = 1;
    while (top) {
      const i = stack[--top], x = i % w, y = (i - x) / w;
      area++;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) { edge++; continue; }
        const j = ny * w + nx;
        if (prob[j] <= thresh) { edge++; continue; }
        if (!seen[j]) { seen[j] = 1; stack[top++] = j; }
      }
    }
    if (area < minArea) continue;
    // the blob's outline length, as cv2.arcLength of its contour would give
    const perimeter = Math.max(edge, 2 * (x1 - x0 + y1 - y0 + 2));
    const d = (area * unclip) / perimeter;
    const box = { x0: Math.max(0, x0 - d), y0: Math.max(0, y0 - d), x1: Math.min(w, x1 + 1 + d), y1: Math.min(h, y1 + 1 + d) };
    if (box.x1 - box.x0 >= minSide && box.y1 - box.y0 >= minSide) out.push(box);
  }
  return out;
}

/** Greedy CTC over logits [T × C]: (text, mean confidence of kept steps). */
export function ctcDecode(logits, steps, classes, vocab) {
  let text = "", sum = 0, kept = 0, prev = -1;
  for (let t = 0; t < steps; t++) {
    let best = 0, bv = -Infinity;
    for (let c = 0; c < classes; c++) { const v = logits[t * classes + c]; if (v > bv) { bv = v; best = c; } }
    if (best !== prev && best !== 0 && best < vocab.length) { text += vocab[best]; sum += bv; kept++; }
    prev = best;
  }
  return { text, confidence: kept ? sum / kept : 0 };
}

/**
 * Words on one baseline into lines (as Tesseract returns them): same
 * orientation, vertical overlap over half the smaller height, horizontal gap
 * under the line height. Right-to-left order for Hebrew, left-to-right else.
 */
export function wordsToLines(words) {
  const lines = [];
  for (const w of [...words].sort((a, b) => a.bbox.x0 - b.bbox.x0)) {
    const h = w.bbox.y1 - w.bbox.y0;
    const line = lines.find((l) => l.rotated === w.rotated && Math.min(l.bbox.y1, w.bbox.y1) - Math.max(l.bbox.y0, w.bbox.y0) > 0.5 * Math.min(h, l.bbox.y1 - l.bbox.y0)
      && w.bbox.x0 - l.bbox.x1 < Math.max(h, l.bbox.y1 - l.bbox.y0));
    if (line) {
      line.words.push(w);
      line.bbox = { x0: Math.min(line.bbox.x0, w.bbox.x0), y0: Math.min(line.bbox.y0, w.bbox.y0), x1: Math.max(line.bbox.x1, w.bbox.x1), y1: Math.max(line.bbox.y1, w.bbox.y1) };
    } else lines.push({ rotated: w.rotated, bbox: { ...w.bbox }, words: [w] });
  }
  return lines.map((l) => {
    const rtl = l.words.some((w) => /[֐-׿]/.test(w.text));
    const words = l.words.sort((a, b) => (rtl ? b.bbox.x0 - a.bbox.x0 : a.bbox.x0 - b.bbox.x0));
    return { text: words.map((w) => w.text).join(" "), confidence: words.reduce((s, w) => s + w.confidence, 0) / words.length, rotated: l.rotated, bbox: l.bbox };
  });
}

const loaded = new Map();
/**
 * Sessions and vocabulary, loaded once per recognizer; rejects when the
 * models are not served. rec: "word_rec.onnx" (7.4 MB, PPLCNetV3) or
 * "server_rec.onnx" (the SVTRv2 CTC head, int8, 20 MB: better on Hebrew).
 */
export function loadHebrewOcr(rec = "word_rec.onnx", recDevice = "wasm") {
  const key = rec + "@" + recDevice;
  if (!loaded.has(key)) {
    loaded.set(key, (async () => {
      const ort = await loadOrt();
      const res = await fetch(new URL("charset.txt", MODELS));
      if (!res.ok) throw new Error("hebrew ocr models missing");
      const chars = (await res.text()).replace(/\r/g, "").split("\n");
      if (chars[chars.length - 1] === "") chars.pop();
      // the small detector runs everywhere; WebGPU gains little on it
      const [detS, recS] = await Promise.all([createSession(new URL("word_det.onnx", MODELS).href, "wasm"), createSession(new URL(rec, MODELS).href, recDevice)]);
      return { ort, det: detS, rec: recS, vocab: ["blank", ...chars, " "] };
    })().catch((e) => { loaded.delete(key); throw e; }));
  }
  return loaded.get(key);
}

async function detect(m, ctx, w, h) {
  const W = Math.ceil(w / 32) * 32, H = Math.ceil(h / 32) * 32;
  const rgba = ctx.getImageData(0, 0, w, h).data, plane = W * H;
  const x = new Float32Array(3 * plane);
  // the padding is black (zeros before normalising), as the reference pads
  for (let c = 0; c < 3; c++) x.fill(-MEAN[c] / STD[c], c * plane, (c + 1) * plane);
  for (let y = 0; y < h; y++) for (let i = 0; i < w; i++) {
    const s = (y * w + i) * 4, d = y * W + i;
    for (let c = 0; c < 3; c++) x[c * plane + d] = (rgba[s + c] / 255 - MEAN[c]) / STD[c];
  }
  const out = (await m.det.run({ [m.det.inputNames[0]]: new m.ort.Tensor("float32", x, [1, 3, H, W]) }))[m.det.outputNames[0]];
  const prob = new Float32Array(w * h);
  for (let y = 0; y < h; y++) prob.set(out.data.subarray(y * W, y * W + w), y * w);
  return boxesFromProb(prob, w, h);
}

async function read(m, canvas, box) {
  const bw = Math.max(1, Math.round(box.x1 - box.x0)), bh = Math.max(1, Math.round(box.y1 - box.y0));
  const want = Math.round((48 * bw) / bh), W = Math.max(32, Math.min(3200, Math.ceil(want / 16) * 16));
  const c = new OffscreenCanvas(W, 48), g = c.getContext("2d", { willReadFrequently: true });
  g.fillStyle = "#fff"; g.fillRect(0, 0, W, 48);
  g.drawImage(canvas, box.x0, box.y0, bw, bh, 0, 0, Math.max(1, Math.min(W, want)), 48);
  const rgba = g.getImageData(0, 0, W, 48).data, plane = W * 48, x = new Float32Array(3 * plane);
  // BGR channel order, as the models were trained on OpenCV crops
  for (let i = 0; i < plane; i++) for (let c = 0; c < 3; c++) x[c * plane + i] = (rgba[i * 4 + 2 - c] / 255 - 0.5) / 0.5;
  const o = (await m.rec.run({ [m.rec.inputNames[0]]: new m.ort.Tensor("float32", x, [1, 3, 48, W]) }))[m.rec.outputNames[0]];
  return ctcDecode(o.data, o.dims[1], o.dims[2], m.vocab);
}

async function readCanvas(m, canvas, rotated, { tile = 960, overlap = 160, minConfidence = 0.6, aborted } = {}) {
  const words = [], step = tile - overlap;
  for (let ty = 0; ty < Math.max(1, canvas.height - overlap); ty += step) {
    for (let tx = 0; tx < Math.max(1, canvas.width - overlap); tx += step) {
      if (aborted?.()) return words;
      const w = Math.min(tile, canvas.width - tx), h = Math.min(tile, canvas.height - ty);
      const t = new OffscreenCanvas(w, h), g = t.getContext("2d", { willReadFrequently: true });
      g.drawImage(canvas, tx, ty, w, h, 0, 0, w, h);
      for (const b of await detect(m, g, w, h)) {
        const { text, confidence } = await read(m, t, b);
        if (text.trim() && confidence >= minConfidence) words.push({ text: text.trim(), confidence: confidence * 100, rotated, bbox: { x0: tx + b.x0, y0: ty + b.y0, x1: tx + b.x1, y1: ty + b.y1 } });
      }
    }
  }
  // tiles overlap: keep the surer of two words at one spot
  const kept = [];
  for (const w of words.sort((a, b) => b.confidence - a.confidence)) {
    const cx = (w.bbox.x0 + w.bbox.x1) / 2, cy = (w.bbox.y0 + w.bbox.y1) / 2;
    if (!kept.some((k) => Math.abs((k.bbox.x0 + k.bbox.x1) / 2 - cx) < 8 && Math.abs((k.bbox.y0 + k.bbox.y1) / 2 - cy) < 8)) kept.push(w);
  }
  return kept;
}

/**
 * Text lines of a plan image (canvas or OffscreenCanvas): an upright pass and
 * a quarter-turned one for vertical text, lines in the canvas's pixels.
 */
export async function readPlanText(canvas, { aborted, rec, recDevice } = {}) {
  const m = await loadHebrewOcr(rec, recDevice);
  const upright = await readCanvas(m, canvas, false, { aborted });
  // turned a quarter clockwise: bottom-to-top text reads upright; (u, v) of
  // the turned image is (v, H − u) of the original
  const turned = new OffscreenCanvas(canvas.height, canvas.width), g = turned.getContext("2d");
  g.translate(canvas.height, 0); g.rotate(Math.PI / 2); g.drawImage(canvas, 0, 0);
  const H = canvas.height;
  const side = (await readCanvas(m, turned, true, { aborted })).map((w) => ({ ...w, bbox: { x0: w.bbox.y0, y0: H - w.bbox.x1, x1: w.bbox.y1, y1: H - w.bbox.x0 } }));
  return [...wordsToLines(upright), ...side.map((w) => ({ text: w.text, confidence: w.confidence, rotated: true, bbox: w.bbox }))];
}
