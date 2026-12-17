// Furniture candidates for hand labelling: every furniture-sized cluster of
// non-wall line work on a sample of harvested vector pages.
//
//   node tools/ml_candidates.mjs --dir bench/harvest/il --out bench/datasets/label_v1 [--pages 60] [--seed 7]
//
// One page per PDF, gold pages left out, a seeded shuffle for variety. Writes
// <out>/candidates.jsonl: { sha, page, cmPerUnit, cands: [{ id, x0, y0, x1,
// y1, room }] } with boxes in sheet units (PDF points, y down). Then
// tools/ml_grids.py renders numbered crop grids to label, and labels.json
// ({ id: class }) feeds tools/ml_labelled.mjs.
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { loadPdfjs } from "./pdfjs_node.mjs";
import { readPagePrimitives } from "../js/plan_recog/pdf_primitives.js";
import { recognizeVectorPlan } from "../js/plan_recog/vector_plan.js";
import { clusterItems, drawingItems, bboxOf } from "./plan_symbols_lib.mjs";
import { shuffled } from "./plan_gold.mjs";

/**
 * Furniture-sized clusters of line work inside the walls' outline that are
 * not part of a wall band (cm boxes). Unlike plan_symbols' pageSymbols this
 * needs no closed rooms, so it works on sheets whose rooms do not close.
 */
export function wallFreeClusters(prims, plan) {
  const k = plan.cmPerUnit;
  const walls = plan.walls.map((w) => ({ a: { x: w.a.x * k, y: w.a.y * k }, b: { x: w.b.x * k, y: w.b.y * k }, half: w.thickness / 2 + 3 }));
  if (!walls.length) return [];
  const box = bboxOf(walls.flatMap((w) => [w.a, w.b]));
  const near = (x, y, w) => {
    const dx = w.b.x - w.a.x, dy = w.b.y - w.a.y, L2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((x - w.a.x) * dx + (y - w.a.y) * dy) / L2));
    return Math.hypot(x - w.a.x - dx * t, y - w.a.y - dy * t) <= w.half;
  };
  const onWall = (x, y) => x < box.x0 - 30 || x > box.x1 + 30 || y < box.y0 - 30 || y > box.y1 + 30 || walls.some((w) => near(x, y, w));
  const items = drawingItems(prims, k, { onWall });
  const out = [];
  for (const group of clusterItems(items, 2)) {
    const b = bboxOf(group.flatMap((i) => items[i].pts));
    const long = Math.max(b.x1 - b.x0, b.y1 - b.y0), short = Math.min(b.x1 - b.x0, b.y1 - b.y0);
    if (long < 25 || long > 320 || short < 15) continue;
    out.push({ box: b, room: null });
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
  const dir = opts.dir || "bench/harvest/il", out = opts.out || "bench/datasets/label_v1";
  mkdirSync(out, { recursive: true });
  const gold = new Set(JSON.parse(readFileSync(join(dir, "gold.json"), "utf8")).map((g) => g.sha));
  const rows = readdirSync(join(dir, "triage")).filter((f) => /^triage-\d+\.jsonl$/.test(f))
    .flatMap((f) => readFileSync(join(dir, "triage", f), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)))
    .filter((r) => (r.status === "train" || r.status === "review") && r.cmPerUnit > 0 && !gold.has(r.sha));
  const perPdf = new Map();
  for (const r of rows) if (!perPdf.has(r.sha)) perPdf.set(r.sha, r);
  const pick = shuffled([...perPdf.values()], Number(opts.seed) || 7).slice(0, Number(opts.pages) || 60);
  const pdfjs = await loadPdfjs();
  const lines = [];
  let n = 0;
  for (const row of pick) {
    try {
      const doc = await pdfjs.getDocument({ data: new Uint8Array(readFileSync(join(dir, "files", row.sha + ".pdf"))), verbosity: 0 }).promise;
      const prims = await readPagePrimitives(await doc.getPage(row.page), pdfjs.OPS);
      await doc.destroy?.();
      const plan = recognizeVectorPlan(prims);
      const k = plan.cmPerUnit;
      const cands = wallFreeClusters(prims, plan).map((s) => ({
        id: "c" + String(++n).padStart(5, "0"),
        x0: +(s.box.x0 / k).toFixed(2), y0: +(s.box.y0 / k).toFixed(2), x1: +(s.box.x1 / k).toFixed(2), y1: +(s.box.y1 / k).toFixed(2), room: s.room,
      }));
      lines.push(JSON.stringify({ sha: row.sha, page: row.page, cmPerUnit: +k.toFixed(4), cands }));
      console.log(row.sha.slice(0, 8), cands.length);
    } catch (e) {
      console.error(row.sha.slice(0, 8), e.message);
    }
  }
  writeFileSync(join(out, "candidates.jsonl"), lines.join("\n") + "\n");
  console.log(lines.length, "pages", n, "candidates");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
