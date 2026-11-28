// K2 naming corpus: how persistent face/edge references survive upstream
// edits. Each case builds a body, picks references from its exact topology,
// adds a finishing feature that uses them, then replays upstream edits and
// classifies every reference as exact, rebound (by geometry, a warning),
// missing or ambiguous, and whether the downstream feature still built.
// `node tools/naming_corpus.mjs` prints the scoreboard;
// tests/naming_corpus.test.mjs holds the recorded baseline (improve-only).
import { regenerateFeatures, releaseRegeneration } from "../js/cad_feature_tree.js";
import { compileKernelFeatureTree } from "../js/core/kernel_feature_adapter.js";
import { createFeatureDefinition, createPartDocument, recordSketchInHistory } from "../js/core/parametric_document.js";
import { pathToFileURL } from "node:url";

const reference = (entry) => ({ type: "topology-reference", kind: entry.kind, ownerFeatureId: entry.ownerFeatureId,
  persistentId: entry.persistentId, descriptor: structuredClone(entry.descriptor), signature: entry.signature });

async function run(features) {
  // a canonical document (sketches + editor features) is compiled first, as
  // the worker does; kernel-level features (box, union…) go straight in
  let request = { features: structuredClone(features) };
  if (!Array.isArray(features)) {
    const compiled = compileKernelFeatureTree(structuredClone(features));
    if (!compiled.ok) return { ok: false, issues: compiled.issues, release() {} };
    request = { ...compiled.document, features: compiled.features };
  }
  const r = await regenerateFeatures(request);
  return { ok: r.ok !== false, issues: r.issues || [], results: r.results, release() { releaseRegeneration(r); } };
}

const box = (id, p) => ({ id, type: "box", params: p, inputs: [] });
const verticalEdges = (topology) => topology.filter((e) => e.kind === "edge" && Math.abs(e.descriptor?.axis?.y || 0) > 0.99);
const topEdges = (topology, y) => topology.filter((e) => e.kind === "edge" && e.descriptor?.curve === "line"
  && Math.abs((e.descriptor?.origin?.y ?? NaN) - y) < 1e-6 && Math.abs(e.descriptor?.axis?.y || 0) < 1e-6);

export const CASES = [
  { id: "fillet-vertical-edges", base: [box("a", { w: 4, h: 4, d: 4 })], head: "a", pick: (t) => verticalEdges(t),
    finish: (refs) => ({ id: "f", type: "fillet", inputs: ["a"], references: { features: ["a"], topology: refs }, params: { radius: 0.5 } }),
    edits: {
      "taller": (fs) => { fs[0].params.h = 6; },
      "wider": (fs) => { fs[0].params.w = 8; },
      "corner-notch": (fs) => { fs.splice(1, 0, box("n", { x: 3, y: 3, z: 3, w: 2, h: 2, d: 2 }), { id: "cut", type: "subtract", params: {}, inputs: ["a", "n"] }); fs.at(-1).inputs = ["cut"]; },
      "boss-on-top": (fs) => { fs.splice(1, 0, box("b", { x: 1, y: 4, z: 1, w: 2, h: 2, d: 2 }), { id: "u", type: "union", params: {}, inputs: ["a", "b"] }); fs.at(-1).inputs = ["u"]; },
    } },
  { id: "chamfer-top-edges", base: [box("a", { w: 4, h: 4, d: 4 })], head: "a", pick: (t) => topEdges(t, 4),
    finish: (refs) => ({ id: "c", type: "chamfer", inputs: ["a"], references: { features: ["a"], topology: refs }, params: { distance: 0.3 } }),
    edits: {
      "taller": (fs) => { fs[0].params.h = 6; },
      "wider": (fs) => { fs[0].params.w = 8; },
      "boss-on-top": (fs) => { fs.splice(1, 0, box("b", { x: 1, y: 4, z: 1, w: 2, h: 2, d: 2 }), { id: "u", type: "union", params: {}, inputs: ["a", "b"] }); fs.at(-1).inputs = ["u"]; },
      "pocket-in-top": (fs) => { fs.splice(1, 0, box("p", { x: 1, y: 3, z: 1, w: 2, h: 2, d: 2 }), { id: "cut", type: "subtract", params: {}, inputs: ["a", "p"] }); fs.at(-1).inputs = ["cut"]; },
    } },
];

/* Canonical plate: a W x 12 rectangle on Top extruded T, so its edges carry
   generated names. Edits change it upstream of the finishing feature. */
function plateDoc({ w = 20, t = 4 } = {}) {
  const doc = createPartDocument({ name: "Naming plate", metadata: { authoringSystem: "parametric-v1" } });
  recordSketchInHistory(doc, { id: "plateSketch", name: "Plate", plane: "top", offset: 0,
    points: [{ id: 1, x: 0, y: 0 }, { id: 2, x: w, y: 0 }, { id: 3, x: w, y: 12 }, { id: 4, x: 0, y: 12 }],
    entities: [{ id: 5, type: "line", a: 1, b: 2 }, { id: 6, type: "line", a: 2, b: 3 }, { id: 7, type: "line", a: 3, b: 4 }, { id: 8, type: "line", a: 4, b: 1 }], constraints: [] });
  createFeatureDefinition(doc, "extrude", { id: "plate", name: "Plate", references: { sketches: ["plateSketch"] }, params: { sketchId: "plateSketch", profileEntityIds: [5, 6, 7, 8], depth: t } });
  return doc;
}
function circleSketch(doc, id, x, y, r) {
  recordSketchInHistory(doc, { id, name: id, plane: "top", offset: 0, points: [{ id: 1, x, y }], entities: [{ id: 2, type: "circle", c: 1, r }], constraints: [] });
}
const holeThrough = (doc, input) => { circleSketch(doc, "holeSketch", 10, 6, 1.5);
  return [createFeatureDefinition(doc, "extrudeCut", { id: "hole", name: "Hole", inputs: [input], references: { sketches: ["holeSketch"], features: [input] }, params: { sketchId: "holeSketch", profileEntityIds: [2] } })]; };
const bossOnTop = (doc, input) => { circleSketch(doc, "bossSketch", 10, 6, 2);
  return [createFeatureDefinition(doc, "extrude", { id: "boss", name: "Boss", inputs: [input], references: { sketches: ["bossSketch"], features: [input] }, params: { sketchId: "bossSketch", profileEntityIds: [2], depth: 3, operation: "add" } })]; };

/* The plate's sketch with its far corner cut (one more profile segment), which
   renumbers the extrusion's generated side edges. */
const cornerCut = (doc) => {
  const sk = doc.sketches.find((x) => x.id === "plateSketch");
  sk.points = [{ id: 1, x: 0, y: 0 }, { id: 2, x: 20, y: 0 }, { id: 9, x: 20, y: 9 }, { id: 3, x: 17, y: 12 }, { id: 4, x: 0, y: 12 }];
  sk.entities = [{ id: 5, type: "line", a: 1, b: 2 }, { id: 6, type: "line", a: 2, b: 9 }, { id: 10, type: "line", a: 9, b: 3 }, { id: 7, type: "line", a: 3, b: 4 }, { id: 8, type: "line", a: 4, b: 1 }];
  doc.features.find((f) => f.id === "plate").params.profileEntityIds = [5, 6, 10, 7, 8];
};
/* A slot through the plate across its y=0 side, splitting that side's edges. */
const slotAcross = (doc, input) => {
  recordSketchInHistory(doc, { id: "slotSketch", name: "Slot", plane: "top", offset: 0,
    points: [{ id: 1, x: 8, y: -1 }, { id: 2, x: 12, y: -1 }, { id: 3, x: 12, y: 3 }, { id: 4, x: 8, y: 3 }],
    entities: [{ id: 5, type: "line", a: 1, b: 2 }, { id: 6, type: "line", a: 2, b: 3 }, { id: 7, type: "line", a: 3, b: 4 }, { id: 8, type: "line", a: 4, b: 1 }], constraints: [] });
  return [createFeatureDefinition(doc, "extrudeCut", { id: "slot", name: "Slot", inputs: [input], references: { sketches: ["slotSketch"], features: [input] }, params: { sketchId: "slotSketch", profileEntityIds: [5, 6, 7, 8] } })];
};
const plateTopOuter = (t) => {
  const top = Math.max(...t.filter((e) => e.kind === "edge" && e.descriptor?.origin).map((e) => e.descriptor.origin.y));
  return t.filter((e) => e.kind === "edge" && e.descriptor?.curve === "line" && Math.abs(e.descriptor.origin.y - top) < 1e-6);
};

const plateVertical = (t) => t.filter((e) => e.kind === "edge" && e.descriptor?.curve === "line" && Math.abs(e.descriptor?.axis?.y || 0) > 0.99);

CASES.push(
  { id: "plate-fillet-vertical", canonical: true, base: () => plateDoc(), head: "plate", pick: plateVertical,
    finish: (doc, refs, input) => createFeatureDefinition(doc, "fillet", { id: "round", name: "Round", inputs: [input], references: { features: [input], topology: refs }, params: { radius: 0.5 } }),
    edits: {
      thicker: { apply: (doc) => { doc.features.find((f) => f.id === "plate").params.depth = 6; }, map: (p) => p },
      wider: { apply: (doc) => { const sk = doc.sketches.find((x) => x.id === "plateSketch"); sk.points[1].x = 30; sk.points[2].x = 30; }, map: (p) => ({ ...p, x: p.x > 10 ? p.x + 10 : p.x }) },
      "hole-before": { apply: (doc) => holeThrough(doc, "plate").at(-1).id, map: (p) => p },
      "boss-before": { apply: (doc) => bossOnTop(doc, "plate").at(-1).id, map: (p) => p },
      "corner-cut": { apply: (doc) => { cornerCut(doc); }, map: (p) => p },
      "slot-before": { apply: (doc) => slotAcross(doc, "plate").at(-1).id, map: (p) => p },
    } },
  { id: "plate-chamfer-top", canonical: true, base: () => plateDoc(), head: "plate", pick: plateTopOuter,
    finish: (doc, refs, input) => createFeatureDefinition(doc, "chamfer", { id: "bevel", name: "Bevel", inputs: [input], references: { features: [input], topology: refs }, params: { distance: 0.4 } }),
    edits: {
      thicker: { apply: (doc) => { doc.features.find((f) => f.id === "plate").params.depth = 6; }, map: (p) => ({ ...p, y: p.y + 2 }) },
      wider: { apply: (doc) => { const sk = doc.sketches.find((x) => x.id === "plateSketch"); sk.points[1].x = 30; sk.points[2].x = 30; }, map: (p) => ({ ...p, x: p.x > 15 ? p.x + 10 : p.x }) },
      "boss-before": { apply: (doc) => bossOnTop(doc, "plate").at(-1).id, map: (p) => p },
      "corner-cut": { apply: (doc) => { cornerCut(doc); }, map: (p) => p },
      "slot-before": { apply: (doc) => slotAcross(doc, "plate").at(-1).id, map: (p) => p },
    } },
);

/* A slot through the hole leaves separate arcs. A notch into it leaves one
   continuous arc, represented by two edges on opposite sides of the seam. */
const slotThroughHole = (doc, input, far = 9) => {
  recordSketchInHistory(doc, { id: "rimSlotSketch", name: "Rim slot", plane: "top", offset: 0,
    points: [{ id: 1, x: 9.5, y: -1 }, { id: 2, x: 10.5, y: -1 }, { id: 3, x: 10.5, y: far }, { id: 4, x: 9.5, y: far }],
    entities: [{ id: 5, type: "line", a: 1, b: 2 }, { id: 6, type: "line", a: 2, b: 3 }, { id: 7, type: "line", a: 3, b: 4 }, { id: 8, type: "line", a: 4, b: 1 }], constraints: [] });
  return [createFeatureDefinition(doc, "extrudeCut", { id: "rimSlot", name: "Rim slot", inputs: [input], references: { sketches: ["rimSlotSketch"], features: [input] }, params: { sketchId: "rimSlotSketch", profileEntityIds: [5, 6, 7, 8] } })];
};
const plateWithHole = () => { const doc = plateDoc(); holeThrough(doc, "plate"); return doc; };
const topCircles = (t) => {
  const top = Math.max(...t.filter((e) => e.kind === "edge" && e.descriptor?.origin).map((e) => e.descriptor.origin.y));
  return t.filter((e) => e.kind === "edge" && e.descriptor?.curve === "circle" && Math.abs(e.descriptor.origin.y - top) < 1e-6);
};

CASES.push(
  { id: "plate-chamfer-hole-rim", canonical: true, base: plateWithHole, head: "hole", pick: topCircles,
    finish: (doc, refs, input) => createFeatureDefinition(doc, "chamfer", { id: "rimBevel", name: "Rim bevel", inputs: [input], references: { features: [input], topology: refs }, params: { distance: 0.3 } }),
    edits: {
      thicker: { apply: (doc) => { doc.features.find((f) => f.id === "plate").params.depth = 6; }, map: (p) => ({ ...p, y: p.y + 2 }) },
      "slot-through-hole": { apply: (doc) => slotThroughHole(doc, "hole").at(-1).id, map: (p) => p },
      "notch-into-hole": { apply: (doc) => slotThroughHole(doc, "hole", 5).at(-1).id, map: (p) => p },
    } },
);

/* Does the edge a name now resolves to lie on where that edge should be?
   Collinear with the mapped old line, or on the mapped old circle (a split
   piece still counts). */
function onMappedLine(before, after, map) {
  if (before?.curve === "circle" && after?.curve === "circle") {
    const o = map(before.origin), a = before.axis, b = after.axis;
    const parallel = Math.abs(Math.abs(a.x * b.x + a.y * b.y + a.z * b.z) - 1) < 1e-6;
    return parallel && Math.hypot(after.origin.x - o.x, after.origin.y - o.y, after.origin.z - o.z) < 1e-4 && Math.abs(after.radius - before.radius) < 1e-4;
  }
  if (!before || !after || before.curve !== "line" || after.curve !== "line") return null;
  const o = map(before.origin), a = before.axis, b = after.axis;
  const parallel = Math.abs(Math.abs(a.x * b.x + a.y * b.y + a.z * b.z) - 1) < 1e-6;
  const d = { x: after.origin.x - o.x, y: after.origin.y - o.y, z: after.origin.z - o.z };
  const along = d.x * a.x + d.y * a.y + d.z * a.z;
  const off = Math.hypot(d.x - along * a.x, d.y - along * a.y, d.z - along * a.z);
  return parallel && off < 1e-4;
}

function classify(issues, finishId, count) {
  const mine = issues.filter((i) => i.featureId === finishId);
  const rebound = mine.filter((i) => i.code === "topology-reference-rebound").length;
  const missing = mine.filter((i) => i.code === "missing-topology-reference").length;
  const ambiguous = mine.filter((i) => i.code === "ambiguous-topology-reference").length;
  const split = mine.filter((i) => i.code === "topology-reference-split").length;
  const consumed = mine.filter((i) => i.code === "topology-reference-consumed").length;
  return { exact: count - rebound - missing - ambiguous - split - consumed, rebound, split, consumed, missing, ambiguous };
}

export async function runCorpus() {
  const rows = [];
  for (const c of CASES) {
    if (c.canonical) { rows.push(...await runCanonicalCase(c)); continue; }
    const first = await run(c.base);
    let refs;
    try { refs = c.pick(first.results.get(c.head).topology).map(reference); } finally { first.release(); }
    const finish = c.finish(refs);
    for (const [name, edit] of [["unchanged", () => {}], ...Object.entries(c.edits)]) {
      const features = structuredClone([...c.base, finish]);
      edit(features);
      const r = await run(features);
      try {
        const built = !!r.results?.get(finish.id)?.shape;
        rows.push({ case: c.id, edit: name, refs: refs.length, built, ...classify(r.issues, finish.id, refs.length) });
        if (process.env.NAMING_DEBUG && !built) console.log(c.id, name, JSON.stringify(r.issues).slice(0, 900));
      } finally { r.release(); }
    }
  }
  return rows;
}

async function runCanonicalCase(c) {
  const rows = [];
  const first = await run(c.base());
  let picked;
  try { picked = c.pick(first.results.get(c.head).topology); } finally { first.release(); }
  const refs = picked.map(reference);
  for (const [name, edit] of [["unchanged", { apply() {}, map: (p) => p }], ...Object.entries(c.edits)]) {
    // the edit happens upstream: applied first, the finishing feature after it
    const doc = c.base();
    const head = edit.apply(doc) || c.head;
    const finish = c.finish(doc, structuredClone(refs), head);
    const r = await run(doc);
    try {
      const built = !!r.results?.get(finish.id)?.shape;
      const counts = classify(r.issues, finish.id, refs.length);
      // where each name now points, in the finishing feature's input body
      const inputId = doc.features.find((f) => f.id === finish.id).inputs[0];
      const topology = r.results?.get(inputId)?.topology || [];
      const removedByFinish = new Set(r.results?.get(finish.id)?.history?.deleted?.edge);
      const rebound = new Map(r.issues.filter((i) => i.featureId === finish.id && i.code === "topology-reference-rebound").map((i) => [i.reference, i.reboundTo]));
      const split = new Map(r.issues.filter((i) => i.featureId === finish.id && i.code === "topology-reference-split").map((i) => [i.reference, i.pieces]));
      let right = 0, wrong = 0;
      const splitChecks = [];
      picked.forEach((before) => {
        const matches = topology.filter((edge) => edge.kind === "edge" && onMappedLine(before.descriptor, edge.descriptor, edit.map))
          .map((edge) => edge.persistentId).sort();
        const pieces = split.get(before.persistentId);
        if (pieces || matches.length > 1) {
          splitChecks.push({
            expected: matches,
            reported: [...(pieces || [])].sort(),
            finished: matches.filter((id) => removedByFinish.has(id)),
          });
        }
        if (pieces) {
          if (matches.length === pieces.length && pieces.every((id) => matches.includes(id))) right++; else wrong++;
          return;
        }
        const id = rebound.get(before.persistentId) || before.persistentId;
        const now = topology.find((e) => e.persistentId === id);
        const verdict = onMappedLine(before.descriptor, now && now.descriptor, edit.map);
        if (verdict === true) right++; else if (verdict === false) wrong++;
        if (process.env.NAMING_DEBUG && verdict !== true) console.log("  ", name, before.persistentId, "->", id, "was", JSON.stringify(before.descriptor.origin), "now", JSON.stringify(now && now.descriptor.origin), now ? "" : "(not in body: " + topology.filter((e) => e.kind === "edge" && e.descriptor?.curve === "line").map((e) => e.persistentId).join(",") + ")");
      });
      rows.push({ case: c.id, edit: name, refs: refs.length, built, ...counts, right, wrong, splitChecks });
      if (process.env.NAMING_DEBUG && (!built || wrong || right + wrong < refs.length)) console.log(c.id, name, JSON.stringify(r.issues.filter((i) => i.code !== "under-constrained-sketch")).slice(0, 1500));
    } finally { r.release(); }
  }
  return rows;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const rows = await runCorpus();
  console.table(rows);
  process.exit(0);
}
