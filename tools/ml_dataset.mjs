// Auto-labelled training boxes for the in-browser symbol detector, from the
// harvested vector sales sheets (bench/harvest/il, never committed).
//
//   node tools/ml_dataset.mjs --dir bench/harvest/il --out bench/datasets/plans_v1 [--limit N]
//
// For every usable vector page (triage "train"/"review", gold pages left
// out) it writes one JSON line { sha, page, width, height, cmPerUnit, boxes:
// [{ cls, x0, y0, x1, y1 }] } with boxes in sheet units (PDF points, y down,
// the pdf.js viewport at scale 1). Sources:
//   - doors: every door swing on the sheet — a quarter arc whose radius is a
//     door leaf (55–120 cm) at the page's scale; the box is the swing's
//     quarter square. (The recognizer's own openings miss most doors on sales
//     sheets, so they are not used for labels.)
//   - with --furniture, furniture/fixture symbols labelled earlier
//     (symbols/instances_labelled.jsonl, boxes in plan cm at the triage
//     scale). Most furniture on a page is unlabelled, so this is off.
// tools/ml_render.py then renders the pages and cuts YOLO tiles.
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { loadPdfjs } from "./pdfjs_node.mjs";
import { readPagePrimitives } from "../js/plan_recog/pdf_primitives.js";
import { recognizeVectorPlan, collectSegments } from "../js/plan_recog/vector_plan.js";
import { windowBoxes } from "./ml_windows.mjs";

export const CLASSES = ["door", "window", "wardrobe", "washbasin", "toilet", "bathtub", "shower", "single_bed", "double_bed", "desk", "armchair", "washing_machine", "plant", "kitchen_sink", "hob", "dining_table", "sofa"];

function args(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith("--")) continue;
    out[argv[i].slice(2)] = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : true;
  }
  return out;
}

// openingBox lives with the browser-side window refinement now
export { openingBox } from "../js/plan_recog/window_refine.js";

function iou(a, b) {
  const ix = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)), iy = Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
  const inter = ix * iy, ua = (a.x1 - a.x0) * (a.y1 - a.y0) + (b.x1 - b.x0) * (b.y1 - b.y0) - inter;
  return ua > 0 ? inter / ua : 0;
}

/**
 * Door boxes (sheet units) from swing arcs: quarter arcs (70–110°) whose
 * radius is a door leaf at k cm per unit; the box spans the hinge and the
 * arc. An arc drawn twice counts once.
 */
export function doorBoxes(arcs, k) {
  const out = [];
  for (const a of arcs) {
    if (a.sweep < (70 * Math.PI) / 180 || a.sweep > (110 * Math.PI) / 180) continue;
    if (a.r * k < 55 || a.r * k > 120) continue;
    const pts = [a.center, a.start, a.end, a.mid];
    const b = { cls: "door", x0: Math.min(...pts.map((p) => p.x)), y0: Math.min(...pts.map((p) => p.y)), x1: Math.max(...pts.map((p) => p.x)), y1: Math.max(...pts.map((p) => p.y)) };
    if (!out.some((o) => iou(o, b) > 0.6)) out.push(b);
  }
  return out;
}

async function main() {
  const opts = args(process.argv.slice(2));
  const dir = opts.dir || "bench/harvest/il", out = opts.out || "bench/datasets/plans_v1";
  mkdirSync(out, { recursive: true });
  const gold = new Set(JSON.parse(readFileSync(join(dir, "gold.json"), "utf8")).map((g) => g.sha + ":" + g.page));
  const rows = readdirSync(join(dir, "triage")).filter((f) => /^triage-\d+\.jsonl$/.test(f))
    .flatMap((f) => readFileSync(join(dir, "triage", f), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)))
    .filter((r) => (r.status === "train" || r.status === "review") && r.cmPerUnit > 0 && !gold.has(r.sha + ":" + r.page));
  const symbols = new Map();
  const symFile = join(dir, "symbols", "instances_labelled.jsonl");
  if (existsSync(symFile)) {
    for (const l of readFileSync(symFile, "utf8").split("\n").filter(Boolean)) {
      const s = JSON.parse(l);
      const key = s.sha + ":" + s.page;
      // unlabelled or unknown shapes are erased from the image (they would
      // otherwise teach "background"); labels outside CLASSES (annotation,
      // shaft, stairs…) stay as plain drawing
      const kind = s.label && CLASSES.includes(s.label) ? "label" : !s.label || s.label === "unknown" ? "erase" : null;
      if (!kind) continue;
      if (!symbols.has(key)) symbols.set(key, []);
      symbols.get(key).push({ ...s, kind });
    }
  }
  // --symbol-pages: only the pages the symbol library covered (furniture
  // labels exist there and nowhere else)
  let covered = opts["symbol-pages"] ? rows.filter((r) => symbols.has(r.sha + ":" + r.page)) : rows;
  // --only <jsonl>: just the pages a jsonl of { sha, page } rows names (the
  // hand-labelled candidate pages)
  if (opts.only) {
    const keep = new Set(readFileSync(opts.only, "utf8").split("\n").filter(Boolean).map((l) => { const o = JSON.parse(l); return o.sha + ":" + o.page; }));
    covered = covered.filter((r) => keep.has(r.sha + ":" + r.page));
  }
  rows.splice(0, rows.length, ...covered);
  const limit = Number(opts.limit) || Infinity;
  const pdfjs = await loadPdfjs();
  const lines = [], counts = {};
  let done = 0;
  for (const row of rows.slice(0, limit)) {
    try {
      const doc = await pdfjs.getDocument({ data: new Uint8Array(readFileSync(join(dir, "files", row.sha + ".pdf"))), verbosity: 0 }).promise;
      const prims = await readPagePrimitives(await doc.getPage(row.page), pdfjs.OPS);
      await doc.destroy?.();
      const plan = recognizeVectorPlan(prims);
      const k = plan.cmPerUnit;
      const boxes = doorBoxes(collectSegments(prims).arcs, k);
      // --windows: the recognizer's windows (glazing in a wall gap)
      // --windows: the recognizer's windows that are surely windows (two or
      // more glazing lines in an outside wall, tools/ml_windows.mjs); the
      // other ones it found are painted out
      const erase = [];
      if (opts.windows) {
        const win = windowBoxes(plan);
        boxes.push(...win.boxes);
        erase.push(...win.erase);
      }
      // symbols are in cm at the triage scale
      for (const s of opts.furniture ? symbols.get(row.sha + ":" + row.page) || [] : []) {
        const b = { cls: s.label, x0: s.box.x0 / row.cmPerUnit, y0: s.box.y0 / row.cmPerUnit, x1: s.box.x1 / row.cmPerUnit, y1: s.box.y1 / row.cmPerUnit };
        if (s.kind === "erase") { erase.push(b); continue; }
        if ((b.cls === "door" || b.cls === "window") && boxes.some((o) => o.cls === b.cls && iou(o, b) > 0.2)) continue;
        boxes.push(b);
      }
      const r = (v) => +v.toFixed(2);
      const round = (b) => ({ cls: b.cls, x0: r(b.x0), y0: r(b.y0), x1: r(b.x1), y1: r(b.y1) });
      const kept = boxes.filter((b) => b.x1 - b.x0 > 1 && b.y1 - b.y0 > 1).map(round);
      // never erase over a labelled box
      const erased = erase.filter((e) => !kept.some((b) => iou(b, e) > 0.1)).map((e) => { const o = round(e); delete o.cls; return o; });
      for (const b of kept) counts[b.cls] = (counts[b.cls] || 0) + 1;
      lines.push(JSON.stringify({ sha: row.sha, page: row.page, width: prims.width, height: prims.height, cmPerUnit: +k.toFixed(4), crop: row.crop || null, boxes: kept, erase: erased }));
    } catch (e) {
      console.error(row.sha.slice(0, 8), e.message);
    }
    if (++done % 50 === 0) console.log(`${done}/${Math.min(rows.length, limit)} pages`);
  }
  writeFileSync(join(out, "pages.jsonl"), lines.join("\n") + "\n");
  writeFileSync(join(out, "classes.json"), JSON.stringify(CLASSES));
  console.log(`${lines.length} pages`, counts);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
