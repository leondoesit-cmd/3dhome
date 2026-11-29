// High-recall window candidates for labelling by eye.
//
//   node tools/ml_window_cands.mjs --only bench/datasets/label_v1/candidates.jsonl
//        [--pred bench/out/ml_predict/v2_windows/detections.jsonl] --out bench/datasets/win_v1 [--first 10000]
//
// Every opening the vector recognizer finds (window, passage or door, any
// number of glazing lines, any wall) plus the detector's window guesses
// (--pred, tools/ml_predict.py at a low threshold), merged where they
// overlap. Writes <out>/candidates.jsonl in tools/ml_candidates.mjs's format
// ({ sha, page, cmPerUnit, cands: [{ id, x0, y0, x1, y1, src }] }, sheet
// units) for tools/ml_grids.py; labels go in <out>/labels.txt.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { loadPdfjs } from "./pdfjs_node.mjs";
import { readPagePrimitives } from "../js/plan_recog/pdf_primitives.js";
import { recognizeVectorPlan } from "../js/plan_recog/vector_plan.js";
import { openingBox } from "./ml_dataset.mjs";
import { onOutsideWall } from "./ml_windows.mjs";

function iou(a, b) {
  const ix = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)), iy = Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
  const inter = ix * iy, ua = (a.x1 - a.x0) * (a.y1 - a.y0) + (b.x1 - b.x0) * (b.y1 - b.y0) - inter;
  return ua > 0 ? inter / ua : 0;
}

/** Window-shaped boxes (wall band only, no door leaf) of every recognized opening. */
export function openingCandidates(plan) {
  const k = plan.cmPerUnit, out = [];
  for (const op of plan.openings) {
    // the wall band of the gap, whatever the recognizer called it
    const b = openingBox({ ...op, type: "window" }, plan.walls, k);
    if (!b) continue;
    const outside = onOutsideWall(op, plan.walls, k);
    out.push({ x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, src: `${op.type}:${op.glazing || 0}${outside ? ":out" : ""}` });
  }
  return out;
}

function args(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith("--")) continue;
    out[argv[i].slice(2)] = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : true;
  }
  return out;
}

async function main() {
  const opts = args(process.argv.slice(2));
  const files = opts.files || "bench/harvest/il/files", out = opts.out || "bench/datasets/win_v1";
  mkdirSync(out, { recursive: true });
  const pages = readFileSync(opts.only, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const pred = new Map();
  if (opts.pred && existsSync(opts.pred)) {
    for (const l of readFileSync(opts.pred, "utf8").split("\n").filter(Boolean)) {
      const p = JSON.parse(l);
      pred.set(p.sha + ":" + p.page, p.boxes.filter((b) => b.cls === "window"));
    }
  }
  const pdfjs = await loadPdfjs();
  const lines = [];
  // --first N: ids start after N, so a second set never reuses the first's ids
  let n = Number(opts.first) || 0;
  for (const row of pages) {
    const doc = await pdfjs.getDocument({ data: new Uint8Array(readFileSync(join(files, row.sha + ".pdf"))), verbosity: 0 }).promise;
    const prims = await readPagePrimitives(await doc.getPage(row.page), pdfjs.OPS);
    await doc.destroy?.();
    const plan = recognizeVectorPlan(prims);
    const cands = openingCandidates(plan);
    for (const d of pred.get(row.sha + ":" + row.page) || []) {
      const hit = cands.find((c) => iou(c, d) > 0.3);
      if (hit) hit.src += ` m${d.score.toFixed(2)}`;
      else cands.push({ x0: d.x0, y0: d.y0, x1: d.x1, y1: d.y1, src: `model m${d.score.toFixed(2)}` });
    }
    const r = (v) => +v.toFixed(2);
    lines.push(JSON.stringify({ sha: row.sha, page: row.page, cmPerUnit: +plan.cmPerUnit.toFixed(4),
      cands: cands.map((c) => ({ id: "w" + String(++n).padStart(5, "0"), x0: r(c.x0), y0: r(c.y0), x1: r(c.x1), y1: r(c.y1), src: c.src })) }));
    console.log(row.sha.slice(0, 8), cands.length);
  }
  writeFileSync(join(out, "candidates.jsonl"), lines.join("\n") + "\n");
  console.log(lines.length, "pages", n, "candidates");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
