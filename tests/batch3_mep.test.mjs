import test from "node:test";
import assert from "node:assert/strict";
import { S } from "../js/state.js";
import { wallGeom, wallPointAt, wallTangentAt } from "../js/geometry.js";
import { autoInfrastructure } from "../js/mep_auto.js";
import { makeRouter } from "../js/mep_route.js";
import { registerMEPProfile } from "../js/mep_profile.js";
import { addNode, deleteMEP, ensureMEP, nodePos, snapMEPPoint, runCrossesOpening,
  deviceSurfacePosition, computeMEPStatus } from "../js/mep.js";
import { drawRun } from "../js/mep/drawing.js";
import { moduleSource } from "./helpers/module_source.mjs";
import { sourceFunctionText } from "./helpers/source_function.mjs";

function room() {
  S.nodes = [{x: 0, z: 0}, {x: 500, z: 0}, {x: 500, z: 400}, {x: 0, z: 400}];
  S.walls = S.nodes.map((p, i) => ({id: i + 1, a: i, b: (i + 1) % 4, thickness: 10, height: 270}));
  S.openings = [{wall: 1, type: "door", width: 90, s: 250}];
  S.items = []; S.roomMeta = {}; S.mep = null; S.SC = 1;
}

test("electrical rough-in wires every circuit leg and feeds the outdoor condenser", () => {
  room();
  S.items = [120, 350].map((x, id) => ({id, x, z: 200, w: 20, d: 20, type: "ceilingLight"}));
  registerMEPProfile({id: "batch3-lighting", version: 1, electrical: {maxLightsPerCircuit: 1}});
  assert.equal(autoInfrastructure({profileId: "batch3-lighting"}).ok, true);
  const model = ensureMEP();
  const circuit = model.circuits.find(c => c.kind === "hvac-dedicated");
  assert.ok(circuit);
  const [spur] = circuit.deviceIds;
  const condenser = nodePos(model.nodes.find(n => n.k === "condenser"));
  const legs = model.runs.filter(r => r.circuitId === circuit.id);
  assert.ok(legs.some(r => r.explicit && r.a === circuit.panelId && r.b === spur));
  const feeder = legs.find(r => r.a === spur && r.pts.at(-1).x === condenser.x && r.pts.at(-1).z === condenser.z);
  assert.ok(feeder);
  assert.equal(runCrossesOpening(feeder), false);
  assert.ok(model.runs.filter(r => r.sys === "power").every(r => r.circuitId));
  const lighting = model.circuits.filter(c => c.kind === "lighting");
  assert.equal(lighting.length, 2);
  const sw = model.nodes.find(n => n.k === "switch");
  assert.ok(lighting.every(c => c.deviceIds.includes(sw.id)));
  for (const c of model.circuits) for (const id of c.deviceIds) {
    const device = model.nodes.find(n => n.id === id);
    const from = model.nodes.find(n => n.id === (device.switchId ?? c.panelId));
    const run = model.runs.find(r => r.explicit && r.circuitId === c.id && r.a === from.id && r.b === id);
    assert.ok(run);
    const routeWith = wall => {
      const net = makeRouter(wall);
      return net.path(net.tap(nodePos(from), from.wall, from.s), net.tap(nodePos(device), device.wall, device.s));
    };
    let expected = routeWith(c.kind !== "lighting");
    if (expected.blocked || expected.pts.length < 2) expected = routeWith(false);
    assert.deepEqual(run.pts, expected.pts.length >= 2 ? expected.pts : [nodePos(from), nodePos(device)]);
  }
});

test("deleting a device prunes topology references and keeps the orphan wire geometry", () => {
  room();
  const model = ensureMEP();
  const panel = addNode("power", "panel", 0, 0), sw = addNode("power", "switch", 20, 0);
  const light = addNode("power", "light", 30, 0);
  light.sourceId = panel.id; light.switchId = sw.id; light.circuitId = "c";
  model.circuits.push({id: "c", panelId: panel.id, deviceIds: [String(sw.id), light.id]});
  model.branches.push({id: "b", sourceId: panel.id, deviceIds: [sw.id, light.id]});
  light.branchIds = ["b"]; light.branchId = "b";
  model.runs.push({id: "r", sys: "power", k: "circuit", layer: "wall", a: panel.id, b: sw.id,
    pts: [nodePos(panel), nodePos(sw)], circuitId: "c", explicit: true});
  deleteMEP({kind: "mepNode", ref: sw});
  assert.deepEqual(model.circuits[0].deviceIds, [light.id]);
  assert.deepEqual(model.branches[0].deviceIds, [light.id]);
  assert.equal(light.switchId, null);
  assert.equal(model.runs[0].b, null);
  assert.equal(model.runs[0].pts.length, 2);
  assert.equal(computeMEPStatus().node[sw.id], undefined);
  deleteMEP({kind: "mepNode", ref: panel});
  assert.deepEqual(model.circuits, []); assert.deepEqual(model.branches, []);
  assert.deepEqual(light.branchIds, []);
  assert.equal(light.branchId, null); assert.equal(light.sourceId, null);
  assert.equal(light.circuitId, null); assert.equal(model.runs[0].circuitId, null);
});

test("arc stations locate MEP devices, finishes, snaps and wall-plane door clashes", () => {
  for (const bulge of [-1, 1]) {
    room();
    const w = S.walls[0]; S.walls = [w]; w.bulge = bulge;
    const s = wallGeom(w).L * 0.7, p = wallPointAt(w, s), u = wallTangentAt(w, s);
    const snap = snapMEPPoint(p.x - u.z, p.z + u.x);
    assert.equal(snap.wall, w.id); assert.ok(Math.abs(snap.s - s) < 1e-6);
    const n = addNode("power", "outlet", 0, 0, w.id, s, "wall");
    assert.deepEqual(nodePos(n), {x: p.x, z: p.z});
    const face = deviceSurfacePosition(n);
    assert.ok(Math.abs((face.x - p.x) * u.x + (face.z - p.z) * u.z) < 1e-6);
    S.openings = [{wall: w.id, type: "door", width: 60, s}];
    const cross = station => {
      const q = wallPointAt(w, station), v = wallTangentAt(w, station);
      return runCrossesOpening({layer: "wall", pts: [-25, 25].map(i => ({x: q.x - i * v.z, z: q.z + i * v.x}))});
    };
    assert.equal(cross(s), true);
    assert.equal(cross(s - 60), false);
    assert.equal(runCrossesOpening({layer: "wall", pts: S.nodes.slice(0, 2)}), false);
  }
});

test("faint plan pills and MEP floor runs multiply inherited canvas opacity", () => {
  let alphas = [], stack = [];
  const noop = () => {};
  const ctx = new Proxy({globalAlpha: 0.25, save() { stack.push(this.globalAlpha); },
    restore() { this.globalAlpha = stack.pop(); }, stroke() { alphas.push(this.globalAlpha); },
  }, {get: (ctx, key) => key in ctx ? ctx[key] : noop});
  const pill = sourceFunctionText(moduleSource("js/plan2d.js"), "planPill");
  Function("pc", pill + ";planPill(1, 1, 10, 10, '#000', false)")(ctx);
  assert.deepEqual(alphas, [0.25 * 0.4]);
  assert.equal(ctx.globalAlpha, 0.25);
  alphas = [];
  drawRun(ctx, x => x, x => x, {sys: "water", k: "cold", dia: 2, layer: "floor",
    pts: [{x: 0, z: 0}, {x: 100, z: 0}]}, null, {alive: false}, null);
  assert.deepEqual(alphas.slice(0, 2), [0.25 * 0.45, 0.25 * 0.4]);
  assert.equal(ctx.globalAlpha, 0.25);
});
