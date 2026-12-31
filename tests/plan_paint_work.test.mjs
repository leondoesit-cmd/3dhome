/* Work the plan repeats per paint or pointer move: each shortcut must answer
   exactly what the full computation answers. */
import test from "node:test";
import assert from "node:assert/strict";
import { S } from "../js/state.js";
import { rayIntersect } from "../js/geometry.js";
import { DIRS4, itemCorners, measure4, rayToCorners } from "../js/measure.js";
import { STAMP_OFFSETS, reachableObstacles, rememberedStampSlot, stampSlot } from "../js/plan2d/stamp_slots.js";
import { getDomainConfig, loadUnitSettings, saveUnitSettings, smartDefaultStats } from "../js/unit_settings.js";
import { mayCurve, wallCurveGeom } from "../js/wall_curves.js";

function random(seed) {
  return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
}

test("reachable obstacles give the slot search the same answer as all of them", () => {
  const rnd = random(7), memo = new Map();
  const poly = [{ x: 0, y: 0 }, { x: 420, y: 0 }, { x: 420, y: 400 }, { x: 0, y: 400 }];
  let moved = 0, blocked = 0, dropped = 0;
  for (let run = 0; run < 150; run++) {
    const boxes = [{ x: 200, y: 188, w: 80, h: 22 }, { x: 200, y: 212, w: 150, h: 20 }];
    const obstacles = Array.from({ length: 1 + (run % 60) }, () => {
      const o = { x: rnd() * 900 - 250, y: rnd() * 900 - 250, w: 20 + rnd() * 120, h: 20 + rnd() * 60 };
      if (rnd() < 0.3) o.axes = [[0.8, 0.6, o.w / 3], [-0.6, 0.8, o.h / 3]];
      return o;
    });
    // the search as it was: every obstacle, every slot in order
    const hits = (b, dx, dy) => obstacles.some(o => {
      const x = b.x + dx, y = b.y + dy, hw = b.w / 2 + 2, hh = b.h / 2 + 2;
      return Math.abs(x - o.x) < hw + o.w / 2 && Math.abs(y - o.y) < hh + o.h / 2 && (!o.axes || o.axes.every(([ux, uy, half]) =>
        Math.abs((x - o.x) * ux + (y - o.y) * uy) < half + hw * Math.abs(ux) + hh * Math.abs(uy)));
    });
    const inside = (b, dx, dy) => b.x + dx - b.w / 2 > 0 && b.x + dx + b.w / 2 < 420 && b.y + dy - b.h / 2 > 0 && b.y + dy + b.h / 2 < 400;
    const want = STAMP_OFFSETS.find(([dx, dy], k) => boxes.every(b => !hits(b, dx, dy) && (!k || inside(b, dx, dy)))) || null;
    assert.deepEqual(stampSlot(boxes, obstacles, poly), want);
    assert.deepEqual(rememberedStampSlot(memo, "room", boxes, obstacles, poly), want);
    if (!want) blocked++; else if (want[0] || want[1]) moved++;
    dropped += obstacles.length - reachableObstacles(boxes, obstacles).length;
  }
  assert.ok(moved && blocked && dropped, "the scenes cover moved and blocked stamps");
});

test("a remembered slot is searched again only when something near it changed", () => {
  const memo = new Map(), poly = [{ x: 0, y: 0 }, { x: 400, y: 0 }, { x: 400, y: 400 }, { x: 0, y: 400 }];
  const boxes = [{ x: 200, y: 200, w: 80, h: 22 }], near = { x: 205, y: 200, w: 24, h: 24 }, far = { x: 900, y: 900, w: 24, h: 24 };
  const ask = () => rememberedStampSlot(memo, "r", boxes.map(b => ({ ...b })), [{ ...near }, { ...far }], poly);
  ask();
  const saved = memo.get("r");
  far.x += 5;
  ask();
  assert.equal(memo.get("r"), saved, "another room's badge is no miss");
  near.x += 30;
  assert.deepEqual(ask(), stampSlot(boxes, [near, far], poly));
  assert.notEqual(memo.get("r"), saved);
});

test("compass rays skip only footprints they cannot hit", () => {
  const rnd = random(11), before = { walls: S.walls, nodes: S.nodes, items: S.items };
  try {
    S.walls = []; S.nodes = [];
    for (let run = 0; run < 60; run++) {
      S.items = Array.from({ length: 12 }, (_, id) => ({ id, type: "table", x: rnd() * 600, z: rnd() * 600, w: 20 + rnd() * 90, d: 20 + rnd() * 90, rot: run % 2 ? 0 : rnd() * 360 }));
      // every other run starts exactly level with a footprint's edge
      const ox = run % 4 === 1 ? S.items[0].x - S.items[0].w / 2 : rnd() * 600, oz = rnd() * 600;
      const want = [];
      for (const dir of DIRS4) {
        let t = null;
        for (const it of S.items) {
          const hit = rayToCorners(ox, oz, dir.dx, dir.dz, itemCorners(it));
          if (hit !== null && hit > 0.5 && (t === null || hit < t)) t = hit;
        }
        if (t !== null && t >= 1) want.push({ dir, ownT: 0, hitT: t, gap: t, kind: "item" });
      }
      assert.deepEqual(measure4(ox, oz, null, null), want);
    }
    assert.equal(rayIntersect(0, 0, 1, 0, 5, -1, 5, 1), 5);
  } finally { Object.assign(S, before); }
});

test("a wall without curve fields is its line; any curve field still reaches the arc code", () => {
  const nodes = [{ x: 0, z: 0 }, { x: 100, z: 0 }];
  const wall = { id: 1, a: 0, b: 1, kind: "standard", thickness: 10, bulge: 0 };
  assert.equal(mayCurve(wall), false);
  assert.equal(wallCurveGeom(wall, nodes).kind, "line");
  for (const extra of [{ bulge: 0.4 }, { bulge: "0.4" }, { curve: { bulge: 0.4 } }, { geometry: { kind: "arc", radius: 80 } },
    { radius: 80 }, { r: 80 }, { center: { x: 50, z: 50 } }, { c: { x: 50, z: 50 } }, { cx: 50, cz: 50 }, { centerX: 50, centerZ: 50 }]) {
    assert.equal(mayCurve({ ...wall, ...extra }), true, JSON.stringify(extra));
    assert.equal(wallCurveGeom({ ...wall, ...extra }, nodes).kind, "arc", JSON.stringify(extra));
  }
  assert.equal(mayCurve({ ...wall, kind: "Arc" }), true);
});

test("length defaults are worked out once per site and settings, and follow both", () => {
  const site = S.site, settings = structuredClone(loadUnitSettings());
  try {
    saveUnitSettings({ ...settings, preset: "auto", locationMode: "auto" });
    S.site = { enabled: true, lat: 32.08, lon: 34.78, label: "Tel Aviv" };
    getDomainConfig("plan");
    const first = getDomainConfig("plan"), computes = smartDefaultStats.computes;
    assert.equal(first.unit, "cm");
    for (let i = 0; i < 20; i++) { const c = getDomainConfig("rooms"); c.unit = "changed by the caller"; }
    assert.equal(smartDefaultStats.computes, computes);
    assert.equal(getDomainConfig("rooms").unit, "cm");
    S.site.lat = 40.71; S.site.lon = -74; S.site.label = "New York"; // edited in place
    assert.equal(getDomainConfig("plan").unit, "ft");
    saveUnitSettings({ locationMode: "metric" });
    assert.notEqual(getDomainConfig("plan").unit, "ft");
  } finally { S.site = site; saveUnitSettings(settings); }
});
