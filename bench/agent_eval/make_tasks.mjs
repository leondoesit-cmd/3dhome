// Builds multi-turn MCP agent tasks from our plan data and checks each one is
// solvable by applying its gold command(s) with the real command code.
//   rebuild  – CubiCasa5K plans whose rooms are all rectangles -> room.create per room
//   door / window / move / duplicate / place – generator apartments (js/generator.js)
// Usage: node --import ./bench/agent_eval/register.mjs bench/agent_eval/make_tasks.mjs [--rebuild 20] [--seeds 12] [--out tasks.jsonl]
import { readFileSync, writeFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import * as W from "./world.mjs";

const argv = process.argv.slice(2);
const opt = (name, def) => { const i = argv.indexOf("--" + name); return i >= 0 ? argv[i + 1] : def; };
const N_REBUILD = Number(opt("rebuild", 20));
const N_SEEDS = Number(opt("seeds", 12));
const OUT = opt("out", join(import.meta.dirname, "tasks.jsonl"));
const CUBI = join(import.meta.dirname, "../datasets/cubicasa5k/cubicasa5k");

// Deterministic PRNG so the task set is reproducible.
let seed = 20261126;
const rand = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
const pick = (arr) => arr[Math.floor(rand() * arr.length)];

const tasks = [];

// ---------- rebuild tasks (CubiCasa5K) ----------
const SKIP = new Set(["Undefined", "Outdoor", "Railing"]);
function humanName(cls) {
  const map = { LivingRoom: "Living room", Bath: "Bathroom", Entry: "Entrance", DraughtLobby: "Draught lobby", DressingRoom: "Dressing room", TechnicalRoom: "Technical room", CarPort: "Carport" };
  return map[cls] || cls.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^\w/, (c) => c.toUpperCase()).replace(/ (\w)/g, (m, c) => " " + c.toLowerCase());
}
function rectOf(points) {
  const pts = points.trim().split(/\s+/).map((p) => p.split(",").map(Number));
  const xs = [...new Set(pts.map((p) => Math.round(p[0])))], zs = [...new Set(pts.map((p) => Math.round(p[1])))];
  if (xs.length !== 2 || zs.length !== 2 || pts.length > 5) return null;
  return { x0: Math.min(...xs), z0: Math.min(...zs), x1: Math.max(...xs), z1: Math.max(...zs) };
}
function cubiPlans() {
  const out = [];
  for (const group of ["high_quality", "high_quality_architectural", "colorful"]) {
    const dir = join(CUBI, group);
    if (!existsSync(dir)) continue;
    for (const id of readdirSync(dir)) out.push(join(dir, id, "model.svg"));
  }
  return out.sort();
}
if (N_REBUILD > 0) {
  const files = cubiPlans();
  let made = 0;
  for (let i = 0; i < files.length && made < N_REBUILD; i += 1) {
    if (!existsSync(files[i])) continue;
    const svg = readFileSync(files[i], "utf8");
    if ((svg.match(/class="Floorplan /g) || []).length !== 1) continue; // single floor only
    const spaces = [...svg.matchAll(/class="Space ([^"]+)"><polygon points="([^"]+)"/g)].map((m) => ({ cls: m[1].trim().split(/\s+/)[0], rect: rectOf(m[2]) }));
    const rooms = spaces.filter((s) => !SKIP.has(s.cls));
    if (rooms.length < 2 || rooms.length > 5 || rooms.some((r) => !r.rect)) continue;
    if (rooms.some((r) => r.rect.x1 - r.rect.x0 < 120 || r.rect.z1 - r.rect.z0 < 120)) continue;
    const mx = Math.min(...rooms.map((r) => r.rect.x0)), mz = Math.min(...rooms.map((r) => r.rect.z0));
    const counts = {};
    const targets = rooms.map((r) => {
      let name = humanName(r.cls);
      counts[name] = (counts[name] || 0) + 1;
      return { name, from: { x: r.rect.x0 - mx, z: r.rect.z0 - mz }, to: { x: r.rect.x1 - mx, z: r.rect.z1 - mz } };
    });
    // number duplicates: "Bedroom 1", "Bedroom 2"
    const seen = {};
    targets.forEach((t) => { if (counts[t.name] > 1) { seen[t.name] = (seen[t.name] || 0) + 1; t.name = t.name + " " + seen[t.name]; } });
    W.resetEmpty();
    if (!targets.every((t) => W.applyGold("room.create", { from: t.from, to: t.to, name: t.name }).ok)) continue;
    const lines = targets.map((t) => `- ${t.name}: corners (${t.from.x}, ${t.from.z}) and (${t.to.x}, ${t.to.z})`);
    tasks.push({
      id: "rebuild-" + files[i].split(/[\\/]/).slice(-2, -1)[0], family: "rebuild", source: "cubicasa5k",
      setup: { kind: "empty" },
      prompt: "Start this apartment on the empty plan. Create each room as a rectangle with the given opposite inner corners (cm) and give it its name:\n" + lines.join("\n"),
      expect: { rooms: targets },
      gold: targets.map((t) => ({ commandId: "room.create", params: { from: t.from, to: t.to, name: t.name } })),
    });
    made++;
  }
}

// ---------- generator apartment tasks ----------
const MOVE_DIRS = [["right", 1, 0], ["left", -1, 0], ["down (toward the bottom of the plan)", 0, 1], ["up (toward the top of the plan)", 0, -1]];
const PLACE_TYPES = [["armchair", "an armchair"], ["plant", "a plant"], ["sideTable", "a side table"], ["bookshelf", "a bookshelf"], ["desk", "a desk"], ["pouf", "a pouf"]];
const fmt = (p) => `(${Math.round(p.x)}, ${Math.round(p.z)})`;

for (let k = 0; k < N_SEEDS; k++) {
  const gseed = 1000 + k * 7919;
  W.loadGenerated(gseed);
  const summary = W.callTool("get_project_summary", {}, []);
  const walls = (summary.spatial.walls || []).map((w) => ({ id: w.id, a: w.from, b: w.to, L: w.length }));
  const labels = new Map((summary.spatial.items || []).map((it) => [String(it.id), String(it.label || it.type).toLowerCase()]));
  const freeWalls = walls.filter((w) => w.L >= 260 && !W.S.openings.some((o) => String(o.wall) === String(w.id)));
  const counts = {};
  W.S.items.forEach((it) => { counts[it.type] = (counts[it.type] || 0) + 1; });
  const unique = W.S.items.filter((it) => counts[it.type] === 1 && !it.on && !/light|lamp|ceiling|ac|rug|art|curtain/i.test(it.type));
  const label = (it) => labels.get(String(it.id)) || it.type.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();

  const tryTask = (t) => { W.loadGenerated(gseed); const g = t.gold[0]; const r = W.applyGold(g.commandId, g.params); if (r.ok) tasks.push(t); return r.ok; };

  // door + window on walls with no openings
  for (const [type, width] of [["door", 90], ["window", 120]]) {
    for (const w of [...freeWalls].sort(() => rand() - 0.5)) {
      const ok = tryTask({
        id: `${type}-${gseed}-w${w.id}`, family: type, source: "generator", setup: { kind: "generated", seed: gseed },
        prompt: `Add a ${width} cm wide ${type}, centred on the wall that runs from ${fmt(w.a)} to ${fmt(w.b)}.`,
        expect: { wallId: w.id, type, s: w.L / 2, width, tolS: 5 },
        gold: [{ commandId: "opening.place", params: { wallId: w.id, type, s: Math.round(w.L / 2 * 10) / 10, width } }],
      });
      if (ok) break;
    }
  }
  // move
  for (const it of [...unique].sort(() => rand() - 0.5)) {
    const [word, dx, dz] = pick(MOVE_DIRS), d = pick([30, 40, 50, 60]);
    const ok = tryTask({
      id: `move-${gseed}-i${it.id}`, family: "move", source: "generator", setup: { kind: "generated", seed: gseed },
      prompt: `Move the ${label(it)} ${d} cm ${word}.`,
      expect: { itemId: it.id, x: it.x + dx * d, z: it.z + dz * d, tol: 2 },
      gold: [{ commandId: "item.move", params: { itemId: it.id, deltaX: dx * d, deltaZ: dz * d } }],
    });
    if (ok) break;
  }
  // duplicate
  for (const it of [...unique].sort(() => rand() - 0.5)) {
    const d = pick([60, 80, 100, 120]), axis = pick(["x", "z"]);
    const ok = tryTask({
      id: `duplicate-${gseed}-i${it.id}`, family: "duplicate", source: "generator", setup: { kind: "generated", seed: gseed },
      prompt: `Make one copy of the ${label(it)}, ${d} cm ${axis === "x" ? "to the right of" : "below (toward the bottom of the plan from)"} the original.`,
      expect: { type: it.type, x: it.x + (axis === "x" ? d : 0), z: it.z + (axis === "z" ? d : 0), tol: 2 },
      gold: [{ commandId: "item.duplicate", params: { sourceIds: [it.id], offsetX: axis === "x" ? d : 0, offsetZ: axis === "z" ? d : 0 } }],
    });
    if (ok) break;
  }
  // place at a point
  for (let tries = 0; tries < 20; tries++) {
    const [type, phrase] = pick(PLACE_TYPES);
    const xs = walls.flatMap((w) => [w.a.x, w.b.x]), zs = walls.flatMap((w) => [w.a.z, w.b.z]);
    const x = Math.round(Math.min(...xs) + 60 + rand() * (Math.max(...xs) - Math.min(...xs) - 120));
    const z = Math.round(Math.min(...zs) + 60 + rand() * (Math.max(...zs) - Math.min(...zs) - 120));
    const ok = tryTask({
      id: `place-${gseed}-${type}`, family: "place", source: "generator", setup: { kind: "generated", seed: gseed },
      prompt: `Place ${phrase} with its centre at (${x}, ${z}).`,
      expect: { type, x, z, tol: 3 },
      gold: [{ commandId: "item.place", params: { type, x, z } }],
    });
    if (ok) break;
  }
}

writeFileSync(OUT, tasks.map((t) => JSON.stringify(t)).join("\n") + "\n");
const by = {};
tasks.forEach((t) => { by[t.family] = (by[t.family] || 0) + 1; });
console.log("wrote", tasks.length, "tasks to", OUT, by);
