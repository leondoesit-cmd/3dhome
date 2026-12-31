#!/usr/bin/env node
/* Scores the apartment generator over many seeds (js/generator/quality.js).
     node tools/apartment_score.mjs [--seeds 100] [--sizes small,large,random] [--json out.json] [--svg dir --keep 12]
   --svg writes 2D plans of the first seeds of each size for eyes-on review. */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { performance } from "node:perf_hooks";

const args = process.argv.slice(2), option = (name, fallback) => { const i = args.indexOf("--" + name); return i < 0 ? fallback : args[i + 1]; };
const seeds = Number(option("seeds", 100)), sizes = option("sizes", "small,large,random").split(","), svgDir = option("svg"), keep = Number(option("keep", 12));
const { S } = await import("../js/state.js");
const { FURN } = await import("../js/furniture.js");
const { apartmentGenerateCommand } = await import("../js/generator.js");
const { executeCommand } = await import("../js/commands/executor.js");
const { scoreApartment, WEIGHTS } = await import("../js/generator/quality.js");
const { detectRooms } = await import("../js/geometry.js");
const { doorSwingPolys } = await import("../js/swing_clearance.js");
const { itemCorners } = await import("../js/measure.js");
const { wallPointAt } = await import("../js/geometry.js");

const TINT = { sofa: "#9fb7c9", armchair: "#9fb7c9", bed: "#c9b7d8", bunk: "#c9b7d8", rug: "#f0e2cf", wardrobe: "#d9c09a", plant: "#a7c99a", table: "#d8b48a", roundTable: "#d8b48a",
  fridge: "#c4ccd0", sink: "#a9d3e0", cooktop: "#e2a79a", oven: "#e2a79a", tv: "#444", tvWall: "#444", ceilingLight: "none", pendant: "none", trackLight: "none", chandelier: "none" };
export function planSvg() {
  const xs = S.nodes.map(n => n.x), zs = S.nodes.map(n => n.z), x0 = Math.min(...xs) - 40, z0 = Math.min(...zs) - 40;
  const w = Math.max(...xs) - x0 + 40, h = Math.max(...zs) - z0 + 40, p = q => (q.x - x0).toFixed(1) + "," + (q.z - z0).toFixed(1);
  const poly = (pts, attrs) => `<polygon points="${pts.map(p).join(" ")}" ${attrs}/>`;
  let out = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${Math.round(w)}"><rect width="100%" height="100%" fill="#fff"/>`;
  const rooms = detectRooms();
  for (const r of rooms) out += poly(r.pts, `fill="${{ tiles: "#eef4f6", porcelain: "#eef4f6", mosaic: "#e4f1f1" }[S.roomMeta[r.key]?.floor] || "#faf6ef"}"`);
  for (const it of [...S.items].sort((a, b) => (a.type === "rug" ? 0 : 1) - (b.type === "rug" ? 0 : 1)))
    out += poly(itemCorners(it), `fill="${TINT[it.type] ?? "#e3ddd2"}" stroke="#776" stroke-width="1.5"${["ceilingLight", "pendant", "trackLight", "upper", "hood", "chandelier"].includes(it.type) ? ' stroke-dasharray="5 4" fill-opacity=".2"' : ""}`) +
      (Math.min(it.w, it.d) > 28 || it.w > 60 && it.type !== "curtain" ? `<text x="${it.x - x0}" y="${it.z - z0 + 4}" font-size="11" text-anchor="middle" fill="#333">${it.type}</text>` : "");
  for (const wall of S.walls) { const a = wallPointAt(wall, 0), n = S.nodes[wall.b]; out += `<line x1="${a.x - x0}" y1="${a.z - z0}" x2="${n.x - x0}" y2="${n.z - z0}" stroke="#333" stroke-width="10" stroke-linecap="square"/>`; }
  for (const o of S.openings) {
    const wall = S.walls.find(v => v.id === o.wall), a = wallPointAt(wall, o.s - o.width / 2), b = wallPointAt(wall, o.s + o.width / 2);
    out += `<line x1="${a.x - x0}" y1="${a.z - z0}" x2="${b.x - x0}" y2="${b.z - z0}" stroke="${o.type === "window" ? "#5ab0e0" : "#fff"}" stroke-width="11"/>`;
    for (const q of o.type === "door" ? doorSwingPolys(o) : []) out += poly(q, 'fill="none" stroke="#b55" stroke-width="1.5"');
  }
  for (const r of rooms) out += `<text x="${r.cx - x0}" y="${r.cz - z0 - 14}" font-size="17" font-weight="bold" text-anchor="middle" fill="#a33">${S.roomMeta[r.key]?.name || "?"}</text>`;
  return out + "</svg>";
}

if (svgDir) mkdirSync(svgDir, { recursive: true });
const report = {};
for (const size of sizes) {
  const sums = {}, counts = {}, shapes = new Set(), roomSets = new Set(), rules = {};
  let total = 0, worst = 101, worstSeed, errors = 0, warnings = 0, ran = 0, refused = 0, ms = 0, slowest = 0;
  const [name, query] = size.split("?"), extra = query ? JSON.parse(query) : {};
  const runs = name === "small" || name === "large" || name === "showcase" ? 1 : seeds;
  for (let n = 1; n <= runs; n++) {
    const seed = name === "random" || runs > 1 ? n * 7919 : 1, t0 = performance.now();
    const result = executeCommand(apartmentGenerateCommand, { size: name, seed, ...extra, replace: true, replaceInfrastructure: true, infrastructure: false }, { domain: "planner", state: S, itemCatalog: FURN }, { history: false });
    const took = performance.now() - t0; ms += took; slowest = Math.max(slowest, took);
    if (!result.ok) { refused++; continue; }
    const score = scoreApartment(S);
    ran++; total += score.total; errors += score.errors; warnings += score.warnings;
    for (const v of score.violations) rules[v.severity + ":" + v.rule] = (rules[v.severity + ":" + v.rule] || 0) + 1;
    if (score.total < worst) { worst = score.total; worstSeed = seed; }
    for (const [k, v] of Object.entries(score.parts)) { sums[k] = (sums[k] || 0) + v; counts[k] = (counts[k] || 0) + 1; }
    const rooms = detectRooms(), minx = Math.min(...S.nodes.map(q => q.x)), minz = Math.min(...S.nodes.map(q => q.z));
    shapes.add(rooms.map(r => S.roomMeta[r.key]?.roomType || S.roomMeta[r.key]?.name).sort().join("|") + "#" + rooms.map(r => [Math.round((r.cx - minx) / 200), Math.round((r.cz - minz) / 200)].join(",")).sort().join(";"));
    roomSets.add(rooms.map(r => S.roomMeta[r.key]?.roomType || S.roomMeta[r.key]?.name).sort().join("|"));
    if (svgDir && n <= keep) writeFileSync(join(svgDir, `${name}${extra.bedrooms ?? ""}_${n}.svg`), planSvg());
  }
  const parts = Object.fromEntries(Object.keys(WEIGHTS).filter(k => counts[k]).map(k => [k, Number((100 * sums[k] / counts[k]).toFixed(1))]));
  report[size] = { ran, refused, score: Number((total / ran).toFixed(1)), worst: Number(worst.toFixed(1)), worstSeed, errorsPerPlan: errors / ran, warningsPerPlan: Number((warnings / ran).toFixed(2)), distinctPlans: shapes.size, distinctPrograms: roomSets.size, msPerPlan: Math.round(ms / (ran + refused)), slowest: Math.round(slowest), parts, rules };
}
if (option("json")) writeFileSync(option("json"), JSON.stringify(report, null, 1));
for (const [size, r] of Object.entries(report)) { const { parts, rules, ...head } = r; console.log(size, JSON.stringify(head)); console.log("   ", JSON.stringify(parts)); console.log("   ", JSON.stringify(rules)); }
