import test from "node:test";
import assert from "node:assert/strict";

class Node {
  constructor(name) { this.name = name; this.attrs = {}; this.children = []; }
  setAttribute(key, value) { this.attrs[key] = value; }
  append(...nodes) { this.children.push(...nodes); }
  get viewBox() {
    const [x, y, width, height] = this.attrs.viewBox.split(" ").map(Number);
    return { baseVal: { x, y, width, height } };
  }
}
globalThis.document = { createElementNS: (_, name) => new Node(name) };
const { movedWallsMap } = await import("../js/wall_map.js");
const { captureWallArcs, carryWallArc, wallCurveGeom } = await import("../js/wall_curves.js");

test("the preview draws a moved arc as the arc it becomes", () => {
  const arc = { id: 2, a: 1, b: 2, thickness: 10, curve: { type: "arc", center: { x: 0, z: 200 }, radius: 200 } };
  const state = { nodes: [{ x: 0, z: -400 }, { x: 0, z: 0 }, { x: 200, z: 200 }], walls: [{ id: 1, a: 0, b: 1, thickness: 10 }, arc] };
  const to = { x: 260, z: 100 }, saved = structuredClone(state);
  const map = movedWallsMap(state, { nodes: [{ index: 2, to }], walls: [{ id: 2 }] }, [2], "map");
  assert.deepEqual(state, saved, "the preview changes nothing");

  const drawn = map.children.find(n => n.name === "polyline" && n.attrs.class === "wb-next").attrs.points.split(" ").map(p => p.split(",").map(Number));
  const next = [state.nodes[0], state.nodes[1], to], applied = structuredClone(arc);
  assert.ok(carryWallArc(applied, next, captureWallArcs(state.walls, state.nodes).get(2)));
  const g = wallCurveGeom(applied, next);
  assert.equal(g.kind, "arc");
  for (const [x, z] of drawn) assert.ok(Math.abs(Math.hypot(x - g.center.x, z - g.center.z) - g.radius) < 1e-6);
  assert.ok(Math.hypot(drawn.at(-1)[0] - to.x, drawn.at(-1)[1] - to.z) < 1e-6);
});
