// The two shortcuts on the edit path: the floor-area sweep that looks only at
// the column over the rooms asked for, and the topology key that is rebuilt
// only when one of its values changes. Both must answer exactly as before.
import test from "node:test";
import assert from "node:assert/strict";
import { polygonAreaWithin, polygonBooleanArea } from "../js/polygon_area.js";
import { topologySignature } from "../js/topology_signature.js";

test("clipped polygon area is bit for bit the full sweep", () => {
  let seed = 41;
  const rand = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const quad = () => {
    const x = rand() * 2000, z = rand() * 2000, r = 20 + rand() * 250, turn = rand() * 6;
    return [0, 1, 2, 3].map((i) => ({
      x: x + Math.cos(turn + i * Math.PI / 2) * r * (0.5 + rand()),
      z: z + Math.sin(turn + i * Math.PI / 2) * r * (0.5 + rand()),
    }));
  };
  const accept = (s) => s[0] && !s[2] && (!s[1] || s[3]);
  let covered = 0;
  for (let scene = 0; scene < 40; scene++) {
    const groups = [1 + (scene % 3), 60, 5, 8].map((n) => Array.from({ length: n }, quad));
    const full = polygonBooleanArea(groups, accept);
    assert.equal(polygonAreaWithin(groups, accept), full);
    if (full > 0) covered++;
  }
  assert.ok(covered > 30);
  assert.equal(polygonAreaWithin([[], [quad()]], (s) => s[0]), 0);
  assert.equal(polygonAreaWithin([[quad()], [[{ x: 0, z: NaN }, { x: 1, z: 0 }, { x: 1, z: 1 }]]], (s) => s[0]), null);
});

test("topology key follows every in-place edit and only those", () => {
  const nodes = [{ x: 0, z: 0 }, { x: 400, z: 0 }];
  const walls = [{ id: 1, a: 0, b: 1, height: 280 }];
  let offset = 0;
  const key = () => topologySignature(nodes, walls, () => offset);
  assert.equal(key(), "2|1;0,0;400,0;1,0,1,280,normal,0");
  assert.equal(key(), "2|1;0,0;400,0;1,0,1,280,normal,0");
  const seen = new Set([key()]);
  const changed = () => { const next = key(); assert.ok(!seen.has(next), next); seen.add(next); };
  nodes[1].x += 0.001; changed();
  walls[0].height = 300; changed();
  walls[0].kind = "half"; changed();
  offset = -5; changed();
  walls[0].curve = { sweep: 1 }; changed();
  walls[0].curve.sweep = 2; changed();
  delete walls[0].curve; assert.ok(seen.has(key())); // back to an earlier plan, same key as then
  walls.push({ id: 2, a: 1, b: 0 });
  assert.equal(key(), "2|2;0,0;400.001,0;1,0,1,300,half,-5;2,1,0,,normal,-5");
  walls.pop(); walls[0].id = 7; changed();
  nodes.push({ x: 1, z: 1 }); changed();
});
